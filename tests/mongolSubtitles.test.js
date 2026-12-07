import { describe, expect, it, beforeEach, afterEach, vi } from "vitest";
import fs from "fs";
import path from "path";
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import {
  getSubKey,
  resolveSubKeyArg,
  hasEpisodeSubtitleInManifest,
  countSeasonSubtitles,
  getEpisodeSubtitleStats,
  filterEpisodesBySubtitleStatus,
  isUntranslatedCueText,
  analyzeSrtMongolianCoverage,
  parseSrtTimestamp,
  formatSrtTimestamp,
  parseSrtBlocksDetailed,
  buildSrtFromEditableBlocks,
  shiftSrtBlocksTimestamps,
  replaceTextInSrtBlocks,
  parseSrtToCues,
  readSrtFileText,
  uploadMongolSrtText,
  normalizeDialogueText,
  splitCueToSpeakerTurns,
  getActiveSubtitleCues,
  buildSubtitleDisplayItems,
  splitSubtitleSlots,
  parseIframePlayerMessage,
  parseClockInput,
  evaluateVidriftSubtitleState,
  resolveVidriftNativeAudioCommand,
} from "../src/utils/mongolSubtitles.js";
import MongolSubtitleOverlay from "../src/components/MongolSubtitleOverlay.jsx";
import { EpisodeCard } from "../src/pages/TVPage.jsx";
import {
  parseGeminiApiKeys,
  acquireNextGeminiKey,
  markGeminiKeyResult,
  getGeminiKeyPoolStatus,
  resetGeminiKeyPoolStates,
  addGeminiApiKeys,
  removeGeminiApiKey,
  saveCachedMediaMetadata,
  getCachedMediaMetadata,
  translateSrtContentWithGemini,
} from "../src/utils/aiSubtitleTranslator.js";

describe("getSubKey", () => {
  it("builds stable keys for movies and TV episodes", () => {
    expect(getSubKey("movie", 550)).toBe("movie_550");
    expect(getSubKey("tv", 1399, 2, 4)).toBe("tv_1399_s2e4");
  });
});

describe("parseSrtToCues", () => {
  it("parses standard SRT cues including CRLF and UTF-8 BOM", () => {
    const srt =
      "\uFEFF1\r\n00:00:01,500 --> 00:00:04,000\r\nСайн байна уу?\r\n\r\n2\r\n00:01:05,250 --> 00:01:08,750\r\nХоёр дахь мөр\r\nҮргэлжлэл\r\n";
    const cues = parseSrtToCues(srt);
    expect(cues).toHaveLength(2);
    expect(cues[0]).toEqual({
      start: 1.5,
      end: 4,
      text: "Сайн байна уу?",
    });
    expect(cues[1]).toEqual({
      start: 65.25,
      end: 68.75,
      text: "Хоёр дахь мөр\nҮргэлжлэл",
    });
  });

  it("handles WebVTT timestamps and strips HTML tags", () => {
    const vtt = `WEBVTT

00:00:02.000 --> 00:00:05.500 align:middle
<i>Сайн уу</i>, <b>найз минь</b>!
`;
    const cues = parseSrtToCues(vtt);
    expect(cues).toHaveLength(1);
    expect(cues[0].start).toBeCloseTo(2);
    expect(cues[0].end).toBeCloseTo(5.5);
    expect(cues[0].text).toBe("Сайн уу, найз минь!");
  });

  it("ignores empty input safely", () => {
    expect(parseSrtToCues("")).toEqual([]);
    expect(parseSrtToCues(null)).toEqual([]);
  });
});

describe("Multi-Key Gemini Pool Manager", () => {
  beforeEach(() => {
    resetGeminiKeyPoolStates();
  });

  it("parses newline, comma, and commented API keys without duplicates", () => {
    const raw = `
      AIzaSyKeyOne1111111111111 # 1-р түлхүүр
      AIzaSyKeyTwo2222222222222, AIzaSyKeyThree33333333333
      AIzaSyKeyOne1111111111111
    `;
    expect(parseGeminiApiKeys(raw)).toEqual([
      "AIzaSyKeyOne1111111111111",
      "AIzaSyKeyTwo2222222222222",
      "AIzaSyKeyThree33333333333",
    ]);
  });

  it("rotates across ready keys in round-robin and skips cooldown/exhausted keys", () => {
    const keys = [
      "AIzaSyKeyAlpha1111111111",
      "AIzaSyKeyBeta22222222222",
      "AIzaSyKeyGamma3333333333",
    ];

    const first = acquireNextGeminiKey(keys);
    const second = acquireNextGeminiKey(keys);
    expect(first.key).not.toBe(second.key);
    expect(first.waitMs).toBe(0);

    // Put Alpha into 429 cooldown and Beta into 402 exhausted
    markGeminiKeyResult(keys[0], {
      ok: false,
      status: 429,
      errMsg: "Rate limit exceeded",
      cooldownMs: 30_000,
    });
    markGeminiKeyResult(keys[1], {
      ok: false,
      status: 402,
      errMsg: "Quota depleted",
    });

    const status = getGeminiKeyPoolStatus(keys);
    expect(status.readyCount).toBe(1);
    expect(status.cooldownCount).toBe(1);
    expect(status.exhaustedCount).toBe(1);

    // Next acquisition must immediately pick Gamma (the only ready key) with 0 wait
    const next = acquireNextGeminiKey(keys);
    expect(next.key).toBe(keys[2]);
    expect(next.waitMs).toBe(0);
  });

  it("adds and removes API keys reliably and caches global media metadata", () => {
    const added = addGeminiApiKeys("AIzaSyTestKey100000000001\nAIzaSyTestKey200000000002");
    expect(added.addedCount).toBeGreaterThanOrEqual(2);

    const afterRemove = removeGeminiApiKey("AIzaSyTestKey100000000001");
    expect(afterRemove.apiKeys).not.toContain("AIzaSyTestKey100000000001");
    expect(afterRemove.apiKeys).toContain("AIzaSyTestKey200000000002");

    saveCachedMediaMetadata("movie", 999999, {
      title: "Монгол Кино Нэр",
      overview: "Монгол тайлбар энд байна.",
    });
    const meta = getCachedMediaMetadata("movie", 999999);
    expect(meta).toMatchObject({
      title: "Монгол Кино Нэр",
      overview: "Монгол тайлбар энд байна.",
    });
  });
});

describe("parseIframePlayerMessage", () => {
  it("extracts nested PLAYER_EVENT play/pause/timeupdate/seeked from Vidnest and Vidfast", () => {
    const playMsg = parseIframePlayerMessage({
      type: "PLAYER_EVENT",
      data: { event: "play", currentTime: 0, duration: 1420 },
    });
    expect(playMsg).toMatchObject({
      evtName: "play",
      currentTime: 0,
      duration: 1420,
      paused: false,
    });

    const pauseMsg = parseIframePlayerMessage({
      type: "PLAYER_EVENT",
      data: { event: "pause", currentTime: 19.4, duration: 1420 },
    });
    expect(pauseMsg).toMatchObject({
      evtName: "pause",
      currentTime: 19.4,
      paused: true,
    });

    const seekMsg = parseIframePlayerMessage({
      type: "PLAYER_EVENT",
      data: { event: "seeked", currentTime: 75.5 },
    });
    expect(seekMsg).toMatchObject({
      evtName: "seeked",
      currentTime: 75.5,
      paused: null,
    });
  });

  it("ignores spurious 0s timeupdate before playback starts and parses VidRift states", () => {
    const idleTimeUpdate = parseIframePlayerMessage({
      type: "PLAYER_EVENT",
      data: { event: "timeupdate", currentTime: 0 },
    });
    expect(idleTimeUpdate?.paused).toBeNull();

    const activeTimeUpdate = parseIframePlayerMessage({
      type: "PLAYER_EVENT",
      data: { event: "timeupdate", currentTime: 1.2 },
    });
    expect(activeTimeUpdate?.paused).toBe(false);

    const vidriftPaused = parseIframePlayerMessage(
      JSON.stringify({ type: "vidrift:state", paused: true, currentTime: 0 }),
    );
    expect(vidriftPaused).toMatchObject({
      evtName: "vidrift:state",
      paused: true,
      currentTime: 0,
    });

    const vidriftProgress = parseIframePlayerMessage({
      type: "vidrift:progress",
      currentTime: 42.3,
      duration: 1400,
    });
    expect(vidriftProgress).toMatchObject({
      evtName: "vidrift:progress",
      paused: false,
      currentTime: 42.3,
      duration: 1400,
    });
  });

  it("does not unpause or overwrite live clock on MEDIA_DATA snapshots", () => {
    const snap = parseIframePlayerMessage({
      type: "MEDIA_DATA",
      data: { progress: { watched: 19, duration: 1420 } },
    });
    expect(snap).toMatchObject({
      evtName: "media_data",
      duration: 1420,
      currentTime: null,
      paused: null,
    });
  });
});

