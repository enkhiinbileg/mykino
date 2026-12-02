import { describe, expect, it, afterEach, vi } from "vitest";
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import MongolSubtitleOverlay from "../src/components/MongolSubtitleOverlay.jsx";
import NativeHlsPlayer from "../src/components/NativeHlsPlayer.jsx";
import SearchModal from "../src/components/SearchModal.jsx";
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
});
