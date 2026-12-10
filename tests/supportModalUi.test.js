import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const checkQpayPaymentMock = vi.fn();
const refreshProfileMock = vi.fn();
const adminFetchSupportTicketsMock = vi.fn();
const fetchSupportMessagesMock = vi.fn();
const adminApprovePaymentTicketMock = vi.fn();
const fetchUserSupportTicketsMock = vi.fn();

vi.mock("../src/utils/auth", () => ({
  useAuth: () => ({
    user: { id: "u-1", email: "user@example.com" },
    profile: {
      id: "u-1",
      email: "user@example.com",
      full_name: "Тэмүүлэн",
      unique_id: "88776655",
      is_vip: false,
      is_admin: true,
    },
    isAdmin: true,
    refreshProfile: refreshProfileMock,
  }),
  fetchPricingPlans: async () => [
    {
      id: "kat-plan-3m",
      title: "3 Сар VIP",
      price: 15000,
      duration_value: 3,
      duration_unit: "months",
      is_recommended: true,
      is_nsfw: false,
    },
    {
      id: "kat-secret-1m",
      title: "1 Сар Secret",
      price: 9000,
      duration_value: 1,
      duration_unit: "months",
      is_nsfw: true,
    },
  ],
  checkQpayPayment: (...args) => checkQpayPaymentMock(...args),
  isSecretPlan: (p) => Boolean(p?.is_nsfw) || /secret/i.test(String(p?.title || "")),
  hasActiveStandardVip: (p) => Boolean(p?.is_vip),
  hasActiveSecretVip: (p) => Boolean(p?.is_secret_vip),
}));

vi.mock("../src/utils/supabase", async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    getSupabase: () => null,
    isSupabaseReady: () => false,
    getSupabaseAuthHeaders: async () => ({ Authorization: "Bearer test" }),
  };
});

vi.mock("../src/utils/support", async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    fetchUserSupportTickets: (...args) => fetchUserSupportTicketsMock(...args),
    adminFetchSupportTickets: (...args) => adminFetchSupportTicketsMock(...args),
    fetchSupportMessages: (...args) => fetchSupportMessagesMock(...args),
    adminApprovePaymentTicket: (...args) => adminApprovePaymentTicketMock(...args),
    markSupportTicketRead: vi.fn(),
  };
});

import SupportModal from "../src/components/SupportModal.jsx";
import AdminSupportTab from "../src/components/AdminSupportTab.jsx";

async function flush(ms = 20) {
  await act(async () => {
    await new Promise((r) => setTimeout(r, ms));
  });
}

