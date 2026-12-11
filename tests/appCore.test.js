import { describe, expect, it, vi, afterEach } from "vitest";

vi.mock("../src/utils/supabase.js", async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    getSupabase: vi.fn(() => null),
    isSupabaseReady: vi.fn(() => false),
  };
});

import {
  parseRoutePath,
  routeToPath,
  syncBrowserUrl,
  fetchMediaItemForRoute,
} from "../src/utils/router.js";
import { getAuthRedirectUrl } from "../src/utils/auth.jsx";
import {
  ADMIN_CATEGORIES,
  HENTAI_ONLY_MODE,
  HENTAI_GENRES,
  HENTAI_NAV_GENRES,
  HIDDEN_CATEGORY_MARKER,
  getAdminCatalog,
  getPublicAdminCatalog,
  saveAdminCatalog,
  addOrUpdateAdminItem,
  setAdminItemSiteVisibility,
  setAdminItemsSiteVisibilityBulk,
  getAdminItem,
  getHentaiGenreById,
  classifyHentaiCategoriesFromSignals,
  applyHentaiCategoryLabelOverrides,
  saveHentaiCategoryLabelOverrides,
  syncHentaiCategoryLabelsFromSupabase,
  resetHentaiCategoryLabelOverrides,
  getDefaultHentaiCategoryLabels,
  getHentaiCategoryLabelOverrides,
  hasRemoteCategoryLabelsSynced,
  SUPABASE_CATEGORY_LABELS_SUB_KEY,
  buildAdminCatalogMap,
  isCatalogItemHidden,
  isItemInAdminCatalog,
  isAdultCatalogItem,
  isHentaiCatalogItem,
  normalizeSiteCategory,
  _setHentaiOnlyModeForTests,
  isCustomManualItemId,
  generateCustomManualItemId,
  filterItemsToAdminCatalog,
  guessDefaultAdminCategories,
  parseTmdbLookupInput,
  parseSrtEpisodeFilename,
  getAdminItemCompleteness,
  getItemReleaseYear,
  getAvailableCatalogYears,
  getAvailableYearBuckets,
  matchesYearFilter,
  filterItemsByYear,
  formatYearFilterLabel,
  matchesRatingFilter,
  filterItemsByRating,
  formatRatingFilterLabel,
  pushLocalCatalogToSupabase,
  syncAdminCatalogFromSupabase,
  _resetCatalogSchemaProbeForTests,
} from "../src/utils/adminCatalog.js";
import { getSupabase } from "../src/utils/supabase.js";
import { mergeUserDataSnapshots } from "../src/utils/cloudSync.js";
import {
  fetchAnilistData,
  getAvailablePlayerSources,
  getDefaultAnimeSource,
  getNextNonAsyncSource,
  getSourceUrl,
  pickAutoPlayerSource,
  pickInitialPlayerSource,
  resolveInitialBrowserPlayerSource,
  saveManualPlayerSource,
  sourceIsAnimeCapable,
  sourceIsForeignDub,
  sourceSupportsNativeSubControl,
  sourceSupportsPostMessageSync,
  FOREIGN_DUB_OPT_IN_KEY,
  MANUAL_PLAYER_SOURCE_KEY,
  NON_ANIME_DEFAULT_SOURCE,
} from "../src/utils/api.js";
import { isDirectVideoUrl } from "../src/components/NativeHlsPlayer.jsx";
import {
  buildR2VideoObjectKey,
  formatBytes,
  inferVideoContentType,
} from "../src/utils/r2MediaUpload.js";
import { buildHybridSearchResults } from "../src/components/SearchModal.jsx";
import {
  buildDiscoverEndpointWithYear,
  DISCOVER_PRESETS,
} from "../src/components/AdminAddTab.jsx";
import { NAV_CATEGORIES } from "../src/components/Sidebar.jsx";
import { FULL_NAV_CATEGORIES } from "../src/components/MobileCategoryBar.jsx";
import {
  resolveActualGeminiModel,
  resolveBatchExecutionConfig,
  resolveTaskGeminiModel,
  applyGeminiThinkingConfig,
  FREE_MODEL_FALLBACK_ORDER,
  callGeminiGenerateContent,
  getAiSubtitleJobState,
  resetGeminiKeyPoolStates,
  resetGeminiModelHealthStates,
  getGeminiKeyPoolStatus,
  hasCyrillicText,
  isTranslatedCyrillicValue,
  pickPreferredMongolianText,
  mergeEpisodeTranslationMaps,
  parseEpisodeTranslationsPayload,
  translateSeasonEpisodesWithGemini,
  formatElapsedDuration,
  computeJobProgressPercent,
  startAiSubtitleJob,
  enqueueMediaAutoTranslateJob,
  clearAiTranslationQueue,
  subscribeAiSubtitleJob,
  stopAiSubtitleJob,
  dismissAiSubtitleJobBanner,
  saveGeminiSubtitleConfig,
  saveCachedMediaMetadata,
  getCachedMediaMetadata,
  translateGenreToMongolian,
  translateGenresListToMongolian,
  translateTvStatusToMongolian,
  translateLanguageCodeToMongolian,
  translateCrewJobToMongolian,
  getRichMetaKey,
  saveRichMediaMeta,
  getCachedRichMediaMeta,
  normalizeVideoUrlInput,
  getEpisodeCustomVideoUrl,
  isEpisodeHidden,
  filterVisibleEpisodes,
  setEpisodeVisibility,
  setEpisodesVisibilityBatch,
  getCachedEpisodeTranslations,
  saveEpisodeTranslations,
  parseBulkEpisodeVideoLinks,
} from "../src/utils/aiSubtitleTranslator.js";
import { storage, STORAGE_KEYS } from "../src/utils/storage.js";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import WebAdBlockBanner, {
  ADBLOCK_EXTENSION_URL,
  isAdblockHintDismissed,
  setAdblockHintDismissed,
  shouldShowWebAdblockBanner,
} from "../src/components/WebAdBlockBanner.jsx";
import BlockedStatsModal from "../src/components/BlockedStatsModal.jsx";
import {
  promoteIframeFullscreenToContainer,
  requestNativeContainerFullscreen,
} from "../src/utils/playerFullscreen.js";
import {
  PlayerFullscreenCornerControls,
  PlayerFullscreenDock,
} from "../src/components/PlayerFullscreenBar.jsx";

describe("router utilities", () => {
  it("parses home, category, movie, tv with season/episode, and static routes", () => {
    expect(parseRoutePath("/")).toEqual({ page: "home", category: "all" });
    expect(parseRoutePath("/category/kdrama")).toEqual({
      page: "home",
      category: "kdrama",
    });
    expect(parseRoutePath("/movie/550")).toEqual({
      page: "movie",
      mediaType: "movie",
      id: 550,
    });
    expect(parseRoutePath("/tv/1399", "?s=2&e=4")).toEqual({
      page: "tv",
      mediaType: "tv",
      id: 1399,
      season: 2,
      episode: 4,
    });
    expect(parseRoutePath("#/tv/94605?s=1&e=3")).toEqual({
      page: "tv",
      mediaType: "tv",
      id: 94605,
      season: 1,
      episode: 3,
    });
    expect(parseRoutePath("/library/")).toEqual({ page: "library" });
  });

  it("serializes routes cleanly back into canonical paths", () => {
    expect(routeToPath({ page: "home", category: "all" })).toBe("/");
    expect(routeToPath({ page: "home", category: "kdrama" })).toBe(
      "/category/kdrama",
    );
    expect(routeToPath({ page: "movie", selected: { id: 550 } })).toBe(
      "/movie/550",
    );
    expect(
      routeToPath({
        page: "tv",
        selected: { id: 1399 },
        episode: { season: 2, episode: 4 },
      }),
    ).toBe("/tv/1399?s=2&e=4");
  });

  it("normalizes OAuth redirect URLs with a trailing slash for Supabase allowlists", () => {
    expect(getAuthRedirectUrl({ origin: "https://www.mykino.site" })).toBe(
      "https://www.mykino.site/",
    );
    expect(getAuthRedirectUrl({ origin: "https://mykino.site/" })).toBe(
      "https://mykino.site/",
    );
    expect(getAuthRedirectUrl({ origin: "http://localhost:3000" })).toBe(
      "http://localhost:3000/",
    );
    expect(getAuthRedirectUrl({ origin: "null" })).toBeUndefined();
    expect(getAuthRedirectUrl({ origin: "file://" })).toBeUndefined();
  });

  it("preserves Supabase OAuth ?code= and #access_token= params in syncBrowserUrl", () => {
    const pushSpy = vi.spyOn(window.history, "pushState");
    const replaceSpy = vi.spyOn(window.history, "replaceState");

    window.history.replaceState(null, "", "/?code=pkce_test_123");
    pushSpy.mockClear();
    replaceSpy.mockClear();
    syncBrowserUrl({ page: "home", category: "all" });
    expect(pushSpy).not.toHaveBeenCalled();
    expect(replaceSpy).not.toHaveBeenCalled();

    window.history.replaceState(null, "", "/#access_token=abc&refresh_token=def");
    pushSpy.mockClear();
    replaceSpy.mockClear();
    syncBrowserUrl({ page: "library" });
    expect(pushSpy).not.toHaveBeenCalled();
    expect(replaceSpy).not.toHaveBeenCalled();

    window.history.replaceState(null, "", "/");
    pushSpy.mockRestore();
    replaceSpy.mockRestore();
  });
});

describe("mergeUserDataSnapshots", () => {
  it("merges saved items, picks highest progress, and unions watched flags", () => {
    const localData = {
      saved: { movie_550: { id: 550, media_type: "movie" } },
      savedOrder: ["movie_550"],
      history: [{ id: 550, media_type: "movie", watchedAt: 200 }],
      progress: { movie_550: 0.42, tv_1_s1_e1: 0.25 },
      watched: { movie_10: true },
    };
    const remoteData = {
      saved: { tv_1: { id: 1, media_type: "tv" } },
      savedOrder: ["tv_1"],
      history: [
        { id: 550, media_type: "movie", watchedAt: 100 },
        { id: 1, media_type: "tv", season: 1, episode: 1, watchedAt: 300 },
      ],
      progress: { movie_550: 0.15, tv_1_s1_e1: 0.8 },
      watched: { tv_1_s1_e1: true },
    };

    const merged = mergeUserDataSnapshots(localData, remoteData);
    expect(Object.keys(merged.saved).sort()).toEqual(["movie_550", "tv_1"]);
    expect(merged.savedOrder).toEqual(["tv_1", "movie_550"]);
    expect(merged.progress).toEqual({ movie_550: 0.42, tv_1_s1_e1: 0.8 });
    expect(merged.watched).toEqual({ movie_10: true, tv_1_s1_e1: true });
    expect(merged.history).toHaveLength(2);
    expect(merged.history[0].id).toBe(1);
    expect(merged.history[1].watchedAt).toBe(200);
  });
});

