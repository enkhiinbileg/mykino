import { useState, useEffect, useMemo, useRef } from "react";
import { imgUrl } from "../utils/api";
import { StarIcon, PlayIcon } from "./Icons";
import {
  ADMIN_CATEGORIES,
  HENTAI_ADMIN_CATEGORIES,
  HENTAI_GENRES,
  HENTAI_NAV_GENRES,
  HENTAI_GENRE_IDS,
  ADULT_MOVIE_GENRES,
  ADULT_MOVIE_GENRE_IDS,
  KINO_GENRES,
  KINO_GENRE_IDS,
  LEGACY_NON_HENTAI_CATEGORIES,
  isHentaiOnlyMode,
  isHentaiCatalogItem,
  isAdultMovieCatalogItem,
  isAdminMovieCatalogItem,
  isAnimeCatalogItem,
  hasHentaiGenreAssigned,
  getHentaiGenreById,
  getItemHentaiGenres,
  getItemAdultMovieGenres,
  getItemKinoGenres,
  autoTagAndSaveHentaiCatalogItem,
  addOrUpdateAdminItem,
  removeAdminItem,
  isCatalogItemHidden,
  setAdminItemSiteVisibility,
  setAdminItemsSiteVisibilityBulk,
  guessDefaultAdminCategories,
  getAdminItemCompleteness,
  getCatalogItemKey,
  getAvailableYearBuckets,
  matchesYearFilter,
  matchesRatingFilter,
  RATING_FILTER_OPTIONS,
} from "../utils/adminCatalog";
import { getMongolSubsManifest } from "../utils/mongolSubtitles";
import { AdminSrtUploadButton } from "./MongolSubtitleOverlay";
import {
  getCachedMediaMetadata,
  enqueueCatalogBatchAiJob,
  startAiMetadataJob,
  getAiSubtitleJobState,
  subscribeAiSubtitleJob,
  stopAiSubtitleJob,
} from "../utils/aiSubtitleTranslator";
import { getAiJobPercent } from "./AiJobProgressDetails";

