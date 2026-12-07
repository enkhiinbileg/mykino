import { describe, expect, it } from "vitest";
import {
  applyPromoToPlan,
  evaluateQpayPaymentStatus,
} from "../src/utils/qpayHelpers.js";

describe("evaluateQpayPaymentStatus", () => {
  it("returns unpaid on null or malformed payload", () => {
    expect(evaluateQpayPaymentStatus(null, 9900)).toEqual({
      isPaid: false,
      qpayPaymentId: null,
      paidAmount: 0,
    });
  });

  it("approves when paid amount matches or exceeds expected amount", () => {
    const res = evaluateQpayPaymentStatus(
      {
        count: 1,
        paid_amount: 9900,
        rows: [
          {
            payment_id: "qp_12345",
            payment_status: "PAID",
            payment_amount: 9900,
          },
        ],
      },
      9900,
    );
    expect(res).toEqual({
      isPaid: true,
      qpayPaymentId: "qp_12345",
      paidAmount: 9900,
    });
  });

  it("rejects underpaid payment notifications even if status is PAID", () => {
    const res = evaluateQpayPaymentStatus(
      {
        count: 1,
        paid_amount: 100,
        rows: [
          {
            payment_id: "qp_underpaid",
            payment_status: "PAID",
            payment_amount: 100,
          },
        ],
      },
      9900,
    );
    expect(res.isPaid).toBe(false);
    expect(res.paidAmount).toBe(100);
    expect(res.qpayPaymentId).toBe("qp_underpaid");
  });

  it("sums multiple PAID rows while ignoring PENDING rows", () => {
    const res = evaluateQpayPaymentStatus(
      {
        rows: [
          { payment_id: "p1", payment_status: "PENDING", payment_amount: 9900 },
          { payment_id: "p2", payment_status: "PAID", payment_amount: 5000 },
          { payment_id: "p3", payment_status: "SUCCESS", payment_amount: 5000 },
        ],
      },
      9900,
    );
    expect(res.isPaid).toBe(true);
    expect(res.paidAmount).toBe(10000);
    expect(res.qpayPaymentId).toBe("p2");
  });

  it("returns unpaid when amount is missing and status is pending", () => {
    const res = evaluateQpayPaymentStatus(
      {
        rows: [{ payment_id: "p1", payment_status: "NEW", payment_amount: 9900 }],
      },
      9900,
    );
    expect(res.isPaid).toBe(false);
    expect(res.qpayPaymentId).toBeNull();
  });
});

describe("applyPromoToPlan", () => {
  it("returns base plan unchanged when promo is null or inactive", () => {
    expect(applyPromoToPlan({ basePrice: 9900, baseDays: 30, promo: null })).toEqual({
      finalPrice: 9900,
      finalDays: 30,
      appliedPromo: null,
      discountAmount: 0,
    });

    const inactive = applyPromoToPlan({
      basePrice: 9900,
      baseDays: 30,
      promo: { code: "OFF50", active: false, discount_percent: 50 },
    });
    expect(inactive.finalPrice).toBe(9900);
    expect(inactive.appliedPromo).toBeNull();
  });

  it("applies percentage discount and bonus days", () => {
    const res = applyPromoToPlan({
      basePrice: 10000,
      baseDays: 30,
      promo: {
        code: "VIP20",
        active: true,
        discount_percent: 20,
        bonus_days: 7,
      },
    });
    expect(res).toEqual({
      finalPrice: 8000,
      finalDays: 37,
      appliedPromo: "VIP20",
      discountPercent: 20,
      bonusDays: 7,
      discountAmount: 2000,
    });
  });

  it("rejects expired or exhausted promo codes", () => {
    const now = Date.parse("2026-06-01T00:00:00Z");
    const expired = applyPromoToPlan({
      basePrice: 9900,
      baseDays: 30,
      now,
      promo: {
        code: "OLD",
        active: true,
        discount_percent: 30,
        expires_at: "2026-05-01T00:00:00Z",
      },
    });
    expect(expired.expired).toBe(true);
    expect(expired.appliedPromo).toBeNull();
    expect(expired.finalPrice).toBe(9900);

    const exhausted = applyPromoToPlan({
      basePrice: 9900,
      baseDays: 30,
      now,
      promo: {
        code: "LIMITED",
        active: true,
        discount_percent: 30,
        max_uses: 5,
        used_count: 5,
      },
    });
    expect(exhausted.exhausted).toBe(true);
    expect(exhausted.appliedPromo).toBeNull();
  });

  it("clamps discount at 95% and minimum price at 100 MNT", () => {
    const res = applyPromoToPlan({
      basePrice: 1000,
      baseDays: 30,
      promo: {
        code: "MAXOUT",
        active: true,
        discount_percent: 100,
      },
    });
    expect(res.discountPercent).toBe(95);
    expect(res.finalPrice).toBe(100);
  });

  it("supports fixed discount_amount and is_active database column", () => {
    const res = applyPromoToPlan({
      basePrice: 6000,
      baseDays: 30,
      promo: {
        code: "SAVE1500",
        is_active: true,
        discount_percent: 0,
        discount_amount: 1500,
      },
    });
    expect(res).toEqual({
      finalPrice: 4500,
      finalDays: 30,
      appliedPromo: "SAVE1500",
      discountPercent: 0,
      bonusDays: 0,
      discountAmount: 1500,
    });
  });
});

