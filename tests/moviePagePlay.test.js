import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";

vi.mock("../src/utils/auth", () => ({
  useAuth: () => ({
    user: { id: "admin-1", email: "admin@test.mn" },
    isVip: true,
    isSecretVip: true,
    canAccessAnime: true,
    isAdmin: true,
  }),
}));

vi.mock("../src/utils/supabase.js", async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    getSupabase: vi.fn(() => null),
    isSupabaseReady: vi.fn(() => false),
  };
});

vi.mock("../src/components/TitleCommunitySection", () => ({
  default: () => React.createElement("div", { "data-testid": "community" }),
}));

vi.mock("../src/utils/api", async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    tmdbFetch: vi.fn(async () => ({
      id: 916224,
      title: "Suzume",
      overview: "A 17-year-old girl discovers a mysterious door.",
      runtime: 122,
      release_date: "2022-11-11",
      original_language: "ja",
      poster_path: "/poster.jpg",
      backdrop_path: "/backdrop.jpg",
      vote_average: 8.0,
      genres: [{ id: 16, name: "Animation" }],
      videos: { results: [] },
    })),
    fetchAnilistData: vi.fn(async () => null),
  };
});

vi.mock("../src/utils/ageRating", async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    fetchMovieRating: vi.fn(async () => ({ cert: "PG", minAge: 10 })),
  };
});

vi.mock("../src/utils/useCredits", () => ({
  useCredits: () => ({ cast: [], crew: [] }),
}));

vi.mock("../src/utils/aiSubtitleTranslator", async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    fetchEpisodeTranslations: vi.fn(async () => ({})),
    ensureMediaMetadataTranslated: vi.fn(async () => null),
  };
});

import MoviePage from "../src/pages/MoviePage.jsx";

describe("MoviePage 1-episode card and playback", () => {
  let container;
  let root;

  beforeEach(() => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    localStorage.clear();
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    // jsdom lacks scrollIntoView on elements
    Element.prototype.scrollIntoView = vi.fn();
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    container.remove();
  });

  it("renders the 1-episode full-movie card and plays without ReferenceError", async () => {
    const onHistory = vi.fn();
    await act(async () => {
      root.render(
        React.createElement(MoviePage, {
          item: {
            id: 916224,
            media_type: "movie",
            title: "Suzume",
            original_language: "ja",
            genre_ids: [16],
            release_date: "2022-11-11",
            backdrop_path: "/backdrop.jpg",
            poster_path: "/poster.jpg",
          },
          apiKey: "test-key",
          playerSettings: {},
          onSave: vi.fn(),
          isSaved: false,
          onHistory,
          progress: {},
          saveProgress: vi.fn(),
          onBack: vi.fn(),
          onSettings: vi.fn(),
          onDownloadStarted: vi.fn(),
          watched: {},
          onMarkWatched: vi.fn(),
          onMarkUnwatched: vi.fn(),
          downloads: [],
          onGoToDownloads: vi.fn(),
          onSelect: vi.fn(),
          onOpenVip: vi.fn(),
          onOpenAuth: vi.fn(),
        }),
      );
    });

    const epCard = container.querySelector(".episode-card");
    expect(epCard).not.toBeNull();
    expect(epCard.textContent).toContain("1-р анги");
    expect(epCard.textContent).toContain("Бүрэн хэмжээний кино");

    await act(async () => {
      epCard.click();
    });

    expect(onHistory).toHaveBeenCalledTimes(1);
    expect(container.querySelector(".player-section")).not.toBeNull();
    expect(container.querySelector("iframe")).not.toBeNull();
    expect(epCard.classList.contains("playing")).toBe(true);
  });
});