export default function AdminCatalogTab({
  apiKey,
  catalog = [],
  onSelect,
  onOpenModal,
  onToast,
  onGoToAddTab,
}) {
  const hentaiOnly = isHentaiOnlyMode();
  const [catalogQuery, setCatalogQuery] = useState("");
  const [filterCat, setFilterCat] = useState(() =>
    hentaiOnly ? "hentai" : "all",
  );
  const [showLegacyCatPills, setShowLegacyCatPills] = useState(false);
  const [showAllCatPills, setShowAllCatPills] = useState(false);
  const [autoTaggingKey, setAutoTaggingKey] = useState(null);
  const [batchAutoTagging, setBatchAutoTagging] = useState(false);
  const [batchAutoTagProgress, setBatchAutoTagProgress] = useState(null);
  const batchAutoTagAbortRef = useRef(null);
  const [yearFilter, setYearFilter] = useState("all");
  const [ratingFilter, setRatingFilter] = useState("all");
  const [statusFilter, setStatusFilter] = useState("all"); // "all" | "visible" | "hidden" | "no_genre" | "no_sub" | "no_mn_meta" | "no_poster" | "no_video"
  const [sortBy, setSortBy] = useState("recent"); // "recent" | "title" | "rating"

  const yearBuckets = useMemo(
    () => getAvailableYearBuckets(catalog),
    [catalog],
  );

  const [subManifest, setSubManifest] = useState(() =>
    getMongolSubsManifest(),
  );
  const [metaTick, setMetaTick] = useState(0);

  const [batchPosterSkipDone, setBatchPosterSkipDone] = useState(true);
  const [jobState, setJobState] = useState(() => getAiSubtitleJobState());

  useEffect(() => {
    const unsub = subscribeAiSubtitleJob(setJobState);
    const syncSubs = () => setSubManifest(getMongolSubsManifest());
    const syncMeta = () => setMetaTick((t) => t + 1);
    const syncAi = () => {
      setSubManifest(getMongolSubsManifest());
      setMetaTick((t) => t + 1);
    };
    window.addEventListener("streambert:mongol-subs-changed", syncSubs);
    window.addEventListener("streambert:media-meta-changed", syncMeta);
    window.addEventListener("streambert-ai-data-updated", syncAi);
    return () => {
      unsub();
      window.removeEventListener("streambert:mongol-subs-changed", syncSubs);
      window.removeEventListener("streambert:media-meta-changed", syncMeta);
      window.removeEventListener("streambert-ai-data-updated", syncAi);
    };
  }, []);

  const batchPosterRunning = Boolean(
    jobState.running && jobState.jobKind === "catalog_posters",
  );
  const batchMetaRunning = Boolean(
    jobState.running && jobState.jobKind === "catalog_meta",
  );
  const aiPosterBusyKey =
    jobState.running && jobState.jobKind === "poster_ai" && jobState.tmdbId
      ? `${jobState.mediaType}_${jobState.tmdbId}`
      : null;
  const batchPosterProgress = batchPosterRunning
    ? {
        current: jobState.progress?.currentIndex || 1,
        total: jobState.progress?.total || 1,
        label: jobState.progress?.currentLabel || "",
        done: jobState.progress?.completedCount || 0,
        failed: jobState.progress?.failedList?.length || 0,
        pct: getAiJobPercent(jobState),
      }
    : null;
  const batchMetaProgress = batchMetaRunning
    ? {
        current: jobState.progress?.currentIndex || 1,
        total: jobState.progress?.total || 1,
        label: jobState.progress?.currentLabel || "",
        done: jobState.progress?.completedCount || 0,
        failed: jobState.progress?.failedList?.length || 0,
        pct: getAiJobPercent(jobState),
      }
    : null;

  const enrichedCatalog = useMemo(() => {
    void metaTick;
    return catalog.map((item) => {
      const mt = item.media_type === "tv" ? "tv" : "movie";
      const cachedMeta = getCachedMediaMetadata(mt, item.id);
      const status = getAdminItemCompleteness(item, subManifest, cachedMeta);
      return { item, mt, status };
    });
  }, [catalog, subManifest, metaTick]);

  const statusCounts = useMemo(() => {
    let visibleCount = 0;
    let hiddenCount = 0;
    let noGenre = 0;
    let noSub = 0;
    let noMeta = 0;
    let noPoster = 0;
    let noVideo = 0;
    for (const { item, status } of enrichedCatalog) {
      if (isCatalogItemHidden(item)) hiddenCount++;
      else visibleCount++;
      if (isHentaiCatalogItem(item) && !hasHentaiGenreAssigned(item)) noGenre++;
      if (!status.hasMnSub) noSub++;
      if (!status.hasMnTitle || !status.hasMnOverview) noMeta++;
      if (!status.hasLocalizedPoster) noPoster++;
      if (!status.hasCustomVideo) noVideo++;
    }
    return { visibleCount, hiddenCount, noGenre, noSub, noMeta, noPoster, noVideo };
  }, [enrichedCatalog]);

  const catCounts = useMemo(() => {
    const map = {};
    for (const item of catalog) {
      if (isHentaiCatalogItem(item)) {
        map.hentai = (map.hentai || 0) + 1;
      }
      if (isAdultMovieCatalogItem(item)) {
        map.adult = (map.adult || 0) + 1;
      }
      if (isAdminMovieCatalogItem(item)) {
        map.kino = (map.kino || 0) + 1;
      }
      if (isAnimeCatalogItem(item)) {
        map.anime = (map.anime || 0) + 1;
      }
      for (const cid of item.categories || []) {
        if (cid === "hentai" || cid === "adult" || cid === "kino" || cid === "anime")
          continue;
        map[cid] = (map[cid] || 0) + 1;
      }
    }
    return map;
  }, [catalog]);

  const filteredEntries = useMemo(() => {
    const q = catalogQuery.trim().toLowerCase();
    const filtered = enrichedCatalog.filter(({ item, status }) => {
      if (filterCat === "hentai") {
        if (!isHentaiCatalogItem(item)) return false;
      } else if (filterCat === "adult") {
        if (!isAdultMovieCatalogItem(item)) return false;
      } else if (filterCat === "kino") {
        if (!isAdminMovieCatalogItem(item)) return false;
      } else if (filterCat === "anime") {
        if (!isAnimeCatalogItem(item)) return false;
      } else if (filterCat !== "all" && !(item.categories || []).includes(filterCat)) {
        return false;
      }
      if (!matchesYearFilter(item, yearFilter)) return false;
      if (!matchesRatingFilter(item, ratingFilter)) return false;
      if (statusFilter === "visible" && isCatalogItemHidden(item)) return false;
      if (statusFilter === "hidden" && !isCatalogItemHidden(item)) return false;
      if (
        statusFilter === "no_genre" &&
        (!isHentaiCatalogItem(item) || hasHentaiGenreAssigned(item))
      ) {
        return false;
      }
      if (statusFilter === "no_sub" && status.hasMnSub) return false;
      if (
        statusFilter === "no_mn_meta" &&
        status.hasMnTitle &&
        status.hasMnOverview
      ) {
        return false;
      }
      if (statusFilter === "no_poster" && status.hasLocalizedPoster) {
        return false;
      }
      if (statusFilter === "no_video" && status.hasCustomVideo) return false;
      if (q) {
        const fields = [
          item.customTitle,
          item.title,
          item.name,
          item.originalTitle,
          String(item.id),
        ]
          .filter(Boolean)
          .map((s) => String(s).toLowerCase());
        if (!fields.some((f) => f.includes(q))) return false;
      }
      return true;
    });

    if (sortBy === "title") {
      return [...filtered].sort((a, b) =>
        (a.item.customTitle || a.item.title || a.item.name || "").localeCompare(
          b.item.customTitle || b.item.title || b.item.name || "",
        ),
      );
    }
    if (sortBy === "rating") {
      return [...filtered].sort(
        (a, b) =>
          (Number(b.item.vote_average) || 0) -
          (Number(a.item.vote_average) || 0),
      );
    }
    return filtered;
  }, [enrichedCatalog, catalogQuery, filterCat, yearFilter, ratingFilter, statusFilter, sortBy]);

  const handleDelete = (item) => {
    removeAdminItem(item.media_type, item.id);
    onToast?.("Сайтын жагсаалтаас хасагдлаа");
  };

  const handleQuickToggleHentaiGenre = (item, genreId) => {
    const currentCats = Array.isArray(item.categories) ? item.categories : [];
    const hasIt = currentCats.includes(genreId);
    const nextCats = hasIt
      ? currentCats.filter((c) => c !== genreId)
      : Array.from(
          new Set([
            ...currentCats.filter((c) => c !== "anime"),
            "hentai",
            genreId,
          ]),
        );
    addOrUpdateAdminItem(item, {
      categories: nextCats.length > 0 ? nextCats : ["hentai"],
    });
  };

  const handleSingleAutoTag = async (item) => {
    const mt = item.media_type === "tv" ? "tv" : "movie";
    const key = `${mt}_${item.id}`;
    if (autoTaggingKey || batchAutoTagging) return;
    setAutoTaggingKey(key);
    const label = item.customTitle || item.title || item.name || `#${item.id}`;
    try {
      const res = await autoTagAndSaveHentaiCatalogItem(
        { ...item, media_type: mt },
        { apiKey, saveToCatalog: true },
      );
      if (res?.detectedGenres?.length > 0) {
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
        onToast?.(`🏷️ «${label}» → ${names}${extra}`);
      } else {
        onToast?.(
          `ℹ️ «${label}» дээр автоматаар танигдах нэмэлт төрөл олдсонгүй — «Засах» товчоор гараар сонгоорой.`,
        );
      }
    } catch (err) {
      onToast?.(`⚠️ Авто ангилалтын алдаа: ${err?.message || "Дахин оролдоно уу"}`);
    } finally {
      setAutoTaggingKey(null);
    }
  };

  const handleBatchAutoTagHentai = async () => {
    if (batchAutoTagging) {
      batchAutoTagAbortRef.current?.abort();
      setBatchAutoTagging(false);
      return;
    }

    const targets = filteredEntries
      .map((e) => e.item)
      .filter((item) => isHentaiCatalogItem(item));

    if (targets.length === 0) {
      onToast?.("Автоматаар ангилах Хентай контент олдсонгүй.");
      return;
    }

    const controller = new AbortController();
    batchAutoTagAbortRef.current = controller;
    setBatchAutoTagging(true);

    let updated = 0;
    let processed = 0;
    try {
      for (let i = 0; i < targets.length; i++) {
        if (controller.signal.aborted) break;
        const item = targets[i];
        const mt = item.media_type === "tv" ? "tv" : "movie";
        const label =
          item.customTitle || item.title || item.name || `#${item.id}`;
        setBatchAutoTagProgress({
          current: i + 1,
          total: targets.length,
          label,
          updated,
        });
        try {
          const res = await autoTagAndSaveHentaiCatalogItem(
            { ...item, media_type: mt },
            { apiKey, saveToCatalog: true },
          );
          if (res?.detectedGenres?.length > 0) updated++;
        } catch {
          // continue batch even if one item fails
        }
        processed++;
        if (i + 1 < targets.length && !controller.signal.aborted) {
          await new Promise((r) => setTimeout(r, 420));
        }
      }
    } finally {
      setBatchAutoTagging(false);
      setBatchAutoTagProgress(null);
      batchAutoTagAbortRef.current = null;
    }

    onToast?.(
      controller.signal.aborted
        ? `⏹ Авто ангилалт зогсоогдлоо (${updated}/${processed} ангилагдсан).`
        : `🏷️ ${updated}/${targets.length} Хентай ангиллууд руу автоматаар хуваарилагдлаа!`,
    );
  };

  const handleToggleSiteVisibility = (item) => {
    const currentlyHidden = isCatalogItemHidden(item);
    const nextVisible = currentlyHidden;
    const mt = item.media_type === "tv" ? "tv" : "movie";
    const label = item.customTitle || item.title || item.name || `#${item.id}`;
    setAdminItemSiteVisibility(mt, item.id, nextVisible);
    onToast?.(
      nextVisible
        ? `👁 «${label}» сайт дээр шууд харагддаг боллоо!`
        : `🙈 «${label}» сайтаас нуугдлаа (зөвхөн админ харна)`,
    );
  };

  const handlePublishAllFilteredHidden = () => {
    const hiddenTargets = filteredEntries
      .map((e) => e.item)
      .filter((item) => isCatalogItemHidden(item));
    if (hiddenTargets.length === 0) return;
    setAdminItemsSiteVisibilityBulk(hiddenTargets, true);
    onToast?.(
      `👁 ${hiddenTargets.length} кино/цуврал сайт дээр шууд харагддаг боллоо!`,
    );
  };

  const handleSetHeroQuick = (item) => {
    if (isCatalogItemHidden(item) && !item.isHero) {
      onToast?.(
        "⚠️ Сайтаас нуусан киног баннер болгох боломжгүй — эхлээд «Сайтад гаргах» дээр дарна уу",
      );
      return;
    }
    addOrUpdateAdminItem(item, {
      categories: item.categories || ["featured"],
      isHero: !item.isHero,
      customTitle: item.customTitle || "",
      customOverview: item.customOverview || "",
      customVideoUrl: item.customVideoUrl || "",
    });
    onToast?.(
      !item.isHero
        ? "🔥 Нүүр хуудасны том баннер дээр тавигдлаа!"
        : "Баннераас буулгалаа",
    );
  };

  const handleQuickAiPoster = (item) => {
    const mt = item.media_type === "tv" ? "tv" : "movie";
    const sourcePoster = item.originalPosterPath || item.poster_path;
    if (!sourcePoster) {
      onToast?.("⚠️ Энэ кинонд босоо постер зураг алга байна.");
      return;
    }

    const cachedMeta = getCachedMediaMetadata(mt, item.id);
    const rawExistingTitle = item.customTitle || cachedMeta?.title || "";
    const cleanMnTitle =
      Number(item.id) === 135157 && rawExistingTitle === "Сүнсний хувирал"
        ? "Сүнсний алхими"
        : rawExistingTitle;

    void startAiMetadataJob({
      mode: "poster_ai",
      item: {
        ...item,
        media_type: mt,
        title: cleanMnTitle || item.title || item.name || "",
      },
      tmdbId: item.id,
      mediaType: mt,
      posterPath: sourcePoster,
      originalTitle: item.originalTitle || item.title || item.name || "",
      overview: item.overview || "",
      tmdbApiKey: apiKey,
      onResult: () => setMetaTick((t) => t + 1),
      onCompleteToast: onToast,
    }).catch((err) => {
      if (!/зогсоо/i.test(String(err?.message || ""))) {
        onToast?.(`⚠️ ${err?.message || "AI постер солиход алдаа гарлаа"}`);
      }
    });
  };

  const handleBatchAiPosters = () => {
    if (batchPosterRunning) {
      stopAiSubtitleJob();
      return;
    }

    const targets = filteredEntries
      .map((e) => e.item)
      .filter((item) => {
        const hasPoster = !!(item.originalPosterPath || item.poster_path);
        if (!hasPoster) return false;
        if (batchPosterSkipDone && item.poster_path?.startsWith("data:")) {
          return false;
        }
        return true;
      });

    if (targets.length === 0) {
      onToast?.("Шинэчлэх шаардлагатай постер олдсонгүй.");
      return;
    }

    void enqueueCatalogBatchAiJob({
      kind: "catalog_posters",
      items: targets,
      tmdbApiKey: apiKey,
      force: !batchPosterSkipDone,
      onItemDone: () => setMetaTick((t) => t + 1),
      onCompleteToast: onToast,
    }).catch((err) => {
      if (!/зогсоо/i.test(String(err?.message || ""))) {
        onToast?.(`⚠️ ${err?.message || "Постер AI алдаа"}`);
      }
    });
  };

  const handleBatchAiMetadata = () => {
    if (batchMetaRunning) {
      stopAiSubtitleJob();
      return;
    }

    const targets = filteredEntries
      .filter(({ status }) => !status.hasMnTitle || !status.hasMnOverview)
      .map(({ item, mt }) => ({ ...item, media_type: mt }));
    if (targets.length === 0) {
      onToast?.("Бүх киноны нэр болон тайлбар Монгол хэл дээр бэлэн байна!");
      return;
    }

    void enqueueCatalogBatchAiJob({
      kind: "catalog_meta",
      items: targets,
      tmdbApiKey: apiKey,
      force: false,
      onItemDone: () => setMetaTick((t) => t + 1),
      onCompleteToast: onToast,
    }).catch((err) => {
      if (!/зогсоо/i.test(String(err?.message || ""))) {
        onToast?.(`⚠️ ${err?.message || "Мета багц орчуулгын алдаа"}`);
      }
    });
  };

  return (
    <div>
      {/* Search + Sort + Batch Actions */}
      <div
        style={{
          background: "var(--surface)",
          border: "1px solid var(--border)",
          borderRadius: 14,
          padding: "18px 22px",
          marginBottom: 20,
          display: "flex",
          flexDirection: "column",
          gap: 14,
        }}
      >
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            flexWrap: "wrap",
            gap: 12,
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
            <div style={{ fontSize: 17, fontWeight: 700 }}>
              🎬 Сайтад нэмсэн каталог ({filteredEntries.length}/{catalog.length})
            </div>
            <div style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 11.5, fontWeight: 700 }}>
              <span
                style={{
                  background: "rgba(16, 185, 129, 0.14)",
                  color: "#34d399",
                  border: "1px solid rgba(16, 185, 129, 0.3)",
                  padding: "2px 8px",
                  borderRadius: 999,
                }}
              >
                👁 {statusCounts.visibleCount} ил
              </span>
              {statusCounts.hiddenCount > 0 && (
                <span
                  style={{
                    background: "rgba(245, 158, 11, 0.16)",
                    color: "#fbbf24",
                    border: "1px solid rgba(245, 158, 11, 0.35)",
                    padding: "2px 8px",
                    borderRadius: 999,
                  }}
                >
                  🙈 {statusCounts.hiddenCount} нуусан
                </span>
              )}
            </div>
          </div>

          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
            <button
              type="button"
              className="btn btn-secondary"
              onClick={handleBatchAutoTagHentai}
              disabled={batchPosterRunning || batchMetaRunning || !!autoTaggingKey}
              style={{
                padding: "6px 12px",
                fontSize: 12,
                fontWeight: 700,
                borderColor: batchAutoTagging
                  ? "rgba(251, 191, 36, 0.7)"
                  : "rgba(244, 63, 94, 0.55)",
                background: batchAutoTagging
                  ? "rgba(245, 158, 11, 0.14)"
                  : "rgba(244, 63, 94, 0.12)",
                color: batchAutoTagging ? "#fbbf24" : "#fda4af",
              }}
              title="Одоо харагдаж буй бүх Хентайг AniList + TMDB шошгоор автоматаар ангиллууд руу хуваах"
            >
              {batchAutoTagging
                ? `⏹ Зогсоох (${batchAutoTagProgress?.current || 0}/${batchAutoTagProgress?.total || 0})`
                : `🤖 Бүх Хентайг автоматаар ангилах`}
            </button>

            <button
              type="button"
              className="btn btn-secondary"
              onClick={handleBatchAiMetadata}
              disabled={batchPosterRunning || !!aiPosterBusyKey}
              style={{
                padding: "6px 12px",
                fontSize: 12,
                fontWeight: 700,
                borderColor: "rgba(99, 202, 183, 0.5)",
                color: batchMetaRunning ? "#fbbf24" : "#63cab7",
              }}
            >
              {batchMetaRunning
                ? `⏹ Зогсоох (${batchMetaProgress?.current || 0}/${batchMetaProgress?.total || 0} • ${batchMetaProgress?.pct || 0}%)`
                : `✨ Дутуу нэр & тайлбар орчуулах (${statusCounts.noMeta})`}
            </button>

            <button
              type="button"
              className="btn btn-primary"
              onClick={handleBatchAiPosters}
              disabled={filteredEntries.length === 0 || !!aiPosterBusyKey || batchMetaRunning}
              style={{
                padding: "6px 13px",
                borderRadius: 8,
                fontSize: 12,
                fontWeight: 700,
                border: "none",
                background: batchPosterRunning
                  ? "#d97706"
                  : "linear-gradient(135deg, #6366f1 0%, #8b5cf6 100%)",
                color: "#fff",
              }}
            >
              {batchPosterRunning
                ? `⏹ Зогсоох (${batchPosterProgress?.current || 0}/${batchPosterProgress?.total || 0} • ${batchPosterProgress?.pct || 0}%)`
                : "🎨 Бүх постер AI-аар Монгол болгох"}
            </button>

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
                checked={batchPosterSkipDone}
                onChange={(e) => setBatchPosterSkipDone(e.target.checked)}
                disabled={batchPosterRunning}
              />
              Сольсныг алгасах
            </label>
          </div>
        </div>

        {/* Search + Sort row */}
        <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
          <input
            className="apikey-input"
            style={{
              flex: "1 1 240px",
              marginBottom: 0,
              padding: "9px 14px",
              fontSize: 13.5,
            }}
            placeholder="Каталогоос нэр, Монгол нэр, ID-аар хайх..."
            value={catalogQuery}
            onChange={(e) => setCatalogQuery(e.target.value)}
          />

          <select
            aria-label="Оноор шүүх"
            className="apikey-input"
            style={{ width: 170, marginBottom: 0, padding: "9px 12px", fontSize: 13 }}
            value={yearFilter}
            onChange={(e) => setYearFilter(e.target.value)}
          >
            <option value="all">📅 Бүх он</option>
            {yearBuckets.years.map((y) => (
              <option key={y} value={y}>
                {y} он
              </option>
            ))}
            {yearBuckets.decades.map((d) => (
              <option key={d.id} value={d.id}>
                {d.label}
              </option>
            ))}
          </select>

          <select
            aria-label="Үнэлгээгээр шүүх"
            className="apikey-input"
            style={{ width: 165, marginBottom: 0, padding: "9px 12px", fontSize: 13 }}
            value={ratingFilter}
            onChange={(e) => setRatingFilter(e.target.value)}
          >
            {RATING_FILTER_OPTIONS.map((opt) => (
              <option key={opt.id} value={opt.id}>
                {opt.label}
              </option>
            ))}
          </select>

          <select
            className="apikey-input"
            style={{ width: 185, marginBottom: 0, padding: "9px 12px", fontSize: 13 }}
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value)}
          >
            <option value="recent">Шинээр нэмсэн эхэндээ</option>
            <option value="title">Нэрээр (А-Я)</option>
            <option value="rating">Үнэлгээ өндөр эхэндээ</option>
          </select>
        </div>

        {/* Category Filter Pills */}
        <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
          <button
            type="button"
            onClick={() => setFilterCat("all")}
            style={{
              padding: "5px 12px",
              borderRadius: 20,
              fontSize: 12,
              fontWeight: 600,
              border: "1px solid var(--border)",
              cursor: "pointer",
              background: filterCat === "all" ? "var(--red)" : "var(--surface2)",
              color: filterCat === "all" ? "#fff" : "var(--text2)",
            }}
          >
            Бүгд ({catalog.length})
          </button>
          {(() => {
            const rawList =
              hentaiOnly && !showLegacyCatPills
                ? HENTAI_ADMIN_CATEGORIES
                : ADMIN_CATEGORIES;
            let displayCats = rawList;
            if (hentaiOnly && !showLegacyCatPills) {
              const coreCats = rawList.filter(
                (c) =>
                  c.id === "featured" ||
                  c.id === "hentai" ||
                  c.id === "adult" ||
                  c.id === "kino" ||
                  c.id === "anime",
              );
              const adultSubCats = rawList.filter(
                (c) =>
                  ADULT_MOVIE_GENRE_IDS.has(c.id) &&
                  ((catCounts[c.id] || 0) > 0 ||
                    c.id === filterCat ||
                    showAllCatPills),
              );
              const kinoSubCats = rawList.filter(
                (c) =>
                  KINO_GENRE_IDS.has(c.id) &&
                  ((catCounts[c.id] || 0) > 0 ||
                    c.id === filterCat ||
                    showAllCatPills),
              );
              const genreCats = rawList.filter((c) => HENTAI_GENRE_IDS.has(c.id));
              const sortedGenres = [...genreCats].sort((a, b) => {
                const diff = (catCounts[b.id] || 0) - (catCounts[a.id] || 0);
                if (diff !== 0) return diff;
                return 0;
              });
              if (showAllCatPills) {
                displayCats = [
                  ...coreCats,
                  ...adultSubCats,
                  ...kinoSubCats,
                  ...sortedGenres,
                ];
              } else {
                const flagshipIds = new Set(HENTAI_NAV_GENRES.map((g) => g.id));
                const compactGenres = sortedGenres.filter(
                  (c) =>
                    (catCounts[c.id] || 0) > 0 ||
                    flagshipIds.has(c.id) ||
                    c.id === filterCat,
                );
                displayCats = [
                  ...coreCats,
                  ...adultSubCats,
                  ...kinoSubCats,
                  ...compactGenres,
                ];
              }
            }
            return displayCats.map((cat) => {
              const count = catCounts[cat.id] || 0;
              const isAnimeCat = cat.id === "anime";
              const isAdultCat =
                cat.id === "adult" || ADULT_MOVIE_GENRE_IDS.has(cat.id);
              const isKinoCat =
                cat.id === "kino" || KINO_GENRE_IDS.has(cat.id);
              const isSelected = filterCat === cat.id;
              return (
                <button
                  key={cat.id}
                  type="button"
                  onClick={() => setFilterCat(cat.id)}
                  style={{
                    padding: "5px 12px",
                    borderRadius: 20,
                    fontSize: 12,
                    fontWeight: 600,
                    border:
                      isAnimeCat && !isSelected
                        ? "1px solid rgba(129, 140, 248, 0.45)"
                        : isKinoCat && !isSelected
                          ? "1px solid rgba(45, 212, 191, 0.45)"
                          : isAdultCat && !isSelected
                            ? "1px solid rgba(251, 113, 133, 0.45)"
                            : "1px solid var(--border)",
                    cursor: "pointer",
                    background: isSelected
                      ? isAnimeCat
                        ? "#4f46e5"
                        : isKinoCat
                          ? "#0f766e"
                          : isAdultCat
                            ? "#e11d48"
                            : "var(--red)"
                      : isAnimeCat
                        ? "rgba(99, 102, 241, 0.14)"
                        : isKinoCat
                          ? "rgba(20, 184, 166, 0.14)"
                          : isAdultCat
                            ? "rgba(244, 63, 94, 0.14)"
                            : "var(--surface2)",
                    color: isSelected
                      ? "#fff"
                      : isAnimeCat
                        ? "#c7d2fe"
                        : isKinoCat
                          ? "#5eead4"
                          : isAdultCat
                            ? "#fda4af"
                            : "var(--text2)",
                  }}
                >
                  {cat.label.split(" (")[0]}
                  {count > 0 ? ` (${count})` : ""}
                </button>
              );
            });
          })()}
          {hentaiOnly && !showLegacyCatPills && (
            <button
              type="button"
              onClick={() => setShowAllCatPills((v) => !v)}
              style={{
                padding: "4px 10px",
                borderRadius: 20,
                fontSize: 11.5,
                fontWeight: 600,
                border: "1px dashed rgba(244, 63, 94, 0.45)",
                cursor: "pointer",
                background: showAllCatPills
                  ? "rgba(244, 63, 94, 0.14)"
                  : "transparent",
                color: "#fda4af",
              }}
            >
              {showAllCatPills
                ? "▲ Хоосон төрлүүдийг хураах"
                : `▾ Бүх ангилал (${HENTAI_GENRES.length})`}
            </button>
          )}
          {hentaiOnly && (
            <button
              type="button"
              onClick={() => setShowLegacyCatPills((v) => !v)}
              style={{
                padding: "4px 10px",
                borderRadius: 20,
                fontSize: 11.5,
                fontWeight: 600,
                border: "1px dashed var(--border)",
                cursor: "pointer",
                background: "transparent",
                color: "var(--text3)",
              }}
            >
              {showLegacyCatPills
                ? "▲ Нуусан ангилал хаах"
                : `▾ Бусад нуусан (${LEGACY_NON_HENTAI_CATEGORIES.length})`}
            </button>
          )}
        </div>

        {/* Completeness / Visibility Filter Pills */}
        <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
          <span style={{ fontSize: 11.5, color: "var(--text3)", marginRight: 2 }}>
            Төлөвөөр шүүх:
          </span>
          {[
            { id: "all", label: "Бүгд" },
            { id: "visible", label: `👁 Сайтад ил (${statusCounts.visibleCount})` },
            { id: "hidden", label: `🙈 Нуусан (${statusCounts.hiddenCount})` },
            ...(hentaiOnly
              ? [
                  {
                    id: "no_genre",
                    label: `🏷️ Төрөлгүй хентай (${statusCounts.noGenre})`,
                  },
                ]
              : []),
            { id: "no_sub", label: `🇲🇳 Хадмалгүй (${statusCounts.noSub})` },
            { id: "no_mn_meta", label: `📝 Орчуулаагүй (${statusCounts.noMeta})` },
            { id: "no_poster", label: `🖼️ Постер солиогүй (${statusCounts.noPoster})` },
            { id: "no_video", label: `🔗 Видео линкгүй (${statusCounts.noVideo})` },
          ].map((st) => {
            const active = statusFilter === st.id;
            const isHiddenPill = st.id === "hidden";
            return (
              <button
                key={st.id}
                type="button"
                onClick={() => setStatusFilter(st.id)}
                style={{
                  padding: "4px 10px",
                  borderRadius: 8,
                  fontSize: 11.5,
                  fontWeight: 600,
                  cursor: "pointer",
                  border: active
                    ? isHiddenPill
                      ? "1px solid rgba(245, 158, 11, 0.75)"
                      : "1px solid rgba(99, 202, 183, 0.7)"
                    : "1px solid var(--border)",
                  background: active
                    ? isHiddenPill
                      ? "rgba(245, 158, 11, 0.18)"
                      : "rgba(99, 202, 183, 0.16)"
                    : "var(--surface2)",
                  color: active
                    ? isHiddenPill
                      ? "#fbbf24"
                      : "#6ee7b7"
                    : "var(--text2)",
                }}
              >
                {st.label}
              </button>
            );
          })}
          {statusFilter === "hidden" && filteredEntries.length > 0 && (
            <button
              type="button"
              className="btn btn-secondary"
              onClick={handlePublishAllFilteredHidden}
              style={{
                marginLeft: "auto",
                padding: "4px 11px",
                fontSize: 11.5,
                fontWeight: 700,
                borderColor: "rgba(16, 185, 129, 0.55)",
                background: "rgba(16, 185, 129, 0.14)",
                color: "#6ee7b7",
              }}
            >
              👁 Бүгдийг сайтад гаргах ({filteredEntries.length})
            </button>
          )}
        </div>
      </div>

      {/* Live Progress Banners */}
      {batchAutoTagging && batchAutoTagProgress && (
        <div
          style={{
            marginBottom: 14,
            padding: "10px 14px",
            borderRadius: 10,
            background: "rgba(244, 63, 94, 0.12)",
            border: "1px solid rgba(244, 63, 94, 0.35)",
            fontSize: 12.5,
            color: "#fecdd3",
            display: "flex",
            justifyContent: "space-between",
            gap: 10,
            flexWrap: "wrap",
          }}
        >
          <span>
            🤖 Хентай төрлүүдийг автоматаар ангилж байна (
            {batchAutoTagProgress.current}/{batchAutoTagProgress.total}):{" "}
            <b>{batchAutoTagProgress.label}</b>
          </span>
          <span>🏷️ Ангилагдсан: {batchAutoTagProgress.updated}</span>
        </div>
      )}

      {batchMetaRunning && batchMetaProgress && (
        <div
          style={{
            marginBottom: 14,
            padding: "10px 14px",
            borderRadius: 10,
            background: "rgba(99, 202, 183, 0.12)",
            border: "1px solid rgba(99, 202, 183, 0.35)",
            fontSize: 12.5,
            color: "#99f6e4",
            display: "flex",
            justifyContent: "space-between",
            gap: 10,
            flexWrap: "wrap",
          }}
        >
          <span>
            ✨ Нэр & тайлбар орчуулж байна ({batchMetaProgress.current}/
            {batchMetaProgress.total}): <b>{batchMetaProgress.label}</b>
          </span>
          <span>✓ {batchMetaProgress.done}</span>
        </div>
      )}

      {batchPosterRunning && batchPosterProgress && (
        <div
          style={{
            marginBottom: 14,
            padding: "10px 14px",
            borderRadius: 10,
            background: "rgba(99, 102, 241, 0.12)",
            border: "1px solid rgba(139, 92, 246, 0.35)",
            fontSize: 12.5,
            color: "#ddd6fe",
            display: "flex",
            justifyContent: "space-between",
            gap: 10,
            flexWrap: "wrap",
          }}
        >
          <span>
            🤖 AI постер зурж байна ({batchPosterProgress.current}/
            {batchPosterProgress.total}): <b>{batchPosterProgress.label}</b>
          </span>
          <span style={{ fontSize: 11.5, color: "#a7f3d0" }}>
            Амжилттай: {batchPosterProgress.done}
            {batchPosterProgress.failed > 0
              ? ` • Алдаа: ${batchPosterProgress.failed}`
              : ""}
          </span>
        </div>
      )}

      {/* Catalog Grid */}
      {filteredEntries.length === 0 ? (
        <div
          style={{
            background: "var(--surface)",
            border: "1px dashed var(--border)",
            borderRadius: 12,
            padding: "48px 24px",
            textAlign: "center",
            color: "var(--text3)",
          }}
        >
          <div style={{ fontSize: 36, marginBottom: 10 }}>🎬</div>
          <div style={{ fontSize: 15, color: "var(--text2)", fontWeight: 600 }}>
            {catalog.length === 0
              ? "Одоогоор сайтад нэмсэн кино алга байна"
              : "Энэ шүүлтүүрт тохирох кино олдсонгүй"}
          </div>
          {catalog.length === 0 && onGoToAddTab && (
            <button
              type="button"
              className="btn btn-primary"
              style={{ marginTop: 14 }}
              onClick={onGoToAddTab}
            >
              ➕ Кино нэмэх хэсэг рүү орох
            </button>
          )}
        </div>
      ) : (
        <div
          style={{
            display: "grid",
            gridTemplateColumns: "repeat(auto-fill, minmax(320px, 1fr))",
            gap: 16,
          }}
        >
          {filteredEntries.map(({ item, mt, status }) => {
            const poster = imgUrl(item.poster_path, "w342");
            const title = item.customTitle || item.title || item.name;
            const year = (
              item.release_date ||
              item.first_air_date ||
              ""
            ).slice(0, 4);
            const itemKey = getCatalogItemKey(item);
            const hiddenOnSite = isCatalogItemHidden(item);

            return (
              <div
                key={itemKey}
                style={{
                  display: "flex",
                  gap: 14,
                  background: hiddenOnSite
                    ? "rgba(245, 158, 11, 0.045)"
                    : "var(--surface)",
                  border: hiddenOnSite
                    ? "1px dashed rgba(245, 158, 11, 0.55)"
                    : item.isHero
                      ? "1px solid var(--red)"
                      : "1px solid var(--border)",
                  borderRadius: 12,
                  padding: 14,
                  position: "relative",
                }}
              >
                {poster ? (
                  <img
                    src={poster}
                    alt={title}
                    onClick={() => onSelect?.(item)}
                    style={{
                      width: 80,
                      height: 118,
                      objectFit: "cover",
                      borderRadius: 8,
                      cursor: "pointer",
                      flexShrink: 0,
                      opacity: hiddenOnSite ? 0.68 : 1,
                    }}
                  />
                ) : (
                  <div
                    style={{
                      width: 80,
                      height: 118,
                      background: "var(--surface2)",
                      borderRadius: 8,
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "center",
                      fontSize: 24,
                      flexShrink: 0,
                      opacity: hiddenOnSite ? 0.68 : 1,
                    }}
                  >
                    🎬
                  </div>
                )}

                <div
                  style={{
                    flex: 1,
                    minWidth: 0,
                    display: "flex",
                    flexDirection: "column",
                    justifyContent: "space-between",
                  }}
                >
                  <div>
                    {/* Status Badges */}
                    <div
                      style={{
                        display: "flex",
                        alignItems: "center",
                        gap: 5,
                        flexWrap: "wrap",
                        marginBottom: 5,
                      }}
                    >
                      <span
                        style={{
                          background: hiddenOnSite
                            ? "rgba(245, 158, 11, 0.2)"
                            : "rgba(16, 185, 129, 0.16)",
                          color: hiddenOnSite ? "#fbbf24" : "#34d399",
                          border: hiddenOnSite
                            ? "1px solid rgba(245, 158, 11, 0.42)"
                            : "1px solid rgba(16, 185, 129, 0.35)",
                          fontSize: 10,
                          fontWeight: 700,
                          padding: "1px 6px",
                          borderRadius: 4,
                        }}
                      >
                        {hiddenOnSite ? "🙈 Нуусан" : "👁 Сайтад ил"}
                      </span>
                      {item.isHero && !hiddenOnSite && (
                        <span
                          style={{
                            background: "var(--red)",
                            color: "#fff",
                            fontSize: 10,
                            fontWeight: 700,
                            padding: "2px 6px",
                            borderRadius: 4,
                          }}
                        >
                          🔥 БАННЕР
                        </span>
                      )}
                      <span
                        style={{
                          background: status.hasMnSub
                            ? "rgba(72,199,116,0.18)"
                            : "rgba(255,159,67,0.16)",
                          color: status.hasMnSub ? "#48c774" : "#ff9f43",
                          fontSize: 10,
                          fontWeight: 700,
                          padding: "2px 6px",
                          borderRadius: 4,
                        }}
                      >
                        {status.hasMnSub
                          ? mt === "tv"
                            ? `🇲🇳 ${status.mnSubEpisodeCount} анги`
                            : "🇲🇳 Хадмал ✓"
                          : "Хадмалгүй"}
                      </span>
                      <span
                        style={{
                          background: status.hasMnTitle
                            ? "rgba(99,202,183,0.16)"
                            : "rgba(255,255,255,0.08)",
                          color: status.hasMnTitle ? "#63cab7" : "var(--text3)",
                          fontSize: 10,
                          fontWeight: 700,
                          padding: "2px 6px",
                          borderRadius: 4,
                        }}
                      >
                        {status.hasMnTitle ? "МН нэр ✓" : "Англи нэр"}
                      </span>
                      {isAnimeCatalogItem(item) && (
                        <span
                          className="kat-badge-anime"
                          title="Зөвхөн админаас Анимэ эрх олгосон хэрэглэгчдэд харагдана"
                        >
                          🎌 Анимэ · 🔒 Нууц
                        </span>
                      )}
                      {isAdultMovieCatalogItem(item) && (
                        <span
                          className="kat-badge-adult"
                          title="18+ Кино хэсэгт харагдана (18+ Secret VIP)"
                        >
                          🔞 18+ Кино
                        </span>
                      )}
                      {isAdminMovieCatalogItem(item) && (
                        <span
                          className="kat-badge-kino"
                          title="Энгийн хэрэглэгч болон VIP гишүүдэд харагдахгүй — зөвхөн Админ харна"
                        >
                          🎬 Кино · 🔒 Админ
                        </span>
                      )}
                      {item.customVideoUrl && (
                        <span
                          style={{
                            background: "rgba(72,199,116,0.18)",
                            color: "#48c774",
                            fontSize: 10,
                            fontWeight: 700,
                            padding: "2px 6px",
                            borderRadius: 4,
                          }}
                        >
                          🔗 Видео
                        </span>
                      )}
                    </div>

                    <div
                      onClick={() => onSelect?.(item)}
                      style={{
                        fontSize: 15,
                        fontWeight: 700,
                        color: "var(--text)",
                        cursor: "pointer",
                        whiteSpace: "nowrap",
                        overflow: "hidden",
                        textOverflow: "ellipsis",
                      }}
                      title={title}
                    >
                      {title}
                    </div>

                    <div
                      style={{
                        fontSize: 12,
                        color: "var(--text3)",
                        marginTop: 2,
                        display: "flex",
                        gap: 8,
                        alignItems: "center",
                      }}
                    >
                      <span>{year}</span>
                      <span style={{ color: "var(--red)", fontWeight: 600 }}>
                        {mt === "tv" ? "Цуврал" : "Кино"}
                      </span>
                      {item.vote_average > 0 && (
                        <span
                          style={{
                            color: "#f5c518",
                            display: "inline-flex",
                            alignItems: "center",
                            gap: 3,
                          }}
                        >
                          <StarIcon /> {Number(item.vote_average).toFixed(1)}
                        </span>
                      )}
                    </div>

                    {/* Assigned Category Pills (compact for 45+ categories) */}
                    {isAdminMovieCatalogItem(item) ? (
                      <div
                        style={{
                          display: "flex",
                          gap: 4,
                          flexWrap: "wrap",
                          marginTop: 6,
                          alignItems: "center",
                        }}
                      >
                        {(() => {
                          const assigned = getItemKinoGenres(item);
                          if (assigned.length === 0) {
                            return (
                              <span
                                style={{
                                  fontSize: 10,
                                  fontWeight: 700,
                                  background: "rgba(20, 184, 166, 0.14)",
                                  border: "1px solid rgba(45, 212, 191, 0.35)",
                                  color: "#5eead4",
                                  padding: "1px 7px",
                                  borderRadius: 999,
                                }}
                              >
                                🎬 Кино (Дэд төрөл сонгоогүй)
                              </span>
                            );
                          }
                          return assigned.map((genre) => (
                            <span
                              key={genre.id}
                              style={{
                                fontSize: 10,
                                fontWeight: 700,
                                background: genre.accentBg,
                                border: `1px solid ${genre.accent}`,
                                color: "#fff",
                                padding: "1px 7px",
                                borderRadius: 999,
                              }}
                            >
                              {genre.emoji} {genre.shortLabel || genre.label}
                            </span>
                          ));
                        })()}
                        <button
                          type="button"
                          onClick={() => onOpenModal?.(item)}
                          title={`${KINO_GENRES.length} кино төрлөөс сонгох`}
                          style={{
                            fontSize: 10,
                            fontWeight: 600,
                            background: "var(--surface2)",
                            border: "1px dashed var(--border)",
                            color: "var(--text2)",
                            padding: "1px 7px",
                            borderRadius: 999,
                            cursor: "pointer",
                          }}
                        >
                          + Төрөл
                        </button>
                      </div>
                    ) : isAdultMovieCatalogItem(item) ? (
                      <div
                        style={{
                          display: "flex",
                          gap: 4,
                          flexWrap: "wrap",
                          marginTop: 6,
                          alignItems: "center",
                        }}
                      >
                        {(() => {
                          const assigned = getItemAdultMovieGenres(item);
                          if (assigned.length === 0) {
                            return (
                              <span
                                style={{
                                  fontSize: 10,
                                  fontWeight: 700,
                                  background: "rgba(244, 63, 94, 0.14)",
                                  border: "1px solid rgba(251, 113, 133, 0.35)",
                                  color: "#fda4af",
                                  padding: "1px 7px",
                                  borderRadius: 999,
                                }}
                              >
                                🔞 18+ Кино (Дэд төрөл сонгоогүй)
                              </span>
                            );
                          }
                          return assigned.map((genre) => (
                            <span
                              key={genre.id}
                              style={{
                                fontSize: 10,
                                fontWeight: 700,
                                background: genre.accentBg,
                                border: `1px solid ${genre.accent}`,
                                color: "#fff",
                                padding: "1px 7px",
                                borderRadius: 999,
                              }}
                            >
                              {genre.emoji} {genre.shortLabel || genre.label}
                            </span>
                          ));
                        })()}
                        <button
                          type="button"
                          onClick={() => onOpenModal?.(item)}
                          title={`${ADULT_MOVIE_GENRES.length} дэд төрлөөс сонгох`}
                          style={{
                            fontSize: 10,
                            fontWeight: 600,
                            background: "var(--surface2)",
                            border: "1px dashed var(--border)",
                            color: "var(--text2)",
                            padding: "1px 7px",
                            borderRadius: 999,
                            cursor: "pointer",
                          }}
                        >
                          + Төрөл
                        </button>
                      </div>
                    ) : hentaiOnly && isHentaiCatalogItem(item) ? (
                      <div
                        style={{
                          display: "flex",
                          gap: 4,
                          flexWrap: "wrap",
                          marginTop: 6,
                          alignItems: "center",
                        }}
                      >
                        {(() => {
                          const assigned = getItemHentaiGenres(item);
                          if (assigned.length === 0) {
                            return (
                              <span
                                style={{
                                  fontSize: 10,
                                  fontWeight: 700,
                                  background: "rgba(245, 158, 11, 0.14)",
                                  border: "1px solid rgba(245, 158, 11, 0.35)",
                                  color: "#fbbf24",
                                  padding: "1px 7px",
                                  borderRadius: 999,
                                }}
                              >
                                🏷️ Төрөл оноогоогүй
                              </span>
                            );
                          }
                          return assigned.map((genre) => (
                            <button
                              key={genre.id}
                              type="button"
                              onClick={() =>
                                handleQuickToggleHentaiGenre(item, genre.id)
                              }
                              title={`«${genre.label}» төрлөөс хасах`}
                              style={{
                                fontSize: 10,
                                fontWeight: 700,
                                background: genre.accentBg,
                                border: `1px solid ${genre.accent}`,
                                color: "#fff",
                                padding: "1px 7px",
                                borderRadius: 999,
                                cursor: "pointer",
                              }}
                            >
                              {genre.emoji} {genre.shortLabel || genre.label} ×
                            </button>
                          ));
                        })()}
                        <button
                          type="button"
                          onClick={() => onOpenModal?.(item)}
                          title={`${HENTAI_GENRES.length} ангиллаас нэмж сонгох`}
                          style={{
                            fontSize: 10,
                            fontWeight: 600,
                            background: "var(--surface2)",
                            border: "1px dashed var(--border)",
                            color: "var(--text2)",
                            padding: "1px 7px",
                            borderRadius: 999,
                            cursor: "pointer",
                          }}
                        >
                          + Төрөл
                        </button>
                      </div>
                    ) : (
                      <div
                        style={{
                          display: "flex",
                          gap: 4,
                          flexWrap: "wrap",
                          marginTop: 6,
                        }}
                      >
                        {hentaiOnly && (
                          <span
                            style={{
                              fontSize: 10,
                              fontWeight: 700,
                              background: "rgba(245, 158, 11, 0.14)",
                              border: "1px solid rgba(245, 158, 11, 0.35)",
                              color: "#fbbf24",
                              padding: "1px 6px",
                              borderRadius: 4,
                            }}
                          >
                            🙈 Хентай горимд нуусан
                          </span>
                        )}
                        {(item.categories || []).map((cid) => {
                          const found = ADMIN_CATEGORIES.find(
                            (c) => c.id === cid,
                          );
                          return (
                            <span
                              key={cid}
                              style={{
                                fontSize: 10.5,
                                background: "var(--surface2)",
                                border: "1px solid var(--border)",
                                color: "var(--text2)",
                                padding: "1px 6px",
                                borderRadius: 4,
                              }}
                            >
                              {found ? found.label.split(" (")[0] : cid}
                            </span>
                          );
                        })}
                      </div>
                    )}
                  </div>

                  {/* Action buttons */}
                  <div
                    style={{
                      display: "flex",
                      gap: 6,
                      marginTop: 10,
                      flexWrap: "wrap",
                      alignItems: "center",
                    }}
                  >
                    <button
                      type="button"
                      className="btn btn-primary"
                      onClick={() => onSelect?.(item)}
                      style={{ padding: "5px 9px", fontSize: 11.5 }}
                    >
                      <PlayIcon /> Үзэх
                    </button>
                    <button
                      type="button"
                      className="btn btn-secondary"
                      onClick={() => onOpenModal?.(item)}
                      style={{ padding: "5px 9px", fontSize: 11.5 }}
                    >
                      ⚙️ Засах & Хадмал
                    </button>
                    {isHentaiCatalogItem(item) && (
                      <button
                        type="button"
                        className="btn btn-secondary"
                        disabled={!!autoTaggingKey || batchAutoTagging}
                        onClick={() => handleSingleAutoTag(item)}
                        style={{
                          padding: "5px 9px",
                          fontSize: 11.5,
                          fontWeight: 700,
                          borderColor: "rgba(244, 63, 94, 0.5)",
                          background: "rgba(244, 63, 94, 0.1)",
                          color: "#fda4af",
                        }}
                        title="AniList болон TMDB шошгуудаар ангиллуудыг автоматаар илрүүлж хадгалах"
                      >
                        {autoTaggingKey === `${mt}_${item.id}`
                          ? "⏳ Ангилж…"
                          : "🤖 Авто ангилах"}
                      </button>
                    )}
                    <button
                      type="button"
                      className="btn btn-secondary"
                      onClick={() => handleToggleSiteVisibility(item)}
                      style={{
                        padding: "5px 9px",
                        fontSize: 11.5,
                        fontWeight: 700,
                        borderColor: hiddenOnSite
                          ? "rgba(16, 185, 129, 0.6)"
                          : "rgba(245, 158, 11, 0.45)",
                        background: hiddenOnSite
                          ? "rgba(16, 185, 129, 0.16)"
                          : "rgba(245, 158, 11, 0.08)",
                        color: hiddenOnSite ? "#6ee7b7" : "#fbbf24",
                      }}
                      title={
                        hiddenOnSite
                          ? "Энэ киног сайт дээр шууд харагддаг болгох"
                          : "Энэ киног сайтаас түр нуух (хэрэглэгчдэд харагдахгүй)"
                      }
                    >
                      {hiddenOnSite ? "👁 Сайтад гаргах" : "🙈 Сайтаас нуух"}
                    </button>
                    {mt === "movie" && (
                      <AdminSrtUploadButton
                        subKey={`movie_${item.id}`}
                        title={title}
                        compact
                      />
                    )}
                    <button
                      type="button"
                      className="btn btn-secondary"
                      disabled={!!aiPosterBusyKey || batchPosterRunning}
                      onClick={() => handleQuickAiPoster(item)}
                      style={{
                        padding: "5px 9px",
                        fontSize: 11.5,
                        borderColor: "rgba(139, 92, 246, 0.5)",
                        color: "#c4b5fd",
                      }}
                      title="Босоо постерийг AI-аар Монгол гарчигтай болгож автоматаар солих"
                    >
                      {aiPosterBusyKey === `${mt}_${item.id}`
                        ? "⏳ AI…"
                        : "✨ Постер"}
                    </button>
                    <button
                      type="button"
                      className="btn btn-ghost"
                      onClick={() => handleSetHeroQuick(item)}
                      style={{
                        padding: "5px 9px",
                        fontSize: 11.5,
                        opacity: hiddenOnSite ? 0.55 : 1,
                      }}
                      title={
                        hiddenOnSite
                          ? "Баннер болгохын тулд эхлээд сайтад гаргана уу"
                          : "Нүүр хуудасны том баннер дээр тавих"
                      }
                    >
                      {item.isHero && !hiddenOnSite ? "Баннераас буулгах" : "🔥 Баннер"}
                    </button>
                    <button
                      type="button"
                      className="btn btn-ghost"
                      onClick={() => handleDelete(item)}
                      style={{
                        padding: "5px 9px",
                        fontSize: 11.5,
                        color: "#ff4d4f",
                      }}
                    >
                      Устгах
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