describe("player source helpers across browser & Electron", () => {
  it("never picks async hianime IPC source in web browser mode", () => {
    expect(NON_ANIME_DEFAULT_SOURCE).toBe("vidrift");
    expect(getDefaultAnimeSource(false)).toBe("vidnest");
    expect(getDefaultAnimeSource(true)).toBe("hianime");
    expect(pickInitialPlayerSource("hianime", false)).not.toBe("hianime");
    expect(pickInitialPlayerSource("hianime", true)).toBe("hianime");

    const browserSources = getAvailablePlayerSources(false).map((s) => s.id);
    expect(browserSources).not.toContain("hianime");

    const electronSources = getAvailablePlayerSources(true).map((s) => s.id);
    expect(electronSources).toContain("hianime");

    const autoBrowser = pickAutoPlayerSource({
      isAnime: true,
      currentSource: "vidsrc_icu",
      savedSource: "hianime",
      isElectronEnv: false,
    });
    expect(autoBrowser).toBe("vidnest");
  });

  it("restores default non-anime source once after earlier sandbox migration flags", () => {
    storage.set("sandboxSafePlayerSourceV2", true);
    storage.set("playerSource", "vidsrc");
    storage.remove("unsandboxedPlayerSourceRestoredV1");
    expect(resolveInitialBrowserPlayerSource(storage, false)).toBe("vidrift");
    expect(storage.get("playerSource")).toBe("vidrift");

    // Manual override after restore stays intact
    storage.set("playerSource", "vidsrc");
    expect(resolveInitialBrowserPlayerSource(storage, false)).toBe("vidsrc");

    storage.remove("unsandboxedPlayerSourceRestoredV1");
    storage.remove("playerSource");
  });

  it("never auto-cycles into foreign-dub servers and recovers trapped browser storage to Vidrift", () => {
    const visited = [];
    let cur = NON_ANIME_DEFAULT_SOURCE;
    for (let i = 0; i < 8; i++) {
      const next = getNextNonAsyncSource(cur, { excludeMovieOnly: true });
      visited.push(next);
      cur = next;
    }
    expect(visited).not.toContain("devideosrc");
    expect(visited).not.toContain("frembed");
    expect(visited).not.toContain("kinohub");
    expect(visited).not.toContain("vidlove");

    // Leaving a foreign-dub or async source snaps directly back to default Vidrift
    expect(getNextNonAsyncSource("devideosrc")).toBe("vidrift");
    expect(getNextNonAsyncSource("frembed")).toBe("vidrift");
    expect(getNextNonAsyncSource("hianime")).toBe("vidrift");

    // Legacy localStorage trapped on devideosrc (without explicit opt-in) recovers to vidrift
    storage.set("playerSource", "devideosrc");
    storage.remove(FOREIGN_DUB_OPT_IN_KEY);
    expect(resolveInitialBrowserPlayerSource(storage, false)).toBe("vidrift");
    expect(storage.get("playerSource")).toBe("vidrift");

    // Explicit manual opt-in to foreign-dub persists, then clears when switching back
    saveManualPlayerSource(storage, "devideosrc");
    expect(resolveInitialBrowserPlayerSource(storage, false)).toBe("devideosrc");
    saveManualPlayerSource(storage, "vidrift");
    expect(storage.get(FOREIGN_DUB_OPT_IN_KEY)).toBeNull();
    expect(resolveInitialBrowserPlayerSource(storage, false)).toBe("vidrift");

    // Exiting anime-only source refuses foreign-dub saved sources
    expect(
      pickAutoPlayerSource({
        isAnime: false,
        currentSource: "hianime",
        savedSource: "devideosrc",
        isElectronEnv: false,
      }),
    ).toBe("vidrift");

    // VidRift embed URL does not pass invalid literal title=true
    const vidriftUrl = getSourceUrl("vidrift", "tv", "279246", 1, 1);
    expect(vidriftUrl).not.toContain("title=true");
    // Suppressing native subtitles hides VidRift subtitle menu & omits embed langParam
    const vidriftSubHidden = new URL(
      getSourceUrl("vidrift", "tv", "220542", 1, 1, {}, null, null, {
        suppressNativeSubtitles: true,
      }),
    );
    expect(vidriftSubHidden.searchParams.get("hide")).toContain("subtitles");
    const vidriftSubVisible = new URL(
      getSourceUrl("vidrift", "tv", "220542", 1, 1, {}, null, null, {
        suppressNativeSubtitles: false,
      }),
    );
    expect(vidriftSubVisible.searchParams.get("hide")).not.toContain("subtitles");
    const vidfastSuppressed = new URL(
      getSourceUrl("vidfast", "tv", "220542", 1, 1, {}, null, "en", {
        suppressNativeSubtitles: true,
      }),
    );
    expect(vidfastSuppressed.searchParams.has("sub")).toBe(false);
    const vidsrcSuppressed = new URL(
      getSourceUrl("vidsrc", "tv", "220542", 1, 1, {}, null, "en", {
        suppressNativeSubtitles: true,
      }),
    );
    expect(vidsrcSuppressed.searchParams.has("ds_lang")).toBe(false);

    expect(sourceIsForeignDub("devideosrc")).toBe(true);
    expect(sourceIsForeignDub("vidrift")).toBe(false);
    expect(sourceSupportsPostMessageSync("vidrift")).toBe(true);
    expect(sourceSupportsPostMessageSync("devideosrc")).toBe(false);
    expect(sourceSupportsNativeSubControl("vidrift")).toBe(true);
    expect(sourceSupportsNativeSubControl("vidnest")).toBe(false);
    expect(sourceSupportsNativeSubControl("vidfast")).toBe(false);

    // Vidrift is anime-capable so anime titles (e.g. tv/313346) stay on Vidrift in browser mode
    expect(sourceIsAnimeCapable("vidrift")).toBe(true);
    expect(
      pickAutoPlayerSource({
        isAnime: true,
        currentSource: "vidrift",
        savedSource: "vidrift",
        isElectronEnv: false,
      }),
    ).toBeNull();

    // Legacy localStorage stuck on vidnest (without manual selection) recovers to vidrift
    storage.set("playerSource", "vidnest");
    storage.remove(MANUAL_PLAYER_SOURCE_KEY);
    expect(resolveInitialBrowserPlayerSource(storage, false)).toBe("vidrift");
    expect(storage.get("playerSource")).toBe("vidrift");

    // Manual selection of vidnest is preserved
    saveManualPlayerSource(storage, "vidnest");
    expect(resolveInitialBrowserPlayerSource(storage, false)).toBe("vidnest");

    storage.remove(FOREIGN_DUB_OPT_IN_KEY);
    storage.remove(MANUAL_PLAYER_SOURCE_KEY);
    storage.remove("playerSource");
  });

  it("skips AniList GraphQL network requests when passed a Cyrillic Mongolian title", async () => {
    const result = await fetchAnilistData(
      "Хөөгдсөн ид шидтэн шинэ амьдралаа эхлүүлсэн нь",
      "ANIME",
      313346,
    );
    expect(result).toBeNull();
  });
});

describe("isDirectVideoUrl", () => {
  it("recognizes HLS, MP4, and Supabase storage video URLs while rejecting embed HTML pages", () => {
    expect(isDirectVideoUrl("https://cdn.example.com/live/master.m3u8?token=abc")).toBe(true);
    expect(isDirectVideoUrl("https://cdn.example.com/video.mp4")).toBe(true);
    expect(
      isDirectVideoUrl(
        "https://proj.supabase.co/storage/v1/object/public/videos/ep1.webm",
      ),
    ).toBe(true);
    expect(
      isDirectVideoUrl(
        "https://proj.supabase.co/storage/v1/object/public/subtitles/sub.srt",
      ),
    ).toBe(false);
    expect(isDirectVideoUrl("https://vidsrc.cc/v2/embed/movie/550")).toBe(false);
    expect(isDirectVideoUrl("javascript:alert(1)")).toBe(false);
  });
});

describe("buildHybridSearchResults", () => {
  afterEach(() => {
    _setHentaiOnlyModeForTests(null);
  });

  it("returns only site-added hentai entries in Hentai-only mode and matches hentai genre names", () => {
    const catalog = [
      {
        id: 1399,
        media_type: "tv",
        customTitle: "Хаан ширээний тоглоом",
        name: "Game of Thrones",
        poster_path: "/got.jpg",
        categories: ["hentai", "hentai_fantasy"],
      },
      {
        id: 93405,
        media_type: "tv",
        customTitle: "Кальмар тоглоом",
        name: "Squid Game",
        poster_path: "/squid.jpg",
        categories: ["hentai", "hentai_maid"],
      },
      {
        id: 77777,
        media_type: "tv",
        customTitle: "Нуугдсан К-Драма",
        name: "Hidden Kdrama",
        poster_path: "/kd.jpg",
        categories: ["featured", "kdrama"],
      },
      {
        id: 88888,
        media_type: "movie",
        customTitle: "Нуугдсан Порн",
        title: "Hidden Adult",
        poster_path: "/ad.jpg",
        categories: ["adult"],
      },
    ];
    const tmdb = [
      { id: 1399, media_type: "tv", name: "Game of Thrones" },
      { id: 93405, media_type: "tv", name: "Squid Game" },
      { id: 77777, media_type: "tv", name: "Hidden Kdrama" },
      { id: 999, media_type: "movie", title: "Тоглоом" },
    ];
    const results = buildHybridSearchResults("хаан ширээ", tmdb, catalog);
    expect(results.map((r) => r.id)).toEqual([1399, 93405]);
    expect(results[0].customTitle).toBe("Хаан ширээний тоглоом");
    expect(results.some((r) => r.id === 999)).toBe(false);
    expect(results.some((r) => r.id === 77777)).toBe(false);
    // Non-adult/non-hentai items (kdrama) remain hidden while adult movies (18+ Кино) are searchable
    expect(buildHybridSearchResults("К-Драма", [], catalog)).toEqual([]);
    expect(buildHybridSearchResults("Нуугдсан", [], catalog).map((r) => r.id)).toEqual([88888]);
    // Searching by Hentai genre keyword (English or Mongolian) finds matching items
    expect(
      buildHybridSearchResults("maid", [], catalog).map((r) => r.id),
    ).toEqual([93405]);
    expect(
      buildHybridSearchResults("үйлчлэгч", [], catalog).map((r) => r.id),
    ).toEqual([93405]);
  });

  it("filters search results by exact year or decade and supports empty-query year browsing", () => {
    const catalog = [
      {
        id: 1399,
        media_type: "tv",
        customTitle: "Хаан ширээний тоглоом",
        name: "Game of Thrones",
        first_air_date: "2011-04-17",
        categories: ["hentai", "hentai_fantasy"],
      },
      {
        id: 93405,
        media_type: "tv",
        customTitle: "Кальмар тоглоом",
        name: "Squid Game",
        first_air_date: "2021-09-17",
        categories: ["hentai", "hentai_school"],
      },
      {
        id: 550,
        media_type: "movie",
        customTitle: "Тулааны клуб",
        title: "Fight Club",
        release_date: "1999-10-15",
        categories: ["hentai", "hentai_uncensored"],
      },
    ];
    expect(
      buildHybridSearchResults("тоглоом", [], catalog, "2021").map((r) => r.id),
    ).toEqual([93405]);
    expect(
      buildHybridSearchResults("", [], catalog, "2020s").map((r) => r.id),
    ).toEqual([93405]);
    expect(
      buildHybridSearchResults("", [], catalog, "older").map((r) => r.id),
    ).toEqual([550]);
    expect(
      buildHybridSearchResults("1999", [], catalog, "all").map((r) => r.id),
    ).toEqual([550]);
  });
});