describe("api/_shared/qpay runtime config", () => {
  it("detects Supabase project ref mismatch between VITE_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY", async () => {
    const mod = await import("../api/_shared/qpay.js");
    const qpay = mod.default || mod;
    const makeJwt = (ref) => {
      const h = Buffer.from(JSON.stringify({ alg: "HS256" })).toString("base64url");
      const p = Buffer.from(JSON.stringify({ ref, role: "service_role" })).toString("base64url");
      return `${h}.${p}.sig`;
    };

    const mismatch = qpay.getQpayRuntimeConfig({
      VITE_SUPABASE_URL: "https://lbyvrpbvgfpffjrioppf.supabase.co",
      SUPABASE_URL: "https://jtlwllzaxscxqtcoqpll.supabase.co",
      SUPABASE_SERVICE_ROLE_KEY: makeJwt("jtlwllzaxscxqtcoqpll"),
      QPAY_CLIENT_ID: "cid",
      QPAY_CLIENT_SECRET: "sec",
      QPAY_INVOICE_CODE: "INV",
    });
    expect(mismatch.supabaseUrl).toBe("https://lbyvrpbvgfpffjrioppf.supabase.co");
    expect(mismatch.projectMismatch).toBe(true);

    const matched = qpay.getQpayRuntimeConfig({
      VITE_SUPABASE_URL: "https://lbyvrpbvgfpffjrioppf.supabase.co",
      SUPABASE_SERVICE_ROLE_KEY: makeJwt("lbyvrpbvgfpffjrioppf"),
      QPAY_CLIENT_ID: "cid",
      QPAY_CLIENT_SECRET: "sec",
      QPAY_INVOICE_CODE: "INV",
    });
    expect(matched.projectMismatch).toBe(false);
    expect(matched.configured).toBe(true);
    expect(qpay.FALLBACK_PLANS["kat-secret-1m"]?.is_nsfw).toBe(true);

    const opaqueSecret = qpay.getQpayRuntimeConfig({
      VITE_SUPABASE_URL: "https://lbyvrpbvgfpffjrioppf.supabase.co",
      SUPABASE_SERVICE_ROLE_KEY: "sb_secret_example_opaque_key",
      QPAY_CLIENT_ID: "cid",
      QPAY_CLIENT_SECRET: "sec",
      QPAY_INVOICE_CODE: "INV",
    });
    expect(opaqueSecret.projectMismatch).toBe(false);
    expect(opaqueSecret.configured).toBe(true);
  });

  it("dispatches all QPay routes through unified api/qpay/[action].js and keeps total Vercel functions within Hobby limit (<= 12)", async () => {
    const fs = await import("fs");
    const path = await import("path");
    const { createRequire } = await import("module");
    const require = createRequire(import.meta.url);
    const qpayRouter = require("../api/qpay/[action].js");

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
      send(payload) {
        this.body = payload;
        return this;
      },
    });

    const statusRes = makeRes();
    await qpayRouter({ method: "GET", query: { action: "status" }, url: "/api/qpay/status" }, statusRes);
    expect(statusRes.statusCode).toBe(200);
    expect(typeof statusRes.body?.configured).toBe("boolean");

    const cbRes = makeRes();
    await qpayRouter({ method: "GET", query: { action: "callback" }, url: "/api/qpay/callback" }, cbRes);
    expect(cbRes.statusCode).toBe(200);
    expect(cbRes.body).toBe("SUCCESS");

    const unknownRes = makeRes();
    await qpayRouter({ method: "GET", query: { action: "nope" }, url: "/api/qpay/nope" }, unknownRes);
    expect(unknownRes.statusCode).toBe(404);

    // Count all non-_shared API route files to guarantee Vercel Hobby limit (<= 12) is never exceeded
    const walk = (dir) => {
      const files = [];
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        if (entry.name.startsWith("_")) continue;
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) files.push(...walk(full));
        else if (entry.name.endsWith(".js")) files.push(full);
      }
      return files;
    };
    const fnCount = walk(path.resolve("api")).length;
    expect(fnCount).toBeLessThanOrEqual(12);
  });

  it("sends QPay v2 required offset.page_limit (never page_size) in both Vercel API and Supabase Edge Function", async () => {
    const fs = await import("fs");
    const path = await import("path");
    const mod = await import("../api/_shared/qpay.js");
    const qpay = mod.default || mod;

    const payload = qpay.buildQpayCheckPayload("inv_abc_123");
    expect(payload).toEqual({
      object_type: "INVOICE",
      object_id: "inv_abc_123",
      offset: { page_number: 1, page_limit: 100 },
    });
    expect(payload.offset).not.toHaveProperty("page_size");

    // Verify exact live QPay v2 response format (string payment_amount like "6500.00")
    const paidRes = qpay.evaluateQpayPaid(
      {
        count: 1,
        paid_amount: 6500,
        rows: [
          {
            payment_id: "490652034649884",
            payment_status: "PAID",
            payment_amount: "6500.00",
          },
        ],
      },
      6500,
    );
    expect(paidRes).toEqual({
      isPaid: true,
      qpayPaymentId: "490652034649884",
      paidAmount: 6500,
    });

    // Guard against regression in both backend implementations
    const sharedSrc = fs.readFileSync(path.resolve("api/_shared/qpay.js"), "utf8");
    const edgeSrc = fs.readFileSync(
      path.resolve("supabase/functions/qpay/index.ts"),
      "utf8",
    );
    expect(sharedSrc).not.toContain("page_size");
    expect(edgeSrc).not.toContain("page_size");
    expect(sharedSrc).toContain("page_limit");
    expect(edgeSrc).toContain("page_limit");
  });
});
