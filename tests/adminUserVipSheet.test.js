import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

vi.mock("../src/utils/auth", () => ({
  isSecretPlan: (p) =>
    Boolean(p?.is_nsfw) || /secret/i.test(String(p?.title || "")),
}));

import AdminUserVipSheet from "../src/components/AdminUserVipSheet.jsx";

describe("AdminUserVipSheet (Mobile-First VIP Grant Bottom Sheet)", () => {
  let container;
  let root;

  const samplePlans = [
    {
      id: "vip-1m",
      title: "1 Сар VIP",
      price: 6000,
      duration_value: 1,
      duration_unit: "months",
      is_nsfw: false,
    },
    {
      id: "vip-3m",
      title: "3 Сар VIP",
      price: 15000,
      duration_value: 3,
      duration_unit: "months",
      is_nsfw: false,
    },
    {
      id: "secret-1m",
      title: "1 Сар Secret",
      price: 9000,
      duration_value: 1,
      duration_unit: "months",
      is_nsfw: true,
    },
  ];

  const sampleUser = {
    id: "u-99",
    full_name: "Болдбаатар",
    email: "bold@example.com",
    unique_id: "96673031",
    is_vip: true,
    vip_expiration: new Date(Date.now() + 10 * 86400000).toISOString(),
    is_secret_vip: false,
    is_anime_vip: false,
    is_admin: false,
  };

  const sampleVipStatus = {
    activeVip: true,
    isLifetime: false,
    daysLeft: 10,
    expStr: "2026.12.20",
    activeSecret: false,
    isSecretLifetime: false,
    secretDaysLeft: null,
    secretExpStr: null,
    activeAnime: false,
    isAnimeLifetime: false,
    animeDaysLeft: null,
    animeExpStr: null,
    isOnline: true,
  };

  beforeEach(() => {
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

  it("lets admin switch tiers, tap visual plan cards, add note preset, and grant VIP in 2 taps", async () => {
    const onGrant = vi.fn().mockResolvedValue({
      ok: true,
      packageTitle: "1 Сар Secret",
    });

    await act(async () => {
      root.render(
        React.createElement(AdminUserVipSheet, {
          user: sampleUser,
          vipStatus: sampleVipStatus,
          vipPlans: samplePlans,
          initialTier: "vip",
          initialMode: "plan",
          initialPlanId: "vip-1m",
          onGrant,
          onRevoke: vi.fn(),
          onToggleAdmin: vi.fn(),
          onCopyField: vi.fn(),
          onClose: vi.fn(),
        }),
      );
    });

    expect(container.textContent).toContain("Болдбаатар");
    expect(container.textContent).toContain("ID: 96673031");
    expect(container.textContent).toContain("1 Сар VIP");
    expect(container.textContent).toContain("3 Сар VIP");

    // Switch tier to Secret (18+)
    const secretBtn = Array.from(
      container.querySelectorAll(".avip-tier-choice"),
    ).find((b) => b.textContent.includes("Secret"));
    await act(async () => {
      secretBtn.click();
    });

    // Visual plan card switches automatically to Secret plan
    expect(container.textContent).toContain("1 Сар Secret");
    expect(container.textContent).toContain("9,000₮");

    // Pick 1-tap note preset
    const qpayChip = Array.from(
      container.querySelectorAll(".avip-note-chip"),
    ).find((b) => b.textContent === "QPay");
    await act(async () => {
      qpayChip.click();
    });

    // Tap sticky bottom confirm button
    const confirmBtn = container.querySelector(".avip-sheet-confirm-btn");
    expect(confirmBtn.textContent).toContain("1 Сар Secret");

    await act(async () => {
      confirmBtn.click();
    });

    expect(onGrant).toHaveBeenCalledWith(
      sampleUser,
      expect.objectContaining({
        tier: "secret",
        note: "QPay",
        plan: expect.objectContaining({ id: "secret-1m" }),
      }),
    );
    expect(container.textContent).toContain("амжилттай олголоо");
  });

  it("supports custom days stepper and safe 2-step VIP revocation on the Manage tab", async () => {
    const onGrant = vi.fn().mockResolvedValue({ ok: true });
    const onRevoke = vi.fn().mockResolvedValue(undefined);

    await act(async () => {
      root.render(
        React.createElement(AdminUserVipSheet, {
          user: sampleUser,
          vipStatus: sampleVipStatus,
          vipPlans: samplePlans,
          initialTier: "vip",
          initialMode: "days",
          initialDays: 30,
          onGrant,
          onRevoke,
          onToggleAdmin: vi.fn(),
          onCopyField: vi.fn(),
          onClose: vi.fn(),
        }),
      );
    });

    // Live stacked expiration preview mentions "+30 хоног сунгана"
    expect(container.textContent).toContain("+30 хоног сунгана");

    // Increment custom days by +1 via stepper button
    const plusBtn = container.querySelector('button[aria-label="1 хоног нэмэх"]');
    await act(async () => {
      plusBtn.click();
    });
    expect(container.textContent).toContain("+31 хоног");

    // Switch to Manage/Revoke tab
    const manageTab = Array.from(
      container.querySelectorAll(".avip-sheet-tab"),
    ).find((b) => b.textContent.includes("Цуцлах"));
    await act(async () => {
      manageTab.click();
    });

    // First click opens confirmation, second click revokes
    const triggerBtn = container.querySelector(".avip-revoke-trigger");
    expect(triggerBtn).toBeTruthy();
    await act(async () => {
      triggerBtn.click();
    });
    expect(onRevoke).not.toHaveBeenCalled();

    const confirmYes = container.querySelector(".avip-revoke-yes");
    await act(async () => {
      confirmYes.click();
    });
    expect(onRevoke).toHaveBeenCalledWith(sampleUser, "vip");
  });
});
