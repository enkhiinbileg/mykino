import { describe, expect, it, afterEach, vi } from "vitest";
import fs from "node:fs";
import path from "node:path";
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import {
  buildContinueWatchingList,
  formatContinueBadge,
  formatContinueStatus,
  formatWatchTime,
  getProgressKey,
  getSavedPlaybackTimes,
  savePlaybackTimes,
  clearPlaybackTimes,
} from "../src/utils/watchProgress.js";
import MediaCard from "../src/components/MediaCard.jsx";
import TrendingCarousel from "../src/components/TrendingCarousel.jsx";
import HomePage from "../src/pages/HomePage.jsx";
import NativeHlsPlayer from "../src/components/NativeHlsPlayer.jsx";
import { saveAdminCatalog } from "../src/utils/adminCatalog.js";

describe("Continue Watching progress & UI", () => {
  afterEach(() => {
    localStorage.clear();
  });

  it("deduplicates multiple in-progress episodes per series and keeps the latest watched episode", () => {
    const history = [
      { id: 101, media_type: "tv", title: "Show A", season: 1, episode: 3, watchedAt: 3000 },
      { id: 101, media_type: "tv", title: "Show A", season: 1, episode: 2, watchedAt: 2000 },
      { id: 101, media_type: "tv", title: "Show A", season: 1, episode: 1, watchedAt: 1000 },
      { id: 202, media_type: "movie", title: "Movie B", watchedAt: 2500 },
    ];
    const progress = {
      tv_101_s1e1: 80,
      tv_101_s1e2: 65,
      tv_101_s1e3: 38,
      movie_202: 52,
    };

    const list = buildContinueWatchingList(history, progress, {});
    expect(list).toHaveLength(2);
    expect(list[0]).toMatchObject({
      id: 101,
      season: 1,
      episode: 3,
      _pk: "tv_101_s1e3",
      _progress: 38,
    });
    expect(list[1]).toMatchObject({
      id: 202,
      media_type: "movie",
      _pk: "movie_202",
      _progress: 52,
    });
  });

  it("does not resurrect earlier unfinished episodes after a later episode is completed", () => {
    const history = [
      { id: 101, media_type: "tv", season: 1, episode: 2, watchedAt: 2000 },
      { id: 101, media_type: "tv", season: 1, episode: 1, watchedAt: 1000 },
    ];
    const progress = { tv_101_s1e1: 85, tv_101_s1e2: 100 };
    const watched = { tv_101_s1e2: true };

    expect(buildContinueWatchingList(history, progress, watched)).toEqual([]);
  });

  it("keeps previous in-progress episode when user only briefly peeks at a newer episode", () => {
    const history = [
      { id: 101, media_type: "tv", season: 1, episode: 2, watchedAt: 2000 },
      { id: 101, media_type: "tv", season: 1, episode: 1, watchedAt: 1000 },
    ];
    const progress = { tv_101_s1e1: 60, tv_101_s1e2: 1 };

    const list = buildContinueWatchingList(history, progress, {});
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ episode: 1, _progress: 60 });
  });

  it("formats episode/movie badges and exact playback status labels cleanly", () => {
    expect(formatWatchTime(504)).toBe("08:24");
    expect(formatWatchTime(4325)).toBe("1:12:05");
    expect(
      formatContinueBadge({ media_type: "tv", season: 1, episode: 10 }, { pct: 42 }),
    ).toBe("АНГИ 10");
    expect(
      formatContinueBadge({ media_type: "tv", season: 2, episode: 4 }, { pct: 42 }),
    ).toBe("S2 · АНГИ 4");
    expect(
      formatContinueBadge({ media_type: "movie" }, { pct: 39, watchedSec: 2535 }),
    ).toBe("▶ 42:15");
    expect(
      formatContinueBadge({ media_type: "movie" }, { pct: 39, watchedSec: 0 }),
    ).toBe("▶ 39%");

    expect(
      formatContinueStatus({}, { pct: 42, watchedSec: 504, durationSec: 1215 }),
    ).toEqual({
      leftText: "08:24 / 20:15",
      rightText: "42%",
      compactText: "08:24 / 20:15 · 42%",
    });
    expect(formatContinueStatus({}, { pct: 42 })).toEqual({
      leftText: "Үргэлжлүүлэх",
      rightText: "42%",
      compactText: "42% үзсэн",
    });
  });

  it("persists and clears exact playback timestamps cleanly", () => {
    const pk = getProgressKey({ id: 77, media_type: "tv", season: 1, episode: 2 });
    expect(pk).toBe("tv_77_s1e2");
    savePlaybackTimes(pk, 504, 1215);
    expect(getSavedPlaybackTimes(pk)).toEqual({ currentTime: 504, duration: 1215 });
    clearPlaybackTimes(pk);
    expect(getSavedPlaybackTimes(pk)).toEqual({ currentTime: 0, duration: 0 });
  });

  it("renders red episode badge, exact timestamp, and red bottom progress bar on Continue Watching cards", () => {
    savePlaybackTimes("tv_555_s1e3", 504, 1215);

    const html = renderToStaticMarkup(
      React.createElement(TrendingCarousel, {
        title: "Үргэлжлүүлэн үзэх",
        items: [
          {
            id: 555,
            media_type: "tv",
            title: "Туршилтын цуврал",
            season: 1,
            episode: 3,
            first_air_date: "2025-01-01",
            vote_average: 7.8,
            _pk: "tv_555_s1e3",
            _progress: 42,
          },
        ],
        progressMap: { tv_555_s1e3: 42 },
        continueWatching: true,
        watched: {},
      }),
    );

    expect(html).toContain("card--continue");
    expect(html).toContain("card-continue-badge");
    expect(html).toContain("АНГИ 3");
    expect(html).toContain("08:24 / 20:15");
    expect(html).toContain("42%");
    expect(html).toContain("card-progress--continue");
    expect(html).toContain("width:42%");
  });

  it("renders full untruncated title inside poster bottom gradient scrim", () => {
    const longTitle = "Мэдрэмжгүй багын найзтайгаа сонирхсондоо хийж үзсэн нь";
    const html = renderToStaticMarkup(
      React.createElement(MediaCard, {
        item: {
          id: 9991,
          media_type: "tv",
          title: longTitle,
          first_air_date: "2024-05-01",
          vote_average: 8.7,
        },
        progress: 25,
      }),
    );

    expect(html).toContain("card--has-progress");
    expect(html).toContain("card-poster-bottom");
    expect(html).toContain(longTitle);
    const posterIdx = html.indexOf('class="card-poster"');
    const bottomIdx = html.indexOf('class="card-poster-bottom"');
    const titleIdx = html.indexOf('class="card-title"');
    expect(posterIdx).toBeGreaterThan(-1);
    expect(bottomIdx).toBeGreaterThan(posterIdx);
    expect(titleIdx).toBeGreaterThan(bottomIdx);

    const css = fs.readFileSync(
      path.resolve("src/styles/global.css"),
      "utf8",
    );
    const bottomBlock = css.slice(css.indexOf(".card-poster-bottom {"));
    expect(bottomBlock).toContain("linear-gradient");
    expect(bottomBlock).toContain("white-space: normal");
    expect(bottomBlock).toContain("text-overflow: clip");
  });

  it("wires live progress from HomePage into the Үргэлжлүүлэн үзэх carousel", () => {
    saveAdminCatalog([
      {
        id: 888,
        media_type: "tv",
        title: "Хентай жишээ",
        first_air_date: "2025-05-01",
        vote_average: 7.4,
        categories: ["hentai", "hentai_vanilla"],
      },
    ]);
    savePlaybackTimes("tv_888_s1e2", 360, 1200);

    const html = renderToStaticMarkup(
      React.createElement(HomePage, {
        onSelect: () => {},
        progress: { tv_888_s1e2: 30 },
        inProgress: [
          {
            id: 888,
            media_type: "tv",
            title: "Хентай жишээ",
            season: 1,
            episode: 2,
            _pk: "tv_888_s1e2",
            _progress: 30,
          },
        ],
        watched: {},
        history: [],
      }),
    );

    expect(html).toContain("Үргэлжлүүлэн үзэх");
    expect(html).toContain("АНГИ 2");
    expect(html).toContain("06:00 / 20:00");
    expect(html).toContain("30%");
    expect(html).toContain("width:30%");
  });

  it("restores NativeHlsPlayer to exact initialTime seconds and prevents premature 0% overwrite", async () => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    const onProgress = vi.fn();

    try {
      await act(async () => {
        root.render(
          React.createElement(NativeHlsPlayer, {
            src: "https://example.com/episode.mp4",
            initialPct: 40,
            initialTime: 504,
            onProgress,
          }),
        );
      });

      const video = container.querySelector("video");
      expect(video).toBeTruthy();
      video.play = vi.fn(() => Promise.resolve());
      video.load = vi.fn();
      Object.defineProperty(video, "duration", { configurable: true, value: 1200 });

      // Premature timeupdate at 0s before loadedmetadata must not overwrite saved progress with 0%
      await act(async () => {
        video.currentTime = 0;
        video.dispatchEvent(new Event("timeupdate", { bubbles: true }));
      });
      expect(video.currentTime).toBe(504);
      expect(onProgress).not.toHaveBeenCalledWith(0, expect.anything(), expect.anything(), expect.anything());

      // Metadata loads -> stays at exact 504s rather than rounded 40% (480s)
      await act(async () => {
        video.dispatchEvent(new Event("loadedmetadata", { bubbles: true }));
      });
      expect(video.currentTime).toBe(504);

      // Pause flushes exact progress with force flag
      await act(async () => {
        video.dispatchEvent(new Event("pause", { bubbles: true }));
      });
      expect(onProgress).toHaveBeenCalledWith(42, 504, 1200, { force: true });
    } finally {
      await act(async () => {
        root.unmount();
      });
      container.remove();
    }
  });
});
