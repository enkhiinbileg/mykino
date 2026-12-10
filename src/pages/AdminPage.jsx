import { useState, useEffect, useCallback, useRef } from "react";
import {
  getAdminCatalog,
  syncAdminCatalogFromSupabase,
  pushLocalCatalogToSupabase,
  isHentaiOnlyMode,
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
import GeminiKeyManagerPanel from "../components/GeminiKeyManagerPanel";
import AdminOpsTab from "../components/AdminOpsTab";
import AdminPlansTab from "../components/AdminPlansTab";
import AdminAddTab from "../components/AdminAddTab";
import AdminCatalogTab from "../components/AdminCatalogTab";
import AdminCategoryLabelsTab from "../components/AdminCategoryLabelsTab";
import AdminReportTab from "../components/AdminReportTab";
import AdminSupportTab from "../components/AdminSupportTab";
import AdminCloudflareStatsTab from "../components/AdminCloudflareStatsTab";
import AdminQuickManageModal from "../components/AdminQuickManageModal";
import AdminUserVipSheet from "../components/AdminUserVipSheet";
import AdminSubtitlesTab from "../components/AdminSubtitlesTab";
import { useSupportNotifications } from "../utils/support";
import {
  getGeminiKeyPoolStatus,
  subscribeGeminiKeyPool,
  pushLocalEpisodeTranslationsToSupabase,
} from "../utils/aiSubtitleTranslator";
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
  isSecretPlan,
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

  const secretExpTime = u?.secret_vip_expiration
    ? new Date(u.secret_vip_expiration).getTime()
    : null;
  const activeSecret =
    Boolean(u?.is_secret_vip) &&
    (secretExpTime === null || secretExpTime > now);
  const isSecretLifetime =
    Boolean(u?.is_secret_vip) && secretExpTime === null;
  const secretDaysLeft =
    activeSecret && secretExpTime !== null
      ? Math.max(1, Math.ceil((secretExpTime - now) / (1000 * 60 * 60 * 24)))
      : null;
  const secretExpStr = u?.secret_vip_expiration
    ? new Date(u.secret_vip_expiration).toLocaleDateString("mn-MN")
    : null;

  const animeExpTime = u?.anime_vip_expiration
    ? new Date(u.anime_vip_expiration).getTime()
    : null;
  const activeAnime =
    Boolean(u?.is_anime_vip) &&
    (animeExpTime === null || animeExpTime > now);
  const isAnimeLifetime =
    Boolean(u?.is_anime_vip) && animeExpTime === null;
  const animeDaysLeft =
    activeAnime && animeExpTime !== null
      ? Math.max(1, Math.ceil((animeExpTime - now) / (1000 * 60 * 60 * 24)))
      : null;
  const animeExpStr = u?.anime_vip_expiration
    ? new Date(u.anime_vip_expiration).toLocaleDateString("mn-MN")
    : null;

  const isOnline =
    u?.last_seen && Date.now() - new Date(u.last_seen).getTime() < 15 * 60 * 1000;

  return {
    activeVip,
    isLifetime,
    isExpired,
    daysLeft,
    expStr,
    isExpiringSoon,
    activeSecret,
    isSecretLifetime,
    secretDaysLeft,
    secretExpStr,
    activeAnime,
    isAnimeLifetime,
    animeDaysLeft,
    animeExpStr,
    isOnline,
  };
}

