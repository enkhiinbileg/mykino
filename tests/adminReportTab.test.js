import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import {
  mergeActivityEventLists,
  buildLegacyBackfillEvents,
  aggregateAdminActivityReport,
  buildMonthCalendarCells,
  buildAdminReportCsv,
  buildAdminReportShareText,
  logAdminActivitiesBatch,
  getLocalAdminActivityEvents,
  _resetAdminActivityStateForTests,
  LEGACY_ADMIN_ID,
} from "../src/utils/adminActivityLog.js";

const fetchDatasetMock = vi.fn();

vi.mock("../src/utils/supabase.js", async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    getSupabase: vi.fn(() => null),
    isSupabaseReady: vi.fn(() => false),
  };
});

describe("adminActivityLog utilities", () => {
  beforeEach(() => {
    localStorage.clear();
    _resetAdminActivityStateForTests();
  });

  it("deduplicates same admin adding video and subtitle for the same episode into 1 episode with both sources", async () => {
    const actor = { adminId: "admin-1", adminName: "Болд" };
    const ts1 = new Date("2026-12-06T10:00:00+08:00").getTime();
    const ts2 = new Date("2026-12-06T10:15:00+08:00").getTime();

    await logAdminActivitiesBatch(
      [
        {
          actionType: "episode_add",
          targetKey: "tv_312487_s1e1",
          tmdbId: 312487,
          mediaType: "tv",
          title: "Эцэст нь тэр бол эхнэр",
          season: 1,
          episode: 1,
          source: "video",
          timestamp: ts1,
          eventDate: "2026-12-06",
        },
      ],
      { actor },
    );

    await logAdminActivitiesBatch(
      [
        {
          actionType: "episode_add",
          targetKey: "tv_312487_s1e1",
          tmdbId: 312487,
          mediaType: "tv",
          title: "Эцэст нь тэр бол эхнэр",
          season: 1,
          episode: 1,
          source: "subtitle",
          timestamp: ts2,
          eventDate: "2026-12-06",
        },
      ],
      { actor },
    );

    const saved = getLocalAdminActivityEvents();
    expect(saved).toHaveLength(1);
    expect(saved[0].targetKey).toBe("tv_312487_s1e1");
    expect(saved[0].sources).toEqual(["video", "subtitle"]);
    expect(saved[0].timestamp).toBe(ts1);
  });

  it("aggregates daily per-admin hentai and episode counts, filters cleanly, and exports CSV", () => {
    const admins = [
      { id: "a1", full_name: "Админ Батаа", email: "bataa@example.com", is_admin: true },
      { id: "a2", full_name: "Админ Сараа", email: "saraa@example.com", is_admin: true },
    ];
    const attributed = mergeActivityEventLists([
      {
        adminId: "a1",
        adminName: "Админ Батаа",
        eventDate: "2026-12-06",
        timestamp: 1796560000000,
        actionType: "hentai_add",
        targetKey: "tv_100",
        tmdbId: 100,
        title: "Хентай А",
        sources: ["catalog"],
      },
      {
        adminId: "a1",
        adminName: "Админ Батаа",
        eventDate: "2026-12-06",
        timestamp: 1796560100000,
        actionType: "episode_add",
        targetKey: "tv_100_s1e1",
        tmdbId: 100,
        title: "Хентай А",
        season: 1,
        episode: 1,
        sources: ["video", "subtitle"],
      },
      {
        adminId: "a1",
        adminName: "Админ Батаа",
        eventDate: "2026-12-06",
        timestamp: 1796560200000,
        actionType: "episode_add",
        targetKey: "tv_100_s1e2",
        tmdbId: 100,
        title: "Хентай А",
        season: 1,
        episode: 2,
        sources: ["video"],
      },
      {
        adminId: "a2",
        adminName: "Админ Сараа",
        eventDate: "2026-12-05",
        timestamp: 1796470000000,
        actionType: "hentai_add",
        targetKey: "tv_200",
        tmdbId: 200,
        title: "Хентай Б",
        sources: ["catalog"],
      },
    ]);

    const legacy = buildLegacyBackfillEvents({
      catalogRows: [
        // Already attributed -> must NOT duplicate into legacy
        { item_key: "tv_100", tmdb_id: 100, media_type: "tv", custom_title: "Хентай А", added_at: 1796560000000 },
        // Old unattributed item -> included in legacy
        { item_key: "tv_300", tmdb_id: 300, media_type: "tv", custom_title: "Хуучин Хентай", added_at: 1796000000000 },
      ],
      subtitleRows: [
        { sub_key: "tv_300_s1e1", title: "Хуучин Хентай S1E1", updated_at: 1796000500000 },
      ],
      epMetaRows: [
        {
          sub_key: "__config_ep_meta_300",
          updated_at: 1796000600000,
          srt_content: JSON.stringify({
            s1e1: { videoUrl: "https://cdn.uzverse.site/tv/300/s1e1_1796000400000_ep1.mp4" },
          }),
        },
      ],
      attributedEvents: attributed,
    });

    // Legacy deduplicates tv_300_s1e1 from subtitle + epMeta into 1 legacy episode + 1 legacy hentai
    expect(legacy).toHaveLength(2);
    const legacyEp = legacy.find((e) => e.actionType === "episode_add");
    expect(legacyEp.sources.sort()).toEqual(["subtitle", "video"]);

    const fullReport = aggregateAdminActivityReport({
      attributedEvents: attributed,
      legacyEvents: legacy,
      admins,
      startDate: "2026-12-01",
      endDate: "2026-12-06",
      selectedAdminId: "all",
      includeLegacy: false,
      todayKey: "2026-12-06",
    });

    expect(fullReport.totals.hentaiCount).toBe(2);
    expect(fullReport.totals.episodeCount).toBe(2);
    expect(fullReport.totals.videoEpisodes).toBe(2);
    expect(fullReport.totals.subtitleEpisodes).toBe(1);
    expect(fullReport.totals.todayHentai).toBe(1);
    expect(fullReport.totals.todayEpisodes).toBe(2);
    expect(fullReport.totals.activeAdmins).toBe(2);
    expect(fullReport.totals.hasComparison).toBe(true);
    expect(fullReport.totals.hentaiDelta).toBe(2);
    expect(fullReport.totals.peakDay?.date).toBe("2026-12-06");
    expect(fullReport.totals.topAdmin?.adminName).toBe("Админ Батаа");
    expect(fullReport.dailyRows.map((d) => d.date)).toEqual(["2026-12-06", "2026-12-05"]);

    const calCells = buildMonthCalendarCells("2026-12", fullReport.calendarByDate, "2026-12-06");
    const dec6Cell = calCells.find((c) => c.date === "2026-12-06");
    expect(dec6Cell).toMatchObject({
      dayNum: 6,
      isToday: true,
      hentaiCount: 1,
      episodeCount: 2,
      level: 4,
    });

    const shareText = buildAdminReportShareText({
      report: fullReport,
      startDate: "2026-12-01",
      endDate: "2026-12-06",
    });
    expect(shareText).toContain("UZVERSE Админ тайлан (2026.12.01 – 2026.12.06)");
    expect(shareText).toContain("Админ Батаа — 1 хентай, 2 анги");

    const searched = aggregateAdminActivityReport({
      attributedEvents: attributed,
      admins,
      startDate: "2026-12-01",
      endDate: "2026-12-06",
      searchQuery: "Хентай Б",
      includeLegacy: false,
      todayKey: "2026-12-06",
    });
    expect(searched.totals.hentaiCount).toBe(1);
    expect(searched.totals.episodeCount).toBe(0);
    expect(searched.dailyRows).toHaveLength(1);
    expect(searched.dailyRows[0].date).toBe("2026-12-05");

    const csv = buildAdminReportCsv(fullReport.dailyRows);
    expect(csv.startsWith("\uFEFFОгноо,Админ")).toBe(true);
    expect(csv).toContain("Админ Батаа");
    expect(csv).toContain("Хентай А (S1E1)");
    expect(csv).toContain("Хентай А (S1E2)");

    // Including legacy adds the legacy bucket at the bottom
    const withLegacy = aggregateAdminActivityReport({
      attributedEvents: attributed,
      legacyEvents: legacy,
      admins,
      startDate: "",
      endDate: "",
      selectedAdminId: "all",
      includeLegacy: true,
      todayKey: "2026-12-06",
    });
    expect(withLegacy.totals.hentaiCount).toBe(3);
    expect(withLegacy.totals.episodeCount).toBe(3);
    expect(withLegacy.adminSummaries.at(-1).adminId).toBe(LEGACY_ADMIN_ID);
  });
});

