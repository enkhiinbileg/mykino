import { useState, useEffect, useCallback, useMemo, useRef } from "react";
import { imgUrl, tmdbFetch } from "../utils/api";
import {
  ADMIN_CATEGORIES,
  HENTAI_ADMIN_CATEGORIES,
  HENTAI_GENRE_IDS,
  LEGACY_NON_HENTAI_CATEGORIES,
  isHentaiOnlyMode,
  getAdminItem,
  getHentaiGenreById,
  addOrUpdateAdminItem,
  removeAdminItem,
  isCatalogItemHidden,
  guessDefaultAdminCategories,
  autoClassifyHentaiMetadata,
  parseSrtEpisodeFilename,
} from "../utils/adminCatalog";
import {
  hasMongolSubtitle,
  uploadMongolSrtFile,
  getSubKey,
  getMongolSubsManifest,
} from "../utils/mongolSubtitles";
import { storage, secureStorage, STORAGE_KEYS } from "../utils/storage";
import { localizePosterWithGemini } from "../utils/aiPosterLocalizer";
import { AdminSrtUploadButton } from "./MongolSubtitleOverlay";
import AiSubtitleBatchPanel from "./AiSubtitleBatchPanel";
import AdminImageEditor from "./AdminImageEditor";
import AdminSrtEditorPanel from "./AdminSrtEditorPanel";
import AdminSrtDownloadPanel from "./AdminSrtDownloadPanel";
import AdminEpisodesEditorTab from "./AdminEpisodesEditorTab";
import AdminCastEditorTab from "./AdminCastEditorTab";
import GeminiKeyManagerPanel from "./GeminiKeyManagerPanel";
import R2VideoUploadButton from "./R2VideoUploadButton";
import { AiElapsedTimerBadge } from "./AiJobProgressDetails";
import { useElapsedMs } from "../utils/useElapsedMs";
import {
  translateMediaMetadataWithGemini,
  translateAllForAdminMedia,
  enqueueMediaAutoTranslateJob,
  startAiMetadataJob,
  getCachedMediaMetadata,
  saveCachedMediaMetadata,
  getCachedEpisodeTranslations,
  fetchEpisodeTranslations,
  getCachedRichMediaMeta,
  saveRichMediaMeta,
  getAiSubtitleJobState,
  subscribeAiSubtitleJob,
  checkServerGeminiStatus,
  getServerGeminiKeyCount,
  hydrateGeminiConfigFromBackups,
  getGeminiSubtitleConfig,
  resolveAllTvSeasonEntries,
  translateGenreToMongolian,
  translateTvStatusToMongolian,
  getGeminiKeyPoolStatus,
  subscribeGeminiKeyPool,
  hasAnyGeminiKey,
  hasCyrillicText,
  isTranslatedCyrillicValue,
  normalizeVideoUrlInput,
} from "../utils/aiSubtitleTranslator";

export { guessDefaultAdminCategories };

const TV_STATUS_PRESETS = [
  "Үргэлжилж буй",
  "Дууссан",
  "Цуцлагдсан",
  "Түр завсарласан",
];

