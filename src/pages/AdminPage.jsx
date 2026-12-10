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
  const [expandedUserId, setExpandedUserId] = useState(null);
  const [confirmRevokeUserId, setConfirmRevokeUserId] = useState(null);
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
    } finally {
      setGrantingUserId(null);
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
        setConfirmRevokeUserId(null);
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
      <div
        style={{
          display: "flex",
          gap: 8,
          flexWrap: "wrap",
          marginBottom: 22,
          paddingBottom: 14,
          borderBottom: "1px solid var(--border)",
        }}
      >
        {[
          { id: "add", label: "➕ Кино нэмэх" },
          { id: "catalog", label: `🎬 Сайтын каталог (${catalog.length})` },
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
              onClick={() => setActiveAdminTab(tab.id)}
              style={{
                padding: "9px 16px",
                borderRadius: 10,
                fontSize: 13.5,
                fontWeight: 700,
                cursor: "pointer",
                border: active
                  ? "1px solid var(--red)"
                  : "1px solid var(--border)",
                background: active
                  ? "rgba(229, 9, 20, 0.18)"
                  : "var(--surface)",
                color: active ? "#fff" : "var(--text2)",
                transition: "all 0.15s",
                display: "inline-flex",
                alignItems: "center",
                gap: 7,
              }}
            >
              <span>{tab.label}</span>
              {tab.badge > 0 && (
                <span
                  style={{
                    background: "#e50914",
                    color: "#fff",
                    borderRadius: 999,
                    padding: "1px 7px",
                    fontSize: 11,
                    fontWeight: 800,
                  }}
                >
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

      {/* ── TAB 3: VIP & User Management Panel ── */}
      {activeAdminTab === "users" && (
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
                { id: "plans", label: "💎 Багц & Үнэ засах" },
                {
                  id: "history",
                  label: `📜 Эрх олгосон түүх (${grantHistory.length})`,
                },
                { id: "bank", label: "🏦 Данс & Төлбөрийн тохиргоо" },
                { id: "ops", label: "💳 QPay, Промо & Мэдэгдэл" },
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
                id: "secret",
                label: "Идэвхтэй Secret",
                value: userStats.activeSecretCount || 0,
                icon: "🔥",
                color: "#fb7185",
                borderColor: "rgba(244,63,94,0.5)",
              },
              {
                id: "anime",
                label: "Анимэ эрхтэй",
                value: userStats.activeAnimeCount || 0,
                icon: "🎌",
                color: "#a5b4fc",
                borderColor: "rgba(129,140,248,0.55)",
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
                      display: "flex",
                      alignItems: "center",
                      gap: 8,
                      flexWrap: "wrap",
                    }}
                  >
                    <div
                      style={{
                        fontSize: 12.5,
                        fontWeight: 700,
                        color:
                          grantTier === "anime"
                            ? "#a5b4fc"
                            : grantTier === "secret"
                              ? "#fb7185"
                              : "var(--gold)",
                        display: "flex",
                        alignItems: "center",
                        gap: 6,
                      }}
                    >
                      <span>⚡</span> Олгох эрхийн төрөл:
                    </div>
                    {[
                      { id: "vip", label: "👑 Энгийн VIP" },
                      { id: "secret", label: "🔥 Secret (18+)" },
                      { id: "anime", label: "🎌 Анимэ эрх (Нууц)" },
                    ].map((t) => {
                      const active = grantTier === t.id;
                      const isSec = t.id === "secret";
                      const isAni = t.id === "anime";
                      return (
                        <button
                          key={t.id}
                          type="button"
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
                          style={{
                            padding: "5px 12px",
                            borderRadius: 999,
                            fontSize: 12,
                            fontWeight: 800,
                            cursor: "pointer",
                            border: active
                              ? isAni
                                ? "1px solid rgba(129, 140, 248, 0.85)"
                                : isSec
                                  ? "1px solid rgba(244, 63, 94, 0.8)"
                                  : "1px solid var(--gold)"
                              : "1px solid var(--border)",
                            background: active
                              ? isAni
                                ? "rgba(99, 102, 241, 0.24)"
                                : isSec
                                  ? "rgba(244, 63, 94, 0.2)"
                                  : "rgba(245, 197, 24, 0.18)"
                              : "var(--surface)",
                            color: active
                              ? isAni
                                ? "#c7d2fe"
                                : isSec
                                  ? "#fb7185"
                                  : "var(--gold)"
                              : "var(--text2)",
                          }}
                        >
                          {t.label}
                        </button>
                      );
                    })}
                  </div>

                  {/* Grant Mode Pills */}
                  <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                    {[
                      ...(grantTier === "anime"
                        ? []
                        : [{ id: "plan", label: "📦 Багцаар" }]),
                      { id: "days", label: "📅 Дурын хоногоор" },
                      { id: "date", label: "📆 Дуусах огноогоор" },
                      {
                        id: "lifetime",
                        label:
                          grantTier === "anime"
                            ? "♾️ Хугацаагүй эрх"
                            : "♾️ Хугацаагүй VIP",
                      },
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
                    {grantMode === "plan" && grantTier !== "anime" && (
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
                          {(tierPlans.length > 0 ? tierPlans : vipPlans).map((plan) => (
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

                    {(grantMode === "lifetime" ||
                      (grantTier === "anime" && grantMode === "plan")) && (
                      <div
                        style={{
                          padding: "9px 12px",
                          background:
                            grantTier === "anime"
                              ? "rgba(99, 102, 241, 0.14)"
                              : "rgba(245, 197, 24, 0.1)",
                          border:
                            grantTier === "anime"
                              ? "1px dashed rgba(129, 140, 248, 0.55)"
                              : "1px dashed rgba(245, 197, 24, 0.45)",
                          borderRadius: 8,
                          fontSize: 12.5,
                          color: grantTier === "anime" ? "#c7d2fe" : "var(--gold)",
                          fontWeight: 600,
                        }}
                      >
                        {grantTier === "anime" ? (
                          <>
                            🎌 Сонгосон хэрэглэгчид нууц{" "}
                            <strong>Анимэ хэсгийг харах &amp; үзэх байнгын эрх</strong>{" "}
                            олгоно (энгийн хэрэглэгчдэд энэ хэсэг огт харагдахгүй).
                          </>
                        ) : (
                          <>
                            ♾️ Сонгосон хэрэглэгчид хугацаа дуусахгүй{" "}
                            <strong>Байнгын VIP (Lifetime)</strong> эрх олгоно.
                          </>
                        )}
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
                      { id: "secret", label: "🔥 Идэвхтэй Secret" },
                      { id: "anime", label: "🎌 Анимэ эрхтэй" },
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

                                {st.activeSecret && (
                                  <span
                                    className="kat-badge-admin"
                                    style={{
                                      background: "rgba(244, 63, 94, 0.2)",
                                      border: "1px solid rgba(244, 63, 94, 0.5)",
                                      color: "#fb7185",
                                    }}
                                  >
                                    🔥 SECRET{" "}
                                    {st.isSecretLifetime
                                      ? "(♾️)"
                                      : `(${st.secretDaysLeft}х)`}
                                  </span>
                                )}

                                {st.activeAnime && (
                                  <span className="kat-badge-anime">
                                    🎌 АНИМЭ{" "}
                                    {st.isAnimeLifetime
                                      ? "(♾️)"
                                      : `(${st.animeDaysLeft}х)`}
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
                                    • VIP дуусах: <strong>{st.expStr}</strong>
                                  </span>
                                )}

                                {st.activeSecret && st.secretExpStr && (
                                  <span style={{ color: "#fb7185" }}>
                                    • Secret дуусах:{" "}
                                    <strong>{st.secretExpStr}</strong>
                                  </span>
                                )}

                                {st.activeAnime && st.animeExpStr && (
                                  <span style={{ color: "#a5b4fc" }}>
                                    • Анимэ дуусах:{" "}
                                    <strong>{st.animeExpStr}</strong>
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
                                  grantTier === "anime"
                                    ? "linear-gradient(135deg, #6366f1, #4f46e5)"
                                    : grantTier === "secret"
                                      ? "linear-gradient(135deg, #f43f5e, #be123c)"
                                      : "linear-gradient(135deg, #f5c518, #ff8c00)",
                                color:
                                  grantTier === "secret" || grantTier === "anime"
                                    ? "#fff"
                                    : "#111",
                                fontWeight: 800,
                                border: "none",
                              }}
                            >
                              {grantingUserId === u.id
                                ? "Олгож байна…"
                                : getActiveGrantPreviewLabel(
                                    st.activeVip,
                                    st.activeSecret,
                                    st.activeAnime,
                                  )}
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
                                  { label: "+7х VIP", opts: { customDays: 7, tier: "vip" } },
                                  {
                                    label: "+30х VIP",
                                    opts: { customDays: 30, tier: "vip" },
                                  },
                                  {
                                    label: "♾️ VIP",
                                    opts: { isLifetime: true, tier: "vip" },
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
                                {[
                                  { label: "🔥 +7х Secret", opts: { customDays: 7, tier: "secret" } },
                                  {
                                    label: "🔥 +30х Secret",
                                    opts: { customDays: 30, tier: "secret" },
                                  },
                                  {
                                    label: "🔥 ♾️ Secret",
                                    opts: { isLifetime: true, tier: "secret" },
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
                                        "1px solid rgba(244, 63, 94, 0.45)",
                                      background: "rgba(244, 63, 94, 0.14)",
                                      color: "#fb7185",
                                    }}
                                  >
                                    {q.label}
                                  </button>
                                ))}
                                {[
                                  {
                                    label: "🎌 +30х Анимэ",
                                    opts: { customDays: 30, tier: "anime" },
                                  },
                                  {
                                    label: "🎌 ♾️ Анимэ",
                                    opts: { isLifetime: true, tier: "anime" },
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
                                        "1px solid rgba(129, 140, 248, 0.5)",
                                      background: "rgba(99, 102, 241, 0.16)",
                                      color: "#c7d2fe",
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

                                {/* Revoke Secret VIP */}
                                {st.activeSecret &&
                                  (confirmRevokeUserId === `secret_${u.id}` ? (
                                    <div
                                      style={{
                                        display: "flex",
                                        alignItems: "center",
                                        gap: 6,
                                        background: "rgba(244, 63, 94, 0.16)",
                                        border:
                                          "1px solid rgba(244, 63, 94, 0.5)",
                                        padding: "4px 8px",
                                        borderRadius: 8,
                                      }}
                                    >
                                      <span
                                        style={{
                                          fontSize: 11.5,
                                          color: "#fda4af",
                                          fontWeight: 600,
                                        }}
                                      >
                                        Secret цуцлах уу?
                                      </span>
                                      <button
                                        type="button"
                                        disabled={grantingUserId === u.id}
                                        onClick={() =>
                                          handleRevokeUserVip(u, "secret")
                                        }
                                        style={{
                                          background: "#e11d48",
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
                                        setConfirmRevokeUserId(`secret_${u.id}`)
                                      }
                                      style={{
                                        padding: "5px 11px",
                                        fontSize: 11.5,
                                        color: "#fb7185",
                                        borderColor: "rgba(244,63,94,0.4)",
                                      }}
                                    >
                                      ✕ Secret эрх цуцлах
                                    </button>
                                  ))}

                                {/* Revoke Private Anime Access */}
                                {st.activeAnime &&
                                  (confirmRevokeUserId === `anime_${u.id}` ? (
                                    <div
                                      style={{
                                        display: "flex",
                                        alignItems: "center",
                                        gap: 6,
                                        background: "rgba(99, 102, 241, 0.18)",
                                        border:
                                          "1px solid rgba(129, 140, 248, 0.55)",
                                        padding: "4px 8px",
                                        borderRadius: 8,
                                      }}
                                    >
                                      <span
                                        style={{
                                          fontSize: 11.5,
                                          color: "#c7d2fe",
                                          fontWeight: 600,
                                        }}
                                      >
                                        Анимэ эрх цуцлах уу?
                                      </span>
                                      <button
                                        type="button"
                                        disabled={grantingUserId === u.id}
                                        onClick={() =>
                                          handleRevokeUserVip(u, "anime")
                                        }
                                        style={{
                                          background: "#4f46e5",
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
                                        setConfirmRevokeUserId(`anime_${u.id}`)
                                      }
                                      style={{
                                        padding: "5px 11px",
                                        fontSize: 11.5,
                                        color: "#a5b4fc",
                                        borderColor: "rgba(129,140,248,0.45)",
                                      }}
                                    >
                                      ✕ Анимэ эрх цуцлах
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