describe("AdminReportTab component", () => {
  let container;
  let root;

  beforeEach(() => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    localStorage.clear();
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    fetchDatasetMock.mockReset();
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    container.remove();
  });

  it("renders per-admin and daily breakdown and expands to show added hentai & episode details", async () => {
    // Seed local activity so AdminReportTab loads it cleanly even when Supabase client is null
    await logAdminActivitiesBatch(
      [
        {
          actionType: "hentai_add",
          targetKey: "tv_777",
          tmdbId: 777,
          mediaType: "tv",
          title: "Туршилтын Хентай",
          source: "catalog",
        },
        {
          actionType: "episode_add",
          targetKey: "tv_777_s1e1",
          tmdbId: 777,
          mediaType: "tv",
          title: "Туршилтын Хентай",
          season: 1,
          episode: 1,
          source: "video",
        },
        {
          actionType: "episode_add",
          targetKey: "tv_777_s1e2",
          tmdbId: 777,
          mediaType: "tv",
          title: "Туршилтын Хентай",
          season: 1,
          episode: 2,
          source: "subtitle",
        },
      ],
      { actor: { adminId: "admin-xyz", adminName: "Тэст Админ" } },
    );

    const { default: AdminReportTab } = await import("../src/components/AdminReportTab.jsx");
    const onSelect = vi.fn();

    await act(async () => {
      root.render(
        React.createElement(AdminReportTab, {
          catalog: [
            {
              id: 777,
              media_type: "tv",
              title: "Туршилтын Хентай",
              poster_path: "/test_poster_777.jpg",
            },
          ],
          onSelect,
          onToast: vi.fn(),
        }),
      );
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });

    expect(container.textContent).toContain("Админ тайлан");
    expect(container.textContent).toContain("Тэст Админ");
    expect(container.textContent).toContain("1 хентай");
    expect(container.textContent).toContain("2 анги");
    expect(container.textContent).toContain("Сарын календарь");

    // Collapsed row preview shows visual poster thumbnail deduplicated as "Шинэ · 2 анги"
    const collapsedThumbImgs = container.querySelectorAll(".ar-thumb-img");
    expect(collapsedThumbImgs.length).toBe(1);
    expect(collapsedThumbImgs[0].getAttribute("src")).toContain("/test_poster_777.jpg");
    expect(container.textContent).toContain("Шинэ · 2 анги");

    // Switch to Bar Chart view
    const chartTab = Array.from(container.querySelectorAll('button[role="tab"]')).find((b) =>
      b.textContent.includes("График"),
    );
    expect(chartTab).toBeTruthy();
    await act(async () => {
      chartTab.click();
    });
    expect(container.textContent).toContain("Өдрийн идэвхийн график");

    // Expand daily row to inspect exact visual poster cards & episode series cards
    const expandTrigger = Array.from(container.querySelectorAll('[role="button"]')).find((el) =>
      el.textContent.includes("Дэлгэрэнгүй"),
    );
    expect(expandTrigger).toBeTruthy();

    await act(async () => {
      expandTrigger.click();
    });

    const posterCard = container.querySelector(".ar-poster-card");
    expect(posterCard).toBeTruthy();
    expect(posterCard.querySelector("img")?.getAttribute("src")).toContain("/test_poster_777.jpg");
    expect(container.querySelector(".ar-ep-series-poster img")?.getAttribute("src")).toContain(
      "/test_poster_777.jpg",
    );
    await act(async () => {
      posterCard.click();
    });
    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(onSelect.mock.calls[0][0].id).toBe(777);

    expect(container.textContent).toContain("Туршилтын Хентай");
    expect(container.textContent).toContain("S1E1");
    expect(container.textContent).toContain("S1E2");

    // Switch detail section to Spreadsheet Table view
    const tableTab = Array.from(container.querySelectorAll('button[role="tab"]')).find((b) =>
      b.textContent.includes("Хүснэгт"),
    );
    expect(tableTab).toBeTruthy();
    await act(async () => {
      tableTab.click();
    });
    expect(container.querySelector("table.ar-table")).toBeTruthy();
    expect(container.textContent).toContain("Нийт дүн");
  });
});
