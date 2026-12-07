import { describe, expect, it, vi, afterEach } from "vitest";
import fs from "fs";
import path from "path";
import { createRequire } from "module";
import {
  computeBufferSha256,
  prepareReceiptAttachment,
  formatTicketCode,
  getSupportCategoryMeta,
  getSupportStatusMeta,
  isSupportMigrationMissingError,
  getPlanDurationDays,
} from "../src/utils/support.js";

const require = createRequire(import.meta.url);
const supportServer = require("../api/_shared/support.js");
const supportRouter = require("../api/support/[action].js");

afterEach(() => {
  vi.restoreAllMocks();
});

describe("Mongolian bank receipt verification engine (api/_shared/support.js)", () => {
  it("matches both 10-digit legacy accounts, 20-char Mongolian IBANs, and masked accounts", () => {
    expect(supportServer.accountsMatch("5954613802", "5954613802")).toBe(true);
    expect(supportServer.accountsMatch("5954 6138 02", "5954613802")).toBe(true);
    // Modern 20-character Mongolian IBAN ending with the 10-digit account
    expect(
      supportServer.accountsMatch("MN22 0005 0059 5461 3802", "5954613802"),
    ).toBe(true);
    // Masked receipt account ending with last 4 digits
    expect(supportServer.accountsMatch("5954****3802", "5954613802")).toBe(
      "masked_partial",
    );
    // Different recipient account must fail
    expect(supportServer.accountsMatch("5000998877", "5954613802")).toBe(false);
  });

  it("parses formatted MNT currency strings accurately", () => {
    expect(supportServer.parseAmountInteger(15000)).toBe(15000);
    expect(supportServer.parseAmountInteger("15,000.00 ₮")).toBe(15000);
    expect(supportServer.parseAmountInteger("50 000 MNT")).toBe(50000);
    expect(supportServer.parseAmountInteger("9,000 төг")).toBe(9000);
    expect(supportServer.parseAmountInteger("")).toBeNull();
  });

  it("matches user Unique ID or Email inside bank transaction memos", () => {
    expect(
      supportServer.memoMatchesUser("EB - 83920144 vip", {
        userUniqueId: "83920144",
        userEmail: "viewer@gmail.com",
      }),
    ).toBe("unique_id");

    expect(
      supportServer.memoMatchesUser("viewer@gmail.com 1 sar", {
        userUniqueId: "83920144",
        userEmail: "viewer@gmail.com",
      }),
    ).toBe("email");

    expect(
      supportServer.memoMatchesUser("tulbur shiljuulev", {
        userUniqueId: "83920144",
        userEmail: "viewer@gmail.com",
      }),
    ).toBe(false);
  });

  it("evaluates verified_match, likely_match, mismatch, and not_a_receipt verdicts", () => {
    const verified = supportServer.evaluateReceiptVerification(
      {
        isPaymentReceipt: true,
        bankName: "Хаан Банк",
        amount: "15,000.00 ₮",
        recipientAccount: "MN220005005954613802",
        memo: "83920144",
        transactionDate: "2026-12-07 21:15",
        transactionRef: "TX998877",
        confidence: 0.96,
      },
      {
        expectedAmount: 15000,
        expectedAccount: "5954613802",
        userUniqueId: "83920144",
        userEmail: "bat@example.com",
      },
    );
    expect(verified.verdict).toBe("verified_match");
    expect(verified.checks.accountMatch).toBe(true);
    expect(verified.checks.amountMatch).toBe("exact");
    expect(verified.checks.memoMatch).toBe("unique_id");

    // Forgot memo, but account & amount match -> likely_match
    const likely = supportServer.evaluateReceiptVerification(
      {
        isPaymentReceipt: true,
        bankName: "Голомт Банк",
        amount: 6000,
        recipientAccount: "5954613802",
        memo: "Кино",
      },
      {
        expectedAmount: 6000,
        expectedAccount: "5954613802",
        userUniqueId: "83920144",
      },
    );
    expect(likely.verdict).toBe("likely_match");

    // Underpaid or wrong account -> mismatch
    const underpaid = supportServer.evaluateReceiptVerification(
      {
        isPaymentReceipt: true,
        bankName: "Хаан Банк",
        amount: 1000,
        recipientAccount: "5954613802",
        memo: "83920144",
      },
      {
        expectedAmount: 15000,
        expectedAccount: "5954613802",
        userUniqueId: "83920144",
      },
    );
    expect(underpaid.verdict).toBe("mismatch");
    expect(underpaid.checks.amountMatch).toBe("underpaid");

    // Non-receipt image
    const notReceipt = supportServer.evaluateReceiptVerification(
      { isPaymentReceipt: false },
      { expectedAmount: 6000 },
    );
    expect(notReceipt.verdict).toBe("not_a_receipt");
  });

  it("formats Telegram admin alerts with ticket code, AI summary, and duplicate warnings", () => {
    const msg = supportServer.buildTelegramSupportMessage({
      ticketNo: 1042,
      category: "payment_receipt",
      requestedTier: "secret",
      userName: "Болд",
      userEmail: "bold@example.com",
      userUniqueId: "77665544",
      planTitle: "3 Сар Secret",
      expectedAmount: 22000,
      aiSummary: "Хаан Банк • 22,000₮ • Данс таарсан",
      duplicateAlert: true,
      messagePreview: "Шилжүүлчихлээ, шалгаад өгөөрэй",
    });

    expect(msg).toContain("#UZ-1042");
    expect(msg).toContain("3 Сар Secret");
    expect(msg).toContain("22,000₮");
    expect(msg).toContain("77665544");
    expect(msg).toContain("ДАВХАРДСАН БАРИМТ".toLowerCase().includes("давхардсан") ? "Давхардсан" : "АНХААР");
  });

  it("enforces method and Bearer auth guards on /api/support/* endpoints", async () => {
    const makeRes = () => ({
      statusCode: 200,
      body: null,
      status(code) {
        this.statusCode = code;
        return this;
      },
      json(payload) {
        this.body = payload;
        return this;
      },
    });

    const getRes = makeRes();
    await supportRouter(
      { method: "GET", query: { action: "notify" }, url: "/api/support/notify", headers: {} },
      getRes,
    );
    expect(getRes.statusCode).toBe(405);

    const unauthRes = makeRes();
    await supportRouter(
      {
        method: "POST",
        query: { action: "analyze-receipt" },
        url: "/api/support/analyze-receipt",
        headers: {},
        body: {},
      },
      unauthRes,
    );
    expect(unauthRes.statusCode).toBe(401);

    const notFoundRes = makeRes();
    await supportRouter(
      { method: "POST", query: { action: "unknown" }, url: "/api/support/unknown", headers: {} },
      notFoundRes,
    );
    expect(notFoundRes.statusCode).toBe(404);
  });
});

