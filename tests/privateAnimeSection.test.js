import { describe, expect, it, vi, afterEach } from "vitest";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";

vi.mock("../src/utils/supabase.js", async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    getSupabase: vi.fn(() => null),
    isSupabaseReady: vi.fn(() => false),
  };
});

import { getSupabase } from "../src/utils/supabase.js";
import {
  ANIME_CATEGORY_ID,
  ADMIN_CATEGORIES,
  HENTAI_ADMIN_CATEGORIES,
  isAnimeCatalogItem,
  isHentaiCatalogItem,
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
  _setHentaiOnlyModeForTests,
  _setAnimeAccessForTests,
  setCurrentUserAnimeAccess,
} from "../src/utils/adminCatalog.js";
import {
  ANIME_ACCESS_CONFIG_KEY,
  hasActiveAnimeAccess,
  mergeAnimeAccessIntoProfile,
  adminGrantVip,
  adminRevokeVip,
} from "../src/utils/auth.jsx";
import { fetchMediaItemForRoute } from "../src/utils/router.js";
import { buildHybridSearchResults } from "../src/components/SearchModal.jsx";
import {
  getNavCategories,
  getAllSheetCategories,
} from "../src/components/MobileCategoryBar.jsx";
import { DISCOVER_PRESETS } from "../src/components/AdminAddTab.jsx";
import { computeStudioReadiness } from "../src/components/AdminQuickManageModal.jsx";
import MediaCard from "../src/components/MediaCard.jsx";
import HomePage from "../src/pages/HomePage.jsx";