describe("site-added catalog visibility guards", () => {
  afterEach(() => {
    _setHentaiOnlyModeForTests(null);
    saveAdminCatalog([]);
    vi.restoreAllMocks();
  });

  it("filters out unadded and non-hentai items while merging admin display overrides", () => {
    const catalog = [
      {
        id: 63767,
        media_type: "tv",
        customTitle: "Хентай цуврал",
        name: "Hentai Show",
        poster_path: "/custom.jpg",
        categories: ["hentai", "hentai_romance"],
      },
      {
        id: 63768,
        media_type: "tv",
        customTitle: "Тэр хөөрхөн байсан",
        name: "She Was Pretty",
        poster_path: "/kd.jpg",
        categories: ["featured", "kdrama"],
      },
    ];
    const mixed = [
      { id: 63767, media_type: "tv", title: "Hentai Show", season: 1, episode: 2 },
      { id: 63768, media_type: "tv", title: "She Was Pretty" },
      { id: 550, media_type: "movie", title: "Fight Club" },
    ];

    expect(isItemInAdminCatalog({ id: 63767, media_type: "tv" }, catalog)).toBe(true);
    expect(isItemInAdminCatalog({ id: 63768, media_type: "tv" }, catalog)).toBe(false);
    expect(isItemInAdminCatalog({ id: 550, media_type: "movie" }, catalog)).toBe(false);

    const filtered = filterItemsToAdminCatalog(mixed, catalog);
    expect(filtered).toHaveLength(1);
    expect(filtered[0].id).toBe(63767);
    expect(filtered[0].title).toBe("Хентай цуврал");
    expect(filtered[0].poster_path).toBe("/custom.jpg");
    expect(filtered[0].season).toBe(1);
    expect(filtered[0].episode).toBe(2);

    // Flipping Hentai-only mode off cleanly restores non-hentai items
    _setHentaiOnlyModeForTests(false);
    expect(isItemInAdminCatalog({ id: 63768, media_type: "tv" }, catalog)).toBe(true);
  });

  it("resolves direct media routes only for visible hentai items for visitors and allows admins on hidden/legacy items", async () => {
    saveAdminCatalog([
      {
        id: 279246,
        media_type: "tv",
        customTitle: "Хентай цуврал",
        name: "Hentai Series",
        categories: ["hentai", "hentai_harem"],
      },
      {
        id: 279247,
        media_type: "tv",
        customTitle: "Дахин гэрлэсэн хатан хаан",
        name: "The Remarried Empress",
        categories: ["featured", "kdrama"],
      },
    ]);

    const allowed = await fetchMediaItemForRoute({
      page: "tv",
      mediaType: "tv",
      id: 279246,
      season: 1,
      episode: 3,
    });
    expect(allowed?.id).toBe(279246);
    expect(allowed?._initialSeason).toBe(1);
    expect(allowed?._initialEpisode).toBe(3);

    const blockedLegacy = await fetchMediaItemForRoute({
      page: "tv",
      mediaType: "tv",
      id: 279247,
    });
    expect(blockedLegacy).toBeNull();

    const adminLegacyPreview = await fetchMediaItemForRoute(
      { page: "tv", mediaType: "tv", id: 279247 },
      null,
      { allowHidden: true },
    );
    expect(adminLegacyPreview?.id).toBe(279247);

    const blocked = await fetchMediaItemForRoute({
      page: "movie",
      mediaType: "movie",
      id: 550,
    });
    expect(blocked).toBeNull();
  });

  it("controls whether catalog items show directly on the public site while allowing admin preview and preserving state across updates", async () => {
    saveAdminCatalog([]);
    addOrUpdateAdminItem(
      {
        id: 80101,
        media_type: "tv",
        name: "Draft Hentai",
        first_air_date: "2026-01-10",
      },
      {
        categories: ["hentai", "hentai_school"],
        isHero: true,
        isHidden: true,
        customTitle: "Нуусан хентай",
      },
    );
    addOrUpdateAdminItem(
      {
        id: 80102,
        media_type: "movie",
        title: "Public Hentai",
        release_date: "2026-02-01",
      },
      {
        categories: ["hentai", "hentai_uncensored"],
        isHero: true,
        isHidden: false,
        customTitle: "Ил хентай",
      },
    );

    const hiddenItem = getAdminItem("tv", 80101);
    expect(isCatalogItemHidden(hiddenItem)).toBe(true);
    expect(hiddenItem?.isHero).toBe(false); // hidden item cannot remain hero

    // Public helpers exclude hidden items by default
    const publicList = getPublicAdminCatalog();
    expect(publicList.map((x) => x.id)).toEqual([80102]);
    expect(isItemInAdminCatalog({ id: 80101, media_type: "tv" })).toBe(false);
    expect(
      isItemInAdminCatalog({ id: 80101, media_type: "tv" }, null, {
        includeHidden: true,
      }),
    ).toBe(true);
    expect(
      buildAdminCatalogMap(null, { includeHidden: false }).has("tv_80101"),
    ).toBe(false);
    expect(
      buildAdminCatalogMap(null, { includeHidden: true }).has("tv_80101"),
    ).toBe(true);

    // Filter & search exclude hidden items
    expect(
      filterItemsToAdminCatalog([
        { id: 80101, media_type: "tv" },
        { id: 80102, media_type: "movie" },
      ]).map((x) => x.id),
    ).toEqual([80102]);
    expect(buildHybridSearchResults("нуусан", [], getAdminCatalog())).toEqual([]);
    expect(
      buildHybridSearchResults("ил хентай", [], getAdminCatalog()).map((x) => x.id),
    ).toEqual([80102]);

    // Direct route blocks non-admins on hidden items, allows admins
    const blockedHidden = await fetchMediaItemForRoute({
      page: "tv",
      mediaType: "tv",
      id: 80101,
    });
    expect(blockedHidden).toBeNull();
    const adminPreview = await fetchMediaItemForRoute(
      { page: "tv", mediaType: "tv", id: 80101, season: 1, episode: 2 },
      null,
      { allowHidden: true },
    );
    expect(adminPreview?.id).toBe(80101);
    expect(adminPreview?._initialEpisode).toBe(2);

    // Background metadata/poster updates without explicit isHidden preserve hidden status
    addOrUpdateAdminItem(hiddenItem, {
      customOverview: "AI орчуулсан тайлбар",
    });
    expect(isCatalogItemHidden(getAdminItem("tv", 80101))).toBe(true);

    // Toggling visibility makes it immediately live on site; hiding clears hero
    setAdminItemSiteVisibility("tv", 80101, true);
    expect(isCatalogItemHidden(getAdminItem("tv", 80101))).toBe(false);
    expect(getPublicAdminCatalog().map((x) => x.id)).toContain(80101);

    setAdminItemSiteVisibility("movie", 80102, false);
    expect(isCatalogItemHidden(getAdminItem("movie", 80102))).toBe(true);
    expect(getAdminItem("movie", 80102)?.isHero).toBe(false);

    // Bulk publish restores hidden items cleanly
    setAdminItemsSiteVisibilityBulk([{ id: 80102, media_type: "movie" }], true);
    expect(isCatalogItemHidden(getAdminItem("movie", 80102))).toBe(false);
  });

  it("falls back to hidden category marker when Supabase schema lacks is_hidden column and decodes cleanly on sync", async () => {
    _resetCatalogSchemaProbeForTests();
    saveAdminCatalog([]);

    const upsertCalls = [];
    const mockSupabase = {
      from: vi.fn(() => ({
        upsert: vi.fn(async (rows) => {
          upsertCalls.push(rows);
          if (rows.some((r) => Object.prototype.hasOwnProperty.call(r, "is_hidden"))) {
            return {
              error: {
                code: "PGRST204",
                message:
                  "Could not find the 'is_hidden' column of 'streambert_catalog' in the schema cache",
              },
            };
          }
          return { error: null };
        }),
        select: vi.fn(() => ({
          order: vi.fn(async () => ({
            data: [
              {
                item_key: "tv_90101",
                tmdb_id: 90101,
                media_type: "tv",
                title: "Fallback Hidden Drama",
                name: "Fallback Hidden Drama",
                categories: ["featured", "kdrama", HIDDEN_CATEGORY_MARKER],
                is_hero: true,
                added_at: 1700000000000,
              },
            ],
            error: null,
          })),
        })),
      })),
    };

    vi.mocked(getSupabase).mockReturnValue(mockSupabase);
    try {
      const pushRes = await pushLocalCatalogToSupabase([
        {
          id: 90101,
          media_type: "tv",
          title: "Fallback Hidden Drama",
          categories: ["featured", "kdrama"],
          isHidden: true,
          isHero: true,
        },
      ]);

      expect(pushRes.ok).toBe(true);
      expect(upsertCalls).toHaveLength(2);
      expect(upsertCalls[0][0].is_hidden).toBe(true);
      expect(upsertCalls[1][0]).not.toHaveProperty("is_hidden");
      expect(upsertCalls[1][0].categories).toContain(HIDDEN_CATEGORY_MARKER);
      expect(upsertCalls[1][0].is_hero).toBe(false);

      const synced = await syncAdminCatalogFromSupabase();
      expect(synced).toHaveLength(1);
      expect(synced[0].isHidden).toBe(true);
      expect(synced[0].isHero).toBe(false);
      expect(synced[0].categories).toEqual(["featured", "kdrama"]);
      expect(synced[0].categories).not.toContain(HIDDEN_CATEGORY_MARKER);
    } finally {
      vi.mocked(getSupabase).mockReturnValue(null);
      _resetCatalogSchemaProbeForTests();
    }
  });

  it("hides and reveals individual TV episodes, supports batch updates, and preserves hidden state across metadata edits", async () => {
    const showId = 994411;
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ ok: true, translations: {} }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );

    const episodes = [
      { episode_number: 1, name: "Episode 1" },
      { episode_number: 2, name: "Episode 2" },
      { episode_number: 3, name: "Episode 3" },
    ];

    // Seed metadata + video link for ep 2
    await saveEpisodeTranslations(
      showId,
      {
        s1e2: {
          name: "Хоёрдугаар анги",
          overview: "Тайлбар",
          videoUrl: "https://cdn.example.com/s1e2.m3u8",
          manual: true,
        },
      },
      { overwrite: true, forceOverwrite: true },
    );

    // Hide ep 2 while preserving its name & videoUrl
    await setEpisodeVisibility(showId, 1, 2, false);
    const afterHide = getCachedEpisodeTranslations(showId);
    expect(isEpisodeHidden(afterHide, 1, 1)).toBe(false);
    expect(isEpisodeHidden(afterHide, 1, 2)).toBe(true);
    expect(afterHide.s1e2.name).toBe("Хоёрдугаар анги");
    expect(afterHide.s1e2.videoUrl).toBe("https://cdn.example.com/s1e2.m3u8");

    // Public list excludes hidden ep 2; admin list (includeHidden) keeps all
    expect(
      filterVisibleEpisodes(episodes, afterHide, 1).map((e) => e.episode_number),
    ).toEqual([1, 3]);
    expect(
      filterVisibleEpisodes(episodes, afterHide, 1, { includeHidden: true }).map(
        (e) => e.episode_number,
      ),
    ).toEqual([1, 2, 3]);

    // Subsequent AI translation / manual edit without `hidden` preserves hidden: true
    const afterAiMerge = mergeEpisodeTranslationMaps(afterHide, {
      s1e2: { name: "Шинэчилсэн нэр", overview: "Шинэ тайлбар" },
    });
    expect(isEpisodeHidden(afterAiMerge, 1, 2)).toBe(true);

    const afterManualEdit = mergeEpisodeTranslationMaps(
      afterHide,
      { s1e2: { name: "Гар нэр", videoUrl: "https://cdn.example.com/new.m3u8", manual: true } },
      { overwrite: true, forceOverwrite: true },
    );
    expect(isEpisodeHidden(afterManualEdit, 1, 2)).toBe(true);

    // Explicit remote un-hide (hidden: false) overrides stale local hidden: true
    const afterRemoteUnhide = mergeEpisodeTranslationMaps(afterHide, {
      s1e2: { hidden: false },
    });
    expect(isEpisodeHidden(afterRemoteUnhide, 1, 2)).toBe(false);

    // Batch update: show only ep 1, hide ep 2 & 3 in one save
    const afterBatch = await setEpisodesVisibilityBatch(showId, [
      { season: 1, episode: 1, visible: true },
      { season: 1, episode: 2, visible: false },
      { season: 1, episode: 3, visible: false },
    ]);
    expect(
      filterVisibleEpisodes(episodes, afterBatch, 1).map((e) => e.episode_number),
    ).toEqual([1]);

    // Re-reveal ep 2 individually
    const afterReveal = await setEpisodeVisibility(showId, 1, 2, true);
    expect(
      filterVisibleEpisodes(episodes, afterReveal, 1).map((e) => e.episode_number),
    ).toEqual([1, 2]);
  });

  it("parses TMDB URLs/IDs, SRT episode filenames, categories, and catalog completeness", () => {
    expect(
      parseTmdbLookupInput("https://www.themoviedb.org/tv/135157-alchemy-of-souls/season/1"),
    ).toEqual({ type: "tv", id: 135157 });
    expect(parseTmdbLookupInput("movie/550")).toEqual({ type: "movie", id: 550 });
    expect(parseTmdbLookupInput("93405")).toEqual({ type: null, id: 93405 });
    expect(parseTmdbLookupInput("Squid Game")).toBeNull();

    expect(parseSrtEpisodeFilename("Alchemy.S02E08.mn.srt")).toEqual({
      season: 2,
      episode: 8,
    });
    expect(parseSrtEpisodeFilename("Sister_Breeder_02.mn (1).srt")).toEqual({
      season: null,
      episode: 2,
    });
    expect(parseSrtEpisodeFilename("Sister_Breeder_Episode_01.mn (1).srt")).toEqual({
      season: null,
      episode: 1,
    });
    expect(parseSrtEpisodeFilename("tv_63767_s1e3.srt")).toEqual({
      season: 1,
      episode: 3,
    });
    expect(parseSrtEpisodeFilename("Show.1x12.srt")).toEqual({
      season: 1,
      episode: 12,
    });
    expect(parseSrtEpisodeFilename("Episode 05.srt")).toEqual({
      season: null,
      episode: 5,
    });
    expect(parseSrtEpisodeFilename("04.srt")).toEqual({
      season: null,
      episode: 4,
    });
    expect(parseSrtEpisodeFilename("2025.srt")).toBeNull();

    expect(
      guessDefaultAdminCategories({ id: 1, origin_country: ["KR"] }, "tv"),
    ).toEqual(["featured", "kdrama"]);
    expect(
      guessDefaultAdminCategories({ id: 2, original_language: "en" }, "movie"),
    ).toEqual(["featured", "movies"]);

    const tvCompleteness = getAdminItemCompleteness(
      {
        id: 63767,
        media_type: "tv",
        customTitle: "Тэр хөөрхөн байсан",
        customOverview: "Тайлбар",
        poster_path: "data:image/webp;base64,abc",
        customVideoUrl: "",
      },
      {
        tv_63767_s1e1: { key: "tv_63767_s1e1" },
        tv_63767_s1e2: { key: "tv_63767_s1e2" },
        movie_550: { key: "movie_550" },
      },
    );
    expect(tvCompleteness).toEqual({
      hasMnTitle: true,
      hasMnOverview: true,
      hasLocalizedPoster: true,
      hasCustomVideo: false,
      hasMnSub: true,
      mnSubEpisodeCount: 2,
    });
  });
});

