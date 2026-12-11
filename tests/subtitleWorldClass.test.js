import { describe, expect, it, afterEach, vi } from "vitest";
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import {
  isAssSubtitleText,
  convertAssToSrt,
  splitRawSrtBlocks,
  isPlaceholderSubtitleText,
  detectStretchedAsrLeadIns,
  findSubtitleGaps,
  parseSrtToCues,
  parseSrtBlocksDetailed,
  getActiveSubtitleCues,
  splitSubtitleSlots,
  parseRichSubtitleSegments,
  sanitizeRichSubtitleHtml,
  analyzeSubtitleBlockQuality,
  polishSrtBlocksNetflixQc,
  findReplayCueIndex,
  SUBTITLE_STYLE_PRESETS,
  DEFAULT_SUBTITLE_PREFS,
  loadSubtitlePrefs,
  saveSubtitlePrefs,
  computeSyncOffsetForCue,
  bakeSubtitleOffsetToSrt,
  loadEpisodeSyncOffset,
  saveEpisodeSyncOffset,
  computeNativeVttBottomLine,
  buildNativeCueStyleCss,
} from "../src/utils/mongolSubtitles.js";
import MongolSubtitleOverlay from "../src/components/MongolSubtitleOverlay.jsx";
import AdminSrtEditorPanel from "../src/components/AdminSrtEditorPanel.jsx";
import NativeHlsPlayer, {
  isDirectVideoUrl,
} from "../src/components/NativeHlsPlayer.jsx";