export default function AdminPage({
  apiKey,
  onSelect,
  initialPreset = null,
  initialTab = null,
  pendingSupportCount: pendingSupportCountProp = null,
}) {
  const { user, isAdmin, refreshProfile } = useAuth();
  const hasExternalSupportCount = typeof pendingSupportCountProp === "number";
  const { adminPendingCount: localPendingSupportCount } = useSupportNotifications({
    user,
    isAdmin,
    enabled: !hasExternalSupportCount,
  });
  const pendingSupportCount = hasExternalSupportCount
    ? pendingSupportCountProp
    : localPendingSupportCount;
  const [activeAdminTab, setActiveAdminTab] = useState(
    () => initialTab || "add",
  ); // "add" | "catalog" | "categories" | "support" | "users" | "system"

  useEffect(() => {
    if (initialTab) {
      setActiveAdminTab(initialTab);
    } else if (initialPreset) {
      setActiveAdminTab("add");
    }
  }, [initialPreset, initialTab]);
  const [catalog, setCatalog] = useState(() => getAdminCatalog());
  const [editingItem, setEditingItem] = useState(null);
  const [toastMsg, setToastMsg] = useState(null);

  // Supabase states
  const [sbUrl, setSbUrl] = useState(() => getSupabaseConfig().url);
  const [sbKey, setSbKey] = useState(() => getSupabaseConfig().anonKey);
  const [sbStatus, setSbStatus] = useState(null);
  const [sbSyncing, setSbSyncing] = useState(false);

  // Global Gemini Key Pool states
  const [geminiKeyPool, setGeminiKeyPool] = useState(() =>
    getGeminiKeyPoolStatus(),
  );

  useEffect(() => {
    return subscribeGeminiKeyPool(setGeminiKeyPool);
  }, []);

  // VIP & User management states
  const [vipSubTab, setVipSubTab] = useState("users"); // "users" | "history" | "bank" | "ops"
  const [userQuery, setUserQuery] = useState("");
  const [userFilter, setUserFilter] = useState("all"); // "all" | "vip" | "expiring" | "expired" | "admin"
  const [userSortBy, setUserSortBy] = useState("created_at"); // "created_at" | "last_seen" | "vip_expiration"
  const [userLimit, setUserLimit] = useState(50);
  const [userList, setUserList] = useState([]);
  const [loadingUsers, setLoadingUsers] = useState(false);
  const [userStats, setUserStats] = useState({
    totalUsers: 0,
    activeVipCount: 0,
    activeSecretCount: 0,
    activeAnimeCount: 0,
    expiringSoonCount: 0,
    expiredVipCount: 0,
    adminCount: 0,
  });
  const [vipPlans, setVipPlans] = useState([]);
  const [selectedPlanId, setSelectedPlanId] = useState("");
  const [grantTier, setGrantTier] = useState(() =>
    isHentaiOnlyMode() ? "secret" : "vip",
  ); // "vip" | "secret"
  const [grantMode, setGrantMode] = useState("plan"); // "plan" | "days" | "date" | "lifetime"
  const [customGrantDays, setCustomGrantDays] = useState(7);
  const [customGrantDate, setCustomGrantDate] = useState(() => {
    const d = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000);
    return d.toISOString().slice(0, 10);
  });
  const [grantNote, setGrantNote] = useState("");
  const [grantingUserId, setGrantingUserId] = useState(null);
  const [activeVipSheetUserId, setActiveVipSheetUserId] = useState(null);
  const [showBulkPresetBar, setShowBulkPresetBar] = useState(false);
  const [copiedUserField, setCopiedUserField] = useState(null);
  const [grantHistory, setGrantHistory] = useState([]);
  const [loadingHistory, setLoadingHistory] = useState(false);
  const [savingBank, setSavingBank] = useState(false);
  const [bankConfig, setBankConfig] = useState(() => getVipBankConfig());
  const [qpayStatus, setQpayStatus] = useState({ checked: false, configured: false });

  useEffect(() => {
    const sync = () => setCatalog(getAdminCatalog());
    window.addEventListener("streambert:admin-catalog-changed", sync);
    return () =>
      window.removeEventListener("streambert:admin-catalog-changed", sync);
  }, []);

  useEffect(() => {
    if (!isAdmin) return;
    if (isSupabaseReady()) {
      syncAdminCatalogFromSupabase().then((list) => {
        if (Array.isArray(list)) setCatalog(list);
      });
      testSupabaseConnection().then(setSbStatus);
    } else {
      setSbStatus({ ok: false, error: "Тохируулаагүй" });
    }
    fetchPricingPlans().then((list) => {
      setVipPlans(list);
      if (list.length > 0) {
        const preferred = isHentaiOnlyMode()
          ? list.find((p) => isSecretPlan(p)) || list[0]
          : list[0];
        setSelectedPlanId(preferred.id);
      }
    });
    syncVipBankConfigFromSupabase().then((cfg) => {
      if (cfg) setBankConfig(cfg);
    });
    checkQpayStatus().then((st) => {
      setQpayStatus({ checked: true, configured: Boolean(st?.configured) });
    });
  }, [isAdmin]);

  const refreshVipStatsAndHistory = async () => {
    const [stats, history] = await Promise.all([
      adminFetchUserStats(),
      adminFetchVipGrantsHistory(50),
    ]);
    setUserStats(stats);
    setGrantHistory(history);
  };

  useEffect(() => {
    if (!isAdmin || activeAdminTab !== "users") return;
    refreshVipStatsAndHistory();
  }, [isAdmin, activeAdminTab]);

  useEffect(() => {
    if (!isAdmin || activeAdminTab !== "users") return;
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
  }, [isAdmin, activeAdminTab, userQuery, userSortBy, userLimit]);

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

  const tierPlans = vipPlans.filter((p) =>
    grantTier === "secret" ? isSecretPlan(p) : !isSecretPlan(p),
  );

  const getActiveGrantPreviewLabel = (
    activeVip = false,
    activeSecret = false,
    activeAnime = false,
  ) => {
    const isAnime = grantTier === "anime";
    const isSecret = grantTier === "secret";
    const currentlyActive = isAnime
      ? activeAnime
      : isSecret
        ? activeSecret
        : activeVip;
    const actionWord = currentlyActive ? "сунгах" : "олгох";
    const icon = isAnime ? "🎌" : isSecret ? "🔥" : "👑";
    const label = isAnime ? "Анимэ" : isSecret ? "Secret" : "VIP";
    if (grantMode === "lifetime" || (isAnime && grantMode === "plan")) {
      return `♾️ Хугацаагүй ${label} ${actionWord}`;
    }
    if (grantMode === "days") {
      return `${icon} +${Number(customGrantDays) || 7}х ${label} ${actionWord}`;
    }
    if (grantMode === "date") {
      return `📆 ${customGrantDate} (${label})`;
    }
    const plan =
      tierPlans.find((p) => String(p.id) === String(selectedPlanId)) ||
      tierPlans[0] ||
      vipPlans[0];
    return `${icon} ${plan?.title || label} ${actionWord}`;
  };

  const handleGrantVipToUser = async (targetUser, overrideOpts = null) => {
    const effectiveTier = overrideOpts?.tier || grantTier;
    const candidatePlans = vipPlans.filter((p) =>
      effectiveTier === "secret" ? isSecretPlan(p) : !isSecretPlan(p),
    );
    const plan =
      candidatePlans.find((p) => String(p.id) === String(selectedPlanId)) ||
      candidatePlans[0] ||
      vipPlans[0];

    const payload = {
      targetUser,
      adminUserId: user?.id,
      note: grantNote,
      tier: effectiveTier,
    };

    if (overrideOpts) {
      Object.assign(payload, overrideOpts);
    } else if (grantMode === "lifetime") {
      payload.isLifetime = true;
    } else if (grantMode === "days") {
      payload.customDays = Number(customGrantDays) || 7;
    } else if (grantMode === "date") {
      payload.customExpirationDate = customGrantDate;
    } else if (effectiveTier === "anime") {
      payload.isLifetime = true;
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
        const icon =
          res.tier === "anime" ? "🎌" : res.tier === "secret" ? "🔥" : "👑";
        showToast(
          `${icon} ${targetUser.full_name || targetUser.email}-д «${res.packageTitle || plan?.title || "VIP"}» амжилттай олголоо!`,
        );
      } else {
        showToast(`⚠️ Алдаа: ${res.error}`);
      }
      return res;
    } finally {
      setGrantingUserId(null);
    }
  };

  const handlePasteSearchId = async () => {
    try {
      const txt = await navigator.clipboard?.readText?.();
      const cleaned = String(txt || "").trim();
      if (!cleaned) {
        showToast("ℹ️ Санах ойд хуулсан ID эсвэл и-мэйл алга байна.");
        return;
      }
      setUserQuery(cleaned);
      showToast(`📋 Хайлт руу буулгалаа: ${cleaned}`);
    } catch {
      showToast("⚠️ Хөтөч clipboard унших зөвшөөрөл олгоогүй байна.");
    }
  };

  const handleRevokeUserVip = async (targetUser, tier = "vip") => {
    setGrantingUserId(targetUser.id);
    try {
      const res = await adminRevokeVip(targetUser.id, { tier });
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
        const label =
          tier === "anime"
            ? "Анимэ хэсгийн"
            : tier === "secret"
              ? "Secret (18+)"
              : "VIP";
        showToast(
          `✓ ${targetUser.full_name || targetUser.email}-ийн ${label} эрхийг цуцаллаа`,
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
    if (userFilter === "secret") return st.activeSecret;
    if (userFilter === "anime") return st.activeAnime;
    if (userFilter === "expiring") return st.isExpiringSoon;
    if (userFilter === "expired") return !st.activeVip;
    if (userFilter === "admin") return Boolean(u.is_admin) || isOwnerEmail(u.email);
    return true;
  });

  const toastTimerRef = useRef(null);
  const showToast = useCallback((msg) => {
    setToastMsg(msg);
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => setToastMsg(null), 2600);
  }, []);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    };
  }, []);

  const handlePlansUpdated = useCallback((list) => {
    if (Array.isArray(list)) setVipPlans(list);
  }, []);

  const handleSaveSupabaseConfig = async () => {
    saveSupabaseConfig({ url: sbUrl, anonKey: sbKey });
    setSbSyncing(true);
    try {
      const res = await testSupabaseConnection();
      setSbStatus(res);
      if (res.ok) {
        await pushLocalCatalogToSupabase();
        await pushLocalSubtitlesToSupabase();
        await pushLocalEpisodeTranslationsToSupabase();
        await syncAdminCatalogFromSupabase();
        await syncMongolSubsManifest();
        const updatedStatus = await testSupabaseConnection();
        setSbStatus(updatedStatus);
        showToast("✓ Supabase өгөгдлийн сан амжилттай холбогдож синк хийгдлээ!");
      } else {
        showToast(`⚠️ Supabase алдаа: ${res.error}`);
      }
    } finally {
      setSbSyncing(false);
    }
  };

  const handleManualSync = async () => {
    if (!isSupabaseReady()) {
      setActiveAdminTab("system");
      return;
    }
    setSbSyncing(true);
    try {
      await pushLocalCatalogToSupabase();
      await pushLocalSubtitlesToSupabase();
      await pushLocalEpisodeTranslationsToSupabase();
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
    <div className="fade-in admin-page-wrap">
      {toastMsg && <div className="toast">{toastMsg}</div>}

      {/* Header */}
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          flexWrap: "wrap",
          gap: 16,
          marginBottom: 18,
        }}
      >
        <div>
          <div className="admin-page-title">
            <span>👑</span> АДМИН САМБАР
          </div>
          <div style={{ color: "var(--text2)", fontSize: 13.5, marginTop: 4 }}>
            TMDB-ээс шууд нэмэх, бөөнөөр нь удирдах, AI хадмал/постер бэлдэх болон VIP удирдлага
          </div>
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
          <button
            type="button"
            className="btn btn-secondary"
            onClick={handleManualSync}
            disabled={sbSyncing}
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: 7,
              borderColor: sbStatus?.ok
                ? "rgba(62, 207, 142, 0.45)"
                : "var(--border)",
              color: sbStatus?.ok ? "#3ecf8e" : "var(--text2)",
              padding: "8px 13px",
              fontSize: 12.5,
            }}
            title="Одоо байгаа кино болон .SRT хадмалуудыг Supabase-тэй синк хийх"
          >
            <span>⚡</span>
            {sbSyncing
              ? "Синк хийж байна…"
              : sbStatus?.ok
                ? `Supabase ✓ (Кино: ${sbStatus.catalogCount ?? catalog.length}, Хадмал: ${sbStatus.subCount ?? 0})`
                : "Supabase Синк"}
          </button>
          <button
            type="button"
            className="btn btn-secondary"
            onClick={() => setActiveAdminTab("system")}
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: 6,
              borderColor: "rgba(99, 202, 183, 0.45)",
              color: "#63cab7",
              padding: "8px 13px",
              fontSize: 12.5,
              fontWeight: 700,
            }}
          >
            <span>🔑</span>
            {geminiKeyPool.total > 0
              ? `Gemini (${geminiKeyPool.readyCount}/${geminiKeyPool.total})`
              : "Gemini Түлхүүр"}
          </button>
        </div>
      </div>

      {/* Top-Level Admin Navigation Tabs */}
      <div className="admin-nav-tabs-bar">
        {[
          { id: "add", label: "➕ Кино нэмэх" },
          { id: "catalog", label: `🎬 Сайтын каталог (${catalog.length})` },
          { id: "subtitles", label: "📝 Хадмал засах" },
          { id: "categories", label: "🏷️ Ангилал орчуулга" },
          { id: "report", label: "📊 Админ тайлан" },
          { id: "cloudflare", label: "☁️ Cloudflare Статистик" },
          {
            id: "support",
            label: "🎧 Тусламж & Төлбөр",
            badge: pendingSupportCount,
          },
          { id: "users", label: "👑 Хэрэглэгч & VIP" },
          { id: "system", label: "⚙️ AI & Систем" },
        ].map((tab) => {
          const active = activeAdminTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              className={`admin-nav-tab-btn${active ? " active" : ""}`}
              onClick={() => setActiveAdminTab(tab.id)}
            >
              <span>{tab.label}</span>
              {tab.badge > 0 && (
                <span className="admin-nav-tab-badge">
                  {tab.badge}
                </span>
              )}
            </button>
          );
        })}
      </div>

      {/* ── TAB 1: ADD MOVIES / DRAMAS ── */}
      {activeAdminTab === "add" && (
        <AdminAddTab
          apiKey={apiKey}
          catalog={catalog}
          initialPreset={initialPreset}
          onOpenModal={setEditingItem}
          onToast={showToast}
        />
      )}

      {/* ── TAB 2: CATALOG MANAGEMENT ── */}
      {activeAdminTab === "catalog" && (
        <AdminCatalogTab
          apiKey={apiKey}
          catalog={catalog}
          onSelect={onSelect}
          onOpenModal={setEditingItem}
          onToast={showToast}
          onGoToAddTab={() => setActiveAdminTab("add")}
        />
      )}

      {/* ── TAB 2B: DEDICATED SUBTITLE EDITOR & MANAGER ── */}
      {activeAdminTab === "subtitles" && (
        <AdminSubtitlesTab
          catalog={catalog}
          onSelect={onSelect}
          onToast={showToast}
        />
      )}

      {/* ── TAB 3: CATEGORY TRANSLATIONS ── */}
      {activeAdminTab === "categories" && (
        <AdminCategoryLabelsTab catalog={catalog} onToast={showToast} />
      )}

      {/* ── TAB 3B: ADMIN ACTIVITY REPORT (DAILY HENTAI & EPISODES PER ADMIN) ── */}
      {activeAdminTab === "report" && (
        <AdminReportTab
          catalog={catalog}
          onSelect={onSelect}
          onToast={showToast}
        />
      )}

      {/* ── TAB 3B-2: CLOUDFLARE R2 STORAGE & COST STATISTICS ── */}
      {activeAdminTab === "cloudflare" && (
        <AdminCloudflareStatsTab
          catalog={catalog}
          onSelect={onSelect}
          onToast={showToast}
        />
      )}

      {/* ── TAB 3C: SUPPORT & PAYMENT RECEIPT VERIFICATION CENTER ── */}
      {activeAdminTab === "support" && (
        <AdminSupportTab onToast={showToast} />
      )}

      {/* ── TAB 4: AI & SYSTEM CONFIG ── */}
      {activeAdminTab === "system" && (
        <div style={{ display: "flex", flexDirection: "column", gap: 22 }}>
          <GeminiKeyManagerPanel onShowToast={showToast} />

          <div
            style={{
              background: "var(--surface)",
              border: "1px solid rgba(62, 207, 142, 0.35)",
              borderRadius: 14,
              padding: "20px 24px",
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
                flexWrap: "wrap",
                gap: 8,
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
            <div className="admin-grid-3">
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
        </div>
      )}

      {/* ── TAB 3: VIP & User Management Panel (Mobile-First + Desktop Pro) ── */}
      {activeAdminTab === "users" && (
        <div className="avip-panel">
          {/* Top Header & Swipeable Sub-navigation Tabs */}
          <div className="avip-header">
            <div className="avip-header-title-block">
              <div className="avip-header-title">
                <span>👑</span> Хэрэглэгч & VIP Эрх
              </div>
              <div className="avip-header-sub">
                ID эсвэл и-мэйлээр хайгаад шууд VIP / Secret / Анимэ эрх олгох
              </div>
            </div>

            <div className="avip-subtabs-bar">
              {[
                { id: "users", label: "👥 Хэрэглэгчид" },
                { id: "plans", label: "💎 Багц & Үнэ" },
                {
                  id: "history",
                  label: `📜 Түүх (${grantHistory.length})`,
                },
                { id: "bank", label: "🏦 Данс" },
                { id: "ops", label: "💳 QPay & Промо" },
              ].map((tab) => {
                const active = vipSubTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    className={`avip-subtab-btn${active ? " active" : ""}`}
                    onClick={() => setVipSubTab(tab.id)}
                  >
                    {tab.label}
                  </button>
                );
              })}

              <button
                type="button"
                className="btn btn-secondary avip-refresh-icon-btn"
                onClick={handleRefreshUsersList}
                disabled={loadingUsers || loadingHistory}
                title="Жагсаалт болон статистик шинэчлэх"
                aria-label="Шинэчлэх"
              >
                🔄
              </button>
            </div>
          </div>

          {/* Compact Summary Statistics Strip (Swipeable Pills on Mobile, Grid on Desktop) */}
          <div className="avip-stats-strip">
            {[
              {
                id: "all",
                label: "Нийт",
                fullLabel: "Нийт хэрэглэгч",
                value: userStats.totalUsers,
                icon: "👥",
                color: "#fff",
                borderColor: "rgba(255,255,255,0.28)",
              },
              {
                id: "vip",
                label: "VIP",
                fullLabel: "Идэвхтэй VIP",
                value: userStats.activeVipCount,
                icon: "👑",
                color: "var(--gold)",
                borderColor: "rgba(245,197,24,0.5)",
              },
              {
                id: "secret",
                label: "Secret",
                fullLabel: "Идэвхтэй Secret",
                value: userStats.activeSecretCount || 0,
                icon: "🔥",
                color: "#fb7185",
                borderColor: "rgba(244,63,94,0.55)",
              },
              {
                id: "anime",
                label: "Анимэ",
                fullLabel: "Анимэ эрхтэй",
                value: userStats.activeAnimeCount || 0,
                icon: "🎌",
                color: "#a5b4fc",
                borderColor: "rgba(129,140,248,0.55)",
              },
              {
                id: "expiring",
                label: "Дуусаж буй",
                fullLabel: "Удахгүй дуусах (≤5х)",
                value: userStats.expiringSoonCount,
                icon: "⏳",
                color: "#ff9f43",
                borderColor: "rgba(255,159,67,0.5)",
              },
              {
                id: "expired",
                label: "VIP бус",
                fullLabel: "VIP бус / Дууссан",
                value: Math.max(0, userStats.totalUsers - userStats.activeVipCount),
                icon: "⌛",
                color: "var(--text2)",
                borderColor: "rgba(255,255,255,0.22)",
              },
              {
                id: "admin",
                label: "Админ",
                fullLabel: "Админууд",
                value: userStats.adminCount,
                icon: "🛡️",
                color: "#ff6b6b",
                borderColor: "rgba(229,9,20,0.5)",
              },
            ].map((card) => {
              const selected = vipSubTab === "users" && userFilter === card.id;
              return (
                <button
                  key={card.id}
                  type="button"
                  className={`avip-stat-card${selected ? " active" : ""}`}
                  style={selected ? { borderColor: card.borderColor } : undefined}
                  onClick={() => {
                    setVipSubTab("users");
                    setUserFilter(card.id);
                  }}
                >
                  <span className="avip-stat-ico">{card.icon}</span>
                  <span className="avip-stat-meta">
                    <span className="avip-stat-label">{card.fullLabel}</span>
                    <span className="avip-stat-label-short">{card.label}</span>
                    <strong
                      className="avip-stat-val"
                      style={{ color: card.color }}
                    >
                      {card.value}
                    </strong>
                  </span>
                </button>
              );
            })}
          </div>

          {/* ── TAB 1: USERS & INSTANT VIP GRANTING ── */}
          {vipSubTab === "users" && (
            <>
              {/* HERO SEARCH BAR FIRST (Zero scrolling on mobile!) + 1-Tap Clipboard Paste */}
              <div className="avip-search-bar-wrap">
                <div className="avip-search-input-box">
                  <span className="avip-search-ico" aria-hidden="true">
                    🔍
                  </span>
                  <input
                    type="search"
                    enterKeyHint="search"
                    className="apikey-input avip-search-input"
                    placeholder="Unique ID (жнь: 24628280), И-мэйл эсвэл нэр…"
                    value={userQuery}
                    onChange={(e) => setUserQuery(e.target.value)}
                  />
                  {userQuery && (
                    <button
                      type="button"
                      className="avip-search-clear-btn"
                      onClick={() => setUserQuery("")}
                      aria-label="Хайлт цэвэрлэх"
                    >
                      ✕
                    </button>
                  )}
                </div>

                <button
                  type="button"
                  className="btn btn-secondary avip-paste-btn"
                  onClick={handlePasteSearchId}
                  title="Хуулсан ID эсвэл и-мэйлийг шууд хайлт руу буулгах"
                >
                  <span>📋</span>
                  <span>Буулгах</span>
                </button>
              </div>

              {/* Filter Strip, Sort & Collapsible 1-Click Bulk Preset Toggle */}
              <div className="avip-toolbar-row">
                <div className="avip-filter-scroll">
                  {[
                    { id: "all", label: `Бүгд (${userList.length})` },
                    { id: "vip", label: "👑 VIP" },
                    { id: "secret", label: "🔥 Secret" },
                    { id: "anime", label: "🎌 Анимэ" },
                    { id: "expiring", label: "⏳ Дуусаж буй" },
                    { id: "expired", label: "⌛ VIP бус" },
                    { id: "admin", label: "🛡️ Админ" },
                  ].map((f) => (
                    <button
                      key={f.id}
                      type="button"
                      className={`avip-filter-chip${userFilter === f.id ? " active" : ""}`}
                      onClick={() => setUserFilter(f.id)}
                    >
                      {f.label}
                    </button>
                  ))}
                </div>

                <div className="avip-toolbar-right">
                  <select
                    className="avip-sort-select"
                    value={userSortBy}
                    onChange={(e) => setUserSortBy(e.target.value)}
                    aria-label="Эрэмбэлэх"
                  >
                    <option value="created_at">Сүүлд бүртгүүлсэн</option>
                    <option value="last_seen">Сүүлд орсон</option>
                    <option value="vip_expiration">VIP дуусах хугацаа</option>
                  </select>

                  <button
                    type="button"
                    className={`avip-preset-toggle-btn${showBulkPresetBar ? " active" : ""}`}
                    onClick={() => setShowBulkPresetBar((v) => !v)}
                    title="Жагсаалт дээрээс 1 дарж олгох өгөгдмөл багцыг тохируулах"
                  >
                    <span>⚡</span>
                    <span className="avip-preset-toggle-txt">
                      1-дарж олгох: {getActiveGrantPreviewLabel(false, false, false)}
                    </span>
                    <span>{showBulkPresetBar ? "▲" : "▼"}</span>
                  </button>
                </div>
              </div>

              {/* Collapsible Global Bulk Preset Box (kept clean & hidden until needed) */}
              {showBulkPresetBar && (
                <div className="avip-bulk-preset-box">
                  <div className="avip-bulk-top">
                    <div className="avip-bulk-group">
                      <span className="avip-bulk-label">⚡ Төрөл:</span>
                      {[
                        { id: "vip", label: "👑 Энгийн VIP" },
                        { id: "secret", label: "🔥 Secret (18+)" },
                        { id: "anime", label: "🎌 Анимэ" },
                      ].map((t) => {
                        const active = grantTier === t.id;
                        const isSec = t.id === "secret";
                        const isAni = t.id === "anime";
                        return (
                          <button
                            key={t.id}
                            type="button"
                            className={`avip-bulk-pill avip-bulk-pill--${t.id}${active ? " active" : ""}`}
                            onClick={() => {
                              setGrantTier(t.id);
                              if (isAni) {
                                if (grantMode === "plan") setGrantMode("lifetime");
                                return;
                              }
                              const matching = vipPlans.filter((p) =>
                                isSec ? isSecretPlan(p) : !isSecretPlan(p),
                              );
                              if (matching.length > 0) {
                                setSelectedPlanId(matching[0].id);
                              }
                            }}
                          >
                            {t.label}
                          </button>
                        );
                      })}
                    </div>

                    <div className="avip-bulk-group">
                      {[
                        ...(grantTier === "anime"
                          ? []
                          : [{ id: "plan", label: "📦 Багцаар" }]),
                        { id: "days", label: "📅 Хоногоор" },
                        { id: "date", label: "📆 Огноо" },
                        { id: "lifetime", label: "♾️ Хугацаагүй" },
                      ].map((m) => (
                        <button
                          key={m.id}
                          type="button"
                          className={`avip-bulk-pill${grantMode === m.id ? " active" : ""}`}
                          onClick={() => setGrantMode(m.id)}
                        >
                          {m.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="avip-bulk-grid">
                    <div>
                      {grantMode === "plan" && grantTier !== "anime" && (
                        <select
                          className="kat-auth-input avip-bulk-input"
                          value={selectedPlanId}
                          onChange={(e) => setSelectedPlanId(e.target.value)}
                        >
                          {(tierPlans.length > 0 ? tierPlans : vipPlans).map(
                            (plan) => (
                              <option key={plan.id} value={plan.id}>
                                {plan.title} — {Number(plan.price).toLocaleString()}₮
                              </option>
                            ),
                          )}
                        </select>
                      )}

                      {grantMode === "days" && (
                        <div className="avip-bulk-days-row">
                          {[7, 14, 30, 90, 365].map((d) => (
                            <button
                              key={d}
                              type="button"
                              className={`avip-bulk-day-chip${Number(customGrantDays) === d ? " active" : ""}`}
                              onClick={() => setCustomGrantDays(d)}
                            >
                              +{d}х
                            </button>
                          ))}
                          <input
                            type="number"
                            min={1}
                            max={3650}
                            className="kat-auth-input avip-bulk-days-input"
                            value={customGrantDays}
                            onChange={(e) => setCustomGrantDays(e.target.value)}
                          />
                        </div>
                      )}

                      {grantMode === "date" && (
                        <input
                          type="date"
                          className="kat-auth-input avip-bulk-input"
                          value={customGrantDate}
                          onChange={(e) => setCustomGrantDate(e.target.value)}
                        />
                      )}

                      {(grantMode === "lifetime" ||
                        (grantTier === "anime" && grantMode === "plan")) && (
                        <div className="avip-bulk-lifetime-note">
                          ♾️ Хугацаа дуусахгүй байнгын эрх олгоно.
                        </div>
                      )}
                    </div>

                    <input
                      className="kat-auth-input avip-bulk-input"
                      placeholder="Тэмдэглэл (жнь: Хаан банк, QPay, Бэлэг…)"
                      value={grantNote}
                      onChange={(e) => setGrantNote(e.target.value)}
                    />
                  </div>
                </div>
              )}

              {/* Users List (Natural scroll on mobile, zero nested scroll-trap!) */}
              {loadingUsers ? (
                <div className="avip-list-empty">
                  ⏳ Хэрэглэгчдийг ачааллаж байна…
                </div>
              ) : filteredUserList.length === 0 ? (
                <div className="avip-list-empty avip-list-empty--dashed">
                  <div>Таарах хэрэглэгч олдсонгүй.</div>
                  {userQuery && (
                    <button
                      type="button"
                      className="btn btn-secondary"
                      style={{ marginTop: 10, fontSize: 12.5 }}
                      onClick={() => setUserQuery("")}
                    >
                      Хайлт цэвэрлэх
                    </button>
                  )}
                </div>
              ) : (
                <div className="avip-user-list">
                  {filteredUserList.map((u) => {
                    const st = getUserVipStatus(u);
                    const isPrimaryOwner = isOwnerEmail(u.email);

                    return (
                      <div
                        key={u.id}
                        className={`avip-user-card${st.activeVip ? " is-vip" : ""}${st.activeSecret ? " is-secret" : ""}`}
                      >
                        <div className="avip-user-card-main">
                          <div className="avip-user-identity">
                            <div className="avip-user-avatar-wrap">
                              {u.avatar_url ? (
                                <img
                                  src={u.avatar_url}
                                  alt={u.full_name || u.email}
                                  className={`avip-user-avatar-img${st.activeVip ? " is-vip" : ""}`}
                                />
                              ) : (
                                <div
                                  className={`avip-user-avatar-fallback${st.activeVip ? " is-vip" : ""}`}
                                >
                                  {(u.full_name || u.email || "U")
                                    .slice(0, 1)
                                    .toUpperCase()}
                                </div>
                              )}
                              {st.isOnline && (
                                <span
                                  className="avip-online-dot"
                                  title="Сүүлийн 15 минутад идэвхтэй"
                                />
                              )}
                            </div>

                            <div className="avip-user-info">
                              <div className="avip-user-name-line">
                                <span className="avip-user-name">
                                  {u.full_name || u.username || "Хэрэглэгч"}
                                </span>
                                {isPrimaryOwner ? (
                                  <span className="kat-badge-admin">👑 OWNER</span>
                                ) : (
                                  u.is_admin && (
                                    <span className="kat-badge-admin">
                                      🛡️ ADMIN
                                    </span>
                                  )
                                )}
                              </div>

                              <div className="avip-user-contact-line">
                                {u.unique_id && (
                                  <button
                                    type="button"
                                    className={`avip-id-chip${copiedUserField === `uid_${u.id}` ? " is-copied" : ""}`}
                                    onClick={() =>
                                      handleCopyUserField(
                                        u.unique_id,
                                        `uid_${u.id}`,
                                      )
                                    }
                                    title="Unique ID хуулах"
                                  >
                                    {copiedUserField === `uid_${u.id}`
                                      ? "✓ Хуулсан"
                                      : `ID: ${u.unique_id}`}
                                  </button>
                                )}

                                <button
                                  type="button"
                                  className="avip-email-inline-btn"
                                  onClick={() =>
                                    u.email &&
                                    handleCopyUserField(
                                      u.email,
                                      `email_${u.id}`,
                                    )
                                  }
                                  title="И-мэйл хуулах"
                                >
                                  {copiedUserField === `email_${u.id}`
                                    ? "✓ И-мэйл хуулсан"
                                    : u.email || `@${u.username}`}
                                </button>
                              </div>

                              {/* Clean Status Badges Row */}
                              <div className="avip-user-badges">
                                {st.activeVip && (
                                  <span className="kat-badge-vip">
                                    👑 VIP{" "}
                                    {st.isLifetime
                                      ? "♾️"
                                      : `${st.daysLeft}х · ${st.expStr}`}
                                  </span>
                                )}
                                {st.activeSecret && (
                                  <span className="avip-badge-secret">
                                    🔥 Secret{" "}
                                    {st.isSecretLifetime
                                      ? "♾️"
                                      : `${st.secretDaysLeft}х · ${st.secretExpStr}`}
                                  </span>
                                )}
                                {st.activeAnime && (
                                  <span className="kat-badge-anime">
                                    🎌 Анимэ{" "}
                                    {st.isAnimeLifetime
                                      ? "♾️"
                                      : `${st.animeDaysLeft}х`}
                                  </span>
                                )}
                                {st.isExpiringSoon && (
                                  <span className="avip-badge-warn">
                                    ⏳ Дуусаж буй
                                  </span>
                                )}
                                {!st.activeVip && st.isExpired && (
                                  <span className="avip-badge-muted">
                                    ⌛ Дууссан ({st.expStr})
                                  </span>
                                )}
                                {!st.activeVip &&
                                  !st.activeSecret &&
                                  !st.activeAnime &&
                                  !st.isExpired && (
                                    <span className="avip-badge-muted">
                                      Энгийн хэрэглэгч
                                    </span>
                                  )}
                                {u.last_seen && (
                                  <span className="avip-seen-txt">
                                    · {formatRelativeTime(u.last_seen)}
                                  </span>
                                )}
                              </div>
                            </div>
                          </div>

                          {/* Thumb-First Actions */}
                          <div className="avip-user-actions">
                            <button
                              type="button"
                              className="btn btn-primary avip-open-sheet-btn"
                              disabled={grantingUserId === u.id}
                              onClick={() => setActiveVipSheetUserId(u.id)}
                            >
                              <span>⚡</span>
                              <span>
                                {st.activeVip || st.activeSecret || st.activeAnime
                                  ? "Эрх сунгах / Удирдах"
                                  : "Эрх олгох"}
                              </span>
                            </button>

                            <button
                              type="button"
                              className={`btn btn-secondary avip-quick-preset-btn avip-quick-preset-btn--${grantTier}`}
                              disabled={grantingUserId === u.id}
                              onClick={() => handleGrantVipToUser(u)}
                              title="Тохируулсан өгөгдмөл багцаар 1 дарж шууд олгох"
                            >
                              {grantingUserId === u.id
                                ? "…"
                                : getActiveGrantPreviewLabel(
                                    st.activeVip,
                                    st.activeSecret,
                                    st.activeAnime,
                                  )}
                            </button>
                          </div>
                        </div>
                      </div>
                    );
                  })}

                  {userList.length >= userLimit && (
                    <button
                      type="button"
                      className="btn btn-secondary avip-load-more-btn"
                      onClick={() => setUserLimit((prev) => prev + 50)}
                    >
                      Цааш үзэх (+50 хэрэглэгч ачаалах)
                    </button>
                  )}
                </div>
              )}

              {/* Native Mobile Bottom Sheet / Desktop Modal for Per-User VIP Granting */}
              {activeVipSheetUserId && (() => {
                const targetUser = userList.find(
                  (u) => u.id === activeVipSheetUserId,
                );
                if (!targetUser) return null;
                return (
                  <AdminUserVipSheet
                    user={targetUser}
                    vipStatus={getUserVipStatus(targetUser)}
                    vipPlans={vipPlans}
                    initialTier={grantTier}
                    initialMode={grantMode}
                    initialPlanId={selectedPlanId}
                    initialDays={customGrantDays}
                    initialDate={customGrantDate}
                    initialNote={grantNote}
                    granting={grantingUserId === targetUser.id}
                    isPrimaryOwner={isOwnerEmail(targetUser.email)}
                    userGrants={grantHistory.filter(
                      (g) => g.user_id === targetUser.id,
                    )}
                    onGrant={handleGrantVipToUser}
                    onRevoke={handleRevokeUserVip}
                    onToggleAdmin={handleToggleUserAdmin}
                    onCopyField={handleCopyUserField}
                    copiedUserField={copiedUserField}
                    onClose={() => setActiveVipSheetUserId(null)}
                  />
                );
              })()}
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

          {/* ── TAB 2B: PRICING PLANS & PRICE EDITOR ── */}
          {vipSubTab === "plans" && (
            <AdminPlansTab
              onToast={showToast}
              onPlansUpdated={handlePlansUpdated}
            />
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

              <div className="admin-grid-2">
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

          {vipSubTab === "ops" && <AdminOpsTab onToast={showToast} />}
        </div>
      )}

      {editingItem && (
        <AdminQuickManageModal
          item={editingItem}
          apiKey={apiKey}
          onClose={() => setEditingItem(null)}
          onSaved={() => setCatalog(getAdminCatalog())}
          onShowToast={showToast}
        />
      )}
    </div>
  );
}
