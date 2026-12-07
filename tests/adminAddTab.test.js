import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";

const tmdbFetchMock = vi.fn();

vi.mock("../src/utils/api", async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    tmdbFetch: (...args) => tmdbFetchMock(...args),
  };
});

vi.mock("../src/utils/supabase.js", async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    getSupabase: vi.fn(() => null),
    isSupabaseReady: vi.fn(() => false),
  };
});

import AdminAddTab from "../src/components/AdminAddTab.jsx";

describe("AdminAddTab poster grid upgrades", () => {
  let container;
  let root;

  beforeEach(() => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    localStorage.clear();
    tmdbFetchMock.mockReset();

    tmdbFetchMock.mockImplementation(async (path) => {
      if (path.startsWith("/discover/tv")) {
        return {
          total_pages: 1,
          total_results: 2,
          results: [
            {
              id: 1001,
              name: "Long Anime Series Title For Testing Two Line Clamp",
              first_air_date: "2024-04-01",
              poster_path: "/tv1.jpg",
              vote_average: 8.3,
              original_language: "ja",
              overview: "A 12-episode anime series synopsis.",
            },
            {
              id: 1002,
              name: "Short OVA",
              first_air_date: "2023-01-10",
              poster_path: "/tv2.jpg",
              vote_average: 6.4,
              original_language: "ja",
              overview: "A 2-episode OVA.",
            },
          ],
        };
      }
      if (path.startsWith("/discover/movie")) {
        return {
          total_pages: 1,
          total_results: 1,
          results: [
            {
              id: 2001,
              title: "Full Length Anime Film",
              release_date: "2022-11-11",
              poster_path: "/mv1.jpg",
              vote_average: 8.0,
              original_language: "ja",
              overview: "A theatrical feature film synopsis.",
            },
          ],
        };
      }
      if (path === "/tv/1001") {
        return {
          id: 1001,
          name: "Long Anime Series Title For Testing Two Line Clamp",
          original_name: "長いアニメタイトル",
          number_of_episodes: 12,
          number_of_seasons: 2,
          vote_average: 8.3,
          vote_count: 540,
          overview: "Detailed TMDB overview for 1001.",
          genres: [{ id: 16, name: "Animation" }],
        };
      }
      if (path === "/tv/1002") {
        return {
          id: 1002,
          name: "Short OVA",
          number_of_episodes: 2,
          number_of_seasons: 1,
          vote_average: 6.4,
          overview: "Detailed OVA overview.",
          genres: [{ id: 16, name: "Animation" }],
        };
      }
      if (path === "/movie/2001") {
        return {
          id: 2001,
          title: "Full Length Anime Film",
          runtime: 122,
          vote_average: 8.0,
          vote_count: 1200,
          overview: "Detailed film overview.",
          genres: [{ id: 16, name: "Animation" }],
        };
      }
      return { results: [], total_pages: 1, total_results: 0 };
    });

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

  const flushTimers = async (ms = 250) => {
    await act(async () => {
      await new Promise((r) => setTimeout(r, ms));
    });
  };

  it("supports card size switching, type/episode filters, added status badges, and Quick Preview modal", async () => {
    const catalog = [
      {
        id: 2001,
        media_type: "movie",
        title: "Full Length Anime Film",
        poster_path: "/mv1.jpg",
        hidden: false,
      },
    ];

    await act(async () => {
      root.render(
        React.createElement(AdminAddTab, {
          apiKey: "test-key",
          catalog,
          initialPreset: "anime_all",
          onOpenModal: vi.fn(),
          onToast: vi.fn(),
        }),
      );
    });
    await flushTimers(300);

    // Shows both movie and TV badges + already-added pill + rating badges
    expect(container.textContent).toContain("📺 12 анги · 2 ул");
    expect(container.textContent).toContain("📺 2 анги");
    expect(container.textContent).toContain("🎬 Кино");
    expect(container.textContent).toContain("✓ Сайтад");
    expect(container.textContent).toContain("★ 8.3");

    // Card size switcher updates grid minmax and persists
    const largeBtn = Array.from(container.querySelectorAll("button")).find(
      (b) => b.textContent.trim() === "Том",
    );
    expect(largeBtn).toBeTruthy();
    await act(async () => {
      largeBtn.click();
    });
    expect(container.innerHTML).toContain("minmax(265px, 1fr)");

    // Episode count filter "6+ анги" keeps only the 12-episode series
    const ep6Btn = Array.from(container.querySelectorAll("button")).find(
      (b) => b.textContent.trim() === "6+ анги",
    );
    expect(ep6Btn).toBeTruthy();
    await act(async () => {
      ep6Btn.click();
    });
    expect(container.textContent).toContain("Long Anime Series Title");
    expect(container.textContent).not.toContain("Short OVA");
    expect(container.textContent).not.toContain("Full Length Anime Film");

    // Quick Preview opens via ℹ️ button and shows full details + genres + closes on Escape
    const previewBtn = container.querySelector('button[title="Дэлгэрэнгүй урьдчилан харах"]');
    expect(previewBtn).toBeTruthy();
    await act(async () => {
      previewBtn.click();
    });
    await flushTimers(100);

    const dialog = container.querySelector('[role="dialog"]');
    expect(dialog).not.toBeNull();
    expect(dialog.textContent).toContain("Detailed TMDB overview for 1001.");
    expect(dialog.textContent).toContain("Animation");
    expect(dialog.textContent).toContain("12 анги · 2 улирал");

    await act(async () => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    });
    expect(container.querySelector('[role="dialog"]')).toBeNull();
  });
});