describe("SupportModal & AdminSupportTab UI integration", () => {
  let container;
  let root;

  beforeEach(() => {
    vi.clearAllMocks();
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    container.remove();
  });

  it("auto-reconciles pending QPay invoice on SupportModal open and pre-fills selected plan", async () => {
    checkQpayPaymentMock.mockResolvedValue({
      ok: true,
      paid: true,
      isSecret: false,
    });
    fetchUserSupportTicketsMock.mockResolvedValue({
      tickets: [],
      migrationMissing: false,
    });
    const onToast = vi.fn();

    await act(async () => {
      root.render(
        React.createElement(SupportModal, {
          initialContext: {
            mode: "new",
            forceNew: true,
            category: "payment_inquiry",
            plan: { id: "kat-plan-3m", title: "3 Сар VIP", price: 15000 },
            expectedAmount: 15000,
          },
          onClose: () => {},
          onToast,
        }),
      );
    });
    await flush();

    expect(checkQpayPaymentMock).toHaveBeenCalledWith(
      expect.objectContaining({ reconcilePending: true }),
    );
    expect(refreshProfileMock).toHaveBeenCalled();
    expect(container.textContent).toContain("Хүсэлт илгээх шаардлагагүй боллоо");
  });

  it("renders AdminSupportTab 3-pane view with AI verification, duplicate fraud alert, and 1-Click approval", async () => {
    const sampleTicket = {
      id: "t-100",
      ticket_no: 1055,
      user_id: "u-1",
      user_email: "viewer@example.com",
      user_name: "Бат-Эрдэнэ",
      user_unique_id: "88776655",
      category: "payment_receipt",
      status: "open",
      requested_tier: "vip",
      plan_id: "kat-plan-3m",
      plan_title: "3 Сар VIP",
      expected_amount: 15000,
      unread_by_admin: 1,
      granted_vip: false,
      ai_verification: {
        verdict: "verified_match",
        checks: {
          accountMatch: true,
          amountMatch: "exact",
          memoMatch: "unique_id",
        },
        detected: {
          bankName: "Хаан Банк",
          amount: 15000,
          recipientAccount: "5954613802",
          memo: "88776655",
          transactionDate: "2026-12-07",
          transactionRef: "TX-1234",
        },
      },
      duplicate_warning: {
        isDuplicate: true,
        matches: [
          {
            ticketNo: 1012,
            userEmail: "other@example.com",
            grantedVip: true,
          },
        ],
      },
      created_at: new Date().toISOString(),
      last_message_at: new Date().toISOString(),
    };

    adminFetchSupportTicketsMock.mockResolvedValue({
      tickets: [sampleTicket],
      migrationMissing: false,
    });
    fetchSupportMessagesMock.mockResolvedValue([
      {
        id: "m-1",
        ticket_id: "t-100",
        sender_role: "user",
        sender_name: "Бат-Эрдэнэ",
        body: "Хаан банкнаас 15,000 шилжүүллээ",
        attachments: [
          {
            file_name: "receipt.webp",
            mime_type: "image/webp",
            inline_data_url: "data:image/webp;base64,UklGRh4AAABXRUJQVlA4TBEAAAAvAAAAAAfQ//73v/+BiOh/AAA=",
          },
        ],
        created_at: new Date().toISOString(),
      },
    ]);
    adminApprovePaymentTicketMock.mockResolvedValue({
      ok: true,
      granted: true,
      planTitle: "3 Сар VIP",
    });

    const onToast = vi.fn();
    await act(async () => {
      root.render(React.createElement(AdminSupportTab, { onToast }));
    });
    await flush(220);

    expect(container.textContent).toContain("#UZ-1055");
    expect(container.textContent).toContain("Бүх мэдээлэл 100% таарсан");
    expect(container.textContent).toContain("ДАВХАРДСАН БАРИМТ");
    expect(container.textContent).toContain("#UZ-1012");

    const approveBtn = Array.from(container.querySelectorAll("button")).find((b) =>
      b.textContent.includes("Баталж Эрх Нээх"),
    );
    expect(approveBtn).toBeTruthy();

    await act(async () => {
      approveBtn.click();
    });
    await flush();

    expect(adminApprovePaymentTicketMock).toHaveBeenCalledWith(
      expect.objectContaining({
        ticket: expect.objectContaining({ id: "t-100" }),
        tier: "vip",
      }),
    );
    expect(onToast).toHaveBeenCalledWith(
      expect.stringContaining("#UZ-1055 батлагдаж"),
    );
  });

  it("supports mobile master-detail tab switching, compact receipt evidence bar, smart lenses, and pro lightbox HUD", async () => {
    const payTicket = {
      id: "t-201",
      ticket_no: 1088,
      user_id: "u-2",
      user_email: "mobile@example.com",
      user_name: "Сараа",
      user_unique_id: "55443322",
      category: "payment_receipt",
      status: "open",
      requested_tier: "secret",
      plan_id: "kat-secret-1m",
      plan_title: "1 Сар Secret",
      expected_amount: 9000,
      unread_by_admin: 2,
      granted_vip: false,
      ai_verification: {
        verdict: "verified_match",
        checks: {
          accountMatch: true,
          amountMatch: "exact",
          memoMatch: "unique_id",
        },
        detected: {
          bankName: "Голомт Банк",
          amount: 9000,
          recipientAccount: "5954613802",
          memo: "55443322",
          confidence: 0.98,
        },
      },
      created_at: new Date().toISOString(),
      last_message_at: new Date().toISOString(),
    };

    adminFetchSupportTicketsMock.mockResolvedValue({
      tickets: [payTicket],
      migrationMissing: false,
    });
    fetchSupportMessagesMock.mockResolvedValue([
      {
        id: "m-201",
        ticket_id: "t-201",
        sender_role: "user",
        sender_name: "Сараа",
        body: "Төлбөрийн баримт явууллаа",
        attachments: [
          {
            file_name: "golomt.webp",
            mime_type: "image/webp",
            inline_data_url:
              "data:image/webp;base64,UklGRh4AAABXRUJQVlA4TBEAAAAvAAAAAAfQ//73v/+BiOh/AAA=",
          },
        ],
        created_at: new Date().toISOString(),
      },
    ]);

    await act(async () => {
      root.render(React.createElement(AdminSupportTab, { onToast: vi.fn() }));
    });
    await flush(220);

    const grid = container.querySelector(".admin-support-3pane");
    expect(grid.getAttribute("data-mobile-view")).toBe("list");
    expect(container.textContent).toContain("🤖 Бэлэн (1)");
    expect(container.textContent).toContain("✓ Таарсан");
    expect(container.textContent).toContain("✓ Яг таарсан");
    expect(container.textContent).toContain("✓ ID таарсан");

    // Tapping a payment ticket card switches mobile view into detail -> verify tab
    const ticketCard = container.querySelector(".asup-ticket-card");
    await act(async () => {
      ticketCard.click();
    });
    expect(grid.getAttribute("data-mobile-view")).toBe("detail");
    expect(grid.getAttribute("data-mobile-tab")).toBe("verify");

    // Switch mobile detail tab to Chat
    const chatTabBtn = Array.from(
      container.querySelectorAll(".asup-mobile-seg-btn"),
    ).find((b) => b.textContent.includes("Чат"));
    await act(async () => {
      chatTabBtn.click();
    });
    expect(grid.getAttribute("data-mobile-tab")).toBe("chat");

    // Open Pro Receipt Lightbox from compact evidence bar
    const inspectBtn = container.querySelector(".asup-evidence-inspect-btn");
    expect(inspectBtn).toBeTruthy();
    await act(async () => {
      inspectBtn.click();
    });
    await flush();

    const lightbox = container.querySelector(".asup-lightbox-backdrop");
    expect(lightbox).toBeTruthy();
    expect(lightbox.textContent).toContain("#UZ-1088");
    expect(lightbox.textContent).toContain("9,000₮");

    // Back button returns mobile view to queue list
    const backBtn = container.querySelector(".asup-mobile-back-btn");
    await act(async () => {
      backBtn.click();
    });
    expect(grid.getAttribute("data-mobile-view")).toBe("list");
  });
});