describe("Client support utilities & SQL migration hardening", () => {
  it("computes deterministic SHA-256 hashes and validates receipt attachments", async () => {
    const sampleBytes = new TextEncoder().encode("uzverse-receipt-image-bytes");
    const hashA = await computeBufferSha256(sampleBytes);
    const hashB = await computeBufferSha256(sampleBytes);
    expect(hashA).toHaveLength(64);
    expect(hashA).toBe(hashB);

    const badFile = new File(["malware"], "hack.exe", {
      type: "application/x-msdownload",
    });
    await expect(prepareReceiptAttachment(badFile)).rejects.toThrow(/зураг|PDF/i);

    const pdfFile = new File([sampleBytes], "khan_receipt.pdf", {
      type: "application/pdf",
    });
    const prepPdf = await prepareReceiptAttachment(pdfFile);
    expect(prepPdf.isPdf).toBe(true);
    expect(prepPdf.sha256).toBe(hashA);
    expect(prepPdf.mimeType).toBe("application/pdf");
  });

  it("formats ticket codes, plan durations, and detects missing migration errors", () => {
    expect(formatTicketCode(1008)).toBe("#UZ-1008");
    expect(formatTicketCode(null)).toBe("#UZ-NEW");
    expect(getSupportCategoryMeta("payment_receipt").requiresReceipt).toBe(true);
    expect(getSupportStatusMeta("resolved").step).toBe(3);
    expect(getPlanDurationDays({ duration_value: 3, duration_unit: "months" })).toBe(90);
    expect(getPlanDurationDays({ duration_value: 1, duration_unit: "years" })).toBe(365);
    expect(
      isSupportMigrationMissingError({
        code: "PGRST205",
        message: "Could not find table public.streambert_support_tickets",
      }),
    ).toBe(true);
  });

  it("verifies 005 SQL migration enforces RLS, InitPlan subqueries, private bucket, and atomic approval RPC", () => {
    const sql = fs.readFileSync(
      path.resolve("supabase/migrations/005_world_class_support_and_receipts.sql"),
      "utf8",
    );
    expect(sql).toContain("enable row level security");
    expect(sql).toContain("(select auth.uid())");
    expect(sql).toContain("(select private.is_streambert_admin())");
    expect(sql).not.toContain("auth.role()");
    expect(sql).toContain("'support-receipts'");
    expect(sql).toContain("admin_approve_payment_ticket");
    expect(sql).toContain("admin_check_receipt_duplicates");
  });
});