describe("TV episode admin-only subtitle helpers", () => {
  const manifest = {
    tv_313346_s1e1: { key: "tv_313346_s1e1" },
    tv_313346_s1e3: { key: "tv_313346_s1e3" },
    tv_313346_s1e1_src: { key: "tv_313346_s1e1_src" },
    tv_313346_s2e2: { key: "tv_313346_s2e2" },
    movie_550: { key: "movie_550" },
  };
  const season1Episodes = [
    { episode_number: 1, name: "1-р анги" },
    { episode_number: 2, name: "2-р анги" },
    { episode_number: 3, name: "3-р анги" },
    { episode_number: 4, name: "4-р анги" },
  ];

  it("resolves both string keys and descriptor objects via resolveSubKeyArg", () => {
    expect(resolveSubKeyArg("tv_313346_s1e1")).toBe("tv_313346_s1e1");
    expect(
      resolveSubKeyArg({ mediaType: "tv", tmdbId: 313346, season: 1, episode: 3 }),
    ).toBe("tv_313346_s1e3");
    expect(resolveSubKeyArg({ mediaType: "movie", tmdbId: 550 })).toBe(
      "movie_550",
    );
    expect(resolveSubKeyArg(null)).toBe("");
  });

  it("computes episode subtitle stats and season counts accurately", () => {
    expect(
      hasEpisodeSubtitleInManifest(manifest, 313346, 1, 1),
    ).toBe(true);
    expect(
      hasEpisodeSubtitleInManifest(manifest, 313346, 1, 2),
    ).toBe(false);

    expect(
      countSeasonSubtitles(manifest, 313346, 1, season1Episodes),
    ).toBe(2);
    expect(countSeasonSubtitles(manifest, 313346, 1)).toBe(2);
    expect(countSeasonSubtitles(manifest, 313346, 2)).toBe(1);

    expect(
      getEpisodeSubtitleStats(season1Episodes, {
        tmdbId: 313346,
        seasonNumber: 1,
        manifest,
      }),
    ).toEqual({ total: 4, withSub: 2, noSub: 2 });
  });

  it("filters episodes by subtitle status for admins only", () => {
    expect(
      filterEpisodesBySubtitleStatus(season1Episodes, {
        tmdbId: 313346,
        seasonNumber: 1,
        manifest,
        filter: "with_sub",
        isAdmin: true,
      }).map((e) => e.episode_number),
    ).toEqual([1, 3]);

    expect(
      filterEpisodesBySubtitleStatus(season1Episodes, {
        tmdbId: 313346,
        seasonNumber: 1,
        manifest,
        filter: "no_sub",
        isAdmin: true,
      }).map((e) => e.episode_number),
    ).toEqual([2, 4]);

    // Non-admins always see all episodes unfiltered
    expect(
      filterEpisodesBySubtitleStatus(season1Episodes, {
        tmdbId: 313346,
        seasonNumber: 1,
        manifest,
        filter: "with_sub",
        isAdmin: false,
      }).map((e) => e.episode_number),
    ).toEqual([1, 2, 3, 4]);
  });
});

describe("EpisodeCard admin-only subtitle badge rendering", () => {
  it("shows Хадмалтай / Хадмалгүй badges only when isAdmin is true", async () => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);

    const baseProps = {
      ep: { episode_number: 1, name: "Эхний анги", overview: "", air_date: "2024-01-01" },
      itemId: 313346,
      selectedSeason: 1,
      epPct: 0,
      epWatched: false,
      playing: false,
      selectedEpNumber: null,
      downloadsByEpisodeKey: new Map(),
      restricted: false,
      isVip: true,
      onPlay: () => {},
      onContextMenu: () => {},
      onGoToDownloads: () => {},
    };

    try {
      await act(async () => {
        root.render(
          React.createElement(EpisodeCard, {
            ...baseProps,
            isAdmin: true,
            hasMnSub: true,
          }),
        );
      });
      expect(container.textContent).toContain("Хадмалтай");
      expect(container.textContent).not.toContain("Хадмалгүй");

      await act(async () => {
        root.render(
          React.createElement(EpisodeCard, {
            ...baseProps,
            isAdmin: true,
            hasMnSub: false,
          }),
        );
      });
      expect(container.textContent).toContain("Хадмалгүй");
      expect(container.textContent).not.toContain("Хадмалтай");

      await act(async () => {
        root.render(
          React.createElement(EpisodeCard, {
            ...baseProps,
            isAdmin: false,
            hasMnSub: true,
          }),
        );
      });
      expect(container.textContent).not.toContain("Хадмалтай");
      expect(container.textContent).not.toContain("Хадмалгүй");
    } finally {
      await act(async () => {
        root.unmount();
      });
      container.remove();
    }
  });

  it("fires inline admin quick-action buttons without triggering episode playback", async () => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);

    const onPlay = vi.fn();
    const onEditEpisode = vi.fn();
    const onEditEpisodeSubtitle = vi.fn();
    const onTranslateEpisode = vi.fn();
    const ep = {
      episode_number: 2,
      name: "Хоёрдугаар анги",
      overview: "Тайлбар",
      air_date: "2024-01-08",
    };

    try {
      await act(async () => {
        root.render(
          React.createElement(EpisodeCard, {
            ep,
            itemId: 313346,
            selectedSeason: 1,
            epPct: 0,
            epWatched: false,
            playing: false,
            selectedEpNumber: null,
            downloadsByEpisodeKey: new Map(),
            restricted: false,
            isVip: true,
            isAdmin: true,
            hasMnSub: false,
            onPlay,
            onContextMenu: () => {},
            onGoToDownloads: () => {},
            onEditEpisode,
            onEditEpisodeSubtitle,
            onTranslateEpisode,
          }),
        );
      });

      const editBtn = Array.from(container.querySelectorAll("button")).find((b) =>
        b.textContent.includes("Засах"),
      );
      const srtBtn = Array.from(container.querySelectorAll("button")).find((b) =>
        b.textContent.includes(".SRT"),
      );
      const aiBtn = Array.from(container.querySelectorAll("button")).find((b) =>
        b.textContent.includes("AI"),
      );

      expect(editBtn).toBeTruthy();
      expect(srtBtn).toBeTruthy();
      expect(aiBtn).toBeTruthy();

      await act(async () => {
        editBtn.click();
        srtBtn.click();
        aiBtn.click();
      });

      expect(onEditEpisode).toHaveBeenCalledTimes(1);
      expect(onEditEpisode).toHaveBeenCalledWith(ep);
      expect(onEditEpisodeSubtitle).toHaveBeenCalledTimes(1);
      expect(onEditEpisodeSubtitle).toHaveBeenCalledWith(ep);
      expect(onTranslateEpisode).toHaveBeenCalledTimes(1);
      expect(onTranslateEpisode).toHaveBeenCalledWith(ep);
      expect(onPlay).not.toHaveBeenCalled();

      // Clicking badge also triggers onEditEpisodeSubtitle without playing
      const badge = container.querySelector(".ep-sub-badge");
      expect(badge).toBeTruthy();
      await act(async () => {
        badge.click();
      });
      expect(onEditEpisodeSubtitle).toHaveBeenCalledTimes(2);
      expect(onPlay).not.toHaveBeenCalled();
    } finally {
      await act(async () => {
        root.unmount();
      });
      container.remove();
    }
  });
});

