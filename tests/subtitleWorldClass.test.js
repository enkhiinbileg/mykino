import { describe, expect, it, afterEach, vi } from "vitest";
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import {
  isAssSubtitleText,
  convertAssToSrt,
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
  loadSubtitlePrefs,
  saveSubtitlePrefs,
  loadEpisodeSyncOffset,
  saveEpisodeSyncOffset,
  buildNativeCueStyleCss,
} from "../src/utils/mongolSubtitles.js";
import MongolSubtitleOverlay from "../src/components/MongolSubtitleOverlay.jsx";
import AdminSrtEditorPanel from "../src/components/AdminSrtEditorPanel.jsx";
import NativeHlsPlayer from "../src/components/NativeHlsPlayer.jsx";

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

  it("portals subtitle toolbar cleanly above video via toolbarPortalEl and returns inside player in fullscreen", async () => {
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

      // Fullscreen mode: toolbar automatically moves back inside playerWrap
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
              paused: false,
              controlsVisible: true,
            },
          }),
        );
      });

      expect(dockHost.querySelector(".mn-sub-toolbar")).toBeNull();
      const fsToolbar = playerWrap.querySelector(".mn-sub-toolbar");
      expect(fsToolbar).toBeTruthy();
      expect(fsToolbar.classList.contains("mn-sub-toolbar--docked")).toBe(false);
    } finally {
      await act(async () => {
        root.unmount();
      });
      stage.remove();
    }
  });
});
