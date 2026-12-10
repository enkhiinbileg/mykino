import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const uploadMongolSrtTextMock = vi.fn();
const loadMongolSubtitleTextMock = vi.fn();
const loadMongolSubtitleCuesMock = vi.fn();
const syncMongolSubsManifestMock = vi.fn();

const SAMPLE_SRT = [
  "1",
  "00:00:01,000 --> 00:00:04,000",
  "Сайн байнуу найзаа",
  "",
  "2",
  "00:00:05,000 --> 00:00:08,000",
  "Өнөөдөр сайхан өдөр байна",
  "",
].join("\n");

let mockManifest = {
  movie_777: {
    key: "movie_777",
    fileName: "movie_777.mn.srt",
    title: "Сузумэ",
    updatedAt: 1796800000000,
    srtUrl: "/subtitles/movie_777.srt",
  },
  tv_888_s1e2: {
    key: "tv_888_s1e2",
    fileName: "tv_888_s1e2.mn.srt",
    title: "Наруто S1E2",
    updatedAt: 1796800001000,
    srtUrl: "/subtitles/tv_888_s1e2.srt",
  },
};

vi.mock("../src/utils/supabase", () => ({
  isSupabaseReady: () => false,
  getSupabase: () => null,
  getSupabaseAuthHeaders: async () => ({}),
}));

vi.mock("../src/utils/mongolSubtitles", async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    hasMongolSubtitle: (key) => Boolean(mockManifest[key]),
    getMongolSubsManifest: () => mockManifest,
    getMongolSubtitleEntry: (key) => mockManifest[key] || null,
    syncMongolSubsManifest: (...args) => syncMongolSubsManifestMock(...args),
    loadMongolSubtitleText: (...args) => loadMongolSubtitleTextMock(...args),
    loadSourceSubtitleText: async () => null,
    loadMongolSubtitleCues: (...args) => loadMongolSubtitleCuesMock(...args),
    uploadMongolSrtText: (...args) => uploadMongolSrtTextMock(...args),
  };
});

import MongolSubtitleOverlay from "../src/components/MongolSubtitleOverlay.jsx";
import AdminSubtitlesTab from "../src/components/AdminSubtitlesTab.jsx";
import { parseSrtToCues } from "../src/utils/mongolSubtitles";

async function flush(ms = 30) {
  await act(async () => {
    await new Promise((r) => setTimeout(r, ms));
  });
}

