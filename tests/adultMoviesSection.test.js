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
  ADULT_MOVIE_CATEGORY_ID,
  ADULT_MOVIE_GENRES,
  ADULT_MOVIE_GENRE_IDS,
  HENTAI_ADMIN_CATEGORIES,
  getAdultMovieGenreById,
  getItemAdultMovieGenres,
  isAdultMovieCategoryId,
  isAdultMovieCatalogItem,
  isAdultCatalogItem,
  isHentaiCatalogItem,
  isAnimeCatalogItem,
  isCatalogItemVisibleOnSite,
  getPublicAdminCatalog,
  normalizeSiteCategory,
  addOrUpdateAdminItem,
  getAdminItem,
  saveAdminCatalog,
  _setHentaiOnlyModeForTests,
} from "../src/utils/adminCatalog.js";
import { AuthProvider } from "../src/utils/auth.jsx";
import Sidebar from "../src/components/Sidebar.jsx";
import {
  getNavCategories,
  getAllSheetCategories,
} from "../src/components/MobileCategoryBar.jsx";
import { buildHybridSearchResults } from "../src/components/SearchModal.jsx";
import { DISCOVER_PRESETS } from "../src/components/AdminAddTab.jsx";
import MediaCard from "../src/components/MediaCard.jsx";
import HomePage from "../src/pages/HomePage.jsx";

