import { describe, expect, it, afterEach, vi } from "vitest";
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import {
  R2_PRICING,
  calculateR2MonthlyCost,
  aggregateR2ObjectsToStats,
  formatDecimalGB,
  formatMntAmount,
  saveUsdToMntRate,
  loadSavedUsdToMntRate,
} from "../src/utils/cloudflareStats.js";
import AdminCloudflareStatsTab from "../src/components/AdminCloudflareStatsTab.jsx";

vi.mock("../src/utils/supabase.js", async () => {
  const actual = await vi.importActual("../src/utils/supabase.js");
  return {
    ...actual,
    getSupabaseAuthHeaders: vi.fn(async () => ({
      Authorization: "Bearer test-admin-jwt",
    })),
  };
});

describe("Cloudflare R2 Storage & Cost Statistics", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    localStorage.clear();
  });

  it("calculates official Cloudflare R2 monthly cost with 10 GB free tier and ceiling GB-month rounding", () => {
    // Under 10 GB free tier -> $0.00 / ₮0
    const freeRes = calculateR2MonthlyCost({
      totalBytes: 7_500_000_000, // 7.5 GB
      usdToMnt: 3500,
    });
    expect(freeRes.storageGB).toBe(7.5);
    expect(freeRes.freeRemainingGB).toBe(2.5);
    expect(freeRes.billableStorageGBBilled).toBe(0);
    expect(freeRes.totalMonthlyUsd).toBe(0);
    expect(freeRes.totalMonthlyMnt).toBe(0);
    expect(freeRes.withinFreeTier).toBe(true);

    // 37.51 GB (real mykino-videos size) -> 27.51 GB billable -> rounds up to 28 GB * $0.015 = $0.42 -> ₮1,470
    const realRes = calculateR2MonthlyCost({
      totalBytes: 37_510_270_917,
      usdToMnt: 3500,
    });
    expect(realRes.storageGB).toBeCloseTo(37.51, 2);
    expect(realRes.billableStorageGBBilled).toBe(28);
    expect(realRes.storageCostUsd).toBeCloseTo(0.42, 4);
    expect(realRes.totalMonthlyMnt).toBe(1470);
    expect(realRes.egressCostUsd).toBe(0);

    // Heavy traffic: 500 GB extra + 25M Class B reads + 2.2M Class A writes + 5000 GB egress
    const heavyRes = calculateR2MonthlyCost({
      totalBytes: 100_000_000_000, // 100 GB
      extraGB: 500, // total 600 GB -> 590 billable -> $8.85
      classAOps: 2_200_000, // 1.2M billable -> ceil 2M * $4.50 = $9.00
      classBOps: 25_000_000, // 15M billable -> ceil 15M * $0.36 = $5.40
      egressGB: 5000, // R2 = $0, S3 = $450 saved
      usdToMnt: 3500,
    });
    expect(heavyRes.billableStorageGBBilled).toBe(590);
    expect(heavyRes.storageCostUsd).toBeCloseTo(8.85, 2);
    expect(heavyRes.classACostUsd).toBeCloseTo(9.0, 2);
    expect(heavyRes.classBCostUsd).toBeCloseTo(5.4, 2);
    expect(heavyRes.egressCostUsd).toBe(0);
    expect(heavyRes.s3EgressSavedUsd).toBeCloseTo(450, 2);
    expect(heavyRes.totalMonthlyUsd).toBeCloseTo(23.25, 2);
    expect(heavyRes.totalMonthlyMnt).toBe(Math.round(23.25 * 3500));

    // Exchange rate persistence & formatters
    expect(saveUsdToMntRate(3620)).toBe(3620);
    expect(loadSavedUsdToMntRate()).toBe(3620);
    expect(formatDecimalGB(R2_PRICING.BYTES_PER_DECIMAL_GB * 37.51)).toBe("37.51 GB");
    expect(formatMntAmount(1470)).toBe("₮1,470");
  });

  it("aggregates R2 objects by folder, title, month, and largest/recent files cleanly", () => {
    const agg = aggregateR2ObjectsToStats([
      {
        key: "tv/276284/s1e1_episode_01.mp4",
        size: 400_000_000,
        uploaded: "2026-12-08T10:00:00Z",
      },
      {
        key: "tv/276284/s1e2_episode_02.mp4",
        size: 350_000_000,
        uploaded: "2026-12-09T10:00:00Z",
      },
      {
        key: "movie/916224/suzume.mkv",
        size: 2_500_000_000,
        uploaded: "2026-12-09T09:00:00Z",
      },
    ]);

    expect(agg.totalObjects).toBe(3);
    expect(agg.totalBytes).toBe(3_250_000_000);
    expect(agg.categories.tv.count).toBe(2);
    expect(agg.categories.movie.count).toBe(1);
    expect(agg.byTitle[0]).toMatchObject({
      key: "movie_916224",
      mediaType: "movie",
      tmdbId: 916224,
      totalBytes: 2_500_000_000,
    });
    expect(agg.byTitle[1]).toMatchObject({
      key: "tv_276284",
      fileCount: 2,
      totalBytes: 750_000_000,
    });
    expect(agg.largestFiles[0].key).toBe("movie/916224/suzume.mkv");
    expect(agg.recentFiles[0].key).toBe("tv/276284/s1e2_episode_02.mp4");
  });

  it("renders AdminCloudflareStatsTab with live GB, MNT cost, simulator, and matched catalog titles", async () => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;

    const mockStats = aggregateR2ObjectsToStats([
      {
        key: "tv/276284/s1e1_episode_01.mp4",
        size: 20_000_000_000,
        uploaded: "2026-12-08T10:00:00Z",
      },
      {
        key: "movie/916224/suzume.mkv",
        size: 17_510_000_000,
        uploaded: "2026-12-09T09:00:00Z",
      },
    ]);

    vi.spyOn(globalThis, "fetch").mockImplementation(async (url) => {
      if (String(url).includes("/stats")) {
        return new Response(JSON.stringify(mockStats), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      return new Response(JSON.stringify({ ok: false }), { status: 404 });
    });

    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);

    try {
      await act(async () => {
        root.render(
          React.createElement(AdminCloudflareStatsTab, {
            catalog: [
              { id: 276284, media_type: "tv", customTitle: "Цусны хамаарал" },
              { id: 916224, media_type: "movie", customTitle: "Сүзүмэ" },
            ],
            onToast: vi.fn(),
          }),
        );
        await new Promise((r) => setTimeout(r, 40));
      });

      expect(container.textContent).toContain("Cloudflare R2 Статистик & Зардал");
      expect(container.textContent).toContain("37.51");
      expect(container.textContent).toContain("₮1,470");
      expect(container.textContent).toContain("$0.42");
      expect(container.textContent).toContain("Цусны хамаарал");
      expect(container.textContent).toContain("Сүзүмэ");

      // Click "+500 GB" simulator preset and confirm projected cost updates
      const sim500 = Array.from(container.querySelectorAll(".cf-sim-chip")).find(
        (b) => b.textContent?.trim() === "+500 GB",
      );
      expect(sim500).toBeTruthy();
      await act(async () => {
        sim500.click();
      });
      // 37.51 + 500 = 537.51 GB -> 528 billable GB * $0.015 = $7.92 -> ₮27,720
      expect(container.textContent).toContain("₮27,720");
    } finally {
      await act(async () => {
        root.unmount();
      });
      container.remove();
    }
  });
});
