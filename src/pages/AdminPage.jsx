import { useState, useEffect, useRef } from "react";
import { tmdbFetch, imgUrl } from "../utils/api";
import { StarIcon, PlayIcon } from "../components/Icons";
import {
  ADMIN_CATEGORIES,
  getAdminCatalog,
  addOrUpdateAdminItem,
  removeAdminItem,
  syncAdminCatalogFromSupabase,
  pushLocalCatalogToSupabase,
} from "../utils/adminCatalog";
import {
  syncMongolSubsManifest,
  pushLocalSubtitlesToSupabase,
} from "../utils/mongolSubtitles";
import {
  getSupabaseConfig,
  saveSupabaseConfig,
  isSupabaseReady,
  testSupabaseConnection,
} from "../utils/supabase";
import { AdminSrtUploadButton } from "../components/MongolSubtitleOverlay";
import AiSubtitleBatchPanel from "../components/AiSubtitleBatchPanel";
import AdminImageEditor from "../components/AdminImageEditor";
import {
  translateMediaMetadataWithGemini,
  getAiSubtitleJobState,
} from "../utils/aiSubtitleTranslator";
import { localizePosterWithGemini } from "../utils/aiPosterLocalizer";
import {
  useAuth,
  fetchPricingPlans,
  adminSearchUsers,
  adminFetchUserStats,
  adminGrantVip,
  adminRevokeVip,
  adminToggleAdminRole,
  adminFetchVipGrantsHistory,
  checkQpayStatus,
  isOwnerEmail,
} from "../utils/auth";
import {
  getVipBankConfig,
  saveVipBankConfig,
  syncVipBankConfigFromSupabase,
} from "../components/VipModal";

function formatRelativeTime(iso) {
  if (!iso) return "Тодорхойгүй";
  const time = new Date(iso).getTime();
  if (Number.isNaN(time)) return "Тодорхойгүй";
  const diffSec = Math.floor((Date.now() - time) / 1000);
  if (diffSec < 60) return "Дөнгөж сая";
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin} мин өмнө`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr} цагийн өмнө`;
  const diffDays = Math.floor(diffHr / 24);
  if (diffDays < 30) return `${diffDays} өдрийн өмнө`;
  return new Date(iso).toLocaleDateString("mn-MN");
}

function getUserVipStatus(u) {
  const now = Date.now();
  const expTime = u?.vip_expiration ? new Date(u.vip_expiration).getTime() : null;
  const activeVip = Boolean(u?.is_vip) && (expTime === null || expTime > now);
  const isLifetime = Boolean(u?.is_vip) && expTime === null;
  const isExpired =
    expTime !== null && expTime <= now;
  const daysLeft =
    activeVip && expTime !== null
      ? Math.max(1, Math.ceil((expTime - now) / (1000 * 60 * 60 * 24)))
      : null;
  const expStr = u?.vip_expiration
    ? new Date(u.vip_expiration).toLocaleDateString("mn-MN")
    : null;
  const isExpiringSoon = activeVip && daysLeft !== null && daysLeft <= 5;
  const isOnline =
    u?.last_seen && Date.now() - new Date(u.last_seen).getTime() < 15 * 60 * 1000;

  return {
    activeVip,
    isLifetime,
    isExpired,
    daysLeft,
    expStr,
    isExpiringSoon,
    isOnline,
  };
}