describe("Admin Subtitle Editing & Saving (Player + Admin Subtitles Tab)", () => {
  let container;
  let root;

  beforeEach(() => {
    vi.clearAllMocks();
    loadMongolSubtitleTextMock.mockResolvedValue(SAMPLE_SRT);
    loadMongolSubtitleCuesMock.mockResolvedValue(parseSrtToCues(SAMPLE_SRT));
    syncMongolSubsManifestMock.mockResolvedValue(mockManifest);
    uploadMongolSrtTextMock.mockImplementation(async ({ key, srtContent }) => ({
      key,
      srtContent,
      dbOk: true,
      updatedAt: Date.now(),
    }));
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

  it("lets admins edit subtitle lines inline inside MongolSubtitleOverlay and save to all viewers, while hiding edit controls from non-admins", async () => {
    // 1. Non-admin should NOT see the edit button
    await act(async () => {
      root.render(
        React.createElement(MongolSubtitleOverlay, {
          subKey: "movie_777",
          mediaTitle: "Сузумэ",
          isAdmin: false,
        }),
      );
    });
    await flush();
    expect(container.querySelector(".mn-sub-admin-edit-btn")).toBeNull();

    // 2. Admin sees ✏️ edit button, opens live cue editor, edits text, and saves
    await act(async () => {
      root.render(
        React.createElement(MongolSubtitleOverlay, {
          subKey: "movie_777",
          mediaTitle: "Сузумэ",
          isAdmin: true,
        }),
      );
    });
    await flush();

    const editBtn = container.querySelector(".mn-sub-admin-edit-btn");
    expect(editBtn).toBeTruthy();

    await act(async () => {
      editBtn.click();
    });
    await flush();

    const textarea = container.querySelector(".mn-sub-inline-textarea");
    expect(textarea).toBeTruthy();
    expect(textarea.value).toBe("Сайн байнуу найзаа");

    // Change typo -> corrected Mongolian text
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(
        window.HTMLTextAreaElement.prototype,
        "value",
      ).set;
      setter.call(textarea, "Сайн байна уу, найз аа!");
      textarea.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await flush();

    const saveBtn = container.querySelector(".mn-sub-admin-save-btn");
    expect(saveBtn).toBeTruthy();

    await act(async () => {
      saveBtn.click();
    });
    await flush();

    expect(uploadMongolSrtTextMock).toHaveBeenCalledWith(
      expect.objectContaining({
        key: "movie_777",
        srtContent: expect.stringContaining("Сайн байна уу, найз аа!"),
      }),
    );
  });

  it("lists all subtitles in AdminSubtitlesTab, lets admin select & edit a cue, and saves via sticky save bar", async () => {
    const onToast = vi.fn();
    const catalog = [
      { id: 777, media_type: "movie", title: "Сузумэ", poster_path: "/suzume.jpg" },
      { id: 888, media_type: "tv", name: "Наруто", poster_path: "/naruto.jpg" },
    ];

    await act(async () => {
      root.render(
        React.createElement(AdminSubtitlesTab, {
          catalog,
          onSelect: vi.fn(),
          onToast,
        }),
      );
    });
    await flush(60);

    expect(container.textContent).toContain("Сузумэ");
    expect(container.textContent).toContain("Наруто");
    expect(container.textContent).toContain("S1E2");

    // Edit the first subtitle cue textarea inside AdminSrtEditorPanel
    const cueTextarea = container.querySelector(".asrt-editor-panel textarea");
    expect(cueTextarea).toBeTruthy();

    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(
        window.HTMLTextAreaElement.prototype,
        "value",
      ).set;
      setter.call(cueTextarea, "Шинэчилсэн хадмал мөр");
      cueTextarea.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await flush();

    // Sticky Save Bar appears and saves cleanly
    const stickySaveBtn = container.querySelector(".asrt-sticky-save-btn");
    expect(stickySaveBtn).toBeTruthy();

    await act(async () => {
      stickySaveBtn.click();
    });
    await flush();

    expect(uploadMongolSrtTextMock).toHaveBeenCalledWith(
      expect.objectContaining({
        srtContent: expect.stringContaining("Шинэчилсэн хадмал мөр"),
      }),
    );
  });

  it("keeps the active cue visible while deleting/replacing the searched text in MongolSubtitleOverlay", async () => {
    await act(async () => {
      root.render(
        React.createElement(MongolSubtitleOverlay, {
          subKey: "movie_777",
          mediaTitle: "Сузумэ",
          isAdmin: true,
        }),
      );
    });
    await flush();

    // Open admin edit mode
    await act(async () => {
      container.querySelector(".mn-sub-admin-edit-btn").click();
    });
    await flush();

    // Filter by search text matching cue #1 ("найзаа")
    const searchInput = container.querySelector(".mn-sub-transcript-search");
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(
        window.HTMLInputElement.prototype,
        "value",
      ).set;
      setter.call(searchInput, "найзаа");
      searchInput.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await flush();

    const textarea = container.querySelector(".mn-sub-inline-textarea");
    expect(textarea).toBeTruthy();

    // Clear all text (no longer matches "найзаа" search query!)
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(
        window.HTMLTextAreaElement.prototype,
        "value",
      ).set;
      setter.call(textarea, "");
      textarea.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await flush();

    // Textarea MUST remain mounted and visible instead of disappearing!
    const stillMountedTextarea = container.querySelector(".mn-sub-inline-textarea");
    expect(stillMountedTextarea).toBeTruthy();

    // Now type replacement text not matching "найзаа" and save
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(
        window.HTMLTextAreaElement.prototype,
        "value",
      ).set;
      setter.call(stillMountedTextarea, "Үнэхээр гайхалтай");
      stillMountedTextarea.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await flush();

    expect(container.querySelector(".mn-sub-inline-textarea")).toBeTruthy();
    await act(async () => {
      container.querySelector(".mn-sub-admin-save-btn").click();
    });
    await flush();

    expect(uploadMongolSrtTextMock).toHaveBeenCalledWith(
      expect.objectContaining({
        key: "movie_777",
        srtContent: expect.stringContaining("Үнэхээр гайхалтай"),
      }),
    );
  });
});