describe("Private Admin-Granted Anime Section", () => {
  afterEach(() => {
    _setHentaiOnlyModeForTests(null);
    _setAnimeAccessForTests(null);
    setCurrentUserAnimeAccess(false);
    saveAdminCatalog([]);
    localStorage.clear();
    vi.mocked(getSupabase).mockReturnValue(null);
    vi.restoreAllMocks();
  });

  const sampleHentai = {
    id: 10001,
    media_type: "tv",
    title: "Public Hentai",
    name: "Public Hentai",
    customTitle: "Нийтийн Хентай",
    categories: ["hentai", "hentai_fantasy"],
    first_air_date: "2025-05-01",
    vote_average: 8.1,
    isHidden: false,
  };

  const sampleAnime = {
    id: 127532,
    media_type: "tv",
    title: "Solo Leveling",
    name: "Solo Leveling",
    customTitle: "Ганцаараа Түвшин Ахигч",
    categories: ["featured", "anime"],
    first_air_date: "2024-01-07",
    vote_average: 8.7,
    isHidden: false,
  };

  const sampleDraftAnime = {
    id: 127533,
    media_type: "movie",
    title: "Draft Anime Movie",
    customTitle: "Ноорог Анимэ Кино",
    categories: ["anime"],
    release_date: "2026-01-10",
    vote_average: 8.2,
    isHidden: true,
  };

  it("strictly hides private anime items from visitors/regular users in both site modes and exposes them only when granted", () => {
    expect(isAnimeCatalogItem(sampleAnime)).toBe(true);
    expect(isAnimeCatalogItem(sampleHentai)).toBe(false);
    expect(isAnimeCatalogItem({ categories: ["anime", "hentai"] })).toBe(false);
    expect(isAnimeCatalogItem({ categories: ["anime", "hentai_maid"] })).toBe(false);
    expect(isAnimeCatalogItem({ categories: ["anime", "adult"] })).toBe(false);
    expect(isHentaiCatalogItem(sampleAnime)).toBe(false);

    const catalog = [sampleHentai, sampleAnime, sampleDraftAnime];

    // Default (no anime access) in Hentai-only mode
    expect(isCatalogItemVisibleOnSite(sampleAnime)).toBe(false);
    expect(isCatalogItemVisibleOnSite(sampleHentai)).toBe(true);
    expect(getPublicAdminCatalog(catalog).map((i) => i.id)).toEqual([10001]);
    expect(buildAdminCatalogMap(catalog).has("tv_127532")).toBe(false);
    expect(isItemInAdminCatalog(sampleAnime, catalog)).toBe(false);
    expect(filterItemsToAdminCatalog(catalog, catalog).map((i) => i.id)).toEqual([
      10001,
    ]);
    expect(normalizeSiteCategory("anime")).toBe("all");

    // Still hidden from unauthorized users even if HENTAI_ONLY_MODE is turned off
    _setHentaiOnlyModeForTests(false);
    expect(isCatalogItemVisibleOnSite(sampleAnime)).toBe(false);
    expect(getPublicAdminCatalog(catalog).map((i) => i.id)).toEqual([10001]);
    expect(normalizeSiteCategory("anime")).toBe("all");

    // Visible once admin grants anime access (even while HENTAI_ONLY_MODE is true)
    _setHentaiOnlyModeForTests(true);
    _setAnimeAccessForTests(true);
    expect(isCatalogItemVisibleOnSite(sampleAnime)).toBe(true);
    expect(isCatalogItemVisibleOnSite(sampleDraftAnime)).toBe(false);
    expect(getPublicAdminCatalog(catalog).map((i) => i.id)).toEqual([
      10001, 127532,
    ]);
    expect(buildAdminCatalogMap(catalog).has("tv_127532")).toBe(true);
    expect(isItemInAdminCatalog(sampleAnime, catalog)).toBe(true);
    expect(normalizeSiteCategory("anime")).toBe(ANIME_CATEGORY_ID);
  });

  it("keeps hero banner pinning isolated between public Hentai and private Anime", () => {
    saveAdminCatalog([]);
    addOrUpdateAdminItem(sampleHentai, {
      categories: ["hentai", "hentai_fantasy"],
      isHero: true,
      isHidden: false,
    });
    addOrUpdateAdminItem(sampleAnime, {
      categories: ["anime"],
      isHero: true,
      isHidden: false,
    });

    expect(getAdminItem("tv", sampleHentai.id)?.isHero).toBe(true);
    expect(getAdminItem("tv", sampleAnime.id)?.isHero).toBe(true);
  });

  it("blocks direct media routes and hybrid search for private anime unless user has anime access", async () => {
    saveAdminCatalog([sampleHentai, sampleAnime, sampleDraftAnime]);

    // Unauthorized user
    expect(
      await fetchMediaItemForRoute({
        page: "tv",
        mediaType: "tv",
        id: sampleAnime.id,
      }),
    ).toBeNull();
    expect(
      buildHybridSearchResults("Solo Leveling", [], [sampleHentai, sampleAnime]),
    ).toEqual([]);
    expect(
      buildHybridSearchResults("анимэ", [], [sampleHentai, sampleAnime]),
    ).toEqual([]);

    // Anime-permitted user
    const resolved = await fetchMediaItemForRoute(
      { page: "tv", mediaType: "tv", id: sampleAnime.id, season: 1, episode: 2 },
      null,
      { allowAnime: true },
    );
    expect(resolved?.id).toBe(sampleAnime.id);
    expect(resolved?._initialEpisode).toBe(2);

    // Draft anime still blocked for non-admin anime-permitted user, allowed for admin
    expect(
      await fetchMediaItemForRoute(
        { page: "movie", mediaType: "movie", id: sampleDraftAnime.id },
        null,
        { allowAnime: true, allowHidden: false },
      ),
    ).toBeNull();
    expect(
      (
        await fetchMediaItemForRoute(
          { page: "movie", mediaType: "movie", id: sampleDraftAnime.id },
          null,
          { allowHidden: true },
        )
      )?.id,
    ).toBe(sampleDraftAnime.id);

    // Search matches by title and "анимэ" keyword for authorized user
    expect(
      buildHybridSearchResults(
        "ганцаараа",
        [],
        [sampleHentai, sampleAnime],
        "all",
        "all",
        { allowAnime: true },
      ).map((r) => r.id),
    ).toEqual([sampleAnime.id]);
    expect(
      buildHybridSearchResults(
        "анимэ",
        [],
        [sampleHentai, sampleAnime],
        "all",
        "all",
        { allowAnime: true },
      ).map((r) => r.id),
    ).toEqual([sampleAnime.id]);
  });

  it("hides Anime nav/sheet items, separates HomePage sections, and labels MediaCard cleanly", () => {
    expect(
      getNavCategories({ allowAnime: false }).some((c) => c.id === "anime"),
    ).toBe(false);
    expect(
      getAllSheetCategories({ allowAnime: false }).some((c) => c.id === "anime"),
    ).toBe(false);
    expect(
      getNavCategories({ allowAnime: true }).some((c) => c.id === "anime"),
    ).toBe(true);
    expect(
      getAllSheetCategories({ allowAnime: true }).some((c) => c.id === "anime"),
    ).toBe(true);

    _setHentaiOnlyModeForTests(false);
    expect(
      getNavCategories({ allowAnime: false }).some((c) => c.id === "anime"),
    ).toBe(false);
    expect(
      getNavCategories({ allowAnime: true }).some((c) => c.id === "anime"),
    ).toBe(true);
    _setHentaiOnlyModeForTests(true);

    saveAdminCatalog([sampleHentai, sampleAnime]);

    // Unauthorized HomePage never leaks anime section or title
    const unauthHtml = renderToStaticMarkup(
      React.createElement(HomePage, {
        activeCategory: "anime",
        canAccessAnime: false,
        onSelect: () => {},
      }),
    );
    expect(unauthHtml).not.toContain("kat-anime-section");
    expect(unauthHtml).not.toContain("Ганцаараа Түвшин Ахигч");
    expect(unauthHtml).not.toContain("kat-genre-pill--anime");

    // Authorized user on Anime tab sees private anime only (no Hentai mixed in)
    const authAnimeHtml = renderToStaticMarkup(
      React.createElement(HomePage, {
        activeCategory: "anime",
        canAccessAnime: true,
        onSelect: () => {},
      }),
    );
    expect(authAnimeHtml).toContain("kat-anime-section");
    expect(authAnimeHtml).toContain("Ганцаараа Түвшин Ахигч");
    expect(authAnimeHtml).not.toContain("Нийтийн Хентай");

    // Authorized user on main Hentai tab sees quick Anime pill but no anime cards leaked into Hentai rows
    const authHomeHtml = renderToStaticMarkup(
      React.createElement(HomePage, {
        activeCategory: "all",
        canAccessAnime: true,
        onSelect: () => {},
      }),
    );
    expect(authHomeHtml).toContain("kat-genre-pill--anime");
    expect(authHomeHtml).toContain("Нийтийн Хентай");
    expect(authHomeHtml).not.toContain("Ганцаараа Түвшин Ахигч");

    // MediaCard labels private anime as "Анимэ" instead of "Хентай" in Hentai-only mode
    const cardHtml = renderToStaticMarkup(
      React.createElement(MediaCard, { item: sampleAnime, onClick: () => {} }),
    );
    expect(cardHtml).toContain("Анимэ");
    expect(cardHtml).not.toContain("Хентай");
  });

  it("evaluates anime access expiry and gracefully grants/revokes via streambert_app_config fallback before migration 006", async () => {
    const now = Date.UTC(2026, 11, 7, 12, 0, 0);
    expect(hasActiveAnimeAccess(null, now)).toBe(false);
    expect(hasActiveAnimeAccess({ is_anime_vip: false }, now)).toBe(false);
    expect(
      hasActiveAnimeAccess({ is_anime_vip: true, anime_vip_expiration: null }, now),
    ).toBe(true);
    expect(
      hasActiveAnimeAccess(
        {
          is_anime_vip: true,
          anime_vip_expiration: new Date(now + 86400000).toISOString(),
        },
        now,
      ),
    ).toBe(true);
    expect(
      hasActiveAnimeAccess(
        {
          is_anime_vip: true,
          anime_vip_expiration: new Date(now - 1000).toISOString(),
        },
        now,
      ),
    ).toBe(false);

    // Fallback config merge when native column does not exist yet
    const merged = mergeAnimeAccessIntoProfile(
      { id: "u-1", email: "user@example.com", is_vip: false },
      { "u-1": { active: true, expiration: null } },
    );
    expect(merged.is_anime_vip).toBe(true);
    expect(merged.anime_vip_expiration).toBeNull();

    // Grant & revoke fallback flow when Supabase returns PGRST204 for missing is_anime_vip column
    let storedConfig = {};
    const mockSb = {
      from: vi.fn((table) => {
        if (table === "streambert_profiles") {
          return {
            update: vi.fn(() => ({
              eq: vi.fn(() => ({
                select: vi.fn(() => ({
                  maybeSingle: vi.fn(async () => ({
                    data: null,
                    error: {
                      code: "PGRST204",
                      message:
                        "Could not find the 'is_anime_vip' column of 'streambert_profiles' in the schema cache",
                    },
                  })),
                })),
              })),
            })),
          };
        }
        if (table === "streambert_app_config") {
          return {
            select: vi.fn(() => ({
              eq: vi.fn(() => ({
                maybeSingle: vi.fn(async () => ({
                  data: { config_key: ANIME_ACCESS_CONFIG_KEY, config_value: storedConfig },
                  error: null,
                })),
              })),
            })),
            upsert: vi.fn(async (row) => {
              storedConfig = row.config_value;
              return { error: null };
            }),
          };
        }
        if (table === "streambert_vip_grants") {
          return {
            insert: vi.fn(async () => ({ error: null })),
          };
        }
        return {};
      }),
    };
    vi.mocked(getSupabase).mockReturnValue(mockSb);

    const grantRes = await adminGrantVip({
      targetUser: { id: "u-42", email: "fan@example.com" },
      adminUserId: "admin-1",
      tier: "anime",
      isLifetime: true,
    });
    expect(grantRes.ok).toBe(true);
    expect(grantRes.tier).toBe("anime");
    expect(grantRes.usedFallback).toBe(true);
    expect(grantRes.profile.is_anime_vip).toBe(true);
    expect(storedConfig["u-42"]?.active).toBe(true);
    expect(storedConfig["u-42"]?.expiration).toBeNull();

    const revokeRes = await adminRevokeVip("u-42", { tier: "anime" });
    expect(revokeRes.ok).toBe(true);
    expect(revokeRes.profile.is_anime_vip).toBe(false);
    expect(storedConfig["u-42"]).toBeUndefined();
  });

  it("registers admin Anime category, TMDB discover presets, and Studio readiness cleanly", () => {
    expect(ADMIN_CATEGORIES.some((c) => c.id === "anime")).toBe(true);
    expect(HENTAI_ADMIN_CATEGORIES.some((c) => c.id === "anime")).toBe(true);

    const animeAll = DISCOVER_PRESETS.find((p) => p.id === "anime_all");
    const animeTv = DISCOVER_PRESETS.find((p) => p.id === "anime_tv");
    const animeMovie = DISCOVER_PRESETS.find((p) => p.id === "anime_movie");
    expect(animeAll?.defaultCategory).toBe("anime");
    expect(animeAll?.combinedSources).toEqual(["anime_tv", "anime_movie"]);
    expect(animeTv?.endpoint).toContain("with_genres=16");
    expect(animeTv?.endpoint).toContain("with_original_language=ja");
    expect(animeMovie?.endpoint).toContain("with_genres=16");

    expect(
      guessDefaultAdminCategories({ id: 99, _presetCategory: "anime" }, "tv"),
    ).toEqual(["anime"]);

    const readiness = computeStudioReadiness({
      mediaType: "tv",
      hasMnTitle: true,
      hasMnOverview: true,
      selectedCategories: ["anime"],
      hentaiOnly: true,
      posterPath: "/poster.jpg",
      epTranslations: { s1e1: { videoUrl: "https://cdn.example.com/ep1.m3u8" } },
      totalTvEps: 12,
      subbedCount: 1,
    });
    const genreStep = readiness.items.find((i) => i.id === "genres");
    expect(genreStep?.done).toBe(true);
    expect(genreStep?.detail).toContain("Анимэ");
    expect(readiness.pct).toBe(100);
  });
});