describe("aiSubtitleTranslator model & Cyrillic helpers", () => {
  it("routes legacy 2.5/2.0 text models to gemini-3.8-flash and preserves 3.8-flash directly", () => {
    expect(resolveActualGeminiModel("gemini-3.8-flash")).toBe("gemini-3.8-flash");
    expect(resolveActualGeminiModel("gemini-2.5-flash")).toBe("gemini-3.8-flash");
    expect(resolveActualGeminiModel("gemini-2.5-flash-lite")).toBe("gemini-3.8-flash");
    expect(resolveActualGeminiModel("gemini-3.1-flash-image")).toBe(
      "gemini-3.1-flash-image-preview",
    );
  });

  it("prefers Cyrillic Mongolian strings over accidentally cached English overrides", () => {
    expect(hasCyrillicText("Жүжүцү Кайсэн")).toBe(true);
    expect(hasCyrillicText("JUJUTSU KAISEN")).toBe(false);
    expect(isTranslatedCyrillicValue("1917")).toBe(true);
    expect(isTranslatedCyrillicValue("JUJUTSU KAISEN")).toBe(false);
    expect(
      pickPreferredMongolianText(
        "JUJUTSU KAISEN",
        "Жүжүцү Кайсэн: Хараалын тулаан",
        "Fallback",
      ),
    ).toBe("Жүжүцү Кайсэн: Хараалын тулаан");
    expect(
      pickPreferredMongolianText(
        "Сүнсний алхими",
        "Хэдий ч...",
      ),
    ).toBe("Сүнсний алхими");
  });

  it("configures hybrid routing, speed profiles, and valid thinkingConfig per Gemini model", () => {
    expect(FREE_MODEL_FALLBACK_ORDER).toEqual([
      "gemini-3.8-flash",
      "gemini-3.6-flash",
      "gemini-3.5-flash-lite",
      "gemini-3.7-flash",
    ]);

    expect(
      resolveBatchExecutionConfig({ speedProfile: "fast" }, 1),
    ).toEqual({ batchSize: 200, parallelBatches: 6 });

    expect(
      resolveBatchExecutionConfig({ speedProfile: "economy" }, 1),
    ).toEqual({ batchSize: 260, parallelBatches: 1 });

    expect(
      resolveTaskGeminiModel("metadata", "gemini-3.5-flash-lite", {
        hybridRouting: true,
      }),
    ).toBe("gemini-3.8-flash");

    expect(
      resolveTaskGeminiModel("subtitle", "gemini-3.8-flash", {
        hybridRouting: true,
        speedProfile: "economy",
      }),
    ).toBe("gemini-3.5-flash-lite");

    // gemini-3.8-flash disallows "minimal" and expects "low"
    const body38 = applyGeminiThinkingConfig(
      { generationConfig: { temperature: 0.2 } },
      "gemini-3.8-flash",
      "minimal",
    );
    expect(body38.generationConfig.thinkingConfig).toEqual({
      thinkingLevel: "low",
    });

    // Image models & legacy 2.x models must NOT receive thinkingConfig
    const bodyImg = applyGeminiThinkingConfig(
      { generationConfig: { responseModalities: ["IMAGE"] } },
      "gemini-3.1-flash-image-preview",
      "low",
    );
    expect(bodyImg.generationConfig.thinkingConfig).toBeUndefined();
  });
});

describe("release year filtering helpers", () => {
  const sampleItems = [
    { id: 1, title: "Dune 2", release_date: "2024-02-27" },
    { id: 2, name: "Squid Game", first_air_date: "2021-09-17" },
    { id: 3, title: "Parasite", release_date: "2019-05-30" },
    { id: 4, title: "The Dark Knight", release_date: "2008-07-16" },
    { id: 5, title: "Fight Club", release_date: "1999-10-15" },
    { id: 6, title: "Missing Year", release_date: "" },
  ];

  it("extracts release years and builds descending year & decade buckets", () => {
    expect(getItemReleaseYear(sampleItems[0])).toBe("2024");
    expect(getItemReleaseYear(sampleItems[1])).toBe("2021");
    expect(getItemReleaseYear(sampleItems[5])).toBe("");

    expect(getAvailableCatalogYears(sampleItems)).toEqual([
      "2024",
      "2021",
      "2019",
      "2008",
      "1999",
    ]);

    const buckets = getAvailableYearBuckets(sampleItems);
    expect(buckets.years).toEqual(["2024", "2021", "2019", "2008", "1999"]);
    expect(buckets.decades.map((d) => d.id)).toEqual([
      "2020s",
      "2010s",
      "2000s",
      "older",
    ]);
  });

  it("filters items accurately across exact years and decade buckets", () => {
    expect(filterItemsByYear(sampleItems, "all")).toHaveLength(6);
    expect(filterItemsByYear(sampleItems, "2024").map((i) => i.id)).toEqual([1]);
    expect(filterItemsByYear(sampleItems, "2020s").map((i) => i.id)).toEqual([1, 2]);
    expect(filterItemsByYear(sampleItems, "2010s").map((i) => i.id)).toEqual([3]);
    expect(filterItemsByYear(sampleItems, "2000s").map((i) => i.id)).toEqual([4]);
    expect(filterItemsByYear(sampleItems, "older").map((i) => i.id)).toEqual([5]);
    expect(matchesYearFilter(sampleItems[5], "2024")).toBe(false);

    expect(formatYearFilterLabel("all")).toBe("Бүх он");
    expect(formatYearFilterLabel("2020s")).toBe("2020-оод он");
    expect(formatYearFilterLabel("older")).toBe("2000 оноос өмнө");
    expect(formatYearFilterLabel("2024")).toBe("2024 он");
  });

  it("builds TMDB Discover endpoints with exact year and decade filters", () => {
    const trendingMovie = {
      id: "trending_movie",
      endpoint: "/trending/movie/week",
      mediaType: "movie",
    };
    const kdrama = {
      id: "kdrama",
      endpoint: "/discover/tv?with_origin_country=KR&sort_by=popularity.desc",
      mediaType: "tv",
    };

    expect(buildDiscoverEndpointWithYear(trendingMovie, "all")).toBe(
      "/trending/movie/week",
    );
    expect(buildDiscoverEndpointWithYear(trendingMovie, "2025")).toBe(
      "/discover/movie?sort_by=popularity.desc&primary_release_year=2025",
    );
    expect(buildDiscoverEndpointWithYear(trendingMovie, "2010s")).toBe(
      "/discover/movie?sort_by=popularity.desc&primary_release_date.gte=2010-01-01&primary_release_date.lte=2019-12-31",
    );
    expect(buildDiscoverEndpointWithYear(kdrama, "2024")).toBe(
      "/discover/tv?with_origin_country=KR&sort_by=popularity.desc&first_air_date_year=2024",
    );
    expect(buildDiscoverEndpointWithYear(kdrama, "older")).toBe(
      "/discover/tv?with_origin_country=KR&sort_by=popularity.desc&first_air_date.lte=1999-12-31",
    );
  });

  it("exposes dedicated hentai genres, Hentai-only nav & route normalization, TMDB adult discover presets, and isolated categorization", () => {
    expect(HENTAI_ONLY_MODE).toBe(true);
    expect(HENTAI_GENRES.length).toBe(53);
    expect(HENTAI_NAV_GENRES.map((g) => g.id)).toEqual([
      "hentai_uncensored",
      "hentai_vanilla",
      "hentai_fantasy",
      "hentai_harem",
      "hentai_milf",
      "hentai_ntr",
      "hentai_3d",
      "hentai_yuri",
    ]);
    // Safety compliance: excluded categories are never present
    expect(HENTAI_GENRES.some((g) => g.id === "hentai_school")).toBe(false);
    expect(HENTAI_GENRES.some((g) => g.id === "hentai_incest")).toBe(false);
    expect(HENTAI_GENRES.some((g) => g.id === "hentai_scat")).toBe(false);
    // Active Hentai-only navbar shows Нүүр + 18+ Кино + 8 flagship Hentai genres (hiding kdrama, movies, series)
    expect(NAV_CATEGORIES.map((c) => c.id)).toEqual([
      "all",
      "adult",
      ...HENTAI_NAV_GENRES.map((g) => g.id),
    ]);
    expect(NAV_CATEGORIES.some((c) => c.id === "kdrama")).toBe(false);
    expect(NAV_CATEGORIES.some((c) => c.id === "adult")).toBe(true);
    // Legacy full categories remain preserved for easy future restore
    expect(FULL_NAV_CATEGORIES.some((c) => c.id === "hentai")).toBe(true);
    expect(FULL_NAV_CATEGORIES.some((c) => c.id === "adult")).toBe(true);
    expect(ADMIN_CATEGORIES.some((c) => c.id === "hentai")).toBe(true);
    expect(ADMIN_CATEGORIES.some((c) => c.id === "hentai_maid")).toBe(true);
    expect(ADMIN_CATEGORIES.some((c) => c.id === "hentai_creampie")).toBe(true);
    expect(normalizeSiteCategory("hentai_maid")).toBe("hentai_maid");
    expect(normalizeSiteCategory("categories")).toBe("categories");
    expect(normalizeSiteCategory("catalog")).toBe("catalog");
    expect(normalizeSiteCategory("hentai_romance")).toBe("hentai_vanilla");
    expect(getHentaiGenreById("hentai_romance")?.id).toBe("hentai_vanilla");
    expect(normalizeSiteCategory("hentai_school")).toBe("all");
    expect(normalizeSiteCategory("hentai")).toBe("all");
    expect(normalizeSiteCategory("kdrama")).toBe("all");
    expect(normalizeSiteCategory("adult")).toBe("adult");
    expect(normalizeSiteCategory("adult_korean")).toBe("adult_korean");
    expect(parseRoutePath("/category/hentai_ntr")).toEqual({
      page: "home",
      category: "hentai_ntr",
    });
    expect(routeToPath({ page: "home", category: "hentai_ntr" })).toBe(
      "/category/hentai_ntr",
    );

    const hentaiAll = DISCOVER_PRESETS.find((p) => p.id === "hentai_all");
    const hentaiTv = DISCOVER_PRESETS.find((p) => p.id === "hentai_tv");
    const hentaiMovie = DISCOVER_PRESETS.find((p) => p.id === "hentai_movie");
    expect(hentaiAll?.combinedSources).toEqual(["hentai_tv", "hentai_movie"]);
    expect(hentaiTv?.endpoint).toContain("include_adult=true");
    expect(hentaiTv?.endpoint).toContain("with_keywords=198385");
    expect(hentaiMovie?.endpoint).toContain("include_adult=true");
    expect(hentaiMovie?.endpoint).toContain("with_keywords=198385");
    expect(buildDiscoverEndpointWithYear(hentaiTv, "2024")).toBe(
      "/discover/tv?include_adult=true&with_keywords=198385&sort_by=popularity.desc&first_air_date_year=2024",
    );
    expect(
      buildDiscoverEndpointWithYear(hentaiTv, "all", {
        sortBy: "top_rated",
        includeEcchi: true,
      }),
    ).toBe(
      "/discover/tv?include_adult=true&with_genres=16&with_keywords=198385|195669&sort_by=vote_average.desc&vote_count.gte=15",
    );
    expect(
      buildDiscoverEndpointWithYear(hentaiMovie, "2024", {
        sortBy: "newest",
        includeEcchi: true,
      }),
    ).toBe(
      "/discover/movie?include_adult=true&with_genres=16&with_original_language=ja&with_keywords=198385|195669|161919&sort_by=primary_release_date.desc&primary_release_year=2024",
    );
    expect(
      buildDiscoverEndpointWithYear(hentaiTv, "2020s", {
        minRating: "8",
      }),
    ).toBe(
      "/discover/tv?include_adult=true&with_keywords=198385&sort_by=popularity.desc&vote_average.gte=8&first_air_date.gte=2020-01-01&first_air_date.lte=2029-12-31",
    );

    expect(
      normalizeVideoUrlInput(
        '<iframe src="https://cdn.example.com/embed/123" frameborder="0"></iframe>',
      ),
    ).toBe("https://cdn.example.com/embed/123");
    expect(normalizeVideoUrlInput("  https://cdn.example.com/ep1.m3u8  ")).toBe(
      "https://cdn.example.com/ep1.m3u8",
    );

    const bulkParsed = parseBulkEpisodeVideoLinks(
      [
        "https://cdn.example.com/ep1.m3u8",
        '2: <iframe src="https://cdn.example.com/embed/ep2"></iframe>',
        "S2E5 https://cdn.example.com/s2e5.mp4",
      ].join("\n"),
      [{ episode_number: 1 }, { episode_number: 2 }],
      1,
    );
    expect(bulkParsed).toEqual({
      s1e1: "https://cdn.example.com/ep1.m3u8",
      s1e2: "https://cdn.example.com/embed/ep2",
      s2e5: "https://cdn.example.com/s2e5.mp4",
    });

    const withVideo = mergeEpisodeTranslationMaps(
      { s1e1: { name: "Эхний анги", overview: "Тайлбар", videoUrl: "https://cdn.example.com/ep1.m3u8" } },
      { s1e1: { name: "Шинэ нэр", overview: "Шинэ тайлбар" } },
      { overwrite: true },
    );
    expect(getEpisodeCustomVideoUrl(withVideo, 1, 1)).toBe(
      "https://cdn.example.com/ep1.m3u8",
    );
    const clearedVideo = mergeEpisodeTranslationMaps(
      withVideo,
      { s1e1: { videoUrl: "" } },
      { forceOverwrite: true },
    );
    expect(getEpisodeCustomVideoUrl(clearedVideo, 1, 1)).toBe("");
    expect(
      buildDiscoverEndpointWithYear(
        { id: "trending_movie", endpoint: "/trending/movie/week", mediaType: "movie" },
        "all",
        { minRating: "7" },
      ),
    ).toBe("/discover/movie?sort_by=popularity.desc&vote_average.gte=7");

    const ratedSamples = [
      { id: 1, title: "A", release_date: "2025-02-01", vote_average: 8.6, categories: ["hentai", "hentai_romance"] },
      { id: 2, title: "B", release_date: "2025-03-01", vote_average: 6.4, categories: ["hentai", "hentai_school"] },
      { id: 3, title: "C", release_date: "2018-06-01", vote_average: 9.1, categories: ["hentai", "hentai_ntr"] },
    ];
    expect(matchesRatingFilter(ratedSamples[0], "8")).toBe(true);
    expect(matchesRatingFilter(ratedSamples[1], "8")).toBe(false);
    expect(filterItemsByRating(ratedSamples, "7").map((i) => i.id)).toEqual([
      1, 3,
    ]);
    expect(formatRatingFilterLabel("8")).toBe("★ 8+ үнэлгээтэй");
    expect(
      buildHybridSearchResults("", [], ratedSamples, "2025", "8").map(
        (i) => i.id,
      ),
    ).toEqual([1]);

    expect(
      guessDefaultAdminCategories(
        { id: 9001, _presetCategory: "hentai", original_language: "ja" },
        "tv",
      ),
    ).toEqual(["hentai"]);
    expect(
      guessDefaultAdminCategories(
        { id: 9005, _presetCategory: "hentai_maid", original_language: "ja" },
        "tv",
      ),
    ).toEqual(["hentai", "hentai_maid"]);
    // Instant synchronous auto-tagging from title & TMDB genre_ids on add
    const autoGuessed = guessDefaultAdminCategories(
      {
        id: 9006,
        _presetCategory: "hentai",
        title: "Elf Maid Harem Uncensored",
        genre_ids: [16, 14, 35],
        original_language: "ja",
      },
      "movie",
    );
    expect(autoGuessed).toContain("hentai");
    expect(autoGuessed).toContain("hentai_maid");
    expect(autoGuessed).toContain("hentai_harem");
    expect(autoGuessed).toContain("hentai_uncensored");
    expect(autoGuessed).toContain("hentai_fantasy");
    expect(autoGuessed).toContain("hentai_comedy");
    expect(
      guessDefaultAdminCategories(
        {
          id: 9002,
          adult: true,
          genre_ids: [16],
          original_language: "ja",
        },
        "movie",
      ),
    ).toEqual(["hentai"]);
    expect(isHentaiCatalogItem({ categories: ["hentai"] })).toBe(true);
    expect(isHentaiCatalogItem({ categories: ["hentai_3d"] })).toBe(true);
    expect(isHentaiCatalogItem({ categories: ["featured", "jdrama"] })).toBe(
      false,
    );
    expect(ADMIN_CATEGORIES.some((c) => c.id === "adult")).toBe(true);
    expect(parseRoutePath("/category/adult")).toEqual({
      page: "home",
      category: "adult",
    });
    const adultMovies = DISCOVER_PRESETS.find((p) => p.id === "adult_movies");
    expect(adultMovies?.endpoint).toContain("include_adult=true");
    expect(
      guessDefaultAdminCategories({ id: 9003, _presetCategory: "adult" }, "movie"),
    ).toEqual(["adult"]);
    expect(
      guessDefaultAdminCategories({ id: 9004, adult: true, original_language: "en" }, "movie"),
    ).toEqual(["adult"]);
    expect(isAdultCatalogItem({ categories: ["adult"] })).toBe(true);
    expect(isAdultCatalogItem({ categories: ["hentai"] })).toBe(true);
    expect(isAdultCatalogItem({ categories: ["hentai_milf"] })).toBe(true);
    expect(isAdultCatalogItem({ categories: ["movies"] })).toBe(false);
    const manualId = generateCustomManualItemId();
    expect(isCustomManualItemId(manualId)).toBe(true);
    expect(isCustomManualItemId(550)).toBe(false);

    expect(
      buildR2VideoObjectKey({
        mediaType: "tv",
        tmdbId: 335778,
        season: 1,
        episode: 2,
        filename: "My Episode #2.MP4",
        timestamp: 1700000000000,
      }),
    ).toBe("tv/335778/s1e2_1700000000000_my_episode_2.mp4");
    expect(
      buildR2VideoObjectKey({
        mediaType: "movie",
        tmdbId: null,
        filename: "Test Clip.webm",
        timestamp: 1700000000000,
      }),
    ).toBe("uploads/1700000000000_test_clip.webm");
    expect(formatBytes(157286400)).toBe("150.0 MB");
    expect(inferVideoContentType({ name: "stream.m3u8" })).toBe(
      "application/vnd.apple.mpegurl",
    );
  });
});