describe("Dedicated Adult Movies (18+ Кино) Section", () => {
  afterEach(() => {
    _setHentaiOnlyModeForTests(null);
    saveAdminCatalog([]);
    localStorage.clear();
    vi.restoreAllMocks();
  });

  const sampleHentai = {
    id: 20001,
    media_type: "tv",
    title: "Sample Hentai OVA",
    name: "Sample Hentai OVA",
    customTitle: "Туршилтын Хентай",
    categories: ["hentai", "hentai_fantasy"],
    first_air_date: "2025-02-01",
    vote_average: 8.2,
    isHidden: false,
  };

  const sampleKoreanAdult = {
    id: 30001,
    media_type: "movie",
    title: "The Handmaiden 18+",
    customTitle: "Үйлчлэгч Бүсгүй 18+",
    categories: ["featured", "adult", "adult_korean", "adult_erotic_drama"],
    release_date: "2024-06-15",
    vote_average: 8.6,
    isHidden: false,
  };

  const sampleWesternAdultTv = {
    id: 30002,
    media_type: "tv",
    title: "Dark Desire",
    name: "Dark Desire",
    customTitle: "Харанхуй Хүсэл",
    categories: ["adult", "adult_western", "adult_series"],
    first_air_date: "2023-10-10",
    vote_average: 7.9,
    isHidden: false,
  };

  const sampleDraftAdult = {
    id: 30003,
    media_type: "movie",
    title: "Hidden Adult Draft",
    customTitle: "Ноорог 18+ Кино",
    categories: ["adult", "adult_japanese"],
    release_date: "2026-01-01",
    vote_average: 7.5,
    isHidden: true,
  };

  const sampleKdrama = {
    id: 40001,
    media_type: "tv",
    title: "Hidden Kdrama",
    name: "Hidden Kdrama",
    customTitle: "Нуугдсан К-Драма",
    categories: ["kdrama"],
    first_air_date: "2025-01-01",
    vote_average: 8.8,
    isHidden: false,
  };

  it("defines 8 adult movie sub-genres, gates playback via isAdultCatalogItem (Secret VIP), and isolates from Hentai/Anime", () => {
    expect(ADULT_MOVIE_CATEGORY_ID).toBe("adult");
    expect(ADULT_MOVIE_GENRES.length).toBe(8);
    expect(ADULT_MOVIE_GENRE_IDS.has("adult_korean")).toBe(true);
    expect(ADULT_MOVIE_GENRE_IDS.has("adult_erotic_drama")).toBe(true);
    expect(getAdultMovieGenreById("adult_japanese")?.label).toBe("Япон 18+");

    expect(isAdultMovieCategoryId("adult")).toBe(true);
    expect(isAdultMovieCategoryId("adult_korean")).toBe(true);
    expect(isAdultMovieCategoryId("hentai_maid")).toBe(false);
    expect(isAdultMovieCategoryId("anime")).toBe(false);

    // Adult movie items are Secret-VIP gated (isAdultCatalogItem = true) and strictly NOT Hentai or Anime
    expect(isAdultMovieCatalogItem(sampleKoreanAdult)).toBe(true);
    expect(isAdultCatalogItem(sampleKoreanAdult)).toBe(true);
    expect(isHentaiCatalogItem(sampleKoreanAdult)).toBe(false);
    expect(isAnimeCatalogItem(sampleKoreanAdult)).toBe(false);
    expect(isAdultMovieCatalogItem(sampleHentai)).toBe(false);
    expect(getItemAdultMovieGenres(sampleKoreanAdult).map((g) => g.id)).toEqual([
      "adult_erotic_drama",
      "adult_korean",
    ]);

    // Visible publicly in HENTAI_ONLY_MODE while drafts & K-Drama stay hidden
    expect(isCatalogItemVisibleOnSite(sampleKoreanAdult)).toBe(true);
    expect(isCatalogItemVisibleOnSite(sampleWesternAdultTv)).toBe(true);
    expect(isCatalogItemVisibleOnSite(sampleDraftAdult)).toBe(false);
    expect(isCatalogItemVisibleOnSite(sampleKdrama)).toBe(false);

    const visibleIds = getPublicAdminCatalog([
      sampleHentai,
      sampleKoreanAdult,
      sampleWesternAdultTv,
      sampleDraftAdult,
      sampleKdrama,
    ]).map((i) => i.id);
    expect(visibleIds).toEqual([20001, 30001, 30002]);

    // Route normalization accepts both "adult" and all adult_* sub-genres
    expect(normalizeSiteCategory("adult")).toBe("adult");
    expect(normalizeSiteCategory("adult_korean")).toBe("adult_korean");
    expect(normalizeSiteCategory("adult_uncensored")).toBe("adult_uncensored");

    // Admin categories & presets expose adult + all 8 sub-genres + adult_movies/adult_tv presets
    expect(HENTAI_ADMIN_CATEGORIES.some((c) => c.id === "adult")).toBe(true);
    for (const g of ADULT_MOVIE_GENRES) {
      expect(HENTAI_ADMIN_CATEGORIES.some((c) => c.id === g.id)).toBe(true);
    }
    expect(DISCOVER_PRESETS.some((p) => p.id === "adult_movies")).toBe(true);
    expect(DISCOVER_PRESETS.some((p) => p.id === "adult_tv")).toBe(true);
  });

  it("keeps Hero banner pinning isolated between Hentai and 18+ Кино", () => {
    saveAdminCatalog([]);
    addOrUpdateAdminItem(sampleHentai, {
      categories: ["hentai", "hentai_fantasy"],
      isHero: true,
      isHidden: false,
    });
    addOrUpdateAdminItem(sampleKoreanAdult, {
      categories: ["adult", "adult_korean"],
      isHero: true,
      isHidden: false,
    });

    expect(getAdminItem("tv", sampleHentai.id)?.isHero).toBe(true);
    expect(getAdminItem("movie", sampleKoreanAdult.id)?.isHero).toBe(true);
  });

  it("exposes 18+ Кино in desktop Sidebar navbar, mobile CategoryBottomSheet, SearchModal, and MediaCard", async () => {
    expect(getNavCategories().some((c) => c.id === "adult")).toBe(true);
    expect(getAllSheetCategories().some((c) => c.id === "adult")).toBe(true);

    // Search matches 18+ Кино by title and Mongolian sub-genre keywords
    const catalog = [sampleHentai, sampleKoreanAdult, sampleWesternAdultTv];
    expect(
      buildHybridSearchResults("Солонгос 18+", [], catalog).map((r) => r.id),
    ).toEqual([sampleKoreanAdult.id]);
    expect(
      buildHybridSearchResults("Харанхуй Хүсэл", [], catalog).map((r) => r.id),
    ).toEqual([sampleWesternAdultTv.id]);

    // MediaCard labels 18+ Кино with its adult sub-genre (never "Хентай")
    const cardHtml = renderToStaticMarkup(
      React.createElement(MediaCard, { item: sampleKoreanAdult, onClick: () => {} }),
    );
    expect(cardHtml).toContain("Эротик драма");
    expect(cardHtml).not.toContain("Хентай");

    // Sidebar renders clickable 18+ Кино nav tab & activates on both "adult" and "adult_korean"
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    const onSelectCategory = vi.fn();

    try {
      await act(async () => {
        root.render(
          React.createElement(
            AuthProvider,
            null,
            React.createElement(Sidebar, {
              page: "home",
              activeCategory: "adult_korean",
              onSelectCategory,
              onNavigate: vi.fn(),
              onSearch: vi.fn(),
              onOpenVip: vi.fn(),
              savedList: [],
            }),
          ),
        );
      });

      const adultTab = container.querySelector(".kat-nav-link--adult");
      expect(adultTab).toBeTruthy();
      expect(adultTab.textContent).toContain("18+ Кино");
      expect(adultTab.classList.contains("active")).toBe(true);

      await act(async () => {
        adultTab.click();
      });
      expect(onSelectCategory).toHaveBeenCalledWith("adult");
    } finally {
      await act(async () => {
        root.unmount();
      });
      container.remove();
    }
  });

  it("renders dedicated 18+ Кино view with sub-genres strictly isolated from Hentai Home", () => {
    saveAdminCatalog([sampleHentai, sampleKoreanAdult, sampleWesternAdultTv]);

    // 1. Hentai Home ("all") NEVER mixes in Adult Movie items
    const hentaiHomeHtml = renderToStaticMarkup(
      React.createElement(HomePage, {
        activeCategory: "all",
        onSelect: () => {},
        onSelectCategory: () => {},
      }),
    );
    expect(hentaiHomeHtml).toContain("Туршилтын Хентай");
    expect(hentaiHomeHtml).not.toContain("Үйлчлэгч Бүсгүй 18+");
    expect(hentaiHomeHtml).not.toContain("Харанхуй Хүсэл");

    // 2. Main 18+ Кино view ("adult") shows ONLY Adult Movie items & all 8 sub-genre pills
    const adultHomeHtml = renderToStaticMarkup(
      React.createElement(HomePage, {
        activeCategory: "adult",
        onSelect: () => {},
        onSelectCategory: () => {},
      }),
    );
    expect(adultHomeHtml).toContain("Насанд хүрэгчдийн кино");
    expect(adultHomeHtml).toContain("18+ VIP");
    expect(adultHomeHtml).toContain("Үйлчлэгч Бүсгүй 18+");
    expect(adultHomeHtml).toContain("Харанхуй Хүсэл");
    expect(adultHomeHtml).toContain("Солонгос 18+");
    expect(adultHomeHtml).toContain("Өрнөдийн 18+");
    expect(adultHomeHtml).not.toContain("Туршилтын Хентай");

    // 3. Sub-genre view ("adult_korean") filters strictly to that sub-genre
    const koreanAdultHtml = renderToStaticMarkup(
      React.createElement(HomePage, {
        activeCategory: "adult_korean",
        onSelect: () => {},
        onSelectCategory: () => {},
      }),
    );
    expect(koreanAdultHtml).toContain("Үйлчлэгч Бүсгүй 18+");
    expect(koreanAdultHtml).not.toContain("Харанхуй Хүсэл");
    expect(koreanAdultHtml).not.toContain("Туршилтын Хентай");
  });
});