describe("World-Class Subtitle System (Netflix / Crunchyroll / Apple TV+)", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    localStorage.clear();
  });

  it("detects and converts .ASS/.SSA subtitles while preserving top-alignment, italics, and skipping vector drawings", () => {
    const assSample = `[Script Info]
Title: Test Anime
ScriptType: v4.00+

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
Dialogue: 0,0:00:01.50,0:00:04.20,Sign,,0,0,0,,{\\an8}ТОКИОГИЙН СУРГУУЛЬ
Dialogue: 0,0:00:05.00,0:00:08.00,Default,,0,0,0,,{\\i1}Би яагаад энд ирсэн бэ?{\\i0}\\NЧи санаж байна уу?
Dialogue: 0,0:00:09.00,0:00:10.00,Draw,,0,0,0,,{\\p1}m 0 0 l 100 0 100 100{\\p0}
`;

    expect(isAssSubtitleText(assSample)).toBe(true);
    const srt = convertAssToSrt(assSample);
    expect(srt).toContain("00:00:01,500 --> 00:00:04,200");
    expect(srt).toContain("{\\an8}ТОКИОГИЙН СУРГУУЛЬ");
    expect(srt).toContain("<i>Би яагаад энд ирсэн бэ?</i>\nЧи санаж байна уу?");
    expect(srt).not.toContain("m 0 0 l 100");

    const cues = parseSrtToCues(assSample);
    expect(cues).toHaveLength(2);
    expect(cues[0].alignTop).toBe(true);
    expect(cues[0].text).toBe("ТОКИОГИЙН СУРГУУЛЬ");
    expect(cues[1].text).toBe("Би яагаад энд ирсэн бэ?\nЧи санаж байна уу?");
    expect(cues[1].richText).toContain("<i>Би яагаад энд ирсэн бэ?</i>");

    const detailed = parseSrtBlocksDetailed(assSample);
    expect(detailed).toHaveLength(2);
  });

  it("parses rich subtitle inline markup safely without allowing XSS or invalid colors", () => {
    const dirty =
      '<script>alert("xss")</script><i>Дотоод бодол</i> ба <b>чухал</b> <font color="#ffd54f">онцлох</font> <font color="javascript:alert(1)">аюулгүй</font>';
    const sanitized = sanitizeRichSubtitleHtml(dirty);
    expect(sanitized).not.toContain("<script");
    expect(sanitized).not.toContain("xss");

    const segs = parseRichSubtitleSegments(dirty);
    expect(segs.find((s) => s.text === "Дотоод бодол")?.italic).toBe(true);
    expect(segs.find((s) => s.text === "чухал")?.bold).toBe(true);
    expect(segs.find((s) => s.text === "онцлох")?.color).toBe("#ffd54f");
    expect(segs.find((s) => s.text === "аюулгүй")?.color).toBeNull();
  });

  it("places explicit ASS {\\an8} cues into topItems alongside bottom dialogue", () => {
    const srt = `1
00:00:02,000 --> 00:00:06,000
{\\an8}1-р бүлэг: Эхлэл

2
00:00:03,000 --> 00:00:06,000
Өглөөний мэнд, найз минь!
`;
    const cues = parseSrtToCues(srt);
    const activeAt25 = getActiveSubtitleCues(cues, 2.5);
    const singleTop = splitSubtitleSlots(activeAt25);
    expect(singleTop.topItems).toHaveLength(1);
    expect(singleTop.bottomItems).toHaveLength(0);
    expect(singleTop.topItems[0].text).toBe("1-р бүлэг: Эхлэл");

    const activeAt40 = getActiveSubtitleCues(cues, 4.0);
    const both = splitSubtitleSlots(activeAt40);
    expect(both.topItems.map((i) => i.text)).toEqual(["1-р бүлэг: Эхлэл"]);
    expect(both.bottomItems.map((i) => i.text)).toEqual(["Өглөөний мэнд, найз минь!"]);
  });

  it("performs O(log N) binary-search active cue lookups accurately on 600+ cues", () => {
    const lines = [];
    for (let i = 0; i < 600; i++) {
      const startSec = i * 3;
      const endSec = startSec + 2.4;
      const fmt = (sec) => {
        const ms = Math.round((sec % 1) * 1000);
        const s = Math.floor(sec) % 60;
        const m = Math.floor(sec / 60) % 60;
        const h = Math.floor(sec / 3600);
        return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")},${String(ms).padStart(3, "0")}`;
      };
      lines.push(`${i + 1}\n${fmt(startSec)} --> ${fmt(endSec)}\nМөр #${i + 1}`);
    }
    const cues = parseSrtToCues(lines.join("\n\n"));
    expect(cues).toHaveLength(600);
    expect(cues._sortedByStart).toBe(true);

    expect(getActiveSubtitleCues(cues, 0.5).map((c) => c.text)).toEqual(["Мөр #1"]);
    expect(getActiveSubtitleCues(cues, 900.5).map((c) => c.text)).toEqual(["Мөр #301"]);
    expect(getActiveSubtitleCues(cues, 1797.5).map((c) => c.text)).toEqual(["Мөр #600"]);
    expect(getActiveSubtitleCues(cues, 902.8)).toEqual([]);
  });

  it("analyzes CPL/CPS readability and auto-polishes long lines, stray spaces, and short blink cues", () => {
    const rawBlocks = [
      {
        id: 1,
        startStr: "00:00:01,000",
        endStr: "00:00:01,450",
        text: "Өнөөдөр бид бүгдээрээ хамтдаа маш хол замд гарах тул бүх зүйлээ сайтар бэлдээрэй !",
      },
      {
        id: 2,
        startStr: "00:00:04,000",
        endStr: "00:00:06,050",
        text: "Энэ мөр дараагийн мөртэй микро давхцалтай",
      },
      {
        id: 3,
        startStr: "00:00:06,000",
        endStr: "00:00:08,500",
        text: "Дараагийн хэвийн мөр",
      },
    ];

    const qc0 = analyzeSubtitleBlockQuality(rawBlocks[0]);
    expect(qc0.issues).toContain("long_line");
    expect(qc0.issues).toContain("fast_cps");
    expect(qc0.issues).toContain("too_short");

    const { blocks, fixedTextCount, fixedTimingCount } = polishSrtBlocksNetflixQc(rawBlocks);
    expect(fixedTextCount).toBe(1);
    expect(fixedTimingCount).toBe(2);
    // Long single line split into 2 balanced lines without space before '!'
    expect(blocks[0].text.split("\n")).toHaveLength(2);
    expect(blocks[0].text).not.toContain(" !");
    expect(blocks[0].endSec - blocks[0].startSec).toBeGreaterThanOrEqual(0.89);
    // Micro-overlap (50ms) cleanly snapped to next cue start
    expect(blocks[1].endSec).toBe(6);
  });

  it("finds the best cue index to replay when pressing Replay Last Line", () => {
    const cues = [
      { start: 2, end: 5, text: "Эхний мөр" },
      { start: 6, end: 9, text: "Хоёр дахь мөр" },
      { start: 12, end: 15, text: "Гурав дахь мөр" },
    ];
    expect(findReplayCueIndex(cues, 7.5)).toBe(1);
    // Barely 0.3s into cue 1 -> step back to cue 0
    expect(findReplayCueIndex(cues, 6.3)).toBe(0);
    // In silence after cue 2 -> replay cue 2
    expect(findReplayCueIndex(cues, 17)).toBe(2);
  });

  it("persists Netflix cinema preferences, generates iOS video::cue CSS, and isolates per-episode sync offsets", () => {
    const defaults = loadSubtitlePrefs();
    expect(defaults).toEqual({
      fontSize: "md",
      color: "#ffffff",
      fontFamily: "display",
      edgeStyle: "outline",
      bgOpacity: 0,
      bottomOffset: 0,
    });

    saveSubtitlePrefs({
      fontSize: "xl",
      color: "#ffd54f",
      fontFamily: "rounded",
      edgeStyle: "outline",
      bgOpacity: 0,
      bottomOffset: 10,
    });
    const loaded = loadSubtitlePrefs();
    expect(loaded).toEqual({
      fontSize: "xl",
      color: "#ffd54f",
      fontFamily: "rounded",
      edgeStyle: "outline",
      bgOpacity: 0,
      bottomOffset: 10,
    });

    const css = buildNativeCueStyleCss(loaded);
    expect(css).toContain("video::cue");
    expect(css).toContain("color: #ffd54f");
    expect(css).toContain("rgba(6, 6, 10, 0.00)");
    expect(css).toContain("font-size: 134%");

    saveEpisodeSyncOffset("tv_100_s1e1", 1.4);
    saveEpisodeSyncOffset("tv_100_s1e2", -0.6);
    expect(loadEpisodeSyncOffset("tv_100_s1e1")).toBe(1.4);
    expect(loadEpisodeSyncOffset("tv_100_s1e2")).toBe(-0.6);
    expect(loadEpisodeSyncOffset("tv_100_s1e3")).toBe(0);
  });

  it("renders live customizer, rich italic cues, clickable transcript drawer, and keyboard shortcuts in MongolSubtitleOverlay", async () => {
    vi.useFakeTimers();
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    const subKey = "tv_999111_s1e1";
    localStorage.setItem(
      `mongolSrt_${subKey}`,
      `1
00:00:01,000 --> 00:00:05,000
<i>Сайн байна уу?</i>

2
00:00:10,000 --> 00:00:14,000
Хоёр дахь мөр энд байна
`,
    );

    const wrap = document.createElement("div");
    const mockVideo = document.createElement("video");
    Object.defineProperty(mockVideo, "currentTime", {
      value: 3,
      writable: true,
    });
    wrap.appendChild(mockVideo);
    const overlayMount = document.createElement("div");
    wrap.appendChild(overlayMount);
    document.body.appendChild(wrap);
    const root = createRoot(overlayMount);

    try {
      await act(async () => {
        root.render(
          React.createElement(MongolSubtitleOverlay, {
            subKey,
            playerWrapRef: { current: wrap },
            nativePlayback: {
              active: true,
              isNativeVideo: true,
              currentTime: 3,
              duration: 1200,
              paused: false,
              controlsVisible: true,
            },
          }),
        );
        await vi.advanceTimersByTimeAsync(60);
      });

      // Toolbar is visible (NOT hidden) and renders italic rich cue cleanly
      const toolbar = overlayMount.querySelector(".mn-sub-toolbar");
      expect(toolbar).toBeTruthy();
      expect(toolbar.hasAttribute("hidden")).toBe(false);
      expect(toolbar.style.display).not.toBe("none");

      const pill = overlayMount.querySelector(".mn-sub-pill");
      expect(pill?.textContent).toBe("Сайн байна уу?");
      const italicSpan = pill?.querySelector("span");
      expect(italicSpan?.style.fontStyle).toBe("italic");

      // Dynamic iOS video::cue stylesheet injected
      const cueStyle = overlayMount.querySelector('style[data-mn-native-cue="1"]');
      expect(cueStyle?.textContent).toContain("video::cue");

      // Open Netflix Customizer and apply Anime Yellow preset
      const moreBtn = overlayMount.querySelector(".mn-sub-more-btn");
      await act(async () => {
        moreBtn.click();
      });
      const yellowPresetBtn = Array.from(overlayMount.querySelectorAll("button")).find(
        (b) => b.textContent?.includes(SUBTITLE_STYLE_PRESETS[1].label),
      );
      expect(yellowPresetBtn).toBeTruthy();
      await act(async () => {
        yellowPresetBtn.click();
      });
      expect(loadSubtitlePrefs().color).toBe("#ffd54f");
      expect(overlayMount.querySelector(".mn-sub-pill")?.classList.contains("mn-sub-edge--outline")).toBe(true);

      // Open clickable transcript drawer and click second cue to seek <video>
      const transcriptBtn = overlayMount.querySelector('button[aria-label="Хадмалын бичвэр"]');
      expect(transcriptBtn).toBeTruthy();
      await act(async () => {
        transcriptBtn.click();
      });
      const rows = overlayMount.querySelectorAll(".mn-sub-transcript-row");
      expect(rows).toHaveLength(2);
      await act(async () => {
        rows[1].click();
      });
      expect(mockVideo.currentTime).toBe(10);

      // Keyboard shortcuts: H (+0.1s sync), C (toggle CC)
      await act(async () => {
        window.dispatchEvent(new KeyboardEvent("keydown", { key: "h", bubbles: true }));
      });
      expect(loadEpisodeSyncOffset(subKey)).toBe(0.1);
      expect(overlayMount.querySelector(".mn-sub-hud-toast")?.textContent).toContain("+0.1с");

      await act(async () => {
        window.dispatchEvent(new KeyboardEvent("keydown", { key: "c", bubbles: true }));
      });
      expect(overlayMount.querySelector(".mn-sub-pill")).toBeNull();
    } finally {
      await act(async () => {
        root.unmount();
      });
      wrap.remove();
    }
  });

  it("shows Netflix QC warning badge and polishes cues in AdminSrtEditorPanel", async () => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    vi.spyOn(globalThis, "fetch").mockImplementation(() =>
      Promise.resolve(
        new Response(JSON.stringify({ message: "not found" }), {
          status: 404,
          headers: { "Content-Type": "application/json" },
        }),
      ),
    );
    const subKey = "tv_999222_s1e1";
    localStorage.setItem(
      `mongolSrt_${subKey}`,
      `1
00:00:01,000 --> 00:00:04,500
Өнөөдөр бид хамтдаа маш сайхан аялалд гарах тул эртхэн бэлдээрэй !
`,
    );

    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    const onShowToast = vi.fn();

    try {
      await act(async () => {
        root.render(
          React.createElement(AdminSrtEditorPanel, {
            subKey,
            mediaTitle: "Туршилт",
            episodeLabel: "Анги 1",
            onShowToast,
          }),
        );
        await new Promise((r) => setTimeout(r, 30));
      });

      expect(container.textContent).toContain("1 QC анхааруулга");
      const qcBtn = Array.from(container.querySelectorAll("button")).find((b) =>
        b.textContent?.includes("Netflix QC цэвэрлэх"),
      );
      expect(qcBtn).toBeTruthy();

      await act(async () => {
        qcBtn.click();
      });
      expect(onShowToast).toHaveBeenCalledWith(expect.stringContaining("Netflix QC дууслаа"));
      expect(container.textContent).toContain("Netflix QC Цэвэр");
    } finally {
      await act(async () => {
        root.unmount();
      });
      container.remove();
    }
  });

  it("converts ASS, preserves {\\an8} as line:8% and safe <i> tags, strips scripts, and returns ETag/304 in WebVTT API", async () => {
    const mod = await import("../api/subtitles/vtt.js");
    const convertSrtToWebVtt =
      mod.convertSrtToWebVtt || mod.default?.convertSrtToWebVtt;
    const handleSubtitleVtt =
      mod.handleSubtitleVtt || mod.default?.handleSubtitleVtt;

    const vttFromSrt = convertSrtToWebVtt(
      `1
00:00:05,000 --> 00:00:08,500
{\\an8}<i>Тэнгэрийн хаяа</i><script>alert(1)</script>
`,
    );
    expect(vttFromSrt).toContain("00:00:05.000 --> 00:00:08.500 line:8%");
    expect(vttFromSrt).toContain("<i>Тэнгэрийн хаяа</i>");
    expect(vttFromSrt).not.toContain("alert(1)");
    expect(vttFromSrt).not.toContain("{\\an8}");

    const vttFromAss = convertSrtToWebVtt(`[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
Dialogue: 0,0:00:02.00,0:00:05.00,Default,,0,0,0,,{\\an8}{\\b1}Дээд гарчиг{\\b0}
`);
    expect(vttFromAss).toContain("00:00:02.000 --> 00:00:05.000 line:8%");
    expect(vttFromAss).toContain("<b>Дээд гарчиг</b>");

    // Verify ETag + 304 Not Modified response path on handleSubtitleVtt
    vi.spyOn(globalThis, "fetch").mockImplementation(() =>
      Promise.resolve(
        new Response(
          JSON.stringify({
            srt_content: "1\n00:00:01,000 --> 00:00:03,000\n{\\an8}Сайн уу\n",
            srt_url: null,
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        ),
      ),
    );
    const makeRes = () => {
      const headers = {};
      return {
        headers,
        statusCode: 200,
        body: "",
        setHeader(k, v) {
          headers[k.toLowerCase()] = v;
        },
        status(code) {
          this.statusCode = code;
          return this;
        },
        end(payload = "") {
          this.body = payload;
          return this;
        },
      };
    };

    const res1 = makeRes();
    await handleSubtitleVtt(
      { method: "GET", url: "/api/subtitles/vtt?key=tv_1_s1e1&v=123", headers: {} },
      res1,
    );
    expect(res1.statusCode).toBe(200);
    expect(res1.headers.etag).toMatch(/^W\/"[a-f0-9]{16}"$/);
    expect(res1.headers["cache-control"]).toContain("stale-while-revalidate");
    expect(res1.body).toContain("line:8%");

    const res2 = makeRes();
    await handleSubtitleVtt(
      {
        method: "GET",
        url: "/api/subtitles/vtt?key=tv_1_s1e1&v=123",
        headers: { "if-none-match": res1.headers.etag },
      },
      res2,
    );
    expect(res2.statusCode).toBe(304);
    expect(res2.body).toBe("");
  });

  it("supports volume slider, speed popover, remaining time toggle, and cinema keyboard shortcuts in NativeHlsPlayer", async () => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);

    try {
      await act(async () => {
        root.render(
          React.createElement(NativeHlsPlayer, {
            src: "https://example.com/movie.mp4",
            playerWrapRef: { current: container },
          }),
        );
      });

      // Expandable volume slider present
      const volSlider = container.querySelector(".native-hls-volume-slider");
      expect(volSlider).toBeTruthy();

      // Open Speed popover and choose 1.5x
      const speedBtn = container.querySelector('button[aria-label="Тоглуулах хурд"]');
      expect(speedBtn).toBeTruthy();
      await act(async () => {
        speedBtn.click();
      });
      const opt15 = Array.from(container.querySelectorAll(".native-hls-popover-item")).find(
        (b) => b.textContent?.includes("1.5x"),
      );
      expect(opt15).toBeTruthy();
      await act(async () => {
        opt15.click();
      });
      expect(speedBtn.textContent).toBe("1.5x");

      // Click timecode to toggle remaining duration countdown
      const timeBtn = container.querySelector(".native-hls-time-btn");
      expect(timeBtn).toBeTruthy();
      await act(async () => {
        timeBtn.click();
      });
      expect(timeBtn.textContent).toContain("-");

      // Keyboard M toggles mute and flashes HUD badge
      await act(async () => {
        window.dispatchEvent(new KeyboardEvent("keydown", { key: "m", bubbles: true }));
      });
      expect(container.querySelector(".native-seek-badge")?.textContent).toContain("Дуу хаалаа");
    } finally {
      await act(async () => {
        root.unmount();
      });
      container.remove();
    }
  });

  it("portals subtitle toolbar cleanly above video via toolbarPortalEl and hides it completely in fullscreen while keeping subtitles active", async () => {
    vi.useFakeTimers();
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    const subKey = "tv_999333_s1e1";
    localStorage.setItem(
      `mongolSrt_${subKey}`,
      "1\n00:00:01,000 --> 00:00:10,000\nДээд баарны туршилт\n",
    );

    const stage = document.createElement("div");
    const dockHost = document.createElement("div");
    const playerWrap = document.createElement("div");
    stage.appendChild(dockHost);
    stage.appendChild(playerWrap);
    document.body.appendChild(stage);
    const root = createRoot(playerWrap);

    try {
      await act(async () => {
        root.render(
          React.createElement(MongolSubtitleOverlay, {
            subKey,
            toolbarPortalEl: dockHost,
            playerFullscreen: false,
            nativePlayback: {
              active: true,
              isNativeVideo: true,
              currentTime: 3,
              duration: 600,
              paused: false,
              controlsVisible: false,
            },
          }),
        );
        await vi.advanceTimersByTimeAsync(60);
      });

      // Normal mode: toolbar sits ABOVE player inside dockHost, zero toolbar inside playerWrap
      expect(dockHost.querySelector(".mn-sub-toolbar.mn-sub-toolbar--docked")).toBeTruthy();
      expect(playerWrap.querySelector(".mn-sub-toolbar")).toBeNull();
      expect(playerWrap.querySelector(".mn-sub-pill")?.textContent).toBe("Дээд баарны туршилт");

      // Fullscreen mode: toolbar is completely hidden in both dockHost and playerWrap, subtitles remain visible
      await act(async () => {
        root.render(
          React.createElement(MongolSubtitleOverlay, {
            subKey,
            toolbarPortalEl: dockHost,
            playerFullscreen: true,
            nativePlayback: {
              active: true,
              isNativeVideo: true,
              currentTime: 3,
              duration: 600,
              paused: true,
              controlsVisible: true,
            },
          }),
        );
      });

      expect(dockHost.querySelector(".mn-sub-toolbar")).toBeNull();
      expect(playerWrap.querySelector(".mn-sub-toolbar")).toBeNull();
      expect(playerWrap.querySelector(".mn-sub-pill")?.textContent).toBe("Дээд баарны туршилт");

      // Exiting fullscreen: toolbar returns cleanly above player inside dockHost
      await act(async () => {
        root.render(
          React.createElement(MongolSubtitleOverlay, {
            subKey,
            toolbarPortalEl: dockHost,
            playerFullscreen: false,
            nativePlayback: {
              active: true,
              isNativeVideo: true,
              currentTime: 3,
              duration: 600,
              paused: false,
              controlsVisible: false,
            },
          }),
        );
      });
      expect(dockHost.querySelector(".mn-sub-toolbar.mn-sub-toolbar--docked")).toBeTruthy();
    } finally {
      await act(async () => {
        root.unmount();
      });
      stage.remove();
    }
  });

  it("computes exact 1-click transcript sync offsets and bakes them into SRT with the right sign", async () => {
    // Video is at 17:31 (1051s) while the spoken line is at 19:10 (1150s) in SRT
    const offset = computeSyncOffsetForCue(1150, 1051);
    expect(offset).toBe(99);

    const sampleSrt = [
      "1",
      "00:19:10,000 --> 00:19:13,000",
      "Тэр сандлыг харсан уу?",
      "",
    ].join("\n");

    // Baking +99s offset must shift SRT timestamps earlier by -99s -> 00:17:31,000
    const baked = bakeSubtitleOffsetToSrt(sampleSrt, offset);
    const bakedCues = parseSrtToCues(baked);
    expect(bakedCues).toHaveLength(1);
    expect(Math.round(bakedCues[0].start)).toBe(1051);
    expect(Math.round(bakedCues[0].end)).toBe(1054);

    // Interactive test: clicking 🎯 on cue 2 in Transcript syncs it to current video time
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    const subKey = "movie_916224_sync_test";
    const srt = [
      "1",
      "00:00:05,000 --> 00:00:08,000",
      "Эхний мөр",
      "",
      "2",
      "00:01:40,000 --> 00:01:44,000",
      "Зорилтот мөр",
      "",
    ].join("\n");
    localStorage.setItem(`mongolSrt_${subKey}`, srt);

    const mount = document.createElement("div");
    document.body.appendChild(mount);
    const root = createRoot(mount);

    try {
      await act(async () => {
        root.render(
          React.createElement(MongolSubtitleOverlay, {
            subKey,
            isAdmin: true,
            nativePlayback: {
              active: true,
              currentTime: 20,
              duration: 600,
              paused: true,
              controlsVisible: true,
            },
          }),
        );
      });

      const transcriptBtn = mount.querySelector('button[aria-label="Хадмалын бичвэр"]');
      await act(async () => {
        transcriptBtn.click();
      });

      const syncBtns = mount.querySelectorAll(".mn-sub-transcript-sync-btn");
      expect(syncBtns.length).toBe(2);
      await act(async () => {
        syncBtns[1].click();
      });

      // Cue at 100s synced to video time 20s => offsetSec = +80.0s
      expect(loadEpisodeSyncOffset(subKey)).toBe(80);
      expect(mount.querySelector(".mn-sub-pill")?.textContent).toBe("Зорилтот мөр");
      // Admin save button is now visible and persists baked SRT via srtContent (not srtText)
      const saveBtn = mount.querySelector(".mn-sub-sync-save-btn");
      expect(saveBtn).not.toBeNull();

      let uploadedPayload = null;
      vi.spyOn(globalThis, "fetch").mockImplementation(async (url, init) => {
        if (String(url).includes("/api/subtitles/upload")) {
          uploadedPayload = JSON.parse(init?.body || "{}");
          return new Response(
            JSON.stringify({
              ok: true,
              persisted: "supabase",
              entry: { key: subKey, updatedAt: Date.now() },
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );
        }
        return new Response(JSON.stringify({ ok: false }), { status: 404 });
      });

      await act(async () => {
        saveBtn.click();
        await new Promise((r) => setTimeout(r, 30));
      });

      expect(uploadedPayload?.srtContent).toContain("Зорилтот мөр");
      expect(uploadedPayload?.srtContent).toContain("00:00:20,000 --> 00:00:24,000");
      expect(loadEpisodeSyncOffset(subKey)).toBe(0);
      expect(mount.querySelector(".mn-sub-hud-toast")?.textContent).toContain(
        "Хадмалын цаг бүх үзэгчдэд хадгалагдлаа",
      );
    } finally {
      await act(async () => {
        root.unmount();
      });
      mount.remove();
    }
  });

  it("never drops cues when blank lines are missing between SRT entries and preserves numeric dialogue lines", async () => {
    const compactSrt = [
      "1",
      "00:00:01,000 --> 00:00:03,000",
      "Эхний мөр",
      "2",
      "00:00:03,500 --> 00:00:05,500",
      "2026",
      "3",
      "00:00:06,000 --> 00:00:08,000",
      "Гурав дахь мөр",
    ].join("\n");

    expect(splitRawSrtBlocks(compactSrt)).toHaveLength(3);
    const cues = parseSrtToCues(compactSrt);
    expect(cues.map((c) => c.text)).toEqual(["Эхний мөр", "2026", "Гурав дахь мөр"]);
    expect(parseSrtBlocksDetailed(compactSrt)).toHaveLength(3);

    const mod = await import("../api/subtitles/vtt.js");
    const convertSrtToWebVtt =
      mod.convertSrtToWebVtt || mod.default?.convertSrtToWebVtt;
    const vtt = convertSrtToWebVtt(compactSrt);
    expect(vtt).toContain("Эхний мөр");
    expect(vtt).toContain("2026");
    expect(vtt).toContain("Гурав дахь мөр");
  });

  it("trims Whisper/ASR stretched lead-in cues so subtitles do not appear prematurely during intros or pauses while leaving normal SRTs untouched", async () => {
    // Reproduces Aoi_Episode_01.mn.srt: cue #1 spans 00:00:00,630 --> 00:00:25,250 across Queen Bee intro,
    // chained 0-gap cues, and a mid-episode 14.38s stretched lead-in cue #11.
    const whisperSrt = [
      "1\n00:00:00,630 --> 00:00:25,250\nМибүгийнд очно гэхээр сандраад байна.",
      "2\n00:00:25,250 --> 00:00:30,500\nТийм үү? Жирийн л байр шүү дээ.",
      "3\n00:00:30,500 --> 00:00:33,500\nБи охины өрөөнд орж үзээгүй.",
      "4\n00:00:33,500 --> 00:00:36,740\nХичээл хийдэг өрөө шүү дээ.",
      "5\n00:00:36,740 --> 00:00:41,300\nЮун сүртэй юм.",
      "6\n00:00:41,300 --> 00:00:44,720\nБид хоёр одоо үерхэж байгаа шүү дээ.",
      "7\n00:00:44,720 --> 00:00:45,720\nМибү, чи юу уух вэ?",
      "8\n00:00:45,720 --> 00:00:48,720\nОдоо хичээлдээ шамдах үе.",
      "9\n00:00:48,720 --> 00:00:50,720\nХичээл хийх өрөө рүү л явж болох ч",
      "10\n00:00:50,720 --> 00:01:02,000\nТөвөг удсанд уучлаарай.",
      "11\n00:01:02,000 --> 00:01:16,380\nЁо, хүзүү өвдчихлөө.",
    ].join("\n\n");

    const rawBlocks = parseSrtBlocksDetailed(whisperSrt);
    const detection = detectStretchedAsrLeadIns(rawBlocks);
    expect(detection.isAsrChainedFile).toBe(true);
    expect(detection.recommendations.has(0)).toBe(true);
    expect(detection.recommendations.has(9)).toBe(true);
    expect(detection.recommendations.has(10)).toBe(true);

    // Live playback cues must NOT show cue #1 at 00:09 during intro, and MUST show it around 00:22
    const cues = parseSrtToCues(whisperSrt);
    expect(getActiveSubtitleCues(cues, 9.0)).toEqual([]);
    expect(getActiveSubtitleCues(cues, 22.0).map((c) => c.text)).toEqual([
      "Мибүгийнд очно гэхээр сандраад байна.",
    ]);
    // Mid-episode stretched cue #11 (62.0s..76.38s) must NOT show prematurely at 65s, and MUST show at 74.5s
    expect(getActiveSubtitleCues(cues, 65.0)).toEqual([]);
    expect(getActiveSubtitleCues(cues, 74.5).map((c) => c.text)).toEqual([
      "Ёо, хүзүү өвдчихлөө.",
    ]);

    // WebVTT endpoint mirrors lead-in trimming for iOS native fullscreen
    const mod = await import("../api/subtitles/vtt.js");
    const convertSrtToWebVtt =
      mod.convertSrtToWebVtt || mod.default?.convertSrtToWebVtt;
    const vtt = convertSrtToWebVtt(whisperSrt);
    expect(vtt).not.toContain("00:00:00.630 --> 00:00:25.250");
    expect(vtt).toContain("00:00:19.750 --> 00:00:25.250");

    // Netflix QC polish trims stretched lead-ins cleanly
    const polished = polishSrtBlocksNetflixQc(rawBlocks);
    expect(polished.fixedLeadInCount).toBe(3);
    expect(polished.blocks[0].startSec).toBeGreaterThan(18);
    expect(polished.blocks[0].endSec).toBeCloseTo(25.25, 2);

    // Normal human-timed SRT with deliberate 10s lyric / spaced cues is NOT touched
    const normalSrt = [
      "1\n00:00:21,210 --> 00:00:24,000\nХаврын амралт эхэллээ.",
      "2\n00:00:25,500 --> 00:00:36,500\n♪ Салхинд хийсэх навчис ♪",
      "3\n00:00:38,000 --> 00:00:41,000\nНайзууд маань аялахаар явсан.",
    ].join("\n\n");
    const normalCues = parseSrtToCues(normalSrt);
    expect(normalCues[0].start).toBeCloseTo(21.21, 2);
    expect(normalCues[1].start).toBeCloseTo(25.5, 2);
  });

  it("detects missing mid-episode gaps and ASR placeholders and renders gap-insert controls in AdminSrtEditorPanel", async () => {
    expect(isPlaceholderSubtitleText("[…]")).toBe(true);
    expect(isPlaceholderSubtitleText("?")).toBe(true);
    expect(isPlaceholderSubtitleText("[Эх хадмал тодорхойгүй]")).toBe(true);
    expect(isPlaceholderSubtitleText("Сайн уу?")).toBe(false);
    expect(isPlaceholderSubtitleText("...")).toBe(false);

    const gappedSrt = [
      "1\n00:06:14,210 --> 00:06:21,920\nМэдээгүй юм уу?",
      "2\n00:06:59,320 --> 00:07:02,100\nБи чамд дийлдэхгүй ээ!",
      "3\n00:07:03,000 --> 00:07:05,000\n[…]",
    ].join("\n\n");

    const blocks = parseSrtBlocksDetailed(gappedSrt);
    const gaps = findSubtitleGaps(blocks, { minGapSec: 25 });
    expect(gaps).toHaveLength(1);
    expect(gaps[0].gapSec).toBeCloseTo(37.4, 1);
    expect(analyzeSubtitleBlockQuality(blocks[2]).issues).toContain("placeholder");

    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    vi.spyOn(globalThis, "fetch").mockImplementation(() =>
      Promise.resolve(
        new Response(JSON.stringify({ message: "not found" }), {
          status: 404,
          headers: { "Content-Type": "application/json" },
        }),
      ),
    );
    const subKey = "tv_999444_s1e1";
    localStorage.setItem(`mongolSrt_${subKey}`, gappedSrt);

    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    const onShowToast = vi.fn();

    try {
      await act(async () => {
        root.render(
          React.createElement(AdminSrtEditorPanel, {
            subKey,
            mediaTitle: "Цусны хамаарал",
            episodeLabel: "S1E1",
            onShowToast,
          }),
        );
        await new Promise((r) => setTimeout(r, 30));
      });

      expect(container.textContent).toContain("Хадмал тасарсан завсар илэрлээ (1)");
      expect(container.textContent).toContain("06:21 → 06:59");
      expect(container.textContent).toContain("Дутуу");

      const gapBtn = Array.from(container.querySelectorAll("button")).find((b) =>
        b.textContent?.includes("06:21 → 06:59"),
      );
      expect(gapBtn).toBeTruthy();
      await act(async () => {
        gapBtn.click();
      });
      expect(container.textContent).toContain("4 мөр");
      expect(onShowToast).toHaveBeenCalledWith(expect.stringContaining("00:06:22"));
    } finally {
      await act(async () => {
        root.unmount();
      });
      container.remove();
    }
  });

  it("recognizes .mkv, .ogv/.ogg, and Cloudflare R2/CDN URLs as direct videos for NativeHlsPlayer subtitle sync", () => {
    expect(
      isDirectVideoUrl(
        "https://cdn.uzverse.site/movie/916224/1796809754741_1397__db_suzume_no_tojimari_-__dual_audio_10bit_.mkv",
      ),
    ).toBe(true);
    expect(isDirectVideoUrl("https://example.com/anime/ep1.mkv?token=abc")).toBe(true);
    expect(isDirectVideoUrl("https://example.com/clip.ogv")).toBe(true);
    expect(isDirectVideoUrl("https://pub-abc.r2.dev/movie/916224/stream")).toBe(true);
    expect(
      isDirectVideoUrl("https://mykino-r2-media.erka050719.workers.dev/v/movie/916224/file.mkv"),
    ).toBe(true);
    expect(isDirectVideoUrl("https://cdn.uzverse.site/movie/916224/sub.srt")).toBe(false);
    expect(isDirectVideoUrl("https://cdn.uzverse.site/posters/cover.webp")).toBe(false);
    expect(isDirectVideoUrl("https://embed.vidrift.net/movie/916224")).toBe(false);
  });

  it("never locks the Загвар customizer open during sync alerts and closes cleanly via button, X, outside click, and Escape", async () => {
    vi.useFakeTimers();
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    const subKey = "movie_916224_panel_test";
    localStorage.setItem(
      `mongolSrt_${subKey}`,
      "1\n00:01:09,430 --> 00:01:12,000\nЭэж ээ?\n",
    );

    const stage = document.createElement("div");
    const dockHost = document.createElement("div");
    const playerWrap = document.createElement("div");
    const outsideEl = document.createElement("div");
    stage.appendChild(dockHost);
    stage.appendChild(playerWrap);
    stage.appendChild(outsideEl);
    document.body.appendChild(stage);
    const root = createRoot(playerWrap);

    try {
      await act(async () => {
        root.render(
          React.createElement(MongolSubtitleOverlay, {
            subKey,
            toolbarPortalEl: dockHost,
            webviewLoading: false,
            playerSource: "vidnest",
            sourceLabel: "Vidnest",
            supportsAutoSync: false,
            syncTargetLabel: "Vidrift",
            onSwitchToSyncSource: vi.fn(),
          }),
        );
        await vi.advanceTimersByTimeAsync(50);
      });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(1200);
      });

      // Sync warning is visible, yet Загвар customizer MUST stay closed until explicitly clicked
      expect(dockHost.querySelector(".mn-sub-sync-row")).toBeTruthy();
      const extraTray = dockHost.querySelector(".mn-sub-tools-extra");
      const moreBtn = dockHost.querySelector(".mn-sub-more-btn");
      expect(extraTray?.classList.contains("open")).toBe(false);
      expect(moreBtn?.getAttribute("aria-expanded")).toBe("false");

      // 1. Open and close via Загвар toggle button
      await act(async () => {
        moreBtn.click();
      });
      expect(extraTray?.classList.contains("open")).toBe(true);

      await act(async () => {
        moreBtn.click();
      });
      expect(extraTray?.classList.contains("open")).toBe(false);

      // 2. Open and close via header ✕ button
      await act(async () => {
        moreBtn.click();
      });
      expect(extraTray?.classList.contains("open")).toBe(true);
      const closeBtn = dockHost.querySelector('button[aria-label="Тохиргоо хаах"]');
      expect(closeBtn).toBeTruthy();
      await act(async () => {
        closeBtn.click();
      });
      expect(extraTray?.classList.contains("open")).toBe(false);

      // 3. Open and close via outside click
      await act(async () => {
        moreBtn.click();
      });
      expect(extraTray?.classList.contains("open")).toBe(true);
      await act(async () => {
        outsideEl.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
      });
      expect(extraTray?.classList.contains("open")).toBe(false);

      // 4. Open and close via Escape key
      await act(async () => {
        moreBtn.click();
      });
      expect(extraTray?.classList.contains("open")).toBe(true);
      await act(async () => {
        window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
      });
      expect(extraTray?.classList.contains("open")).toBe(false);
    } finally {
      await act(async () => {
        root.unmount();
      });
      stage.remove();
    }
  });

  it("hides the fullscreen subtitle toolbar immediately when entering fullscreen during playback and does not stick via player-wrap:hover", async () => {
    vi.useFakeTimers();
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    const fs = await import("fs");
    const path = await import("path");
    const css = fs.readFileSync(
      path.resolve(process.cwd(), "src/styles/global.css"),
      "utf8",
    );
    expect(css).not.toMatch(/\.player-wrap:hover\s+\.mn-sub-toolbar/);

    const container = document.createElement("div");
    document.body.appendChild(container);
    container.requestFullscreen = vi.fn().mockResolvedValue(undefined);
    const root = createRoot(container);
    const syncSpy = vi.fn();

    try {
      await act(async () => {
        root.render(
          React.createElement(NativeHlsPlayer, {
            src: "https://cdn.uzverse.site/movie/916224/suzume.mkv",
            playerWrapRef: { current: container },
            onPlaybackSync: syncSpy,
          }),
        );
      });

      const video = container.querySelector("video");
      Object.defineProperty(video, "paused", { value: false, configurable: true });
      await act(async () => {
        video.dispatchEvent(new Event("play"));
      });

      // Simulate hovering the bottom controls bar (e.g. moving mouse to click Fullscreen)
      const controls = container.querySelector(".native-hls-controls");
      await act(async () => {
        controls.dispatchEvent(new MouseEvent("mouseover", { bubbles: true }));
      });
      const fsBtn = container.querySelector('button[aria-label="Бүтэн дэлгэц"]');
      expect(fsBtn).toBeTruthy();

      syncSpy.mockClear();
      await act(async () => {
        fsBtn.click();
      });

      // Entering fullscreen while playing must immediately report controlsVisible: false (no stuck HUD)
      const latestSync = syncSpy.mock.calls.at(-1)?.[0];
      expect(latestSync?.controlsVisible).toBe(false);

      // Moving mouse in fullscreen wakes HUD, and after 3.2s idle it auto-hides cleanly
      const player = container.querySelector(".native-hls-player");
      await act(async () => {
        player.dispatchEvent(
          new MouseEvent("mousemove", { bubbles: true, clientX: 240, clientY: 180 }),
        );
      });
      expect(syncSpy.mock.calls.at(-1)?.[0]?.controlsVisible).toBe(true);

      await act(async () => {
        await vi.advanceTimersByTimeAsync(3300);
      });
      expect(syncSpy.mock.calls.at(-1)?.[0]?.controlsVisible).toBe(false);
    } finally {
      await act(async () => {
        root.unmount();
      });
      container.remove();
    }
  });

  it("removes WebKit dark backdrop box, lifts mobile WebVTT bottom cues to line:84%, and syncs subtitle prefs to NativeHlsPlayer track", async () => {
    // 1. Default transparent Netflix/Cinema style clears WebKit ::-webkit-media-text-track-display-backdrop
    //    and uses pure multi-layer text-shadow (no -webkit-text-stroke/paint-order which drops shadow on iOS Safari)
    const defaultCss = buildNativeCueStyleCss(DEFAULT_SUBTITLE_PREFS);
    expect(defaultCss).toContain("video::-webkit-media-text-track-display-backdrop");
    expect(defaultCss).toContain("background: transparent !important");
    expect(defaultCss).toContain("rgba(6, 6, 10, 0.00)");
    expect(defaultCss).toContain("font-weight: 600");
    expect(defaultCss).toContain("-1px -1px 0 #000");
    expect(defaultCss).not.toContain("-webkit-text-stroke");
    expect(defaultCss).not.toContain("paint-order");
    expect(defaultCss).toContain("Oswald");

    // Non-transparent user preset styles backdrop only (no double-boxing on ::cue)
    const boxCss = buildNativeCueStyleCss({
      ...DEFAULT_SUBTITLE_PREFS,
      bgOpacity: 72,
      edgeStyle: "shadow",
    });
    expect(boxCss).toContain("video::-webkit-media-text-track-display-backdrop { background-color: rgba(6, 6, 10, 0.72) !important");
    expect(boxCss).toContain("video::cue { color: #ffffff; background-color: transparent;");

    // 2. Bottom line calculation lifts cues above mobile home bar and respects bottomOffset slider
    expect(computeNativeVttBottomLine(0)).toBe(84);
    expect(computeNativeVttBottomLine(12)).toBe(75);
    expect(computeNativeVttBottomLine(22)).toBe(68);

    // 3. /api/subtitles/vtt emits STYLE block matching default/custom style and line:84% on bottom cues while keeping line:8% on top cues
    const mod = await import("../api/subtitles/vtt.js");
    const handleSubtitleVtt =
      mod.handleSubtitleVtt || mod.default?.handleSubtitleVtt;
    vi.spyOn(globalThis, "fetch").mockImplementation(() =>
      Promise.resolve(
        new Response(
          JSON.stringify({
            srt_content:
              "1\n00:00:01,000 --> 00:00:04,000\n{\\an8}Дээд тайлбар\n\n2\n00:00:05,000 --> 00:00:08,000\nУ-уучлаарай. Шинэ цус ууж дасаагүй юм.\n",
            srt_url: null,
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        ),
      ),
    );
    const makeRes = () => {
      const headers = {};
      return {
        headers,
        statusCode: 200,
        body: "",
        setHeader(k, v) {
          headers[k.toLowerCase()] = v;
        },
        status(code) {
          this.statusCode = code;
          return this;
        },
        end(payload = "") {
          this.body = payload;
          return this;
        },
      };
    };

    const resDefault = makeRes();
    await handleSubtitleVtt(
      { method: "GET", url: "/api/subtitles/vtt?key=tv_1_s1e1", headers: {} },
      resDefault,
    );
    expect(resDefault.statusCode).toBe(200);
    expect(resDefault.body).toContain("STYLE\n::cue {");
    expect(resDefault.body).toContain("background-color: rgba(6, 6, 10, 0.00);");
    expect(resDefault.body).toContain("-1px -1px 0 #000");
    expect(resDefault.body).toContain("font-family: 'Oswald'");
    expect(resDefault.body).toContain("00:00:01.000 --> 00:00:04.000 line:8%");
    expect(resDefault.body).toContain("00:00:05.000 --> 00:00:08.000 line:84%");

    const resCustom = makeRes();
    await handleSubtitleVtt(
      {
        method: "GET",
        url: "/api/subtitles/vtt?key=tv_1_s1e1&line=76&color=ffd54f&bg=55&font=rounded&size=lg",
        headers: {},
      },
      resCustom,
    );
    expect(resCustom.body).toContain("color: #ffd54f;");
    expect(resCustom.body).toContain("background-color: rgba(6, 6, 10, 0.55);");
    expect(resCustom.body).toContain("font-size: 116%;");
    expect(resCustom.body).toContain("00:00:05.000 --> 00:00:08.000 line:76%");

    // 4. NativeHlsPlayer mounts <track> with line=84 by default and updates live when saveSubtitlePrefs fires
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    try {
      await act(async () => {
        root.render(
          React.createElement(NativeHlsPlayer, {
            src: "https://cdn.uzverse.site/tv/1/ep1.mp4",
            subKey: "tv_1_s1e1",
            subEnabled: true,
            playerWrapRef: { current: container },
          }),
        );
      });
      let track = container.querySelector("track");
      expect(track?.getAttribute("src")).toContain("/api/subtitles/vtt?");
      expect(track?.getAttribute("src")).toContain("line=84");
      expect(track?.getAttribute("src")).not.toContain("bg=");

      await act(async () => {
        saveSubtitlePrefs({
          ...DEFAULT_SUBTITLE_PREFS,
          bottomOffset: 10,
          color: "#ffd54f",
          bgOpacity: 55,
        });
      });
      track = container.querySelector("track");
      expect(track?.getAttribute("src")).toContain("line=77");
      expect(track?.getAttribute("src")).toContain("color=ffd54f");
      expect(track?.getAttribute("src")).toContain("bg=55");
    } finally {
      await act(async () => {
        root.unmount();
      });
      container.remove();
    }
  });
});
