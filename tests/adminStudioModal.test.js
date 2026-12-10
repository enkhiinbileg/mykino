import { describe, expect, it, afterEach, vi } from "vitest";
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import AdminQuickManageModal, {
  detectVideoUrlKind,
  computeStudioReadiness,
} from "../src/components/AdminQuickManageModal.jsx";
import { addOrUpdateAdminItem, getAdminItem } from "../src/utils/adminCatalog.js";
import { syncMongolSubsManifest } from "../src/utils/mongolSubtitles.js";

describe("Admin Content Studio (AdminQuickManageModal)", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    localStorage.clear();
  });

  it("classifies video stream URLs cleanly via detectVideoUrlKind", () => {
    expect(detectVideoUrlKind("")).toBeNull();
    expect(detectVideoUrlKind("https://pub-abc.r2.dev/ep1.mp4")).toMatchObject({
      id: "r2",
      tone: "ok",
    });
    expect(
      detectVideoUrlKind("https://cdn.uzverse.site/movie/916224/suzume.mkv"),
    ).toMatchObject({
      id: "r2",
      tone: "ok",
    });
    expect(detectVideoUrlKind("https://cdn.example.com/master.m3u8")).toMatchObject({
      id: "hls",
      tone: "ok",
    });
    expect(detectVideoUrlKind("https://cdn.example.com/movie.mp4?token=1")).toMatchObject({
      id: "mp4",
      tone: "ok",
    });
    expect(detectVideoUrlKind("https://cdn.example.com/movie.mkv")).toMatchObject({
      id: "mp4",
      tone: "ok",
    });
    expect(detectVideoUrlKind("https://embed.vidrift.net/movie/123")).toMatchObject({
      id: "embed",
      tone: "info",
    });
    expect(detectVideoUrlKind("not-a-valid-url")).toMatchObject({
      id: "invalid",
      tone: "warn",
    });
  });

  it("computes 5-point publish readiness checklist accurately for movies and TV series", () => {
    const partialMovie = computeStudioReadiness({
      mediaType: "movie",
      hasMnTitle: true,
      hasMnOverview: true,
      selectedCategories: ["hentai", "hentai_uncensored"],
      hentaiOnly: true,
      posterPath: "/poster.jpg",
      customVideoUrl: "",
      subbedCount: 0,
    });
    expect(partialMovie.readyCount).toBe(3);
    expect(partialMovie.totalCount).toBe(5);
    expect(partialMovie.pct).toBe(60);
    expect(partialMovie.items.find((i) => i.id === "video")?.done).toBe(false);
    expect(partialMovie.items.find((i) => i.id === "subtitles")?.done).toBe(false);

    const readyTv = computeStudioReadiness({
      mediaType: "tv",
      hasMnTitle: true,
      hasMnOverview: true,
      selectedCategories: ["hentai", "hentai_maid"],
      hentaiOnly: true,
      posterPath: "/poster.jpg",
      epTranslations: {
        s1e1: { videoUrl: "https://pub-test.r2.dev/s1e1.mp4" },
      },
      totalTvEps: 2,
      subbedCount: 2,
    });
    expect(readyTv.readyCount).toBe(5);
    expect(readyTv.pct).toBe(100);
    expect(readyTv.items.find((i) => i.id === "video")?.detail).toBe("1/2 анги");
  });

  it("updates live card preview, guards unsaved close, requires 2-step delete, and supports Save & Publish", async () => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify({}), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );

    const sampleItem = {
      id: 259413,
      media_type: "movie",
      title: "Amanee!",
      overview: "Based on the adult manga.",
      poster_path: "/amanee.jpg",
      release_date: "2020-05-01",
      vote_average: 8.4,
    };

    // Seed existing Draft item
    addOrUpdateAdminItem(sampleItem, {
      categories: ["hentai", "hentai_romance"],
      isHidden: true,
      customTitle: "Аманэ!",
      customOverview: "Монгол тайлбар бүрэн бичигдсэн.",
      posterPath: "/amanee.jpg",
    });

    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    const onClose = vi.fn();
    const onSaved = vi.fn();

    try {
      await act(async () => {
        root.render(
          React.createElement(AdminQuickManageModal, {
            item: sampleItem,
            mediaType: "movie",
            apiKey: "",
            onClose,
            onSaved,
          }),
        );
      });

      // Live Card Preview & Readiness Checklist rendered in Sticky Right Rail
      expect(container.querySelector(".studio-live-title")?.textContent).toBe("Аманэ!");
      expect(container.querySelector(".studio-checklist")).toBeTruthy();
      expect(container.querySelector(".studio-ai-card")).toBeTruthy();

      // Edit title -> Live Card Preview updates immediately & Dirty Pill appears
      const titleInput = container.querySelector("#studio-title-input");
      expect(titleInput).toBeTruthy();
      await act(async () => {
        const setter = Object.getOwnPropertyDescriptor(
          HTMLInputElement.prototype,
          "value",
        ).set;
        setter.call(titleInput, "Аманэ: Шинэ нэр");
        titleInput.dispatchEvent(new Event("input", { bubbles: true }));
      });
      expect(container.querySelector(".studio-live-title")?.textContent).toBe(
        "Аманэ: Шинэ нэр",
      );
      expect(container.querySelector(".studio-dirty-pill")).toBeTruthy();

      // Clicking close while dirty opens inline unsaved guard instead of immediately closing
      const closeBtn = container.querySelector(".studio-close-btn");
      await act(async () => {
        closeBtn.click();
      });
      expect(onClose).not.toHaveBeenCalled();
      expect(container.querySelector(".studio-dirty-banner")).toBeTruthy();

      // Cancel dirty banner -> returns to normal footer
      const backBtn = Array.from(
        container.querySelectorAll(".studio-dirty-banner button"),
      ).find((b) => b.textContent?.includes("Буцах"));
      await act(async () => {
        backBtn.click();
      });
      expect(container.querySelector(".studio-dirty-banner")).toBeNull();

      // Clicking "Сайтаас хасах" requires 2-step confirmation (does not delete on 1st click)
      const deleteBtn = container.querySelector(".studio-danger-btn");
      expect(deleteBtn).toBeTruthy();
      await act(async () => {
        deleteBtn.click();
      });
      expect(getAdminItem("movie", 259413)).toBeTruthy();
      expect(container.querySelector(".studio-delete-confirm")).toBeTruthy();

      // Cancel delete -> item remains safe
      const cancelDelBtn = Array.from(
        container.querySelectorAll(".studio-delete-confirm button"),
      ).find((b) => b.textContent?.includes("Болих"));
      await act(async () => {
        cancelDelBtn.click();
      });

      // Draft item offers 1-click "Хадгалаад ил болгох" -> publishes immediately
      const publishBtn = container.querySelector(".studio-publish-btn");
      expect(publishBtn).toBeTruthy();
      await act(async () => {
        publishBtn.click();
      });
      expect(onSaved).toHaveBeenCalled();
      expect(onClose).toHaveBeenCalledTimes(1);
      expect(getAdminItem("movie", 259413)?.isHidden).toBe(false);
    } finally {
      await act(async () => {
        root.unmount();
      });
      container.remove();
    }
  });

  it("does not infinite-loop on empty Subtitles tab and resets scrollTop cleanly when switching tabs", async () => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    let manifestFetches = 0;
    vi.spyOn(globalThis, "fetch").mockImplementation((url) => {
      if (String(url).includes("/api/subtitles/manifest")) {
        manifestFetches += 1;
        return Promise.resolve(
          new Response(JSON.stringify({}), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          }),
        );
      }
      return Promise.resolve(
        new Response("", {
          status: 404,
        }),
      );
    });

    const sampleItem = {
      id: 999111,
      media_type: "movie",
      title: "Empty Sub Test",
      overview: "Overview text.",
      poster_path: "/test.jpg",
      release_date: "2024-01-01",
      vote_average: 7.5,
    };

    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    const subChangedListener = vi.fn();
    window.addEventListener("streambert:mongol-subs-changed", subChangedListener);

    try {
      await act(async () => {
        root.render(
          React.createElement(AdminQuickManageModal, {
            item: sampleItem,
            mediaType: "movie",
            apiKey: "",
            initialTab: "subtitles",
            onClose: vi.fn(),
            onSaved: vi.fn(),
          }),
        );
      });

      // Flush several microtask/macrotask ticks to ensure no infinite loop runs
      for (let i = 0; i < 4; i++) {
        await act(async () => {
          await new Promise((r) => setTimeout(r, 15));
        });
      }

      // Should have settled on empty-subtitle message, NOT stuck/looping in loading state
      expect(container.textContent).toContain("одоогоор .SRT хадмал алга байна");
      expect(manifestFetches).toBeLessThanOrEqual(1);
      expect(subChangedListener).toHaveBeenCalledTimes(0);

      // Subsequent unchanged syncMongolSubsManifest() should NOT dispatch changed event
      await act(async () => {
        await syncMongolSubsManifest();
      });
      expect(subChangedListener).toHaveBeenCalledTimes(0);

      // Simulate scrolling down inside .studio-main, then switching back to "Ерөнхий & Мета"
      const mainPane = container.querySelector(".studio-main");
      expect(mainPane).toBeTruthy();
      mainPane.scrollTop = 240;
      expect(mainPane.scrollTop).toBe(240);

      const generalTab = Array.from(
        container.querySelectorAll('[role="tab"]'),
      ).find((b) => b.textContent?.includes("Ерөнхий & Мета"));
      expect(generalTab).toBeTruthy();

      await act(async () => {
        generalTab.click();
      });

      expect(generalTab.getAttribute("aria-selected")).toBe("true");
      expect(container.querySelector("#studio-title-input")).toBeTruthy();
      expect(mainPane.scrollTop).toBe(0);
    } finally {
      window.removeEventListener(
        "streambert:mongol-subs-changed",
        subChangedListener,
      );
      await act(async () => {
        root.unmount();
      });
      container.remove();
    }
  });
});