describe("episode translation resilience", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("parses JSON payloads with markdown fences, wrapper objects, and string episode numbers", () => {
    expect(
      parseEpisodeTranslationsPayload(
        '```json\n[{"e": "1", "n": "Эхлэл", "o": "Эхний анги"}]\n```',
      ),
    ).toEqual([{ e: 1, n: "Эхлэл", o: "Эхний анги" }]);

    expect(
      parseEpisodeTranslationsPayload(
        '{"episodes":[{"episode_number":2,"name":"Тулаан","overview":"Их тулаан"}]}',
      ),
    ).toEqual([{ e: 2, n: "Тулаан", o: "Их тулаан" }]);

    expect(
      parseEpisodeTranslationsPayload('Тайлбар:\n[{"e":3,"n":"Төгсгөл","o":""}]'),
    ).toEqual([{ e: 3, n: "Төгсгөл", o: "" }]);
  });

  it("preserves existing Cyrillic translations against untranslated English remote values", () => {
    const merged = mergeEpisodeTranslationMaps(
      { s1e1: { name: "Хөөгдсөн шидтэн", overview: "Монгол тайлбар" } },
      { s1e1: { name: "The Exiled Mage", overview: "English overview" }, s1e2: { name: "Хоёр дахь анги", overview: "Шинэ тайлбар" } },
    );
    expect(merged).toEqual({
      s1e1: { name: "Хөөгдсөн шидтэн", overview: "Монгол тайлбар" },
      s1e2: { name: "Хоёр дахь анги", overview: "Шинэ тайлбар" },
    });
  });

  it("re-translates previously cached English episodes and splits failing chunks in half", async () => {
    storage.set("epMeta_91001", {
      s1e1: { name: "Everyone Knows What It Is Like", overview: "" },
      s1e2: { name: "Already English", overview: "English desc 2" },
    });

    vi.spyOn(globalThis, "fetch").mockImplementation(async (url, init) => {
      const urlStr = String(url || "");
      if (urlStr.includes("generativelanguage.googleapis.com")) {
        const reqBody = JSON.parse(init.body);
        const batch = JSON.parse(reqBody.contents[0].parts[0].text);
        if (batch.length > 1) {
          // Simulate JSON failure / truncation on multi-episode batch
          return new Response(
            JSON.stringify({
              candidates: [{ content: { parts: [{ text: "[{broken json" }] } }],
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );
        }
        const single = batch[0];
        const translated = [
          {
            e: single.e,
            n: `Анги ${single.e}-ийн Монгол нэр`,
            o: `Анги ${single.e}-ийн Монгол тайлбар.`,
          },
        ];
        return new Response(
          JSON.stringify({
            candidates: [{ content: { parts: [{ text: JSON.stringify(translated) }] } }],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      return new Response(JSON.stringify({ ok: false }), { status: 404 });
    });

    const result = await translateSeasonEpisodesWithGemini({
      tmdbId: 91001,
      seriesTitle: "Хөөгдсөн ид шидтэн",
      seasonNumber: 1,
      apiKey: "AIzaTestKeyForUnitTestsOnly123456",
      episodes: [
        { episode_number: 1, name: "Everyone Knows What It Is Like", overview: "Rein is kicked out." },
        { episode_number: 2, name: "Already English", overview: "English desc 2" },
      ],
      force: true,
      throwOnError: true,
    });

    expect(result.s1e1).toEqual({
      name: "Анги 1-ийн Монгол нэр",
      overview: "Анги 1-ийн Монгол тайлбар.",
    });
    expect(result.s1e2).toEqual({
      name: "Анги 2-ийн Монгол нэр",
      overview: "Анги 2-ийн Монгол тайлбар.",
    });
    storage.remove("epMeta_91001");
  });

  it("throws when throwOnError is enabled and Gemini fails completely", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async (url) => {
      if (String(url).includes("generativelanguage.googleapis.com")) {
        return new Response(
          JSON.stringify({ error: { message: "Quota exhausted" } }),
          { status: 402, headers: { "Content-Type": "application/json" } },
        );
      }
      return new Response(JSON.stringify({ ok: false }), { status: 404 });
    });

    await expect(
      translateSeasonEpisodesWithGemini({
        tmdbId: 91002,
        seriesTitle: "Тест цуврал",
        seasonNumber: 1,
        apiKey: "AIzaTestKeyForUnitTestsOnly123456",
        episodes: [{ episode_number: 1, name: "Episode 1", overview: "English text" }],
        force: true,
        throwOnError: true,
      }),
    ).rejects.toThrow("402");
  });
});

describe("AI job elapsed timer and detailed pipeline progress", () => {
  afterEach(() => {
    dismissAiSubtitleJobBanner();
    vi.restoreAllMocks();
  });

  it("formats elapsed durations into MM:SS and H:MM:SS accurately", () => {
    expect(formatElapsedDuration(0)).toBe("00:00");
    expect(formatElapsedDuration(9400)).toBe("00:09");
    expect(formatElapsedDuration(75000)).toBe("01:15");
    expect(formatElapsedDuration(3661000)).toBe("1:01:01");
  });

  it("computes smooth monotonic progress percentages across phases and episodes", () => {
    expect(
      computeJobProgressPercent({ isMetaPhase: true, metaWeight: 8, metaPct: 50 }),
    ).toBe(4);
    expect(
      computeJobProgressPercent({ targetIndex: 0, totalTargets: 1, itemPct: 10 }),
    ).toBe(10);
    expect(
      computeJobProgressPercent({ targetIndex: 0, totalTargets: 1, itemPct: 60 }),
    ).toBe(60);
    expect(
      computeJobProgressPercent({ targetIndex: 0, totalTargets: 4, itemPct: 50, metaWeight: 8 }),
    ).toBe(20);
    expect(
      computeJobProgressPercent({ targetIndex: 3, totalTargets: 4, itemPct: 100, metaWeight: 8 }),
    ).toBe(100);
  });

  it("emits startedAt, finishedAt, elapsedMs, phases, and structured activity logs during startAiSubtitleJob", async () => {
    saveGeminiSubtitleConfig(
      { apiKey: "AIzaTestJobKeyForUnitTests123456", model: "gemini-3.8-flash" },
      { syncServer: false },
    );

    const sampleSrt = [
      "1",
      "00:00:01,000 --> 00:00:03,000",
      "Hello world",
      "",
      "2",
      "00:00:04,000 --> 00:00:06,000",
      "How are you?",
    ].join("\n");

    vi.spyOn(globalThis, "fetch").mockImplementation(async (url, init) => {
      const urlStr = String(url || "");
      if (urlStr.includes("/api/subtitles/fetch-source")) {
        return new Response(
          JSON.stringify({
            ok: true,
            srtContent: sampleSrt,
            fileName: "sample.en.srt",
            source: "Wyzie",
            language: "en",
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (urlStr.includes("/api/subtitles/upload")) {
        return new Response(
          JSON.stringify({
            ok: true,
            entry: { key: "movie_95501", srtUrl: "/subtitles/movie_95501.srt" },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (urlStr.includes("generativelanguage.googleapis.com")) {
        const body = JSON.parse(init.body || "{}");
        const promptText = body?.contents?.[0]?.parts?.[0]?.text || "";
        if (promptText.includes("preferredMongolianTitle") || promptText.includes("mediaType")) {
          return new Response(
            JSON.stringify({
              candidates: [
                {
                  content: {
                    parts: [
                      {
                        text: JSON.stringify({
                          title: "Тест кино",
                          overview: "Монгол товч тайлбар.",
                          glossary: "",
                        }),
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
                content: {
                  parts: [
                    {
                      text: JSON.stringify([
                        { i: 1, t: "Сайн уу, ертөнц" },
                        { i: 2, t: "Юу байна даа?" },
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
      return new Response(JSON.stringify({ ok: false }), { status: 404 });
    });

    const snapshots = [];
    const unsub = subscribeAiSubtitleJob((snap) => snapshots.push(snap));

    const summary = await startAiSubtitleJob({
      item: {
        id: 95501,
        media_type: "movie",
        title: "Test Movie",
        overview: "English overview",
      },
      targets: [{ subKey: "movie_95501", label: "Test Movie" }],
      skipExisting: false,
      autoTranslateMeta: true,
    });
    unsub();

    expect(summary.completedCount).toBe(1);
    expect(typeof summary.elapsedMs).toBe("number");
    expect(summary.logs.length).toBeGreaterThanOrEqual(4);

    const phasesSeen = new Set(
      snapshots.map((s) => s.progress?.phase).filter(Boolean),
    );
    expect(phasesSeen.has("meta")).toBe(true);
    expect(phasesSeen.has("fetch")).toBe(true);
    expect(phasesSeen.has("translate")).toBe(true);
    expect(phasesSeen.has("upload")).toBe(true);
    expect(phasesSeen.has("done")).toBe(true);

    const last = snapshots[snapshots.length - 1];
    expect(last.running).toBe(false);
    expect(typeof last.startedAt).toBe("number");
    expect(typeof last.finishedAt).toBe("number");
    expect(last.progress?.overallPct).toBe(100);
    expect(last.progress?.sourceInfo?.source).toBe("Wyzie");
    expect(last.progress?.sourceInfo?.totalCues).toBe(2);
    expect(last.progress?.batchInfo?.completedChunks).toBe(1);
    expect(last.progress?.uploadInfo?.serverOk).toBe(true);
  });

  it("records stopped state and elapsedMs when stopAiSubtitleJob is called", async () => {
    saveGeminiSubtitleConfig(
      { apiKey: "AIzaTestJobKeyForUnitTests123456", model: "gemini-3.8-flash" },
      { syncServer: false },
    );

    vi.spyOn(globalThis, "fetch").mockImplementation(
      (_url, init) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => {
            reject(new Error("Aborted"));
          });
          setTimeout(() => stopAiSubtitleJob(), 10);
        }),
    );

    const snapshots = [];
    const unsub = subscribeAiSubtitleJob((snap) => snapshots.push(snap));

    await expect(
      startAiSubtitleJob({
        item: {
          id: 95502,
          media_type: "movie",
          title: "Abort Test",
        },
        targets: [{ subKey: "movie_95502", label: "Abort Test" }],
        skipExisting: false,
        autoTranslateMeta: false,
      }),
    ).rejects.toThrow();
    unsub();

    const last = snapshots[snapshots.length - 1];
    expect(last.running).toBe(false);
    expect(last.stopped).toBe(true);
    expect(typeof last.finishedAt).toBe("number");
    expect(last.progress?.logs?.length).toBeGreaterThan(0);
  });

  it("translates genres, statuses, languages, and crew jobs deterministically into Mongolian", () => {
    expect(translateGenreToMongolian("Action")).toBe("Тулаант");
    expect(translateGenreToMongolian("Sci-Fi & Fantasy")).toBe(
      "Уран зөгнөлт & Фэнтези",
    );
    expect(translateGenreToMongolian("Science Fiction")).toBe(
      "Шинжлэх ухааны уран зөгнөлт",
    );
    expect(
      translateGenreToMongolian("Wuxia", { wuxia: "Ушяа тулаант" }),
    ).toBe("Ушяа тулаант");
    expect(translateGenresListToMongolian(["Drama", "Mystery"])).toEqual([
      "Драма",
      "Нууцлаг",
    ]);

    expect(translateTvStatusToMongolian("Returning Series")).toBe(
      "Үргэлжилж буй",
    );
    expect(translateTvStatusToMongolian("Ended")).toBe("Дууссан");
    expect(translateLanguageCodeToMongolian("ko")).toBe("Солонгос");
    expect(translateLanguageCodeToMongolian("ja")).toBe("Япон");
    expect(translateCrewJobToMongolian("Director")).toBe("Найруулагч");
    expect(translateCrewJobToMongolian("Screenplay")).toBe("Кино зохиолч");
  });

  it("deep-merges rich __meta_movie and __meta_tv maps without colliding or dropping Cyrillic values", async () => {
    expect(getRichMetaKey("movie")).toBe("__meta_movie");
    expect(getRichMetaKey("tv")).toBe("__meta_tv");

    const merged = mergeEpisodeTranslationMaps(
      {
        s1e1: { name: "Анхны уулзалт", overview: "Эхний ангийн тайлбар." },
        __meta_tv: {
          title: "Туршилтын цуврал",
          genres: { drama: "Драм" },
          cast: { 101: { name: "Ли Мин Хо", character: "Гол дүр" } },
          crew: { 201: { name: "Ким Үн Сүк", job: "Кино зохиолч" } },
        },
        __meta_movie: {
          title: "Ижил ID-тай кино",
          collectionName: "Туршилтын цуглуулга",
        },
      },
      {
        __meta_tv: {
          title: "English Regressed Title",
          tagline: "Хувь заяаны уулзалт",
          genres: { mystery: "Нууцлаг" },
          cast: { 102: { name: "Гун Ю", character: "Туслах дүр" } },
        },
      },
    );

    expect(merged.__meta_tv.title).toBe("Туршилтын цуврал");
    expect(merged.__meta_tv.tagline).toBe("Хувь заяаны уулзалт");
    expect(merged.__meta_tv.genres).toEqual({
      drama: "Драм",
      mystery: "Нууцлаг",
    });
    expect(Object.keys(merged.__meta_tv.cast)).toEqual(["101", "102"]);
    expect(merged.__meta_tv.crew["201"]?.job).toBe("Кино зохиолч");
    expect(merged.__meta_movie.collectionName).toBe("Туршилтын цуглуулга");

    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ ok: true, translations: {} }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );

    await saveRichMediaMeta("movie", 88401, {
      tagline: "Цор ганц зам",
      collectionName: "Жон Уик цуврал",
      cast: { 77: { name: "Киану Ривз", character: "Жон Уик" } },
    });
    const cachedRich = getCachedRichMediaMeta("movie", 88401);
    expect(cachedRich?.tagline).toBe("Цор ганц зам");
    expect(cachedRich?.collectionName).toBe("Жон Уик цуврал");
    expect(cachedRich?.cast?.["77"]?.name).toBe("Киану Ривз");
  });

  it("preserves originalTitle, addedAt, and existing Cyrillic customTitle across addOrUpdateAdminItem updates", () => {
    saveAdminCatalog([]);
    const created = addOrUpdateAdminItem(
      {
        id: 77101,
        media_type: "movie",
        title: "Inception",
        original_title: "Inception",
        poster_path: "/old.jpg",
      },
      {
        categories: ["featured"],
        customTitle: "Эхлэл",
        customOverview: "Зүүдний ертөнц.",
      },
    );
    const saved = created.find((x) => Number(x.id) === 77101);
    expect(saved?.originalTitle).toBe("Inception");
    expect(saved?.customTitle).toBe("Эхлэл");

    addOrUpdateAdminItem(
      {
        id: 77101,
        media_type: "movie",
        title: "Эхлэл",
        poster_path: "/new.jpg",
      },
      {
        categories: ["featured", "movies"],
      },
    );
    const updated = getAdminItem("movie", 77101);
    expect(updated?.originalTitle).toBe("Inception");
    expect(updated?.customTitle).toBe("Эхлэл");
    expect(updated?.customOverview).toBe("Зүүдний ертөнц.");
    expect(updated?.addedAt).toBe(saved?.addedAt);
  });

  it("prioritizes full_meta auto-translation jobs ahead of queued subtitle jobs", async () => {
    clearAiTranslationQueue();
    saveGeminiSubtitleConfig(
      { apiKey: "AIzaTestPriorityQueueKey1234567", model: "gemini-3.8-flash" },
      { syncServer: false },
    );

    const executionOrder = [];
    vi.spyOn(globalThis, "fetch").mockImplementation(async (url, init) => {
      const u = String(url);
      if (u.includes("api.themoviedb.org")) {
        return new Response(
          JSON.stringify({
            id: 96602,
            title: "Priority Movie",
            overview: "Short overview.",
            genres: [{ id: 18, name: "Drama" }],
            credits: { cast: [], crew: [] },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (
        u.includes("/api/ai/gemini") ||
        u.includes("generativelanguage.googleapis.com")
      ) {
        executionOrder.push(
          "meta:" + (init?.body?.includes("Priority") ? "96602" : "other"),
        );
        return new Response(
          JSON.stringify({
            candidates: [
              {
                content: {
                  parts: [
                    {
                      text: JSON.stringify({
                        title: "Тэргүүлэх кино",
                        overview: "Монгол тайлбар.",
                        tagline: "",
                        collectionName: "",
                        extraGenres: [],
                        glossary: "",
                      }),
                    },
                  ],
                },
              },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (u.includes("/api/subtitles/fetch-source")) {
        executionOrder.push("subs:fetch");
        return new Response(
          JSON.stringify({ ok: false, error: "No source in mock" }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (u.includes("/api/episodes/translations")) {
        return new Response(JSON.stringify({ ok: true, translations: {} }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      return new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    });

    const subFirstPromise = enqueueMediaAutoTranslateJob({
      item: { id: 96601, media_type: "movie", title: "Heavy Subtitle Item" },
      translateMetadata: false,
      translateSubtitles: true,
    });
    const metaPriorityPromise = enqueueMediaAutoTranslateJob({
      item: {
        id: 96602,
        media_type: "movie",
        title: "Priority Movie",
        overview: "Short overview.",
      },
      translateMetadata: true,
      translateSubtitles: false,
    });

    await Promise.allSettled([subFirstPromise, metaPriorityPromise]);
    clearAiTranslationQueue();

    expect(executionOrder[0]).toBe("meta:96602");
  });

  it("allows forceOverwrite manual edits (including Latin/mixed text, clears, and manual episode flag)", () => {
    const tmdbId = 889911;
    // Initial Cyrillic AI save
    const first = saveCachedMediaMetadata(
      "tv",
      tmdbId,
      { title: "Хүчээр орчуулсан", overview: "Эхний монгол тайлбар" },
      { syncServer: false },
    );
    expect(first.title).toBe("Хүчээр орчуулсан");

    // Non-forced update with Latin title should NOT overwrite existing Cyrillic
    const blocked = saveCachedMediaMetadata(
      "tv",
      tmdbId,
      { title: "Original Latin Override" },
      { syncServer: false },
    );
    expect(blocked.title).toBe("Хүчээр орчуулсан");

    // Forced admin update CAN overwrite with Latin/mixed title and intentional empty clear
    const forced = saveCachedMediaMetadata(
      "tv",
      tmdbId,
      { title: "MyKino Edition S1", overview: "" },
      { syncServer: false, forceOverwrite: true },
    );
    expect(forced.title).toBe("MyKino Edition S1");
    expect(forced.overview).toBe("");

    // Episode map merge preserves manual edits and allows forceOverwrite to clear/update
    const initialEps = mergeEpisodeTranslationMaps(
      { s1e1: { name: "Нэгдүгээр анги", overview: "Анхны тайлбар" } },
      { s1e1: { name: "Episode 1 (English)", overview: "English overview" } },
      { forceOverwrite: false },
    );
    expect(initialEps.s1e1.name).toBe("Нэгдүгээр анги");

    const manualEps = mergeEpisodeTranslationMaps(
      initialEps,
      {
        s1e1: {
          name: "Pilot: Custom Title",
          overview: "",
          manual: true,
        },
      },
      { forceOverwrite: true },
    );
    expect(manualEps.s1e1.name).toBe("Pilot: Custom Title");
    expect(manualEps.s1e1.overview).toBe("");
    expect(manualEps.s1e1.manual).toBe(true);
    expect(getCachedMediaMetadata("tv", tmdbId)).toEqual({
      title: "MyKino Edition S1",
      overview: "",
      manual: true,
    });
  });

  it("queues concurrent startAiSubtitleJob requests when queueIfBusy is true", async () => {
    clearAiTranslationQueue();
    saveGeminiSubtitleConfig(
      { apiKey: "AIzaTestSubQueueKey1234567890", model: "gemini-3.8-flash" },
      { syncServer: false },
    );

    let releaseFirstFetch;
    const firstFetchGate = new Promise((res) => {
      releaseFirstFetch = res;
    });
    const fetchEpisodes = [];

    vi.spyOn(globalThis, "fetch").mockImplementation(async (url, init) => {
      const u = String(url);
      if (u.includes("/api/subtitles/fetch-source")) {
        fetchEpisodes.push(`${u} ${String(init?.body || "")}`);
        if (fetchEpisodes.length === 1) {
          await firstFetchGate;
        }
        return new Response(
          JSON.stringify({ ok: false, error: "Mock source unavailable" }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      return new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    });

    const job1Promise = startAiSubtitleJob({
      item: { id: 77101, media_type: "tv", name: "Queue Show" },
      mediaType: "tv",
      tmdbId: 77101,
      season: 1,
      episode: 1,
      title: "Queue Show",
      autoTranslateMeta: false,
      force: true,
    });

    const job2Result = await startAiSubtitleJob({
      item: { id: 77101, media_type: "tv", name: "Queue Show" },
      mediaType: "tv",
      tmdbId: 77101,
      season: 1,
      episode: 2,
      title: "Queue Show",
      autoTranslateMeta: false,
      force: true,
      queueIfBusy: true,
    });

    expect(job2Result?.queued).toBe(true);

    releaseFirstFetch();
    await job1Promise;
    await job2Result.promise;

    expect(fetchEpisodes.length).toBeGreaterThanOrEqual(2);
    expect(fetchEpisodes[0]).toMatch(/episode=1|"episode"\s*:\s*1/);
    expect(fetchEpisodes.slice(1).join("\n")).toMatch(
      /episode=2|"episode"\s*:\s*2/,
    );
    clearAiTranslationQueue();
  });
});

describe("web AdBlock recommendation banner & modal", () => {
  it("shows banner only on non-Electron web embeds when not dismissed", () => {
    expect(
      shouldShowWebAdblockBanner({
        isElectron: false,
        usingNativeHls: false,
        dismissed: false,
      }),
    ).toBe(true);
    expect(
      shouldShowWebAdblockBanner({
        isElectron: true,
        usingNativeHls: false,
        dismissed: false,
      }),
    ).toBe(false);
    expect(
      shouldShowWebAdblockBanner({
        isElectron: false,
        usingNativeHls: true,
        dismissed: false,
      }),
    ).toBe(false);
    expect(
      shouldShowWebAdblockBanner({
        isElectron: false,
        usingNativeHls: false,
        dismissed: true,
      }),
    ).toBe(false);
  });

  it("persists and clears adblock hint dismissal state in storage", () => {
    storage.remove(STORAGE_KEYS.ADBLOCK_HINT_DISMISSED);
    expect(isAdblockHintDismissed()).toBe(false);

    setAdblockHintDismissed(true);
    expect(isAdblockHintDismissed()).toBe(true);

    setAdblockHintDismissed(false);
    expect(isAdblockHintDismissed()).toBe(false);
  });

  it("renders the Chrome Web Store AdBlock download link in banner and web modal", () => {
    storage.remove(STORAGE_KEYS.ADBLOCK_HINT_DISMISSED);
    const bannerHtml = renderToStaticMarkup(
      React.createElement(WebAdBlockBanner, {
        isElectron: false,
        usingNativeHls: false,
      }),
    );
    expect(bannerHtml).toContain("AdBlock");
    expect(bannerHtml).toContain(ADBLOCK_EXTENSION_URL);

    const hiddenInElectron = renderToStaticMarkup(
      React.createElement(WebAdBlockBanner, {
        isElectron: true,
        usingNativeHls: false,
      }),
    );
    expect(hiddenInElectron).toBe("");

    const webModalHtml = renderToStaticMarkup(
      React.createElement(BlockedStatsModal, {
        sessionDomains: [],
        sessionTotal: 0,
        alltimeTotal: 0,
        isElectron: false,
        onClose: () => {},
      }),
    );
    expect(webModalHtml).toContain(ADBLOCK_EXTENSION_URL);
    expect(webModalHtml).toContain("Сурталчилгаа хаах");

    const electronModalHtml = renderToStaticMarkup(
      React.createElement(BlockedStatsModal, {
        sessionDomains: [["rtbbhub.com", 4]],
        sessionTotal: 4,
        alltimeTotal: 12,
        isElectron: true,
        onClose: () => {},
      }),
    );
    expect(electronModalHtml).toContain("Ads &amp; Trackers Blocked");
    expect(electronModalHtml).toContain("rtbbhub.com");
  });
});

describe("player fullscreen promotion for Mongolian subtitles", () => {
  it("promotes iframe native fullscreen to parent wrapper and falls back to CSS fullscreen when rejected", async () => {
    const iframeEl = document.createElement("iframe");
    const wrapEl = document.createElement("div");
    wrapEl.appendChild(iframeEl);

    let cssFs = false;
    const setCssFs = (next) => {
      cssFs = next;
    };
    const suppressNextNullExitRef = { current: false };

    let activeFsEl = iframeEl;
    Object.defineProperty(document, "fullscreenElement", {
      configurable: true,
      get: () => activeFsEl,
    });
    const exitSpy = vi.fn(() => {
      activeFsEl = null;
      return Promise.resolve();
    });
    document.exitFullscreen = exitSpy;

    // 1. No subtitles -> keep native iframe fullscreen untouched
    expect(
      promoteIframeFullscreenToContainer({
        fsElement: iframeEl,
        iframeEl,
        wrapEl,
        hasOverlayContent: false,
        isCssFullscreen: cssFs,
        setCssFullscreen: setCssFs,
        suppressNextNullExitRef,
      }),
    ).toBe("ignored");

    // 2. Subtitles active + browser allows wrapEl.requestFullscreen()
    wrapEl.requestFullscreen = vi.fn().mockResolvedValue(undefined);
    expect(
      promoteIframeFullscreenToContainer({
        fsElement: iframeEl,
        iframeEl,
        wrapEl,
        hasOverlayContent: true,
        isCssFullscreen: cssFs,
        setCssFullscreen: setCssFs,
        suppressNextNullExitRef,
      }),
    ).toBe("promoting-native");
    expect(wrapEl.requestFullscreen).toHaveBeenCalledTimes(1);

    // 3. Subtitles active + Chrome rejects async requestFullscreen() -> CSS fullscreen fallback
    wrapEl.requestFullscreen = vi
      .fn()
      .mockRejectedValue(new TypeError("API can only be initiated by a user gesture"));
    expect(
      promoteIframeFullscreenToContainer({
        fsElement: iframeEl,
        iframeEl,
        wrapEl,
        hasOverlayContent: true,
        isCssFullscreen: cssFs,
        setCssFullscreen: setCssFs,
        suppressNextNullExitRef,
      }),
    ).toBe("promoting-native");

    await Promise.resolve();
    await Promise.resolve();

    expect(exitSpy).toHaveBeenCalledTimes(1);
    expect(cssFs).toBe(true);
    expect(document.documentElement.getAttribute("data-player-fullscreen")).toBe("1");

    // Immediate null fullscreenchange from our exitFullscreen call must not undo CSS fullscreen
    expect(
      promoteIframeFullscreenToContainer({
        fsElement: null,
        iframeEl,
        wrapEl,
        hasOverlayContent: true,
        isCssFullscreen: cssFs,
        setCssFullscreen: setCssFs,
        suppressNextNullExitRef,
      }),
    ).toBe("suppressed");
    expect(cssFs).toBe(true);

    // Subsequent user exit clears CSS fullscreen cleanly
    expect(
      promoteIframeFullscreenToContainer({
        fsElement: null,
        iframeEl,
        wrapEl,
        hasOverlayContent: true,
        isCssFullscreen: cssFs,
        setCssFullscreen: setCssFs,
        suppressNextNullExitRef,
      }),
    ).toBe("exited-css");
    expect(cssFs).toBe(false);
    expect(document.documentElement.getAttribute("data-player-fullscreen")).toBeNull();

    delete document.fullscreenElement;
    delete document.exitFullscreen;
  });

  it("requests native container fullscreen synchronously and clears CSS fallback on resolve", async () => {
    const wrapEl = document.createElement("div");
    wrapEl.requestFullscreen = vi.fn().mockResolvedValue(undefined);
    let cssFs = true;
    document.documentElement.setAttribute("data-player-fullscreen", "1");

    const ok = requestNativeContainerFullscreen({
      wrapEl,
      setCssFullscreen: (v) => {
        cssFs = v;
      },
    });
    expect(ok).toBe(true);
    expect(wrapEl.requestFullscreen).toHaveBeenCalledTimes(1);

    await Promise.resolve();
    expect(cssFs).toBe(false);
    expect(document.documentElement.getAttribute("data-player-fullscreen")).toBeNull();

    const cornerHtml = renderToStaticMarkup(
      React.createElement(PlayerFullscreenCornerControls, {
        playerFullscreen: false,
        setPlayerFullscreen: () => {},
        playerWrapRef: { current: wrapEl },
      }),
    );
    expect(cornerHtml).toContain("player-fs-corner-btn");
    expect(cornerHtml).not.toContain("player-fs-corner-btn--active");

    const activeCornerHtml = renderToStaticMarkup(
      React.createElement(PlayerFullscreenCornerControls, {
        playerFullscreen: true,
        setPlayerFullscreen: () => {},
        playerWrapRef: { current: wrapEl },
      }),
    );
    expect(activeCornerHtml).toContain("player-fs-corner-btn--active");
    expect(activeCornerHtml).toContain("Жижгэрүүлэх");

    // Clicking iframe's [ ] button while wrapEl is ALREADY in native fullscreen must exit cleanly
    const iframeEl = document.createElement("iframe");
    wrapEl.appendChild(iframeEl);
    let nativeExited = false;
    document.exitFullscreen = vi.fn(() => {
      nativeExited = true;
      return Promise.resolve();
    });
    Object.defineProperty(document, "fullscreenElement", {
      configurable: true,
      get: () => wrapEl,
    });
    expect(
      promoteIframeFullscreenToContainer({
        fsElement: iframeEl,
        prevFsElement: wrapEl,
        iframeEl,
        wrapEl,
        hasOverlayContent: true,
        isCssFullscreen: false,
        setCssFullscreen: () => {},
      }),
    ).toBe("toggled-off");
    expect(nativeExited).toBe(true);

    const nativeCornerHtml = renderToStaticMarkup(
      React.createElement(PlayerFullscreenCornerControls, {
        playerFullscreen: false,
        setPlayerFullscreen: () => {},
        playerWrapRef: { current: wrapEl },
      }),
    );
    expect(nativeCornerHtml).toContain("player-fs-corner-btn--active");

    delete document.fullscreenElement;
    delete document.exitFullscreen;

    const dockHtml = renderToStaticMarkup(
      React.createElement(PlayerFullscreenDock, {
        playerFullscreen: false,
        setPlayerFullscreen: () => {},
        playerWrapRef: { current: wrapEl },
      }),
    );
    expect(dockHtml).toContain("Бүтэн дэлгэц");

    const activeDockHtml = renderToStaticMarkup(
      React.createElement(PlayerFullscreenDock, {
        playerFullscreen: true,
        setPlayerFullscreen: () => {},
        playerWrapRef: { current: wrapEl },
      }),
    );
    expect(activeDockHtml).toContain("Жижгэрүүлэх");
  });
});

describe("resilient Gemini failover & immediate episode job tracking", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    resetGeminiKeyPoolStates();
    resetGeminiModelHealthStates();
    clearAiTranslationQueue();
  });

  it("fails over 503 high-demand to gemini-3-flash-preview without putting API keys into cooldown", async () => {
    resetGeminiKeyPoolStates();
    resetGeminiModelHealthStates();
    saveGeminiSubtitleConfig(
      {
        apiKeys: ["AIzaTestFailoverKeyA111", "AIzaTestFailoverKeyB222"],
        model: "gemini-3.8-flash",
        autoModelFallback: true,
      },
      { syncServer: false },
    );

    const requestedModels = [];
    vi.spyOn(globalThis, "fetch").mockImplementation(async (url) => {
      const m = String(url).match(/models\/([^:]+):generateContent/);
      const modelName = m ? decodeURIComponent(m[1]) : "";
      requestedModels.push(modelName);

      if (modelName === "gemini-3-flash-preview") {
        return new Response(
          JSON.stringify({
            candidates: [
              {
                finishReason: "STOP",
                content: { parts: [{ text: "Сайн байна уу" }] },
              },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }

      return new Response(
        JSON.stringify({
          error: { message: "This model is currently experiencing high demand." },
        }),
        { status: 503, headers: { "Content-Type": "application/json" } },
      );
    });

    const res1 = await callGeminiGenerateContent({
      model: "gemini-3.8-flash",
      body: { contents: [{ role: "user", parts: [{ text: "Hello" }] }] },
    });
    expect(res1.ok).toBe(true);
    expect(requestedModels).toEqual([
      "gemini-3.8-flash",
      "gemini-3-flash-preview",
    ]);
    // 503 model high demand must not lock the API keys into cooldown
    expect(getGeminiKeyPoolStatus().cooldownCount).toBe(0);

    // Next call must jump directly to healthy gemini-3-flash-preview, skipping cooled 3.8-flash
    requestedModels.length = 0;
    const res2 = await callGeminiGenerateContent({
      model: "gemini-3.8-flash",
      body: { contents: [{ role: "user", parts: [{ text: "World" }] }] },
    });
    expect(res2.ok).toBe(true);
    expect(requestedModels).toEqual(["gemini-3-flash-preview"]);
  });

  it("exposes running state, season/episode/subKey & queuedJobs synchronously on startAiSubtitleJob", async () => {
    resetGeminiKeyPoolStates();
    resetGeminiModelHealthStates();
    saveGeminiSubtitleConfig(
      {
        apiKeys: ["AIzaTestJobSyncKey111111"],
        model: "gemini-3-flash-preview",
        autoModelFallback: true,
        parallelBatches: 1,
      },
      { syncServer: false },
    );

    let releaseFetch;
    const fetchGate = new Promise((r) => {
      releaseFetch = r;
    });

    vi.spyOn(globalThis, "fetch").mockImplementation(async (url, init) => {
      const u = String(url);
      if (u.includes("/api/ai/")) {
        return new Response(JSON.stringify({ ok: true, hasKey: true, keys: [] }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      if (u.includes("/api/subtitles/fetch-source") || u.includes("opensubtitles")) {
        await fetchGate;
        if (init?.signal?.aborted) {
          throw new DOMException("Aborted", "AbortError");
        }
        return new Response(
          JSON.stringify({ ok: false, error: "Stop test" }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      return new Response(JSON.stringify({ ok: false }), { status: 404 });
    });

    const p5 = startAiSubtitleJob({
      tmdbId: 279246,
      mediaType: "tv",
      season: 1,
      episode: 5,
      title: "Remarried Empress",
      autoTranslateMeta: false,
      autoTranslateEpisodeMeta: {
        seasonNumber: 1,
        episodes: [{ episode_number: 5, name: "Ep 5", overview: "" }],
      },
      force: true,
    });
    p5.catch(() => {});

    // Synchronously available before any fetch awaits resolve
    const activeSnap = getAiSubtitleJobState();
    expect(activeSnap.running).toBe(true);
    expect(activeSnap.tmdbId).toBe(279246);
    expect(activeSnap.season).toBe(1);
    expect(activeSnap.episode).toBe(5);
    expect(activeSnap.currentSubKey).toBe("tv_279246_s1e5");
    expect(activeSnap.progress?.overallPct).toBeGreaterThanOrEqual(2);

    // Different episode of the same TV show must queue cleanly while S1E5 runs
    const queuedRes = await startAiSubtitleJob({
      tmdbId: 279246,
      mediaType: "tv",
      season: 1,
      episode: 6,
      title: "Remarried Empress",
      autoTranslateMeta: false,
      force: true,
      queueIfBusy: true,
    });
    expect(queuedRes?.queued).toBe(true);

    const queuedSnap = getAiSubtitleJobState();
    expect(queuedSnap.queueCount).toBe(1);
    expect(queuedSnap.queuedJobs?.[0]).toMatchObject({
      tmdbId: 279246,
      season: 1,
      episode: 6,
      subKeys: ["tv_279246_s1e6"],
    });

    stopAiSubtitleJob();
    releaseFetch();
    await p5.catch(() => {});
    dismissAiSubtitleJobBanner();
  });

  it("rotates past 401 invalid keys, clamps 3.7-flash thinking minimal->low, and bounds total retries on full outage", async () => {
    resetGeminiKeyPoolStates();
    resetGeminiModelHealthStates();
    saveGeminiSubtitleConfig(
      {
        apiKeys: ["AIzaBadKey401Invalid001", "AIzaGoodKeyValid000002"],
        model: "gemini-3.7-flash",
        autoModelFallback: true,
      },
      { syncServer: false },
    );

    expect(
      applyGeminiThinkingConfig(
        { contents: [{ role: "user", parts: [{ text: "x" }] }] },
        "gemini-3.7-flash",
        "minimal",
      ).generationConfig.thinkingConfig.thinkingLevel,
    ).toBe("low");

    let callCount = 0;
    vi.spyOn(globalThis, "fetch").mockImplementation(async (url) => {
      callCount++;
      if (String(url).includes("AIzaBadKey401Invalid001")) {
        return new Response(
          JSON.stringify({ error: { message: "API key not valid." } }),
          { status: 401, headers: { "Content-Type": "application/json" } },
        );
      }
      return new Response(
        JSON.stringify({
          candidates: [
            { finishReason: "STOP", content: { parts: [{ text: "Амжилттай" }] } },
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    });

    const res = await callGeminiGenerateContent({
      model: "gemini-3.7-flash",
      body: { contents: [{ role: "user", parts: [{ text: "Hi" }] }] },
    });
    expect(res.ok).toBe(true);
    expect(callCount).toBe(2);

    // Verify bounded retries (no 15-minute explosion) when every model returns 503
    resetGeminiKeyPoolStates();
    resetGeminiModelHealthStates();
    saveGeminiSubtitleConfig(
      {
        apiKeys: [
          "AIzaOutageKey000000001",
          "AIzaOutageKey000000002",
          "AIzaOutageKey000000003",
          "AIzaOutageKey000000004",
          "AIzaOutageKey000000005",
          "AIzaOutageKey000000006",
        ],
        model: "gemini-3.8-flash",
        autoModelFallback: true,
      },
      { syncServer: false },
    );

    let outageCalls = 0;
    vi.spyOn(globalThis, "fetch").mockImplementation(async (url) => {
      const u = String(url);
      if (u.includes("/api/ai/status")) {
        return new Response(JSON.stringify({ ok: true, hasKey: false, keys: [] }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      outageCalls++;
      return new Response(
        JSON.stringify({ error: { message: "High demand." } }),
        { status: 503, headers: { "Content-Type": "application/json" } },
      );
    });

    const outageRes = await callGeminiGenerateContent({
      model: "gemini-3.8-flash",
      body: { contents: [{ role: "user", parts: [{ text: "Hi" }] }] },
    });
    expect(outageRes.status).toBe(503);
    // Bounded: 1 primary + 3 fallback + 1 alternate key + 1 checkServerStatus (far below old ~70+ loop)
    expect(outageCalls).toBeLessThanOrEqual(8);
  });
});

describe("classifyHentaiCategoriesFromSignals — automatic Hentai category sorting", () => {
  it("maps official AniList adult tags & genres to exact category IDs and ignores low-rank tags", () => {
    const res = classifyHentaiCategoriesFromSignals({
      item: { id: 1001, title: "Overflow", media_type: "tv" },
      anilistMedia: {
        genres: ["Comedy", "Hentai", "Romance"],
        tags: [
          { name: "Large Breasts", rank: 91 },
          { name: "Defloration", rank: 90 },
          { name: "Female Harem", rank: 82 },
          { name: "Tsundere", rank: 72 },
          { name: "Nakadashi", rank: 66 },
          { name: "Handjob", rank: 66 },
          { name: "Fellatio", rank: 66 },
          { name: "Masturbation", rank: 60 },
          { name: "Tentacles", rank: 18 }, // below minAnilistRank=40 -> ignored!
        ],
      },
    });

    expect(res.categories).toContain("hentai");
    expect(res.detectedGenres).toEqual(
      expect.arrayContaining([
        "hentai_comedy",
        "hentai_vanilla",
        "hentai_big_boobs",
        "hentai_virgin",
        "hentai_harem",
        "hentai_tsundere",
        "hentai_creampie",
        "hentai_handjob",
        "hentai_blowjob",
        "hentai_masturbation",
      ]),
    );
    expect(res.detectedGenres).not.toContain("hentai_tentacle");
  });

  it("applies smart Vanilla rule: skips hentai_vanilla when Netorare/BDSM/Tentacle is present", () => {
    const ntrRes = classifyHentaiCategoriesFromSignals({
      item: { id: 1002, title: "Dark NTR Romance" },
      anilistMedia: {
        genres: ["Romance", "Hentai"],
        tags: [
          { name: "Netorare", rank: 88 },
          { name: "Full CGI", rank: 76 },
          { name: "Maids", rank: 70 },
          { name: "Ahegao", rank: 65 },
          { name: "Ashikoki", rank: 62 },
        ],
      },
    });
    expect(ntrRes.detectedGenres).toContain("hentai_ntr");
    expect(ntrRes.detectedGenres).toContain("hentai_3d");
    expect(ntrRes.detectedGenres).toContain("hentai_maid");
    expect(ntrRes.detectedGenres).toContain("hentai_ahegao");
    expect(ntrRes.detectedGenres).toContain("hentai_footjob");
    expect(ntrRes.detectedGenres).not.toContain("hentai_vanilla");

    const pureVanillaRes = classifyHentaiCategoriesFromSignals({
      item: { id: 1003, title: "Sweet Couple Love" },
      anilistMedia: {
        genres: ["Romance", "Hentai"],
        tags: [
          { name: "Yuri", rank: 85 },
          { name: "MILF", rank: 70 },
        ],
      },
    });
    expect(pureVanillaRes.detectedGenres).toContain("hentai_vanilla");
    expect(pureVanillaRes.detectedGenres).toContain("hentai_yuri");
    expect(pureVanillaRes.detectedGenres).toContain("hentai_milf");
  });

  it("combines TMDB genre_ids, TMDB keywords, and title/URL cues while normalizing legacy aliases", () => {
    const res = classifyHentaiCategoriesFromSignals({
      item: {
        id: 1004,
        title: "Catgirl Nurse Uncensored 1080p",
        overview: "A 3D CGI fantasy monster adventure with tentacles and bondage.",
        customVideoUrl: "https://cdn.example.com/uncensored-1080p.m3u8",
        genre_ids: [16, 14, 27],
      },
      tmdbKeywords: [
        { name: "big breasts" },
        { name: "futanari" },
        { name: "swimsuit" },
      ],
      existingCategories: ["hentai_romance"],
    });

    expect(res.categories).toContain("hentai");
    expect(res.categories).toContain("hentai_vanilla"); // normalized from legacy hentai_romance
    expect(res.categories).not.toContain("hentai_romance");
    expect(res.detectedGenres).toEqual(
      expect.arrayContaining([
        "hentai_nekomimi",
        "hentai_nurse",
        "hentai_uncensored",
        "hentai_hd",
        "hentai_3d",
        "hentai_fantasy",
        "hentai_horror",
        "hentai_monster",
        "hentai_tentacle",
        "hentai_bondage",
        "hentai_big_boobs",
        "hentai_futanari",
        "hentai_swimsuit",
      ]),
    );
  });

  it("applies, persists, syncs derived admin lists, and resets custom Mongolian category translations", async () => {
    expect(SUPABASE_CATEGORY_LABELS_SUB_KEY).toMatch(/^__config_/);
    const defaults = getDefaultHentaiCategoryLabels();
    const defaultCreampie = defaults.hentai_creampie;

    applyHentaiCategoryLabelOverrides({
      hentai_creampie: {
        shortLabel: "Миний орчуулга",
        label: "Миний бүтэн орчуулга",
        subtitle: "Шинэ тайлбар",
      },
    });

    expect(getHentaiGenreById("hentai_creampie")?.shortLabel).toBe(
      "Миний орчуулга",
    );
    expect(getHentaiGenreById("hentai_creampie")?.label).toBe(
      "Миний бүтэн орчуулга",
    );
    expect(getHentaiGenreById("hentai_creampie")?.subtitle).toBe(
      "Шинэ тайлбар",
    );
    expect(
      ADMIN_CATEGORIES.find((c) => c.id === "hentai_creampie")?.label,
    ).toContain("Миний бүтэн орчуулга");
    expect(getHentaiCategoryLabelOverrides().hentai_creampie).toEqual({
      shortLabel: "Миний орчуулга",
      label: "Миний бүтэн орчуулга",
      subtitle: "Шинэ тайлбар",
    });

    await resetHentaiCategoryLabelOverrides("hentai_creampie");
    expect(getHentaiGenreById("hentai_creampie")?.shortLabel).toBe(
      defaultCreampie.shortLabel,
    );
    expect(getHentaiGenreById("hentai_creampie")?.label).toBe(
      defaultCreampie.label,
    );
    expect(getHentaiCategoryLabelOverrides().hentai_creampie).toBeUndefined();
  });

  it("saves and syncs custom Mongolian category labels via streambert_subtitles __config_ row", async () => {
    const savedRows = new Map();
    const fakeSb = {
      from: vi.fn((table) => {
        if (table !== "streambert_subtitles") {
          return {
            upsert: vi.fn(async () => ({ error: { message: "404 table missing" } })),
            select: vi.fn(() => ({
              eq: vi.fn(() => ({
                maybeSingle: vi.fn(async () => ({
                  data: null,
                  error: { message: "404 table missing" },
                })),
              })),
            })),
          };
        }
        return {
          upsert: vi.fn(async (row) => {
            savedRows.set(row.sub_key, row);
            return { error: null };
          }),
          select: vi.fn(() => ({
            eq: vi.fn((col, val) => ({
              maybeSingle: vi.fn(async () => ({
                data: savedRows.get(val) || null,
                error: null,
              })),
            })),
          })),
        };
      }),
    };

    getSupabase.mockReturnValue(fakeSb);
    try {
      const saveRes = await saveHentaiCategoryLabelOverrides({
        hentai_creampie: { shortLabel: "Дотор нь тавих", label: "Дотор нь тавих" },
        hentai_ntr: { shortLabel: "Араар тавилт", label: "Араар тавилт" },
      });
      expect(saveRes.ok).toBe(true);
      expect(saveRes.synced).toBe(true);
      expect(saveRes.error).toBeNull();
      expect(hasRemoteCategoryLabelsSynced()).toBe(true);

      const stored = savedRows.get(SUPABASE_CATEGORY_LABELS_SUB_KEY);
      expect(stored).toBeTruthy();
      expect(typeof stored.updated_at).toBe("number");
      expect(JSON.parse(stored.srt_content)).toEqual({
        hentai_creampie: { shortLabel: "Дотор нь тавих", label: "Дотор нь тавих" },
        hentai_ntr: { shortLabel: "Араар тавилт", label: "Араар тавилт" },
      });

      // Simulate fresh visitor on uzverse.site (local reset -> sync from Supabase)
      applyHentaiCategoryLabelOverrides({}, { persistLocal: true, emit: false });
      expect(getHentaiGenreById("hentai_creampie")?.shortLabel).not.toBe(
        "Дотор нь тавих",
      );

      await syncHentaiCategoryLabelsFromSupabase();
      expect(getHentaiGenreById("hentai_creampie")?.shortLabel).toBe(
        "Дотор нь тавих",
      );
      expect(getHentaiGenreById("hentai_ntr")?.shortLabel).toBe("Араар тавилт");
    } finally {
      getSupabase.mockReturnValue(null);
      await resetHentaiCategoryLabelOverrides(null);
    }
  });
});
