import {
  useState,
  useEffect,
  useLayoutEffect,
  useRef,
  memo,
  useCallback,
  useMemo,
} from "react";
import {
  tmdbFetch,
  imgUrl,
  PLAYER_SOURCES,
  getSourceUrl,
  sourceSupportsProgress,
  sourceSkipsResetGuard,
  sourceProgressViaFrames,
  sourceIsAsync,
  sourceSupportsAnime,
  sourceIsAnimeCapable,
  getAnimeSourceUrl,
  fetchAnilistData,
  cleanAnilistDescription,
  isAnimeContent,
  getDefaultAnimeSource,
  getAvailablePlayerSources,
  resolveInitialBrowserPlayerSource,
  pickAutoPlayerSource,
  NON_ANIME_DEFAULT_SOURCE,
  CLEAN_USER_AGENT,
  sourceUsesCleanUa,
  getNextNonAsyncSource,
  sourceIsForeignDub,
  sourceSupportsPostMessageSync,
  sourceSupportsNativeSubControl,
  getPlayerSourceLabel,
  saveManualPlayerSource,
} from "../utils/api";
import {
  POPUP_SHIELD_CHANGED_EVENT,
  getPopupShieldMode,
  setPopupShieldMode,
  resolveIframeSandbox,
} from "../utils/adShield";
import {
  PlayIcon,
  BookmarkIcon,
  BookmarkFillIcon,
  BackIcon,
  StarIcon,
  FilmIcon,
  DownloadIcon,
  WatchedIcon,
  TrailerIcon,
  RatingShieldIcon,
  RatingLockIcon,
  SourceIcon,
  ShieldBlockIcon,
  PopOutIcon,
  CastIcon,
} from "../components/Icons";
import DownloadModal from "../components/DownloadModal";
import TrailerModal from "../components/TrailerModal";
import BlockedStatsModal from "../components/BlockedStatsModal";
import WebAdBlockBanner from "../components/WebAdBlockBanner";
import { useBlockedStats } from "../utils/useBlockedStats";
import MediaCard from "../components/MediaCard";
import {
  storage,
  STORAGE_KEYS,
  getFailoverSource,
  setFailoverSource,
  clearFailoverSource,
  isElectron,
} from "../utils/storage";
import {
  fetchMovieRating,
  isRestricted,
  getAgeLimitSetting,
  getRatingCountry,
} from "../utils/ageRating";
import CastModal from "../components/CastModal";
import { useCredits } from "../utils/useCredits";
import {
  GAMEPAD_PLAYER_SCRIPT,
  GAMEPAD_EXIT_CHECK_JS,
  GAMEPAD_EXIT_RESET_JS,
  GAMEPAD_CLEANUP_JS,
} from "../utils/playerGamepadScript";
import { useSourceId } from "../utils/useSourceId";
import { setPlayerGamepadActive } from "../utils/gamepadPlayerState";
import HiAnimeLoader from "../components/HiAnimeLoader";
import MongolSubtitleOverlay from "../components/MongolSubtitleOverlay";
import {
  PlayerFullscreenCornerControls,
  PlayerFullscreenDock,
} from "../components/PlayerFullscreenBar";
import NativeHlsPlayer, {
  isDirectVideoUrl,
  SlowServerHint,
} from "../components/NativeHlsPlayer";
import TitleCommunitySection from "../components/TitleCommunitySection";
import { useAuth } from "../utils/auth";
import { computeFixedDropdownPos } from "../utils/playerFullscreen";
import {
  getAdminItem,
  addOrUpdateAdminItem,
  getAdminCatalog,
  filterItemsToAdminCatalog,
  isAdultCatalogItem,
  isAnimeCatalogItem,
  isHentaiOnlyMode,
  isCustomManualItemId,
  isCatalogItemHidden,
  setAdminItemSiteVisibility,
} from "../utils/adminCatalog";
import {
  getCachedMediaMetadata,
  getCachedEpisodeTranslations,
  fetchEpisodeTranslations,
  getCachedRichMediaMeta,
  normalizeVideoUrlInput,
  ensureMediaMetadataTranslated,
  enqueueMediaAutoTranslateJob,
  startAiSubtitleJob,
  getAiSubtitleJobState,
  subscribeAiSubtitleJob,
  hasAnyGeminiKey,
  hasCyrillicText,
  isTranslatedCyrillicValue,
  pickPreferredMongolianText,
  translateGenreToMongolian,
  translateLanguageCodeToMongolian,
  formatElapsedDuration,
} from "../utils/aiSubtitleTranslator";
import {
  hasMongolSubtitle,
  parseIframePlayerMessage,
} from "../utils/mongolSubtitles";
import {
  getSavedPlaybackTimes,
  savePlaybackTimes,
  clearPlaybackTimes,
} from "../utils/watchProgress";
import { useElapsedMs } from "../utils/useElapsedMs";
import GeminiKeyManagerPanel from "../components/GeminiKeyManagerPanel";
import AdminQuickManageModal, {
  guessDefaultAdminCategories,
} from "../components/AdminQuickManageModal";
import AdminQuickStrip from "../components/AdminQuickStrip";
import {
  AiInlineJobStatusCard,
  getAiJobPercent,
} from "../components/AiJobProgressDetails";