describe("SRT studio editing helpers", () => {
  it("parses, shifts, finds/replaces, and rebuilds editable SRT cues accurately", () => {
    expect(parseSrtTimestamp("01:02:03,450")).toBeCloseTo(3723.45, 2);
    expect(formatSrtTimestamp(3723.45)).toBe("01:02:03,450");

    const sample =
      "\uFEFFWEBVTT\n\n" +
      "1\r\n00:00:01,000 --> 00:00:03,500\r\nСайн уу, Ryan.\r\n\r\n" +
      "2\r\n00:00:05,000 --> 00:00:07,000\r\nRyan энд байна, RYAN!\r\n";

    const blocks = parseSrtBlocksDetailed(sample);
    expect(blocks).toHaveLength(2);
    expect(blocks[0].startStr).toBe("00:00:01,000");
    expect(blocks[1].text).toBe("Ryan энд байна, RYAN!");

    // Negative shift clamps startSec >= 0 while preserving duration (>= 0.05)
    const shiftedBack = shiftSrtBlocksTimestamps(blocks, -2.5);
    expect(shiftedBack[0].startSec).toBe(0);
    expect(shiftedBack[0].startStr).toBe("00:00:00,000");
    expect(shiftedBack[0].endSec).toBeGreaterThanOrEqual(2.5);
    expect(shiftedBack[1].startStr).toBe("00:00:02,500");
    expect(shiftedBack[1].endStr).toBe("00:00:04,500");

    // Case-insensitive find & replace counts matches across cues
    const replacedInsensitive = replaceTextInSrtBlocks(
      shiftedBack,
      "Ryan",
      "Раян",
      { caseSensitive: false },
    );
    expect(replacedInsensitive.replacedCount).toBe(3);
    expect(replacedInsensitive.affectedCues).toBe(2);

    const rebuilt = buildSrtFromEditableBlocks(replacedInsensitive.blocks);
    expect(rebuilt).toContain("1\n00:00:00,000 -->");
    expect(rebuilt).toContain("Сайн уу, Раян.");
    expect(rebuilt).toContain("Раян энд байна, Раян!");
  });
});

