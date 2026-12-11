import { describe, expect, it, afterEach, vi } from "vitest";
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";

vi.mock("../src/utils/supabase.js", async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    getSupabase: vi.fn(() => null),
    isSupabaseReady: vi.fn(() => false),
  };
});

import {
  KINO_CATEGORY_ID,
  KINO_GENRES,
  KINO_GENRE_IDS,
  HENTAI_ADMIN_CATEGORIES,
  getKinoGenreById,
  getItemKinoGenres,
  isKinoCategoryId,
  inferKinoGenresFromTmdbItem,
  isAdminMovieCatalogItem,
  isExplicitAdminKinoItem,
  isAdultCatalogItem,
  isAdultMovieCatalogItem,
  isHentaiCatalogItem,
  isAnimeCatalogItem,
  isCatalogItemVisibleOnSite,
  getPublicAdminCatalog,
  buildAdminCatalogMap,
  isItemInAdminCatalog,
  filterItemsToAdminCatalog,
  normalizeSiteCategory,
  guessDefaultAdminCategories,
  addOrUpdateAdminItem,
  getAdminItem,
  saveAdminCatalog,
  setCurrentUserAdminAccess,
  _setAdminAccessForTests,
  _setAnimeAccessForTests,
  _setHentaiOnlyModeForTests,
} from "../src/utils/adminCatalog.js";
import { fetchMediaItemForRoute } from "../src/utils/router.js";
import { AuthProvider } from "../src/utils/auth.jsx";
import Sidebar from "../src/components/Sidebar.jsx";
import {
  getNavCategories,
  getAllSheetCategories,
} from "../src/components/MobileCategoryBar.jsx";
import { buildHybridSearchResults } from "../src/components/SearchModal.jsx";
import { DISCOVER_PRESETS } from "../src/components/AdminAddTab.jsx";
import { computeStudioReadiness } from "../src/components/AdminQuickManageModal.jsx";
import MediaCard from "../src/components/MediaCard.jsx";
import HomePage from "../src/pages/HomePage.jsx";

