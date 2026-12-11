import { useState, useEffect, useCallback, useMemo, useRef } from "react";
import { imgUrl, tmdbFetch } from "../utils/api";
import {
  ADMIN_CATEGORIES,
  HENTAI_ADMIN_CATEGORIES,
  HENTAI_GENRE_IDS,
  ADULT_MOVIE_GENRE_IDS,
  KINO_CATEGORY_ID,
  KINO_GENRE_IDS,
  LEGACY_NON_HENTAI_CATEGORIES,
  isHentaiOnlyMode,
  getAdminItem,
  getHentaiGenreById,
  getAdultMovieGenreById,
  getKinoGenreById,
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

export function detectVideoUrlKind(url = "") {
  const clean = String(url || "").trim();
  if (!clean) return null;
  if (
    /(?:cdn\.uzverse\.site|\.r2\.dev|cloudflarestorage\.com|r2-media[^/]*\.workers\.dev\/v\/|\/storage\/v1\/object\/public\/)/i.test(
      clean,
    )
  ) {
    return { id: "r2", label: "R2 / Direct", tone: "ok" };
  }
  if (/\.m3u8(?:$|[?#])/i.test(clean)) {
    return { id: "hls", label: "HLS (.m3u8)", tone: "ok" };
  }
  if (/\.(mp4|webm|mov|m4v|mkv|ogv|ogg)(?:$|[?#])/i.test(clean)) {
    return { id: "mp4", label: "MP4 / Direct", tone: "ok" };
  }
  if (/^https?:\/\//i.test(clean)) {
    return { id: "embed", label: "Embed / Iframe", tone: "info" };
  }
  return { id: "invalid", label: "Буруу линк", tone: "warn" };
}

export function computeStudioReadiness({
  mediaType = "movie",
  hasMnTitle = false,
  hasMnOverview = false,
  selectedCategories = [],
  hentaiOnly = true,
  posterPath = "",
  customVideoUrl = "",
  epTranslations = {},
  totalTvEps = 0,
  subbedCount = 0,
} = {}) {
  const isPrivateAnimeCats =
    selectedCategories.includes("anime") &&
    !selectedCategories.includes("hentai") &&
    !selectedCategories.includes("adult") &&
    !selectedCategories.includes("kino") &&
    !selectedCategories.some((c) => KINO_GENRE_IDS.has(c)) &&
    !selectedCategories.some((c) => HENTAI_GENRE_IDS.has(c));
  const isAdminKinoCats =
    !isPrivateAnimeCats &&
    (selectedCategories.includes("kino") ||
      selectedCategories.some((c) => KINO_GENRE_IDS.has(c))) &&
    !selectedCategories.includes("hentai") &&
    !selectedCategories.includes("adult") &&
    !selectedCategories.some((c) => HENTAI_GENRE_IDS.has(c));
  const isAdultMovieCats =
    !isPrivateAnimeCats &&
    !isAdminKinoCats &&
    (selectedCategories.includes("adult") ||
      selectedCategories.some((c) => ADULT_MOVIE_GENRE_IDS.has(c))) &&
    !selectedCategories.includes("hentai") &&
    !selectedCategories.some((c) => HENTAI_GENRE_IDS.has(c));
  const genreCount = isPrivateAnimeCats
    ? 1
    : isAdminKinoCats
      ? Math.max(
          1,
          selectedCategories.filter((c) => KINO_GENRE_IDS.has(c)).length,
        )
      : isAdultMovieCats
        ? Math.max(
            1,
            selectedCategories.filter((c) => ADULT_MOVIE_GENRE_IDS.has(c)).length,
          )
        : hentaiOnly
          ? selectedCategories.filter((c) => HENTAI_GENRE_IDS.has(c)).length
          : selectedCategories.length;

  const videoKind = detectVideoUrlKind(customVideoUrl);
  const hasMovieVideo = Boolean(videoKind && videoKind.id !== "invalid");

  let tvVideoCount = 0;
  if (mediaType === "tv" && epTranslations && typeof epTranslations === "object") {
    for (const [k, v] of Object.entries(epTranslations)) {
      if (/^s\d+e\d+$/i.test(k) && v && String(v.videoUrl || "").trim()) {
        tvVideoCount += 1;
      }
    }
  }
  const hasVideo =
    mediaType === "tv" ? tvVideoCount > 0 || hasMovieVideo : hasMovieVideo;

  const items = [
    {
      id: "meta",
      label: "Монгол нэр & тайлбар",
      done: Boolean(hasMnTitle && hasMnOverview),
      detail:
        hasMnTitle && hasMnOverview
          ? "Бүрэн"
          : hasMnTitle
            ? "Тайлбар дутуу"
            : "Дутуу",
      tab: "general",
      focus: "title",
    },
    {
      id: "genres",
      label: isPrivateAnimeCats
        ? "Анимэ хэсэг"
        : isAdminKinoCats
          ? "Кино төрөл (Админ)"
          : isAdultMovieCats
            ? "18+ Кино төрөл"
            : hentaiOnly
              ? "Хентай төрөл"
              : "Ангилал",
      done: genreCount > 0,
      detail: isPrivateAnimeCats
        ? "🎌 Нууц Анимэ"
        : isAdminKinoCats
          ? "🎬🔒 Админ Кино"
          : isAdultMovieCats
            ? "🔞 18+ Кино"
            : genreCount > 0
              ? `${genreCount} сонгосон`
              : "Сонгоогүй",
      tab: "general",
      focus: "genres",
    },
    {
      id: "poster",
      label: "Постер зураг",
      done: Boolean(String(posterPath || "").trim()),
      detail: posterPath ? "Бэлэн" : "Дутуу",
      tab: "images",
      focus: null,
    },
    {
      id: "video",
      label: "Видео линк / R2",
      done: hasVideo,
      detail:
        mediaType === "tv"
          ? tvVideoCount > 0
            ? `${tvVideoCount}${totalTvEps ? `/${totalTvEps}` : ""} анги`
            : hasMovieVideo
              ? videoKind.label
              : "Дутуу"
          : hasMovieVideo
            ? videoKind.label
            : videoKind?.id === "invalid"
              ? "Буруу линк"
              : "Дутуу",
      tab: mediaType === "tv" ? "episodes" : "general",
      focus: mediaType === "tv" ? null : "video",
    },
    {
      id: "subtitles",
      label: "Монгол хадмал",
      done: subbedCount > 0,
      detail:
        mediaType === "tv"
          ? `${subbedCount}/${totalTvEps || "?"} анги`
          : subbedCount > 0
            ? "Орсон"
            : "Дутуу",
      tab: "subtitles",
      focus: null,
    },
  ];

  const readyCount = items.filter((it) => it.done).length;
  const pct = Math.round((readyCount / items.length) * 100);
  return { items, readyCount, totalCount: items.length, pct };
}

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
    if (item?._presetCategory === "anime" || guessed.includes("anime")) {
      return ["anime"];
    }
    if (item?._presetCategory === "kino" || guessed.includes("kino")) {
      return Array.from(
        new Set([
          KINO_CATEGORY_ID,
          ...guessed.filter(
            (c) => c === KINO_CATEGORY_ID || c === "featured" || KINO_GENRE_IDS.has(c),
          ),
        ]),
      );
    }
    if (item?._presetCategory === "adult" || guessed.includes("adult")) {
      return Array.from(
        new Set([
          "adult",
          ...guessed.filter(
            (c) => c === "adult" || c === "featured" || ADULT_MOVIE_GENRE_IDS.has(c),
          ),
        ]),
      );
    }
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
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [confirmCloseDirty, setConfirmCloseDirty] = useState(false);
  const [showOrigOverview, setShowOrigOverview] = useState(false);
  const [showExtraMeta, setShowExtraMeta] = useState(() =>
    Boolean(richMeta?.tagline || richMeta?.collectionName || richMeta?.status),
  );
  const [copiedId, setCopiedId] = useState(false);

  const mainScrollRef = useRef(null);
  const titleInputRef = useRef(null);
  const videoInputRef = useRef(null);
  const genresSectionRef = useRef(null);

  const makeSnapshot = (vals) =>
    JSON.stringify({
      t: String(vals.customTitle || ""),
      o: String(vals.customOverview || ""),
      tl: String(vals.taglineInput || ""),
      c: String(vals.collectionInput || ""),
      st: String(vals.statusInput || ""),
      v: String(vals.customVideoUrl || ""),
      p: String(vals.customPosterPath || ""),
      b: String(vals.customBackdropPath || ""),
      h: Boolean(vals.isHidden),
      hr: Boolean(vals.isHero),
      cats: [...(vals.selectedCategories || [])].sort(),
      g: vals.genreOverrides || {},
    });

  const [savedSnapshot, setSavedSnapshot] = useState(() =>
    makeSnapshot({
      customTitle: existing?.customTitle || cachedMeta?.title || richMeta?.title || "",
      customOverview:
        existing?.customOverview ||
        cachedMeta?.overview ||
        richMeta?.overview ||
        "",
      taglineInput: richMeta?.tagline || "",
      collectionInput: richMeta?.collectionName || "",
      statusInput: richMeta?.status || "",
      customVideoUrl: existing?.customVideoUrl || "",
      customPosterPath: existing?.poster_path || item?.poster_path || "",
      customBackdropPath: existing?.backdrop_path || item?.backdrop_path || "",
      isHidden: existing
        ? isCatalogItemHidden(existing)
        : storage.get("adminPublishImmediatelyOnAdd") === false,
      isHero: !isCatalogItemHidden(existing) && Boolean(existing?.isHero),
      selectedCategories: existing?.categories?.length
        ? existing.categories
        : (() => {
            const guessed = guessDefaultAdminCategories(item, mt);
            if (item?._presetCategory === "anime" || guessed.includes("anime")) {
              return ["anime"];
            }
            if (item?._presetCategory === "kino" || guessed.includes("kino")) {
              return Array.from(
                new Set([
                  KINO_CATEGORY_ID,
                  ...guessed.filter(
                    (c) =>
                      c === KINO_CATEGORY_ID ||
                      c === "featured" ||
                      KINO_GENRE_IDS.has(c),
                  ),
                ]),
              );
            }
            if (item?._presetCategory === "adult" || guessed.includes("adult")) {
              return Array.from(
                new Set([
                  "adult",
                  ...guessed.filter(
                    (c) =>
                      c === "adult" ||
                      c === "featured" ||
                      ADULT_MOVIE_GENRE_IDS.has(c),
                  ),
                ]),
              );
            }
            return hentaiOnly
              ? Array.from(
                  new Set([
                    "hentai",
                    ...guessed.filter(
                      (c) =>
                        c === "hentai" || c === "featured" || HENTAI_GENRE_IDS.has(c),
                    ),
                  ]),
                )
              : guessed;
          })(),
      genreOverrides: richMeta?.genres || {},
    }),
  );

  const currentSnapshot = makeSnapshot({
    customTitle,
    customOverview,
    taglineInput,
    collectionInput,
    statusInput,
    customVideoUrl,
    customPosterPath,
    customBackdropPath,
    isHidden,
    isHero,
    selectedCategories,
    genreOverrides,
  });
  const isDirty = currentSnapshot !== savedSnapshot;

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
    if (mainScrollRef.current) {
      mainScrollRef.current.scrollTop = 0;
    }
  }, [activeTab]);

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

  // Keyboard shortcuts: Ctrl+S (save), Ctrl+Shift+S (save & stay), Escape (guarded close)
  const saveHandlerRef = useRef(null);
  const requestCloseRef = useRef(null);
  useEffect(() => {
    const onKey = (e) => {
      if ((e.ctrlKey || e.metaKey) && String(e.key || "").toLowerCase() === "s") {
        e.preventDefault();
        saveHandlerRef.current?.({ keepOpen: Boolean(e.shiftKey) });
        return;
      }
      if (e.key === "Escape" && !autoPreparing) {
        if (confirmCloseDirty) {
          setConfirmCloseDirty(false);
        } else if (confirmDelete) {
          setConfirmDelete(false);
        } else {
          requestCloseRef.current?.();
        }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [autoPreparing, confirmCloseDirty, confirmDelete]);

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

  const baseItem = useMemo(
    () =>
      existing || {
        ...(item || {}),
        ...(details || {}),
        media_type: mt,
        originalPosterPath: item?.poster_path || details?.poster_path || null,
        originalBackdropPath:
          item?.backdrop_path || details?.backdrop_path || null,
      },
    [existing, item, details, mt],
  );

  if (!item?.id) return null;

  const toggleCategory = (catId) => {
    setSelectedCategories((prev) => {
      if (prev.includes(catId)) {
        const next = prev.filter((c) => c !== catId);
        return next.length > 0 ? next : hentaiOnly ? ["hentai"] : ["featured"];
      }
      if (catId === "anime") {
        return [
          ...prev.filter(
            (c) =>
              c !== "hentai" &&
              c !== "adult" &&
              c !== "kino" &&
              !ADULT_MOVIE_GENRE_IDS.has(c) &&
              !KINO_GENRE_IDS.has(c) &&
              !HENTAI_GENRE_IDS.has(c),
          ),
          "anime",
        ];
      }
      if (catId === "kino" || KINO_GENRE_IDS.has(catId)) {
        const cleaned = prev.filter(
          (c) =>
            c !== "anime" &&
            c !== "hentai" &&
            c !== "adult" &&
            !ADULT_MOVIE_GENRE_IDS.has(c) &&
            !HENTAI_GENRE_IDS.has(c),
        );
        if (KINO_GENRE_IDS.has(catId) && !cleaned.includes("kino")) {
          return [...cleaned, "kino", catId];
        }
        return [...cleaned, catId];
      }
      if (catId === "adult" || ADULT_MOVIE_GENRE_IDS.has(catId)) {
        const cleaned = prev.filter(
          (c) =>
            c !== "anime" &&
            c !== "kino" &&
            c !== "hentai" &&
            !KINO_GENRE_IDS.has(c) &&
            !HENTAI_GENRE_IDS.has(c),
        );
        if (ADULT_MOVIE_GENRE_IDS.has(catId) && !cleaned.includes("adult")) {
          return [...cleaned, "adult", catId];
        }
        return [...cleaned, catId];
      }
      const cleaned =
        catId === "hentai" || HENTAI_GENRE_IDS.has(catId)
          ? prev.filter(
              (c) =>
                c !== "anime" &&
                c !== "adult" &&
                c !== "kino" &&
                !ADULT_MOVIE_GENRE_IDS.has(c) &&
                !KINO_GENRE_IDS.has(c),
            )
          : prev;
      if (HENTAI_GENRE_IDS.has(catId) && !cleaned.includes("hentai")) {
        return [...cleaned, "hentai", catId];
      }
      return [...cleaned, catId];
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
              getHentaiGenreById(id)?.shortLabel ||
              getHentaiGenreById(id)?.label ||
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

  const handleSaveItem = async ({
    keepOpen = false,
    publishNow = false,
  } = {}) => {
    if (saving) return;
    setSaving(true);
    try {
      const nextHidden = publishNow ? false : isHidden;
      if (publishNow && isHidden) {
        setIsHidden(false);
      }
      persistCurrentItem({ isHidden: nextHidden });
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
      setSavedSnapshot(
        makeSnapshot({
          customTitle,
          customOverview,
          taglineInput,
          collectionInput,
          statusInput,
          customVideoUrl,
          customPosterPath,
          customBackdropPath,
          isHidden: nextHidden,
          isHero: nextHidden ? false : isHero,
          selectedCategories,
          genreOverrides,
        }),
      );
      setConfirmCloseDirty(false);
      notify(
        publishNow
          ? "🚀 Хадгалагдаж Сайт дээр шууд ил боллоо!"
          : keepOpen
            ? "✓ Хадгалагдлаа — үргэлжлүүлэн засах боломжтой!"
            : "✓ Бүх өөрчлөлт амжилттай хадгалагдаж синк хийгдлээ!",
      );
      if (!keepOpen) {
        onClose?.();
      }
    } finally {
      setSaving(false);
    }
  };
  saveHandlerRef.current = handleSaveItem;

  const requestClose = () => {
    if (isDirty) {
      setConfirmCloseDirty(true);
      return;
    }
    onClose?.();
  };
  requestCloseRef.current = requestClose;

  const handleCopyTmdbId = () => {
    try {
      navigator.clipboard?.writeText?.(String(item.id));
    } catch {}
    setCopiedId(true);
    notify(`📋 TMDB ID хуулагдлаа: ${item.id}`);
    setTimeout(() => setCopiedId(false), 1800);
  };

  const handleJumpToReadinessItem = (step) => {
    if (step.tab && step.tab !== activeTab) {
      setActiveTab(step.tab);
    }
    setTimeout(() => {
      if (step.focus === "title") {
        titleInputRef.current?.focus?.();
        titleInputRef.current?.scrollIntoView?.({ behavior: "smooth", block: "center" });
      } else if (step.focus === "video") {
        videoInputRef.current?.focus?.();
        videoInputRef.current?.scrollIntoView?.({ behavior: "smooth", block: "center" });
      } else if (step.focus === "genres") {
        genresSectionRef.current?.scrollIntoView?.({ behavior: "smooth", block: "center" });
      }
    }, 60);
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
      /\.(srt|vtt|ass|ssa|txt)$/i.test(f.name),
    );
    if (files.length === 0) return;

    setBulkSrtUploading(true);
    setBulkSrtStatus(`0/${files.length} файл оруулж байна…`);

    let uploaded = 0;
    const skipped = [];
    const errors = [];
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
        const saved = await uploadMongolSrtFile({
          key,
          file,
          title: `${baseTitle} S${targetSeason}E${targetEp}`,
        });
        if (saved && saved.dbOk === false && saved.dbError) {
          errors.push(`${file.name}: ${saved.dbError}`);
        }
        uploaded++;
      } catch (err) {
        errors.push(`${file.name}: ${err?.message || "алдаа"}`);
        skipped.push(file.name);
      }
    }

    setBulkSrtUploading(false);
    const summary =
      errors.length > 0
        ? `⚠️ ${uploaded} анги орлоо, алдаа (${errors.length}): ${errors.slice(0, 2).join(" | ")}`
        : skipped.length > 0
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

  const readiness = computeStudioReadiness({
    mediaType: mt,
    hasMnTitle,
    hasMnOverview,
    selectedCategories,
    hentaiOnly,
    posterPath: customPosterPath || baseItem.poster_path,
    customVideoUrl,
    epTranslations,
    totalTvEps,
    subbedCount,
  });
  const videoKind = detectVideoUrlKind(customVideoUrl);
  const previewTitle = customTitle || origMainTitle;
  const previewYear = (
    details?.release_date ||
    details?.first_air_date ||
    baseItem.release_date ||
    baseItem.first_air_date ||
    ""
  ).slice(0, 4);
  const previewRating = Number(
    details?.vote_average ?? baseItem.vote_average ?? 0,
  );
  const isPrivateAnimeItem =
    selectedCategories.includes("anime") &&
    !selectedCategories.includes("hentai") &&
    !selectedCategories.includes("adult") &&
    !selectedCategories.includes("kino") &&
    !selectedCategories.some((c) => KINO_GENRE_IDS.has(c)) &&
    !selectedCategories.some((c) => HENTAI_GENRE_IDS.has(c));
  const isAdminKinoItem =
    !isPrivateAnimeItem &&
    (selectedCategories.includes("kino") ||
      selectedCategories.some((c) => KINO_GENRE_IDS.has(c))) &&
    !selectedCategories.includes("hentai") &&
    !selectedCategories.includes("adult") &&
    !selectedCategories.some((c) => HENTAI_GENRE_IDS.has(c));
  const selectedGenreIds = hentaiOnly
    ? selectedCategories.filter(
        (c) =>
          c === "anime" ||
          c === "adult" ||
          c === "kino" ||
          ADULT_MOVIE_GENRE_IDS.has(c) ||
          KINO_GENRE_IDS.has(c) ||
          HENTAI_GENRE_IDS.has(c),
      )
    : selectedCategories;
  const primaryGenreLabel = isPrivateAnimeItem
    ? "Анимэ"
    : selectedGenreIds.length > 0
      ? getKinoGenreById(selectedGenreIds[0])?.shortLabel ||
        getAdultMovieGenreById(selectedGenreIds[0])?.shortLabel ||
        getHentaiGenreById(selectedGenreIds[0])?.shortLabel ||
        getHentaiGenreById(selectedGenreIds[0])?.label ||
        ADMIN_CATEGORIES.find((c) => c.id === selectedGenreIds[0])?.label ||
        ""
      : rawGenres[0]
        ? translateGenreToMongolian(rawGenres[0])
        : "";
  const tmdbExternalUrl = `https://www.themoviedb.org/${mt}/${item.id}`;
  const titleCharLen = customTitle.trim().length;
  const overviewCharLen = customOverview.trim().length;

  return (
    <div
      className="studio-backdrop"
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          requestClose();
        }
      }}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="admin-studio-modal studio-modal"
      >
        {/* Slim Sticky Studio Header */}
        <div className="admin-studio-header studio-header">
          <div className="studio-header-top">
            <div className="studio-header-identity">
              {(customPosterPath || baseItem.poster_path) && (
                <button
                  type="button"
                  className="studio-header-thumb-btn"
                  onClick={() => setActiveTab("images")}
                  title="Постер & Зураг засах"
                >
                  <img
                    src={imgUrl(customPosterPath || baseItem.poster_path, "w185")}
                    alt=""
                    className="studio-header-thumb"
                  />
                </button>
              )}
              <div className="studio-header-meta">
                <div className="studio-header-title-row">
                  <span className="studio-header-title">{previewTitle}</span>
                  {isDirty && (
                    <span className="studio-dirty-pill">● Хадгалаагүй</span>
                  )}
                </div>
                <div className="studio-header-sub">
                  <button
                    type="button"
                    className="studio-id-chip"
                    onClick={handleCopyTmdbId}
                    title="TMDB ID хуулах"
                  >
                    {copiedId ? "✓ Хуулсан" : `TMDB #${item.id}`}
                  </button>
                  <span className="studio-meta-sep">•</span>
                  <span>
                    {mt === "tv" ? "Олон ангит цуврал" : "Бүрэн хэмжээний кино"}
                  </span>
                  <span className="studio-meta-sep">•</span>
                  <span
                    className={`studio-vis-pill ${
                      isHidden ? "studio-vis-pill--draft" : "studio-vis-pill--live"
                    }`}
                  >
                    {existing
                      ? isHidden
                        ? "🙈 Ноорог (Нуусан)"
                        : "👁 Сайтад ил"
                      : isHidden
                        ? "🙈 Шинэ ноорог"
                        : "✨ Шинээр нэмэх"}
                  </span>
                  {isPrivateAnimeItem && (
                    <span
                      className="kat-badge-anime"
                      title="Энгийн хэрэглэгчдэд харагдахгүй — зөвхөн Анимэ эрхтэй хүмүүст харагдана"
                    >
                      🎌🔒 Нууц Анимэ
                    </span>
                  )}
                  {isAdminKinoItem && (
                    <span
                      className="kat-badge-kino"
                      title="Энгийн хэрэглэгч болон VIP гишүүдэд харагдахгүй — зөвхөн Админд харагдана"
                    >
                      🎬🔒 Зөвхөн Админ Кино
                    </span>
                  )}
                  <a
                    href={tmdbExternalUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="studio-ext-link"
                    title="TMDB дээр нээх"
                  >
                    TMDB ↗
                  </a>
                </div>
              </div>
            </div>

            <button
              type="button"
              className="btn btn-ghost studio-close-btn"
              onClick={requestClose}
              title="Хаах (Esc)"
              aria-label="Хаах"
            >
              ✕
            </button>
          </div>

          {/* Studio Tab Bar */}
          <div className="admin-studio-tabs studio-tabs" role="tablist">
            {tabs.map((tab) => {
              const active = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setActiveTab(tab.id)}
                  className={`admin-studio-tab studio-tab${active ? " active" : ""}`}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>
        </div>

        {/* 2-Column Studio Workbench */}
        <div className="studio-workbench">
          {/* Scrollable Main Left Workspace */}
          <div ref={mainScrollRef} className="admin-studio-body studio-main">
            {localToast && (
              <div className="studio-inline-toast" role="status">
                {localToast}
              </div>
            )}

            {/* TAB 1: GENERAL & METADATA */}
            {activeTab === "general" && (
              <div className="studio-stack">
                {/* Section 1: Title & Overview */}
                <section className="studio-card">
                  <div className="studio-card-head">
                    <div className="studio-card-title">
                      <span>📝 Нэр & Тайлбар</span>
                      <span
                        className={`studio-badge ${
                          hasMnTitle && hasMnOverview
                            ? "studio-badge--ok"
                            : "studio-badge--warn"
                        }`}
                      >
                        {hasMnTitle && hasMnOverview ? "✓ МН Бүрэн" : "⚠ МН Дутуу"}
                      </span>
                    </div>
                    {origMainTitle && customTitle !== origMainTitle && (
                      <button
                        type="button"
                        className="studio-link-btn"
                        onClick={() => setCustomTitle(origMainTitle)}
                      >
                        ↺ Эх нэр ({origMainTitle})
                      </button>
                    )}
                  </div>

                  <div className="studio-field">
                    <div className="studio-field-head">
                      <label htmlFor="studio-title-input" className="studio-label">
                        Монгол нэр / Гарчиг
                      </label>
                      <span
                        className={`studio-counter${titleCharLen > 60 ? " warn" : ""}`}
                      >
                        {titleCharLen} тэмдэгт
                      </span>
                    </div>
                    <input
                      id="studio-title-input"
                      ref={titleInputRef}
                      className="apikey-input studio-input"
                      placeholder={origMainTitle}
                      value={customTitle}
                      onChange={(e) => setCustomTitle(e.target.value)}
                    />
                  </div>

                  <div className="studio-field">
                    <div className="studio-field-head">
                      <label htmlFor="studio-overview-input" className="studio-label">
                        Монгол тайлбар
                      </label>
                      <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                        {origMainOverview && (
                          <button
                            type="button"
                            className="studio-link-btn"
                            onClick={() => setShowOrigOverview((v) => !v)}
                          >
                            {showOrigOverview ? "▲ Эх тайлбар нуух" : "▾ Эх тайлбар харах"}
                          </button>
                        )}
                        <span className="studio-counter">{overviewCharLen} тэмдэгт</span>
                      </div>
                    </div>
                    <textarea
                      id="studio-overview-input"
                      className="apikey-input studio-textarea"
                      placeholder={origMainOverview || "Киноны товч агуулга..."}
                      value={customOverview}
                      onChange={(e) => setCustomOverview(e.target.value)}
                    />
                    {origMainOverview && showOrigOverview && (
                      <div className="studio-orig-box">
                        <span className="studio-orig-tag">Эх тайлбар</span>
                        {origMainOverview}
                      </div>
                    )}
                  </div>
                </section>

                {/* Section 2: Elevated Video Stream & R2 Upload */}
                <section className="studio-card">
                  <div className="studio-card-head">
                    <div className="studio-card-title">
                      <span>🎬 Видео линк & R2 Upload</span>
                      {videoKind ? (
                        <span className={`studio-badge studio-badge--${videoKind.tone}`}>
                          {videoKind.tone === "ok" ? "✓ " : ""}
                          {videoKind.label}
                        </span>
                      ) : (
                        <span className="studio-badge studio-badge--muted">
                          Оруулаагүй
                        </span>
                      )}
                    </div>
                    {mt === "tv" && (
                      <button
                        type="button"
                        className="btn btn-secondary studio-mini-cta"
                        onClick={() => setActiveTab("episodes")}
                      >
                        Анги тус бүрийн линк →
                      </button>
                    )}
                  </div>

                  <div className="studio-video-row">
                    <input
                      ref={videoInputRef}
                      className="apikey-input studio-input"
                      style={{ flex: "1 1 240px" }}
                      placeholder='https://... (.mp4, .m3u8) эсвэл <iframe src="..."> шууд наана уу'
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
                </section>

                {/* Section 3: Genres / Categories with Pinned Selected Strip */}
                <section className="studio-card" ref={genresSectionRef}>
                  <div className="studio-card-head">
                    <div className="studio-card-title">
                      <span>
                        🏷️{" "}
                        {hentaiOnly
                          ? `Хентай төрөл (${selectedGenreIds.length})`
                          : `Ангилал (${selectedGenreIds.length})`}
                      </span>
                    </div>
                    <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                      {!isPrivateAnimeItem && !isAdminKinoItem && (
                        <button
                          type="button"
                          className="btn btn-secondary studio-auto-tag-btn"
                          disabled={autoTagging}
                          onClick={handleAutoDetectHentaiCategories}
                          title="AniList болон TMDB шошгуудаас автоматаар төрлүүдийг илрүүлж сонгох"
                        >
                          {autoTagging ? "⏳ Илрүүлж байна…" : "🤖 Автоматаар ангилах"}
                        </button>
                      )}
                      {selectedGenreIds.length > 0 && (
                        <button
                          type="button"
                          className="studio-link-btn"
                          onClick={() =>
                            setSelectedCategories(hentaiOnly ? ["hentai"] : ["featured"])
                          }
                        >
                          Цэвэрлэх
                        </button>
                      )}
                      {hentaiOnly && (
                        <button
                          type="button"
                          className="studio-link-btn"
                          onClick={() => setShowLegacyCats((v) => !v)}
                        >
                          {showLegacyCats ? "▲ Нуусан ангилал" : "▾ Бусад"}
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Pinned Selected Chips */}
                  {selectedGenreIds.length > 0 && (
                    <div className="studio-selected-strip">
                      {selectedGenreIds.map((catId) => {
                        const genre =
                          getKinoGenreById(catId) ||
                          getAdultMovieGenreById(catId) ||
                          getHentaiGenreById(catId);
                        const catObj = (
                          hentaiOnly ? HENTAI_ADMIN_CATEGORIES : ADMIN_CATEGORIES
                        ).find((c) => c.id === catId);
                        return (
                          <button
                            key={catId}
                            type="button"
                            className="studio-selected-pill"
                            style={{
                              borderColor:
                                catId === "anime"
                                  ? "#818cf8"
                                  : catId === "kino"
                                    ? "#2dd4bf"
                                    : catId === "adult"
                                      ? "#fb7185"
                                      : genre?.accent || "var(--red)",
                              background:
                                catId === "anime"
                                  ? "rgba(99, 102, 241, 0.24)"
                                  : catId === "kino"
                                    ? "rgba(20, 184, 166, 0.22)"
                                    : catId === "adult"
                                      ? "rgba(244, 63, 94, 0.22)"
                                      : genre?.accentBg || "rgba(229, 9, 20, 0.2)",
                            }}
                            onClick={() => toggleCategory(catId)}
                            title="Дарж хасах"
                          >
                            <span>{catObj?.label || genre?.label || catId}</span>
                            <span className="studio-selected-x">×</span>
                          </button>
                        );
                      })}
                    </div>
                  )}

                  <input
                    type="search"
                    className="apikey-input studio-input studio-search-input"
                    placeholder="🔍 Ангилал хайх (Maid, Creampie, NTR, 3D, Ванилла...)"
                    value={catSearchQuery}
                    onChange={(e) => setCatSearchQuery(e.target.value)}
                  />

                  <div className="studio-cat-grid">
                    {(() => {
                      const sourceList = hentaiOnly
                        ? HENTAI_ADMIN_CATEGORIES
                        : ADMIN_CATEGORIES;
                      const q = catSearchQuery.trim().toLowerCase();
                      const filtered = sourceList.filter((cat) => {
                        if (!q) return true;
                        const genre =
                          getKinoGenreById(cat.id) ||
                          getAdultMovieGenreById(cat.id) ||
                          getHentaiGenreById(cat.id);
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
                        const genre =
                          getKinoGenreById(cat.id) ||
                          getAdultMovieGenreById(cat.id) ||
                          getHentaiGenreById(cat.id);
                        return (
                          <button
                            key={cat.id}
                            type="button"
                            onClick={() => toggleCategory(cat.id)}
                            className={`studio-cat-chip${active ? " active" : ""}`}
                            style={
                              active
                                ? {
                                    borderColor:
                                      cat.id === "anime"
                                        ? "#818cf8"
                                        : cat.id === "kino"
                                          ? "#2dd4bf"
                                          : cat.id === "adult"
                                            ? "#fb7185"
                                            : genre?.accent || "var(--red)",
                                    background:
                                      cat.id === "anime"
                                        ? "rgba(99, 102, 241, 0.24)"
                                        : cat.id === "kino"
                                          ? "rgba(20, 184, 166, 0.22)"
                                          : cat.id === "adult"
                                            ? "rgba(244, 63, 94, 0.22)"
                                            : genre?.accentBg ||
                                              "rgba(229, 9, 20, 0.18)",
                                  }
                                : undefined
                            }
                          >
                            {active ? "✓ " : ""}
                            {cat.label}
                          </button>
                        );
                      });
                    })()}
                  </div>

                  {hentaiOnly && showLegacyCats && (
                    <div className="studio-legacy-cats">
                      {LEGACY_NON_HENTAI_CATEGORIES.map((cat) => {
                        const active = selectedCategories.includes(cat.id);
                        return (
                          <button
                            key={cat.id}
                            type="button"
                            onClick={() => toggleCategory(cat.id)}
                            className={`studio-cat-chip studio-cat-chip--legacy${active ? " active" : ""}`}
                          >
                            {active ? "✓ " : ""}
                            {cat.label}
                          </button>
                        );
                      })}
                    </div>
                  )}
                </section>

                {/* Section 4: Secondary Metadata (Collapsible to keep workspace uncluttered) */}
                <section className="studio-card studio-card--compact">
                  <button
                    type="button"
                    className="studio-collapse-head"
                    onClick={() => setShowExtraMeta((v) => !v)}
                    aria-expanded={showExtraMeta}
                  >
                    <span className="studio-card-title">
                      <span>✨ Нэмэлт мета (Уриа үг, Цуглуулга / Төлөв, Жанр орчуулга)</span>
                    </span>
                    <span className="studio-collapse-chevron">
                      {showExtraMeta ? "▲ Хураах" : "▾ Дэлгэх"}
                    </span>
                  </button>

                  {showExtraMeta && (
                    <div className="studio-extra-body">
                      <div className="studio-grid-2">
                        <div className="studio-field">
                          <label className="studio-label">
                            Уриа үг / Tagline (Заавал биш)
                          </label>
                          <input
                            className="apikey-input studio-input"
                            placeholder={details?.tagline || "Жишээ: Хувь заяаны тулаан..."}
                            value={taglineInput}
                            onChange={(e) => setTaglineInput(e.target.value)}
                          />
                        </div>

                        {mt === "movie" ? (
                          <div className="studio-field">
                            <label className="studio-label">
                              Цуглуулгын нэр / Collection
                            </label>
                            <input
                              className="apikey-input studio-input"
                              placeholder={
                                details?.belongs_to_collection?.name ||
                                "Жишээ: Жон Уик цуврал"
                              }
                              value={collectionInput}
                              onChange={(e) => setCollectionInput(e.target.value)}
                            />
                          </div>
                        ) : (
                          <div className="studio-field">
                            <label className="studio-label">
                              Цувралын төлөв / Status
                            </label>
                            <input
                              className="apikey-input studio-input"
                              style={{ marginBottom: 6 }}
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
                                  className={`studio-status-chip${statusInput === st ? " active" : ""}`}
                                >
                                  {st}
                                </button>
                              ))}
                            </div>
                          </div>
                        )}
                      </div>

                      {rawGenres.length > 0 && (
                        <div className="studio-genre-overrides">
                          <div className="studio-label" style={{ marginBottom: 8 }}>
                            🏷️ TMDB Жанрын орчуулга засах
                          </div>
                          <div className="studio-genre-override-grid">
                            {rawGenres.map((gName) => {
                              const gKey = gName.toLowerCase();
                              const defaultMn = translateGenreToMongolian(gName);
                              const val = genreOverrides[gKey] ?? "";
                              return (
                                <div key={gKey}>
                                  <div className="studio-counter" style={{ marginBottom: 3 }}>
                                    {gName} → {defaultMn}
                                  </div>
                                  <input
                                    className="apikey-input studio-input studio-input--sm"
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
                    </div>
                  )}
                </section>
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
                        onToast={notify}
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
                        📂 Олон ангийн <code>.srt / .ass / .vtt</code> файл бөөнөөр чирч оруулах (ж:
                        S01E01.srt, 02.ass)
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
                          : "📁 Олон .SRT/.ASS сонгох"}
                        <input
                          type="file"
                          multiple
                          accept=".srt,.vtt,.ass,.ssa,.txt"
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
                    onToast={notify}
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
                embedded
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

          {/* Right Sticky Inspector Rail: Live Card Preview, Publish Controls, Readiness & Unified AI */}
          <aside className="studio-rail" aria-label="Урьдчилан харах ба нийтлэлт">
            {/* 1. Live UZVERSE Poster Card Preview */}
            <div className="studio-rail-card studio-preview-wrap">
              <div className="studio-rail-label">
                <span>👁 Нүүр хуудасны харагдац</span>
                <button
                  type="button"
                  className="studio-link-btn"
                  onClick={() => setActiveTab("images")}
                >
                  Постер засах →
                </button>
              </div>
              <button
                type="button"
                className="studio-live-card"
                onClick={() => setActiveTab("images")}
                title="Постер зураг солих"
              >
                <div className="studio-live-poster">
                  {customPosterPath || baseItem.poster_path ? (
                    <img
                      src={imgUrl(customPosterPath || baseItem.poster_path, "w342")}
                      alt={previewTitle}
                    />
                  ) : (
                    <div className="studio-live-poster-empty">🖼️ Постергүй</div>
                  )}
                  <div className="studio-live-gradient" />
                  {previewRating > 0 && (
                    <span className="studio-live-rating">
                      ★ {previewRating.toFixed(1)}
                    </span>
                  )}
                  {subbedCount > 0 && (
                    <span className="studio-live-sub-badge">MN SUB</span>
                  )}
                </div>
                <div className="studio-live-info">
                  <div className="studio-live-title">{previewTitle}</div>
                  <div className="studio-live-meta">
                    <span>{previewYear || "—"}</span>
                    <span>•</span>
                    <span>{mt === "tv" ? "Цуврал" : "Кино"}</span>
                  </div>
                  <div className="studio-live-tags">
                    {primaryGenreLabel && (
                      <span className="studio-live-genre-pill">
                        {primaryGenreLabel}
                      </span>
                    )}
                    {subbedCount > 0 && (
                      <span className="studio-live-sub-pill">MN SUB</span>
                    )}
                  </div>
                </div>
              </button>
            </div>

            {/* 2. Instant Visibility & Hero Banner Card */}
            <div className="studio-rail-card">
              <div className="studio-rail-label">
                <span>📡 Нийтлэх төлөв</span>
              </div>
              <div className="studio-vis-segment" role="group" aria-label="Харагдах төлөв">
                <button
                  type="button"
                  className={`studio-vis-opt${isHidden ? " active draft" : ""}`}
                  onClick={() => {
                    setIsHidden(true);
                    setIsHero(false);
                  }}
                >
                  🙈 Ноорог
                </button>
                <button
                  type="button"
                  className={`studio-vis-opt${!isHidden ? " active live" : ""}`}
                  onClick={() => setIsHidden(false)}
                >
                  👁 Сайтад ил
                </button>
              </div>
              <label
                className={`studio-hero-toggle${isHidden ? " disabled" : ""}`}
                title={
                  isHidden
                    ? "Баннер дээр тавихын тулд эхлээд «Сайтад ил» болгоно уу"
                    : "Нүүр хуудасны том баннер дээр онцлох"
                }
              >
                <input
                  type="checkbox"
                  checked={isHero && !isHidden}
                  disabled={isHidden}
                  onChange={(e) => setIsHero(e.target.checked)}
                />
                <span>🔥 Hero Banner-т онцлох</span>
              </label>
            </div>

            {/* 3. Publish Readiness Checklist */}
            <div className="studio-rail-card">
              <div className="studio-rail-label">
                <span>✅ Бэлэн байдал</span>
                <span
                  className={`studio-readiness-pct${readiness.pct === 100 ? " full" : ""}`}
                >
                  {readiness.readyCount}/{readiness.totalCount} ({readiness.pct}%)
                </span>
              </div>
              <div className="studio-readiness-bar">
                <div
                  className={`studio-readiness-fill${readiness.pct === 100 ? " full" : ""}`}
                  style={{ width: `${readiness.pct}%` }}
                />
              </div>
              <div className="studio-checklist">
                {readiness.items.map((step) => (
                  <button
                    key={step.id}
                    type="button"
                    className={`studio-check-row${step.done ? " done" : ""}`}
                    onClick={() => handleJumpToReadinessItem(step)}
                  >
                    <span className="studio-check-icon" aria-hidden="true">
                      {step.done ? "✓" : "○"}
                    </span>
                    <span className="studio-check-name">{step.label}</span>
                    <span className="studio-check-detail">{step.detail}</span>
                  </button>
                ))}
              </div>
            </div>

            {/* 4. Unified AI Studio Pipeline */}
            <div className="studio-rail-card studio-ai-card">
              <div className="studio-rail-label">
                <span style={{ color: "#6ee7b7" }}>⚡ AI Авто-Бэлдэгч</span>
                {autoPrepStartedAt && !autoPrepNeedsKey && (
                  <AiElapsedTimerBadge
                    elapsedMs={autoPrepElapsedMs}
                    running={autoPreparing}
                    compact
                  />
                )}
              </div>

              <div className="studio-ai-checks">
                <label className="studio-ai-check">
                  <input
                    type="checkbox"
                    checked={prepSubs}
                    onChange={(e) => setPrepSubs(e.target.checked)}
                    disabled={autoPreparing}
                  />
                  🇲🇳 AI Хадмал
                </label>
                <label className="studio-ai-check">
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
                className="btn btn-primary studio-ai-primary-btn"
                disabled={autoPreparing}
                onClick={handleOneClickAutoPrepare}
              >
                {autoPreparing
                  ? "⏳ AI Бэлдэж байна…"
                  : "✨ 1 даралтаар бэлдэх"}
              </button>

              <div className="studio-ai-secondary-row">
                <button
                  type="button"
                  className="btn btn-secondary studio-ai-sub-btn"
                  disabled={translatingMeta || translatingAllMeta}
                  onClick={handleAiTranslateMainMetaOnly}
                  title="Нэр, Тайлбар, Уриа & Жанр орчуулах"
                >
                  {translatingMeta ? "⏳…" : "✨ Мета"}
                </button>
                <button
                  type="button"
                  className="btn btn-secondary studio-ai-sub-btn"
                  disabled={translatingMeta || translatingAllMeta}
                  onClick={handleAiTranslateMeta}
                  title={
                    mt === "tv"
                      ? "Мета + Жүжигчид + Бүх анги орчуулах"
                      : "Мета + Жүжигчид орчуулах"
                  }
                >
                  {translatingAllMeta
                    ? "⏳…"
                    : mt === "tv"
                      ? "🌐 Бүгд + Анги"
                      : "🌐 Бүгдийг"}
                </button>
              </div>

              {autoPrepStatus && (
                <div
                  className={`studio-ai-status${autoPrepError ? " error" : ""}`}
                >
                  <span>{autoPrepStatus}</span>
                  {autoPrepNeedsKey && (
                    <button
                      type="button"
                      className="btn btn-secondary studio-mini-cta"
                      onClick={() => setActiveTab("keys")}
                    >
                      🔑 Түлхүүр оруулах →
                    </button>
                  )}
                </div>
              )}
            </div>
          </aside>
        </div>

        {/* Sticky Studio Footer with Dirty-Close Guard, 2-Step Safe Delete & Smart Publish */}
        <div className="admin-studio-footer studio-footer">
          {confirmCloseDirty ? (
            <div className="studio-dirty-banner" role="alert">
              <span>⚠️ Хадгалаагүй өөрчлөлт байна — хадгалалгүй хаах уу?</span>
              <div className="studio-dirty-banner-actions">
                <button
                  type="button"
                  className="btn btn-ghost"
                  onClick={() => setConfirmCloseDirty(false)}
                >
                  Буцах
                </button>
                <button
                  type="button"
                  className="btn btn-secondary studio-danger-confirm"
                  onClick={() => {
                    setConfirmCloseDirty(false);
                    onClose?.();
                  }}
                >
                  Хадгалалгүй хаах
                </button>
              </div>
            </div>
          ) : (
            <>
              <div className="studio-footer-left">
                <button
                  type="button"
                  className="btn btn-ghost"
                  onClick={requestClose}
                >
                  Хаах
                </button>
                {existing &&
                  (confirmDelete ? (
                    <div className="studio-delete-confirm">
                      <span className="studio-delete-label">Устгах уу?</span>
                      <button
                        type="button"
                        className="btn btn-secondary studio-danger-confirm"
                        onClick={handleRemoveFromCatalog}
                      >
                        Тийм, хасах
                      </button>
                      <button
                        type="button"
                        className="btn btn-ghost"
                        onClick={() => setConfirmDelete(false)}
                      >
                        Болих
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      className="btn btn-ghost studio-danger-btn"
                      onClick={() => setConfirmDelete(true)}
                    >
                      🗑 Сайтаас хасах
                    </button>
                  ))}
              </div>

              <div className="studio-footer-right">
                <button
                  type="button"
                  className="btn btn-secondary studio-keep-open-btn"
                  disabled={saving}
                  onClick={() => handleSaveItem({ keepOpen: true })}
                  title="Хадгалаад цонхыг нээлттэй үлдээх (Ctrl+Shift+S)"
                >
                  Хадгалаад үлдэх
                </button>

                {isHidden ? (
                  <>
                    <button
                      type="button"
                      className="btn btn-secondary studio-draft-save-btn"
                      disabled={saving}
                      onClick={() => handleSaveItem({ keepOpen: false, publishNow: false })}
                      title="Ноорог хэвээр хадгалах (Ctrl+S)"
                    >
                      {saving ? "⏳…" : "🙈 Нооргоор хадгалах"}
                    </button>
                    <button
                      type="button"
                      className="btn btn-primary studio-publish-btn"
                      disabled={saving}
                      onClick={() => handleSaveItem({ keepOpen: false, publishNow: true })}
                    >
                      {saving ? "⏳ Хадгалж байна…" : "🚀 Хадгалаад ил болгох"}
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    className="btn btn-primary studio-primary-save-btn"
                    disabled={saving}
                    onClick={() => handleSaveItem({ keepOpen: false })}
                    title="Бүх өөрчлөлтийг хадгалах (Ctrl+S)"
                  >
                    {saving
                      ? "⏳ Хадгалж байна…"
                      : existing
                        ? "✓ Бүх өөрчлөлтийг хадгалах"
                        : "➕ Вэбсайтад нэмэх & Хадгалах"}
                    <kbd className="studio-kbd">Ctrl+S</kbd>
                  </button>
                )}
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