export default function MoviePage({
  item,
  apiKey,
  playerSettings,
  onSave,
  isSaved,
  onHistory,
  progress,
  saveProgress,
  onBack,
  onSettings,
  onDownloadStarted,
  watched,
  onMarkWatched,
  onMarkUnwatched,
  downloads,
  onGoToDownloads,
  onSelect,
  onOpenVip,
  onOpenAuth,
}) {
  const { user, isVip, isSecretVip, canAccessAnime, isAdmin } = useAuth();
  const [details, setDetails] = useState(null);
  const [playing, setPlaying] = useState(false);
  const [showDownload, setShowDownload] = useState(false);
  const [trailerKey, setTrailerKey] = useState(null);
  const [showTrailer, setShowTrailer] = useState(false);
  const [showCast, setShowCast] = useState(false);
  const isManualCustomItem = isCustomManualItemId(item.id);
  const credits = useCredits("movie", isManualCustomItem ? null : item.id, apiKey);

  const [m3u8Url, setM3u8Url] = useState(null);
  const [interceptedSubs, setInterceptedSubs] = useState([]);
  const [playerSource, setPlayerSource] = useState(() =>
    resolveInitialBrowserPlayerSource(storage, isElectron),
  );

  // Accent colour + subtitle lang come from App-level state (via props),
  // so they are always fresh after Settings save without any extra storage reads.
  const playerAccentColor = playerSettings?.accentColor ?? null;
  const playerSubLang = playerSettings?.subtitleLang ?? null;
  const progressViaFrames = useMemo(
    () => sourceProgressViaFrames(playerSource),
    [playerSource],
  );
  const [showSourceMenu, setShowSourceMenu] = useState(false);
  const [popupShieldMode, setPopupShieldModeState] = useState(() =>
    getPopupShieldMode(),
  );
  useEffect(() => {
    const syncShield = () => setPopupShieldModeState(getPopupShieldMode());
    window.addEventListener(POPUP_SHIELD_CHANGED_EVENT, syncShield);
    return () =>
      window.removeEventListener(POPUP_SHIELD_CHANGED_EVENT, syncShield);
  }, []);
  const [dubMode, setDubMode] = useState(
    () => storage.get(STORAGE_KEYS.HIANIME_DUB_MODE) || "sub",
  );
  const [anilistData, setAnilistData] = useState(null);
  const [menuPos, setMenuPos] = useState(null);
  const sourceRef = useRef(null);
  const playerWrapRef = useRef(null);
  const [subDockEl, setSubDockEl] = useState(null);
  const webviewRef = useRef(null);
  // Always-current refs for interval callbacks, avoids stale closures without restarting the interval
  const saveProgressRef = useRef(saveProgress);
  saveProgressRef.current = saveProgress;
  const onMarkWatchedRef = useRef(onMarkWatched);
  onMarkWatchedRef.current = onMarkWatched;
  // HiAnime async URL resolution
  const [resolvedPlayerUrl, setResolvedPlayerUrl] = useState(null);
  const [resolvingUrl, setResolvingUrl] = useState(false);
  const [resolveError, setResolveError] = useState(null);
  // Refs mirror the above so the resolve-effect can guard without stale closures
  const resolvingUrlRef = useRef(false);
  const resolvedPlayerUrlRef = useRef(null);
  const [collection, setCollection] = useState(null); // { name, parts }
  // Webview loading overlay
  const [webviewLoading, setWebviewLoading] = useState(false);

  // ID the selected source expects (TMDB id, or converted IMDb id)
  const srcId = useSourceId(playerSource, "movie", item.id, apiKey);
  // Re-show the loading overlay once a resolved IMDb id swaps in the real URL
  useEffect(() => {
    if (srcId.id && playing) setWebviewLoading(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [srcId.id]);
  const [playerFullscreen, setPlayerFullscreen] = useState(false);
  const [overviewExpanded, setOverviewExpanded] = useState(false);
  useEffect(() => {
    setOverviewExpanded(false);
  }, [item.id]);
  // pipOpen=true: main webview shows about:blank, pop-out window has the real player
  const [pipOpen, setPipOpen] = useState(false);
  const pipUrlRef = useRef(null); // URL to restore when pop-out closes
  const pipWebContentsIdRef = useRef(null); // cached WebContents ID of the pop-out window

  // Derived: detect anime before any effects so effects can use it
  const isAnime = useMemo(
    () => isAnimeContent(item, details),
    [item.id, details],
  );

  // Direct (non-async) player URL. Anime-capable sources (Vidnest) use their
  // anime route (AniList id + episode 1 + sub/dub) when AniList data exists;
  // otherwise the regular TMDB movie route is used.
  const playerDirectUrl = useMemo(() => {
    if (isAnime && sourceSupportsAnime(playerSource) && anilistData?.id) {
      const animeUrl = getAnimeSourceUrl(
        playerSource,
        anilistData.id,
        1,
        dubMode,
      );
      if (animeUrl) return animeUrl;
    }
    const suppressNativeSubtitles = hasMongolSubtitle({
      mediaType: "movie",
      tmdbId: item.id,
    });
    return getSourceUrl(
      playerSource,
      "movie",
      srcId.id,
      null,
      null,
      {},
      playerAccentColor,
      playerSubLang,
      { suppressNativeSubtitles },
    );
  }, [
    isAnime,
    playerSource,
    anilistData,
    item.id,
    dubMode,
    srcId.id,
    playerAccentColor,
    playerSubLang,
  ]);
  const [downloaderFolder, setDownloaderFolder] = useState(
    () => storage.get("downloaderFolder") || "",
  );

  // Blocked request stats
  const {
    sessionTotal: blockedSession,
    alltimeTotal: blockedAlltime,
    showModal: showBlockedModal,
    setShowModal: setShowBlockedModal,
    getSessionDomains: getBlockedDomains,
  } = useBlockedStats(item.id);

  // Age rating
  const [rating, setRating] = useState({ cert: null, minAge: null });
  const ageLimitSetting = useMemo(() => getAgeLimitSetting(storage), []);
  const ratingCountry = useMemo(() => getRatingCountry(storage), []);
  const restricted = isRestricted(rating.minAge, ageLimitSetting);

  const progressKey = `movie_${item.id}`;
  const pct = progress[progressKey] || 0;
  const isWatched = !!watched?.[progressKey];
  const hasProgress = pct > 0;

  // ── Derived display values (must be declared before any callbacks that use them) ──
  const [adminCatalog, setAdminCatalog] = useState(() => getAdminCatalog());
  const [adminOverride, setAdminOverride] = useState(() =>
    getAdminItem("movie", item.id),
  );
  const isSecretContent = useMemo(
    () => isAdultCatalogItem(adminOverride) || isAdultCatalogItem(item),
    [adminOverride, item],
  );
  const isAnimePrivateContent = useMemo(
    () => isAnimeCatalogItem(adminOverride) || isAnimeCatalogItem(item),
    [adminOverride, item],
  );
  const hasWatchAccess = isAnimePrivateContent
    ? canAccessAnime
    : isSecretContent
      ? isSecretVip
      : isVip;
  const [cachedMeta, setCachedMeta] = useState(() =>
    getCachedMediaMetadata("movie", item.id),
  );
  const [epTranslations, setEpTranslations] = useState(() =>
    getCachedEpisodeTranslations(item.id),
  );
  const richMeta = useMemo(
    () => getCachedRichMediaMeta("movie", item.id, epTranslations),
    [item.id, epTranslations],
  );
  const [hasMnSub, setHasMnSub] = useState(() =>
    hasMongolSubtitle({ mediaType: "movie", tmdbId: item.id }),
  );
  const [aiJobState, setAiJobState] = useState(() =>
    getAiSubtitleJobState({ mediaType: "movie", tmdbId: item.id }),
  );
  const aiJobElapsedMs = useElapsedMs(
    Boolean(aiJobState?.running) && Number(aiJobState?.tmdbId) === Number(item.id),
    aiJobState?.startedAt,
    aiJobState?.finishedAt,
  );
  const [translatingMeta, setTranslatingMeta] = useState(false);
  const [showAiKeyPanel, setShowAiKeyPanel] = useState(false);
  const [showAdminEditModal, setShowAdminEditModal] = useState(false);
  const [adminModalTab, setAdminModalTab] = useState("general");
  const openAdminStudio = useCallback((tab = "general") => {
    setAdminModalTab(tab || "general");
    setShowAdminEditModal(true);
  }, []);
  const [aiStatusMsg, setAiStatusMsg] = useState(null);
  const [useCustomStream, setUseCustomStream] = useState(true);
  const [nativePlayback, setNativePlayback] = useState(null);
  const [mnSubEnabled, setMnSubEnabled] = useState(true);
  useEffect(() => {
    let active = true;
    setUseCustomStream(true);
    setNativePlayback(null);
    setAiStatusMsg(null);
    setEpTranslations(getCachedEpisodeTranslations(item.id));
    fetchEpisodeTranslations(item.id)
      .then((map) => {
        if (active && map) setEpTranslations(map);
      })
      .catch(() => {});
    const refresh = () => {
      setAdminCatalog(getAdminCatalog());
      setAdminOverride(getAdminItem("movie", item.id));
      setCachedMeta(getCachedMediaMetadata("movie", item.id));
      setEpTranslations(getCachedEpisodeTranslations(item.id));
      setHasMnSub(hasMongolSubtitle({ mediaType: "movie", tmdbId: item.id }));
    };
    refresh();
    const unsubJob = subscribeAiSubtitleJob(() => {
      setAiJobState(
        getAiSubtitleJobState({ mediaType: "movie", tmdbId: item.id }),
      );
      setHasMnSub(hasMongolSubtitle({ mediaType: "movie", tmdbId: item.id }));
    });
    const onEpMetaChanged = (e) => {
      if (!e?.detail?.tmdbId || Number(e.detail.tmdbId) === Number(item.id)) {
        setEpTranslations(
          e?.detail?.translations || getCachedEpisodeTranslations(item.id),
        );
      }
    };
    const onAiDataUpdated = (e) => {
      const det = e?.detail;
      if (!det?.tmdbId || Number(det.tmdbId) === Number(item.id)) {
        refresh();
      }
    };
    window.addEventListener("streambert:admin-catalog-changed", refresh);
    window.addEventListener("streambert:media-meta-changed", refresh);
    window.addEventListener("streambert:ep-meta-changed", onEpMetaChanged);
    window.addEventListener("streambert:mongol-subs-changed", refresh);
    window.addEventListener("streambert:mongol-subtitles-changed", refresh);
    window.addEventListener("streambert-ai-data-updated", onAiDataUpdated);
    return () => {
      active = false;
      unsubJob();
      window.removeEventListener("streambert:admin-catalog-changed", refresh);
      window.removeEventListener("streambert:media-meta-changed", refresh);
      window.removeEventListener("streambert:ep-meta-changed", onEpMetaChanged);
      window.removeEventListener("streambert:mongol-subs-changed", refresh);
      window.removeEventListener(
        "streambert:mongol-subtitles-changed",
        refresh,
      );
      window.removeEventListener("streambert-ai-data-updated", onAiDataUpdated);
    };
  }, [item.id]);

  const customVideoUrl = normalizeVideoUrlInput(
    adminOverride?.customVideoUrl || "",
  );
  const usingCustomVideo = useCustomStream && Boolean(customVideoUrl);
  const usingNativeHls = usingCustomVideo && isDirectVideoUrl(customVideoUrl);
  const iframeSandbox = resolveIframeSandbox({
    mode: popupShieldMode,
    usingCustomVideo,
    isElectron,
    usingNativeHls,
  });
  const disableSandboxQuick = () => {
    setPopupShieldModeState(setPopupShieldMode("off"));
    setWebviewLoading(true);
  };

  useEffect(() => {
    if (customVideoUrl) {
      setUseCustomStream(true);
      setResolveError(null);
    }
  }, [customVideoUrl]);

  const syncPreferredSource =
    isElectron && isAnime
      ? getDefaultAnimeSource(true)
      : NON_ANIME_DEFAULT_SOURCE;

  const applyPlayerSourceChange = (
    nextId,
    { persist = false, clearFailover = false } = {},
  ) => {
    if (!nextId) return;
    setShowSourceMenu(false);
    setUseCustomStream(false);
    setNativePlayback(null);
    if (nextId === playerSource && !usingCustomVideo) return;
    if (clearFailover) {
      clearFailoverSource(`movie_${item.id}_${dubMode}`);
    }
    if (persist) {
      saveManualPlayerSource(storage, nextId);
    }
    setPlayerSource(nextId);
    setM3u8Url(null);
    setInterceptedSubs([]);
    resolvedPlayerUrlRef.current = null;
    setResolvedPlayerUrl(null);
    resolvingUrlRef.current = false;
    setResolvingUrl(false);
    setResolveError(null);
  };

  const d = details || item;
  const title =
    (adminOverride?.customTitle || "").trim() ||
    pickPreferredMongolianText(
      adminOverride?.customTitle,
      cachedMeta?.title,
      richMeta?.title,
      d.title,
      d.name,
    );
  const displayPosterPath = adminOverride?.poster_path || d.poster_path;
  const displayBackdropPath = adminOverride?.backdrop_path || d.backdrop_path;
  const year = (d.release_date || "").slice(0, 4);
  const mediaName = `${title}${year ? " (" + year + ")" : ""}`;

  const { watchedSecs, totalSecs, displayPct, progressLabel } = useMemo(() => {
    const saved = getSavedPlaybackTimes(progressKey);
    const watchedSecs = saved.currentTime || 0;
    const totalSecs = saved.duration || (d?.runtime ? d.runtime * 60 : 0);
    const derivedPct =
      watchedSecs > 0 && totalSecs > 0
        ? Math.floor((watchedSecs / totalSecs) * 100)
        : 0;
    const displayPct = pct > 0 ? pct : derivedPct;
    const fmt = (s) => {
      const h = Math.floor(s / 3600);
      const m = Math.floor((s % 3600) / 60);
      const sec = Math.floor(s % 60);
      return h > 0
        ? `${h}:${String(m).padStart(2, "0")}:${String(sec).padStart(2, "0")}`
        : `${m}:${String(sec).padStart(2, "0")}`;
    };
    const progressLabel =
      watchedSecs > 0 && totalSecs > 0
        ? `${fmt(watchedSecs)} / ${fmt(totalSecs)}`
        : watchedSecs > 0
          ? fmt(watchedSecs)
          : displayPct > 0
            ? `${displayPct}%`
            : null;
    return { watchedSecs, totalSecs, displayPct, progressLabel };
  }, [progressKey, pct, d?.runtime]);

  // Read threshold from settings (default 20s), stable across renders
  const [watchedThreshold] = useState(
    () => storage.get("watchedThreshold") ?? 20,
  );

  // Ref to prevent double-marking
  const autoMarkedRef = useRef(false);
  // Tracks last known playback position, used to detect resolution-change resets
  const lastKnownTimeRef = useRef(0);
  // Timestamp until which we ignore reset detection (post-seekback cooldown)
  const seekBackCooldownRef = useRef(0);

  // Throttle localStorage writes for exact playback seconds while keeping pause/seek flushes instant
  const lastSavedTimeRef = useRef({ key: "", sec: -1 });
  const recordPlaybackProgress = useCallback(
    (key, nextPct, ct, dur, { force = false } = {}) => {
      if (!key) return;
      if (Number.isFinite(nextPct) && nextPct >= 0) {
        saveProgressRef.current?.(key, Math.min(100, Math.round(nextPct)));
      }
      const sec = Math.floor(Number(ct) || 0);
      const total = Math.floor(Number(dur) || 0);
      if (
        sec > 0 &&
        (force ||
          lastSavedTimeRef.current.key !== key ||
          Math.abs(sec - lastSavedTimeRef.current.sec) >= 2)
      ) {
        lastSavedTimeRef.current = { key, sec };
        savePlaybackTimes(key, sec, total);
      }
      if (total > 30 && sec > 0) {
        const remaining = total - sec;
        if (
          !autoMarkedRef.current &&
          remaining <= watchedThreshold &&
          remaining >= 0
        ) {
          autoMarkedRef.current = true;
          onMarkWatchedRef.current?.(key);
        }
      }
    },
    [watchedThreshold],
  );

  useEffect(() => {
    if (isManualCustomItem) {
      setDetails(item);
      return;
    }
    let mounted = true;
    tmdbFetch(`/movie/${item.id}`, apiKey)
      .then((d) => {
        if (mounted) setDetails(d);
      })
      .catch(() => {
        if (mounted) setDetails(item);
      });
    return () => {
      mounted = false;
    };
  }, [item.id, apiKey, isManualCustomItem]);

  useEffect(() => {
    if (isManualCustomItem) {
      setRating(
        isAdultCatalogItem(adminOverride || item)
          ? { cert: "18+", minAge: 18 }
          : { cert: null, minAge: null },
      );
      return;
    }
    let mounted = true;
    fetchMovieRating(item.id, apiKey, ratingCountry).then((r) => {
      if (mounted) setRating(r);
    });
    return () => {
      mounted = false;
    };
  }, [item.id, apiKey, ratingCountry, isManualCustomItem, adminOverride]);

  useEffect(() => {
    if (isManualCustomItem) {
      setTrailerKey(null);
      return;
    }
    let mounted = true;
    tmdbFetch(`/movie/${item.id}/videos`, apiKey)
      .then((data) => {
        if (!mounted) return;
        const videos = data.results || [];
        const trailer =
          videos.find((v) => v.type === "Trailer" && v.site === "YouTube") ||
          videos.find((v) => v.site === "YouTube");
        if (trailer) setTrailerKey(trailer.key);
      })
      .catch(() => {});
    return () => {
      mounted = false;
    };
  }, [item.id, apiKey, isManualCustomItem]);

  // Fetch movie collection (sequels/prequels)
  useEffect(() => {
    setCollection(null);
    if (!details?.belongs_to_collection?.id) return;
    let mounted = true;
    tmdbFetch(`/collection/${details.belongs_to_collection.id}`, apiKey)
      .then((data) => {
        if (!mounted) return;
        const parts = (data.parts || [])
          .map((p) => ({ ...p, media_type: "movie" }))
          .sort((a, b) =>
            (a.release_date || "").localeCompare(b.release_date || ""),
          );
        if (parts.length > 1) {
          setCollection({ name: data.name, parts });
        }
      })
      .catch(() => {});
    return () => {
      mounted = false;
    };
  }, [details?.belongs_to_collection?.id, apiKey]);

  // Reset m3u8 URL, subtitle URL and source menu whenever the movie or source changes
  useEffect(() => {
    setM3u8Url(null);
    setInterceptedSubs([]);
    setShowSourceMenu(false);
    setAnilistData(null);
    resolvedPlayerUrlRef.current = null;
    setResolvedPlayerUrl(null);
    resolvingUrlRef.current = false;
    setResolvingUrl(false);
    setResolveError(null);
    setWebviewLoading(true); // instantly blank the player on every source/item switch
  }, [item.id, playerSource, dubMode]);

  // Fetch AniList data + auto-set source for anime/non-anime
  useEffect(() => {
    let mounted = true;
    if (isAnime) {
      const searchTitle =
        details?.original_title ||
        details?.original_name ||
        item.original_title ||
        item.original_name ||
        item.originalTitle ||
        details?.title ||
        item.title ||
        item.name;
      fetchAnilistData(searchTitle, "ANIME", item.id).then(
        (data) => {
          if (mounted && data) setAnilistData(data);
        },
      );
      // Switch to anime source if current source is not an anime source
      // (anime-only tagged sources and anime-capable ones like Vidrift/Vidnest are fine)
      const next = pickAutoPlayerSource({
        isAnime: true,
        currentSource: playerSource,
        savedSource: storage.get("playerSource"),
        isElectronEnv: isElectron,
      });
      if (next) setPlayerSource(next);
    } else {
      // Switch back to non-anime source if current source is anime-only
      const next = pickAutoPlayerSource({
        isAnime: false,
        currentSource: playerSource,
        savedSource: storage.get("playerSource"),
        isElectronEnv: isElectron,
      });
      if (next) setPlayerSource(next);
    }
    return () => {
      mounted = false;
    };
  }, [item.id, isAnime, details?.original_title]);

  // Resolve HiAnime movie URL via main-process IPC (scraping, no CORS)
  useEffect(() => {
    if (!playing) return;
    const epKey = `movie_${item.id}_${dubMode}`;

    // Auto-failover: if a previous attempt taught us HiAnime doesn't have
    // this title, skip straight to the cached fallback source.
    if (sourceIsAsync(playerSource)) {
      const cached = getFailoverSource(epKey);
      if (cached && cached !== playerSource) {
        setM3u8Url(null);
        setInterceptedSubs([]);
        resolvedPlayerUrlRef.current = null;
        setResolvedPlayerUrl(null);
        resolvingUrlRef.current = false;
        setResolvingUrl(false);
        setResolveError(null);
        setPlayerSource(cached);
        return;
      }
    }

    if (!sourceIsAsync(playerSource)) return;
    if (!isElectron || !window.electron?.resolveHiAnime) {
      const next = getNextNonAsyncSource(playerSource) || getDefaultAnimeSource(false);
      if (next && next !== playerSource) {
        setPlayerSource(next);
      }
      return;
    }
    // Use refs as guards
    if (resolvedPlayerUrlRef.current || resolvingUrlRef.current) return;
    resolvingUrlRef.current = true;
    setResolvingUrl(true);
    setResolveError(null);
    const startTime = storage.get("dlTime_" + progressKey) || 0;
    let mounted = true;
    window.electron
      .resolveHiAnime({
        title,
        seasonNumber: 1,
        episodeNumber: 1,
        isMovie: true,
        translationType: dubMode,
      })
      .then((res) => {
        if (!mounted) return;
        if (res?.ok && res.url) {
          clearFailoverSource(epKey);
          if (res.isDirectMp4 !== undefined) {
            const suppressNativeSub = hasMongolSubtitle({
              mediaType: "movie",
              tmdbId: item.id,
            });
            window.electron
              .setPlayerVideo({
                url: res.url,
                referer: res.referer || "https://hianime.at/",
                subtitle: suppressNativeSub ? null : res.subtitle || null,
                startTime,
              })
              .then((r) => {
                if (!mounted) return;
                resolvedPlayerUrlRef.current = r.playerUrl;
                setResolvedPlayerUrl(r.playerUrl);
                setM3u8Url(res.url);
              })
              .catch(() => {
                if (mounted) setResolveError("Failed to start local player");
              });
          } else {
            resolvedPlayerUrlRef.current = res.url;
            setResolvedPlayerUrl(res.url);
          }
        } else {
          // HiAnime doesn't have this title → switch to the next source
          // automatically and remember the choice for next time.
          const next = getNextNonAsyncSource(playerSource);
          if (next) {
            setFailoverSource(epKey, next);
            setM3u8Url(null);
            setInterceptedSubs([]);
            resolvedPlayerUrlRef.current = null;
            setResolvedPlayerUrl(null);
            setResolveError(null);
            setPlayerSource(next);
          } else {
            setResolveError(res?.error || "Movie not found on HiAnime");
          }
        }
      })
      .catch((e) => {
        if (mounted) setResolveError(e.message || "Error");
      })
      .finally(() => {
        if (mounted) {
          resolvingUrlRef.current = false;
          setResolvingUrl(false);
        }
      });
    return () => {
      mounted = false;
    };
  }, [playing, playerSource, dubMode]);

  useEffect(() => {
    if (!window.electron) return;
    const handler = window.electron.onM3u8Found((url) => {
      setM3u8Url((prev) => (prev !== url ? url : prev));
    });
    return () => window.electron.offM3u8Found(handler);
  }, []);

  // Close source dropdown on scroll or click-outside
  useEffect(() => {
    if (!showSourceMenu) return;
    const close = () => setShowSourceMenu(false);
    window.addEventListener("scroll", close, { capture: true, passive: true });
    const handleClick = (e) => {
      if (
        sourceRef.current?.contains(e.target) ||
        e.target.closest(".source-dropdown")
      )
        return;
      close();
    };
    document.addEventListener("mousedown", handleClick);
    return () => {
      window.removeEventListener("scroll", close, { capture: true });
      document.removeEventListener("mousedown", handleClick);
    };
  }, [showSourceMenu]);

  useEffect(() => {
    if (!window.electron) return;
    const handler = window.electron.onSubtitleFound(({ url, lang }) => {
      // Only keep VTT, deduplicate per language (latest wins)
      if (!url || !url.toLowerCase().includes(".vtt")) return;
      setInterceptedSubs((prev) => {
        const filtered = prev.filter((s) => s.lang !== lang);
        return [...filtered, { url, lang: lang || "unknown" }];
      });
    });
    return () => window.electron.offSubtitleFound(handler);
  }, []);

  // Reset auto-mark guard when a new movie loads or watched state resets
  useEffect(() => {
    autoMarkedRef.current = false;
    lastKnownTimeRef.current = 0;
    seekBackCooldownRef.current = 0;
  }, [item.id, isWatched]);

  // Show loader instantly when play starts
  useEffect(() => {
    if (playing) setWebviewLoading(true);
  }, [playing]);

  // Browser iframe safety: reveal the iframe after 3.5s even if a slow sub-resource
  // inside the embed delays the iframe's window.onload event.
  useEffect(() => {
    if (isElectron || !playing || !webviewLoading || sourceIsAsync(playerSource)) return;
    const t = setTimeout(() => setWebviewLoading(false), 3500);
    return () => clearTimeout(t);
  }, [isElectron, playing, webviewLoading, playerSource, item.id]);

  // ── Webview memory cleanup ────────────────────────────────────────────────
  // useLayoutEffect fires synchronously BEFORE React mutates the DOM, so the
  // webview is still attached when we navigate it to about:blank.
  // This lets Chromium unload.
  useLayoutEffect(() => {
    if (playing) return;
    const wv = webviewRef.current;
    if (wv) {
      try {
        wv.src = "about:blank";
      } catch {}
    }
  }, [playing]);

  // On unmount: signal main process to destroy the player WebContents and flush session cache.
  useEffect(() => {
    return () => {
      window.electron?.playerStopped?.();
    };
  }, []);

  // ── Controller support: play/pause, seek, volume, fullscreen ─────────────
  // Only active while the "controller support" setting is on.
  const [gamepadEnabled, setGamepadEnabled] = useState(
    () => storage.get(STORAGE_KEYS.GAMEPAD_ENABLED) !== false, // default on
  );
  useEffect(() => {
    const handler = () =>
      setGamepadEnabled(storage.get(STORAGE_KEYS.GAMEPAD_ENABLED) !== false);
    window.addEventListener("streambert:gamepad-settings-changed", handler);
    return () =>
      window.removeEventListener(
        "streambert:gamepad-settings-changed",
        handler,
      );
  }, []);

  useEffect(() => {
    setPlayerGamepadActive(gamepadEnabled && playing);
    return () => setPlayerGamepadActive(false);
  }, [playing, gamepadEnabled]);

  useEffect(() => {
    const wv = webviewRef.current;
    if (!wv || !playing || !gamepadEnabled || !wv.executeJavaScript) return;

    const inject = () => {
      wv.executeJavaScript(GAMEPAD_PLAYER_SCRIPT).catch(() => {});
    };
    wv.addEventListener?.("dom-ready", inject);
    try {
      inject();
    } catch {}

    // Poll for a B-button "leave the player" request from the guest script.
    const exitPoll = setInterval(async () => {
      try {
        const requested = await wv.executeJavaScript(GAMEPAD_EXIT_CHECK_JS);
        if (requested) {
          wv.executeJavaScript(GAMEPAD_EXIT_RESET_JS).catch(() => {});
          setPlaying(false);
        }
      } catch {}
    }, 250);

    return () => {
      wv.removeEventListener?.("dom-ready", inject);
      clearInterval(exitPoll);
      try {
        wv.executeJavaScript(GAMEPAD_CLEANUP_JS);
      } catch {}
    };
    // playerSource: the webview is remounted when the UA mode changes
  }, [playing, gamepadEnabled, playerSource]);

  // Attach webview load events so we know when the new source has painted
  useEffect(() => {
    if (!playing) return;
    const wv = webviewRef.current;
    if (!wv) return;
    const done = () => setWebviewLoading(false);
    wv.addEventListener?.("did-finish-load", done);
    wv.addEventListener?.("did-fail-load", done);
    wv.addEventListener?.("load", done);
    return () => {
      wv.removeEventListener?.("did-finish-load", done);
      wv.removeEventListener?.("did-fail-load", done);
      wv.removeEventListener?.("load", done);
    };
  }, [playing, playerSource, item.id]);

  // ── Auto-track progress + auto-watched every 5s ──────────────────────────
  useEffect(() => {
    if (!playing || !sourceSupportsProgress(playerSource) || !isElectron) return;
    let interval = null;
    const timer = setTimeout(() => {
      interval = setInterval(async () => {
        try {
          const wv = webviewRef.current;
          if (!wv) return;
          let result;
          // When the pop-out window is open the main webview shows about:blank
          // -> query the pip window's webContents directly.
          if (
            pipWebContentsIdRef.current != null &&
            window.electron?.queryVideoProgress
          ) {
            result = await window.electron.queryVideoProgress(
              pipWebContentsIdRef.current,
            );
          } else if (progressViaFrames && window.electron?.queryVideoProgress) {
            result = await window.electron.queryVideoProgress(
              wv.getWebContentsId(),
            );
          } else {
            result = await wv.executeJavaScript(`
              (() => {
                const v = document.querySelector('video')
                if (!v || !v.duration || v.duration === Infinity || v.paused) return null
                // Re-attach seek tracker if video element was recreated (e.g. quality change)
                if (!v._seekTracked) {
                  v._seekTracked = true
                  v.addEventListener('seeked', () => {
                    v._lastUserSeek = Date.now()
                    v._lastUserSeekTo = v.currentTime
                  })
                }
                return {
                  currentTime: v.currentTime,
                  duration: v.duration,
                  recentUserSeek: v._lastUserSeek ? (Date.now() - v._lastUserSeek < 6000) : false,
                  lastUserSeekTo: v._lastUserSeekTo ?? null,
                }
              })()
            `);
          }
          if (result && result.duration > 0) {
            const ct = result.currentTime;

            // ── Resolution-change reset detection ──────────────────────────
            // Videasy resets to 0 on quality change. We only seek back if:
            // - ct is near zero (≤5s)
            // - we were well into the video (>30s)
            // - the user did NOT manually seek in the last 6s
            const now = Date.now();
            if (
              !sourceSkipsResetGuard(playerSource) &&
              lastKnownTimeRef.current > 30 &&
              ct <= 5 &&
              !result.recentUserSeek
            ) {
              if (now > seekBackCooldownRef.current) {
                // First reset: seek back and start cooldown
                const seekTo = lastKnownTimeRef.current;
                seekBackCooldownRef.current = now + 8000;
                try {
                  await wv.executeJavaScript(`
                    (() => {
                      const v = document.querySelector('video')
                      if (v) v.currentTime = ${seekTo}
                    })()
                  `);
                } catch {}
              }
              // In both cases (first reset or cooldown): skip progress save with wrong position
              return;
            }

            // If user seeked, update ref to their chosen position immediately
            if (result.recentUserSeek && result.lastUserSeekTo !== null) {
              lastKnownTimeRef.current = result.lastUserSeekTo;
            } else {
              lastKnownTimeRef.current = ct;
            }
            const p = Math.floor((ct / result.duration) * 100);
            saveProgressRef.current(progressKey, Math.min(p, 100));
            // Also persist actual seconds & duration so Continue Watching & Downloads show exact resume position
            savePlaybackTimes(progressKey, ct, result.duration);

            // Auto-mark watched when remaining time ≤ threshold
            const remaining = result.duration - ct;
            if (
              !autoMarkedRef.current &&
              remaining <= watchedThreshold &&
              remaining >= 0
            ) {
              autoMarkedRef.current = true;
              onMarkWatchedRef.current?.(progressKey);
            }
          }
        } catch {}
      }, 5000);
    }, 3000);
    return () => {
      clearTimeout(timer);
      clearInterval(interval);
    };
  }, [playing, progressKey, watchedThreshold, playerSource, progressViaFrames]);

  // ── Web browser iframe postMessage progress sync ─────────────────────────
  useEffect(() => {
    if (!playing || isElectron || usingNativeHls) return;
    let knownDuration = d?.runtime ? d.runtime * 60 : 0;
    const handleMessage = (event) => {
      const parsed = parseIframePlayerMessage(event.data);
      if (!parsed) return;
      if (parsed.duration && parsed.duration > 30) {
        knownDuration = parsed.duration;
      }
      if (parsed.currentTime != null && parsed.currentTime > 0 && knownDuration > 30) {
        const nextPct = Math.min(100, Math.round((parsed.currentTime / knownDuration) * 100));
        recordPlaybackProgress(
          progressKey,
          nextPct,
          parsed.currentTime,
          knownDuration,
          { force: parsed.paused === true },
        );
      }
    };
    window.addEventListener("message", handleMessage);
    return () => window.removeEventListener("message", handleMessage);
  }, [playing, usingNativeHls, progressKey, d?.runtime, recordPlaybackProgress]);

  useEffect(() => {
    if (!hasWatchAccess && playing) {
      setPlaying(false);
    }
  }, [hasWatchAccess, playing]);

  const handlePlay = useCallback(() => {
    if (!hasWatchAccess) {
      setPlaying(false);
      if (isAnimePrivateContent) {
        if (!user) onOpenAuth?.("login");
        return;
      }
      onOpenVip?.(isSecretContent ? "secret" : "standard");
      return;
    }
    setM3u8Url(null);
    setInterceptedSubs([]);
    setPlaying(true);
    onHistory({ ...d, media_type: "movie" });
  }, [
    hasWatchAccess,
    isAnimePrivateContent,
    isSecretContent,
    user,
    onOpenAuth,
    onOpenVip,
    d,
    onHistory,
  ]);

  // Electron <webview>: suppress built-in embed/HTML5 subtitles & sync live playback time
  // to MongolSubtitleOverlay across all nested frames.
  useEffect(() => {
    if (!isElectron || !playing || usingNativeHls || pipOpen) return;
    const wv = webviewRef.current;
    if (!wv) return;
    const shouldSuppress = Boolean(hasMnSub && mnSubEnabled);

    let cancelled = false;
    const applySubSuppression = () => {
      if (cancelled || !window.electron?.setWebviewNativeSubtitles) return;
      try {
        const wcId = wv.getWebContentsId?.();
        if (wcId != null) {
          window.electron
            .setWebviewNativeSubtitles(wcId, shouldSuppress)
            .catch(() => {});
        }
      } catch {}
    };

    applySubSuppression();
    wv.addEventListener?.("dom-ready", applySubSuppression);
    wv.addEventListener?.("did-frame-finish-load", applySubSuppression);
    const suppressTimer = shouldSuppress
      ? setInterval(applySubSuppression, 2000)
      : null;

    let syncTimer = null;
    if (hasMnSub && window.electron?.queryVideoPlayback) {
      let inflight = false;
      syncTimer = setInterval(async () => {
        if (cancelled || inflight) return;
        inflight = true;
        try {
          const wcId = wv.getWebContentsId?.();
          if (wcId != null) {
            const state = await window.electron.queryVideoPlayback(wcId);
            if (!cancelled && state && state.duration > 0) {
              setNativePlayback({
                active: true,
                currentTime: state.currentTime || 0,
                duration: state.duration,
                paused: Boolean(state.paused),
              });
            }
          }
        } catch {
        } finally {
          inflight = false;
        }
      }, 250);
    }

    return () => {
      cancelled = true;
      wv.removeEventListener?.("dom-ready", applySubSuppression);
      wv.removeEventListener?.("did-frame-finish-load", applySubSuppression);
      if (suppressTimer) clearInterval(suppressTimer);
      if (syncTimer) clearInterval(syncTimer);
      setNativePlayback(null);
    };
  }, [
    isElectron,
    playing,
    usingNativeHls,
    pipOpen,
    hasMnSub,
    mnSubEnabled,
    playerSource,
    item.id,
  ]);

  // Intercept fullscreen requests from embedded Electron <webview> players
  // so .player-wrap--fullscreen keeps Mongolian subtitles above the guest frame.
  useEffect(() => {
    if (!playing) return;
    const enterH = window.electron?.onWebviewEnterFullscreen?.(() => {
      setPlayerFullscreen(true);
      document.documentElement.setAttribute("data-player-fullscreen", "1");
    });
    const leaveH = window.electron?.onWebviewLeaveFullscreen?.(() => {
      setPlayerFullscreen(false);
      document.documentElement.removeAttribute("data-player-fullscreen");
      if (document.fullscreenElement) document.exitFullscreen?.();
    });
    return () => {
      if (enterH) window.electron?.offWebviewEnterFullscreen?.(enterH);
      if (leaveH) window.electron?.offWebviewLeaveFullscreen?.(leaveH);
      document.documentElement.removeAttribute("data-player-fullscreen");
    };
  }, [playing, playerSource]);

  // ── PiP pop-out: navigate main webview away so only one stream is active ──
  useEffect(() => {
    if (!playing) return;
    const openH = window.electron?.onPipOpened?.(async () => {
      setPipOpen(true);
      pipWebContentsIdRef.current =
        (await window.electron.getPipWebContentsId?.()) ?? null;
    });
    const closeH = window.electron?.onPipClosed?.(() => {
      pipUrlRef.current = null;
      pipWebContentsIdRef.current = null;
      setPipOpen(false);
    });
    return () => {
      if (openH) window.electron?.offPipOpened?.(openH);
      if (closeH) window.electron?.offPipClosed?.(closeH);
    };
  }, [playing]);

  const handleSetDownloaderFolder = useCallback((folder) => {
    setDownloaderFolder(folder);
    storage.set("downloaderFolder", folder);
  }, []);

  // Automatically translate movie overview & title to Mongolian when Gemini keys exist
  useEffect(() => {
    if (!item.id) return;
    const currentMnTitle = pickPreferredMongolianText(
      adminOverride?.customTitle,
      cachedMeta?.title,
    );
    const currentMnOverview = pickPreferredMongolianText(
      adminOverride?.customOverview,
      cachedMeta?.overview,
    );
    if (
      isTranslatedCyrillicValue(currentMnTitle) &&
      hasCyrillicText(currentMnOverview)
    ) {
      return;
    }
    const rawOverview =
      (isAnime && anilistData?.description
        ? cleanAnilistDescription(anilistData.description)
        : details?.overview || d.overview) || "";
    const rawTitle =
      details?.title ||
      details?.name ||
      d.originalTitle ||
      d.title ||
      d.name ||
      "";
    if (!rawOverview && !rawTitle) return;

    let cancelled = false;
    ensureMediaMetadataTranslated({
      tmdbId: item.id,
      mediaType: "movie",
      title: rawTitle,
      overview: rawOverview,
      tmdbApiKey: apiKey,
    })
      .then((res) => {
        if (cancelled || !res) return;
        setCachedMeta((prev) =>
          prev?.title === res.title && prev?.overview === res.overview
            ? prev
            : res,
        );
        setAdminOverride(getAdminItem("movie", item.id));
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [
    item.id,
    adminOverride?.customTitle,
    adminOverride?.customOverview,
    cachedMeta?.title,
    cachedMeta?.overview,
    isAnime,
    anilistData?.description,
    details?.overview,
    details?.title,
    details?.name,
    d.overview,
    d.originalTitle,
    d.title,
    d.name,
    apiKey,
  ]);

  const handleTranslateMovieNow = useCallback(() => {
    if (!hasAnyGeminiKey()) {
      setShowAiKeyPanel(true);
      setAiStatusMsg(
        "⚠ Эхлээд Gemini API түлхүүрээ оруулаад 'Нэмэх & Хадгалах' дарна уу.",
      );
      return;
    }
    const rawOverview =
      (isAnime && anilistData?.description
        ? cleanAnilistDescription(anilistData.description)
        : details?.overview || d.overview) || "";
    const rawTitle =
      details?.title ||
      details?.name ||
      d.originalTitle ||
      d.title ||
      d.name ||
      "";

    setAiStatusMsg("");
    void startAiSubtitleJob({
      item: {
        ...d,
        id: item.id,
        media_type: "movie",
        title: rawTitle,
        name: rawTitle,
        overview: rawOverview,
      },
      mediaType: "movie",
      tmdbId: item.id,
      title: rawTitle,
      overview: rawOverview,
      tmdbApiKey: apiKey,
      autoTranslateMeta: false,
      autoTranslateMainMeta: true,
      forceMeta: false,
      force: true,
      queueIfBusy: true,
      onMetadataTranslated: (meta) => {
        if (meta) {
          setCachedMeta(meta);
          setAdminOverride(getAdminItem("movie", item.id));
        }
      },
      onTargetComplete: () => {
        setHasMnSub(hasMongolSubtitle({ mediaType: "movie", tmdbId: item.id }));
      },
    })
      .then((res) => {
        setHasMnSub(hasMongolSubtitle({ mediaType: "movie", tmdbId: item.id }));
        if (res?.queued) {
          setAiStatusMsg(
            "🕒 Энэ киног дараалалд нэмлээ — одоо явж буй ажил дуусмагц автоматаар эхэлнэ.",
          );
        } else if (res?.failedList?.length > 0 && res.completedCount === 0) {
          const subErr =
            res.failedList[0]?.error || "Эх хадмал олдсонгүй эсвэл алдаа гарлаа";
          setAiStatusMsg(`⚠ Хадмал орсонгүй: ${subErr}`);
        } else if (res?.completedCount > 0) {
          setAiStatusMsg(
            "✓ Монгол хадмал (.SRT) болон нэр, тайлбар амжилттай орчуулагдлаа!",
          );
        }
      })
      .catch((err) => {
        if (!/зогсоо/i.test(String(err?.message || ""))) {
          setAiStatusMsg(
            `❌ Орчуулгын алдаа: ${err?.message || "Орчуулга амжилтгүй"}`,
          );
        }
      });
  }, [
    item.id,
    isAnime,
    anilistData?.description,
    details?.overview,
    details?.title,
    details?.name,
    d,
    apiKey,
  ]);

  const handleQuickAddMovieToSite = useCallback(() => {
    const baseItem = {
      ...d,
      id: item.id,
      media_type: "movie",
      originalPosterPath: d.poster_path || null,
      originalBackdropPath: d.backdrop_path || null,
    };
    addOrUpdateAdminItem(baseItem, {
      categories:
        adminOverride?.categories?.length
          ? adminOverride.categories
          : guessDefaultAdminCategories(d, "movie"),
      isHero: Boolean(adminOverride?.isHero),
      customTitle: adminOverride?.customTitle || cachedMeta?.title || "",
      customOverview:
        adminOverride?.customOverview || cachedMeta?.overview || "",
      customVideoUrl: adminOverride?.customVideoUrl || "",
      posterPath: adminOverride?.poster_path || d.poster_path || "",
      backdropPath: adminOverride?.backdrop_path || d.backdrop_path || "",
    });
    setAdminOverride(getAdminItem("movie", item.id));
    enqueueMediaAutoTranslateJob({
      item: {
        ...baseItem,
        title: d.title || d.name || "",
        originalTitle: d.original_title || d.original_name || "",
      },
      tmdbId: item.id,
      mediaType: "movie",
      tmdbApiKey: apiKey,
      translateMetadata: true,
      translateSubtitles: true,
      localizePoster: false,
    });
    setAiStatusMsg(
      "✓ Энэ кино сайтад нэмэгдлээ — AI бүх нэр, тайлбар, жүжигчид болон хадмалыг Монгол болгож байна!",
    );
  }, [d, item.id, adminOverride, cachedMeta, apiKey]);

  // Prefer Admin Mongolian override, then AI cached Mongolian metadata, then AniList metadata
  const displayOverview =
    (adminOverride?.customOverview || "").trim() ||
    pickPreferredMongolianText(
      adminOverride?.customOverview,
      cachedMeta?.overview,
      richMeta?.overview,
    ) ||
    (isAnime && anilistData?.description
      ? cleanAnilistDescription(anilistData.description)
      : d.overview);
  const castAdminStats = useMemo(() => {
    const topCast = (credits?.cast || []).slice(0, 20);
    const translated = topCast.filter((p) =>
      Boolean((richMeta?.cast?.[String(p.id)]?.name || "").trim()),
    ).length;
    return { total: topCast.length, translated };
  }, [credits?.cast, richMeta?.cast]);
  const displayScore =
    isAnime && anilistData?.averageScore
      ? (anilistData.averageScore / 10).toFixed(1)
      : d.vote_average > 0
        ? d.vote_average.toFixed(1)
        : null;
  const rawDisplayGenres =
    isAnime && anilistData?.genres?.length
      ? anilistData.genres.map((g, i) => ({ id: i, name: g }))
      : d.genres || [];
  const displayGenres = useMemo(
    () =>
      rawDisplayGenres.map((g) => ({
        ...g,
        name: translateGenreToMongolian(g.name || g, richMeta?.genres),
      })),
    [rawDisplayGenres, richMeta?.genres],
  );

  // Unreleased detection
  const isUnreleased = useMemo(() => {
    if (!d.release_date) return false;
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    return new Date(d.release_date) > today;
  }, [d.release_date]);

  const visibleCollectionParts = useMemo(() => {
    if (!collection?.parts?.length) return [];
    const added = filterItemsToAdminCatalog(collection.parts, adminCatalog);
    return added.length > 1 ? added : [];
  }, [collection, adminCatalog]);

  // Check if this movie is already downloaded or currently downloading
  const movieDownload = (downloads || []).find(
    (dl) =>
      dl.mediaType === "movie" &&
      (dl.tmdbId === item.id || dl.mediaId === item.id) &&
      (dl.status === "completed" ||
        dl.status === "local" ||
        dl.status === "downloading"),
  );

  const isMovieAiRunning =
    Boolean(aiJobState?.running) &&
    Number(aiJobState?.tmdbId) === Number(item.id) &&
    aiJobState?.mediaType === "movie";
  const isMovieAiQueued = Boolean(
    Array.isArray(aiJobState?.queuedJobs) &&
      aiJobState.queuedJobs.some(
        (q) =>
          Number(q.tmdbId) === Number(item.id) && q.mediaType === "movie",
      ),
  );
  const movieEpisodeThumb = displayBackdropPath || displayPosterPath;

  return (
    <div className="fade-in">
      <div className="detail-hero">
        <div
          className="detail-bg"
          style={{
            backgroundImage: `url(${imgUrl(displayBackdropPath, "w1280")})`,
          }}
        />
        <div className="detail-gradient" />
        <div className="detail-content">
          <div className="detail-poster" style={{ position: "relative" }}>
            {displayPosterPath ? (
              <img src={imgUrl(displayPosterPath)} alt={title} loading="lazy" />
            ) : (
              <div
                style={{
                  width: "100%",
                  height: "100%",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  color: "var(--text3)",
                }}
              >
                <FilmIcon />
              </div>
            )}
            {isWatched && (
              <div className="detail-watched-badge">
                <WatchedIcon size={36} />
              </div>
            )}
          </div>
          <div className="detail-info">
            <div className="detail-type">
              {isAnime ? "Анимэ кино" : "Кино"}
            </div>
            <div className="detail-title">{title}</div>
            {richMeta?.tagline && (
              <div
                style={{
                  fontSize: 13,
                  color: "var(--text2)",
                  fontStyle: "italic",
                  marginBottom: 8,
                }}
              >
                «{richMeta.tagline}»
              </div>
            )}
            <div className="genres">
              {displayGenres.map((g) => (
                <span key={g.id} className="genre-tag">
                  {g.name}
                </span>
              ))}
            </div>
            <div className="detail-meta">
              {displayScore && (
                <span className="detail-rating">
                  <StarIcon /> {displayScore}
                </span>
              )}
              {year && <span>{year}</span>}
              {d.runtime && <span>{d.runtime} мин</span>}
              {d.original_language && (
                <span>
                  {translateLanguageCodeToMongolian(d.original_language)}
                </span>
              )}
            </div>
            {rating.cert && (
              <div
                className={`age-rating-pill${restricted ? " age-rating-pill--restricted" : ""}`}
              >
                {restricted ? (
                  <RatingLockIcon size={13} />
                ) : (
                  <RatingShieldIcon size={13} />
                )}
                <span className="age-rating-pill-cert">{rating.cert}</span>
                {restricted && (
                  <span className="age-rating-pill-label">
                    Таны насны хязгаарын тохиргоонд тохирохгүй
                  </span>
                )}
              </div>
            )}
            {displayOverview && (
              <div className="detail-overview-wrap">
                <p
                  className={`detail-overview${overviewExpanded ? " expanded" : ""}`}
                >
                  {displayOverview}
                </p>
                {displayOverview.length > 140 && (
                  <button
                    type="button"
                    className="detail-overview-toggle"
                    onClick={() => setOverviewExpanded((v) => !v)}
                  >
                    {overviewExpanded ? "Хураангуй ▴" : "Дэлгэрэнгүй ▾"}
                  </button>
                )}
              </div>
            )}
            {!isWatched && displayPct > 0 && (
              <div className="progress-bar-row" style={{ marginBottom: 12 }}>
                <div className="progress-bar-outer">
                  <div
                    className="progress-bar-fill"
                    style={{ width: `${Math.min(displayPct, 100)}%` }}
                  />
                </div>
                <span style={{ fontSize: 12, color: "var(--text3)" }}>
                  {progressLabel}
                </span>
              </div>
            )}
            <div className="detail-actions">
              {isUnreleased ? (
                <button
                  className="btn btn-primary btn-restricted"
                  disabled
                  title="Энэ кино хараахан нээлтээ хийгээгүй байна"
                >
                  🔒 Тун удахгүй
                </button>
              ) : restricted ? (
                <button
                  className="btn btn-primary btn-restricted"
                  disabled
                  title="Насны хязгаарлалттай"
                >
                  🔒 Хязгаарлагдсан
                </button>
              ) : !hasWatchAccess ? (
                isAnimePrivateContent ? (
                  <button
                    className="btn btn-secondary"
                    onClick={() => (user ? onBack?.() : onOpenAuth?.("login"))}
                  >
                    🔒 {user ? "Зөвхөн эрхтэй хэрэглэгчид" : "Нэвтэрч шалгах"}
                  </button>
                ) : (
                  <button
                    className="btn btn-primary"
                    onClick={() => onOpenVip?.(isSecretContent ? "secret" : "standard")}
                    style={
                      isSecretContent
                        ? {
                            background:
                              "linear-gradient(135deg, #f43f5e 0%, #be123c 100%)",
                            border: "none",
                          }
                        : undefined
                    }
                  >
                    {isSecretContent
                      ? "🔥 Secret Эрхээр Үзэх"
                      : "👑 VIP Эрхээр Үзэх"}
                  </button>
                )
              ) : (
                <button className="btn btn-primary" onClick={handlePlay}>
                  <PlayIcon /> {playing ? "Дахин эхлүүлэх" : "Тоглуулах"}
                </button>
              )}
              {trailerKey &&
                (restricted ? (
                  <button
                    className="btn btn-secondary btn-restricted"
                    disabled
                    title="Насны хязгаарлалттай"
                  >
                    🔒 Трейлер
                  </button>
                ) : (
                  <button
                    className="btn btn-secondary"
                    onClick={() => setShowTrailer(true)}
                  >
                    <TrailerIcon /> Трейлер
                  </button>
                ))}
              <button
                className="btn btn-secondary"
                onClick={() => setShowCast(true)}
              >
                <CastIcon /> Жүжигчид
              </button>
              <button className="btn btn-secondary" onClick={onSave}>
                {isSaved ? <BookmarkFillIcon /> : <BookmarkIcon />}
                {isSaved ? "Хадгалсан" : "Хадгалах"}
              </button>
              {isAdmin && (
                <>
                  {!adminOverride && (
                    <button
                      className="btn btn-primary"
                      onClick={handleQuickAddMovieToSite}
                      style={{
                        background: "linear-gradient(135deg, #10b981, #059669)",
                        border: "none",
                      }}
                      title="Энэ киног 1 даралтаар сайтын жагсаалтад шууд нэмэх"
                    >
                      ➕ Сайтад шууд нэмэх
                    </button>
                  )}
                  <button
                    className="btn btn-secondary"
                    onClick={() => openAdminStudio("general")}
                    style={{
                      background: adminOverride
                        ? "rgba(72,199,116,0.18)"
                        : "rgba(245,197,24,0.16)",
                      borderColor: adminOverride
                        ? "rgba(72,199,116,0.5)"
                        : "rgba(245,197,24,0.45)",
                      color: adminOverride ? "#6ee7b7" : "#fde047",
                    }}
                    title="Киног сайтад нэмэх, ангилал, баннер, постер, хадмал, видео линк тохируулах"
                  >
                    {adminOverride
                      ? "✓ Сайтад орсон (Админ засах)"
                      : "⚙️ Админ тохируулж нэмэх"}
                  </button>
                  <button
                    className="btn btn-secondary"
                    onClick={handleTranslateMovieNow}
                    disabled={
                      isMovieAiRunning || isMovieAiQueued || translatingMeta
                    }
                    style={{
                      background: hasMnSub
                        ? "rgba(70,211,105,0.16)"
                        : "rgba(96,165,250,0.16)",
                      borderColor: hasMnSub
                        ? "rgba(70,211,105,0.45)"
                        : "rgba(96,165,250,0.45)",
                      color: hasMnSub ? "#6ee7b7" : "#93c5fd",
                    }}
                    title="Энэ киноны тайлбар болон .SRT хадмалыг Gemini AI-аар монгол хэл рүү орчуулах"
                  >
                    {isMovieAiRunning
                      ? `⏳ ${getAiJobPercent(aiJobState)}% • ${aiJobState.startedAt ? `[${formatElapsedDuration(aiJobElapsedMs)}] ` : ""}${aiJobState.progress?.stage || "AI Хадмал орчуулж байна..."}`
                      : isMovieAiQueued
                        ? "🕒 Дараалалд хүлээж байна"
                        : translatingMeta
                          ? "⏳ Тайлбар орчуулж байна..."
                          : hasMnSub
                            ? "✓ МН Хадмал бэлэн (Шинэчлэх)"
                            : "🤖 AI Монгол хадмал & тайлбар"}
                  </button>
                  <button
                    className="btn btn-ghost"
                    onClick={() => setShowAiKeyPanel((v) => !v)}
                    title="Gemini AI API түлхүүрийн сан удирдах"
                    style={{
                      borderColor: showAiKeyPanel
                        ? "rgba(96,165,250,0.5)"
                        : undefined,
                    }}
                  >
                    🔑 AI Түлхүүр
                  </button>
                </>
              )}
              {!isUnreleased &&
                (isWatched ? (
                  <button
                    className="btn btn-ghost watched-btn"
                    onClick={() => onMarkUnwatched?.(progressKey)}
                  >
                    <WatchedIcon size={16} /> Үзсэн
                  </button>
                ) : (
                  <>
                    <button
                      className="btn btn-ghost"
                      onClick={() => onMarkWatched?.(progressKey)}
                    >
                      ✓ Үзсэнээр тэмдэглэх
                    </button>
                    {hasProgress && (
                      <button
                        className="btn btn-ghost"
                        style={{ fontSize: 13 }}
                        onClick={() => {
                          saveProgress(progressKey, 0);
                          clearPlaybackTimes(progressKey);
                        }}
                      >
                        ⊘ Эхлээгүй болгох
                      </button>
                    )}
                  </>
                ))}
              <button className="btn btn-ghost" onClick={onBack}>
                <BackIcon /> Буцах
              </button>
            </div>
            {isAdmin && (
              <AdminQuickStrip
                mediaType="movie"
                inCatalog={Boolean(adminOverride)}
                isHidden={isCatalogItemHidden(adminOverride)}
                onToggleVisibility={(nextHidden) => {
                  setAdminItemSiteVisibility("movie", item.id, !nextHidden);
                  setAdminOverride(getAdminItem("movie", item.id));
                  setAiStatusMsg(
                    nextHidden
                      ? "🙈 Энэ кино сайтаас нуугдлаа (зөвхөн админ харна)"
                      : "👁 Энэ кино сайт дээр шууд харагддаг боллоо!",
                  );
                }}
                hasMnTitle={Boolean(
                  (adminOverride?.customTitle || "").trim() ||
                    isTranslatedCyrillicValue(cachedMeta?.title) ||
                    isTranslatedCyrillicValue(richMeta?.title),
                )}
                hasMnOverview={Boolean(
                  (adminOverride?.customOverview || "").trim() ||
                    hasCyrillicText(cachedMeta?.overview) ||
                    hasCyrillicText(richMeta?.overview),
                )}
                hasMnSub={hasMnSub}
                hasCustomVideo={Boolean(customVideoUrl)}
                castTranslatedCount={castAdminStats.translated}
                castTotalCount={castAdminStats.total}
                hasCustomImages={Boolean(
                  adminOverride?.poster_path || adminOverride?.backdrop_path,
                )}
                onOpenTab={openAdminStudio}
              />
            )}
            {isAdmin && adminOverride && isCatalogItemHidden(adminOverride) && (
              <div
                style={{
                  marginTop: 10,
                  padding: "9px 13px",
                  borderRadius: 9,
                  background: "rgba(245, 158, 11, 0.14)",
                  border: "1px solid rgba(245, 158, 11, 0.45)",
                  color: "#fde68a",
                  fontSize: 12.5,
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: 10,
                  flexWrap: "wrap",
                  maxWidth: 680,
                }}
              >
                <span>
                  🙈 <b>Нуусан (Ноорог):</b> Энэ кино одоогоор энгийн хэрэглэгчдэд сайт дээр харагдахгүй байна.
                </span>
                <button
                  type="button"
                  className="btn btn-primary"
                  style={{
                    padding: "4px 11px",
                    fontSize: 11.5,
                    background: "linear-gradient(135deg, #10b981, #059669)",
                    border: "none",
                  }}
                  onClick={() => {
                    setAdminItemSiteVisibility("movie", item.id, true);
                    setAdminOverride(getAdminItem("movie", item.id));
                    setAiStatusMsg("👁 Энэ кино сайт дээр шууд харагддаг боллоо!");
                  }}
                >
                  👁 Сайтад гаргах
                </button>
              </div>
            )}
            {isAdmin && (
              <AiInlineJobStatusCard
                job={aiJobState}
                elapsedMs={aiJobElapsedMs}
                tmdbId={item.id}
                mediaType="movie"
                queuedMatches={(aiJobState?.queuedJobs || []).filter(
                  (q) =>
                    Number(q.tmdbId) === Number(item.id) &&
                    q.mediaType === "movie",
                )}
                style={{ maxWidth: 680 }}
              />
            )}
            {isAdmin && aiStatusMsg && (
              <div
                style={{
                  marginTop: 10,
                  fontSize: 12.5,
                  color: String(aiStatusMsg || "").startsWith("❌")
                    ? "#fca5a5"
                    : "#93c5fd",
                  background: "rgba(15,23,42,0.75)",
                  border: "1px solid rgba(96,165,250,0.3)",
                  borderRadius: 8,
                  padding: "7px 12px",
                  maxWidth: 680,
                }}
              >
                {aiStatusMsg}
              </div>
            )}
            {isAdmin && showAiKeyPanel && (
              <div style={{ marginTop: 12, maxWidth: 740 }}>
                <GeminiKeyManagerPanel
                  compact
                  onShowToast={(msg) => setAiStatusMsg(msg)}
                />
              </div>
            )}
            {isAdmin && showAdminEditModal && (
              <AdminQuickManageModal
                item={{ ...d, id: item.id, media_type: "movie" }}
                mediaType="movie"
                apiKey={apiKey}
                initialTab={adminModalTab}
                tmdbDetails={d}
                credits={credits}
                onClose={() => setShowAdminEditModal(false)}
                onSaved={() => {
                  setAdminOverride(getAdminItem("movie", item.id));
                  setCachedMeta(getCachedMediaMetadata("movie", item.id));
                  setEpTranslations(getCachedEpisodeTranslations(item.id));
                  setHasMnSub(
                    hasMongolSubtitle({ mediaType: "movie", tmdbId: item.id }),
                  );
                }}
                onShowToast={(msg) => setAiStatusMsg(msg)}
              />
            )}
          </div>
        </div>
      </div>

      {!hasWatchAccess && !restricted && !isUnreleased && (
        <div className="section">
          <div
            className={`vip-player-gate${isSecretContent ? " vip-player-gate--secret" : ""}`}
          >
            <div className="vip-player-gate-icon">
              {isAnimePrivateContent ? "🔒" : isSecretContent ? "🔥" : "👑"}
            </div>
            <div className="vip-player-gate-title">
              {isAnimePrivateContent
                ? "Хандах эрх шаардлагатай"
                : isSecretContent
                  ? "Secret (18+) Эрхтэй Хэрэглэгчид Үзэх Боломжтой"
                  : "VIP Эрхтэй Хэрэглэгчид Үзэх Боломжтой"}
            </div>
            <div className="vip-player-gate-desc">
              {isAnimePrivateContent
                ? "Энэ контентыг зөвхөн админаас тусгай эрх олгосон хэрэглэгчид үзэх боломжтой."
                : isSecretContent
                  ? isHentaiOnlyMode()
                    ? "Бүх Хентай (18+) контентуудыг өндөр чанартай, монгол хадмалтайгаар шууд үзэхийн тулд Secret багц идэвхжүүлнэ үү."
                    : isVip
                      ? "18+ Порн болон Хентай контентуудыг үзэхийн тулд тусдаа Secret багц шаардлагатай (Энгийн VIP багцад багтахгүй)."
                      : "18+ Порн болон Хентай контентуудыг өндөр чанартай, монгол хадмалтайгаар шууд үзэхийн тулд Secret багц идэвхжүүлнэ үү."
                  : "Кино болон олон ангит драмуудыг өндөр чанартай, монгол хадмалтайгаар шууд үзэхийн тулд VIP эрх идэвхжүүлнэ үү."}
            </div>
            <div className="vip-player-gate-actions">
              {!isAnimePrivateContent ? (
                <button
                  className="btn btn-primary"
                  onClick={() =>
                    onOpenVip?.(isSecretContent ? "secret" : "standard")
                  }
                  style={
                    isSecretContent
                      ? {
                          background:
                            "linear-gradient(135deg, #f43f5e 0%, #be123c 100%)",
                          border: "none",
                        }
                      : undefined
                  }
                >
                  {isSecretContent ? "🔥 Secret Багц Авах" : "👑 VIP Эрх Авах"}
                </button>
              ) : (
                <button className="btn btn-secondary" onClick={() => onBack?.()}>
                  Нүүр хуудас руу буцах
                </button>
              )}
              {!user && (
                <button
                  className="btn btn-secondary"
                  onClick={() => onOpenAuth?.("login")}
                >
                  Нэвтрэх / Бүртгүүлэх
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {hasWatchAccess && playing && !restricted && !isUnreleased && (
        <div className="section player-section">
          <div className="player-shell">
          <WebAdBlockBanner
            isElectron={isElectron}
            usingNativeHls={usingNativeHls}
            sandboxActive={Boolean(iframeSandbox)}
            onDisableSandbox={disableSandboxQuick}
            onOpenGuide={() => {
              setShowSourceMenu(false);
              setShowBlockedModal(true);
            }}
          />
          <div className="player-stage">
            <div ref={setSubDockEl} className="mn-sub-top-dock-host" />
            <div
              className={`player-wrap${playerFullscreen ? " player-wrap--fullscreen" : ""}`}
              ref={playerWrapRef}
            >
            {/* Universal source-loading overlay, shown instantly on every source/item switch */}
            {webviewLoading && !resolveError && !usingNativeHls && (
              <div
                style={{
                  position: "absolute",
                  inset: 0,
                  zIndex: 10,
                  display: "flex",
                  flexDirection: "column",
                  alignItems: "center",
                  justifyContent: "center",
                  background: "rgba(0,0,0,0.92)",
                  gap: 14,
                  borderRadius: "inherit",
                }}
              >
                {sourceIsAsync(playerSource) ? (
                  <HiAnimeLoader
                    what="movie"
                    playerStarting={!resolvingUrl && !!resolvedPlayerUrl}
                  />
                ) : (
                  <>
                    <div className="spinner" />
                    <span style={{ fontSize: 14, color: "var(--text2)" }}>
                      {`${PLAYER_SOURCES.find((s) => s.id === playerSource)?.label ?? "Сервер"} ачааллаж байна…`}
                    </span>
                    <SlowServerHint
                      loading={webviewLoading}
                      sourceLabel={getPlayerSourceLabel(playerSource)}
                      onSwitchNext={() => {
                        const next = getNextNonAsyncSource(playerSource);
                        if (next && next !== playerSource) {
                          applyPlayerSourceChange(next);
                        }
                      }}
                    />
                  </>
                )}
              </div>
            )}
            {/* HiAnime: error if lookup failed */}
            {sourceIsAsync(playerSource) && resolveError && !resolvingUrl && (
              <div
                style={{
                  position: "absolute",
                  inset: 0,
                  zIndex: 10,
                  display: "flex",
                  flexDirection: "column",
                  alignItems: "center",
                  justifyContent: "center",
                  background: "rgba(0,0,0,0.85)",
                  gap: 10,
                  borderRadius: "inherit",
                }}
              >
                <span style={{ fontSize: 28 }}>⚠️</span>
                <span style={{ fontSize: 14, color: "var(--text2)" }}>
                  HiAnime дээр энэ кино олдсонгүй
                </span>
                <span style={{ fontSize: 12, color: "var(--text3)" }}>
                  {resolveError}
                </span>
                <span style={{ fontSize: 12, color: "var(--text3)" }}>
                  Өөр тоглуулагч эх сурвалж эсвэл sub/dub горим сольж үзнэ үү.
                </span>
              </div>
            )}
            {/* ID conversion failed (sources that need an IMDb / Kinopoisk ID) */}
            {srcId.error && (
              <div
                style={{
                  position: "absolute",
                  inset: 0,
                  zIndex: 11,
                  display: "flex",
                  flexDirection: "column",
                  alignItems: "center",
                  justifyContent: "center",
                  background: "rgba(0,0,0,0.85)",
                  gap: 10,
                  borderRadius: "inherit",
                }}
              >
                <span style={{ fontSize: 28 }}>⚠️</span>
                <span style={{ fontSize: 14, color: "var(--text2)" }}>
                  Энэ киноны {srcId.idLabel} таних дугаарыг олж чадсангүй
                </span>
                <span style={{ fontSize: 12, color: "var(--text3)" }}>
                  {srcId.error}. Өөр эх сурвалж сонгоно уу.
                </span>
              </div>
            )}
            {/* Pop-out active: main stream is paused, pop-out has the real player */}
            {pipOpen && (
              <div
                style={{
                  position: "absolute",
                  inset: 0,
                  zIndex: 20,
                  display: "flex",
                  flexDirection: "column",
                  alignItems: "center",
                  justifyContent: "center",
                  background: "rgba(0,0,0,0.92)",
                  gap: 16,
                  borderRadius: "inherit",
                }}
              >
                <PopOutIcon size={36} />
                <span
                  style={{
                    fontSize: 15,
                    color: "var(--text1)",
                    fontWeight: 600,
                  }}
                >
                  Тусдаа цонхоор тоглуулж байна
                </span>
                <span
                  style={{
                    fontSize: 12,
                    color: "var(--text2)",
                    textAlign: "center",
                    maxWidth: 260,
                  }}
                >
                  Жижиг цонхыг хаахад тоглуулагч энд дахин ачааллагдана.
                </span>
                <button
                  className="player-overlay-btn"
                  onClick={() => window.electron?.closePipWindow?.()}
                  style={{ marginTop: 4 }}
                >
                  Жижиг цонхыг хааж буцах
                </button>
              </div>
            )}
            {usingNativeHls ? (
              <NativeHlsPlayer
                key={customVideoUrl}
                src={customVideoUrl}
                poster={imgUrl(displayBackdropPath || displayPosterPath, "w1280")}
                initialPct={pct}
                initialTime={watchedSecs}
                subKey={`movie_${item.id}`}
                subEnabled={Boolean(hasMnSub && mnSubEnabled)}
                suppressNativeSubtitles={hasMnSub && mnSubEnabled}
                playerWrapRef={playerWrapRef}
                setPlayerFullscreen={setPlayerFullscreen}
                onProgress={(nextPct, ct, dur, opts) =>
                  recordPlaybackProgress(progressKey, nextPct, ct, dur, opts)
                }
                onEnded={() => onMarkWatchedRef.current?.(progressKey)}
                onPlaybackSync={setNativePlayback}
                onReady={() => setWebviewLoading(false)}
                onFallbackToServer={() => {
                  setUseCustomStream(false);
                  setNativePlayback(null);
                }}
              />
            ) : isElectron ? (
              <webview
                ref={webviewRef}
                key={sourceUsesCleanUa(playerSource) ? "ua-clean" : "ua-default"}
                useragent={
                  sourceUsesCleanUa(playerSource) ? CLEAN_USER_AGENT : undefined
                }
                src={
                  pipOpen
                    ? "about:blank"
                    : usingCustomVideo
                      ? customVideoUrl
                      : sourceIsAsync(playerSource)
                        ? resolvedPlayerUrl || "about:blank"
                        : playerDirectUrl || "about:blank"
                }
                partition="persist:player"
                allowpopups="false"
                style={{
                  position: "absolute",
                  inset: 0,
                  width: "100%",
                  height: "100%",
                  border: "none",
                  visibility:
                    webviewLoading ||
                    (sourceIsAsync(playerSource) && !resolvedPlayerUrl && !usingCustomVideo)
                      ? "hidden"
                      : "visible",
                }}
              />
            ) : (
              <iframe
                ref={webviewRef}
                key={`${playerSource}-${usingCustomVideo ? `custom-${customVideoUrl}` : "src"}-${iframeSandbox ? "sb" : "nosb"}`}
                src={
                  pipOpen
                    ? "about:blank"
                    : usingCustomVideo
                      ? customVideoUrl
                      : sourceIsAsync(playerSource)
                        ? resolvedPlayerUrl || "about:blank"
                        : playerDirectUrl || "about:blank"
                }
                sandbox={iframeSandbox}
                allow="autoplay; fullscreen; picture-in-picture; encrypted-media"
                allowFullScreen
                referrerPolicy="strict-origin-when-cross-origin"
                style={{
                  position: "absolute",
                  inset: 0,
                  width: "100%",
                  height: "100%",
                  border: "none",
                  background: "#000",
                  visibility:
                    webviewLoading ||
                    (sourceIsAsync(playerSource) && !resolvedPlayerUrl && !usingCustomVideo)
                      ? "hidden"
                      : "visible",
                }}
                onLoad={(e) => {
                  const loadedSrc = e.currentTarget?.getAttribute("src") || "";
                  if (loadedSrc && loadedSrc !== "about:blank") {
                    setWebviewLoading(false);
                  }
                }}
              />
            )}
            <MongolSubtitleOverlay
              subKey={`movie_${item.id}`}
              webviewLoading={usingNativeHls ? false : webviewLoading}
              iframeRef={webviewRef}
              playerWrapRef={playerWrapRef}
              toolbarPortalEl={subDockEl}
              playerFullscreen={playerFullscreen}
              setPlayerFullscreen={setPlayerFullscreen}
              mediaTitle={title}
              mediaOverview={displayOverview}
              episodeLabel="КИНО"
              year={year}
              rating={displayScore}
              genres={displayGenres.map((g) => g.name || g).slice(0, 3)}
              nativePlayback={nativePlayback}
              playerSource={playerSource}
              sourceLabel={
                usingCustomVideo && !usingNativeHls
                  ? "Өөрийн embed"
                  : getPlayerSourceLabel(playerSource)
              }
              isForeignDub={sourceIsForeignDub(playerSource)}
              supportsAutoSync={
                !isElectron && sourceSupportsPostMessageSync(playerSource)
              }
              supportsNativeSubControl={
                isElectron ||
                usingNativeHls ||
                sourceSupportsNativeSubControl(playerSource)
              }
              syncTargetLabel={getPlayerSourceLabel(syncPreferredSource)}
              onSubEnabledChange={setMnSubEnabled}
              isAdmin={isAdmin}
              originalLang={
                details?.original_language ||
                item?.original_language ||
                (isAnime ? "ja" : "")
              }
              dubMode={
                sourceIsAsync(playerSource) ||
                (isAnime && sourceSupportsAnime(playerSource))
                  ? dubMode
                  : "sub"
              }
              onSwitchToSyncSource={
                playerSource !== syncPreferredSource
                  ? () =>
                      applyPlayerSourceChange(syncPreferredSource, {
                        persist: true,
                        clearFailover: true,
                      })
                  : null
              }
            />
            <PlayerFullscreenCornerControls
              playerFullscreen={playerFullscreen}
              setPlayerFullscreen={setPlayerFullscreen}
              playerWrapRef={playerWrapRef}
              hidden={usingNativeHls || webviewLoading || pipOpen}
            />
            {isElectron && (
              <button
                className="player-overlay-btn"
                onClick={() =>
                  movieDownload
                    ? onGoToDownloads?.(movieDownload.id)
                    : (setShowSourceMenu(false), setShowDownload(true))
                }
                title={
                  movieDownload
                    ? movieDownload.status === "downloading"
                      ? "Downloading… - view in Downloads"
                      : "Already downloaded - view in Downloads"
                    : "Download"
                }
              >
                {movieDownload ? (
                  <span
                    className="player-downloaded-icon"
                    style={{
                      color:
                        movieDownload.status === "downloading"
                          ? "var(--red)"
                          : "#4caf50",
                    }}
                  >
                    {movieDownload.status === "downloading" ? "↓" : "✓"}
                  </span>
                ) : (
                  <DownloadIcon />
                )}
                {!movieDownload && m3u8Url && (
                  <span className="player-overlay-dot" />
                )}
                {!sourceSupportsProgress(playerSource) && (
                  <span
                    className="player-no-progress-hint"
                    title="No automatic progress tracking for this source"
                  >
                    ⚠ no tracking
                  </span>
                )}
              </button>
            )}
          </div>

          {/* Controls: hover overlay on desktop, docked touch bar below video on mobile */}
          <div className="player-overlay-group" hidden style={{ display: "none" }}>
            {isAdmin && (
              <button
                className="player-overlay-btn"
                onClick={() => openAdminStudio("general")}
                title="Энэ кинонд өөрийн видео линк оруулах / засах"
                style={
                  customVideoUrl
                    ? {
                        borderColor: "rgba(16, 185, 129, 0.7)",
                        color: "#6ee7b7",
                      }
                    : undefined
                }
              >
                🎬 {customVideoUrl ? "Линк ✓" : "Линк оруулах"}
              </button>
            )}
            <button
              ref={sourceRef}
              className="player-overlay-btn"
              onClick={() => {
                const rect = sourceRef.current?.getBoundingClientRect();
                if (rect) setMenuPos(computeFixedDropdownPos(rect));
                setShowSourceMenu((v) => !v);
              }}
              title="Change source"
            >
              <SourceIcon />
              {usingCustomVideo
                ? "🎬 Өөрийн линк"
                : (PLAYER_SOURCES.find((s) => s.id === playerSource)?.label ??
                  "Source")}
            </button>
            {/* Sub/Dub toggle: HiAnime, and anime-capable sources (Vidnest) on anime titles */}
            {(sourceIsAsync(playerSource) ||
              (isAnime && sourceSupportsAnime(playerSource))) && (
              <button
                className="player-overlay-btn"
                onClick={() => {
                  const next = dubMode === "sub" ? "dub" : "sub";
                  setDubMode(next);
                  storage.set(STORAGE_KEYS.HIANIME_DUB_MODE, next);
                  setM3u8Url(null);
                  setInterceptedSubs([]);
                  resolvedPlayerUrlRef.current = null;
                  setResolvedPlayerUrl(null);
                  resolvingUrlRef.current = false;
                  setResolvingUrl(false);
                  setResolveError(null);
                }}
                title="Toggle Sub/Dub"
              >
                {dubMode === "sub" ? "SUB" : "DUB"}
              </button>
            )}
            {/* Blocked ads & trackers button */}
            <button
              className="player-overlay-btn"
              onClick={() => {
                setShowSourceMenu(false);
                setShowBlockedModal(true);
              }}
              title={
                isElectron
                  ? "Хаасан сурталчилгаанууд"
                  : "Сурталчилгаа хаах (30 сек заавар)"
              }
            >
              <ShieldBlockIcon />
              {blockedSession > 0 && (
                <span className="player-blocked-badge">{blockedSession}</span>
              )}
            </button>
            {/* Pop-out button*/}
            {isElectron && (
              <button
                className="player-overlay-btn"
                onClick={() => {
                  if (pipOpen) {
                    window.electron?.closePipWindow?.();
                    return;
                  }
                  const url = sourceIsAsync(playerSource)
                    ? resolvedPlayerUrl
                    : playerDirectUrl;
                  if (!url) return;
                  pipUrlRef.current = url;
                  window.electron?.openPipWindow?.(
                    url,
                    item.title,
                    sourceUsesCleanUa(playerSource) ? CLEAN_USER_AGENT : null,
                  );
                }}
                title={pipOpen ? "Close pop-out" : "Pop out player"}
                disabled={
                  !pipOpen &&
                  (webviewLoading ||
                    !!(sourceIsAsync(playerSource) && !resolvedPlayerUrl))
                }
                style={pipOpen ? { color: "var(--red)" } : undefined}
              >
                <PopOutIcon />
              </button>
            )}
          </div>
          {showSourceMenu && menuPos && (
            <>
              <div
                className="source-sheet-backdrop"
                onClick={() => setShowSourceMenu(false)}
              />
              <div
                className="source-dropdown source-dropdown--fixed"
                style={{ top: menuPos.top, left: menuPos.left }}
                onClick={(e) => e.stopPropagation()}
              >
                <div className="source-dropdown__mobile-head">
                  <span className="source-dropdown__mobile-handle" aria-hidden="true" />
                  <div className="source-dropdown__mobile-title-row">
                    <span>Сервер сонгох</span>
                    <button
                      type="button"
                      className="source-dropdown__mobile-close"
                      onClick={() => setShowSourceMenu(false)}
                      aria-label="Хаах"
                    >
                      ✕
                    </button>
                  </div>
                </div>
              {customVideoUrl && (
                <button
                  className={
                    "source-dropdown__item" +
                    (usingCustomVideo ? " source-dropdown__item--active" : "")
                  }
                  onClick={() => {
                    setShowSourceMenu(false);
                    setUseCustomStream(true);
                    setResolveError(null);
                  }}
                >
                  <span>🎬 Өөрийн видео линк</span>
                  <span className="source-dropdown__tag">CUSTOM</span>
                </button>
              )}
              {getAvailablePlayerSources(isElectron).map((src) => (
                <button
                  key={src.id}
                  className={
                    "source-dropdown__item" +
                    (!usingCustomVideo && playerSource === src.id
                      ? " source-dropdown__item--active"
                      : "")
                  }
                  title={
                    src.foreignDub
                      ? "Өөр хэлний дуутай · Монгол хадмал авто-синкгүй"
                      : undefined
                  }
                  onClick={() =>
                    applyPlayerSourceChange(src.id, {
                      persist: true,
                      clearFailover: true,
                    })
                  }
                >
                  <span>{src.label}</span>
                  {!isElectron && src.sandboxFriendly && (
                    <span className="source-dropdown__shield">🛡️ Popup-гүй</span>
                  )}
                  {src.tag && (
                    <span className="source-dropdown__tag">{src.tag}</span>
                  )}
                  {src.note && (
                    <span className="source-dropdown__note">{src.note}</span>
                  )}
                </button>
              ))}
              </div>
            </>
          )}
          </div>

          <PlayerFullscreenDock
            playerFullscreen={playerFullscreen}
            setPlayerFullscreen={setPlayerFullscreen}
            playerWrapRef={playerWrapRef}
            className={usingNativeHls ? "player-fs-dock--native" : ""}
          />

          <div className="progress-watch-card">
            {displayPct > 0 && (
              <div className="progress-bar-row">
                <div className="progress-bar-outer">
                  <div
                    className="progress-bar-fill"
                    style={{ width: `${Math.min(displayPct, 100)}%` }}
                  />
                </div>
                <span className="progress-bar-pct">
                  {progressLabel}
                </span>
              </div>
            )}
            <div className="progress-mark-row">
              <span className="progress-mark-label">
                Үзсэн хувь тэмдэглэх:
              </span>
              <div className="progress-mark-pills">
                {[25, 50, 75, 100].map((p) => {
                  const isTierActive = displayPct >= p && (p === 100 || displayPct < p + 25);
                  return (
                    <button
                      key={p}
                      type="button"
                      className={`btn btn-ghost progress-mark-btn${isTierActive ? " active" : ""}`}
                      onClick={() => saveProgress(progressKey, p)}
                    >
                      {p}%
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
          </div>
        </div>
      )}

      <div className="section">
        <div className="section-title">Ангиуд</div>
        <div className="episodes-grid">
          <div
            className={`episode-card ${playing ? "playing" : ""} ${isWatched ? "ep-watched" : ""} ${restricted ? "episode-card--restricted" : ""} ${isUnreleased ? "episode-card--unreleased" : ""}`}
            onClick={() => {
              if (restricted || isUnreleased) return;
              handlePlay();
              if (hasWatchAccess) {
                setTimeout(() => {
                  playerWrapRef.current?.scrollIntoView({
                    behavior: "smooth",
                    block: "center",
                  });
                }, 60);
              }
            }}
            style={restricted || isUnreleased ? { cursor: "default" } : undefined}
          >
            <div className="episode-thumb">
              {movieEpisodeThumb ? (
                <img
                  src={imgUrl(
                    movieEpisodeThumb,
                    displayBackdropPath ? "w300" : "w342",
                  )}
                  alt={title}
                  loading="lazy"
                />
              ) : (
                <div
                  style={{
                    width: "100%",
                    height: "100%",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    color: "var(--text3)",
                  }}
                >
                  <PlayIcon />
                </div>
              )}
              {restricted ? (
                <div className="episode-restricted-overlay">
                  🔒<span>Насны хязгаарлалттай</span>
                </div>
              ) : isUnreleased ? (
                <div className="episode-restricted-overlay">
                  🔒<span>Тун удахгүй</span>
                </div>
              ) : playing ? (
                <div className="episode-playing-badge">
                  <span className="episode-playing-dot" />
                  Тоглож байна
                </div>
              ) : !hasWatchAccess ? (
                <div
                  className={`episode-vip-pill${isSecretContent ? " episode-vip-pill--secret" : ""}`}
                >
                  {isAnimePrivateContent
                    ? "🔒 Эрхтэй"
                    : isSecretContent
                      ? "🔥 Secret"
                      : "👑 VIP"}
                </div>
              ) : (
                <div className="episode-thumb-play">
                  <PlayIcon />
                </div>
              )}
            </div>
            <div className="episode-info">
              <div
                className="episode-num"
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 5,
                  flexWrap: "wrap",
                }}
              >
                <span>
                  1-р анги · Бүрэн хэмжээний кино
                  {d.runtime ? ` (${d.runtime} мин)` : ""}
                </span>
                {isWatched && <WatchedIcon size={14} />}
                {movieDownload && (
                  <span
                    className="ep-downloaded-badge"
                    title={
                      movieDownload.status === "downloading"
                        ? "Downloading… - click to view in Downloads"
                        : "Downloaded - click to view in Downloads"
                    }
                    style={{
                      borderColor:
                        movieDownload.status === "downloading"
                          ? "rgba(229,9,20,0.5)"
                          : "rgba(72,199,116,0.5)",
                      color:
                        movieDownload.status === "downloading"
                          ? "var(--red)"
                          : "#4caf50",
                      background:
                        movieDownload.status === "downloading"
                          ? "rgba(229,9,20,0.12)"
                          : "rgba(72,199,116,0.18)",
                    }}
                    onClick={(e) => {
                      e.stopPropagation();
                      onGoToDownloads?.(movieDownload.id);
                    }}
                  >
                    ↓
                  </span>
                )}
                {isAdmin && (
                  <span
                    className={`ep-sub-badge ${
                      hasMnSub ? "ep-sub-badge--has" : "ep-sub-badge--missing"
                    }`}
                    style={{ cursor: "pointer" }}
                    onClick={(e) => {
                      e.stopPropagation();
                      openAdminStudio("subtitles");
                    }}
                    title={
                      hasMnSub
                        ? "Энэ кинонд Монгол хадмал (.SRT) орсон байна — дарж хадмал засах"
                        : "Энэ кинонд Монгол хадмал ороогүй байна — дарж .SRT оруулах"
                    }
                  >
                    {hasMnSub ? "🇲🇳 Хадмалтай" : "Хадмалгүй"}
                  </span>
                )}
              </div>
              <div className="episode-name">{title}</div>
              {displayOverview && (
                <div className="episode-desc">{displayOverview}</div>
              )}
              {isAdmin && (
                <div className="ep-admin-actions">
                  <button
                    type="button"
                    className="ep-admin-mini-btn"
                    onClick={(e) => {
                      e.stopPropagation();
                      openAdminStudio("general");
                    }}
                    title="Нэр, тайлбар болон видео линк засах"
                  >
                    ✏️ Засах
                  </button>
                  <button
                    type="button"
                    className="ep-admin-mini-btn"
                    onClick={(e) => {
                      e.stopPropagation();
                      openAdminStudio("subtitles");
                    }}
                    title="Энэ киноны .SRT хадмал засах эсвэл оруулах"
                  >
                    📄 .SRT
                  </button>
                  <button
                    type="button"
                    className="ep-admin-mini-btn"
                    disabled={
                      isMovieAiRunning || isMovieAiQueued || translatingMeta
                    }
                    onClick={(e) => {
                      e.stopPropagation();
                      handleTranslateMovieNow();
                    }}
                    title="Энэ киноны нэр, тайлбар болон хадмалыг AI-аар орчуулах"
                  >
                    {isMovieAiRunning
                      ? `⏳ ${getAiJobPercent(aiJobState)}%`
                      : isMovieAiQueued
                        ? "🕒 Дараалалд"
                        : translatingMeta
                          ? "⏳ AI..."
                          : "🤖 AI"}
                  </button>
                </div>
              )}
              {isMovieAiRunning && (
                <div
                  className="ep-ai-progress-bar"
                  style={{
                    height: 4,
                    background: "rgba(255,255,255,0.12)",
                    borderRadius: 4,
                    overflow: "hidden",
                    marginTop: 5,
                  }}
                >
                  <div
                    style={{
                      height: "100%",
                      width: `${getAiJobPercent(aiJobState)}%`,
                      background: "linear-gradient(90deg, #48c774, #63cab7)",
                      transition: "width 0.25s ease",
                    }}
                  />
                </div>
              )}
              {!isWatched && displayPct > 0 && (
                <div className="episode-progress-bar">
                  <div
                    className="episode-progress-fill"
                    style={{ width: `${Math.min(displayPct, 100)}%` }}
                  />
                </div>
              )}
            </div>
          </div>
        </div>
      </div>

      {visibleCollectionParts.length > 1 && onSelect && (
        <div className="section">
          <div className="section-title">
            {(richMeta?.collectionName || "").trim() ||
              pickPreferredMongolianText(
                richMeta?.collectionName,
                collection.name,
              )}
          </div>
          <div className="scroll-row">
            {visibleCollectionParts.map((part) => {
              const pk = `movie_${part.id}`;
              const isCurrent = part.id === item.id;
              return (
                <CollectionCard
                  key={part.id}
                  part={part}
                  pk={pk}
                  isCurrent={isCurrent}
                  onSelect={onSelect}
                  progress={progress[pk] || 0}
                  watched={watched}
                  onMarkWatched={onMarkWatched}
                  onMarkUnwatched={onMarkUnwatched}
                />
              );
            })}
          </div>
        </div>
      )}

      {showTrailer && trailerKey && (
        <TrailerModal
          trailerKey={trailerKey}
          title={title}
          onClose={() => setShowTrailer(false)}
        />
      )}

      {showCast && (
        <CastModal
          cast={credits.cast}
          crew={credits.crew}
          castTranslations={richMeta?.cast}
          crewTranslations={richMeta?.crew}
          title={title}
          isAdmin={isAdmin}
          onOpenAdminCast={() => {
            setShowCast(false);
            openAdminStudio("cast");
          }}
          onClose={() => setShowCast(false)}
        />
      )}

      {showBlockedModal && (
        <BlockedStatsModal
          sessionDomains={getBlockedDomains()}
          sessionTotal={blockedSession}
          alltimeTotal={blockedAlltime}
          isElectron={isElectron}
          sandboxActive={Boolean(iframeSandbox)}
          onClose={() => setShowBlockedModal(false)}
        />
      )}

      {showDownload && (
        <DownloadModal
          onClose={() => setShowDownload(false)}
          m3u8Url={m3u8Url}
          subtitles={interceptedSubs}
          mediaName={mediaName}
          downloaderFolder={downloaderFolder}
          setDownloaderFolder={handleSetDownloaderFolder}
          onOpenSettings={onSettings}
          onDownloadStarted={onDownloadStarted}
          mediaId={item.id}
          mediaType="movie"
          posterPath={d.poster_path}
          tmdbId={item.id}
        />
      )}

      <TitleCommunitySection
        tmdbId={item.id}
        mediaType="movie"
        title={title}
        onOpenAuth={onOpenAuth}
      />
    </div>
  );
}

// ── CollectionCard ─────────────────────────────────────────────────────────
// Isolated memo'd wrapper so the onClick for each collection part is stable
// and doesn't cause MediaCard to re-render on every progress tick.
const CollectionCard = memo(function CollectionCard({
  part,
  isCurrent,
  onSelect,
  progress,
  watched,
  onMarkWatched,
  onMarkUnwatched,
}) {
  const handleClick = useCallback(() => onSelect(part), [onSelect, part]);
  return (
    <div
      style={{
        opacity: isCurrent ? 0.5 : 1,
        pointerEvents: isCurrent ? "none" : "auto",
      }}
    >
      <MediaCard
        item={part}
        onClick={handleClick}
        progress={progress}
        watched={watched}
        onMarkWatched={onMarkWatched}
        onMarkUnwatched={onMarkUnwatched}
      />
    </div>
  );
});
