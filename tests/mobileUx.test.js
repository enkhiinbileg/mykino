import { describe, expect, it, afterEach, vi } from "vitest";
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import MongolSubtitleOverlay from "../src/components/MongolSubtitleOverlay.jsx";
import NativeHlsPlayer from "../src/components/NativeHlsPlayer.jsx";
import SearchModal from "../src/components/SearchModal.jsx";
import MobileCategoryBar from "../src/components/MobileCategoryBar.jsx";
import Sidebar from "../src/components/Sidebar.jsx";
import VipModal from "../src/components/VipModal.jsx";
import {
  AuthProvider,
  FALLBACK_PRICING_PLANS,
  hasActiveStandardVip,
  hasActiveSecretVip,
  isSecretPlan,
} from "../src/utils/auth.jsx";
import { PlayerFullscreenDock } from "../src/components/PlayerFullscreenBar.jsx";
import { EpisodeCard } from "../src/pages/TVPage.jsx";

describe("Mobile UX/UI components", () => {
  afterEach(() => {
    vi.useRealTimers();
    localStorage.clear();
  });

  it("toggles collapsible mobile subtitle tuning drawer and syncs toolbar visibility with native HUD", async () => {
    vi.useFakeTimers();
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    const subKey = "tv_888001_s1e1";
    localStorage.setItem(
      `mongolSrt_${subKey}`,
      "1\n00:00:01,000 --> 00:00:15,000\nТуршилтын хадмал\n",
    );

    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);

    try {
      await act(async () => {
        root.render(
          React.createElement(MongolSubtitleOverlay, {
            subKey,
            webviewLoading: false,
            mediaTitle: "Аканэ хүнд байдалд",
            mediaOverview: "Тайлбар",
            episodeLabel: "Бүлэг 1 · Анги 1",
            nativePlayback: {
              active: true,
              isNativeVideo: true,
              currentTime: 5,
              duration: 1400,
              paused: false,
              controlsVisible: false,
            },
          }),
        );
        await vi.advanceTimersByTimeAsync(50);
      });

      const toolbar = container.querySelector(".mn-sub-toolbar");
      expect(toolbar).toBeTruthy();
      expect(toolbar.classList.contains("visible")).toBe(false);
      expect(toolbar.classList.contains("expanded")).toBe(false);

      // Controls become visible -> compact toolbar shows, extra tools remain collapsed
      await act(async () => {
        root.render(
          React.createElement(MongolSubtitleOverlay, {
            subKey,
            webviewLoading: false,
            mediaTitle: "Аканэ хүнд байдалд",
            mediaOverview: "Тайлбар",
            episodeLabel: "Бүлэг 1 · Анги 1",
            nativePlayback: {
              active: true,
              isNativeVideo: true,
              currentTime: 5,
              duration: 1400,
              paused: false,
              controlsVisible: true,
            },
          }),
        );
      });
      expect(toolbar.classList.contains("visible")).toBe(true);
      expect(toolbar.classList.contains("expanded")).toBe(false);

      const moreBtn = container.querySelector(".mn-sub-more-btn");
      const extraTray = container.querySelector(".mn-sub-tools-extra");
      expect(moreBtn).toBeTruthy();
      expect(extraTray?.classList.contains("open")).toBe(false);
      expect(moreBtn.getAttribute("aria-expanded")).toBe("false");

      // Tapping mobile settings icon expands the subtitle tuning tray
      await act(async () => {
        moreBtn.click();
      });
      expect(toolbar.classList.contains("expanded")).toBe(true);
      expect(extraTray?.classList.contains("open")).toBe(true);
      expect(moreBtn.getAttribute("aria-expanded")).toBe("true");

      // Pausing for >2.2s renders native pause overlay class cleanly
      await act(async () => {
        root.render(
          React.createElement(MongolSubtitleOverlay, {
            subKey,
            webviewLoading: false,
            mediaTitle: "Аканэ хүнд байдалд",
            mediaOverview: "Тайлбар",
            episodeLabel: "Бүлэг 1 · Анги 1",
            nativePlayback: {
              active: true,
              isNativeVideo: true,
              currentTime: 5,
              duration: 1400,
              paused: true,
              controlsVisible: true,
            },
          }),
        );
      });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(2300);
      });
      const pauseOverlay = container.querySelector(".mn-pause-overlay");
      expect(pauseOverlay).toBeTruthy();
      expect(pauseOverlay.classList.contains("mn-pause-overlay--native")).toBe(true);
    } finally {
      await act(async () => {
        root.unmount();
      });
      container.remove();
    }
  });

  it("renders NativeHlsPlayer with center touch transport and custom progress scrub bar", () => {
    const html = renderToStaticMarkup(
      React.createElement(NativeHlsPlayer, {
        src: "https://example.com/video.mp4",
        playerWrapRef: { current: null },
      }),
    );
    expect(html).toContain("native-hls-top-scrim");
    expect(html).toContain("native-hls-center-controls");
    expect(html).toContain("native-hls-center-btn--play");
    expect(html).toContain("native-hls-center-btn--skip");
    expect(html).toContain("native-hls-progress-wrap");
    expect(html).toContain("native-hls-track");
    expect(html).toContain("native-hls-fill");
  });

  it("separates SearchModal input row from filter row and marks desktop ESC hint", () => {
    const html = renderToStaticMarkup(
      React.createElement(SearchModal, {
        apiKey: "",
        onSelect: () => {},
        onClose: () => {},
        offline: false,
      }),
    );
    expect(html).toContain("search-input-row");
    expect(html).toContain("search-filter-row");
    expect(html).toContain("search-hint-kbd");
  });

  it("supports native modifier class on PlayerFullscreenDock and corner VIP pill on EpisodeCard", () => {
    const dockHtml = renderToStaticMarkup(
      React.createElement(PlayerFullscreenDock, {
        playerFullscreen: false,
        setPlayerFullscreen: () => {},
        playerWrapRef: { current: null },
        className: "player-fs-dock--native",
      }),
    );
    expect(dockHtml).toContain("player-fs-dock player-fs-dock--native");

    const epHtml = renderToStaticMarkup(
      React.createElement(EpisodeCard, {
        ep: {
          episode_number: 1,
          name: "Маомао",
          overview: "Тайлбар",
          air_date: "2023-10-22",
        },
        itemId: 220542,
        selectedSeason: 1,
        epPct: 0,
        epWatched: false,
        playing: false,
        selectedEpNumber: null,
        downloadsByEpisodeKey: new Map(),
        restricted: false,
        isVip: false,
        onPlay: () => {},
        onContextMenu: () => {},
        onGoToDownloads: () => {},
      }),
    );
    expect(epHtml).toContain("episode-vip-pill");
    expect(epHtml).not.toContain("episode-playing-badge");
  });

  it("opens 2-column category bottom sheet and touch filter sheet with live counts and 1-tap reset", async () => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);

    const onSelectCategory = vi.fn();
    const onSelectYear = vi.fn();
    const onSelectMinRating = vi.fn();
    const onToggleMongolSubs = vi.fn();
    const onClearAllFilters = vi.fn();

    try {
      await act(async () => {
        root.render(
          React.createElement(MobileCategoryBar, {
            activeCategory: "all",
            onSelectCategory,
            categoryCounts: { all: 42, kdrama: 14, movies: 12, top10: 10 },
            yearBuckets: { years: ["2026", "2025"], decades: [{ id: "2020s", label: "2020-оод он" }] },
            selectedYear: "all",
            onSelectYear,
            selectedMinRating: "all",
            onSelectMinRating,
            onlyMongolSubs: false,
            onToggleMongolSubs,
            onClearAllFilters,
            visibleCount: 42,
          }),
        );
      });

      // No clunky native <select> elements inside mobile category bar
      expect(container.querySelector("select")).toBeNull();
      expect(container.querySelector(".kat-mobile-cat-reset")).toBeNull();

      // Open Category Picker Bottom Sheet
      const catTrigger = container.querySelector(".kat-mobile-cat-trigger");
      expect(catTrigger).toBeTruthy();
      expect(catTrigger.textContent).toContain("Ангилал");

      await act(async () => {
        catTrigger.click();
      });

      const catCards = document.body.querySelectorAll(".kat-cat-card");
      expect(catCards.length).toBe(9);
      const moviesCard = Array.from(catCards).find((c) => c.textContent?.includes("Кино"));
      expect(moviesCard).toBeTruthy();
      expect(moviesCard.textContent).toContain("12");

      await act(async () => {
        moviesCard.click();
      });
      expect(onSelectCategory).toHaveBeenCalledWith("movies");
      // Sheet auto-closes after picking a category
      expect(document.body.querySelector(".kat-sheet--categories")).toBeNull();

      // Re-render with active category + active filters -> shows 1-tap reset, badge count, and active pills
      await act(async () => {
        root.render(
          React.createElement(MobileCategoryBar, {
            activeCategory: "movies",
            onSelectCategory,
            categoryCounts: { all: 42, kdrama: 14, movies: 12, top10: 10 },
            yearBuckets: { years: ["2026", "2025"], decades: [{ id: "2020s", label: "2020-оод он" }] },
            selectedYear: "2026",
            onSelectYear,
            selectedMinRating: "8",
            onSelectMinRating,
            onlyMongolSubs: true,
            onToggleMongolSubs,
            onClearAllFilters,
            visibleCount: 5,
          }),
        );
      });

      const resetBtn = container.querySelector(".kat-mobile-cat-reset");
      expect(resetBtn).toBeTruthy();
      expect(container.querySelector(".kat-mobile-cat-trigger")?.textContent).toContain("Кино");
      expect(container.querySelector(".kat-mobile-filter-badge")?.textContent).toBe("3");
      expect(container.querySelectorAll(".kat-mobile-active-pill").length).toBe(3);

      // Open Filter Bottom Sheet and verify touch switches & pills
      const filterTrigger = container.querySelector(".kat-mobile-filter-trigger");
      await act(async () => {
        filterTrigger.click();
      });
      const filterSheet = document.body.querySelector(".kat-sheet--filters");
      expect(filterSheet).toBeTruthy();
      expect(filterSheet.querySelector(".kat-sheet-apply-btn")?.textContent).toContain("5");

      const subSwitch = filterSheet.querySelector(".kat-filter-switch-card");
      await act(async () => {
        subSwitch.click();
      });
      expect(onToggleMongolSubs).toHaveBeenCalledTimes(1);

      const resetFiltersBtn = filterSheet.querySelector(".kat-sheet-reset-btn");
      await act(async () => {
        resetFiltersBtn.click();
      });
      expect(onClearAllFilters).toHaveBeenCalledTimes(1);
    } finally {
      await act(async () => {
        root.unmount();
      });
      container.remove();
    }
  });

  it("replaces Хайлт with Ангилал and Тохиргоо with Багц in mobile bottom nav", async () => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    const onSelectCategory = vi.fn();
    const onOpenVip = vi.fn();

    try {
      await act(async () => {
        root.render(
          React.createElement(
            AuthProvider,
            null,
            React.createElement(Sidebar, {
              page: "home",
              activeCategory: "all",
              onSelectCategory,
              onNavigate: vi.fn(),
              onSearch: vi.fn(),
              onOpenVip,
              savedList: [],
            }),
          ),
        );
      });

      const bottomNav = container.querySelector(".kat-mobile-bottom-nav");
      expect(bottomNav).toBeTruthy();
      expect(bottomNav.textContent).not.toContain("Хайлт");
      expect(bottomNav.textContent).not.toContain("Тохиргоо");
      expect(bottomNav.textContent).toContain("Ангилал");
      expect(bottomNav.textContent).toContain("Багц");

      const catTab = Array.from(bottomNav.querySelectorAll("button")).find(
        (b) => b.textContent?.includes("Ангилал"),
      );
      expect(catTab).toBeTruthy();

      await act(async () => {
        catTab.click();
      });

      const sheet = document.body.querySelector(".kat-sheet--categories");
      expect(sheet).toBeTruthy();
      const kdramaOption = Array.from(sheet.querySelectorAll(".kat-cat-card")).find(
        (c) => c.textContent?.includes("К-Драма"),
      );
      expect(kdramaOption).toBeTruthy();

      await act(async () => {
        kdramaOption.click();
      });

      expect(onSelectCategory).toHaveBeenCalledWith("kdrama");
      expect(document.body.querySelector(".kat-sheet--categories")).toBeNull();

      const bagtsTab = Array.from(bottomNav.querySelectorAll("button")).find(
        (b) => b.textContent?.includes("Багц"),
      );
      expect(bagtsTab).toBeTruthy();
      await act(async () => {
        bagtsTab.click();
      });
      expect(onOpenVip).toHaveBeenCalledTimes(1);
    } finally {
      await act(async () => {
        root.unmount();
      });
      container.remove();
    }
  });

  it("separates Secret (18+ Porn & Hentai) subscription access from standard VIP", () => {
    const now = Date.now();
    const future = new Date(now + 10 * 24 * 60 * 60 * 1000).toISOString();
    const past = new Date(now - 24 * 60 * 60 * 1000).toISOString();

    // Standard VIP does NOT unlock Secret (18+)
    const standardOnly = { is_vip: true, vip_expiration: future, is_secret_vip: false };
    expect(hasActiveStandardVip(standardOnly, now)).toBe(true);
    expect(hasActiveSecretVip(standardOnly, now)).toBe(false);

    // Secret VIP unlocks 18+ independently without granting standard VIP
    const secretOnly = { is_vip: false, is_secret_vip: true, secret_vip_expiration: future };
    expect(hasActiveStandardVip(secretOnly, now)).toBe(false);
    expect(hasActiveSecretVip(secretOnly, now)).toBe(true);

    // Expired Secret VIP returns false
    const expiredSecret = { is_secret_vip: true, secret_vip_expiration: past };
    expect(hasActiveSecretVip(expiredSecret, now)).toBe(false);

    // Fallback plans include both standard VIP and Secret plans
    const secretPlans = FALLBACK_PRICING_PLANS.filter((p) => isSecretPlan(p));
    const standardPlans = FALLBACK_PRICING_PLANS.filter((p) => !isSecretPlan(p));
    expect(secretPlans.length).toBeGreaterThanOrEqual(3);
    expect(standardPlans.length).toBeGreaterThanOrEqual(3);

    // EpisodeCard renders Secret pill when locked on adult/hentai content
    const secretEpHtml = renderToStaticMarkup(
      React.createElement(EpisodeCard, {
        ep: { episode_number: 1, name: "Анги 1", overview: "", air_date: "2024-01-01" },
        itemId: 999999,
        selectedSeason: 1,
        epPct: 0,
        epWatched: false,
        playing: false,
        selectedEpNumber: null,
        downloadsByEpisodeKey: new Map(),
        restricted: false,
        isVip: false,
        isSecretContent: true,
        onPlay: () => {},
        onContextMenu: () => {},
        onGoToDownloads: () => {},
      }),
    );
    expect(secretEpHtml).toContain("episode-vip-pill--secret");
    expect(secretEpHtml).toContain("Secret");

    // VipModal supports opening directly on the Secret tab
    const modalHtml = renderToStaticMarkup(
      React.createElement(
        AuthProvider,
        null,
        React.createElement(VipModal, {
          initialTab: "secret",
          onClose: () => {},
        }),
      ),
    );
    expect(modalHtml).toContain("SECRET (18+)");
  });

  it("converts SRT subtitles cleanly to WebVTT for native iOS fullscreen tracks", async () => {
    const mod = await import("../api/subtitles/vtt.js");
    const convertSrtToWebVtt = mod.convertSrtToWebVtt || mod.default?.convertSrtToWebVtt;
    const vtt = convertSrtToWebVtt(
      "\uFEFF1\r\n00:00:36,200 --> 00:00:39,500\r\n{\\an8}Хөөе, та хоёр нэг л сэжигтэй байх чинь?\r\n",
    );
    expect(vtt.startsWith("WEBVTT\n\n")).toBe(true);
    expect(vtt).toContain("00:00:36.200 --> 00:00:39.500");
    expect(vtt).toContain("Хөөе, та хоёр нэг л сэжигтэй байх чинь?");
    expect(vtt).not.toContain("{\\an8}");
  });

  it("uses iPhone native webkitEnterFullscreen when div.requestFullscreen is absent, and auto-rotates CSS landscape fallback on portrait phones", async () => {
    const {
      toggleContainerFullscreen,
      exitAnyFullscreen,
    } = await import("../src/utils/playerFullscreen.js");

    // 1. iPhone native video fullscreen path
    const beforeNative = vi.fn();
    const enterNativeVideoFs = vi.fn();
    const wrapNoDivFs = document.createElement("div");
    wrapNoDivFs.requestFullscreen = undefined;
    wrapNoDivFs.webkitRequestFullscreen = undefined;
    const mockVideo = {
      readyState: 2,
      webkitDisplayingFullscreen: false,
      webkitEnterFullscreen: enterNativeVideoFs,
    };

    const entered = toggleContainerFullscreen({
      wrapEl: wrapNoDivFs,
      videoEl: mockVideo,
      isCssFullscreen: false,
      setCssFullscreen: vi.fn(),
      onBeforeNativeVideoFullscreen: beforeNative,
    });
    expect(entered).toBe(true);
    expect(beforeNative).toHaveBeenCalledTimes(1);
    expect(enterNativeVideoFs).toHaveBeenCalledTimes(1);

    // 2. Portrait phone CSS 90deg auto-rotated landscape fallback (when preferCssLandscape or iframe embed)
    const origMatchMedia = window.matchMedia;
    const origInnerW = window.innerWidth;
    const origInnerH = window.innerHeight;
    window.matchMedia = vi.fn().mockReturnValue({ matches: true });
    Object.defineProperty(window, "innerWidth", { value: 390, configurable: true });
    Object.defineProperty(window, "innerHeight", { value: 844, configurable: true });

    try {
      const setCss = vi.fn();
      toggleContainerFullscreen({
        wrapEl: wrapNoDivFs,
        videoEl: mockVideo,
        isCssFullscreen: false,
        setCssFullscreen: setCss,
        preferCssLandscape: true,
      });
      expect(setCss).toHaveBeenCalledWith(true);
      expect(document.documentElement.getAttribute("data-player-fullscreen")).toBe("1");
      expect(document.documentElement.getAttribute("data-player-rotated")).toBe("1");

      exitAnyFullscreen(setCss);
      expect(document.documentElement.getAttribute("data-player-fullscreen")).toBeNull();
      expect(document.documentElement.getAttribute("data-player-rotated")).toBeNull();
    } finally {
      window.matchMedia = origMatchMedia;
      Object.defineProperty(window, "innerWidth", { value: origInnerW, configurable: true });
      Object.defineProperty(window, "innerHeight", { value: origInnerH, configurable: true });
    }

    // 3. NativeHlsPlayer renders same-origin WebVTT <track> when subKey & subEnabled are set
    const htmlWithTrack = renderToStaticMarkup(
      React.createElement(NativeHlsPlayer, {
        src: "https://example.com/video.mp4",
        subKey: "tv_12345_s1e1",
        subEnabled: true,
        playerWrapRef: { current: null },
      }),
    );
    expect(htmlWithTrack).toContain("/api/subtitles/vtt?key=tv_12345_s1e1");
    expect(htmlWithTrack).toContain('srcLang="mn"');
  });
});