describe("SRT Mongolian coverage & Gemini truncation recovery", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("detects partially translated SRTs with English tails while passing full Mongolian SRTs", () => {
    expect(isUntranslatedCueText("Our members will help you")).toBe(true);
    expect(isUntranslatedCueText("I see!")).toBe(true);
    expect(isUntranslatedCueText("Сайн уу, ертөнц!")).toBe(false);
    expect(isUntranslatedCueText("10,000 HP")).toBe(false);
    expect(isUntranslatedCueText("S зэрэглэл")).toBe(false);

    const mixedSrt = [
      "1\n00:00:01,000 --> 00:00:03,000\nСайн уу",
      "2\n00:00:04,000 --> 00:00:06,000\nЮу байна даа?",
      "3\n00:00:07,000 --> 00:00:09,000\nOur members will help you.",
      "4\n00:00:10,000 --> 00:00:12,000\nYou're going to become an adventurer.",
      "5\n00:00:13,000 --> 00:00:15,000\nWelcome to the Blue Crystals.",
    ].join("\n\n");
    const cov = analyzeSrtMongolianCoverage(mixedSrt);
    expect(cov.totalCues).toBe(5);
    expect(cov.cyrillicCues).toBe(2);
    expect(cov.untranslatedCues).toBe(3);
    expect(cov.firstUntranslatedCue).toBe(3);
    expect(cov.isIncomplete).toBe(true);

    // Verify tv_313346_s1e1.srt on disk is 100% translated to Mongolian
    const ep1Path = path.resolve(
      process.cwd(),
      "public",
      "subtitles",
      "tv_313346_s1e1.srt",
    );
    const ep1Srt = fs.readFileSync(ep1Path, "utf8");
    const ep1Cov = analyzeSrtMongolianCoverage(ep1Srt);
    expect(ep1Cov.totalCues).toBe(342);
    expect(ep1Cov.untranslatedCues).toBe(0);
    expect(ep1Cov.isIncomplete).toBe(false);
  });

  it("recovers missing and MAX_TOKENS-truncated cues by splitting instead of leaving English", async () => {
    const srt = [
      "1\n00:00:01,000 --> 00:00:03,000\nHello Rein.",
      "2\n00:00:04,000 --> 00:00:06,000\nYou are now one of us.",
      "3\n00:00:07,000 --> 00:00:09,000\nOur members will help you.",
      "4\n00:00:10,000 --> 00:00:12,000\nWelcome to the Blue Crystals.",
    ].join("\n\n");

    const mnById = {
      1: "Сайн уу, Рэйн.",
      2: "Чи одоо манай гишүүн боллоо.",
      3: "Манай гишүүд чамд тусална.",
      4: "Цэнхэр талст гилдэд тавтай морил.",
    };

    let callCount = 0;
    vi.spyOn(globalThis, "fetch").mockImplementation(async (url, init) => {
      if (!String(url).includes("generativelanguage.googleapis.com")) {
        return new Response(JSON.stringify({ ok: false }), { status: 404 });
      }
      callCount++;
      const body = JSON.parse(init.body || "{}");
      const prompt = body?.contents?.[0]?.parts?.[0]?.text || "";
      const m = prompt.match(/JSON массив буцаа\):\n(\[[\s\S]*?\])(?:\n\nДараагийн|$)/);
      const reqItems = JSON.parse(m[1]);

      if (callCount === 1 && reqItems.length === 4) {
        // Simulate MAX_TOKENS truncation at cue #2 ("Чи одоо") and missing cues #3 & #4
        return new Response(
          JSON.stringify({
            candidates: [
              {
                finishReason: "MAX_TOKENS",
                content: {
                  parts: [
                    {
                      text: JSON.stringify([
                        { i: 1, t: mnById[1] },
                        { i: 2, t: "Чи одоо" },
                      ]),
                    },
                  ],
                },
              },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }

      return new Response(
        JSON.stringify({
          candidates: [
            {
              finishReason: "STOP",
              content: {
                parts: [
                  {
                    text: JSON.stringify(
                      reqItems.map((it) => ({ i: it.i, t: mnById[it.i] })),
                    ),
                  },
                ],
              },
            },
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    });

    const out = await translateSrtContentWithGemini({
      srtContent: srt,
      apiKey: "AIzaTestTruncateKey1234567890",
      model: "gemini-3.8-flash",
      batchSize: 200,
      parallelBatches: 1,
    });

    expect(callCount).toBeGreaterThanOrEqual(2);
    expect(out).toContain("Сайн уу, Рэйн.");
    expect(out).toContain("Чи одоо манай гишүүн боллоо.");
    expect(out).toContain("Манай гишүүд чамд тусална.");
    expect(out).toContain("Цэнхэр талст гилдэд тавтай морил.");
    expect(analyzeSrtMongolianCoverage(out).isIncomplete).toBe(false);
  });

  it("throws an error instead of saving untranslated English if Gemini echoes source lines", async () => {
    const srt = [
      "1\n00:00:01,000 --> 00:00:03,000\nLine one in English.",
      "2\n00:00:04,000 --> 00:00:06,000\nLine two in English.",
      "3\n00:00:07,000 --> 00:00:09,000\nLine three in English.",
      "4\n00:00:10,000 --> 00:00:12,000\nLine four in English.",
      "5\n00:00:13,000 --> 00:00:15,000\nLine five in English.",
    ].join("\n\n");

    vi.spyOn(globalThis, "fetch").mockImplementation(async (url, init) => {
      if (!String(url).includes("generativelanguage.googleapis.com")) {
        return new Response(JSON.stringify({ ok: false }), { status: 404 });
      }
      const body = JSON.parse(init.body || "{}");
      const prompt = body?.contents?.[0]?.parts?.[0]?.text || "";
      const m = prompt.match(/JSON массив буцаа\):\n(\[[\s\S]*?\])(?:\n\nДараагийн|$)/);
      const reqItems = JSON.parse(m[1]);
      // Echo back untranslated English verbatim
      return new Response(
        JSON.stringify({
          candidates: [
            {
              finishReason: "STOP",
              content: {
                parts: [{ text: JSON.stringify(reqItems) }],
              },
            },
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    });

    await expect(
      translateSrtContentWithGemini({
        srtContent: srt,
        apiKey: "AIzaTestEchoFailKey1234567890",
        model: "gemini-3.8-flash",
        batchSize: 200,
        parallelBatches: 1,
      }),
    ).rejects.toThrow(/орчуулагдсангүй/);
  });

  it("renders live percentage badge & queued state on admin EpisodeCard", () => {
    const ep = {
      id: 505,
      episode_number: 5,
      name: "5-р анги",
      overview: "Тайлбар",
      still_path: null,
      air_date: "2025-01-01",
    };

    const container = document.createElement("div");
    const root = createRoot(container);

    act(() => {
      root.render(
        React.createElement(EpisodeCard, {
          ep,
          itemId: 279246,
          selectedSeason: 1,
          epPct: 0,
          epWatched: false,
          playing: false,
          selectedEpNumber: 1,
          downloadsByEpisodeKey: new Map(),
          restricted: false,
          isVip: true,
          isAdmin: true,
          isTranslatingEp: true,
          translatingPct: 47,
          onPlay: () => {},
          onContextMenu: () => {},
          onTranslateEpisode: () => {},
        }),
      );
    });
    expect(container.textContent).toContain("⏳ 47%");
    const bar = container.querySelector(".ep-ai-progress-bar > div");
    expect(bar?.style?.width).toBe("47%");

    act(() => {
      root.render(
        React.createElement(EpisodeCard, {
          ep,
          itemId: 279246,
          selectedSeason: 1,
          epPct: 0,
          epWatched: false,
          playing: false,
          selectedEpNumber: 1,
          downloadsByEpisodeKey: new Map(),
          restricted: false,
          isVip: true,
          isAdmin: true,
          isQueuedEp: true,
          onPlay: () => {},
          onContextMenu: () => {},
          onTranslateEpisode: () => {},
        }),
      );
    });
    expect(container.textContent).toContain("🕒 Дараалалд");
    expect(container.querySelector(".ep-ai-progress-bar")).toBeNull();

    act(() => {
      root.unmount();
    });
  });
});

describe("parseClockInput & MongolSubtitleOverlay fallback sync UI", () => {
  afterEach(() => {
    vi.useRealTimers();
    localStorage.clear();
  });

  it("parses MM:SS, HH:MM:SS, and raw second strings safely", () => {
    expect(parseClockInput("09:53")).toBe(593);
    expect(parseClockInput("9:53")).toBe(593);
    expect(parseClockInput("1:02:15")).toBe(3735);
    expect(parseClockInput("42")).toBe(42);
    expect(parseClockInput("")).toBeNull();
    expect(parseClockInput("12:75")).toBeNull();
    expect(parseClockInput("-5")).toBeNull();
    expect(parseClockInput("abc")).toBeNull();
  });

  it("parses ontime and generic state playing/paused iframe messages", () => {
    expect(
      parseIframePlayerMessage({ event: "onTime", position: 125.4 }),
    ).toMatchObject({ evtName: "ontime", currentTime: 125.4, paused: false });

    expect(
      parseIframePlayerMessage({ state: "paused", time: 593 }),
    ).toMatchObject({ currentTime: 593, paused: true });
  });

  it("shows foreign-dub/no-sync warning, allows returning to Vidrift, and lets manual clock show cue", async () => {
    vi.useFakeTimers();
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    const subKey = "tv_999001_s1e1";
    localStorage.setItem(
      `mongolSrt_${subKey}`,
      "1\n00:09:50,000 --> 00:10:05,000\nХатан хааны тангараг\n",
    );

    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    const onSwitchToSyncSource = vi.fn();

    try {
      await act(async () => {
        root.render(
          React.createElement(MongolSubtitleOverlay, {
            subKey,
            webviewLoading: false,
            playerSource: "devideosrc",
            sourceLabel: "DeVideoSrc",
            isForeignDub: true,
            supportsAutoSync: false,
            syncTargetLabel: "Vidrift",
            onSwitchToSyncSource,
          }),
        );
        await vi.advanceTimersByTimeAsync(50);
      });

      await act(async () => {
        await vi.advanceTimersByTimeAsync(1200);
      });

      const toolbar = container.querySelector(".mn-sub-toolbar");
      expect(toolbar?.className).toContain("visible");
      expect(container.textContent).toContain("өөр хэл");
      expect(container.textContent).toContain("Vidrift рүү буцах");

      // Jump manually to 09:53 via clock input and verify Mongolian subtitle renders!
      const timeBtn = Array.from(container.querySelectorAll("button")).find(
        (b) => b.textContent?.includes("Цаг тавих"),
      );
      expect(timeBtn).toBeTruthy();
      await act(async () => {
        timeBtn.click();
      });
      const input = container.querySelector(".mn-sub-time-input");
      expect(input).toBeTruthy();
      await act(async () => {
        const setter = Object.getOwnPropertyDescriptor(
          HTMLInputElement.prototype,
          "value",
        ).set;
        setter.call(input, "09:53");
        input.dispatchEvent(new Event("input", { bubbles: true }));
      });
      await act(async () => {
        input.closest("form").dispatchEvent(
          new Event("submit", { bubbles: true, cancelable: true }),
        );
      });

      expect(container.textContent).toContain("Хатан хааны тангараг");

      // Clicking "Vidrift рүү буцах" invokes the switch callback
      const switchBtn = container.querySelector(".mn-sub-sync-cta");
      await act(async () => {
        switchBtn.click();
      });
      expect(onSwitchToSyncSource).toHaveBeenCalledTimes(1);

      // Clean up after verifying native VidRift suppress behaviour on vidrift:state
      const postSpy = vi.fn();
      const fakeIframeRef = { current: { contentWindow: { postMessage: postSpy } } };
      await act(async () => {
        root.render(
          React.createElement(MongolSubtitleOverlay, {
            subKey,
            webviewLoading: false,
            iframeRef: fakeIframeRef,
            playerSource: "vidrift",
            sourceLabel: "Vidrift",
            isForeignDub: false,
            supportsAutoSync: true,
          }),
        );
      });

      await act(async () => {
        window.dispatchEvent(
          new MessageEvent("message", {
            data: {
              type: "vidrift:state",
              paused: false,
              currentTime: 593,
              duration: 3063,
              subtitle: "en",
            },
          }),
        );
      });

      expect(postSpy).toHaveBeenCalledWith(
        { type: "vidrift:set", subtitle: "off" },
        "https://embed.vidrift.net",
      );
      expect(container.textContent).toContain("Хатан хааны тангараг");

      // Also verify that when VidRift reports an English dub source/audio on a Korean/Japanese title,
      // MongolSubtitleOverlay automatically sends vidrift:set to restore Original/native audio.
      postSpy.mockClear();
      await act(async () => {
        window.dispatchEvent(
          new MessageEvent("message", {
            data: {
              type: "vidrift:state",
              paused: false,
              currentTime: 595,
              duration: 2981,
              server: "orion",
              source: "2",
              sources: [
                { value: "0", label: "Orion · Original" },
                { value: "1", label: "Orion · Hindi" },
                { value: "2", label: "Orion · English" },
              ],
              audio: "2",
              audios: [
                { value: "0", label: "Original" },
                { value: "1", label: "Hindi" },
                { value: "2", label: "English" },
              ],
              subtitle: "off",
            },
          }),
        );
      });

      expect(postSpy).toHaveBeenCalledWith(
        { type: "vidrift:set", source: "0" },
        "https://embed.vidrift.net",
      );
    } finally {
      await act(async () => {
        root.unmount();
      });
      container.remove();
    }
  });

  it("resolves VidRift native audio commands across server, source, and audio lists", () => {
    // 1. Anime Dub server -> switches to Orion (or Anime Sub)
    expect(
      resolveVidriftNativeAudioCommand(
        {
          server: "animedub",
          servers: [
            { value: "anime", label: "Anime", state: "failed" },
            { value: "animedub", label: "Anime Dub", state: "ready" },
            { value: "orion", label: "Orion", state: "" },
          ],
        },
        { originalLang: "ja", dubMode: "sub" },
      ),
    ).toEqual({
      kind: "server",
      command: { type: "vidrift:set", server: "orion" },
    });

    // 2. Orion · English source -> switches to Orion · Original
    expect(
      resolveVidriftNativeAudioCommand(
        {
          server: "orion",
          source: "2",
          sources: [
            { value: "0", label: "Orion · Original" },
            { value: "1", label: "Orion · Hindi" },
            { value: "2", label: "Orion · English" },
          ],
        },
        { originalLang: "ko", dubMode: "sub" },
      ),
    ).toEqual({
      kind: "source",
      command: { type: "vidrift:set", source: "0" },
    });

    // 3. Multi-audio HLS stream on English -> switches to Korean native track
    expect(
      resolveVidriftNativeAudioCommand(
        {
          server: "bigbang",
          source: "0",
          sources: [{ value: "0", label: "BigBang 1" }],
          audio: "1",
          audios: [
            { value: "0", label: "Korean" },
            { value: "1", label: "English · Orion" },
          ],
        },
        { originalLang: "ko", dubMode: "sub" },
      ),
    ).toEqual({
      kind: "audio",
      command: { type: "vidrift:set", audio: "0" },
    });

    // 4. Already on native track -> returns null
    expect(
      resolveVidriftNativeAudioCommand(
        {
          server: "orion",
          source: "0",
          sources: [
            { value: "0", label: "Orion · Original" },
            { value: "2", label: "Orion · English" },
          ],
          audio: "0",
          audios: [
            { value: "0", label: "Original" },
            { value: "2", label: "English" },
          ],
        },
        { originalLang: "ja", dubMode: "sub" },
      ),
    ).toBeNull();
  });

  it("evaluates VidRift subtitle states across string, numeric, object, and list formats", () => {
    expect(evaluateVidriftSubtitleState({ subtitle: "en" })).toEqual({
      confirmedOff: false,
      command: { type: "vidrift:set", subtitle: "off" },
    });
    expect(evaluateVidriftSubtitleState({ subtitle: 0 })).toEqual({
      confirmedOff: false,
      command: { type: "vidrift:set", subtitle: "off" },
    });
    expect(
      evaluateVidriftSubtitleState({
        subtitle: { value: "en", label: "English" },
      }),
    ).toEqual({
      confirmedOff: false,
      command: { type: "vidrift:set", subtitle: "off" },
    });
    expect(
      evaluateVidriftSubtitleState({
        subtitle: "0",
        subtitles: [
          { value: "-1", label: "Off" },
          { value: "0", label: "English" },
        ],
      }),
    ).toEqual({
      confirmedOff: false,
      command: { type: "vidrift:set", subtitle: "-1" },
    });
    expect(
      evaluateVidriftSubtitleState({
        subtitles: [
          { value: "off", label: "Off", active: false },
          { value: "en", label: "English", active: true },
        ],
      }),
    ).toEqual({
      confirmedOff: false,
      command: { type: "vidrift:set", subtitle: "off" },
    });
    expect(evaluateVidriftSubtitleState({ subtitle: "off" })).toEqual({
      confirmedOff: true,
      command: null,
    });
    expect(evaluateVidriftSubtitleState({ subtitle: "-1" })).toEqual({
      confirmedOff: true,
      command: null,
    });
    expect(evaluateVidriftSubtitleState({ paused: false })).toEqual({
      confirmedOff: false,
      command: null,
    });
  });

  it("keeps suppressing VidRift subtitles until confirmed off and warns on non-controllable embeds", async () => {
    vi.useFakeTimers();
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    const subKey = "tv_999002_s1e1";
    localStorage.setItem(
      `mongolSrt_${subKey}`,
      "1\n00:05:05,000 --> 00:05:09,000\nХааны ордон, цэнгээний гудамж хоёр ер нь нэг их ялгаагүй юм.\n",
    );

    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    const postSpy = vi.fn();
    const fakeIframeRef = { current: { contentWindow: { postMessage: postSpy } } };

    try {
      await act(async () => {
        root.render(
          React.createElement(MongolSubtitleOverlay, {
            subKey,
            webviewLoading: false,
            iframeRef: fakeIframeRef,
            playerSource: "vidrift",
            sourceLabel: "Vidrift",
            supportsAutoSync: true,
            supportsNativeSubControl: true,
            originalLang: "ja",
            dubMode: "sub",
          }),
        );
        await vi.advanceTimersByTimeAsync(50);
      });

      // Poll retries subtitle: off until vidrift:state explicitly confirms off
      postSpy.mockClear();
      await act(async () => {
        await vi.advanceTimersByTimeAsync(1600);
      });
      expect(postSpy).toHaveBeenCalledWith(
        { type: "vidrift:set", subtitle: "off" },
        "https://embed.vidrift.net",
      );

      // Numeric active subtitle track triggers immediate disable
      postSpy.mockClear();
      await act(async () => {
        window.dispatchEvent(
          new MessageEvent("message", {
            data: {
              type: "vidrift:state",
              paused: false,
              currentTime: 306,
              duration: 1440,
              subtitle: 0,
            },
          }),
        );
      });
      expect(postSpy).toHaveBeenCalledWith(
        { type: "vidrift:set", subtitle: "off" },
        "https://embed.vidrift.net",
      );
      expect(container.textContent).toContain(
        "Хааны ордон, цэнгээний гудамж хоёр ер нь нэг их ялгаагүй юм.",
      );

      // Non-controllable browser iframe (e.g. Vidnest) surfaces 1-click Vidrift switch notice
      const onSwitch = vi.fn();
      await act(async () => {
        root.render(
          React.createElement(MongolSubtitleOverlay, {
            subKey,
            webviewLoading: false,
            iframeRef: fakeIframeRef,
            playerSource: "vidnest",
            sourceLabel: "Vidnest",
            supportsAutoSync: true,
            supportsNativeSubControl: false,
            syncTargetLabel: "Vidrift",
            onSwitchToSyncSource: onSwitch,
          }),
        );
        await vi.advanceTimersByTimeAsync(50);
      });
      expect(container.textContent).toContain("давхар хадмал");
      const cta = container.querySelector(".mn-sub-sync-cta");
      expect(cta).toBeTruthy();
      await act(async () => {
        cta.click();
      });
      expect(onSwitch).toHaveBeenCalledTimes(1);
    } finally {
      await act(async () => {
        root.unmount();
      });
      container.remove();
      localStorage.removeItem(`mongolSrt_${subKey}`);
      vi.useRealTimers();
    }
  });

  it("keeps subtitles lifted above the seekbar while player controls are visible and lowers them only when controls hide", async () => {
    vi.useFakeTimers();
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    const subKey = "tv_999003_s1e1";
    localStorage.setItem(
      `mongolSrt_${subKey}`,
      "1\n00:00:01,000 --> 00:00:15,000\n- Эрхэм дээдсээ.\n- Юу болоо вэ, Лаура?\n",
    );

    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    const fakeIframeRef = { current: { contentWindow: { postMessage: vi.fn() } } };

    try {
      await act(async () => {
        root.render(
          React.createElement(MongolSubtitleOverlay, {
            subKey,
            webviewLoading: false,
            iframeRef: fakeIframeRef,
            playerSource: "vidrift",
            sourceLabel: "Vidrift",
            supportsAutoSync: true,
          }),
        );
        await vi.advanceTimersByTimeAsync(50);
      });

      // Start playback via VidRift state; controls UI state is still unknown -> stays lifted above seekbar
      await act(async () => {
        window.dispatchEvent(
          new MessageEvent("message", {
            data: {
              type: "vidrift:state",
              paused: false,
              currentTime: 5,
              duration: 1200,
              subtitle: "off",
            },
          }),
        );
      });

      let subBox = container.querySelector(".mn-sub-container");
      expect(subBox).toBeTruthy();
      expect(subBox.classList.contains("mn-sub-container--controls-hidden")).toBe(false);

      // VidRift hides controls -> subtitle glides down to cinema position
      await act(async () => {
        window.dispatchEvent(
          new MessageEvent("message", { data: { type: "vidrift:ui-hidden" } }),
        );
      });
      subBox = container.querySelector(".mn-sub-container");
      expect(subBox.classList.contains("mn-sub-container--controls-hidden")).toBe(true);

      // VidRift shows controls again (e.g. hovering seekbar) -> subtitle lifts back above seekbar
      await act(async () => {
        window.dispatchEvent(
          new MessageEvent("message", { data: { type: "vidrift:ui-visible" } }),
        );
      });
      subBox = container.querySelector(".mn-sub-container");
      expect(subBox.classList.contains("mn-sub-container--controls-hidden")).toBe(false);

      // Even after ui-hidden, pausing keeps subtitles lifted above the seekbar
      await act(async () => {
        window.dispatchEvent(
          new MessageEvent("message", { data: { type: "vidrift:ui-hidden" } }),
        );
        window.dispatchEvent(
          new MessageEvent("message", { data: { type: "vidrift:paused", currentTime: 6 } }),
        );
      });
      subBox = container.querySelector(".mn-sub-container");
      expect(subBox.classList.contains("mn-sub-container--controls-hidden")).toBe(false);

      // Native HLS player controls visibility also toggles --controls-hidden and --native
      await act(async () => {
        root.render(
          React.createElement(MongolSubtitleOverlay, {
            subKey,
            webviewLoading: false,
            nativePlayback: {
              active: true,
              isNativeVideo: true,
              currentTime: 5,
              duration: 1200,
              paused: false,
              controlsVisible: false,
            },
          }),
        );
      });
      subBox = container.querySelector(".mn-sub-container");
      expect(subBox.classList.contains("mn-sub-container--controls-hidden")).toBe(true);
      expect(subBox.classList.contains("mn-sub-container--native")).toBe(true);

      await act(async () => {
        root.render(
          React.createElement(MongolSubtitleOverlay, {
            subKey,
            webviewLoading: false,
            nativePlayback: {
              active: true,
              isNativeVideo: true,
              currentTime: 5,
              duration: 1200,
              paused: false,
              controlsVisible: true,
            },
          }),
        );
      });
      subBox = container.querySelector(".mn-sub-container");
      expect(subBox.classList.contains("mn-sub-container--controls-hidden")).toBe(false);
    } finally {
      await act(async () => {
        root.unmount();
      });
      container.remove();
      localStorage.removeItem(`mongolSrt_${subKey}`);
      vi.useRealTimers();
    }
  });
});

describe("Two-speaker dialogue stacking & simultaneous cues", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
    localStorage.clear();
  });

  it("splits inline two-speaker patterns onto separate lines while preserving non-dialogue dashes", () => {
    expect(normalizeDialogueText("- Түр азнаарай. / - Юу болов?")).toBe(
      "- Түр азнаарай.\n- Юу болов?",
    );
    expect(normalizeDialogueText("- Муу новш чинь! - Дуугаа тат.")).toBe(
      "- Муу новш чинь!\n- Дуугаа тат.",
    );
    expect(normalizeDialogueText("-Хөөе! -Амаа татаарай!")).toBe(
      "- Хөөе!\n- Амаа татаарай!",
    );
    expect(normalizeDialogueText("Алив, түргэлээрэй! - Ойлголоо, ноёнтоон.")).toBe(
      "Алив, түргэлээрэй!\n- Ойлголоо, ноёнтоон.",
    );

    // Must NOT falsely split titles, compound words, or single-speaker line wraps
    expect(
      normalizeDialogueText(
        "ЖИНСОН СЭТГҮҮЛИЙН ДАДЛАГАЖИГЧИЙН ЯРИЛЦЛАГА — 2015",
      ),
    ).toBe("ЖИНСОН СЭТГҮҮЛИЙН ДАДЛАГАЖИГЧИЙН ЯРИЛЦЛАГА — 2015");
    expect(
      splitCueToSpeakerTurns(
        "- Сэтгэлгээнд нь нөлөөлөх тушаалаар\nнэг ойлголтыг нөгөөгөөр",
      ),
    ).toEqual(["- Сэтгэлгээнд нь нөлөөлөх тушаалаар\nнэг ойлголтыг нөгөөгөөр"]);

    // Wrapped continuation lines stay attached to their own speaker
    expect(
      splitCueToSpeakerTurns(
        "- Эхний хүний яриа\nүргэлжилж байна.\n- Хоёр дахь хүн\nхариулж байна.",
      ),
    ).toEqual([
      "- Эхний хүний яриа\nүргэлжилж байна.",
      "- Хоёр дахь хүн\nхариулж байна.",
    ]);

    // Non-dashed simultaneous dialogue / narrator + character / nameplate lines split cleanly
    expect(
      splitCueToSpeakerTurns("Одоо больчих л доо!\nНогами ховсны үзүүлбэр"),
    ).toEqual(["Одоо больчих л доо!", "Ногами ховсны үзүүлбэр"]);
    expect(
      splitCueToSpeakerTurns("Ногами Изүми\nНаад царай чинь ямар гоё гээч."),
    ).toEqual(["Ногами Изүми", "Наад царай чинь ямар гоё гээч."]);
    expect(
      splitCueToSpeakerTurns(
        "Хоёр долоо хоногийн өмнө\nНогами, намайг сонсож байна уу?",
      ),
    ).toEqual(["Хоёр долоо хоногийн өмнө", "Ногами, намайг сонсож байна уу?"]);

    // Non-dashed single-speaker wrapped sentences stay 1 pill
    expect(
      splitCueToSpeakerTurns(
        "Аав ээжийнхээ түрийвчнээс\nавчихаж чаддаггүй юм уу?",
      ),
    ).toEqual(["Аав ээжийнхээ түрийвчнээс\nавчихаж чаддаггүй юм уу?"]);
    expect(
      splitCueToSpeakerTurns(
        "Таныг хөхөхөөр сэрэл хөдлөөд байна,\nХанэда гуай!",
      ),
    ).toEqual(["Таныг хөхөхөөр сэрэл хөдлөөд байна,\nХанэда гуай!"]);
  });

  it("preserves genuine overlapping cues (>150ms) while trimming back-to-back micro-overlaps", () => {
    const srt = [
      "1\n00:00:01,000 --> 00:00:03,060\nЭхний мөр.",
      "2\n00:00:03,000 --> 00:00:05,000\nДараагийн мөр.",
      "3\n00:00:10,000 --> 00:00:13,500\nБи ганцаараа догдлоод байна.",
      "4\n00:00:10,500 --> 00:00:12,800\nАрыг чинь даая.",
    ].join("\n\n");

    const cues = parseSrtToCues(srt);
    expect(cues).toHaveLength(4);

    // Micro-overlap (60ms) between #1 and #2 trimmed seamlessly to boundary 3.0s
    expect(cues[0].end).toBeCloseTo(3.0, 2);
    expect(getActiveSubtitleCues(cues, 3.0).map((c) => c.text)).toEqual([
      "Дараагийн мөр.",
    ]);

    // Genuine overlap (3.0s) between #3 and #4 preserved chronologically (top -> bottom)
    expect(cues[2].end).toBeCloseTo(13.5, 2);
    expect(getActiveSubtitleCues(cues, 11.2).map((c) => c.text)).toEqual([
      "Би ганцаараа догдлоод байна.",
      "Арыг чинь даая.",
    ]);

    const items = buildSubtitleDisplayItems(getActiveSubtitleCues(cues, 11.2));
    expect(items.map((x) => x.text)).toEqual([
      "Би ганцаараа догдлоод байна.",
      "Арыг чинь даая.",
    ]);
  });

  it("renders two stacked .mn-sub-pill boxes in MongolSubtitleOverlay for both inline dialogue and overlapping cues", async () => {
    vi.useFakeTimers();
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    const subKey = "tv_999004_s1e1";
    localStorage.setItem(
      `mongolSrt_${subKey}`,
      [
        "1\n00:00:01,000 --> 00:00:04,000\n- Түр азнаарай. / - Юу болов?",
        "2\n00:00:06,000 --> 00:00:09,000\nГанц хүний яриа\nхоёр дахь мөрөнд.",
        "3\n00:00:12,000 --> 00:00:16,000\nЭхний хүн ярьж байна.",
        "4\n00:00:12,500 --> 00:00:15,500\nХоёр дахь хүн давхар ярьж байна.",
        "5\n00:01:37,440 --> 00:01:40,190\nОдоо больчих л доо!\nНогами ховсны үзүүлбэр",
      ].join("\n\n"),
    );

    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);

    const renderAt = async (sec) => {
      await act(async () => {
        root.render(
          React.createElement(MongolSubtitleOverlay, {
            subKey,
            webviewLoading: false,
            nativePlayback: {
              active: true,
              isNativeVideo: true,
              currentTime: sec,
              duration: 600,
              paused: false,
              controlsVisible: false,
            },
          }),
        );
        await vi.advanceTimersByTimeAsync(20);
      });
    };

    try {
      // 1. Inline "- A / - B" puts MAIN speaker 1 at BOTTOM and 2nd speaker at TOP
      await renderAt(2.0);
      let topBox = container.querySelector(".mn-sub-top-container");
      let bottomBox = container.querySelector(".mn-sub-container");
      expect(topBox).toBeTruthy();
      expect(bottomBox?.classList.contains("mn-sub-container--multi")).toBe(true);
      expect(Array.from(bottomBox.querySelectorAll(".mn-sub-pill")).map((p) => p.textContent)).toEqual([
        "- Түр азнаарай.",
      ]);
      expect(Array.from(topBox.querySelectorAll(".mn-sub-pill")).map((p) => p.textContent)).toEqual([
        "- Юу болов?",
      ]);

      // 2. Single speaker 2-line wrap renders at BOTTOM only (no top slot)
      await renderAt(7.0);
      topBox = container.querySelector(".mn-sub-top-container");
      bottomBox = container.querySelector(".mn-sub-container");
      expect(topBox).toBeNull();
      expect(bottomBox?.classList.contains("mn-sub-container--multi")).toBe(false);
      expect(Array.from(bottomBox.querySelectorAll(".mn-sub-pill")).map((p) => p.textContent)).toEqual([
        "Ганц хүний яриа\nхоёр дахь мөрөнд.",
      ]);

      // 3. Staggered simultaneous overlapping cues keep MAIN speaker at BOTTOM and place overlapping background speaker at TOP
      await renderAt(13.5);
      topBox = container.querySelector(".mn-sub-top-container");
      bottomBox = container.querySelector(".mn-sub-container");
      expect(topBox).toBeTruthy();
      expect(bottomBox?.classList.contains("mn-sub-container--multi")).toBe(true);
      expect(Array.from(bottomBox.querySelectorAll(".mn-sub-pill")).map((p) => p.textContent)).toEqual([
        "Эхний хүн ярьж байна.",
      ]);
      expect(Array.from(topBox.querySelectorAll(".mn-sub-pill")).map((p) => p.textContent)).toEqual([
        "Хоёр дахь хүн давхар ярьж байна.",
      ]);

      // 4. Non-dashed main speaker + background narrator puts MAIN speaker at BOTTOM and narrator at TOP
      await renderAt(98.0);
      topBox = container.querySelector(".mn-sub-top-container");
      bottomBox = container.querySelector(".mn-sub-container");
      expect(topBox).toBeTruthy();
      expect(bottomBox?.classList.contains("mn-sub-container--multi")).toBe(true);
      expect(Array.from(bottomBox.querySelectorAll(".mn-sub-pill")).map((p) => p.textContent)).toEqual([
        "Одоо больчих л доо!",
      ]);
      expect(Array.from(topBox.querySelectorAll(".mn-sub-pill")).map((p) => p.textContent)).toEqual([
        "Ногами ховсны үзүүлбэр",
      ]);

      // 5. Verify splitSubtitleSlots puts main speaker at BOTTOM and background/caption/lowercase narrator at TOP
      // 5a. Identical-start simultaneous cues -> longer/main cue at BOTTOM, short background at TOP
      const sameStartSlots = splitSubtitleSlots([
        { start: 5, end: 8.5, text: "Хайртай хүнтэйгээ л хамт байхыг хүсэж байна." },
        { start: 5, end: 6.6, text: "Зүгээр дээ." },
      ]);
      expect(sameStartSlots.bottomItems.map((i) => i.text)).toEqual([
        "Хайртай хүнтэйгээ л хамт байхыг хүсэж байна.",
      ]);
      expect(sameStartSlots.topItems.map((i) => i.text)).toEqual(["Зүгээр дээ."]);

      // 5b. Short background shout starting slightly before long MAIN speaker -> MAIN at BOTTOM, background at TOP
      const bgFirstSlots = splitSubtitleSlots([
        { start: 9.0, end: 10.5, text: "Хөөе, битгий түлх!" },
        { start: 10.2, end: 13.9, text: "өнөөдөр та нараас тусламж хүсэх гэсэн юм." },
      ]);
      expect(bgFirstSlots.bottomItems.map((i) => i.text)).toEqual([
        "өнөөдөр та нараас тусламж хүсэх гэсэн юм.",
      ]);
      expect(bgFirstSlots.topItems.map((i) => i.text)).toEqual(["Хөөе, битгий түлх!"]);

      // 5c. Nameplate / timecard always stays at TOP while dialogue stays at BOTTOM
      const nameplateSlots = splitSubtitleSlots([
        { start: 1, end: 4, text: "Ногами Изүми\nНаад царай чинь ямар гоё гээч." },
      ]);
      expect(nameplateSlots.topItems.map((i) => i.text)).toEqual(["Ногами Изүми"]);
      expect(nameplateSlots.bottomItems.map((i) => i.text)).toEqual([
        "Наад царай чинь ямар гоё гээч.",
      ]);

      // 5d. Lowercase narrator continuation + uppercase main character shout -> narrator TOP, main character BOTTOM
      const narratorContSlots = splitSubtitleSlots([
        { start: 1, end: 4, text: "үзүүлбэр үзүүлэхээр...\nОгт болохгүй байна шүү дээ!" },
      ]);
      expect(narratorContSlots.topItems.map((i) => i.text)).toEqual([
        "үзүүлбэр үзүүлэхээр...",
      ]);
      expect(narratorContSlots.bottomItems.map((i) => i.text)).toEqual([
        "Огт болохгүй байна шүү дээ!",
      ]);
    } finally {
      await act(async () => {
        root.unmount();
      });
      container.remove();
      localStorage.removeItem(`mongolSrt_${subKey}`);
      vi.useRealTimers();
    }
  });

  it("splits inline two-speaker dialogues in WebVTT conversion and Gemini AI translation output", async () => {
    const mod = await import("../api/subtitles/vtt.js");
    const convertSrtToWebVtt =
      mod.convertSrtToWebVtt || mod.default?.convertSrtToWebVtt;
    const vtt = convertSrtToWebVtt(
      "1\n00:00:05,000 --> 00:00:08,000\n- Муу новш чинь! - Дуугаа тат.\n\n2\n00:00:09,000 --> 00:00:11,000\nЯРИЛЦЛАГА — 2015\n\n3\n00:00:12,000 --> 00:00:16,000\nЭхний гол хүн ярьж байна.\n\n4\n00:00:12,500 --> 00:00:14,500\nДавхар хүн.\n",
    );
    expect(vtt).toContain("00:00:05.000 --> 00:00:08.000\n- Муу новш чинь!");
    expect(vtt).toContain("00:00:05.000 --> 00:00:08.000 line:8%\n- Дуугаа тат.");
    expect(vtt).toContain("00:00:09.000 --> 00:00:11.000\nЯРИЛЦЛАГА — 2015");
    expect(vtt).toContain("00:00:12.500 --> 00:00:14.500 line:8%\nДавхар хүн.");

    // Verify Gemini translation prompt includes two-speaker rule and normalizes inline output
    let capturedSystem = "";
    vi.spyOn(globalThis, "fetch").mockImplementation(async (url, init) => {
      if (!String(url).includes("generativelanguage.googleapis.com")) {
        return new Response(JSON.stringify({ ok: false }), { status: 404 });
      }
      const body = JSON.parse(init.body || "{}");
      capturedSystem = body?.systemInstruction?.parts?.[0]?.text || "";
      return new Response(
        JSON.stringify({
          candidates: [
            {
              finishReason: "STOP",
              content: {
                parts: [
                  {
                    text: JSON.stringify([
                      { i: 1, t: "- Тийм ээ. - Тэгэлгүй яахав." },
                    ]),
                  },
                ],
              },
            },
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    });

    const translatedSrt = await translateSrtContentWithGemini({
      srtContent: "1\n00:00:01,000 --> 00:00:03,000\n- Yes.\n- Of course.\n",
      apiKey: "AIzaTestDialogueKey1234567890",
      model: "gemini-3.8-flash",
      batchSize: 50,
      parallelBatches: 1,
    });

    expect(capturedSystem).toContain("ХОЁР ХҮНИЙ ХАРИЛЦАН ЯРИА");
    expect(translatedSrt).toContain("- Тийм ээ.\n- Тэгэлгүй яахав.");
  });

  it("never deletes short overlapping cues, same-word overlapping speakers, non-HTML angle text, or fast native video overlaps", async () => {
    vi.useFakeTimers();
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;

    // 1. Short cue overlapped within 60ms must NOT be trimmed down to 60ms
    // 2. Identical ASS shadow duplicate (same start & end) deduped, while offset same-word speakers BOTH remain
    // 3. Non-HTML <шивнэх> kept intact while <i>HTML</i> stripped
    const srt = [
      "1\n00:00:01,000 --> 00:00:01,200\nХөөе!",
      "2\n00:00:01,060 --> 00:00:03,000\nБитгий яв!",
      "3\n00:00:05,000 --> 00:00:08,000\nХовс ба бэлгийн сургалт",
      "4\n00:00:05,000 --> 00:00:08,000\nХовс ба бэлгийн сургалт",
      "5\n00:00:10,000 --> 00:00:11,500\nТавилаа!",
      "6\n00:00:10,300 --> 00:00:13,000\nТавилаа!",
      "7\n00:00:15,000 --> 00:00:17,000\n<i><шивнэх></i> Нууц шүү.",
    ].join("\n\n");

    const cues = parseSrtToCues(srt);
    expect(cues[0].end).toBeCloseTo(1.2, 2);
    expect(getActiveSubtitleCues(cues, 1.1).map((c) => c.text)).toEqual([
      "Хөөе!",
      "Битгий яв!",
    ]);

    // Shadow duplicate at 5.0..8.0 deduped to 1
    expect(getActiveSubtitleCues(cues, 6.0).map((c) => c.text)).toEqual([
      "Ховс ба бэлгийн сургалт",
    ]);

    // Two distinct speakers saying "Тавилаа!" at offset overlapping times BOTH remain
    const sameWordActive = getActiveSubtitleCues(cues, 10.6);
    expect(sameWordActive).toHaveLength(2);
    expect(buildSubtitleDisplayItems(sameWordActive)).toHaveLength(2);

    // Non-HTML <шивнэх> preserved while <i> stripped
    expect(cues[6].text).toBe("<шивнэх> Нууц шүү.");

    // 4. NativeHlsPlayer 50ms interpolation catches short 200ms overlap between 250ms timeupdate ticks
    const subKey = "tv_999005_s1e1";
    localStorage.setItem(
      `mongolSrt_${subKey}`,
      [
        "1\n00:00:20,000 --> 00:00:22,000\nЭхний хүн ярьж байна.",
        "2\n00:00:20,120 --> 00:00:20,320\nБогино хариулт!",
      ].join("\n\n"),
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
            nativePlayback: {
              active: true,
              isNativeVideo: true,
              currentTime: 20.02,
              duration: 600,
              paused: false,
              playbackRate: 1,
              controlsVisible: false,
            },
          }),
        );
        await vi.advanceTimersByTimeAsync(20);
      });

      expect(Array.from(container.querySelectorAll(".mn-sub-pill")).map((p) => p.textContent)).toEqual([
        "Эхний хүн ярьж байна.",
      ]);

      // Without a new timeupdate from <video>, 160ms of 50ms interpolation catches the short overlapping cue at TOP while primary stays at BOTTOM!
      await act(async () => {
        await vi.advanceTimersByTimeAsync(160);
      });

      expect(
        Array.from(
          container.querySelectorAll(".mn-sub-top-container .mn-sub-pill"),
        ).map((p) => p.textContent),
      ).toEqual(["Богино хариулт!"]);
      expect(
        Array.from(
          container.querySelectorAll(".mn-sub-container .mn-sub-pill"),
        ).map((p) => p.textContent),
      ).toEqual(["Эхний хүн ярьж байна."]);
    } finally {
      await act(async () => {
        root.unmount();
      });
      container.remove();
      localStorage.removeItem(`mongolSrt_${subKey}`);
      vi.useRealTimers();
    }
  });

  it("decodes UTF-16 LE BOM edited SRT files and validates SRT timestamps on upload", async () => {
    const sample = "1\r\n00:00:01,000 --> 00:00:03,000\r\nЗассан хадмал\r\n";
    // Encode sample as UTF-16 LE with BOM (FF FE) as Windows Notepad often produces
    const buf = new ArrayBuffer(2 + sample.length * 2);
    const view = new Uint8Array(buf);
    view[0] = 0xff;
    view[1] = 0xfe;
    for (let i = 0; i < sample.length; i++) {
      const code = sample.charCodeAt(i);
      view[2 + i * 2] = code & 0xff;
      view[2 + i * 2 + 1] = (code >> 8) & 0xff;
    }
    const fakeFile = { arrayBuffer: async () => buf };
    const decoded = await readSrtFileText(fakeFile);
    expect(decoded).toContain("00:00:01,000 --> 00:00:03,000");
    expect(decoded).toContain("Зассан хадмал");
    expect(decoded).not.toContain("\u0000");
    expect(parseSrtToCues(decoded)).toHaveLength(1);

    await expect(
      uploadMongolSrtText({ key: "tv_999_s1e1", srtContent: "Invalid text without arrows" }),
    ).rejects.toThrow(/-->/);
  });
});