export default function AdminQuickManageModal({
  item,
  mediaType,
  apiKey,
  initialSeason = 1,
  initialEpisode = 1,
  initialTab = "general",
  initialFocusEpisode = null,
  tmdbDetails = null,
  credits = null,
  onClose,
  onSaved,
  onShowToast,
}) {
  const mt =
    mediaType || item?.media_type || (item?.first_air_date ? "tv" : "movie");
  const existing = getAdminItem(mt, item?.id);
  const cachedMeta = getCachedMediaMetadata(mt, item?.id);

  const [activeTab, setActiveTab] = useState(initialTab || "general");
  const [details, setDetails] = useState(tmdbDetails || null);
  const [epTranslations, setEpTranslations] = useState(() =>
    getCachedEpisodeTranslations(item?.id),
  );
  const richMeta = useMemo(
    () => getCachedRichMediaMeta(mt, item?.id, epTranslations),
    [mt, item?.id, epTranslations],
  );

  const hentaiOnly = isHentaiOnlyMode();
  const [selectedCategories, setSelectedCategories] = useState(() => {
    if (existing?.categories?.length) return existing.categories;
    const guessed = guessDefaultAdminCategories(item, mt);
    if (hentaiOnly) {
      return Array.from(
        new Set([
          "hentai",
          ...guessed.filter(
            (c) => c === "hentai" || c === "featured" || HENTAI_GENRE_IDS.has(c),
          ),
        ]),
      );
    }
    return guessed;
  });
  const [showLegacyCats, setShowLegacyCats] = useState(false);
  const [catSearchQuery, setCatSearchQuery] = useState("");
  const [autoTagging, setAutoTagging] = useState(false);
  const [isHidden, setIsHidden] = useState(() =>
    existing
      ? isCatalogItemHidden(existing)
      : storage.get("adminPublishImmediatelyOnAdd") === false,
  );
  const [isHero, setIsHero] = useState(
    () => !isCatalogItemHidden(existing) && Boolean(existing?.isHero),
  );
  const [customTitle, setCustomTitle] = useState(
    () => existing?.customTitle || cachedMeta?.title || richMeta?.title || "",
  );
  const [customOverview, setCustomOverview] = useState(
    () =>
      existing?.customOverview ||
      cachedMeta?.overview ||
      richMeta?.overview ||
      "",
  );
  const [taglineInput, setTaglineInput] = useState(
    () => richMeta?.tagline || "",
  );
  const [collectionInput, setCollectionInput] = useState(
    () => richMeta?.collectionName || "",
  );
  const [statusInput, setStatusInput] = useState(
    () => richMeta?.status || "",
  );
  const [genreOverrides, setGenreOverrides] = useState(
    () => richMeta?.genres || {},
  );
  const [customVideoUrl, setCustomVideoUrl] = useState(
    () => existing?.customVideoUrl || "",
  );
  const [customPosterPath, setCustomPosterPath] = useState(
    () => existing?.poster_path || item?.poster_path || "",
  );
  const [customBackdropPath, setCustomBackdropPath] = useState(
    () => existing?.backdrop_path || item?.backdrop_path || "",
  );
  const [subSeason, setSubSeason] = useState(() =>
    Math.max(1, Number(initialSeason) || 1),
  );
  const [subEp, setSubEp] = useState(() =>
    Math.max(1, Number(initialEpisode) || 1),
  );
  const [focusedEpisode, setFocusedEpisode] = useState(initialFocusEpisode);

  const [translatingMeta, setTranslatingMeta] = useState(false);
  const [translatingAllMeta, setTranslatingAllMeta] = useState(false);
  const [saving, setSaving] = useState(false);
  const [localToast, setLocalToast] = useState(null);

  // TV seasons & episodes (unified EpisodeGroup > AniList > TMDB resolution)
  const [resolvedTvData, setResolvedTvData] = useState({
    seasonEntries: [],
    seasonNames: {},
  });
  const [subManifest, setSubManifest] = useState(() => getMongolSubsManifest());
  const [bulkSrtUploading, setBulkSrtUploading] = useState(false);
  const [bulkSrtStatus, setBulkSrtStatus] = useState(null);
  const [dragOverSrt, setDragOverSrt] = useState(false);
  const [keyPoolStatus, setKeyPoolStatus] = useState(() =>
    getGeminiKeyPoolStatus(),
  );
  const [serverKeyCount, setServerKeyCount] = useState(() =>
    getServerGeminiKeyCount(),
  );

  // Source subtitle API keys (Wyzie / SubDL)
  const [wyzieKey, setWyzieKey] = useState("");
  const [subdlKey, setSubdlKey] = useState("");
  const [savingSubKeys, setSavingSubKeys] = useState(false);

  // 1-Click Auto-Prepare
  const [prepPoster, setPrepPoster] = useState(false);
  const [prepSubs, setPrepSubs] = useState(true);
  const [checkingKeysForPrep, setCheckingKeysForPrep] = useState(false);
  const [autoPrepStartedAt, setAutoPrepStartedAt] = useState(null);
  const [autoPrepFinishedAt, setAutoPrepFinishedAt] = useState(null);
  const [autoPrepStatus, setAutoPrepStatus] = useState(null);
  const [autoPrepError, setAutoPrepError] = useState(false);
  const [autoPrepNeedsKey, setAutoPrepNeedsKey] = useState(false);
  const autoPrepMetaOutcomeRef = useRef(null);
  const [globalAiJob, setGlobalAiJob] = useState(() => getAiSubtitleJobState());
  const isThisItemAiRunning =
    Boolean(globalAiJob?.running) &&
    Number(globalAiJob?.tmdbId) === Number(item?.id);
  const autoPreparing = checkingKeysForPrep || isThisItemAiRunning;
  const autoPrepElapsedMs = useElapsedMs(
    autoPreparing,
    isThisItemAiRunning ? globalAiJob.startedAt || autoPrepStartedAt : autoPrepStartedAt,
    isThisItemAiRunning ? null : autoPrepFinishedAt,
  );

  const notify = useCallback(
    (msg) => {
      setLocalToast(msg);
      onShowToast?.(msg);
    },
    [onShowToast],
  );

  useEffect(() => {
    if (!localToast) return;
    const t = setTimeout(() => setLocalToast(null), 4000);
    return () => clearTimeout(t);
  }, [localToast]);

  useEffect(() => {
    setActiveTab(initialTab || "general");
  }, [initialTab]);

  useEffect(() => {
    setSubSeason(Math.max(1, Number(initialSeason) || 1));
    setSubEp(Math.max(1, Number(initialEpisode) || 1));
  }, [initialSeason, initialEpisode]);

  useEffect(() => {
    setFocusedEpisode(initialFocusEpisode);
  }, [initialFocusEpisode]);

  useEffect(() => {
    const syncSubs = () => setSubManifest(getMongolSubsManifest());
    const onEpMetaChanged = (e) => {
      if (!e?.detail?.tmdbId || Number(e.detail.tmdbId) === Number(item?.id)) {
        setEpTranslations(
          e?.detail?.translations || getCachedEpisodeTranslations(item?.id),
        );
      }
    };
    const syncMetaFromStores = () => {
      const latestAdmin = getAdminItem(mt, item?.id);
      const latestCached = getCachedMediaMetadata(mt, item?.id);
      const latestRich = getCachedRichMediaMeta(mt, item?.id);
      const bestTitle =
        latestAdmin?.customTitle || latestCached?.title || latestRich?.title || "";
      const bestOverview =
        latestAdmin?.customOverview ||
        latestCached?.overview ||
        latestRich?.overview ||
        "";
      if (bestTitle && isTranslatedCyrillicValue(bestTitle)) {
        setCustomTitle(bestTitle);
      }
      if (bestOverview && hasCyrillicText(bestOverview)) {
        setCustomOverview(bestOverview);
      }
      if (latestRich?.tagline) setTaglineInput(latestRich.tagline);
      if (latestRich?.collectionName) setCollectionInput(latestRich.collectionName);
      if (latestRich?.status) setStatusInput(latestRich.status);
      if (latestRich?.genres && Object.keys(latestRich.genres).length > 0) {
        setGenreOverrides((prev) => ({ ...prev, ...latestRich.genres }));
      }
    };
    const onDataUpdated = (e) => {
      if (
        Number(e?.detail?.tmdbId) === Number(item?.id) &&
        (e?.detail?.jobKind === "full_meta" || e?.detail?.jobKind === "main_meta")
      ) {
        syncMetaFromStores();
      }
    };
    window.addEventListener("streambert:mongol-subs-changed", syncSubs);
    window.addEventListener("streambert:ep-meta-changed", onEpMetaChanged);
    window.addEventListener("streambert:data-updated", onDataUpdated);
    const unsubPool = subscribeGeminiKeyPool(setKeyPoolStatus);
    const unsubJob = subscribeAiSubtitleJob((nextJob) => {
      setGlobalAiJob(nextJob);
      if (Number(nextJob?.tmdbId) === Number(item?.id)) {
        if (nextJob.running && nextJob.progress?.stage) {
          const pctVal = Number(nextJob.progress.overallPct) || 0;
          setAutoPrepError(false);
          setAutoPrepNeedsKey(false);
          setAutoPrepStatus(
            `⏳ ${pctVal > 0 ? `${pctVal}% • ` : ""}${nextJob.progress.stage}`,
          );
        } else if (!nextJob.running && nextJob.errorMsg) {
          setAutoPrepFinishedAt(nextJob.finishedAt || Date.now());
          if (nextJob.jobKind && nextJob.jobKind !== "subtitles") {
            autoPrepMetaOutcomeRef.current = {
              ok: false,
              error: nextJob.errorMsg,
            };
          }
          const metaOut = autoPrepMetaOutcomeRef.current;
          const combinedErr =
            nextJob.jobKind === "subtitles" && metaOut && !metaOut.ok
              ? `Мета алдаа: ${metaOut.error} • Хадмал: ${nextJob.errorMsg}`
              : nextJob.errorMsg;
          setAutoPrepError(true);
          setAutoPrepNeedsKey(/api\s*key|түлхүүр|401|403/i.test(combinedErr));
          setAutoPrepStatus(`⚠️ ${combinedErr}`);
        } else if (!nextJob.running && nextJob.summary) {
          setAutoPrepFinishedAt(nextJob.finishedAt || Date.now());
          const failedFirst = nextJob.summary.failedList?.[0];
          if (nextJob.summary.jobKind && nextJob.summary.jobKind !== "subtitles") {
            autoPrepMetaOutcomeRef.current = { ok: true };
            syncMetaFromStores();
            setAutoPrepError(false);
            setAutoPrepNeedsKey(false);
            setAutoPrepStatus(
              "✓ Бүх мэдээлэл Монгол руу амжилттай бэлдэгдлээ!",
            );
          } else if (
            nextJob.summary.jobKind === "subtitles" &&
            nextJob.summary.completedCount === 0 &&
            failedFirst
          ) {
            const metaOut = autoPrepMetaOutcomeRef.current;
            const subMsg = `${failedFirst.label ? `${failedFirst.label} — ` : ""}${failedFirst.error || "Эх хадмал олдсонгүй"}`;
            if (metaOut && !metaOut.ok) {
              setAutoPrepError(true);
              setAutoPrepNeedsKey(
                /api\s*key|түлхүүр|401|403/i.test(metaOut.error),
              );
              setAutoPrepStatus(
                `⚠️ Мета алдаа: ${metaOut.error} • Хадмал: ${subMsg}`,
              );
            } else if (metaOut && metaOut.ok) {
              setAutoPrepError(true);
              setAutoPrepNeedsKey(false);
              setAutoPrepStatus(
                `✓ Мета Монгол боллоо • ⚠️ Хадмал: ${subMsg} (гараар .SRT оруулна уу)`,
              );
            } else {
              setAutoPrepError(true);
              setAutoPrepNeedsKey(false);
              setAutoPrepStatus(`⚠️ Хадмал: ${subMsg}`);
            }
          } else {
            const metaOut = autoPrepMetaOutcomeRef.current;
            if (metaOut && !metaOut.ok) {
              setAutoPrepError(true);
              setAutoPrepNeedsKey(
                /api\s*key|түлхүүр|401|403/i.test(metaOut.error),
              );
              setAutoPrepStatus(
                `⚠️ Мета алдаа: ${metaOut.error} • ✓ Хадмал: Шинээр ${nextJob.summary.completedCount}`,
              );
            } else {
              setAutoPrepError(false);
              setAutoPrepNeedsKey(false);
              setAutoPrepStatus(
                `✓ Дууслаа: Шинээр ${nextJob.summary.completedCount} • Алгассан ${nextJob.summary.skippedCount}`,
              );
            }
          }
        }
      }
    });
    let activeMount = true;
    hydrateGeminiConfigFromBackups({ force: true })
      .then(() => checkServerGeminiStatus(true))
      .then(() => {
        if (!activeMount) return;
        setServerKeyCount(getServerGeminiKeyCount());
        setKeyPoolStatus(getGeminiKeyPoolStatus());
      })
      .catch(() => {});
    return () => {
      activeMount = false;
      window.removeEventListener("streambert:mongol-subs-changed", syncSubs);
      window.removeEventListener("streambert:ep-meta-changed", onEpMetaChanged);
      window.removeEventListener("streambert:data-updated", onDataUpdated);
      unsubPool();
      unsubJob();
    };
  }, [item?.id, mt]);

  // Fetch remote episode translations + TMDB details if missing
  useEffect(() => {
    if (!item?.id) return;
    let cancelled = false;
    fetchEpisodeTranslations(item.id)
      .then((map) => {
        if (!cancelled && map) {
          setEpTranslations(map);
          const rm = getCachedRichMediaMeta(mt, item.id, map);
          if (rm) {
            setTaglineInput((prev) => prev || rm.tagline || "");
            setCollectionInput((prev) => prev || rm.collectionName || "");
            setStatusInput((prev) => prev || rm.status || "");
            setGenreOverrides((prev) =>
              Object.keys(prev).length > 0 ? prev : rm.genres || {},
            );
          }
        }
      })
      .catch(() => {});

    if (!tmdbDetails && apiKey) {
      tmdbFetch(`/${mt}/${item.id}`, apiKey)
        .then((d) => {
          if (!cancelled && d) setDetails(d);
        })
        .catch(() => {});
    }
    return () => {
      cancelled = true;
    };
  }, [item?.id, mt, apiKey, tmdbDetails]);

  // Load Wyzie / SubDL keys for Tab 6
  useEffect(() => {
    let active = true;
    Promise.all([
      secureStorage.get(STORAGE_KEYS.WYZIE_API_KEY),
      secureStorage.get(STORAGE_KEYS.SUBDL_API_KEY),
    ]).then(([w, s]) => {
      if (!active) return;
      if (w) setWyzieKey(w);
      if (s) setSubdlKey(s);
    });
    return () => {
      active = false;
    };
  }, []);

  // Load TV seasons & episodes matching TVPage resolution
  useEffect(() => {
    if (mt !== "tv" || !item?.id || !apiKey) {
      setResolvedTvData({ seasonEntries: [], seasonNames: {} });
      return;
    }
    let cancelled = false;
    resolveAllTvSeasonEntries({
      tmdbId: item.id,
      tmdbApiKey: apiKey,
      tvDetails: details || item,
    })
      .then((res) => {
        if (!cancelled && res) {
          setResolvedTvData({
            seasonEntries: res.seasonEntries || [],
            seasonNames: res.seasonNames || {},
          });
        }
      })
      .catch(() => {
        if (!cancelled) {
          setResolvedTvData({ seasonEntries: [], seasonNames: {} });
        }
      });
    return () => {
      cancelled = true;
    };
  }, [mt, item?.id, apiKey, details]);

  // Escape key closes modal
  useEffect(() => {
    const onKey = (e) => {
      if (e.key === "Escape" && !autoPreparing) {
        onClose?.();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose, autoPreparing]);

  const tvMeta = useMemo(() => {
    if (mt !== "tv" || resolvedTvData.seasonEntries.length === 0) return null;
    return {
      title: details?.name || item?.name || item?.title || "",
      overview: details?.overview || item?.overview || "",
      seasons: resolvedTvData.seasonEntries.map((s) => ({
        seasonNumber: s.seasonNumber,
        name:
          resolvedTvData.seasonNames?.[String(s.seasonNumber)] ||
          `${s.seasonNumber}-р бүлэг`,
        episodeCount: s.episodes.length,
        episodes: s.episodes.map((ep) => {
          const epNum = Number(ep.episode_number ?? ep.episode);
          const subKey = getSubKey("tv", item.id, s.seasonNumber, epNum);
          return {
            season: s.seasonNumber,
            episode: epNum,
            name: ep.name || `${epNum}-р анги`,
            overview: ep.overview || "",
            subKey,
            hasMongol: Boolean(subManifest[subKey]),
          };
        }),
      })),
    };
  }, [mt, resolvedTvData, details, item, subManifest]);

  const rawGenres = useMemo(() => {
    const list = details?.genres || item?.genres || [];
    return list
      .map((g) => (typeof g === "string" ? g : g?.name || ""))
      .map((s) => s.trim())
      .filter(Boolean);
  }, [details?.genres, item?.genres]);

  if (!item?.id) return null;

  const baseItem = existing || {
    ...item,
    ...(details || {}),
    media_type: mt,
    originalPosterPath: item?.poster_path || details?.poster_path || null,
    originalBackdropPath: item?.backdrop_path || details?.backdrop_path || null,
  };

  const toggleCategory = (catId) => {
    setSelectedCategories((prev) => {
      if (prev.includes(catId)) {
        const next = prev.filter((c) => c !== catId);
        return next.length > 0 ? next : hentaiOnly ? ["hentai"] : ["featured"];
      }
      if (HENTAI_GENRE_IDS.has(catId) && !prev.includes("hentai")) {
        return [...prev, "hentai", catId];
      }
      return [...prev, catId];
    });
  };

  const handleAutoDetectHentaiCategories = async () => {
    if (autoTagging) return;
    setAutoTagging(true);
    try {
      const res = await autoClassifyHentaiMetadata(
        {
          ...baseItem,
          media_type: mt,
          customTitle: customTitle || baseItem.customTitle || "",
          customOverview: customOverview || baseItem.customOverview || "",
          customVideoUrl: customVideoUrl || baseItem.customVideoUrl || "",
        },
        { apiKey, existingCategories: selectedCategories },
      );
      setSelectedCategories(res.categories);
      if (res.detectedGenres.length > 0) {
        const names = res.detectedGenres
          .slice(0, 5)
          .map(
            (id) =>
              getHentaiGenreById(id)?.enLabel ||
              getHentaiGenreById(id)?.shortLabel ||
              id,
          )
          .join(", ");
        const extra =
          res.detectedGenres.length > 5
            ? ` +${res.detectedGenres.length - 5}`
            : "";
        notify(
          `🏷️ Автоматаар ${res.detectedGenres.length} төрөл илрүүллээ: ${names}${extra}`,
        );
      } else {
        notify(
          "ℹ️ Нэмэлт төрөл автоматаар олдсонгүй — доорх хайлтаас гараар сонгож болно.",
        );
      }
    } catch (err) {
      notify(`⚠️ Авто ангилалтын алдаа: ${err?.message || "Дахин оролдоно уу"}`);
    } finally {
      setAutoTagging(false);
    }
  };

  const persistCurrentItem = (overrides = {}) => {
    const resolvedHidden =
      overrides.isHidden !== undefined ? Boolean(overrides.isHidden) : isHidden;
    addOrUpdateAdminItem(baseItem, {
      categories: selectedCategories,
      isHero: resolvedHidden ? false : isHero,
      isHidden: resolvedHidden,
      customTitle: overrides.customTitle ?? customTitle,
      customOverview: overrides.customOverview ?? customOverview,
      customVideoUrl: normalizeVideoUrlInput(
        overrides.customVideoUrl ?? customVideoUrl,
      ),
      posterPath: overrides.posterPath ?? customPosterPath,
      backdropPath: overrides.backdropPath ?? customBackdropPath,
    });
    onSaved?.();
  };

  const persistRichAndCachedMeta = async (overrides = {}) => {
    const finalTitle = String(overrides.customTitle ?? customTitle).trim();
    const finalOverview = String(
      overrides.customOverview ?? customOverview,
    ).trim();
    const finalTagline = String(overrides.tagline ?? taglineInput).trim();
    const finalCollection = String(
      overrides.collectionName ?? collectionInput,
    ).trim();
    const finalStatus = String(overrides.status ?? statusInput).trim();
    const finalGenres = overrides.genres ?? genreOverrides;

    saveCachedMediaMetadata(
      mt,
      item.id,
      { title: finalTitle, overview: finalOverview },
      { forceOverwrite: true },
    );

    const richPatch = {
      title: finalTitle,
      overview: finalOverview,
      tagline: finalTagline,
      genres: finalGenres,
    };
    if (mt === "movie") {
      richPatch.collectionName = finalCollection;
    } else {
      richPatch.status = finalStatus;
    }
    await saveRichMediaMeta(mt, item.id, richPatch, { forceOverwrite: true });
    onSaved?.();
  };

  const applyTranslatedMetadata = (
    res = {},
    { autoSave = false } = {},
  ) => {
    const nextTitle = (res.title || "").trim();
    const nextOverview = (res.overview || "").trim();
    if (nextTitle) setCustomTitle(nextTitle);
    if (nextOverview) setCustomOverview(nextOverview);
    if (res.tagline) setTaglineInput(res.tagline.trim());
    if (res.collectionName) setCollectionInput(res.collectionName.trim());
    if (res.status) setStatusInput(res.status.trim());
    if (res.genres && Object.keys(res.genres).length > 0) {
      setGenreOverrides((prev) => ({ ...prev, ...res.genres }));
    }

    if (existing || autoSave) {
      persistCurrentItem({
        customTitle: nextTitle || customTitle,
        customOverview: nextOverview || customOverview,
      });
    }
  };

  const handleAiTranslateMainMetaOnly = async () => {
    if (translatingMeta || translatingAllMeta) return;
    setTranslatingMeta(true);
    try {
      const res = await startAiMetadataJob({
        mode: "main_meta",
        item: {
          ...baseItem,
          media_type: mt,
          title: details?.title || details?.name || baseItem.originalTitle || baseItem.title || baseItem.name || "",
          name: details?.name || details?.title || baseItem.originalTitle || baseItem.name || baseItem.title || "",
        },
        tmdbId: item.id,
        mediaType: mt,
        nativeTitle: details?.original_title || details?.original_name || "",
        overview: details?.overview || baseItem.overview || "",
        tagline: details?.tagline || "",
        collectionName: details?.belongs_to_collection?.name || "",
        genres: rawGenres,
        tmdbApiKey: apiKey,
        force: true,
        onMetadataTranslated: (meta) =>
          applyTranslatedMetadata(meta, { autoSave: Boolean(existing) }),
        onCompleteToast: notify,
      });
      if (res && !res.queued) {
        applyTranslatedMetadata(res, { autoSave: Boolean(existing) });
      }
    } catch (err) {
      if (!/зогсоо/i.test(String(err?.message || ""))) {
        notify(`⚠️ ${err?.message || "Орчуулахад алдаа гарлаа"}`);
      }
    } finally {
      setTranslatingMeta(false);
    }
  };

  const handleAiTranslateMeta = async () => {
    if (translatingAllMeta || translatingMeta) return;
    setTranslatingAllMeta(true);
    try {
      const res = await startAiMetadataJob({
        mode: "full_meta",
        item: {
          ...baseItem,
          media_type: mt,
          title: baseItem.title || baseItem.name || "",
          originalTitle:
            baseItem.originalTitle || baseItem.title || baseItem.name || "",
        },
        tmdbId: item.id,
        mediaType: mt,
        tmdbApiKey: apiKey,
        tvMeta,
        force: true,
        localizePoster: false,
        onMetadataTranslated: (meta) =>
          applyTranslatedMetadata(meta, { autoSave: Boolean(existing) }),
        onCompleteToast: notify,
      });
      if (res && !res.queued) {
        applyTranslatedMetadata(res, { autoSave: Boolean(existing) });
      }
    } catch (err) {
      if (!/зогсоо/i.test(String(err?.message || ""))) {
        notify(`⚠️ ${err?.message || "Орчуулахад алдаа гарлаа"}`);
      }
    } finally {
      setTranslatingAllMeta(false);
    }
  };

  const applyGeneratedPoster = (result) => {
    if (!result?.dataUrl) return;
    const nextPoster = result.dataUrl;
    const nextTitle = (customTitle || result.resolvedTitle || "").trim();
    setCustomPosterPath(nextPoster);
    if (!customTitle && result.resolvedTitle) {
      setCustomTitle(result.resolvedTitle);
    }
    persistCurrentItem({
      customTitle: nextTitle,
      posterPath: nextPoster,
    });
    notify("✨ Босоо постер AI-аар Монгол болж автоматаар солигдлоо!");
  };

  const handleSaveItem = async () => {
    if (saving) return;
    setSaving(true);
    try {
      persistCurrentItem();
      await persistRichAndCachedMeta();

      const isAlreadyFullMn =
        isTranslatedCyrillicValue(customTitle) && hasCyrillicText(customOverview);
      if (!existing && (!isAlreadyFullMn || prepSubs || prepPoster)) {
        enqueueMediaAutoTranslateJob({
          item: {
            ...baseItem,
            media_type: mt,
            title: customTitle || baseItem.title || baseItem.name || "",
            originalTitle:
              baseItem.originalTitle || baseItem.title || baseItem.name || "",
          },
          tmdbId: item.id,
          mediaType: mt,
          tmdbApiKey: apiKey,
          translateMetadata: !isAlreadyFullMn,
          translateSubtitles: prepSubs,
          localizePoster:
            prepPoster && !String(customPosterPath || "").startsWith("data:"),
          tvMeta,
          onCompleteToast: onShowToast,
        });
      }
      notify("✓ Бүх өөрчлөлт амжилттай хадгалагдаж синк хийгдлээ!");
      onClose?.();
    } finally {
      setSaving(false);
    }
  };

  const handleRemoveFromCatalog = () => {
    removeAdminItem(mt, item.id);
    onSaved?.();
    notify("Сайтын жагсаалтаас хасагдлаа");
    onClose?.();
  };

  const handleOneClickAutoPrepare = async () => {
    if (autoPreparing) return;
    autoPrepMetaOutcomeRef.current = null;
    setCheckingKeysForPrep(true);
    setAutoPrepError(false);
    setAutoPrepNeedsKey(false);
    setAutoPrepStartedAt(Date.now());
    setAutoPrepFinishedAt(null);
    setAutoPrepStatus("🔑 AI түлхүүр шалгаж байна…");

    try {
      await hydrateGeminiConfigFromBackups({ force: true });
      const srvHasKey = await checkServerGeminiStatus(true);
      const srvCount = getServerGeminiKeyCount();
      setServerKeyCount(srvCount);
      setKeyPoolStatus(getGeminiKeyPoolStatus());

      const clientKeys = getGeminiSubtitleConfig().apiKeys;
      const hasKey = clientKeys.length > 0 || srvHasKey || hasAnyGeminiKey();
      if (!hasKey) {
        setAutoPrepError(true);
        setAutoPrepNeedsKey(true);
        const msg =
          "Live сайт дээр Gemini API түлхүүр алга байна — «🔑 AI Түлхүүр» таб руу орж түлхүүрээ нэмнэ үү (эсвэл Vercel дээр GEMINI_API_KEYS тохируулна уу).";
        setAutoPrepStatus(`⚠️ ${msg}`);
        notify(`⚠️ ${msg}`);
        return;
      }

      persistCurrentItem();

      const wantPoster =
        prepPoster &&
        Boolean(
          baseItem.originalPosterPath ||
            customPosterPath ||
            baseItem.poster_path,
        ) &&
        hasKey;

      enqueueMediaAutoTranslateJob({
        item: {
          ...baseItem,
          media_type: mt,
          title: customTitle || baseItem.title || baseItem.name || "",
          name: customTitle || baseItem.name || baseItem.title || "",
          originalTitle:
            baseItem.originalTitle || baseItem.title || baseItem.name || "",
        },
        tmdbId: item.id,
        mediaType: mt,
        tmdbApiKey: apiKey,
        translateMetadata: true,
        translateSubtitles: prepSubs,
        localizePoster: wantPoster,
        tvMeta,
        onMetadataTranslated: (metaRes) => {
          if (metaRes?.title) setCustomTitle(metaRes.title.trim());
          if (metaRes?.overview) setCustomOverview(metaRes.overview.trim());
          applyTranslatedMetadata(metaRes, { autoSave: true });
        },
        onCompleteToast: notify,
      });
      setAutoPrepStatus(
        "🤖 Арын дараалалд орлоо — цонхыг хаасан эсвэл өөр хуудас руу орсон ч үргэлжилнэ!",
      );
      notify("🤖 AI бүрэн бэлдэх процесс эхэллээ!");
    } finally {
      setCheckingKeysForPrep(false);
    }
  };

  const handleBulkSrtFiles = async (fileList) => {
    const files = Array.from(fileList || []).filter((f) =>
      /\.(srt|vtt)$/i.test(f.name),
    );
    if (files.length === 0) return;

    setBulkSrtUploading(true);
    setBulkSrtStatus(`0/${files.length} файл оруулж байна…`);

    let uploaded = 0;
    const skipped = [];
    const baseTitle = customTitle || baseItem.title || baseItem.name || "";

    for (let i = 0; i < files.length; i++) {
      const file = files[i];
      let parsed = parseSrtEpisodeFilename(file.name);
      if (!parsed && files.length === 1) {
        parsed = { season: subSeason, episode: subEp };
      }
      if (!parsed?.episode) {
        skipped.push(file.name);
        continue;
      }
      const targetSeason = parsed.season || subSeason;
      const targetEp = parsed.episode;
      const key = getSubKey("tv", item.id, targetSeason, targetEp);
      setBulkSrtStatus(
        `${i + 1}/${files.length}: S${targetSeason}E${targetEp} хадгалж байна…`,
      );
      try {
        await uploadMongolSrtFile({
          key,
          file,
          title: `${baseTitle} S${targetSeason}E${targetEp}`,
        });
        uploaded++;
      } catch {
        skipped.push(file.name);
      }
    }

    setBulkSrtUploading(false);
    const summary =
      skipped.length > 0
        ? `✓ ${uploaded} анги орлоо (${skipped.length} танигдсангүй: ${skipped.slice(0, 2).join(", ")})`
        : `✓ ${uploaded} ангийн .SRT хадмал амжилттай орлоо!`;
    setBulkSrtStatus(summary);
    notify(summary);
  };

  const handleSaveSourceSubKeys = async () => {
    setSavingSubKeys(true);
    try {
      await secureStorage.set(STORAGE_KEYS.WYZIE_API_KEY, wyzieKey.trim());
      await secureStorage.set(STORAGE_KEYS.SUBDL_API_KEY, subdlKey.trim());
      notify("✓ Wyzie / SubDL түлхүүрүүд хадгалагдлаа!");
    } finally {
      setSavingSubKeys(false);
    }
  };

  const currentSeasonObj =
    mt === "tv" && tvMeta?.seasons?.length
      ? tvMeta.seasons.find(
          (s) => Number(s.seasonNumber) === Number(subSeason),
        ) || tvMeta.seasons[0]
      : null;

  // Completeness summary stats
  const hasMnTitle = isTranslatedCyrillicValue(customTitle);
  const hasMnOverview = hasCyrillicText(customOverview);
  const totalTvEps =
    mt === "tv"
      ? (tvMeta?.seasons || []).reduce((acc, s) => acc + s.episodes.length, 0)
      : 1;
  const subbedCount =
    mt === "tv"
      ? (tvMeta?.seasons || []).reduce(
          (acc, s) =>
            acc + s.episodes.filter((ep) => Boolean(subManifest[ep.subKey])).length,
          0,
        )
      : subManifest[`movie_${item.id}`]
        ? 1
        : 0;
  const hasCastTranslations = Boolean(
    richMeta?.cast && Object.keys(richMeta.cast).length > 0,
  );
  const activeSubKey =
    mt === "tv"
      ? getSubKey("tv", item.id, subSeason, subEp)
      : getSubKey("movie", item.id);

  const tabs = [
    { id: "general", label: "📝 Ерөнхий & Мета" },
    ...(mt === "tv"
      ? [
          {
            id: "episodes",
            label: `📺 Бүлэг & Ангиуд (${totalTvEps || "…"})`,
          },
        ]
      : []),
    {
      id: "subtitles",
      label:
        mt === "tv"
          ? `🇲🇳 Хадмал (${subbedCount}/${totalTvEps || "…"})`
          : `🇲🇳 Хадмал ${subbedCount > 0 ? "✓" : ""}`,
    },
    {
      id: "cast",
      label: `🎭 Жүжигчид ${hasCastTranslations ? "✓" : ""}`,
    },
    { id: "images", label: "🖼️ Постер & Зураг" },
    {
      id: "keys",
      label:
        keyPoolStatus.total > 0
          ? `🔑 AI Түлхүүр (${keyPoolStatus.readyCount}/${keyPoolStatus.total})`
          : serverKeyCount > 0
            ? `🔑 AI Түлхүүр (Сервер: ${serverKeyCount})`
            : `🔑 AI Түлхүүр (0)`,
    },
  ];

  const origMainTitle =
    details?.title ||
    details?.name ||
    baseItem.originalTitle ||
    baseItem.title ||
    baseItem.name ||
    "";
  const origMainOverview = details?.overview || baseItem.overview || "";
  const origTvStatus = details?.status
    ? translateTvStatusToMongolian(details.status)
    : "";

  return (
    <div
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          onClose?.();
        }
      }}
      style={{
        position: "fixed",
        inset: 0,
        zIndex: 1300,
        background: "rgba(0,0,0,0.82)",
        backdropFilter: "blur(6px)",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        padding: 16,
      }}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="admin-studio-modal"
      >
        {/* Sticky Studio Header */}
        <div className="admin-studio-header">
          <div
            style={{
              display: "flex",
              gap: 14,
              alignItems: "center",
              justifyContent: "space-between",
              marginBottom: 12,
            }}
          >
            <div style={{ display: "flex", gap: 12, alignItems: "center", minWidth: 0 }}>
              {(customPosterPath || baseItem.poster_path) && (
                <img
                  src={imgUrl(customPosterPath || baseItem.poster_path, "w185")}
                  alt=""
                  style={{
                    width: 48,
                    height: 70,
                    objectFit: "cover",
                    borderRadius: 7,
                    flexShrink: 0,
                    border: "1px solid var(--border)",
                  }}
                />
              )}
              <div style={{ minWidth: 0 }}>
                <div
                  style={{
                    fontFamily: "var(--font-display)",
                    fontSize: 20,
                    letterSpacing: 0.5,
                    color: "#fff",
                    overflow: "hidden",
                    textOverflow: "ellipsis",
                    whiteSpace: "nowrap",
                  }}
                >
                  {customTitle || origMainTitle}
                </div>
                <div
                  style={{
                    fontSize: 12,
                    color: "var(--text3)",
                    marginTop: 3,
                    display: "flex",
                    alignItems: "center",
                    gap: 7,
                    flexWrap: "wrap",
                  }}
                >
                  <span>TMDB ID: {item.id}</span>
                  <span>•</span>
                  <span>
                    {mt === "tv" ? "Олон ангит цуврал" : "Бүрэн хэмжээний кино"}
                  </span>
                  <span>•</span>
                  <span
                    style={{
                      color: existing
                        ? isHidden
                          ? "#fbbf24"
                          : "#48c774"
                        : "#f5c518",
                      fontWeight: 700,
                    }}
                  >
                    {existing
                      ? isHidden
                        ? "🙈 Сайтаас нуусан (Ноорог)"
                        : "👁 Сайтад ил"
                      : isHidden
                        ? "🙈 Шинээр нэмэх (Нуусан)"
                        : "Шинээр нэмэх"}
                  </span>
                  <span
                    style={{
                      fontSize: 10.5,
                      padding: "1px 6px",
                      borderRadius: 999,
                      background:
                        hasMnTitle && hasMnOverview
                          ? "rgba(72,199,116,0.16)"
                          : "rgba(255,159,67,0.14)",
                      color: hasMnTitle && hasMnOverview ? "#6ee7b7" : "#ffb36b",
                      fontWeight: 700,
                    }}
                  >
                    {hasMnTitle && hasMnOverview ? "МН Мета ✓" : "Мета дутуу"}
                  </span>
                </div>
              </div>
            </div>

            <button
              type="button"
              className="btn btn-ghost"
              onClick={onClose}
              style={{ padding: "6px 10px", fontSize: 16, flexShrink: 0 }}
              title="Хаах"
            >
              ✕
            </button>
          </div>

          {/* 1-Click Auto-Prepare Bar */}
          <div
            style={{
              marginBottom: 12,
              padding: "9px 12px",
              borderRadius: 9,
              background:
                "linear-gradient(135deg, rgba(99,102,241,0.14), rgba(16,185,129,0.12))",
              border: "1px solid rgba(99, 202, 183, 0.35)",
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 10,
              flexWrap: "wrap",
            }}
          >
            <div style={{ display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
              <span style={{ fontSize: 12, fontWeight: 700, color: "#6ee7b7" }}>
                ⚡ Хурдан бэлдэх:
              </span>
              <label
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  gap: 5,
                  fontSize: 11.5,
                  color: "var(--text2)",
                  cursor: "pointer",
                }}
              >
                <input
                  type="checkbox"
                  checked={prepSubs}
                  onChange={(e) => setPrepSubs(e.target.checked)}
                  disabled={autoPreparing}
                />
                🇲🇳 AI Хадмал
              </label>
              <label
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  gap: 5,
                  fontSize: 11.5,
                  color: "var(--text2)",
                  cursor: "pointer",
                }}
              >
                <input
                  type="checkbox"
                  checked={prepPoster}
                  onChange={(e) => setPrepPoster(e.target.checked)}
                  disabled={autoPreparing}
                />
                🎨 AI Постер
              </label>
            </div>
            <button
              type="button"
              className="btn btn-primary"
              disabled={autoPreparing}
              onClick={handleOneClickAutoPrepare}
              style={{
                padding: "5px 13px",
                fontSize: 12,
                fontWeight: 700,
                background: "linear-gradient(135deg, #10b981, #059669)",
                border: "none",
              }}
            >
              {autoPreparing
                ? "⏳ Бэлдэж байна…"
                : "✨ 1 даралтаар бэлдээд нэмэх"}
            </button>
            {autoPrepStatus && (
              <div
                style={{
                  width: "100%",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: 8,
                  flexWrap: "wrap",
                  fontSize: 11.5,
                  color: autoPrepError ? "#fca5a5" : "#a7f3d0",
                }}
              >
                <span style={{ flex: 1, minWidth: 180 }}>{autoPrepStatus}</span>
                {autoPrepNeedsKey && (
                  <button
                    type="button"
                    className="btn btn-secondary"
                    onClick={() => setActiveTab("keys")}
                    style={{
                      padding: "3px 10px",
                      fontSize: 11,
                      borderColor: "rgba(251, 191, 36, 0.65)",
                      color: "#fde047",
                    }}
                  >
                    🔑 AI Түлхүүр оруулах →
                  </button>
                )}
                {autoPrepStartedAt && !autoPrepNeedsKey && (
                  <AiElapsedTimerBadge
                    elapsedMs={autoPrepElapsedMs}
                    running={autoPreparing}
                    compact
                  />
                )}
              </div>
            )}
          </div>

          {/* Studio Tab Bar */}
          <div className="admin-studio-tabs" role="tablist">
            {tabs.map((tab) => {
              const active = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setActiveTab(tab.id)}
                  className={`admin-studio-tab${active ? " active" : ""}`}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>
        </div>

        {/* Scrollable Studio Body */}
        <div className="admin-studio-body">
          {localToast && (
            <div
              style={{
                marginBottom: 14,
                padding: "9px 14px",
                borderRadius: 8,
                background: "rgba(72, 199, 116, 0.16)",
                border: "1px solid rgba(72, 199, 116, 0.45)",
                color: "#6ee7b7",
                fontSize: 12.5,
                fontWeight: 600,
              }}
            >
              {localToast}
            </div>
          )}

          {/* TAB 1: GENERAL & METADATA */}
          {activeTab === "general" && (
            <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
              {/* AI Quick Translate Buttons */}
              <div
                style={{
                  display: "flex",
                  gap: 8,
                  flexWrap: "wrap",
                  padding: "10px 12px",
                  borderRadius: 9,
                  background: "rgba(99, 202, 183, 0.08)",
                  border: "1px solid rgba(99, 202, 183, 0.3)",
                }}
              >
                <button
                  type="button"
                  className="btn btn-secondary"
                  disabled={translatingMeta || translatingAllMeta}
                  onClick={handleAiTranslateMainMetaOnly}
                  style={{
                    padding: "6px 12px",
                    fontSize: 12,
                    borderColor: "rgba(99, 202, 183, 0.5)",
                    color: "#63cab7",
                    fontWeight: 700,
                  }}
                >
                  {translatingMeta
                    ? "🤖 Орчуулж байна…"
                    : "✨ AI-аар Нэр, Тайлбар, Уриа & Жанр орчуулах"}
                </button>
                <button
                  type="button"
                  className="btn btn-primary"
                  disabled={translatingMeta || translatingAllMeta}
                  onClick={handleAiTranslateMeta}
                  style={{
                    padding: "6px 12px",
                    fontSize: 12,
                    background: "linear-gradient(135deg, #2bb673, #178f56)",
                    border: "none",
                    fontWeight: 700,
                  }}
                >
                  {translatingAllMeta
                    ? "⏳ Бүгдийг орчуулж байна…"
                    : mt === "tv"
                      ? "🌐 Бүгдийг (Мета + Жүжигчид + Бүх анги) орчуулах"
                      : "🌐 Бүгдийг (Мета + Жүжигчид) орчуулах"}
                </button>
              </div>

              {/* Title & Overview */}
              <div>
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: 8,
                    marginBottom: 5,
                  }}
                >
                  <label style={{ fontSize: 12.5, fontWeight: 700, color: "var(--text2)" }}>
                    Монгол нэр / Гарчиг
                  </label>
                  {origMainTitle && customTitle !== origMainTitle && (
                    <button
                      type="button"
                      onClick={() => setCustomTitle(origMainTitle)}
                      style={{
                        background: "none",
                        border: "none",
                        color: "var(--text3)",
                        fontSize: 11,
                        cursor: "pointer",
                      }}
                    >
                      ↺ Эх нэр авах ({origMainTitle})
                    </button>
                  )}
                </div>
                <input
                  className="apikey-input"
                  style={{ width: "100%", marginBottom: 0 }}
                  placeholder={origMainTitle}
                  value={customTitle}
                  onChange={(e) => setCustomTitle(e.target.value)}
                />
              </div>

              <div>
                <label
                  style={{
                    display: "block",
                    fontSize: 12.5,
                    fontWeight: 700,
                    color: "var(--text2)",
                    marginBottom: 5,
                  }}
                >
                  Монгол тайлбар
                </label>
                <textarea
                  className="apikey-input"
                  style={{
                    width: "100%",
                    marginBottom: 0,
                    minHeight: 84,
                    resize: "vertical",
                    fontFamily: "var(--font-body)",
                  }}
                  placeholder={origMainOverview || "Киноны товч агуулга..."}
                  value={customOverview}
                  onChange={(e) => setCustomOverview(e.target.value)}
                />
                {origMainOverview && (
                  <div style={{ fontSize: 11, color: "var(--text3)", marginTop: 4, lineHeight: 1.35 }}>
                    Эх тайлбар: {origMainOverview}
                  </div>
                )}
              </div>

              {/* Tagline + Collection/Status */}
              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: "repeat(auto-fit, minmax(240px, 1fr))",
                  gap: 12,
                }}
              >
                <div>
                  <label
                    style={{
                      display: "block",
                      fontSize: 12,
                      fontWeight: 600,
                      color: "var(--text2)",
                      marginBottom: 5,
                    }}
                  >
                    Уриа үг / Tagline (Заавал биш)
                  </label>
                  <input
                    className="apikey-input"
                    style={{ width: "100%", marginBottom: 0 }}
                    placeholder={details?.tagline || "Жишээ: Хувь заяаны тулаан..."}
                    value={taglineInput}
                    onChange={(e) => setTaglineInput(e.target.value)}
                  />
                </div>

                {mt === "movie" ? (
                  <div>
                    <label
                      style={{
                        display: "block",
                        fontSize: 12,
                        fontWeight: 600,
                        color: "var(--text2)",
                        marginBottom: 5,
                      }}
                    >
                      Цуглуулгын нэр / Collection
                    </label>
                    <input
                      className="apikey-input"
                      style={{ width: "100%", marginBottom: 0 }}
                      placeholder={
                        details?.belongs_to_collection?.name ||
                        "Жишээ: Жон Уик цуврал"
                      }
                      value={collectionInput}
                      onChange={(e) => setCollectionInput(e.target.value)}
                    />
                  </div>
                ) : (
                  <div>
                    <label
                      style={{
                        display: "block",
                        fontSize: 12,
                        fontWeight: 600,
                        color: "var(--text2)",
                        marginBottom: 5,
                      }}
                    >
                      Цувралын төлөв / Status
                    </label>
                    <input
                      className="apikey-input"
                      style={{ width: "100%", marginBottom: 5 }}
                      placeholder={origTvStatus || "Үргэлжилж буй"}
                      value={statusInput}
                      onChange={(e) => setStatusInput(e.target.value)}
                    />
                    <div style={{ display: "flex", gap: 5, flexWrap: "wrap" }}>
                      {TV_STATUS_PRESETS.map((st) => (
                        <button
                          key={st}
                          type="button"
                          onClick={() => setStatusInput(st)}
                          style={{
                            padding: "2px 8px",
                            borderRadius: 999,
                            fontSize: 10.5,
                            cursor: "pointer",
                            border:
                              statusInput === st
                                ? "1px solid #63cab7"
                                : "1px solid var(--border)",
                            background:
                              statusInput === st
                                ? "rgba(99,202,183,0.16)"
                                : "var(--surface2)",
                            color: statusInput === st ? "#6ee7b7" : "var(--text3)",
                          }}
                        >
                          {st}
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </div>

              {/* Genre Overrides */}
              {rawGenres.length > 0 && (
                <div
                  style={{
                    background: "var(--surface2)",
                    border: "1px solid var(--border)",
                    borderRadius: 10,
                    padding: "11px 13px",
                  }}
                >
                  <div
                    style={{
                      fontSize: 12,
                      fontWeight: 700,
                      color: "var(--text2)",
                      marginBottom: 8,
                    }}
                  >
                    🏷️ Жанрын орчуулга засах
                  </div>
                  <div
                    style={{
                      display: "grid",
                      gridTemplateColumns: "repeat(auto-fill, minmax(190px, 1fr))",
                      gap: 8,
                    }}
                  >
                    {rawGenres.map((gName) => {
                      const gKey = gName.toLowerCase();
                      const defaultMn = translateGenreToMongolian(gName);
                      const val = genreOverrides[gKey] ?? "";
                      return (
                        <div key={gKey}>
                          <div style={{ fontSize: 10.5, color: "var(--text3)", marginBottom: 3 }}>
                            {gName} → {defaultMn}
                          </div>
                          <input
                            className="apikey-input"
                            style={{ width: "100%", marginBottom: 0, padding: "5px 8px", fontSize: 12 }}
                            placeholder={defaultMn}
                            value={val}
                            onChange={(e) =>
                              setGenreOverrides((prev) => ({
                                ...prev,
                                [gKey]: e.target.value,
                              }))
                            }
                          />
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Categories Selection */}
              <div>
                <div
                  style={{
                    fontSize: 12.5,
                    fontWeight: 700,
                    color: "var(--text2)",
                    marginBottom: 8,
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: 8,
                    flexWrap: "wrap",
                  }}
                >
                  <span>
                    {hentaiOnly
                      ? `Хентай төрөл (жанр) сонгох — сонгосон: ${selectedCategories.filter((c) => HENTAI_GENRE_IDS.has(c)).length}`
                      : "Аль ангилалд харуулах вэ? (Олныг сонгож болно)"}
                  </span>
                  <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                    <button
                      type="button"
                      className="btn btn-secondary"
                      disabled={autoTagging}
                      onClick={handleAutoDetectHentaiCategories}
                      style={{
                        padding: "4px 10px",
                        fontSize: 11.5,
                        fontWeight: 700,
                        borderColor: "rgba(244, 63, 94, 0.55)",
                        background: "rgba(244, 63, 94, 0.12)",
                        color: "#fda4af",
                      }}
                      title="AniList болон TMDB шошгуудаас автоматаар төрлүүдийг илрүүлж сонгох"
                    >
                      {autoTagging ? "⏳ Илрүүлж байна…" : "🤖 Автоматаар ангилах"}
                    </button>
                    {hentaiOnly && (
                      <button
                        type="button"
                        onClick={() => setShowLegacyCats((v) => !v)}
                        style={{
                          background: "none",
                          border: "none",
                          color: "var(--text3)",
                          fontSize: 11.5,
                          cursor: "pointer",
                          padding: 0,
                        }}
                      >
                        {showLegacyCats
                          ? "▲ Нуусан ангиллууд хаах"
                          : "▾ Бусад (түр нуусан) ангиллууд"}
                      </button>
                    )}
                  </div>
                </div>

                <input
                  type="search"
                  className="apikey-input"
                  style={{
                    width: "100%",
                    marginBottom: 8,
                    padding: "6px 10px",
                    fontSize: 12,
                  }}
                  placeholder="Ангилал хайх (Maid, Creampie, NTR, 3D, Ванилла...)"
                  value={catSearchQuery}
                  onChange={(e) => setCatSearchQuery(e.target.value)}
                />

                <div
                  style={{
                    display: "flex",
                    flexWrap: "wrap",
                    gap: 6,
                    maxHeight: 220,
                    overflowY: "auto",
                    padding: "2px 2px 4px",
                  }}
                >
                  {(() => {
                    const sourceList = hentaiOnly
                      ? HENTAI_ADMIN_CATEGORIES
                      : ADMIN_CATEGORIES;
                    const q = catSearchQuery.trim().toLowerCase();
                    const filtered = sourceList.filter((cat) => {
                      if (!q) return true;
                      const genre = getHentaiGenreById(cat.id);
                      return (
                        cat.label.toLowerCase().includes(q) ||
                        cat.id.toLowerCase().includes(q) ||
                        (genre?.enLabel || "").toLowerCase().includes(q) ||
                        (genre?.shortLabel || "").toLowerCase().includes(q)
                      );
                    });
                    const sorted = [...filtered].sort((a, b) => {
                      const aActive = selectedCategories.includes(a.id) ? 1 : 0;
                      const bActive = selectedCategories.includes(b.id) ? 1 : 0;
                      if (bActive !== aActive) return bActive - aActive;
                      return 0;
                    });
                    return sorted.map((cat) => {
                      const active = selectedCategories.includes(cat.id);
                      const genre = getHentaiGenreById(cat.id);
                      return (
                        <button
                          key={cat.id}
                          type="button"
                          onClick={() => toggleCategory(cat.id)}
                          style={{
                            padding: "5px 11px",
                            borderRadius: 8,
                            fontSize: 11.5,
                            fontWeight: 600,
                            cursor: "pointer",
                            border: active
                              ? `1px solid ${genre?.accent || "var(--red)"}`
                              : "1px solid var(--border)",
                            background: active
                              ? genre?.accentBg || "rgba(229, 9, 20, 0.18)"
                              : "var(--surface2)",
                            color: active ? "#fff" : "var(--text2)",
                          }}
                        >
                          {active ? "✓ " : ""}
                          {cat.label}
                        </button>
                      );
                    });
                  })()}
                </div>
                {hentaiOnly && showLegacyCats && (
                  <div
                    style={{
                      display: "flex",
                      flexWrap: "wrap",
                      gap: 6,
                      marginTop: 8,
                      paddingTop: 8,
                      borderTop: "1px dashed var(--border)",
                    }}
                  >
                    {LEGACY_NON_HENTAI_CATEGORIES.map((cat) => {
                      const active = selectedCategories.includes(cat.id);
                      return (
                        <button
                          key={cat.id}
                          type="button"
                          onClick={() => toggleCategory(cat.id)}
                          style={{
                            padding: "5px 10px",
                            borderRadius: 8,
                            fontSize: 11.5,
                            fontWeight: 600,
                            cursor: "pointer",
                            opacity: active ? 1 : 0.72,
                            border: active
                              ? "1px solid rgba(245, 158, 11, 0.65)"
                              : "1px solid var(--border)",
                            background: active
                              ? "rgba(245, 158, 11, 0.16)"
                              : "var(--surface2)",
                            color: active ? "#fbbf24" : "var(--text3)",
                          }}
                        >
                          {active ? "✓ " : ""}
                          {cat.label}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Site Visibility Toggle */}
              <label
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: 12,
                  cursor: "pointer",
                  fontSize: 13,
                  fontWeight: 600,
                  color: "var(--text)",
                  background: isHidden
                    ? "rgba(245, 158, 11, 0.12)"
                    : "rgba(16, 185, 129, 0.1)",
                  padding: "11px 14px",
                  borderRadius: 9,
                  border: isHidden
                    ? "1px solid rgba(245, 158, 11, 0.45)"
                    : "1px solid rgba(16, 185, 129, 0.4)",
                }}
              >
                <span style={{ display: "flex", alignItems: "center", gap: 10 }}>
                  <input
                    type="checkbox"
                    checked={!isHidden}
                    onChange={(e) => {
                      const visible = e.target.checked;
                      setIsHidden(!visible);
                      if (!visible) setIsHero(false);
                    }}
                    style={{ width: 16, height: 16, accentColor: "#10b981" }}
                  />
                  <span>
                    {isHidden
                      ? "🙈 Сайтаас нуусан — зөвхөн Админ самбарт харагдана"
                      : "👁 Сайт дээр шууд харуулах — бүх үзэгчдэд нээлттэй"}
                  </span>
                </span>
                <span
                  style={{
                    fontSize: 11,
                    fontWeight: 700,
                    padding: "2px 8px",
                    borderRadius: 999,
                    background: isHidden
                      ? "rgba(245, 158, 11, 0.22)"
                      : "rgba(16, 185, 129, 0.22)",
                    color: isHidden ? "#fbbf24" : "#6ee7b7",
                    whiteSpace: "nowrap",
                  }}
                >
                  {isHidden ? "НУУСАН" : "ИЛ"}
                </span>
              </label>

              {/* Pin to Hero Banner */}
              <label
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 10,
                  cursor: isHidden ? "not-allowed" : "pointer",
                  fontSize: 13,
                  fontWeight: 600,
                  color: "var(--text)",
                  background: "var(--surface2)",
                  padding: "10px 14px",
                  borderRadius: 8,
                  border: "1px solid var(--border)",
                  opacity: isHidden ? 0.55 : 1,
                }}
                title={
                  isHidden
                    ? "Баннер дээр тавихын тулд эхлээд сайтад харуулдаг болгоно уу"
                    : undefined
                }
              >
                <input
                  type="checkbox"
                  checked={isHero && !isHidden}
                  disabled={isHidden}
                  onChange={(e) => setIsHero(e.target.checked)}
                  style={{ width: 16, height: 16, accentColor: "var(--red)" }}
                />
                🔥 Нүүр хуудасны том Баннер (Hero Banner) дээр онцлох
                {isHidden && (
                  <span style={{ fontSize: 11, color: "var(--text3)", fontWeight: 500 }}>
                    (эхлээд сайтад харуулдаг болгоно уу)
                  </span>
                )}
              </label>

              {/* Custom Video Stream URL */}
              <div>
                <label
                  style={{
                    display: "block",
                    fontSize: 12.5,
                    fontWeight: 600,
                    color: "var(--text2)",
                    marginBottom: 5,
                  }}
                >
                  Тусгай Видео Embed / MP4 / M3U8 Линк (Заавал биш — &lt;iframe&gt; шууд нааж болно)
                </label>
                <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
                  <input
                    className="apikey-input"
                    style={{ flex: "1 1 260px", marginBottom: 0 }}
                    placeholder="https://... эсвэл <iframe src=&quot;https://...&quot;></iframe>"
                    value={customVideoUrl}
                    onChange={(e) =>
                      setCustomVideoUrl(normalizeVideoUrlInput(e.target.value))
                    }
                  />
                  <R2VideoUploadButton
                    mediaType={mt}
                    tmdbId={item?.id}
                    label="☁️ R2 руу хуулах"
                    onToast={notify}
                    onUploaded={(publicUrl) => {
                      setCustomVideoUrl(publicUrl);
                      persistCurrentItem({ customVideoUrl: publicUrl });
                    }}
                  />
                </div>
                {mt === "tv" && (
                  <div
                    style={{
                      marginTop: 7,
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                      gap: 8,
                      flexWrap: "wrap",
                      fontSize: 11.5,
                      color: "var(--text3)",
                    }}
                  >
                    <span>
                      Олон ангитай цувралд анги бүрээр (S1E1, S1E2…) тусдаа видео линк оруулж болно:
                    </span>
                    <button
                      type="button"
                      className="btn btn-secondary"
                      onClick={() => setActiveTab("episodes")}
                      style={{
                        padding: "4px 10px",
                        fontSize: 11.5,
                        borderColor: "rgba(16, 185, 129, 0.55)",
                        color: "#6ee7b7",
                      }}
                    >
                      🎬 Анги тус бүрийн линк оруулах →
                    </button>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* TAB 2: TV SEASONS & EPISODES EDITOR */}
          {activeTab === "episodes" && mt === "tv" && (
            <AdminEpisodesEditorTab
              tmdbId={item.id}
              seriesTitle={customTitle || origMainTitle}
              tmdbApiKey={apiKey}
              seasonEntries={resolvedTvData.seasonEntries}
              seasonNames={resolvedTvData.seasonNames}
              initialSeason={subSeason}
              focusedEpisode={focusedEpisode}
              onJumpToSubtitle={(seasonNum, epNum) => {
                setSubSeason(seasonNum);
                setSubEp(epNum);
                setActiveTab("subtitles");
              }}
              onShowToast={notify}
            />
          )}

          {/* TAB 3: SUBTITLES, AI TRANSLATE, UPLOAD & SRT CUE EDITOR */}
          {activeTab === "subtitles" && (
            <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
              <div
                style={{
                  background: "rgba(72, 199, 116, 0.08)",
                  border: "1px solid rgba(72, 199, 116, 0.3)",
                  borderRadius: 10,
                  padding: "13px 15px",
                }}
              >
                <div
                  style={{
                    fontSize: 13,
                    fontWeight: 700,
                    color: "#48c774",
                    marginBottom: 10,
                  }}
                >
                  🇲🇳 Монгол Хадмал (.SRT файл) & AI Багц Орчуулга
                </div>

                {mt === "tv" ? (
                  <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                    {tvMeta?.seasons?.length > 0 && (
                      <div>
                        <div
                          style={{
                            display: "flex",
                            gap: 6,
                            flexWrap: "wrap",
                            marginBottom: 8,
                          }}
                        >
                          {tvMeta.seasons.map((s) => {
                            const active =
                              Number(subSeason) === Number(s.seasonNumber);
                            const subCount = s.episodes.filter((ep) =>
                              hasMongolSubtitle(ep.subKey),
                            ).length;
                            return (
                              <button
                                key={s.seasonNumber}
                                type="button"
                                onClick={() => {
                                  setSubSeason(s.seasonNumber);
                                  setSubEp(1);
                                }}
                                style={{
                                  padding: "4px 10px",
                                  borderRadius: 6,
                                  fontSize: 11.5,
                                  fontWeight: 600,
                                  cursor: "pointer",
                                  border: active
                                    ? "1px solid #48c774"
                                    : "1px solid var(--border)",
                                  background: active
                                    ? "rgba(72,199,116,0.22)"
                                    : "var(--surface2)",
                                  color: active ? "#fff" : "var(--text2)",
                                }}
                              >
                                {s.seasonNumber === 0
                                  ? "Тусгай"
                                  : `${s.seasonNumber}-р бүлэг`}{" "}
                                ({subCount}/{s.episodeCount})
                              </button>
                            );
                          })}
                        </div>

                        {currentSeasonObj?.episodes?.length > 0 && (
                          <div
                            style={{
                              display: "flex",
                              flexWrap: "wrap",
                              gap: 5,
                              maxHeight: 112,
                              overflowY: "auto",
                              padding: 6,
                              background: "rgba(0,0,0,0.22)",
                              borderRadius: 8,
                              border: "1px solid var(--border)",
                            }}
                          >
                            {currentSeasonObj.episodes.map((ep) => {
                              const hasSub = hasMongolSubtitle(ep.subKey);
                              const selected =
                                Number(subSeason) === Number(ep.season) &&
                                Number(subEp) === Number(ep.episode);
                              return (
                                <button
                                  key={ep.subKey}
                                  type="button"
                                  onClick={() => {
                                    setSubSeason(ep.season);
                                    setSubEp(ep.episode);
                                  }}
                                  title={`${ep.episode}-р анги${hasSub ? " (Монгол хадмалтай)" : " (Хадмалгүй)"}`}
                                  style={{
                                    minWidth: 42,
                                    padding: "4px 7px",
                                    borderRadius: 6,
                                    fontSize: 11,
                                    fontWeight: 700,
                                    cursor: "pointer",
                                    border: selected
                                      ? "1.5px solid #fff"
                                      : hasSub
                                        ? "1px solid rgba(72,199,116,0.6)"
                                        : "1px solid var(--border)",
                                    background: hasSub
                                      ? "rgba(72,199,116,0.25)"
                                      : "var(--surface2)",
                                    color: hasSub ? "#6ee7b7" : "var(--text2)",
                                  }}
                                >
                                  {ep.episode}
                                  {hasSub ? " ✓" : ""}
                                </button>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    )}

                    {/* Single episode + manual number controls */}
                    <div
                      style={{
                        display: "flex",
                        alignItems: "center",
                        gap: 10,
                        flexWrap: "wrap",
                      }}
                    >
                      <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                        <span style={{ fontSize: 12, color: "var(--text2)" }}>
                          Бүлэг:
                        </span>
                        <input
                          type="number"
                          min={0}
                          max={50}
                          className="apikey-input"
                          style={{ width: 60, marginBottom: 0, padding: "6px 8px" }}
                          value={subSeason}
                          onChange={(e) =>
                            setSubSeason(Math.max(0, Number(e.target.value) || 0))
                          }
                        />
                      </div>
                      <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                        <span style={{ fontSize: 12, color: "var(--text2)" }}>
                          Анги:
                        </span>
                        <input
                          type="number"
                          min={1}
                          max={500}
                          className="apikey-input"
                          style={{ width: 60, marginBottom: 0, padding: "6px 8px" }}
                          value={subEp}
                          onChange={(e) =>
                            setSubEp(Math.max(1, Number(e.target.value) || 1))
                          }
                        />
                      </div>
                      <AdminSrtUploadButton
                        subKey={`tv_${item.id}_s${subSeason}e${subEp}`}
                        title={`${baseItem.title || baseItem.name} S${subSeason}E${subEp}`}
                        compact
                      />
                    </div>

                    {/* Bulk Multi-File SRT Drop/Upload */}
                    <div
                      onDragOver={(e) => {
                        e.preventDefault();
                        setDragOverSrt(true);
                      }}
                      onDragLeave={() => setDragOverSrt(false)}
                      onDrop={(e) => {
                        e.preventDefault();
                        setDragOverSrt(false);
                        handleBulkSrtFiles(e.dataTransfer?.files);
                      }}
                      style={{
                        border: dragOverSrt
                          ? "1.5px dashed #48c774"
                          : "1px dashed rgba(255,255,255,0.2)",
                        background: dragOverSrt
                          ? "rgba(72,199,116,0.14)"
                          : "rgba(0,0,0,0.18)",
                        borderRadius: 8,
                        padding: "8px 12px",
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "space-between",
                        gap: 10,
                        flexWrap: "wrap",
                      }}
                    >
                      <span style={{ fontSize: 11.5, color: "var(--text2)" }}>
                        📂 Олон ангийн <code>.srt</code> файл бөөнөөр чирч оруулах (ж:
                        S01E01.srt, 02.srt)
                      </span>
                      <label
                        className="btn btn-secondary"
                        style={{
                          padding: "4px 10px",
                          fontSize: 11.5,
                          cursor: bulkSrtUploading ? "default" : "pointer",
                        }}
                      >
                        {bulkSrtUploading
                          ? "⏳ Оруулж байна…"
                          : "📁 Олон .SRT сонгох"}
                        <input
                          type="file"
                          multiple
                          accept=".srt,.vtt"
                          disabled={bulkSrtUploading}
                          style={{ display: "none" }}
                          onChange={(e) => {
                            handleBulkSrtFiles(e.target.files);
                            e.target.value = "";
                          }}
                        />
                      </label>
                      {bulkSrtStatus && (
                        <div
                          style={{
                            width: "100%",
                            fontSize: 11.5,
                            color: "#6ee7b7",
                          }}
                        >
                          {bulkSrtStatus}
                        </div>
                      )}
                    </div>
                  </div>
                ) : (
                  <AdminSrtUploadButton
                    subKey={`movie_${item.id}`}
                    title={baseItem.title || baseItem.name}
                    compact
                  />
                )}

                <AdminSrtDownloadPanel
                  item={baseItem}
                  mediaType={mt}
                  title={customTitle || origMainTitle}
                  tmdbApiKey={apiKey}
                  tvMeta={tvMeta}
                  selectedSeason={subSeason}
                  selectedEpisode={subEp}
                  onShowToast={notify}
                />

                <AiSubtitleBatchPanel
                  item={baseItem}
                  tmdbApiKey={apiKey}
                  selectedSeason={subSeason}
                  selectedEpisode={subEp}
                  onShowToast={notify}
                  onMetadataTranslated={applyTranslatedMetadata}
                />
              </div>

              {/* Built-in SRT Cue & Timing Editor */}
              <AdminSrtEditorPanel
                subKey={activeSubKey}
                mediaTitle={customTitle || origMainTitle}
                episodeLabel={mt === "tv" ? `S${subSeason}E${subEp}` : "Кино"}
                onShowToast={notify}
              />
            </div>
          )}

          {/* TAB 4: CAST & CREW EDITOR */}
          {activeTab === "cast" && (
            <AdminCastEditorTab
              tmdbId={item.id}
              mediaType={mt}
              tmdbApiKey={apiKey}
              credits={credits}
              creators={details?.created_by || item?.created_by || []}
              onShowToast={notify}
            />
          )}

          {/* TAB 5: POSTER & BACKDROP EDITOR */}
          {activeTab === "images" && (
            <AdminImageEditor
              tmdbId={item.id}
              mediaType={mt}
              tmdbApiKey={apiKey}
              originalTitle={origMainTitle}
              mongolianTitle={customTitle}
              posterPath={customPosterPath}
              backdropPath={customBackdropPath}
              originalPosterPath={
                baseItem.originalPosterPath ?? baseItem.poster_path
              }
              originalBackdropPath={
                baseItem.originalBackdropPath ?? baseItem.backdrop_path
              }
              onChangePoster={setCustomPosterPath}
              onChangeBackdrop={setCustomBackdropPath}
              onTranslatedTitle={(t) => {
                if (!customTitle && t) setCustomTitle(t);
              }}
              onAiPosterApplied={applyGeneratedPoster}
            />
          )}

          {/* TAB 6: GEMINI & SOURCE SUBTITLE KEYS */}
          {activeTab === "keys" && (
            <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
              <GeminiKeyManagerPanel onShowToast={notify} />

              <div
                style={{
                  background: "var(--surface2)",
                  border: "1px solid var(--border)",
                  borderRadius: 12,
                  padding: "14px 16px",
                  display: "flex",
                  flexDirection: "column",
                  gap: 10,
                }}
              >
                <div style={{ fontSize: 13.5, fontWeight: 700, color: "#fff" }}>
                  🌐 Эх хадмал татах API Түлхүүрүүд (Wyzie & SubDL — Заавал биш)
                </div>
                <div style={{ fontSize: 11.5, color: "var(--text3)" }}>
                  OpenSubtitles үнэгүй ажилладаг. Wyzie эсвэл SubDL түлхүүр нэмбэл эх хадмал олдох магадлал улам нэмэгдэнэ.
                </div>
                <div
                  style={{
                    display: "grid",
                    gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))",
                    gap: 10,
                  }}
                >
                  <div>
                    <label
                      style={{
                        display: "block",
                        fontSize: 11,
                        color: "var(--text2)",
                        marginBottom: 4,
                      }}
                    >
                      Wyzie API Key
                    </label>
                    <input
                      type="password"
                      className="apikey-input"
                      style={{ width: "100%", marginBottom: 0 }}
                      placeholder="wyzie-..."
                      value={wyzieKey}
                      onChange={(e) => setWyzieKey(e.target.value)}
                    />
                  </div>
                  <div>
                    <label
                      style={{
                        display: "block",
                        fontSize: 11,
                        color: "var(--text2)",
                        marginBottom: 4,
                      }}
                    >
                      SubDL API Key
                    </label>
                    <input
                      type="password"
                      className="apikey-input"
                      style={{ width: "100%", marginBottom: 0 }}
                      placeholder="SubDL API Key..."
                      value={subdlKey}
                      onChange={(e) => setSubdlKey(e.target.value)}
                    />
                  </div>
                </div>
                <div>
                  <button
                    type="button"
                    className="btn btn-secondary"
                    disabled={savingSubKeys}
                    onClick={handleSaveSourceSubKeys}
                    style={{ padding: "6px 14px", fontSize: 12 }}
                  >
                    {savingSubKeys ? "⏳ Хадгалж байна…" : "💾 Эх хадмалын түлхүүр хадгалах"}
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Sticky Studio Footer */}
        <div className="admin-studio-footer">
          <button
            type="button"
            className="btn btn-ghost"
            onClick={onClose}
            style={{ justifyContent: "center" }}
          >
            Хаах
          </button>
          {existing && (
            <button
              type="button"
              className="btn btn-ghost"
              style={{
                color: "#ff4d4f",
                borderColor: "rgba(255,77,79,0.4)",
                justifyContent: "center",
              }}
              onClick={handleRemoveFromCatalog}
            >
              🗑 Сайтаас хасах
            </button>
          )}
          <button
            type="button"
            className="btn btn-primary"
            disabled={saving}
            style={{ flex: 1, justifyContent: "center", minWidth: 200 }}
            onClick={handleSaveItem}
          >
            {saving
              ? "⏳ Хадгалж байна…"
              : existing
                ? "✓ Бүх өөрчлөлтийг хадгалах"
                : isHidden
                  ? "🙈 Ноорог (Нуусан) хэлбэрээр хадгалах"
                  : "➕ Вэбсайтад нэмэх & Хадгалах"}
          </button>
        </div>
      </div>
    </div>
  );
}