describe("Admin-Only Regular Movies (🎬 Кино) Section", () => {
  afterEach(() => {
    _setHentaiOnlyModeForTests(null);
    _setAdminAccessForTests(null);
    _setAnimeAccessForTests(null);
    setCurrentUserAdminAccess(false);
    saveAdminCatalog([]);
    localStorage.clear();
    vi.restoreAllMocks();
  });

  const sampleHentai = {
    id: 50001,
    media_type: "tv",
    title: "Public Hentai OVA",
    name: "Public Hentai OVA",
    customTitle: "Нийтийн Хентай",
    categories: ["hentai", "hentai_fantasy"],
    first_air_date: "2025-02-01",
    vote_average: 8.1,
    isHidden: false,
  };

  const sampleAdultMovie = {
    id: 50002,
    media_type: "movie",
    title: "Public Adult Film",
    customTitle: "Нийтийн 18+ Кино",
    categories: ["adult", "adult_korean"],
    release_date: "2024-06-15",
    vote_average: 8.3,
    isHidden: false,
  };

  const sampleAnime = {
    id: 50003,
    media_type: "tv",
    title: "Private Anime Show",
    name: "Private Anime Show",
    customTitle: "Нууц Анимэ",
    categories: ["anime"],
    first_air_date: "2024-04-01",
    vote_average: 8.8,
    isHidden: false,
  };

  const sampleActionMovie = {
    id: 60001,
    media_type: "movie",
    title: "Dune: Part Two",
    customTitle: "Дюн: Хоёрдугаар хэсэг",
    categories: ["featured", "kino", "kino_scifi", "kino_action"],
    release_date: "2024-03-01",
    vote_average: 8.7,
    adult: false,
    isHidden: false,
  };

  const sampleKdramaSeries = {
    id: 60002,
    media_type: "tv",
    title: "Moving",
    name: "Moving",
    customTitle: "Хөдөлгөөн",
    categories: ["kino", "kino_kdrama", "kino_series"],
    first_air_date: "2023-08-09",
    vote_average: 8.9,
    adult: false,
    isHidden: false,
  };

  const sampleDraftKino = {
    id: 60003,
    media_type: "movie",
    title: "Draft Regular Movie",
    customTitle: "Ноорог Энгийн Кино",
    categories: ["kino", "kino_drama"],
    release_date: "2026-01-01",
    vote_average: 7.5,
    adult: false,
    isHidden: true,
  };

  it("strictly hides Admin Kino from visitors, VIP users, AND Anime-granted non-admins, and exposes it ONLY to Admin", () => {
    expect(KINO_CATEGORY_ID).toBe("kino");
    expect(KINO_GENRES.length).toBe(10);
    expect(KINO_GENRE_IDS.has("kino_action")).toBe(true);
    expect(KINO_GENRE_IDS.has("kino_kdrama")).toBe(true);
    expect(getKinoGenreById("kino_scifi")?.label).toBe("Уран зөгнөлт");
    expect(isKinoCategoryId("kino")).toBe(true);
    expect(isKinoCategoryId("kino_action")).toBe(true);
    expect(isKinoCategoryId("adult")).toBe(false);
    expect(isKinoCategoryId("hentai_maid")).toBe(false);

    // Classification isolation: regular Kino is NEVER Adult/Hentai/Anime
    expect(isExplicitAdminKinoItem(sampleActionMovie)).toBe(true);
    expect(isAdminMovieCatalogItem(sampleActionMovie)).toBe(true);
    expect(isAdultCatalogItem(sampleActionMovie)).toBe(false);
    expect(isAdultMovieCatalogItem(sampleActionMovie)).toBe(false);
    expect(isHentaiCatalogItem(sampleActionMovie)).toBe(false);
    expect(isAnimeCatalogItem(sampleActionMovie)).toBe(false);
    expect(isAdminMovieCatalogItem(sampleHentai)).toBe(false);
    expect(isAdminMovieCatalogItem(sampleAdultMovie)).toBe(false);
    expect(isAdminMovieCatalogItem(sampleAnime)).toBe(false);

    const catalog = [
      sampleHentai,
      sampleAdultMovie,
      sampleAnime,
      sampleActionMovie,
      sampleKdramaSeries,
      sampleDraftKino,
    ];

    // 1. Regular visitor / VIP user (allowAdminMovies = false, allowAnime = false)
    expect(isCatalogItemVisibleOnSite(sampleActionMovie)).toBe(false);
    expect(isCatalogItemVisibleOnSite(sampleKdramaSeries)).toBe(false);
    expect(getPublicAdminCatalog(catalog).map((i) => i.id)).toEqual([
      50001, 50002,
    ]);
    expect(buildAdminCatalogMap(catalog).has("movie_60001")).toBe(false);
    expect(isItemInAdminCatalog(sampleActionMovie, catalog)).toBe(false);
    expect(filterItemsToAdminCatalog(catalog, catalog).map((i) => i.id)).toEqual([
      50001, 50002,
    ]);
    expect(normalizeSiteCategory("kino")).toBe("all");
    expect(normalizeSiteCategory("kino_action")).toBe("all");

    // 2. Non-admin user WITH Anime access STILL cannot see Admin Kino
    _setAnimeAccessForTests(true);
    expect(isCatalogItemVisibleOnSite(sampleActionMovie)).toBe(false);
    expect(getPublicAdminCatalog(catalog).map((i) => i.id)).toEqual([
      50001, 50002, 50003,
    ]);
    expect(normalizeSiteCategory("kino")).toBe("all");
    expect(normalizeSiteCategory("kino_kdrama")).toBe("all");

    // 3. Explicit kino items remain hidden from non-admins even if HENTAI_ONLY_MODE is turned off
    _setHentaiOnlyModeForTests(false);
    expect(isCatalogItemVisibleOnSite(sampleActionMovie)).toBe(false);
    expect(normalizeSiteCategory("kino")).toBe("all");
    _setHentaiOnlyModeForTests(true);

    // 4. Admin user (allowAdminMovies = true) sees all published Kino items (draft still hidden from public list)
    _setAdminAccessForTests(true);
    expect(isCatalogItemVisibleOnSite(sampleActionMovie)).toBe(true);
    expect(isCatalogItemVisibleOnSite(sampleKdramaSeries)).toBe(true);
    expect(isCatalogItemVisibleOnSite(sampleDraftKino)).toBe(false);
    expect(getPublicAdminCatalog(catalog).map((i) => i.id)).toEqual([
      50001, 50002, 50003, 60001, 60002,
    ]);
    expect(buildAdminCatalogMap(catalog).has("movie_60001")).toBe(true);
    expect(isItemInAdminCatalog(sampleActionMovie, catalog)).toBe(true);
    expect(normalizeSiteCategory("kino")).toBe("kino");
    expect(normalizeSiteCategory("kino_action")).toBe("kino_action");
    expect(normalizeSiteCategory("kino_kdrama")).toBe("kino_kdrama");
  });

  it("auto-infers Kino sub-genres from TMDB genre_ids, origin country, and media_type", () => {
    const inferredActionSciFi = inferKinoGenresFromTmdbItem(
      { genre_ids: [28, 878, 12], original_language: "en" },
      "movie",
    );
    expect(inferredActionSciFi).toContain("kino_action");
    expect(inferredActionSciFi).toContain("kino_scifi");

    const inferredKdrama = inferKinoGenresFromTmdbItem(
      { genre_ids: [18, 10749], origin_country: ["KR"], original_language: "ko" },
      "tv",
    );
    expect(inferredKdrama).toContain("kino_kdrama");
    expect(inferredKdrama).toContain("kino_series");
    expect(inferredKdrama).toContain("kino_drama");
    expect(inferredKdrama).toContain("kino_romance");

    const guessed = guessDefaultAdminCategories(
      { _presetCategory: "kino", genre_ids: [27, 53], media_type: "movie" },
      "movie",
    );
    expect(guessed).toContain("kino");
    expect(guessed).toContain("kino_horror");
    expect(guessed).toContain("kino_thriller");
    expect(guessed).not.toContain("hentai");
    expect(guessed).not.toContain("adult");

    // Admin categories & presets expose kino + all 10 genres + 3 Admin Kino presets
    expect(HENTAI_ADMIN_CATEGORIES.some((c) => c.id === "kino")).toBe(true);
    for (const g of KINO_GENRES) {
      expect(HENTAI_ADMIN_CATEGORIES.some((c) => c.id === g.id)).toBe(true);
    }
    expect(DISCOVER_PRESETS.some((p) => p.id === "kino_movies")).toBe(true);
    expect(DISCOVER_PRESETS.some((p) => p.id === "kino_tv")).toBe(true);
    expect(DISCOVER_PRESETS.some((p) => p.id === "kino_kdrama")).toBe(true);

    // Studio readiness recognizes Admin Kino categories cleanly
    const readiness = computeStudioReadiness({
      mediaType: "movie",
      selectedCategories: ["kino", "kino_action"],
      hentaiOnly: true,
    });
    const genreCheck = readiness.items.find((i) => i.id === "genres");
    expect(genreCheck?.done).toBe(true);
    expect(genreCheck?.detail).toContain("Админ Кино");
  });

  it("keeps Hero banner pinning isolated across all 4 sections (Hentai, 18+ Кино, Anime, Admin Kino)", () => {
    saveAdminCatalog([]);
    addOrUpdateAdminItem(sampleHentai, {
      categories: ["hentai", "hentai_fantasy"],
      isHero: true,
      isHidden: false,
    });
    addOrUpdateAdminItem(sampleAdultMovie, {
      categories: ["adult", "adult_korean"],
      isHero: true,
      isHidden: false,
    });
    addOrUpdateAdminItem(sampleAnime, {
      categories: ["anime"],
      isHero: true,
      isHidden: false,
    });
    addOrUpdateAdminItem(sampleActionMovie, {
      categories: ["kino", "kino_scifi", "kino_action"],
      isHero: true,
      isHidden: false,
    });

    expect(getAdminItem("tv", sampleHentai.id)?.isHero).toBe(true);
    expect(getAdminItem("movie", sampleAdultMovie.id)?.isHero).toBe(true);
    expect(getAdminItem("tv", sampleAnime.id)?.isHero).toBe(true);
    expect(getAdminItem("movie", sampleActionMovie.id)?.isHero).toBe(true);
  });

  it("blocks direct media routes, hybrid search, nav bars, and sheet items for non-admins, and unlocks them for Admin", async () => {
    saveAdminCatalog([
      sampleHentai,
      sampleAdultMovie,
      sampleActionMovie,
      sampleKdramaSeries,
    ]);

    // 1. Direct route blocked for non-admin (even with allowAnime: true)
    expect(
      await fetchMediaItemForRoute(
        { page: "movie", mediaType: "movie", id: sampleActionMovie.id },
        null,
        { allowAnime: true, allowAdminMovies: false, allowHidden: false },
      ),
    ).toBeNull();

    // Allowed for Admin
    const resolved = await fetchMediaItemForRoute(
      { page: "movie", mediaType: "movie", id: sampleActionMovie.id },
      null,
      { allowAdminMovies: true },
    );
    expect(resolved?.id).toBe(sampleActionMovie.id);

    // 2. Hybrid Search strictly hides Kino from non-admins, finds by title & genre for Admin
    const allCatalog = [sampleHentai, sampleAdultMovie, sampleActionMovie, sampleKdramaSeries];
    expect(
      buildHybridSearchResults("Dune", [], allCatalog, "all", "all", {
        allowAnime: true,
        allowAdminMovies: false,
      }),
    ).toEqual([]);
    expect(
      buildHybridSearchResults("Зөгнөлт", [], allCatalog, "all", "all", {
        allowAnime: true,
        allowAdminMovies: false,
      }),
    ).toEqual([]);

    expect(
      buildHybridSearchResults("Dune", [], allCatalog, "all", "all", {
        allowAdminMovies: true,
      }).map((r) => r.id),
    ).toEqual([sampleActionMovie.id]);
    expect(
      buildHybridSearchResults("Зөгнөлт", [], allCatalog, "all", "all", {
        allowAdminMovies: true,
      }).map((r) => r.id),
    ).toEqual([sampleActionMovie.id]);

    // 3. Mobile nav & bottom sheet strictly hide Kino for non-admins and show for Admin
    expect(
      getNavCategories({ allowAnime: true, allowAdminMovies: false }).some(
        (c) => c.id === "kino",
      ),
    ).toBe(false);
    expect(
      getAllSheetCategories({ allowAnime: true, allowAdminMovies: false }).some(
        (c) => c.id === "kino",
      ),
    ).toBe(false);
    expect(
      getNavCategories({ allowAdminMovies: true }).some((c) => c.id === "kino"),
    ).toBe(true);
    expect(
      getAllSheetCategories({ allowAdminMovies: true }).some(
        (c) => c.id === "kino",
      ),
    ).toBe(true);

    // 4. Desktop Sidebar hides 🎬 Кино tab when not logged in as Admin
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    try {
      await act(async () => {
        root.render(
          React.createElement(
            AuthProvider,
            null,
            React.createElement(Sidebar, {
              page: "home",
              activeCategory: "all",
              onSelectCategory: vi.fn(),
              onNavigate: vi.fn(),
              onSearch: vi.fn(),
              onOpenVip: vi.fn(),
              savedList: [],
            }),
          ),
        );
      });
      expect(container.querySelector(".kat-nav-link--kino")).toBeNull();
      // Public 18+ Кино remains visible!
      expect(container.querySelector(".kat-nav-link--adult")).toBeTruthy();
    } finally {
      await act(async () => {
        root.unmount();
      });
      container.remove();
    }

    // 5. MediaCard labels Admin Kino with its regular genre (NEVER "Хентай")
    expect(getItemKinoGenres(sampleActionMovie).map((g) => g.id)).toEqual([
      "kino_action",
      "kino_scifi",
    ]);
    const cardHtml = renderToStaticMarkup(
      React.createElement(MediaCard, { item: sampleActionMovie, onClick: () => {} }),
    );
    expect(cardHtml).toContain("Тулаант");
    expect(cardHtml).not.toContain("Хентай");
  });

  it("renders dedicated Admin-only Кино view in HomePage ONLY for Admin and isolates it from Hentai & 18+ Кино", () => {
    saveAdminCatalog([
      sampleHentai,
      sampleAdultMovie,
      sampleActionMovie,
      sampleKdramaSeries,
    ]);

    // 1. Non-admin attempting activeCategory="kino" sees ZERO Kino items & ZERO Kino section
    const nonAdminHtml = renderToStaticMarkup(
      React.createElement(HomePage, {
        activeCategory: "kino",
        canAccessAdminMovies: false,
        canAccessAnime: true,
        onSelect: () => {},
        onSelectCategory: () => {},
      }),
    );
    expect(nonAdminHtml).not.toContain("Зөвхөн Админд");
    expect(nonAdminHtml).not.toContain("Дюн: Хоёрдугаар хэсэг");
    expect(nonAdminHtml).not.toContain("Хөдөлгөөн");

    // 2. Public Hentai Home ("all") NEVER leaks Admin Kino even when viewed by Admin
    const adminOnHentaiHomeHtml = renderToStaticMarkup(
      React.createElement(HomePage, {
        activeCategory: "all",
        canAccessAdminMovies: true,
        onSelect: () => {},
        onSelectCategory: () => {},
      }),
    );
    expect(adminOnHentaiHomeHtml).toContain("Нийтийн Хентай");
    expect(adminOnHentaiHomeHtml).not.toContain("Дюн: Хоёрдугаар хэсэг");
    expect(adminOnHentaiHomeHtml).not.toContain("Хөдөлгөөн");

    // 3. Admin viewing "kino" sees the dedicated Admin-only Movies section & all 10 genre pills
    const adminKinoHtml = renderToStaticMarkup(
      React.createElement(HomePage, {
        activeCategory: "kino",
        canAccessAdminMovies: true,
        onSelect: () => {},
        onSelectCategory: () => {},
      }),
    );
    expect(adminKinoHtml).toContain("Бүх төрлийн кино");
    expect(adminKinoHtml).toContain("Зөвхөн Админд");
    expect(adminKinoHtml).toContain("Дюн: Хоёрдугаар хэсэг");
    expect(adminKinoHtml).toContain("Хөдөлгөөн");
    expect(adminKinoHtml).toContain("Тулаант");
    expect(adminKinoHtml).toContain("Уран зөгнөлт");
    expect(adminKinoHtml).not.toContain("Нийтийн Хентай");
    expect(adminKinoHtml).not.toContain("Нийтийн 18+ Кино");

    // 4. Admin filtering sub-genre "kino_kdrama" sees ONLY K-Drama Kino items
    const adminKdramaHtml = renderToStaticMarkup(
      React.createElement(HomePage, {
        activeCategory: "kino_kdrama",
        canAccessAdminMovies: true,
        onSelect: () => {},
        onSelectCategory: () => {},
      }),
    );
    expect(adminKdramaHtml).toContain("Хөдөлгөөн");
    expect(adminKdramaHtml).not.toContain("Дюн: Хоёрдугаар хэсэг");
    expect(adminKdramaHtml).not.toContain("Нийтийн Хентай");
  });
});