export default function AdminPage({ apiKey, onSelect }) {
  const { user, isAdmin, refreshProfile } = useAuth();
  const [catalog, setCatalog] = useState(() => getAdminCatalog());
  const [query, setQuery] = useState("");
  const [searching, setSearching] = useState(false);
  const [searchResults, setSearchResults] = useState([]);
  const [filterCat, setFilterCat] = useState("all");
  const [editingItem, setEditingItem] = useState(null);
  const [toastMsg, setToastMsg] = useState(null);

  // Supabase states
  const [sbOpen, setSbOpen] = useState(false);
  const [sbUrl, setSbUrl] = useState(() => getSupabaseConfig().url);
  const [sbKey, setSbKey] = useState(() => getSupabaseConfig().anonKey);
  const [sbStatus, setSbStatus] = useState(null);
  const [sbSyncing, setSbSyncing] = useState(false);

  // VIP & User management states
  const [vipPanelOpen, setVipPanelOpen] = useState(true);
  const [vipSubTab, setVipSubTab] = useState("users"); // "users" | "history" | "bank"
  const [userQuery, setUserQuery] = useState("");
  const [userFilter, setUserFilter] = useState("all"); // "all" | "vip" | "expiring" | "expired" | "admin"
  const [userSortBy, setUserSortBy] = useState("created_at"); // "created_at" | "last_seen" | "vip_expiration"
  const [userLimit, setUserLimit] = useState(50);
  const [userList, setUserList] = useState([]);
  const [loadingUsers, setLoadingUsers] = useState(false);
  const [userStats, setUserStats] = useState({
    totalUsers: 0,
    activeVipCount: 0,
    expiringSoonCount: 0,
    expiredVipCount: 0,
    adminCount: 0,
  });
  const [vipPlans, setVipPlans] = useState([]);
  const [selectedPlanId, setSelectedPlanId] = useState("");
  const [grantMode, setGrantMode] = useState("plan"); // "plan" | "days" | "date" | "lifetime"
  const [customGrantDays, setCustomGrantDays] = useState(7);
  const [customGrantDate, setCustomGrantDate] = useState(() => {
    const d = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000);
    return d.toISOString().slice(0, 10);
  });
  const [grantNote, setGrantNote] = useState("");
  const [grantingUserId, setGrantingUserId] = useState(null);
  const [expandedUserId, setExpandedUserId] = useState(null);
  const [confirmRevokeUserId, setConfirmRevokeUserId] = useState(null);
  const [copiedUserField, setCopiedUserField] = useState(null);
  const [grantHistory, setGrantHistory] = useState([]);
  const [loadingHistory, setLoadingHistory] = useState(false);
  const [savingBank, setSavingBank] = useState(false);
  const [bankConfig, setBankConfig] = useState(() => getVipBankConfig());
  const [qpayStatus, setQpayStatus] = useState({ checked: false, configured: false });

  // Form states for the modal
  const [selectedCategories, setSelectedCategories] = useState(["featured"]);
  const [isHero, setIsHero] = useState(false);
  const [customTitle, setCustomTitle] = useState("");
  const [customOverview, setCustomOverview] = useState("");
  const [customVideoUrl, setCustomVideoUrl] = useState("");
  const [customPosterPath, setCustomPosterPath] = useState("");
  const [customBackdropPath, setCustomBackdropPath] = useState("");
  const [translatingMeta, setTranslatingMeta] = useState(false);
  const [aiPosterBusyKey, setAiPosterBusyKey] = useState(null);
  const [batchPosterRunning, setBatchPosterRunning] = useState(false);
  const [batchPosterSkipDone, setBatchPosterSkipDone] = useState(true);
  const [batchPosterProgress, setBatchPosterProgress] = useState(null);
  const batchPosterAbortRef = useRef(null);
  const [subSeason, setSubSeason] = useState(1);
  const [subEp, setSubEp] = useState(1);
  const [siteTab, setSiteTab] = useState("kdrama");
  const [siteItems, setSiteItems] = useState([]);
  const [loadingSiteItems, setLoadingSiteItems] = useState(false);

  // Load the movies/dramas currently shown on the site so Admin can upload .SRT files to any of them
  useEffect(() => {
    if (!apiKey) return;
    let cancelled = false;
    setLoadingSiteItems(true);

    const endpoints = {
      kdrama: {
        url: "/discover/tv?with_origin_country=KR&sort_by=popularity.desc&page=1",
        type: "tv",
      },
      movies: { url: "/trending/movie/week?page=1", type: "movie" },
      series: { url: "/trending/tv/week?page=1", type: "tv" },
      cdrama: {
        url: "/discover/tv?with_origin_country=CN&sort_by=popularity.desc&page=1",
        type: "tv",
      },
      jdrama: {
        url: "/discover/tv?with_origin_country=JP&sort_by=popularity.desc&page=1",
        type: "tv",
      },
    };

    const cfg = endpoints[siteTab] || endpoints.kdrama;
    tmdbFetch(cfg.url, apiKey)
      .then((data) => {
        if (cancelled) return;
        setSiteItems(
          (data.results || []).map((i) => ({ ...i, media_type: cfg.type })),
        );
      })
      .catch(() => {
        if (!cancelled) setSiteItems([]);
      })
      .finally(() => {
        if (!cancelled) setLoadingSiteItems(false);
      });

    return () => {
      cancelled = true;
    };
  }, [apiKey, siteTab]);

  useEffect(() => {
    const sync = () => setCatalog(getAdminCatalog());
    window.addEventListener("streambert:admin-catalog-changed", sync);
    return () =>
      window.removeEventListener("streambert:admin-catalog-changed", sync);
  }, []);

  useEffect(() => {
    if (isSupabaseReady()) {
      testSupabaseConnection().then(setSbStatus);
    } else {
      setSbStatus({ ok: false, error: "Тохируулаагүй" });
    }
    fetchPricingPlans().then((list) => {
      setVipPlans(list);
      if (list.length > 0) setSelectedPlanId(list[0].id);
    });
    syncVipBankConfigFromSupabase().then((cfg) => {
      if (cfg) setBankConfig(cfg);
    });
    checkQpayStatus().then((st) => {
      setQpayStatus({ checked: true, configured: Boolean(st?.configured) });
    });
  }, []);

  const refreshVipStatsAndHistory = async () => {
    const [stats, history] = await Promise.all([
      adminFetchUserStats(),
      adminFetchVipGrantsHistory(50),
    ]);
    setUserStats(stats);
    setGrantHistory(history);
  };

  useEffect(() => {
    if (!vipPanelOpen) return;
    refreshVipStatsAndHistory();
  }, [vipPanelOpen]);

  useEffect(() => {
    if (!vipPanelOpen) return;
    let cancelled = false;
    const timer = setTimeout(async () => {
      setLoadingUsers(true);
      const rows = await adminSearchUsers({
        query: userQuery,
        sortBy: userSortBy,
        limit: userLimit,
      });
      if (!cancelled) {
        setUserList(rows);
        setLoadingUsers(false);
      }
    }, 240);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [vipPanelOpen, userQuery, userSortBy, userLimit]);

  const handleRefreshUsersList = async () => {
    setLoadingUsers(true);
    setLoadingHistory(true);
    try {
      const [rows, stats, history] = await Promise.all([
        adminSearchUsers({
          query: userQuery,
          sortBy: userSortBy,
          limit: userLimit,
        }),
        adminFetchUserStats(),
        adminFetchVipGrantsHistory(50),
      ]);
      setUserList(rows);
      setUserStats(stats);
      setGrantHistory(history);
      showToast("✓ Хэрэглэгчдийн жагсаалт болон статистик шинэчлэгдлээ!");
    } finally {
      setLoadingUsers(false);
      setLoadingHistory(false);
    }
  };

  const getActiveGrantPreviewLabel = (activeVip = false) => {
    const actionWord = activeVip ? "сунгах" : "олгох";
    if (grantMode === "lifetime") {
      return `♾️ Хугацаагүй VIP ${actionWord}`;
    }
    if (grantMode === "days") {
      return `👑 +${Number(customGrantDays) || 7} хоног ${actionWord}`;
    }
    if (grantMode === "date") {
      return `📆 ${customGrantDate} хүртэл`;
    }
    const plan =
      vipPlans.find((p) => String(p.id) === String(selectedPlanId)) ||
      vipPlans[0];
    return `👑 ${plan?.title || "VIP"} ${actionWord}`;
  };

  const handleGrantVipToUser = async (targetUser, overrideOpts = null) => {
    const plan =
      vipPlans.find((p) => String(p.id) === String(selectedPlanId)) ||
      vipPlans[0];

    const payload = {
      targetUser,
      adminUserId: user?.id,
      note: grantNote,
    };

    if (overrideOpts) {
      Object.assign(payload, overrideOpts);
    } else if (grantMode === "lifetime") {
      payload.isLifetime = true;
    } else if (grantMode === "days") {
      payload.customDays = Number(customGrantDays) || 7;
    } else if (grantMode === "date") {
      payload.customExpirationDate = customGrantDate;
    } else {
      payload.plan = plan;
    }

    setGrantingUserId(targetUser.id);
    try {
      const res = await adminGrantVip(payload);
      if (res.ok) {
        setUserList((prev) =>
          prev.map((u) =>
            u.id === targetUser.id ? { ...u, ...res.profile } : u,
          ),
        );
        if (user?.id === targetUser.id) {
          await refreshProfile();
        }
        refreshVipStatsAndHistory();
        showToast(
          `👑 ${targetUser.full_name || targetUser.email}-д «${res.packageTitle || plan?.title || "VIP"}» амжилттай олголоо!`,
        );
      } else {
        showToast(`⚠️ Алдаа: ${res.error}`);
      }
    } finally {
      setGrantingUserId(null);
    }
  };

  const handleRevokeUserVip = async (targetUser) => {
    setGrantingUserId(targetUser.id);
    try {
      const res = await adminRevokeVip(targetUser.id);
      if (res.ok) {
        setUserList((prev) =>
          prev.map((u) =>
            u.id === targetUser.id ? { ...u, ...res.profile } : u,
          ),
        );
        setConfirmRevokeUserId(null);
        if (user?.id === targetUser.id) {
          await refreshProfile();
        }
        refreshVipStatsAndHistory();
        showToast(
          `✓ ${targetUser.full_name || targetUser.email}-ийн VIP эрхийг цуцаллаа`,
        );
      } else {
        showToast(`⚠️ Алдаа: ${res.error}`);
      }
    } finally {
      setGrantingUserId(null);
    }
  };

  const handleToggleUserAdmin = async (targetUser) => {
    const nextAdminState = !targetUser.is_admin;
    setGrantingUserId(targetUser.id);
    try {
      const res = await adminToggleAdminRole({
        targetUser,
        makeAdmin: nextAdminState,
      });
      if (res.ok) {
        setUserList((prev) =>
          prev.map((u) =>
            u.id === targetUser.id ? { ...u, ...res.profile } : u,
          ),
        );
        if (user?.id === targetUser.id) {
          await refreshProfile();
        }
        refreshVipStatsAndHistory();
        showToast(
          nextAdminState
            ? `🛡️ ${targetUser.full_name || targetUser.email}-д АДМИН эрх олголоо!`
            : `✓ ${targetUser.full_name || targetUser.email}-ийн админ эрхийг хаслаа`,
        );
      } else {
        showToast(`⚠️ Алдаа: ${res.error}`);
      }
    } finally {
      setGrantingUserId(null);
    }
  };

  const handleCopyUserField = (text, key) => {
    if (!text) return;
    navigator.clipboard?.writeText(String(text));
    setCopiedUserField(key);
    setTimeout(() => setCopiedUserField(null), 1800);
  };

  const handleSaveBankConfig = async () => {
    setSavingBank(true);
    try {
      await saveVipBankConfig(bankConfig);
      showToast(
        "✓ VIP төлбөрийн дансны мэдээлэл Supabase-д хадгалагдаж бүх хэрэглэгчид шинэчлэгдлээ!",
      );
    } finally {
      setSavingBank(false);
    }
  };

  const filteredUserList = userList.filter((u) => {
    const st = getUserVipStatus(u);
    if (userFilter === "vip") return st.activeVip;
    if (userFilter === "expiring") return st.isExpiringSoon;
    if (userFilter === "expired") return !st.activeVip;
    if (userFilter === "admin") return Boolean(u.is_admin) || isOwnerEmail(u.email);
    return true;
  });

  const showToast = (msg) => {
    setToastMsg(msg);
    setTimeout(() => setToastMsg(null), 2600);
  };

  const handleSaveSupabaseConfig = async () => {
    saveSupabaseConfig({ url: sbUrl, anonKey: sbKey });
    setSbSyncing(true);
    try {
      const res = await testSupabaseConnection();
      setSbStatus(res);
      if (res.ok) {
        await pushLocalCatalogToSupabase();
        await pushLocalSubtitlesToSupabase();
        await syncAdminCatalogFromSupabase();
        await syncMongolSubsManifest();
        const updatedStatus = await testSupabaseConnection();
        setSbStatus(updatedStatus);
        showToast("✓ Supabase өгөгдлийн сан амжилттай холбогдож синк хийгдлээ!");
        setSbOpen(false);
      } else {
        showToast(`⚠️ Supabase алдаа: ${res.error}`);
      }
    } finally {
      setSbSyncing(false);
    }
  };

  const handleManualSync = async () => {
    if (!isSupabaseReady()) {
      setSbOpen(true);
      return;
    }
    setSbSyncing(true);
    try {
      await pushLocalCatalogToSupabase();
      await pushLocalSubtitlesToSupabase();
      await syncAdminCatalogFromSupabase();
      await syncMongolSubsManifest();
      const res = await testSupabaseConnection();
      setSbStatus(res);
      if (res.ok) {
        showToast(
          `✓ Supabase синк амжилттай! (Кино: ${res.catalogCount}, Хадмал: ${res.subCount})`,
        );
      } else {
        showToast(`⚠️ Синк алдаа: ${res.error}`);
      }
    } finally {
      setSbSyncing(false);
    }
  };

  // Live TMDB search
  useEffect(() => {
    const q = query.trim();
    if (!q || !apiKey) {
      setSearchResults([]);
      return;
    }

    const timer = setTimeout(async () => {
      setSearching(true);
      try {
        const data = await tmdbFetch(
          `/search/multi?query=${encodeURIComponent(q)}&page=1`,
          apiKey,
        );
        const valid = (data.results || []).filter(
          (r) => r.media_type === "movie" || r.media_type === "tv",
        );
        setSearchResults(valid);
      } catch {
        setSearchResults([]);
      } finally {
        setSearching(false);
      }
    }, 320);

    return () => clearTimeout(timer);
  }, [query, apiKey]);

  const openAddOrEditModal = (item) => {
    const mt = item.media_type || (item.first_air_date ? "tv" : "movie");
    const existing = catalog.find(
      (c) => c.media_type === mt && Number(c.id) === Number(item.id),
    );

    if (existing) {
      setSelectedCategories(
        existing.categories?.length ? existing.categories : ["featured"],
      );
      setIsHero(!!existing.isHero);
      setCustomTitle(existing.customTitle || "");
      setCustomOverview(existing.customOverview || "");
      setCustomVideoUrl(existing.customVideoUrl || "");
      setCustomPosterPath(existing.poster_path || "");
      setCustomBackdropPath(existing.backdrop_path || "");
      setEditingItem(existing);
    } else {
      // Auto-guess default categories based on origin country & media_type
      const defaults = ["featured"];
      const countries = item.origin_country || [];
      if (countries.includes("KR")) defaults.push("kdrama");
      else if (countries.includes("CN")) defaults.push("cdrama");
      else if (countries.includes("JP")) defaults.push("jdrama");
      else if (mt === "movie") defaults.push("movies");
      else defaults.push("series");

      setSelectedCategories(defaults);
      setIsHero(false);
      setCustomTitle("");
      setCustomOverview("");
      setCustomVideoUrl("");
      setCustomPosterPath(item.poster_path || "");
      setCustomBackdropPath(item.backdrop_path || "");
      setEditingItem({
        ...item,
        media_type: mt,
        originalPosterPath: item.poster_path || null,
        originalBackdropPath: item.backdrop_path || null,
      });
    }
  };

  const toggleCategory = (catId) => {
    setSelectedCategories((prev) => {
      if (prev.includes(catId)) {
        const next = prev.filter((c) => c !== catId);
        return next.length > 0 ? next : ["featured"];
      }
      return [...prev, catId];
    });
  };

  const handleSaveItem = () => {
    if (!editingItem) return;
    const updated = addOrUpdateAdminItem(editingItem, {
      categories: selectedCategories,
      isHero,
      customTitle,
      customOverview,
      customVideoUrl,
      posterPath: customPosterPath,
      backdropPath: customBackdropPath,
    });
    setCatalog(updated);
    setEditingItem(null);
    showToast("✓ Кино амжилттай хадгалагдлаа!");
  };

  const applyTranslatedMetadata = ({ title, overview }, { autoSave = false } = {}) => {
    const nextTitle = (title || "").trim();
    const nextOverview = (overview || "").trim();
    if (nextTitle) setCustomTitle(nextTitle);
    if (nextOverview) setCustomOverview(nextOverview);

    if (editingItem) {
      const mt =
        editingItem.media_type || (editingItem.first_air_date ? "tv" : "movie");
      const existsInCatalog = catalog.some(
        (c) => c.media_type === mt && Number(c.id) === Number(editingItem.id),
      );
      if (existsInCatalog || autoSave) {
        const updated = addOrUpdateAdminItem(editingItem, {
          categories: selectedCategories,
          isHero,
          customTitle: nextTitle || customTitle,
          customOverview: nextOverview || customOverview,
          customVideoUrl,
          posterPath: customPosterPath,
          backdropPath: customBackdropPath,
        });
        setCatalog(updated);
      }
    }
  };

  const handleAiTranslateMeta = async () => {
    if (!editingItem || translatingMeta) return;
    setTranslatingMeta(true);
    try {
      const res = await translateMediaMetadataWithGemini({
        tmdbId: editingItem.id,
        mediaType: editingItem.media_type === "tv" ? "tv" : "movie",
        title:
          editingItem.originalTitle ||
          editingItem.title ||
          editingItem.name ||
          "",
        overview: editingItem.overview || "",
        tmdbApiKey: apiKey,
      });
      applyTranslatedMetadata(res);
      showToast("✨ Киноны нэр болон тайлбарыг AI-аар Монгол болголоо!");
    } catch (err) {
      showToast(`⚠️ ${err.message || "Орчуулахад алдаа гарлаа"}`);
    } finally {
      setTranslatingMeta(false);
    }
  };

  const applyGeneratedPoster = (result) => {
    if (!editingItem || !result?.dataUrl) return;
    const nextPoster = result.dataUrl;
    const nextTitle = (customTitle || result.resolvedTitle || "").trim();
    setCustomPosterPath(nextPoster);
    if (!customTitle && result.resolvedTitle) {
      setCustomTitle(result.resolvedTitle);
    }
    const updated = addOrUpdateAdminItem(editingItem, {
      categories: selectedCategories,
      isHero,
      customTitle: nextTitle,
      customOverview,
      customVideoUrl,
      posterPath: nextPoster,
      backdropPath: customBackdropPath,
    });
    setCatalog(updated);
    showToast("✨ Босоо постер AI-аар Монгол болж автоматаар солигдлоо!");
  };

  const guessItemCategories = (item, mt) => {
    if (Array.isArray(item.categories) && item.categories.length > 0) {
      return item.categories;
    }
    const defaults = ["featured"];
    const countries = item.origin_country || [];
    if (countries.includes("KR")) defaults.push("kdrama");
    else if (countries.includes("CN")) defaults.push("cdrama");
    else if (countries.includes("JP")) defaults.push("jdrama");
    else if (mt === "movie") defaults.push("movies");
    else defaults.push("series");
    return defaults;
  };

  const handleQuickAiPoster = async (item) => {
    const mt = item.media_type === "tv" ? "tv" : "movie";
    const itemKey = `${mt}_${item.id}`;
    if (aiPosterBusyKey || batchPosterRunning) return;

    const existing = catalog.find(
      (c) => c.media_type === mt && Number(c.id) === Number(item.id),
    );
    const sourcePoster =
      existing?.originalPosterPath ||
      item.originalPosterPath ||
      existing?.poster_path ||
      item.poster_path;

    if (!sourcePoster) {
      showToast("⚠️ Энэ кинонд босоо постер зураг алга байна.");
      return;
    }

    setAiPosterBusyKey(itemKey);
    try {
      const result = await localizePosterWithGemini({
        posterPath: sourcePoster,
        originalTitle:
          existing?.originalTitle || item.originalTitle || item.title || item.name || "",
        mongolianTitle: existing?.customTitle || "",
        mediaType: mt,
      });

      const baseItem = existing || { ...item, media_type: mt };
      const updated = addOrUpdateAdminItem(baseItem, {
        categories: guessItemCategories(baseItem, mt),
        isHero: !!baseItem.isHero,
        customTitle: baseItem.customTitle || result.resolvedTitle || "",
        customOverview: baseItem.customOverview || "",
        customVideoUrl: baseItem.customVideoUrl || "",
        posterPath: result.dataUrl,
        backdropPath: baseItem.backdrop_path || item.backdrop_path || null,
      });
      setCatalog(updated);
      showToast(
        `✨ «${result.resolvedTitle || baseItem.title || baseItem.name}» постер автоматаар солигдлоо!`,
      );
    } catch (err) {
      showToast(`⚠️ ${err.message || "AI постер солиход алдаа гарлаа"}`);
    } finally {
      setAiPosterBusyKey(null);
    }
  };

  const handleBatchAiPosters = async () => {
    if (batchPosterRunning) {
      batchPosterAbortRef.current?.abort();
      setBatchPosterRunning(false);
      return;
    }

    const targets = filteredCatalog.filter((item) => {
      const hasPoster = !!(item.originalPosterPath || item.poster_path);
      if (!hasPoster) return false;
      if (batchPosterSkipDone && item.poster_path?.startsWith("data:")) {
        return false;
      }
      return true;
    });

    if (targets.length === 0) {
      showToast("Шинэчлэх шаардлагатай постер олдсонгүй.");
      return;
    }

    const controller = new AbortController();
    batchPosterAbortRef.current = controller;
    setBatchPosterRunning(true);
    let done = 0;
    let failed = 0;

    for (let i = 0; i < targets.length; i++) {
      if (controller.signal.aborted) break;
      const item = targets[i];
      const mt = item.media_type === "tv" ? "tv" : "movie";
      const label = item.title || item.name || `#${item.id}`;

      setBatchPosterProgress({
        current: i + 1,
        total: targets.length,
        label,
        done,
        failed,
      });

      try {
        const sourcePoster = item.originalPosterPath || item.poster_path;
        const result = await localizePosterWithGemini({
          posterPath: sourcePoster,
          originalTitle: item.originalTitle || item.title || item.name || "",
          mongolianTitle: item.customTitle || "",
          mediaType: mt,
          signal: controller.signal,
        });

        const updated = addOrUpdateAdminItem(item, {
          categories: guessItemCategories(item, mt),
          isHero: !!item.isHero,
          customTitle: item.customTitle || result.resolvedTitle || "",
          customOverview: item.customOverview || "",
          customVideoUrl: item.customVideoUrl || "",
          posterPath: result.dataUrl,
          backdropPath: item.backdrop_path || null,
        });
        setCatalog(updated);
        done++;
      } catch (err) {
        if (err?.name === "AbortError") break;
        failed++;
      }
    }

    setBatchPosterRunning(false);
    batchPosterAbortRef.current = null;
    setBatchPosterProgress(null);
    showToast(
      `✨ Постер AI шинэчлэлт дууслаа: ${done} амжилттай${failed > 0 ? `, ${failed} амжилтгүй` : ""}.`,
    );
  };

  const handleDelete = (item) => {
    const updated = removeAdminItem(item.media_type, item.id);
    setCatalog(updated);
    showToast("Хадгалсан жагсаалтаас хасагдлаа");
  };

  const handleSetHeroQuick = (item) => {
    const updated = addOrUpdateAdminItem(item, {
      categories: item.categories || ["featured"],
      isHero: !item.isHero,
      customTitle: item.customTitle || "",
      customOverview: item.customOverview || "",
      customVideoUrl: item.customVideoUrl || "",
    });
    setCatalog(updated);
    showToast(
      !item.isHero
        ? "🔥 Нүүр хуудасны том баннер дээр тавигдлаа!"
        : "Баннераас буулгалаа",
    );
  };

  const filteredCatalog =
    filterCat === "all"
      ? catalog
      : catalog.filter((item) => (item.categories || []).includes(filterCat));

  if (!isAdmin) {
    return (
      <div
        className="fade-in"
        style={{
          padding: "80px 40px",
          textAlign: "center",
          maxWidth: 480,
          margin: "0 auto",
        }}
      >
        <div style={{ fontSize: 48, marginBottom: 14 }}>🔒</div>
        <h2 style={{ fontSize: 22, fontWeight: 700, marginBottom: 8 }}>
          Зөвхөн Админ хандах эрхтэй
        </h2>
        <p style={{ color: "var(--text2)", fontSize: 14, lineHeight: 1.5 }}>
          Энэхүү удирдлагын самбар руу зөвхөн админ эрхтэй хэрэглэгч нэвтрэх
          боломжтой.
        </p>
      </div>
    );
  }

  return (
    <div className="fade-in" style={{ padding: "36px 40px 80px" }}>
      {toastMsg && <div className="toast">{toastMsg}</div>}

      {/* Header */}
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          flexWrap: "wrap",
          gap: 16,
          marginBottom: 28,
        }}
      >
        <div>
          <div
            style={{
              fontFamily: "var(--font-display)",
              fontSize: 38,
              letterSpacing: 1,
              display: "flex",
              alignItems: "center",
              gap: 12,
            }}
          >
            <span>👑</span> АДМИН САМБАР
          </div>
          <div style={{ color: "var(--text2)", fontSize: 14, marginTop: 4 }}>
            TMDB сангаас дурын кино, драма, анимэ хайж сонгоод одоо байгаа
            жагсаалт дээрээ нэмэх, засах болон баннер дээр онцлох
          </div>
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
          <button
            type="button"
            className="btn btn-secondary"
            onClick={handleManualSync}
            disabled={sbSyncing}
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: 8,
              borderColor: sbStatus?.ok
                ? "rgba(62, 207, 142, 0.45)"
                : "var(--border)",
              color: sbStatus?.ok ? "#3ecf8e" : "var(--text2)",
              padding: "9px 14px",
              fontSize: 12.5,
            }}
            title="Одоо байгаа кино болон .SRT хадмалуудыг Supabase-тэй синк хийх"
          >
            <span>⚡</span>
            {sbSyncing
              ? "Supabase синк хийж байна…"
              : sbStatus?.ok
                ? `Supabase Холбогдсон (Кино: ${sbStatus.catalogCount ?? catalog.length}, Хадмал: ${sbStatus.subCount ?? 0})`
                : "Supabase Холбох / Синк"}
          </button>
          <button
            type="button"
            className="btn btn-secondary"
            onClick={() => setVipPanelOpen((v) => !v)}
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: 7,
              borderColor: vipPanelOpen
                ? "var(--gold)"
                : "rgba(245, 197, 24, 0.45)",
              background: vipPanelOpen
                ? "rgba(245, 197, 24, 0.16)"
                : "var(--surface2)",
              color: "var(--gold)",
              padding: "9px 14px",
              fontSize: 12.5,
              fontWeight: 700,
            }}
          >
            <span>👑</span> Хэрэглэгч & VIP Удирдах
          </button>
          <button
            type="button"
            className="btn btn-ghost"
            onClick={() => setSbOpen((v) => !v)}
            style={{ padding: "9px 12px", fontSize: 12.5 }}
            title="Supabase тохиргоо"
          >
            ⚙️ DB Тохиргоо
          </button>
          <div
            style={{
              background: "var(--surface2)",
              border: "1px solid var(--border)",
              borderRadius: 10,
              padding: "10px 18px",
              fontSize: 13,
              color: "var(--text2)",
            }}
          >
            Нийт нэмсэн кино:{" "}
            <strong style={{ color: "var(--red)", fontSize: 16 }}>
              {catalog.length}
            </strong>
          </div>
        </div>
      </div>

      {sbOpen && (
        <div
          style={{
            background: "var(--surface)",
            border: "1px solid rgba(62, 207, 142, 0.35)",
            borderRadius: 14,
            padding: "20px 24px",
            marginBottom: 28,
          }}
        >
          <div
            style={{
              fontWeight: 700,
              fontSize: 15,
              color: "#3ecf8e",
              marginBottom: 8,
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
            }}
          >
            <span>⚡ Supabase Өгөгдлийн Сангийн Тохиргоо</span>
            {sbStatus && (
              <span
                style={{
                  fontSize: 12,
                  color: sbStatus.ok ? "#3ecf8e" : "#ff6b6b",
                }}
              >
                {sbStatus.ok
                  ? `✓ Холболт хэвийн (Каталог: ${sbStatus.catalogCount}, Хадмал: ${sbStatus.subCount})`
                  : `Төлөв: ${sbStatus.error}`}
              </span>
            )}
          </div>
          <div
            style={{
              display: "grid",
              gridTemplateColumns: "1fr 1fr auto",
              gap: 12,
              alignItems: "end",
            }}
          >
            <div>
              <label
                style={{
                  display: "block",
                  fontSize: 12,
                  color: "var(--text3)",
                  marginBottom: 6,
                }}
              >
                Supabase Project URL
              </label>
              <input
                className="search-input"
                style={{ width: "100%", padding: "10px 14px", fontSize: 13 }}
                placeholder="https://xxxx.supabase.co"
                value={sbUrl}
                onChange={(e) => setSbUrl(e.target.value)}
              />
            </div>
            <div>
              <label
                style={{
                  display: "block",
                  fontSize: 12,
                  color: "var(--text3)",
                  marginBottom: 6,
                }}
              >
                Supabase Anon / Publishable Key
              </label>
              <input
                className="search-input"
                style={{ width: "100%", padding: "10px 14px", fontSize: 13 }}
                placeholder="eyJhbGciOiJIUzI1NiIsInR5cCI6..."
                value={sbKey}
                onChange={(e) => setSbKey(e.target.value)}
              />
            </div>
            <button
              type="button"
              className="btn btn-primary"
              onClick={handleSaveSupabaseConfig}
              disabled={sbSyncing}
              style={{
                background: "#3ecf8e",
                color: "#0b1310",
                fontWeight: 700,
                padding: "10px 18px",
              }}
            >
              {sbSyncing ? "Шалгаж байна…" : "Хадгалах & Синк"}
            </button>
          </div>
        </div>
      )}

      {/* ── VIP & User Management Panel ── */}
      {vipPanelOpen && (
        <div
          style={{
            background: "var(--surface)",
            border: "1px solid rgba(245, 197, 24, 0.42)",
            borderRadius: 16,
            padding: "24px 28px",
            marginBottom: 28,
            boxShadow: "0 14px 40px rgba(0, 0, 0, 0.45)",
          }}
        >
          {/* Top Header & Sub-navigation Tabs */}
          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              flexWrap: "wrap",
              gap: 14,
              marginBottom: 18,
            }}
          >
            <div>
              <div
                style={{
                  fontWeight: 800,
                  fontSize: 17,
                  color: "var(--gold)",
                  display: "flex",
                  alignItems: "center",
                  gap: 8,
                }}
              >
                <span>👑</span> Хэрэглэгч Хайх & Эрх Олгох Удирдлага (Supabase profiles)
              </div>
              <div style={{ fontSize: 12.5, color: "var(--text2)", marginTop: 3 }}>
                Хэрэглэгчийг Unique ID, И-мэйл, Нэрээр хайж VIP багц, дурын хоног,
                хугацаагүй VIP болон Админ эрх олгох, түүх хянах
              </div>
            </div>

            <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
              {[
                { id: "users", label: "👥 Хэрэглэгчид & Эрх олгох" },
                {
                  id: "history",
                  label: `📜 Эрх олгосон түүх (${grantHistory.length})`,
                },
                { id: "bank", label: "🏦 Данс & Төлбөрийн тохиргоо" },
              ].map((tab) => {
                const active = vipSubTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setVipSubTab(tab.id)}
                    style={{
                      padding: "8px 14px",
                      borderRadius: 9,
                      fontSize: 12.5,
                      fontWeight: 700,
                      cursor: "pointer",
                      border: active
                        ? "1px solid var(--gold)"
                        : "1px solid var(--border)",
                      background: active
                        ? "rgba(245, 197, 24, 0.16)"
                        : "var(--surface2)",
                      color: active ? "var(--gold)" : "var(--text2)",
                      transition: "all 0.15s",
                    }}
                  >
                    {tab.label}
                  </button>
                );
              })}

              <button
                type="button"
                className="btn btn-secondary"
                onClick={handleRefreshUsersList}
                disabled={loadingUsers || loadingHistory}
                style={{ padding: "8px 12px", fontSize: 12 }}
                title="Жагсаалт болон статистик шинэчлэх"
              >
                🔄 Шинэчлэх
              </button>
            </div>
          </div>

          {/* Summary Statistics Cards (Clickable Filters) */}
          <div
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(auto-fit, minmax(155px, 1fr))",
              gap: 10,
              marginBottom: 18,
            }}
          >
            {[
              {
                id: "all",
                label: "Нийт хэрэглэгч",
                value: userStats.totalUsers,
                icon: "👥",
                color: "#fff",
                borderColor: "rgba(255,255,255,0.2)",
              },
              {
                id: "vip",
                label: "Идэвхтэй VIP",
                value: userStats.activeVipCount,
                icon: "👑",
                color: "var(--gold)",
                borderColor: "rgba(245,197,24,0.45)",
              },
              {
                id: "expiring",
                label: "Удахгүй дуусах (≤5х)",
                value: userStats.expiringSoonCount,
                icon: "⏳",
                color: "#ff9f43",
                borderColor: "rgba(255,159,67,0.45)",
              },
              {
                id: "expired",
                label: "VIP бус / Дууссан",
                value: Math.max(0, userStats.totalUsers - userStats.activeVipCount),
                icon: "⌛",
                color: "var(--text2)",
                borderColor: "var(--border)",
              },
              {
                id: "admin",
                label: "Админууд",
                value: userStats.adminCount,
                icon: "🛡️",
                color: "#ff6b6b",
                borderColor: "rgba(229,9,20,0.45)",
              },
            ].map((card) => {
              const selected = vipSubTab === "users" && userFilter === card.id;
              return (
                <div
                  key={card.id}
                  onClick={() => {
                    setVipSubTab("users");
                    setUserFilter(card.id);
                  }}
                  style={{
                    background: selected
                      ? "rgba(245, 197, 24, 0.1)"
                      : "var(--surface2)",
                    border: selected
                      ? `1px solid ${card.borderColor}`
                      : "1px solid var(--border)",
                    borderRadius: 11,
                    padding: "11px 14px",
                    cursor: "pointer",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: 10,
                    transition: "all 0.15s",
                  }}
                >
                  <div>
                    <div style={{ fontSize: 11.5, color: "var(--text3)" }}>
                      {card.label}
                    </div>
                    <div
                      style={{
                        fontSize: 21,
                        fontWeight: 800,
                        color: card.color,
                        marginTop: 2,
                        lineHeight: 1.1,
                      }}
                    >
                      {card.value}
                    </div>
                  </div>
                  <span style={{ fontSize: 22, opacity: 0.9 }}>{card.icon}</span>
                </div>
              );
            })}
          </div>

          {/* ── TAB 1: USERS & PERMISSION GRANTING ── */}
          {vipSubTab === "users" && (
            <>
              {/* Flexible Grant Mode Configuration Box */}
              <div
                style={{
                  background: "var(--surface2)",
                  border: "1px solid rgba(245, 197, 24, 0.28)",
                  borderRadius: 12,
                  padding: "14px 16px",
                  marginBottom: 16,
                }}
              >
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    flexWrap: "wrap",
                    gap: 10,
                    marginBottom: 12,
                  }}
                >
                  <div
                    style={{
                      fontSize: 12.5,
                      fontWeight: 700,
                      color: "var(--gold)",
                      display: "flex",
                      alignItems: "center",
                      gap: 6,
                    }}
                  >
                    <span>⚡</span> Олгох VIP эрхийн төрөл ба хугацаа сонгох:
                  </div>

                  {/* Grant Mode Pills */}
                  <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                    {[
                      { id: "plan", label: "📦 Багцаар" },
                      { id: "days", label: "📅 Дурын хоногоор" },
                      { id: "date", label: "📆 Дуусах огноогоор" },
                      { id: "lifetime", label: "♾️ Хугацаагүй VIP" },
                    ].map((m) => {
                      const active = grantMode === m.id;
                      return (
                        <button
                          key={m.id}
                          type="button"
                          onClick={() => setGrantMode(m.id)}
                          style={{
                            padding: "5px 11px",
                            borderRadius: 999,
                            fontSize: 12,
                            fontWeight: 700,
                            cursor: "pointer",
                            border: active
                              ? "1px solid var(--gold)"
                              : "1px solid var(--border)",
                            background: active
                              ? "rgba(245, 197, 24, 0.18)"
                              : "var(--surface)",
                            color: active ? "var(--gold)" : "var(--text2)",
                          }}
                        >
                          {m.label}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Mode-Specific Controls + Note Input */}
                <div
                  style={{
                    display: "grid",
                    gridTemplateColumns: "repeat(auto-fit, minmax(250px, 1fr))",
                    gap: 12,
                    alignItems: "end",
                  }}
                >
                  <div>
                    {grantMode === "plan" && (
                      <div>
                        <label
                          style={{
                            display: "block",
                            fontSize: 11.5,
                            color: "var(--text3)",
                            marginBottom: 5,
                          }}
                        >
                          Сонгосон VIP багц:
                        </label>
                        <select
                          value={selectedPlanId}
                          onChange={(e) => setSelectedPlanId(e.target.value)}
                          style={{
                            width: "100%",
                            background: "var(--surface)",
                            color: "#fff",
                            border: "1px solid var(--border)",
                            borderRadius: 8,
                            padding: "9px 12px",
                            fontSize: 13,
                            fontWeight: 600,
                          }}
                        >
                          {vipPlans.map((plan) => (
                            <option key={plan.id} value={plan.id}>
                              {plan.title} — {Number(plan.price).toLocaleString()}₮
                            </option>
                          ))}
                        </select>
                      </div>
                    )}

                    {grantMode === "days" && (
                      <div>
                        <label
                          style={{
                            display: "block",
                            fontSize: 11.5,
                            color: "var(--text3)",
                            marginBottom: 5,
                          }}
                        >
                          Нэмэх хоногийн тоо (хэрэглэгчийн одоогийн хугацаан дээр нэмэгдэнэ):
                        </label>
                        <div
                          style={{
                            display: "flex",
                            alignItems: "center",
                            gap: 6,
                            flexWrap: "wrap",
                          }}
                        >
                          {[3, 7, 14, 30, 60, 90, 180, 365].map((d) => (
                            <button
                              key={d}
                              type="button"
                              onClick={() => setCustomGrantDays(d)}
                              style={{
                                padding: "6px 9px",
                                borderRadius: 7,
                                fontSize: 11.5,
                                fontWeight: 700,
                                cursor: "pointer",
                                border:
                                  Number(customGrantDays) === d
                                    ? "1px solid var(--gold)"
                                    : "1px solid var(--border)",
                                background:
                                  Number(customGrantDays) === d
                                    ? "rgba(245, 197, 24, 0.18)"
                                    : "var(--surface)",
                                color:
                                  Number(customGrantDays) === d
                                    ? "var(--gold)"
                                    : "var(--text2)",
                              }}
                            >
                              +{d}х
                            </button>
                          ))}
                          <input
                            type="number"
                            min={1}
                            max={3650}
                            className="search-input"
                            style={{
                              width: 82,
                              padding: "6px 10px",
                              fontSize: 13,
                              textAlign: "center",
                            }}
                            value={customGrantDays}
                            onChange={(e) => setCustomGrantDays(e.target.value)}
                          />
                          <span style={{ fontSize: 12, color: "var(--text3)" }}>
                            хоног
                          </span>
                        </div>
                      </div>
                    )}

                    {grantMode === "date" && (
                      <div>
                        <label
                          style={{
                            display: "block",
                            fontSize: 11.5,
                            color: "var(--text3)",
                            marginBottom: 5,
                          }}
                        >
                          VIP эрх дуусах огноо сонгох:
                        </label>
                        <input
                          type="date"
                          className="search-input"
                          style={{
                            width: "100%",
                            padding: "8px 12px",
                            fontSize: 13,
                          }}
                          value={customGrantDate}
                          onChange={(e) => setCustomGrantDate(e.target.value)}
                        />
                      </div>
                    )}

                    {grantMode === "lifetime" && (
                      <div
                        style={{
                          padding: "9px 12px",
                          background: "rgba(245, 197, 24, 0.1)",
                          border: "1px dashed rgba(245, 197, 24, 0.45)",
                          borderRadius: 8,
                          fontSize: 12.5,
                          color: "var(--gold)",
                          fontWeight: 600,
                        }}
                      >
                        ♾️ Сонгосон хэрэглэгчид хугацаа дуусахгүй <strong>Байнгын VIP (Lifetime)</strong> эрх олгоно.
                      </div>
                    )}
                  </div>

                  {/* Grant Note / Reason Input */}
                  <div>
                    <div
                      style={{
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "space-between",
                        gap: 6,
                        marginBottom: 5,
                      }}
                    >
                      <label style={{ fontSize: 11.5, color: "var(--text3)" }}>
                        Тэмдэглэл / Шалтгаан (заавал биш, түүхэнд хадгалагдана):
                      </label>
                      <div style={{ display: "flex", gap: 4 }}>
                        {["Хаан Банк", "QPay", "Бэлэг 🎁", "Туршилт"].map(
                          (preset) => (
                            <button
                              key={preset}
                              type="button"
                              onClick={() =>
                                setGrantNote((prev) =>
                                  prev === preset ? "" : preset,
                                )
                              }
                              style={{
                                background:
                                  grantNote === preset
                                    ? "rgba(62, 207, 142, 0.2)"
                                    : "rgba(255,255,255,0.06)",
                                border:
                                  grantNote === preset
                                    ? "1px solid #3ecf8e"
                                    : "none",
                                color:
                                  grantNote === preset
                                    ? "#3ecf8e"
                                    : "var(--text3)",
                                fontSize: 10.5,
                                padding: "2px 6px",
                                borderRadius: 4,
                                cursor: "pointer",
                              }}
                            >
                              {preset}
                            </button>
                          ),
                        )}
                      </div>
                    </div>
                    <input
                      className="search-input"
                      style={{
                        width: "100%",
                        padding: "8px 12px",
                        fontSize: 12.5,
                      }}
                      placeholder="Жишээ нь: Хаан банк 6000₮ шилжүүлэг, Урамшуулал..."
                      value={grantNote}
                      onChange={(e) => setGrantNote(e.target.value)}
                    />
                  </div>
                </div>
              </div>

              {/* Search, Filter Pills & Sort Controls */}
              <div
                style={{
                  display: "flex",
                  flexDirection: "column",
                  gap: 10,
                  marginBottom: 14,
                }}
              >
                <div style={{ position: "relative" }}>
                  <input
                    className="apikey-input"
                    style={{
                      width: "100%",
                      marginBottom: 0,
                      padding: "11px 38px 11px 16px",
                      fontSize: 14,
                      borderRadius: 9,
                    }}
                    placeholder="🔍 Хэрэглэгчийн Unique ID (жнь: 24628280), И-мэйл хаяг эсвэл нэр бичиж хайна уу..."
                    value={userQuery}
                    onChange={(e) => setUserQuery(e.target.value)}
                  />
                  {userQuery && (
                    <button
                      type="button"
                      onClick={() => setUserQuery("")}
                      style={{
                        position: "absolute",
                        right: 10,
                        top: "50%",
                        transform: "translateY(-50%)",
                        background: "transparent",
                        border: "none",
                        color: "var(--text3)",
                        fontSize: 18,
                        cursor: "pointer",
                        padding: "2px 6px",
                      }}
                      title="Хайлт цэвэрлэх"
                    >
                      ×
                    </button>
                  )}
                </div>

                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    flexWrap: "wrap",
                    gap: 10,
                  }}
                >
                  {/* Filter Pills */}
                  <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                    {[
                      { id: "all", label: `Бүгд (${userList.length})` },
                      { id: "vip", label: "👑 Идэвхтэй VIP" },
                      { id: "expiring", label: "⏳ Удахгүй дуусах" },
                      { id: "expired", label: "⌛ VIP бус / Дууссан" },
                      { id: "admin", label: "🛡️ Админууд" },
                    ].map((f) => {
                      const active = userFilter === f.id;
                      return (
                        <button
                          key={f.id}
                          type="button"
                          onClick={() => setUserFilter(f.id)}
                          style={{
                            padding: "5px 12px",
                            borderRadius: 999,
                            fontSize: 12,
                            fontWeight: 600,
                            cursor: "pointer",
                            border: active
                              ? "1px solid var(--gold)"
                              : "1px solid var(--border)",
                            background: active
                              ? "rgba(245, 197, 24, 0.16)"
                              : "var(--surface2)",
                            color: active ? "var(--gold)" : "var(--text2)",
                          }}
                        >
                          {f.label}
                        </button>
                      );
                    })}
                  </div>

                  {/* Sort Selector */}
                  <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                    <span style={{ fontSize: 12, color: "var(--text3)" }}>
                      Эрэмбэлэх:
                    </span>
                    <select
                      value={userSortBy}
                      onChange={(e) => setUserSortBy(e.target.value)}
                      style={{
                        background: "var(--surface2)",
                        color: "var(--text)",
                        border: "1px solid var(--border)",
                        borderRadius: 7,
                        padding: "5px 10px",
                        fontSize: 12,
                      }}
                    >
                      <option value="created_at">Сүүлд бүртгүүлсэн</option>
                      <option value="last_seen">Сүүлд сайтад орсон</option>
                      <option value="vip_expiration">VIP дуусах хугацаагаар</option>
                    </select>
                  </div>
                </div>
              </div>

              {/* Users List */}
              {loadingUsers ? (
                <div
                  style={{
                    color: "var(--text3)",
                    fontSize: 13,
                    padding: "24px 0",
                    textAlign: "center",
                  }}
                >
                  Хэрэглэгчдийг ачааллаж байна…
                </div>
              ) : filteredUserList.length === 0 ? (
                <div
                  style={{
                    color: "var(--text3)",
                    fontSize: 13,
                    padding: "24px 0",
                    textAlign: "center",
                    background: "var(--surface2)",
                    borderRadius: 10,
                    border: "1px dashed var(--border)",
                  }}
                >
                  Таарах хэрэглэгч олдсонгүй.
                </div>
              ) : (
                <div
                  style={{
                    display: "flex",
                    flexDirection: "column",
                    gap: 8,
                    maxHeight: 460,
                    overflowY: "auto",
                    paddingRight: 4,
                  }}
                >
                  {filteredUserList.map((u) => {
                    const st = getUserVipStatus(u);
                    const isPrimaryOwner = isOwnerEmail(u.email);
                    const isExpanded = expandedUserId === u.id;
                    const userGrants = grantHistory.filter(
                      (g) => g.user_id === u.id,
                    );

                    return (
                      <div
                        key={u.id}
                        style={{
                          background: "var(--surface2)",
                          border: st.activeVip
                            ? "1px solid rgba(245, 197, 24, 0.45)"
                            : "1px solid var(--border)",
                          borderRadius: 11,
                          padding: "12px 16px",
                          transition: "border-color 0.15s",
                        }}
                      >
                        <div
                          style={{
                            display: "flex",
                            alignItems: "center",
                            justifyContent: "space-between",
                            gap: 12,
                            flexWrap: "wrap",
                          }}
                        >
                          {/* User Info Left */}
                          <div
                            style={{
                              display: "flex",
                              alignItems: "center",
                              gap: 12,
                              minWidth: 0,
                              flex: "1 1 280px",
                            }}
                          >
                            <div style={{ position: "relative", flexShrink: 0 }}>
                              {u.avatar_url ? (
                                <img
                                  src={u.avatar_url}
                                  alt={u.full_name || u.email}
                                  style={{
                                    width: 40,
                                    height: 40,
                                    borderRadius: "50%",
                                    objectFit: "cover",
                                    border: st.activeVip
                                      ? "2px solid var(--gold)"
                                      : "1px solid var(--border)",
                                  }}
                                />
                              ) : (
                                <div
                                  style={{
                                    width: 40,
                                    height: 40,
                                    borderRadius: "50%",
                                    background: st.activeVip
                                      ? "linear-gradient(135deg, #f5c518, #ff8c00)"
                                      : "var(--surface3)",
                                    color: st.activeVip ? "#111" : "#fff",
                                    display: "flex",
                                    alignItems: "center",
                                    justifyContent: "center",
                                    fontWeight: 800,
                                    fontSize: 15,
                                  }}
                                >
                                  {(u.full_name || u.email || "U")
                                    .slice(0, 1)
                                    .toUpperCase()}
                                </div>
                              )}
                              {st.isOnline && (
                                <span
                                  title="Сүүлийн 15 минутад идэвхтэй"
                                  style={{
                                    position: "absolute",
                                    right: 0,
                                    bottom: 0,
                                    width: 10,
                                    height: 10,
                                    borderRadius: "50%",
                                    background: "#3ecf8e",
                                    border: "2px solid var(--surface2)",
                                  }}
                                />
                              )}
                            </div>

                            <div style={{ minWidth: 0 }}>
                              <div
                                style={{
                                  fontSize: 14,
                                  fontWeight: 700,
                                  color: "#fff",
                                  display: "flex",
                                  alignItems: "center",
                                  gap: 6,
                                  flexWrap: "wrap",
                                }}
                              >
                                <span>
                                  {u.full_name || u.username || "Хэрэглэгч"}
                                </span>

                                {u.unique_id && (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      handleCopyUserField(
                                        u.unique_id,
                                        `uid_${u.id}`,
                                      )
                                    }
                                    title="Unique ID хуулах"
                                    style={{
                                      fontSize: 11,
                                      fontWeight: 700,
                                      color:
                                        copiedUserField === `uid_${u.id}`
                                          ? "#3ecf8e"
                                          : "var(--gold)",
                                      background: "rgba(245,197,24,0.14)",
                                      border: "1px solid rgba(245,197,24,0.3)",
                                      padding: "1px 7px",
                                      borderRadius: 5,
                                      cursor: "pointer",
                                    }}
                                  >
                                    {copiedUserField === `uid_${u.id}`
                                      ? "✓ Хуулсан"
                                      : `ID: ${u.unique_id}`}
                                  </button>
                                )}

                                {st.activeVip && (
                                  <span className="kat-badge-vip">
                                    👑 VIP{" "}
                                    {st.isLifetime
                                      ? "(♾️ Хугацаагүй)"
                                      : `(${st.daysLeft} хоног үлдсэн)`}
                                  </span>
                                )}

                                {st.isExpiringSoon && (
                                  <span
                                    style={{
                                      fontSize: 10.5,
                                      fontWeight: 700,
                                      background: "rgba(255, 159, 67, 0.18)",
                                      color: "#ff9f43",
                                      border: "1px solid rgba(255, 159, 67, 0.4)",
                                      padding: "1px 6px",
                                      borderRadius: 999,
                                    }}
                                  >
                                    ⏳ Дуусаж буй
                                  </span>
                                )}

                                {!st.activeVip && st.isExpired && (
                                  <span
                                    style={{
                                      fontSize: 10.5,
                                      fontWeight: 600,
                                      background: "rgba(255, 255, 255, 0.06)",
                                      color: "var(--text3)",
                                      padding: "1px 7px",
                                      borderRadius: 999,
                                    }}
                                  >
                                    ⌛ Хугацаа дууссан ({st.expStr})
                                  </span>
                                )}

                                {isPrimaryOwner ? (
                                  <span className="kat-badge-admin">
                                    👑 OWNER
                                  </span>
                                ) : (
                                  u.is_admin && (
                                    <span className="kat-badge-admin">
                                      🛡️ ADMIN
                                    </span>
                                  )
                                )}
                              </div>

                              {/* Second line: Email + Dates */}
                              <div
                                style={{
                                  fontSize: 12,
                                  color: "var(--text3)",
                                  marginTop: 3,
                                  display: "flex",
                                  alignItems: "center",
                                  gap: 10,
                                  flexWrap: "wrap",
                                }}
                              >
                                <span
                                  onClick={() =>
                                    u.email &&
                                    handleCopyUserField(
                                      u.email,
                                      `email_${u.id}`,
                                    )
                                  }
                                  style={{
                                    cursor: u.email ? "pointer" : "default",
                                    color:
                                      copiedUserField === `email_${u.id}`
                                        ? "#3ecf8e"
                                        : "var(--text2)",
                                  }}
                                  title="И-мэйл хуулах"
                                >
                                  {copiedUserField === `email_${u.id}`
                                    ? "✓ И-мэйл хуулсан"
                                    : u.email || `@${u.username}`}
                                </span>

                                {st.activeVip && st.expStr && (
                                  <span style={{ color: "var(--gold)" }}>
                                    • Дуусах: <strong>{st.expStr}</strong>
                                  </span>
                                )}

                                {u.last_seen && (
                                  <span>
                                    • Сүүлд орсон:{" "}
                                    {formatRelativeTime(u.last_seen)}
                                  </span>
                                )}
                              </div>
                            </div>
                          </div>

                          {/* Action Buttons Right */}
                          <div
                            style={{
                              display: "flex",
                              alignItems: "center",
                              gap: 8,
                              flexWrap: "wrap",
                            }}
                          >
                            <button
                              type="button"
                              className="btn btn-primary"
                              disabled={grantingUserId === u.id}
                              onClick={() => handleGrantVipToUser(u)}
                              style={{
                                padding: "7px 13px",
                                fontSize: 12,
                                background:
                                  "linear-gradient(135deg, #f5c518, #ff8c00)",
                                color: "#111",
                                fontWeight: 800,
                                border: "none",
                              }}
                            >
                              {grantingUserId === u.id
                                ? "Олгож байна…"
                                : getActiveGrantPreviewLabel(st.activeVip)}
                            </button>

                            <button
                              type="button"
                              className="btn btn-secondary"
                              onClick={() => {
                                setExpandedUserId(isExpanded ? null : u.id);
                                setConfirmRevokeUserId(null);
                              }}
                              style={{
                                padding: "7px 11px",
                                fontSize: 12,
                                borderColor: isExpanded
                                  ? "var(--gold)"
                                  : "var(--border)",
                                color: isExpanded
                                  ? "var(--gold)"
                                  : "var(--text2)",
                              }}
                            >
                              ⚙️ Эрх удирдах {isExpanded ? "▲" : "▼"}
                            </button>
                          </div>
                        </div>

                        {/* Expanded Per-User Permission Drawer */}
                        {isExpanded && (
                          <div
                            style={{
                              marginTop: 12,
                              paddingTop: 12,
                              borderTop: "1px solid var(--border)",
                              display: "flex",
                              flexDirection: "column",
                              gap: 10,
                            }}
                          >
                            <div
                              style={{
                                display: "flex",
                                alignItems: "center",
                                justifyContent: "space-between",
                                flexWrap: "wrap",
                                gap: 10,
                              }}
                            >
                              {/* Quick One-Click VIP Extensions */}
                              <div
                                style={{
                                  display: "flex",
                                  alignItems: "center",
                                  gap: 6,
                                  flexWrap: "wrap",
                                }}
                              >
                                <span
                                  style={{
                                    fontSize: 11.5,
                                    color: "var(--text3)",
                                    marginRight: 2,
                                  }}
                                >
                                  Хурдан VIP нэмэх:
                                </span>
                                {[
                                  { label: "+7 хоног", opts: { customDays: 7 } },
                                  {
                                    label: "+14 хоног",
                                    opts: { customDays: 14 },
                                  },
                                  {
                                    label: "+30 хоног",
                                    opts: { customDays: 30 },
                                  },
                                  {
                                    label: "+90 хоног",
                                    opts: { customDays: 90 },
                                  },
                                  {
                                    label: "♾️ Хугацаагүй VIP",
                                    opts: { isLifetime: true },
                                  },
                                ].map((q) => (
                                  <button
                                    key={q.label}
                                    type="button"
                                    disabled={grantingUserId === u.id}
                                    onClick={() =>
                                      handleGrantVipToUser(u, q.opts)
                                    }
                                    style={{
                                      padding: "5px 10px",
                                      borderRadius: 7,
                                      fontSize: 11.5,
                                      fontWeight: 700,
                                      cursor: "pointer",
                                      border:
                                        "1px solid rgba(245, 197, 24, 0.35)",
                                      background: "rgba(245, 197, 24, 0.1)",
                                      color: "var(--gold)",
                                    }}
                                  >
                                    {q.label}
                                  </button>
                                ))}
                              </div>

                              {/* Role & Revoke Controls */}
                              <div
                                style={{
                                  display: "flex",
                                  alignItems: "center",
                                  gap: 8,
                                  flexWrap: "wrap",
                                }}
                              >
                                {/* Admin Role Toggle */}
                                {!isPrimaryOwner && (
                                  <button
                                    type="button"
                                    className="btn btn-secondary"
                                    disabled={grantingUserId === u.id}
                                    onClick={() => handleToggleUserAdmin(u)}
                                    style={{
                                      padding: "5px 11px",
                                      fontSize: 11.5,
                                      borderColor: u.is_admin
                                        ? "rgba(255,107,107,0.4)"
                                        : "rgba(62,207,142,0.4)",
                                      color: u.is_admin ? "#ff6b6b" : "#3ecf8e",
                                    }}
                                  >
                                    {u.is_admin
                                      ? "🛡️ Админ эрх хасах"
                                      : "🛡️ Админ эрх олгох"}
                                  </button>
                                )}

                                {/* Revoke VIP with Confirmation */}
                                {st.activeVip &&
                                  (confirmRevokeUserId === u.id ? (
                                    <div
                                      style={{
                                        display: "flex",
                                        alignItems: "center",
                                        gap: 6,
                                        background: "rgba(229, 9, 20, 0.14)",
                                        border:
                                          "1px solid rgba(229, 9, 20, 0.45)",
                                        padding: "4px 8px",
                                        borderRadius: 8,
                                      }}
                                    >
                                      <span
                                        style={{
                                          fontSize: 11.5,
                                          color: "#ff8080",
                                          fontWeight: 600,
                                        }}
                                      >
                                        VIP цуцлах уу?
                                      </span>
                                      <button
                                        type="button"
                                        disabled={grantingUserId === u.id}
                                        onClick={() => handleRevokeUserVip(u)}
                                        style={{
                                          background: "var(--red)",
                                          color: "#fff",
                                          border: "none",
                                          borderRadius: 5,
                                          padding: "3px 8px",
                                          fontSize: 11,
                                          fontWeight: 700,
                                          cursor: "pointer",
                                        }}
                                      >
                                        Тийм, цуцлах
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() =>
                                          setConfirmRevokeUserId(null)
                                        }
                                        style={{
                                          background: "transparent",
                                          color: "var(--text2)",
                                          border: "none",
                                          fontSize: 11,
                                          cursor: "pointer",
                                          padding: "3px 6px",
                                        }}
                                      >
                                        Болих
                                      </button>
                                    </div>
                                  ) : (
                                    <button
                                      type="button"
                                      className="btn btn-secondary"
                                      disabled={grantingUserId === u.id}
                                      onClick={() =>
                                        setConfirmRevokeUserId(u.id)
                                      }
                                      style={{
                                        padding: "5px 11px",
                                        fontSize: 11.5,
                                        color: "#ff6b6b",
                                        borderColor: "rgba(255,107,107,0.35)",
                                      }}
                                    >
                                      ✕ VIP эрх цуцлах
                                    </button>
                                  ))}
                              </div>
                            </div>

                            {/* User's Recent Grant History */}
                            {userGrants.length > 0 && (
                              <div
                                style={{
                                  background: "var(--surface)",
                                  border: "1px solid var(--border)",
                                  borderRadius: 8,
                                  padding: "8px 12px",
                                  fontSize: 12,
                                }}
                              >
                                <div
                                  style={{
                                    color: "var(--text3)",
                                    fontWeight: 600,
                                    marginBottom: 4,
                                  }}
                                >
                                  📜 Энэ хэрэглэгчийн сүүлийн эрх авсан түүх:
                                </div>
                                <div
                                  style={{
                                    display: "flex",
                                    flexDirection: "column",
                                    gap: 4,
                                  }}
                                >
                                  {userGrants.slice(0, 4).map((g) => (
                                    <div
                                      key={g.id}
                                      style={{
                                        display: "flex",
                                        justifyContent: "space-between",
                                        color: "var(--text2)",
                                      }}
                                    >
                                      <span>
                                        👑 <strong>{g.package_type}</strong>
                                        {g.price > 0
                                          ? ` (${Number(g.price).toLocaleString()}₮)`
                                          : ""}
                                      </span>
                                      <span style={{ color: "var(--text3)" }}>
                                        {new Date(
                                          g.granted_at,
                                        ).toLocaleString("mn-MN")}
                                      </span>
                                    </div>
                                  ))}
                                </div>
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })}

                  {userList.length >= userLimit && (
                    <button
                      type="button"
                      className="btn btn-secondary"
                      onClick={() => setUserLimit((prev) => prev + 50)}
                      style={{
                        width: "100%",
                        justifyContent: "center",
                        marginTop: 6,
                        padding: "9px",
                        fontSize: 12.5,
                      }}
                    >
                      Цааш үзэх (+50 хэрэглэгч ачаалах)
                    </button>
                  )}
                </div>
              )}
            </>
          )}

          {/* ── TAB 2: VIP GRANT HISTORY (AUDIT LOG) ── */}
          {vipSubTab === "history" && (
            <div>
              <div
                style={{
                  fontSize: 13,
                  color: "var(--text2)",
                  marginBottom: 12,
                }}
              >
                Сүүлд олгосон VIP эрх болон сунгалтуудын бүртгэл (`streambert_vip_grants`):
              </div>

              {grantHistory.length === 0 ? (
                <div
                  style={{
                    color: "var(--text3)",
                    fontSize: 13,
                    padding: "28px 0",
                    textAlign: "center",
                    background: "var(--surface2)",
                    borderRadius: 10,
                    border: "1px dashed var(--border)",
                  }}
                >
                  Одоогоор эрх олгосон түүх бүртгэгдээгүй байна.
                </div>
              ) : (
                <div
                  style={{
                    display: "flex",
                    flexDirection: "column",
                    gap: 8,
                    maxHeight: 420,
                    overflowY: "auto",
                    paddingRight: 4,
                  }}
                >
                  {grantHistory.map((item) => {
                    const target = item.targetUser;
                    const admin = item.grantedByUser;
                    return (
                      <div
                        key={item.id}
                        style={{
                          display: "flex",
                          alignItems: "center",
                          justifyContent: "space-between",
                          flexWrap: "wrap",
                          gap: 12,
                          background: "var(--surface2)",
                          border: "1px solid var(--border)",
                          borderRadius: 10,
                          padding: "10px 14px",
                          fontSize: 13,
                        }}
                      >
                        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                          <span style={{ fontSize: 18 }}>👑</span>
                          <div>
                            <div style={{ fontWeight: 700, color: "#fff" }}>
                              {target?.full_name ||
                                target?.email ||
                                item.user_id}
                              {target?.unique_id && (
                                <span
                                  style={{
                                    marginLeft: 6,
                                    fontSize: 11,
                                    color: "var(--gold)",
                                    background: "rgba(245,197,24,0.12)",
                                    padding: "1px 6px",
                                    borderRadius: 4,
                                  }}
                                >
                                  ID: {target.unique_id}
                                </span>
                              )}
                            </div>
                            <div
                              style={{
                                fontSize: 12,
                                color: "var(--text3)",
                                marginTop: 2,
                              }}
                            >
                              {target?.email || ""}
                              {admin
                                ? ` • Олгосон: ${admin.full_name || admin.email}`
                                : ""}
                            </div>
                          </div>
                        </div>

                        <div style={{ textAlign: "right" }}>
                          <div
                            style={{
                              fontWeight: 700,
                              color: "var(--gold)",
                              fontSize: 13,
                            }}
                          >
                            {item.package_type}
                            {Number(item.price) > 0
                              ? ` • ${Number(item.price).toLocaleString()}₮`
                              : ""}
                          </div>
                          <div
                            style={{
                              fontSize: 11.5,
                              color: "var(--text3)",
                              marginTop: 2,
                            }}
                          >
                            {item.granted_at
                              ? new Date(item.granted_at).toLocaleString(
                                  "mn-MN",
                                )
                              : ""}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* ── TAB 3: BANK & PAYMENT SETTINGS (SYNCED TO SUPABASE) ── */}
          {vipSubTab === "bank" && (
            <div
              style={{
                background: "var(--surface2)",
                border: "1px solid var(--border)",
                borderRadius: 12,
                padding: "18px 20px",
              }}
            >
              <div
                style={{
                  fontSize: 14,
                  fontWeight: 700,
                  color: "#fff",
                  marginBottom: 4,
                }}
              >
                🏦 VIP Төлбөр хүлээн авах Банкны Данс (Supabase Синк)
              </div>
              <div
                style={{
                  fontSize: 12.5,
                  color: "var(--text2)",
                  marginBottom: 14,
                }}
              >
                Энд хадгалсан дансны мэдээлэл Supabase-ээр дамжин бүх хэрэглэгчийн{" "}
                <strong>«VIP Авах»</strong> цонхон дээр шууд шинэчлэгдэж харагдана.
              </div>

              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))",
                  gap: 12,
                  marginBottom: 12,
                }}
              >
                <div>
                  <label
                    style={{
                      display: "block",
                      fontSize: 11.5,
                      color: "var(--text3)",
                      marginBottom: 5,
                    }}
                  >
                    Банкны нэр
                  </label>
                  <input
                    className="search-input"
                    style={{ width: "100%", padding: "9px 12px", fontSize: 13 }}
                    value={bankConfig.bankName || ""}
                    onChange={(e) =>
                      setBankConfig((p) => ({ ...p, bankName: e.target.value }))
                    }
                  />
                </div>
                <div>
                  <label
                    style={{
                      display: "block",
                      fontSize: 11.5,
                      color: "var(--text3)",
                      marginBottom: 5,
                    }}
                  >
                    Дансны дугаар / IBAN
                  </label>
                  <input
                    className="search-input"
                    style={{ width: "100%", padding: "9px 12px", fontSize: 13 }}
                    value={bankConfig.accountNumber || ""}
                    onChange={(e) =>
                      setBankConfig((p) => ({
                        ...p,
                        accountNumber: e.target.value,
                      }))
                    }
                  />
                </div>
                <div>
                  <label
                    style={{
                      display: "block",
                      fontSize: 11.5,
                      color: "var(--text3)",
                      marginBottom: 5,
                    }}
                  >
                    Хүлээн авагчийн нэр
                  </label>
                  <input
                    className="search-input"
                    style={{ width: "100%", padding: "9px 12px", fontSize: 13 }}
                    value={bankConfig.accountHolder || ""}
                    onChange={(e) =>
                      setBankConfig((p) => ({
                        ...p,
                        accountHolder: e.target.value,
                      }))
                    }
                  />
                </div>
              </div>

              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: "1fr auto",
                  gap: 12,
                  alignItems: "end",
                }}
              >
                <div>
                  <label
                    style={{
                      display: "block",
                      fontSize: 11.5,
                      color: "var(--text3)",
                      marginBottom: 5,
                    }}
                  >
                    Нэмэлт санамж / Холбоо барих мэдээлэл (Хэрэглэгчийн төлбөрийн цонхонд харагдана)
                  </label>
                  <input
                    className="search-input"
                    style={{ width: "100%", padding: "9px 12px", fontSize: 13 }}
                    placeholder="Жишээ нь: Гүйлгээ хийсний дараа 1-3 минутад VIP эрх идэвхжинэ. Асуух зүйл гарвал FB хуудас руу бичнэ үү."
                    value={bankConfig.paymentNote || ""}
                    onChange={(e) =>
                      setBankConfig((p) => ({
                        ...p,
                        paymentNote: e.target.value,
                      }))
                    }
                  />
                </div>

                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={handleSaveBankConfig}
                  disabled={savingBank}
                  style={{
                    padding: "10px 18px",
                    fontSize: 13,
                    background: "linear-gradient(135deg, #f5c518, #ff8c00)",
                    color: "#111",
                    fontWeight: 800,
                    border: "none",
                  }}
                >
                  {savingBank ? "Хадгалж байна…" : "💾 Данс хадгалах & Синк"}
                </button>
              </div>

              {/* QPay Merchant API Status Box */}
              <div
                style={{
                  marginTop: 16,
                  padding: "14px 16px",
                  borderRadius: 10,
                  background: "var(--surface)",
                  border: qpayStatus.configured
                    ? "1px solid rgba(62, 207, 142, 0.4)"
                    : "1px solid rgba(255, 159, 67, 0.4)",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  flexWrap: "wrap",
                  gap: 12,
                }}
              >
                <div>
                  <div
                    style={{
                      fontSize: 13.5,
                      fontWeight: 700,
                      color: qpayStatus.configured ? "#3ecf8e" : "#ff9f43",
                      display: "flex",
                      alignItems: "center",
                      gap: 8,
                    }}
                  >
                    <span>📱</span>
                    {qpayStatus.configured
                      ? "QPay Merchant API (Edge Function) Холбогдсон"
                      : "QPay Merchant API — Түлхүүр хүлээгдэж байна"}
                  </div>
                  <div
                    style={{
                      fontSize: 12,
                      color: "var(--text2)",
                      marginTop: 4,
                      lineHeight: 1.45,
                    }}
                  >
                    {qpayStatus.configured
                      ? "Хэрэглэгч «VIP Авах» цонхноос QPay QR үүсгэж төлмөгц VIP эрх автоматаар идэвхжинэ."
                      : "Supabase → Edge Functions → Secrets хэсэгт QPAY_USERNAME, QPAY_PASSWORD, QPAY_INVOICE_CODE утгуудыг оруулснаар автомат QPay идэвхжинэ."}
                  </div>
                </div>

                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={async () => {
                    const st = await checkQpayStatus();
                    setQpayStatus({
                      checked: true,
                      configured: Boolean(st?.configured),
                    });
                    showToast(
                      st?.configured
                        ? "✓ QPay Merchant API холболт бэлэн байна!"
                        : "⚠️ QPay түлхүүрүүд (Secrets) хараахан ороогүй байна.",
                    );
                  }}
                  style={{ padding: "8px 12px", fontSize: 12 }}
                >
                  🔄 QPay төлөв шалгах
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* ── STEP 1: Search TMDB to Add Movies/Dramas ── */}
      <div
        style={{
          background: "var(--surface)",
          border: "1px solid var(--border)",
          borderRadius: 14,
          padding: "24px 28px",
          marginBottom: 36,
        }}
      >
        <div
          style={{
            fontSize: 17,
            fontWeight: 700,
            marginBottom: 14,
            display: "flex",
            alignItems: "center",
            gap: 8,
          }}
        >
          <span style={{ color: "var(--red)" }}>1.</span> TMDB сангаас кино /
          драма хайж нэмэх
        </div>

        <div style={{ position: "relative", marginBottom: 18 }}>
          <input
            className="apikey-input"
            style={{
              width: "100%",
              marginBottom: 0,
              padding: "13px 18px",
              fontSize: 15,
              borderRadius: 10,
            }}
            placeholder="Кино, Солонгос драма, Хятад драма, Анимэ нэр бичиж хайна уу (жишээ нь: Squid Game, Queen of Tears, Avatar)..."
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          {query && (
            <button
              onClick={() => setQuery("")}
              style={{
                position: "absolute",
                right: 14,
                top: "50%",
                transform: "translateY(-50%)",
                background: "none",
                border: "none",
                color: "var(--text3)",
                cursor: "pointer",
                fontSize: 18,
              }}
              title="Арилгах"
            >
              ×
            </button>
          )}
        </div>

        {searching && (
          <div style={{ color: "var(--text3)", fontSize: 14, padding: "12px 0" }}>
            TMDB сангаас хайж байна…
          </div>
        )}

        {!searching && query.trim() && searchResults.length === 0 && (
          <div style={{ color: "var(--text3)", fontSize: 14, padding: "12px 0" }}>
            «{query}» хайлтаар илэрц олдсонгүй.
          </div>
        )}

        {searchResults.length > 0 && (
          <div
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(auto-fill, minmax(230px, 1fr))",
              gap: 14,
              maxHeight: 480,
              overflowY: "auto",
              paddingRight: 4,
            }}
          >
            {searchResults.map((item) => {
              const mt = item.media_type === "tv" ? "tv" : "movie";
              const isAdded = catalog.some(
                (c) => c.media_type === mt && Number(c.id) === Number(item.id),
              );
              const poster = imgUrl(item.poster_path, "w185");
              const title = item.title || item.name;
              const year = (
                item.release_date ||
                item.first_air_date ||
                ""
              ).slice(0, 4);

              return (
                <div
                  key={`${mt}_${item.id}`}
                  style={{
                    display: "flex",
                    gap: 12,
                    background: "var(--surface2)",
                    border: isAdded
                      ? "1px solid rgba(72, 199, 116, 0.5)"
                      : "1px solid var(--border)",
                    borderRadius: 10,
                    padding: 10,
                    alignItems: "center",
                  }}
                >
                  {poster ? (
                    <img
                      src={poster}
                      alt={title}
                      style={{
                        width: 54,
                        height: 80,
                        objectFit: "cover",
                        borderRadius: 6,
                        flexShrink: 0,
                      }}
                    />
                  ) : (
                    <div
                      style={{
                        width: 54,
                        height: 80,
                        background: "var(--surface3)",
                        borderRadius: 6,
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "center",
                        fontSize: 20,
                        flexShrink: 0,
                      }}
                    >
                      🎬
                    </div>
                  )}

                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div
                      style={{
                        fontSize: 13.5,
                        fontWeight: 600,
                        color: "var(--text)",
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
                        marginTop: 3,
                        display: "flex",
                        alignItems: "center",
                        gap: 8,
                      }}
                    >
                      <span>{year || "—"}</span>
                      <span style={{ color: "var(--red)", fontWeight: 600 }}>
                        {mt === "tv" ? "Цуврал" : "Кино"}
                      </span>
                      {item.vote_average > 0 && (
                        <span style={{ color: "#f5c518" }}>
                          ★ {item.vote_average.toFixed(1)}
                        </span>
                      )}
                    </div>
                    <button
                      className={isAdded ? "btn btn-secondary" : "btn btn-primary"}
                      onClick={() => openAddOrEditModal(item)}
                      style={{
                        marginTop: 8,
                        padding: "5px 12px",
                        fontSize: 12,
                        width: "100%",
                        justifyContent: "center",
                      }}
                    >
                      {isAdded ? "✓ Нэмсэн (Засах)" : "+ Сонгож нэмэх"}
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* ── STEP 2: Manage Added Movies List ── */}
      <div>
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            flexWrap: "wrap",
            gap: 12,
            marginBottom: 18,
          }}
        >
          <div
            style={{
              fontSize: 18,
              fontWeight: 700,
              display: "flex",
              alignItems: "center",
              gap: 8,
            }}
          >
            <span style={{ color: "var(--red)" }}>2.</span> Таны нэмсэн кино &
            драманууд ({filteredCatalog.length})
          </div>

          {/* Category filter pills */}
          <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
            <button
              type="button"
              className="btn btn-primary"
              onClick={handleBatchAiPosters}
              disabled={filteredCatalog.length === 0 || !!aiPosterBusyKey}
              style={{
                padding: "6px 13px",
                borderRadius: 20,
                fontSize: 12,
                fontWeight: 700,
                border: "none",
                background: batchPosterRunning
                  ? "#d97706"
                  : "linear-gradient(135deg, #6366f1 0%, #8b5cf6 100%)",
                color: "#fff",
              }}
              title="Жагсаалт дахь кинонуудын босоо постерийг AI-аар Монгол гарчигтай болгож автоматаар солих"
            >
              {batchPosterRunning
                ? `⏹ Зогсоох (${batchPosterProgress?.current || 0}/${batchPosterProgress?.total || 0})`
                : "✨ Бүх постер AI-аар Монгол болгох"}
            </button>
            <label
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: 5,
                fontSize: 11.5,
                color: "var(--text2)",
                cursor: "pointer",
                marginRight: 4,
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
            <button
              onClick={() => setFilterCat("all")}
              style={{
                padding: "6px 13px",
                borderRadius: 20,
                fontSize: 12.5,
                fontWeight: 600,
                border: "1px solid var(--border)",
                cursor: "pointer",
                background:
                  filterCat === "all" ? "var(--red)" : "var(--surface2)",
                color: filterCat === "all" ? "#fff" : "var(--text2)",
              }}
            >
              Бүгд ({catalog.length})
            </button>
            {ADMIN_CATEGORIES.map((cat) => (
              <button
                key={cat.id}
                onClick={() => setFilterCat(cat.id)}
                style={{
                  padding: "6px 13px",
                  borderRadius: 20,
                  fontSize: 12.5,
                  fontWeight: 600,
                  border: "1px solid var(--border)",
                  cursor: "pointer",
                  background:
                    filterCat === cat.id ? "var(--red)" : "var(--surface2)",
                  color: filterCat === cat.id ? "#fff" : "var(--text2)",
                }}
              >
                {cat.label.split(" (")[0]}
              </button>
            ))}
          </div>
        </div>

        {batchPosterRunning && batchPosterProgress && (
          <div
            style={{
              marginBottom: 16,
              padding: "10px 14px",
              borderRadius: 10,
              background: "rgba(99, 102, 241, 0.12)",
              border: "1px solid rgba(139, 92, 246, 0.35)",
              fontSize: 12.5,
              color: "#ddd6fe",
              display: "flex",
              alignItems: "center",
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

        {filteredCatalog.length === 0 ? (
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
              Одоогоор админаас нэмсэн кино алга байна
            </div>
            <div style={{ fontSize: 13, marginTop: 6 }}>
              Дээрх хайлтын хэсэгт дурын кино эсвэл драманы нэрийг бичиж TMDB-ээс
              сонгоод «+ Сонгож нэмэх» товчийг дарна уу.
            </div>
          </div>
        ) : (
          <div
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(auto-fill, minmax(300px, 1fr))",
              gap: 16,
            }}
          >
            {filteredCatalog.map((item) => {
              const poster = imgUrl(item.poster_path, "w342");
              const title = item.title || item.name;
              const year = (
                item.release_date ||
                item.first_air_date ||
                ""
              ).slice(0, 4);

              return (
                <div
                  key={`${item.media_type}_${item.id}`}
                  style={{
                    display: "flex",
                    gap: 14,
                    background: "var(--surface)",
                    border: item.isHero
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
                        width: 78,
                        height: 116,
                        objectFit: "cover",
                        borderRadius: 8,
                        cursor: "pointer",
                        flexShrink: 0,
                      }}
                    />
                  ) : (
                    <div
                      style={{
                        width: 78,
                        height: 116,
                        background: "var(--surface2)",
                        borderRadius: 8,
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "center",
                        fontSize: 24,
                        flexShrink: 0,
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
                      <div
                        style={{
                          display: "flex",
                          alignItems: "center",
                          gap: 6,
                          flexWrap: "wrap",
                          marginBottom: 4,
                        }}
                      >
                        {item.isHero && (
                          <span
                            style={{
                              background: "var(--red)",
                              color: "#fff",
                              fontSize: 10,
                              fontWeight: 700,
                              padding: "2px 7px",
                              borderRadius: 4,
                            }}
                          >
                            🔥 БАННЕР
                          </span>
                        )}
                        {item.customVideoUrl && (
                          <span
                            style={{
                              background: "rgba(72,199,116,0.18)",
                              color: "#48c774",
                              fontSize: 10,
                              fontWeight: 700,
                              padding: "2px 7px",
                              borderRadius: 4,
                            }}
                          >
                            🔗 Тусгай линк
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
                          {item.media_type === "tv" ? "Цуврал" : "Кино"}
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
                            <StarIcon /> {item.vote_average.toFixed(1)}
                          </span>
                        )}
                      </div>

                      {/* Assigned Category Pills */}
                      <div
                        style={{
                          display: "flex",
                          gap: 4,
                          flexWrap: "wrap",
                          marginTop: 6,
                        }}
                      >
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
                    </div>

                    {/* Action buttons */}
                    <div
                      style={{
                        display: "flex",
                        gap: 6,
                        marginTop: 10,
                        flexWrap: "wrap",
                      }}
                    >
                      <button
                        className="btn btn-primary"
                        onClick={() => onSelect?.(item)}
                        style={{ padding: "5px 10px", fontSize: 11.5 }}
                      >
                        <PlayIcon /> Үзэх
                      </button>
                      <button
                        className="btn btn-secondary"
                        onClick={() => openAddOrEditModal(item)}
                        style={{ padding: "5px 10px", fontSize: 11.5 }}
                      >
                        Засах / 🇲🇳 Хадмал
                      </button>
                      <button
                        className="btn btn-secondary"
                        disabled={!!aiPosterBusyKey || batchPosterRunning}
                        onClick={() => handleQuickAiPoster(item)}
                        style={{
                          padding: "5px 10px",
                          fontSize: 11.5,
                          borderColor: "rgba(139, 92, 246, 0.5)",
                          color: "#c4b5fd",
                        }}
                        title="Босоо постерийг AI-аар Монгол гарчигтай болгож автоматаар солих"
                      >
                        {aiPosterBusyKey === `${item.media_type}_${item.id}`
                          ? "⏳ AI…"
                          : "✨ AI Постер"}
                      </button>
                      <button
                        className="btn btn-ghost"
                        onClick={() => handleSetHeroQuick(item)}
                        style={{ padding: "5px 10px", fontSize: 11.5 }}
                        title="Нүүр хуудасны том баннер дээр тавих"
                      >
                        {item.isHero ? "Баннераас буулгах" : "🔥 Баннер"}
                      </button>
                      <button
                        className="btn btn-ghost"
                        onClick={() => handleDelete(item)}
                        style={{
                          padding: "5px 10px",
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

      {/* ── STEP 3: Upload .SRT Subtitles for Movies/Dramas Currently Visible on Site ── */}
      <div style={{ marginTop: 42 }}>
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            flexWrap: "wrap",
            gap: 12,
            marginBottom: 18,
          }}
        >
          <div>
            <div
              style={{
                fontSize: 18,
                fontWeight: 700,
                display: "flex",
                alignItems: "center",
                gap: 8,
              }}
            >
              <span style={{ color: "var(--red)" }}>3.</span> Одоо сайт дээр
              харагдаж буй кинонууд дээр Монгол .SRT хадмал оруулах
            </div>
            <div style={{ fontSize: 13, color: "var(--text3)", marginTop: 3 }}>
              Эндээс оруулсан .SRT хадмал нь хэрэглэгчид киног тоглуулахад ямар ч
              товч дарахгүйгээр автоматаар шууд гарна.
            </div>
          </div>

          <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
            {[
              { id: "kdrama", label: "К-Драма" },
              { id: "movies", label: "Эрэлттэй Кино" },
              { id: "series", label: "Эрэлттэй Цуврал" },
              { id: "cdrama", label: "Хятад драма" },
              { id: "jdrama", label: "Япон драма" },
            ].map((tab) => (
              <button
                key={tab.id}
                onClick={() => setSiteTab(tab.id)}
                style={{
                  padding: "6px 13px",
                  borderRadius: 20,
                  fontSize: 12.5,
                  fontWeight: 600,
                  border: "1px solid var(--border)",
                  cursor: "pointer",
                  background:
                    siteTab === tab.id ? "var(--red)" : "var(--surface2)",
                  color: siteTab === tab.id ? "#fff" : "var(--text2)",
                }}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>

        {loadingSiteItems ? (
          <div style={{ color: "var(--text3)", fontSize: 14, padding: 20 }}>
            Жагсаалт ачааллаж байна…
          </div>
        ) : (
          <div
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(auto-fill, minmax(260px, 1fr))",
              gap: 14,
            }}
          >
            {siteItems.map((item) => {
              const mt = item.media_type === "tv" ? "tv" : "movie";
              const catalogOverride = catalog.find(
                (c) => c.media_type === mt && Number(c.id) === Number(item.id),
              );
              const poster = imgUrl(
                catalogOverride?.poster_path || item.poster_path,
                "w185",
              );
              const title = catalogOverride?.customTitle || item.title || item.name;
              const year = (
                item.release_date ||
                item.first_air_date ||
                ""
              ).slice(0, 4);

              return (
                <div
                  key={`site_${mt}_${item.id}`}
                  style={{
                    display: "flex",
                    gap: 12,
                    background: "var(--surface)",
                    border: "1px solid var(--border)",
                    borderRadius: 10,
                    padding: 12,
                    alignItems: "center",
                  }}
                >
                  {poster ? (
                    <img
                      src={poster}
                      alt={title}
                      onClick={() => onSelect?.(item)}
                      style={{
                        width: 58,
                        height: 86,
                        objectFit: "cover",
                        borderRadius: 6,
                        cursor: "pointer",
                        flexShrink: 0,
                      }}
                    />
                  ) : (
                    <div
                      style={{
                        width: 58,
                        height: 86,
                        background: "var(--surface2)",
                        borderRadius: 6,
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "center",
                        fontSize: 20,
                        flexShrink: 0,
                      }}
                    >
                      🎬
                    </div>
                  )}

                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div
                      onClick={() => onSelect?.(item)}
                      style={{
                        fontSize: 13.5,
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
                        marginBottom: 8,
                        display: "flex",
                        gap: 8,
                      }}
                    >
                      <span>{year}</span>
                      <span style={{ color: "var(--red)", fontWeight: 600 }}>
                        {mt === "tv" ? "Цуврал" : "Кино"}
                      </span>
                    </div>

                    <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                      <div style={{ flex: 1, minWidth: 110 }}>
                        {mt === "movie" ? (
                          <AdminSrtUploadButton
                            subKey={`movie_${item.id}`}
                            title={title}
                            compact
                          />
                        ) : (
                          <button
                            className="btn btn-secondary"
                            onClick={() => openAddOrEditModal(item)}
                            style={{
                              padding: "5px 10px",
                              fontSize: 11.5,
                              width: "100%",
                              justifyContent: "center",
                            }}
                          >
                            🇲🇳 Анги сонгож .SRT оруулах
                          </button>
                        )}
                      </div>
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
                        title="Босоо постерийг AI-аар Монгол болгож автоматаар солих"
                      >
                        {aiPosterBusyKey === `${mt}_${item.id}`
                          ? "⏳ AI…"
                          : "✨ AI Постер"}
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* ── Modal to Configure & Save Selected TMDB Item ── */}
      {editingItem && (
        <div
          onClick={(e) => {
            if (e.target === e.currentTarget && !getAiSubtitleJobState().running) {
              setEditingItem(null);
            }
          }}
          style={{
            position: "fixed",
            inset: 0,
            zIndex: 1200,
            background: "rgba(0,0,0,0.78)",
            backdropFilter: "blur(6px)",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            padding: 20,
          }}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            style={{
              background: "var(--surface)",
              border: "1px solid var(--border)",
              borderRadius: 14,
              padding: "28px 32px",
              maxWidth: 560,
              width: "100%",
              maxHeight: "90vh",
              overflowY: "auto",
              boxShadow: "0 24px 64px rgba(0,0,0,0.65)",
            }}
          >
            <div
              style={{
                display: "flex",
                gap: 16,
                marginBottom: 20,
                alignItems: "center",
              }}
            >
              {(customPosterPath || editingItem.poster_path) && (
                <img
                  src={imgUrl(customPosterPath || editingItem.poster_path, "w185")}
                  alt=""
                  style={{
                    width: 68,
                    height: 100,
                    objectFit: "cover",
                    borderRadius: 8,
                    flexShrink: 0,
                  }}
                />
              )}
              <div>
                <div
                  style={{
                    fontFamily: "var(--font-display)",
                    fontSize: 22,
                    letterSpacing: 0.6,
                  }}
                >
                  {editingItem.originalTitle ||
                    editingItem.title ||
                    editingItem.name}
                </div>
                <div
                  style={{
                    fontSize: 13,
                    color: "var(--text3)",
                    marginTop: 4,
                  }}
                >
                  TMDB ID: {editingItem.id} •{" "}
                  {editingItem.media_type === "tv" ? "Цуврал" : "Кино"} •{" "}
                  {(
                    editingItem.release_date ||
                    editingItem.first_air_date ||
                    ""
                  ).slice(0, 4)}
                </div>
              </div>
            </div>

            {/* Categories selection */}
            <div style={{ marginBottom: 18 }}>
              <div
                style={{
                  fontSize: 13,
                  fontWeight: 700,
                  color: "var(--text2)",
                  marginBottom: 8,
                }}
              >
                Аль ангилалд нэмэх вэ? (Олныг сонгож болно)
              </div>
              <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
                {ADMIN_CATEGORIES.map((cat) => {
                  const active = selectedCategories.includes(cat.id);
                  return (
                    <button
                      key={cat.id}
                      type="button"
                      onClick={() => toggleCategory(cat.id)}
                      style={{
                        padding: "7px 13px",
                        borderRadius: 8,
                        fontSize: 12.5,
                        fontWeight: 600,
                        cursor: "pointer",
                        border: active
                          ? "1px solid var(--red)"
                          : "1px solid var(--border)",
                        background: active
                          ? "rgba(229, 9, 20, 0.18)"
                          : "var(--surface2)",
                        color: active ? "#fff" : "var(--text2)",
                      }}
                    >
                      {active ? "✓ " : ""}
                      {cat.label}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Pin to Hero Banner */}
            <div style={{ marginBottom: 18 }}>
              <label
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 10,
                  cursor: "pointer",
                  fontSize: 13.5,
                  fontWeight: 600,
                  color: "var(--text)",
                  background: "var(--surface2)",
                  padding: "10px 14px",
                  borderRadius: 8,
                  border: "1px solid var(--border)",
                }}
              >
                <input
                  type="checkbox"
                  checked={isHero}
                  onChange={(e) => setIsHero(e.target.checked)}
                  style={{ width: 16, height: 16, accentColor: "var(--red)" }}
                />
                🔥 Нүүр хуудасны том Баннер (Hero Banner) дээр онцлох
              </label>
            </div>

            {/* Mongolian .SRT Subtitle Upload Section */}
            <div
              style={{
                marginBottom: 18,
                background: "rgba(72, 199, 116, 0.08)",
                border: "1px solid rgba(72, 199, 116, 0.3)",
                borderRadius: 10,
                padding: "14px 16px",
              }}
            >
              <div
                style={{
                  fontSize: 13,
                  fontWeight: 700,
                  color: "#48c774",
                  marginBottom: 8,
                }}
              >
                🇲🇳 Монгол Хадмал (.SRT файл) оруулах — Автоматаар шууд тоглогдоно
              </div>

              {editingItem.media_type === "tv" ? (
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
                      min={1}
                      max={50}
                      className="apikey-input"
                      style={{ width: 64, marginBottom: 0, padding: "6px 8px" }}
                      value={subSeason}
                      onChange={(e) =>
                        setSubSeason(Math.max(1, Number(e.target.value) || 1))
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
                      style={{ width: 64, marginBottom: 0, padding: "6px 8px" }}
                      value={subEp}
                      onChange={(e) =>
                        setSubEp(Math.max(1, Number(e.target.value) || 1))
                      }
                    />
                  </div>
                  <AdminSrtUploadButton
                    subKey={`tv_${editingItem.id}_s${subSeason}e${subEp}`}
                    title={`${editingItem.title || editingItem.name} S${subSeason}E${subEp}`}
                    compact
                  />
                </div>
              ) : (
                <AdminSrtUploadButton
                  subKey={`movie_${editingItem.id}`}
                  title={editingItem.title || editingItem.name}
                  compact
                />
              )}

              <AiSubtitleBatchPanel
                item={editingItem}
                tmdbApiKey={apiKey}
                selectedSeason={subSeason}
                selectedEpisode={subEp}
                onShowToast={showToast}
                onMetadataTranslated={applyTranslatedMetadata}
              />
            </div>

            {/* Poster & Backdrop Image Editor */}
            <AdminImageEditor
              tmdbId={editingItem.id}
              mediaType={editingItem.media_type}
              tmdbApiKey={apiKey}
              originalTitle={
                editingItem.originalTitle ||
                editingItem.title ||
                editingItem.name ||
                ""
              }
              mongolianTitle={customTitle}
              posterPath={customPosterPath}
              backdropPath={customBackdropPath}
              originalPosterPath={
                editingItem.originalPosterPath ?? editingItem.poster_path
              }
              originalBackdropPath={
                editingItem.originalBackdropPath ?? editingItem.backdrop_path
              }
              onChangePoster={setCustomPosterPath}
              onChangeBackdrop={setCustomBackdropPath}
              onTranslatedTitle={(title) => {
                if (!customTitle && title) setCustomTitle(title);
              }}
              onAiPosterApplied={applyGeneratedPoster}
            />

            {/* Optional Mongolian Title */}
            <div style={{ marginBottom: 14 }}>
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: 8,
                  flexWrap: "wrap",
                  marginBottom: 6,
                }}
              >
                <div
                  style={{
                    fontSize: 12.5,
                    fontWeight: 600,
                    color: "var(--text2)",
                  }}
                >
                  Монгол нэр / Гарчиг (Заавал биш — хоосон орхивол TMDB нэрээр
                  орно)
                </div>
                <button
                  type="button"
                  className="btn btn-secondary"
                  disabled={translatingMeta}
                  onClick={handleAiTranslateMeta}
                  style={{
                    padding: "4px 10px",
                    fontSize: 11.5,
                    borderColor: "rgba(99, 202, 183, 0.5)",
                    color: "#63cab7",
                    fontWeight: 600,
                  }}
                >
                  {translatingMeta
                    ? "🤖 Орчуулж байна…"
                    : "✨ AI-аар Нэр & Тайлбар орчуулах"}
                </button>
              </div>
              <input
                className="apikey-input"
                style={{ width: "100%", marginBottom: 0 }}
                placeholder={
                  editingItem.originalTitle ||
                  editingItem.title ||
                  editingItem.name
                }
                value={customTitle}
                onChange={(e) => setCustomTitle(e.target.value)}
              />
            </div>

            {/* Optional Mongolian Overview */}
            <div style={{ marginBottom: 14 }}>
              <div
                style={{
                  fontSize: 12.5,
                  fontWeight: 600,
                  color: "var(--text2)",
                  marginBottom: 6,
                }}
              >
                Монгол тайлбар (Заавал биш — хоосон орхивол TMDB тайлбараар
                орно)
              </div>
              <textarea
                className="apikey-input"
                style={{
                  width: "100%",
                  marginBottom: 0,
                  minHeight: 74,
                  resize: "vertical",
                  fontFamily: "var(--font-body)",
                }}
                placeholder={editingItem.overview || "Киноны товч агуулга..."}
                value={customOverview}
                onChange={(e) => setCustomOverview(e.target.value)}
              />
            </div>

            {/* Optional Custom Video Embed / Stream URL */}
            <div style={{ marginBottom: 22 }}>
              <div
                style={{
                  fontSize: 12.5,
                  fontWeight: 600,
                  color: "var(--text2)",
                  marginBottom: 6,
                }}
              >
                Тусгай Видео Embed / MP4 Линк (Заавал биш — хоосон орхивол
                автомат стриминг серверээр тоглоно)
              </div>
              <input
                className="apikey-input"
                style={{ width: "100%", marginBottom: 0 }}
                placeholder="https://... (Хоосон орхивол VidSrc/Vidfast автоматаар тоглуулна)"
                value={customVideoUrl}
                onChange={(e) => setCustomVideoUrl(e.target.value)}
              />
            </div>

            <div style={{ display: "flex", gap: 10 }}>
              <button
                className="btn btn-ghost"
                style={{ flex: 1, justifyContent: "center" }}
                onClick={() => setEditingItem(null)}
              >
                Болих
              </button>
              <button
                className="btn btn-primary"
                style={{ flex: 2, justifyContent: "center" }}
                onClick={handleSaveItem}
              >
                ✓ Вэбсайтад нэмэх / Хадгалах
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
