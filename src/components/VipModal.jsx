import { useState, useEffect, useCallback } from "react";
import {
  useAuth,
  fetchPricingPlans,
  fetchUserPayments,
  adminGrantVip,
  checkQpayStatus,
  createQpayInvoice,
  checkQpayPayment,
  validatePromoCode,
  isSecretPlan,
} from "../utils/auth";
import { storage } from "../utils/storage";
import { getSupabase } from "../utils/supabase";
import { isHentaiOnlyMode } from "../utils/adminCatalog";

const VIP_BANK_CONFIG_KEY = "vipBankConfig";
const SUPABASE_APP_CONFIG_KEY = "vip_bank_config";
const LEGACY_BANK_CONFIG_SUB_KEY = "__config_vip_bank__";

const DEFAULT_VIP_BANK_CONFIG = {
  bankName: "Хаан Банк",
  accountNumber: "5954613802",
  accountHolder: "Нямдорж Энхийнбилэг",
  qpayUrl: "",
  paymentNote: "",
};

export function getVipBankConfig() {
  return {
    ...DEFAULT_VIP_BANK_CONFIG,
    ...(storage.get(VIP_BANK_CONFIG_KEY) || {}),
  };
}

function applyVipBankConfig(parsed) {
  const merged = { ...DEFAULT_VIP_BANK_CONFIG, ...parsed };
  storage.set(VIP_BANK_CONFIG_KEY, merged);
  if (typeof window !== "undefined") {
    window.dispatchEvent(
      new CustomEvent("streambert:vip-bank-config-changed", {
        detail: merged,
      }),
    );
  }
  return merged;
}

export async function syncVipBankConfigFromSupabase() {
  const sb = getSupabase();
  if (!sb) return getVipBankConfig();
  try {
    const { data, error } = await sb
      .from("streambert_app_config")
      .select("config_value")
      .eq("config_key", SUPABASE_APP_CONFIG_KEY)
      .maybeSingle();

    if (!error && data?.config_value && typeof data.config_value === "object") {
      return applyVipBankConfig(data.config_value);
    }

    // Legacy fallback: migrate old __config_vip_bank__ from streambert_subtitles
    const { data: legacy, error: legErr } = await sb
      .from("streambert_subtitles")
      .select("srt_content")
      .eq("sub_key", LEGACY_BANK_CONFIG_SUB_KEY)
      .maybeSingle();
    if (!legErr && legacy?.srt_content) {
      const parsed = JSON.parse(legacy.srt_content);
      if (parsed && typeof parsed === "object") {
        return applyVipBankConfig(parsed);
      }
    }
  } catch {}
  return getVipBankConfig();
}

export async function saveVipBankConfig(cfg) {
  const merged = applyVipBankConfig(cfg || {});

  const sb = getSupabase();
  if (sb) {
    try {
      await sb.from("streambert_app_config").upsert(
        {
          config_key: SUPABASE_APP_CONFIG_KEY,
          config_value: merged,
          updated_at: new Date().toISOString(),
        },
        { onConflict: "config_key" },
      );
    } catch {}
  }
  return merged;
}

export default function VipModal({
  onClose,
  onOpenAuth,
  onToast,
  initialTab = "all",
}) {
  const {
    user,
    profile,
    isVip,
    isSecretVip,
    vipDaysLeft,
    secretVipDaysLeft,
    isAdmin,
    refreshProfile,
  } = useAuth();

  const hentaiOnly = isHentaiOnlyMode();
  const [plans, setPlans] = useState([]);
  const [loadingPlans, setLoadingPlans] = useState(true);
  const [planTab, setPlanTab] = useState(() =>
    hentaiOnly || initialTab === "secret" || initialTab === "nsfw"
      ? "secret"
      : initialTab === "standard"
        ? "standard"
        : "all",
  ); // "all" | "standard" | "secret"
  const [selectedPlan, setSelectedPlan] = useState(null);
  const [payments, setPayments] = useState([]);
  const [checkingPayment, setCheckingPayment] = useState(false);
  const [copiedField, setCopiedField] = useState(null);
  const [statusMsg, setStatusMsg] = useState(null);
  const [bankCfg, setBankCfg] = useState(() => getVipBankConfig());

  // QPay & Promo states
  const [payMethod, setPayMethod] = useState("qpay"); // "qpay" | "bank"
  const [qpayConfigured, setQpayConfigured] = useState(true);
  const [qpayInvoice, setQpayInvoice] = useState(null);
  const [creatingQpay, setCreatingQpay] = useState(false);
  const [qpayError, setQpayError] = useState(null);
  const [promoCode, setPromoCode] = useState("");
  const [promoApplied, setPromoApplied] = useState(null);
  const [promoError, setPromoError] = useState(null);
  const [checkingPromo, setCheckingPromo] = useState(false);

  useEffect(() => {
    let mounted = true;
    syncVipBankConfigFromSupabase().then((cfg) => {
      if (mounted && cfg) setBankCfg(cfg);
    });
    const onBankChange = () => setBankCfg(getVipBankConfig());
    window.addEventListener("streambert:vip-bank-config-changed", onBankChange);

    checkQpayStatus().then((st) => {
      if (mounted) {
        setQpayConfigured(Boolean(st?.configured));
      }
    });

    const reloadPlans = () => {
      fetchPricingPlans()
        .then((list) => {
          if (!mounted) return;
          setPlans(list);
        })
        .finally(() => {
          if (mounted) setLoadingPlans(false);
        });
    };
    setLoadingPlans(true);
    reloadPlans();
    window.addEventListener("streambert:pricing-plans-changed", reloadPlans);

    if (user?.id) {
      fetchUserPayments(user.id).then(async (rows) => {
        if (!mounted) return;
        setPayments(rows);
        const hasPending = Array.isArray(rows)
          ? rows.some((r) => r.status === "pending")
          : false;
        if (hasPending) {
          const reconciled = await checkQpayPayment({ reconcilePending: true });
          if (mounted && reconciled?.ok && reconciled.paid) {
            await refreshProfile();
            const refreshedPayments = await fetchUserPayments(user.id);
            if (!mounted) return;
            setPayments(refreshedPayments);
            const tierLabel = reconciled.isSecret ? "Secret (18+)" : "VIP";
            setStatusMsg({
              type: "success",
              text: `🎉 Өмнөх QPay төлбөр баталгаажлаа! Таны ${tierLabel} эрх амжилттай идэвхжлээ!`,
            });
            onToast?.(`🎉 QPay төлбөр баталгаажиж ${tierLabel} эрх идэвхжлээ!`);
          }
        }
      });
    }

    return () => {
      mounted = false;
      window.removeEventListener(
        "streambert:vip-bank-config-changed",
        onBankChange,
      );
      window.removeEventListener("streambert:pricing-plans-changed", reloadPlans);
    };
  }, [user?.id]);

  const activePromoCode = promoApplied?.promo?.code || "";

  useEffect(() => {
    setPromoApplied(null);
    setPromoError(null);
    setQpayInvoice(null);
  }, [selectedPlan?.id]);

  const handleApplyPromo = async () => {
    if (!selectedPlan || !promoCode.trim()) return;
    setCheckingPromo(true);
    setPromoError(null);
    try {
      const res = await validatePromoCode(promoCode, selectedPlan.price);
      if (!res.ok) {
        setPromoApplied(null);
        setPromoError(res.error);
      } else {
        setPromoApplied(res);
        setQpayInvoice(null); // regenerate QPay QR with discounted amount
      }
    } finally {
      setCheckingPromo(false);
    }
  };

  const handleStartQpayInvoice = useCallback(
    async (plan) => {
      if (!user || !plan) return;
      setCreatingQpay(true);
      setQpayError(null);
      setStatusMsg(null);
      try {
        const res = await createQpayInvoice(plan.id, activePromoCode);
        if (res?.ok && res.qpayInvoiceId) {
          setQpayInvoice({
            ...res,
            _planId: plan.id,
            _promoCode: activePromoCode,
          });
          setQpayConfigured(true);
        } else {
          if (res?.notConfigured) {
            setQpayConfigured(false);
          }
          setQpayInvoice(null);
          setQpayError(res?.error || "QPay нэхэмжлэх үүсгэж чадсангүй.");
        }
      } finally {
        setCreatingQpay(false);
      }
    },
    [user, activePromoCode],
  );

  // Auto-generate QPay QR when a plan is chosen under QPay tab
  useEffect(() => {
    if (!selectedPlan || !user || payMethod !== "qpay") return;
    if (
      qpayInvoice &&
      qpayInvoice._planId === selectedPlan.id &&
      (qpayInvoice._promoCode || "") === activePromoCode
    ) {
      return;
    }
    let active = true;
    (async () => {
      setCreatingQpay(true);
      setQpayError(null);
      setStatusMsg(null);
      const res = await createQpayInvoice(selectedPlan.id, activePromoCode);
      if (!active) return;
      setCreatingQpay(false);
      if (res?.ok && res.qpayInvoiceId) {
        setQpayInvoice({
          ...res,
          _planId: selectedPlan.id,
          _promoCode: activePromoCode,
        });
        setQpayConfigured(true);
      } else {
        if (res?.notConfigured) {
          setQpayConfigured(false);
        }
        setQpayInvoice(null);
        setQpayError(res?.error || "QPay нэхэмжлэх үүсгэж чадсангүй.");
      }
    })();
    return () => {
      active = false;
    };
  }, [selectedPlan, user, payMethod, activePromoCode, qpayInvoice]);

  // Auto-poll QPay every 4 seconds while QR is displayed
  useEffect(() => {
    if (!qpayInvoice?.qpayInvoiceId || !user || payMethod !== "qpay") return;
    let stopped = false;

    const timer = setInterval(async () => {
      if (stopped) return;
      const res = await checkQpayPayment({
        paymentId: qpayInvoice.paymentId,
        qpayInvoiceId: qpayInvoice.qpayInvoiceId,
      });
      if (stopped) return;
      if (res?.ok && res.paid) {
        clearInterval(timer);
        await refreshProfile();
        const latestPayments = await fetchUserPayments(user.id);
        setPayments(latestPayments);
        setQpayInvoice(null);
        const isSecretTier =
          Boolean(res?.isSecret) || isSecretPlan(selectedPlan);
        const tierLabel = isSecretTier ? "Secret (18+)" : "VIP";
        setStatusMsg({
          type: "success",
          text: `🎉 QPay төлбөр баталгаажлаа! Таны ${tierLabel} эрх амжилттай идэвхжлээ!`,
        });
        onToast?.(`🎉 QPay төлбөр баталгаажиж ${tierLabel} эрх идэвхжлээ!`);
      }
    }, 4000);

    return () => {
      stopped = true;
      clearInterval(timer);
    };
  }, [qpayInvoice, user, payMethod, refreshProfile, onToast, selectedPlan]);

  const standardPlans = plans.filter((p) => !isSecretPlan(p));
  const secretPlans = plans.filter((p) => isSecretPlan(p));
  const hasSecretPlans = secretPlans.length > 0;

  const copyText = (text, label) => {
    if (!text) return;
    navigator.clipboard?.writeText(String(text));
    setCopiedField(label);
    setTimeout(() => setCopiedField(null), 2000);
  };

  const handleCheckPayment = async () => {
    if (!user) return;
    setCheckingPayment(true);
    setStatusMsg(null);
    try {
      const checkingSecret = isSecretPlan(selectedPlan);
      const tierLabel = checkingSecret ? "Secret (18+)" : "VIP";

      if (payMethod === "qpay" && qpayInvoice?.qpayInvoiceId) {
        const qRes = await checkQpayPayment({
          paymentId: qpayInvoice.paymentId,
          qpayInvoiceId: qpayInvoice.qpayInvoiceId,
          reconcilePending: true,
        });
        if (qRes?.ok && qRes.paid) {
          await refreshProfile();
          const latestPayments = await fetchUserPayments(user.id);
          setPayments(latestPayments);
          setQpayInvoice(null);
          const resolvedTierLabel =
            qRes.isSecret !== undefined
              ? qRes.isSecret
                ? "Secret (18+)"
                : "VIP"
              : tierLabel;
          setStatusMsg({
            type: "success",
            text: `🎉 QPay төлбөр баталгаажлаа! Таны ${resolvedTierLabel} эрх амжилттай идэвхжлээ!`,
          });
          onToast?.(`🎉 QPay төлбөр баталгаажлаа!`);
          return;
        }
      } else if (payMethod === "qpay") {
        const qRes = await checkQpayPayment({ reconcilePending: true });
        if (qRes?.ok && qRes.paid) {
          await refreshProfile();
          const latestPayments = await fetchUserPayments(user.id);
          setPayments(latestPayments);
          const resolvedTierLabel = qRes.isSecret ? "Secret (18+)" : "VIP";
          setStatusMsg({
            type: "success",
            text: `🎉 QPay төлбөр баталгаажлаа! Таны ${resolvedTierLabel} эрх амжилттай идэвхжлээ!`,
          });
          onToast?.(`🎉 QPay төлбөр баталгаажлаа!`);
          return;
        }
      }

      const prevExp = profile?.vip_expiration;
      const prevSecretExp = profile?.secret_vip_expiration;
      const updated = await refreshProfile();
      const latestPayments = await fetchUserPayments(user.id);
      setPayments(latestPayments);

      const secretChanged =
        updated?.is_secret_vip &&
        updated?.secret_vip_expiration !== prevSecretExp;
      const vipChanged =
        updated?.is_vip && updated?.vip_expiration !== prevExp;

      if (
        (checkingSecret && (secretChanged || updated?.is_secret_vip)) ||
        (!checkingSecret && (vipChanged || updated?.is_vip))
      ) {
        setStatusMsg({
          type: "success",
          text: `🎉 Таны ${tierLabel} эрх идэвхтэй байна!`,
        });
        onToast?.(`🎉 ${tierLabel} эрх баталгаажлаа!`);
      } else {
        setStatusMsg({
          type: "info",
          text:
            payMethod === "qpay"
              ? "QPay төлбөр хараахан бүртгэгдээгүй байна. Төлбөр хийсний дараа автоматаар баталгаажна."
              : "Одоогоор шинэ төлбөр бүртгэгдээгүй байна. Гүйлгээ хийснээс хойш 1–3 минутын дараа дахин шалгана уу.",
        });
      }
    } finally {
      setCheckingPayment(false);
    }
  };

  const handleAdminInstantActivate = async () => {
    if (!isAdmin || !user || !selectedPlan) return;
    setCheckingPayment(true);
    try {
      const secret = isSecretPlan(selectedPlan);
      const res = await adminGrantVip({
        targetUser: profile || { id: user.id },
        plan: selectedPlan,
        adminUserId: user.id,
        tier: secret ? "secret" : "vip",
      });
      if (res.ok) {
        await refreshProfile();
        onToast?.(
          `${secret ? "🔥" : "👑"} «${selectedPlan.title}» эрх амжилттай идэвхжлээ!`,
        );
        setSelectedPlan(null);
      } else {
        setStatusMsg({ type: "error", text: res.error });
      }
    } finally {
      setCheckingPayment(false);
    }
  };

  const expDateStr = profile?.vip_expiration
    ? new Date(profile.vip_expiration).toLocaleDateString("mn-MN", {
        year: "numeric",
        month: "short",
        day: "numeric",
      })
    : null;

  const secretExpDateStr = profile?.secret_vip_expiration
    ? new Date(profile.secret_vip_expiration).toLocaleDateString("mn-MN", {
        year: "numeric",
        month: "short",
        day: "numeric",
      })
    : null;

  const isViewingSecret =
    hentaiOnly ||
    planTab === "secret" ||
    (selectedPlan && isSecretPlan(selectedPlan));
  const isViewingAll =
    !hentaiOnly && !selectedPlan && planTab === "all" && hasSecretPlans;

  const renderPlanCard = (plan) => {
    const recommended = Boolean(plan.is_recommended);
    const secret = isSecretPlan(plan);
    const rawFeatures = Array.isArray(plan.features)
      ? plan.features.filter(Boolean)
      : [];
    const features = hentaiOnly
      ? rawFeatures.map((f) =>
          String(f).replace(/18\+\s*Порн\s*болон\s*Хентай/gi, "Хентай (18+)"),
        )
      : rawFeatures;

    return (
      <div
        key={plan.id}
        className={`kat-vip-card${recommended ? " recommended" : ""}${secret ? " kat-vip-card--secret" : ""}`}
      >
        {recommended && (
          <div className={`kat-vip-popular${secret ? " kat-vip-popular--secret" : ""}`}>
            🔥 САНАЛ БОЛГОХ
          </div>
        )}

        <div className="kat-vip-plan-title">
          {secret ? "🔥 " : "👑 "}
          {plan.title}
        </div>

        <div className="kat-vip-price">
          <span style={secret ? { color: "#fb7185" } : undefined}>
            {Number(plan.price).toLocaleString()}₮
          </span>
          <small>
            / {plan.duration_value}{" "}
            {plan.duration_unit === "years"
              ? "жил"
              : plan.duration_unit === "months"
                ? "сар"
                : "хоног"}
          </small>
        </div>

        <ul className="kat-vip-features">
          {(features.length > 0
            ? features
            : secret
              ? [
                  hentaiOnly
                    ? "Бүх Хентай (18+) хязгааргүй үзэх"
                    : "Бүх 18+ Порн болон Хентай хязгааргүй үзэх",
                  "1080p Full HD чанар",
                  "Secret 18+ тусгай эрх",
                ]
              : [
                  "Бүх VIP кино болон драма үзэх",
                  "1080p Full HD чанар",
                  "VIP тэмдэг ба цол",
                ]
          ).map((feat, idx) => (
            <li key={idx}>
              <span style={{ color: secret ? "#fb7185" : "#3ecf8e" }}>✓</span>{" "}
              {feat}
            </li>
          ))}
        </ul>

        <button
          type="button"
          className="btn btn-primary"
          onClick={() => {
            if (!user) {
              onClose?.();
              onOpenAuth?.("login");
              return;
            }
            setSelectedPlan(plan);
          }}
          style={{
            width: "100%",
            justifyContent: "center",
            marginTop: "auto",
            padding: "11px",
            background: secret
              ? recommended
                ? "linear-gradient(135deg, #f43f5e, #be123c)"
                : "rgba(244, 63, 94, 0.22)"
              : recommended
                ? "linear-gradient(135deg, #f5c518, #ff8c00)"
                : undefined,
            color: secret ? "#fff" : recommended ? "#111" : undefined,
            fontWeight: 700,
            border: secret && !recommended ? "1px solid rgba(244, 63, 94, 0.55)" : "none",
          }}
        >
          Сонгох
        </button>
      </div>
    );
  };

  return (
    <div className="kat-modal-backdrop" onClick={onClose}>
      <div
        className="kat-vip-modal"
        onClick={(e) => e.stopPropagation()}
      >
        <button
          className="kat-modal-close"
          onClick={onClose}
          aria-label="Хаах"
        >
          ×
        </button>

        {/* Header */}
        <div style={{ textAlign: "center", marginBottom: 22 }}>
          <div
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: 8,
              background: isViewingSecret
                ? "rgba(244, 63, 94, 0.16)"
                : "rgba(245, 197, 24, 0.14)",
              border: isViewingSecret
                ? "1px solid rgba(244, 63, 94, 0.45)"
                : "1px solid rgba(245, 197, 24, 0.38)",
              color: isViewingSecret ? "#fb7185" : "var(--gold)",
              padding: "5px 14px",
              borderRadius: 999,
              fontSize: 12,
              fontWeight: 700,
              letterSpacing: 0.6,
              marginBottom: 10,
            }}
          >
            <span>{isViewingSecret ? "🔥" : isViewingAll ? "💎" : "👑"}</span>{" "}
            {isViewingSecret
              ? "UZVERSE SECRET 18+"
              : isViewingAll
                ? "UZVERSE VIP & SECRET 18+"
                : "UZVERSE PREMIUM VIP"}
          </div>
          <h2
            style={{
              fontFamily: "var(--font-display)",
              fontSize: 34,
              letterSpacing: 1,
              color: "#fff",
              margin: 0,
            }}
          >
            {isViewingSecret
              ? "SECRET (18+) БАГЦ АВАХ"
              : isViewingAll
                ? "VIP & SECRET БАГЦ СОНГОХ"
                : "VIP ЭРХ АВАХ & СУНГАХ"}
          </h2>
          <p
            style={{
              color: "var(--text2)",
              fontSize: 13.5,
              marginTop: 6,
              maxWidth: 540,
              marginInline: "auto",
            }}
          >
            {isViewingSecret
              ? hentaiOnly
                ? "Бүх Хентай (18+) контентуудыг өндөр чанартай, монгол хадмалтай, зар сурталчилгаагүй хязгааргүй үзэх тусгай Secret багцаа сонгоно уу."
                : "18+ Порн болон Хентай хэсгийн бүх контентыг өндөр чанартай, монгол хадмалтай үзэх тусгай Secret багцаа сонгоно уу."
              : isViewingAll
                ? "Кино, драма, анимэ үзэх Энгийн VIP эсвэл 18+ Порн & Хентай үзэх тусгай Secret багцаа нэг дороос сонгоно уу."
                : "Бүх кино, Солонгос болон Хятад драма, анимэ, цувралуудыг өндөр чанартай, зар сурталчилгаагүй үзэх VIP багцаа сонгоно уу."}
          </p>
        </div>

        {/* User VIP & Secret Status Bar */}
        {user ? (
          <div
            style={{
              background:
                (hentaiOnly ? isSecretVip : isVip || isSecretVip)
                  ? hentaiOnly
                    ? "linear-gradient(135deg, rgba(244,63,94,0.18), rgba(190,18,60,0.12))"
                    : "linear-gradient(135deg, rgba(245,197,24,0.16), rgba(229,9,20,0.12))"
                  : "var(--surface2)",
              border:
                (hentaiOnly ? isSecretVip : isVip || isSecretVip)
                  ? hentaiOnly
                    ? "1px solid rgba(244,63,94,0.48)"
                    : "1px solid rgba(245,197,24,0.45)"
                  : "1px solid var(--border)",
              borderRadius: 12,
              padding: "14px 18px",
              marginBottom: 20,
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              flexWrap: "wrap",
              gap: 12,
            }}
          >
            <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
              <span style={{ fontSize: 24 }}>
                {isSecretVip ? "🔥" : !hentaiOnly && isVip ? "👑" : "👤"}
              </span>
              <div>
                <div style={{ fontSize: 14, fontWeight: 700, color: "#fff" }}>
                  {profile?.full_name || user.email}
                  {!hentaiOnly && isVip && (
                    <span
                      className="kat-badge-vip"
                      style={{ marginLeft: 8 }}
                    >
                      VIP ИДЭВХТЭЙ
                    </span>
                  )}
                  {isSecretVip && (
                    <span
                      className="kat-badge-admin"
                      style={{
                        marginLeft: 6,
                        background: "rgba(244, 63, 94, 0.22)",
                        border: "1px solid rgba(244, 63, 94, 0.55)",
                        color: "#fb7185",
                      }}
                    >
                      🔥 SECRET 18+
                    </span>
                  )}
                </div>
                {!hentaiOnly && (
                  <div style={{ fontSize: 12.5, color: "var(--text2)", marginTop: 2 }}>
                    {isVip
                      ? expDateStr
                        ? `VIP: ${expDateStr} хүртэл (${vipDaysLeft} хоног үлдсэн)`
                        : "VIP: Хугацаагүй эрхтэй"
                      : "Энгийн VIP идэвхгүй"}
                  </div>
                )}
                <div
                  style={{
                    fontSize: 12,
                    color: isSecretVip ? "#fda4af" : "var(--text3)",
                    marginTop: 2,
                  }}
                >
                  {isSecretVip
                    ? secretExpDateStr
                      ? `Secret (18+): ${secretExpDateStr} хүртэл (${secretVipDaysLeft} хоног үлдсэн)`
                      : "Secret (18+): Хугацаагүй эрхтэй"
                    : hentaiOnly
                      ? "Secret (18+ Хентай): Идэвхгүй"
                      : "Secret (18+ Порн & Хентай): Идэвхгүй"}
                </div>
              </div>
            </div>

            {profile?.unique_id && (
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 8,
                  background: "var(--surface3)",
                  border: "1px solid var(--border)",
                  padding: "6px 12px",
                  borderRadius: 8,
                  fontSize: 12.5,
                }}
              >
                <span style={{ color: "var(--text3)" }}>Таны ID:</span>
                <strong style={{ color: "var(--gold)", fontSize: 14 }}>
                  {profile.unique_id}
                </strong>
                <button
                  type="button"
                  onClick={() => copyText(profile.unique_id, "uid")}
                  style={{
                    background: "rgba(255,255,255,0.08)",
                    border: "none",
                    color: copiedField === "uid" ? "#3ecf8e" : "#fff",
                    padding: "3px 8px",
                    borderRadius: 5,
                    cursor: "pointer",
                    fontSize: 11.5,
                    fontWeight: 600,
                  }}
                >
                  {copiedField === "uid" ? "✓ Хуулсан" : "Хуулах"}
                </button>
              </div>
            )}
          </div>
        ) : (
          <div
            style={{
              background: "rgba(229, 9, 20, 0.12)",
              border: "1px solid rgba(229, 9, 20, 0.35)",
              borderRadius: 12,
              padding: "14px 18px",
              marginBottom: 20,
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 12,
              flexWrap: "wrap",
            }}
          >
            <div style={{ fontSize: 13.5, color: "var(--text)" }}>
              ⚠️ Та {hentaiOnly ? "Secret (18+) багц" : "VIP эрх"} авахын тулд эхлээд <strong>Google</strong> эсвэл{" "}
              <strong>И-мэйл</strong> хаягаараа нэвтэрнэ үү.
            </div>
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => {
                onClose?.();
                onOpenAuth?.("login");
              }}
              style={{ padding: "8px 16px", fontSize: 13 }}
            >
              Нэвтрэх / Бүртгүүлэх
            </button>
          </div>
        )}

        {/* Selected Plan Checkout View */}
        {selectedPlan ? (
          <div
            style={{
              background: "var(--surface2)",
              border: "1px solid var(--border)",
              borderRadius: 14,
              padding: "22px 24px",
            }}
          >
            <div
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                marginBottom: 16,
                paddingBottom: 14,
                borderBottom: "1px solid var(--border)",
              }}
            >
              <div>
                <div style={{ fontSize: 12, color: "var(--text3)" }}>
                  Сонгосон багц:
                </div>
                <div
                  style={{
                    fontSize: 20,
                    fontWeight: 700,
                    color: "#fff",
                    marginTop: 2,
                  }}
                >
                  {isSecretPlan(selectedPlan) ? "🔥" : "👑"} {selectedPlan.title}
                </div>
              </div>
              <div style={{ textAlign: "right" }}>
                <div style={{ fontSize: 12, color: "var(--text3)" }}>
                  Төлөх дүн:
                </div>
                <div
                  style={{
                    fontSize: 24,
                    fontWeight: 800,
                    color: "var(--gold)",
                  }}
                >
                  {(promoApplied
                    ? promoApplied.finalAmount
                    : Number(selectedPlan.price)
                  ).toLocaleString()}₮
                </div>
                {promoApplied && (
                  <div style={{ fontSize: 11.5, color: "#3ecf8e" }}>
                    Хөнгөлөлт: -{promoApplied.discountAmount.toLocaleString()}₮
                  </div>
                )}
              </div>
            </div>

            {/* Promo Code Input */}
            <div style={{ marginBottom: 14 }}>
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                <input
                  type="text"
                  className="kat-auth-input"
                  style={{ flex: "1 1 160px", textTransform: "uppercase" }}
                  placeholder="Промо код байвал оруулна уу (Ж: VIP20)"
                  value={promoCode}
                  onChange={(e) => setPromoCode(e.target.value)}
                />
                {promoApplied ? (
                  <button
                    type="button"
                    className="btn btn-ghost"
                    onClick={() => {
                      setPromoApplied(null);
                      setPromoCode("");
                      setQpayInvoice(null);
                    }}
                  >
                    Арилгах
                  </button>
                ) : (
                  <button
                    type="button"
                    className="btn btn-secondary"
                    disabled={checkingPromo || !promoCode.trim()}
                    onClick={handleApplyPromo}
                  >
                    {checkingPromo ? "Шалгаж байна…" : "Шалгах"}
                  </button>
                )}
              </div>
              {promoError && (
                <div style={{ fontSize: 12, color: "#ff6b6b", marginTop: 4 }}>
                  ⚠️ {promoError}
                </div>
              )}
              {promoApplied && (
                <div style={{ fontSize: 12, color: "#3ecf8e", marginTop: 4 }}>
                  ✓ «{promoApplied.promo.code}» промо код идэвхжлээ!
                </div>
              )}
            </div>

            {statusMsg && (
              <div
                className={
                  statusMsg.type === "error"
                    ? "kat-auth-error"
                    : "kat-auth-info"
                }
                style={{ marginBottom: 16 }}
              >
                {statusMsg.text}
              </div>
            )}

            {/* Payment Method Tabs */}
            <div className="kat-vip-pay-tabs">
              <button
                type="button"
                onClick={() => {
                  setPayMethod("qpay");
                  setStatusMsg(null);
                }}
                style={{
                  padding: "10px 14px",
                  borderRadius: 10,
                  fontSize: 13,
                  fontWeight: 700,
                  cursor: "pointer",
                  border:
                    payMethod === "qpay"
                      ? "1px solid var(--gold)"
                      : "1px solid var(--border)",
                  background:
                    payMethod === "qpay"
                      ? "rgba(245, 197, 24, 0.16)"
                      : "var(--surface)",
                  color: payMethod === "qpay" ? "var(--gold)" : "var(--text2)",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  gap: 6,
                }}
              >
                <span>📱</span> QPay-ээр төлөх (Автомат)
              </button>

              <button
                type="button"
                onClick={() => {
                  setPayMethod("bank");
                  setStatusMsg(null);
                }}
                style={{
                  padding: "10px 14px",
                  borderRadius: 10,
                  fontSize: 13,
                  fontWeight: 700,
                  cursor: "pointer",
                  border:
                    payMethod === "bank"
                      ? "1px solid var(--gold)"
                      : "1px solid var(--border)",
                  background:
                    payMethod === "bank"
                      ? "rgba(245, 197, 24, 0.16)"
                      : "var(--surface)",
                  color: payMethod === "bank" ? "var(--gold)" : "var(--text2)",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  gap: 6,
                }}
              >
                <span>🏦</span> Дансаар шилжүүлэх
              </button>
            </div>

            {payMethod === "qpay" ? (
              <div
                style={{
                  background: "var(--surface)",
                  border: "1px solid var(--border)",
                  borderRadius: 10,
                  padding: "18px 20px",
                  marginBottom: 18,
                }}
              >
                {creatingQpay ? (
                  <div
                    style={{
                      textAlign: "center",
                      padding: "32px 12px",
                      color: "var(--text2)",
                      fontSize: 13.5,
                    }}
                  >
                    <div style={{ fontSize: 28, marginBottom: 8 }}>⚡</div>
                    QPay QR нэхэмжлэх үүсгэж байна…
                  </div>
                ) : qpayInvoice ? (
                  <div className="kat-qpay-grid">
                    {/* QR Code Box */}
                    <div className="kat-qpay-qr-col">
                      <div
                        style={{
                          display: "inline-block",
                          background: "#ffffff",
                          padding: 12,
                          borderRadius: 14,
                          boxShadow: "0 10px 28px rgba(0,0,0,0.45)",
                        }}
                      >
                        {qpayInvoice.qrImage ? (
                          <img
                            src={`data:image/png;base64,${qpayInvoice.qrImage}`}
                            alt="QPay QR"
                            className="kat-qpay-qr-img"
                          />
                        ) : (
                          <div
                            className="kat-qpay-qr-img"
                            style={{
                              display: "flex",
                              alignItems: "center",
                              justifyContent: "center",
                              color: "#111",
                              fontSize: 12,
                              padding: 10,
                            }}
                          >
                            QPay QR бэлэн
                          </div>
                        )}
                      </div>

                      <div
                        style={{
                          marginTop: 10,
                          fontSize: 12,
                          color: "#3ecf8e",
                          fontWeight: 600,
                        }}
                      >
                        ● Төлмөгц{" "}
                        {isSecretPlan(selectedPlan) ? "Secret (18+)" : "VIP"} эрх
                        автоматаар идэвхжинэ
                      </div>
                      <div
                        style={{
                          fontSize: 11,
                          color: "var(--text3)",
                          marginTop: 3,
                        }}
                      >
                        Нэхэмжлэх: {qpayInvoice.senderInvoiceNo}
                      </div>
                    </div>

                    {/* Bank App Deep Links */}
                    <div className="kat-qpay-banks-col">
                      <div
                        style={{
                          fontSize: 13,
                          fontWeight: 700,
                          color: "#fff",
                          marginBottom: 10,
                        }}
                      >
                        Утасны банкны апп-аа сонгож шууд төлөх:
                      </div>

                      {Array.isArray(qpayInvoice.urls) &&
                      qpayInvoice.urls.length > 0 ? (
                        <div className="kat-qpay-bank-list">
                          {qpayInvoice.urls.map((bank, idx) => (
                            <a
                              key={bank.name || idx}
                              href={bank.link}
                              target="_blank"
                              rel="noopener noreferrer"
                              style={{
                                display: "flex",
                                alignItems: "center",
                                gap: 8,
                                padding: "8px 10px",
                                borderRadius: 9,
                                background: "var(--surface2)",
                                border: "1px solid var(--border)",
                                color: "#fff",
                                textDecoration: "none",
                                fontSize: 12,
                                fontWeight: 600,
                              }}
                            >
                              {bank.logo && (
                                <img
                                  src={bank.logo}
                                  alt={bank.name}
                                  style={{
                                    width: 22,
                                    height: 22,
                                    borderRadius: 5,
                                    objectFit: "cover",
                                    flexShrink: 0,
                                  }}
                                />
                              )}
                              <span
                                style={{
                                  overflow: "hidden",
                                  textOverflow: "ellipsis",
                                  whiteSpace: "nowrap",
                                }}
                              >
                                {bank.description || bank.name}
                              </span>
                            </a>
                          ))}
                        </div>
                      ) : (
                        <div
                          style={{
                            fontSize: 12.5,
                            color: "var(--text2)",
                            lineHeight: 1.5,
                          }}
                        >
                          Дурын банкны апп-аа нээж зүүн талын QPay QR кодыг
                          уншуулан төлнө үү.
                        </div>
                      )}

                      {qpayInvoice.shortUrl && (
                        <a
                          href={qpayInvoice.shortUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="btn btn-secondary"
                          style={{
                            marginTop: 10,
                            display: "inline-flex",
                            fontSize: 12,
                            padding: "7px 12px",
                            textDecoration: "none",
                          }}
                        >
                          🔗 QPay холбоосоор нээх
                        </a>
                      )}
                    </div>
                  </div>
                ) : (
                  <div style={{ textAlign: "center", padding: "18px 10px" }}>
                    <div
                      style={{
                        fontSize: 13.5,
                        color: "#ff9f43",
                        fontWeight: 600,
                        marginBottom: 8,
                      }}
                    >
                      ⚠️ {qpayError || "QPay нэхэмжлэх үүсгэхэд алдаа гарлаа."}
                    </div>
                    {!qpayConfigured && (
                      <div
                        style={{
                          fontSize: 12,
                          color: "var(--text3)",
                          marginBottom: 14,
                          lineHeight: 1.5,
                        }}
                      >
                        QPay Merchant API-ийн <code>QPAY_USERNAME</code>,{" "}
                        <code>QPAY_PASSWORD</code>,{" "}
                        <code>QPAY_INVOICE_CODE</code> нууц түлхүүрийг
                        Supabase-д оруулмагц QR код автоматаар гарч ирнэ.
                      </div>
                    )}
                    <div
                      style={{
                        display: "flex",
                        justifyContent: "center",
                        gap: 10,
                        flexWrap: "wrap",
                      }}
                    >
                      <button
                        type="button"
                        className="btn btn-secondary"
                        onClick={() => handleStartQpayInvoice(selectedPlan)}
                        style={{ fontSize: 12.5, padding: "8px 14px" }}
                      >
                        🔄 QPay дахин оролдох
                      </button>
                      <button
                        type="button"
                        className="btn btn-primary"
                        onClick={() => setPayMethod("bank")}
                        style={{ fontSize: 12.5, padding: "8px 14px" }}
                      >
                        🏦 Хаан Банкаар шилжүүлэх ({bankCfg.accountNumber})
                      </button>
                    </div>
                  </div>
                )}
              </div>
            ) : (
              <div
                style={{
                  background: "var(--surface)",
                  border: "1px solid var(--border)",
                  borderRadius: 10,
                  padding: "16px 18px",
                  marginBottom: 18,
                }}
              >
                <div
                  style={{
                    fontSize: 13.5,
                    fontWeight: 700,
                    color: "#fff",
                    marginBottom: 12,
                  }}
                >
                  🏦 Дансаар шилжүүлэх заавар:
                </div>

                <div
                  style={{
                    display: "grid",
                    gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))",
                    gap: 10,
                  }}
                >
                  <div className="kat-pay-box">
                    <span className="kat-pay-label">Банк</span>
                    <strong className="kat-pay-val">{bankCfg.bankName}</strong>
                  </div>

                  <div className="kat-pay-box">
                    <span className="kat-pay-label">Дансны дугаар</span>
                    <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                      <strong className="kat-pay-val">
                        {bankCfg.accountNumber}
                      </strong>
                      <button
                        type="button"
                        className="kat-copy-mini"
                        onClick={() =>
                          copyText(bankCfg.accountNumber, "account")
                        }
                      >
                        {copiedField === "account" ? "✓" : "Хуулах"}
                      </button>
                    </div>
                  </div>

                  <div className="kat-pay-box">
                    <span className="kat-pay-label">Хүлээн авагч</span>
                    <strong className="kat-pay-val">
                      {bankCfg.accountHolder}
                    </strong>
                  </div>

                  <div className="kat-pay-box">
                    <span className="kat-pay-label">Төлөх дүн</span>
                    <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                      <strong
                        className="kat-pay-val"
                        style={{ color: "var(--gold)" }}
                      >
                        {Number(selectedPlan.price).toLocaleString()}₮
                      </strong>
                      <button
                        type="button"
                        className="kat-copy-mini"
                        onClick={() => copyText(selectedPlan.price, "price")}
                      >
                        {copiedField === "price" ? "✓" : "Хуулах"}
                      </button>
                    </div>
                  </div>
                </div>

                <div
                  style={{
                    marginTop: 12,
                    padding: "12px 14px",
                    background: "rgba(245, 197, 24, 0.1)",
                    border: "1px dashed rgba(245, 197, 24, 0.45)",
                    borderRadius: 8,
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    flexWrap: "wrap",
                    gap: 10,
                  }}
                >
                  <div>
                    <div style={{ fontSize: 12, color: "var(--text2)" }}>
                      Гүйлгээний утга дээр зөвхөн өөрийн{" "}
                      <strong>Unique ID</strong> эсвэл <strong>И-мэйл</strong>
                      -ийг бичнэ үү:
                    </div>
                    <div
                      style={{
                        fontSize: 16,
                        fontWeight: 800,
                        color: "var(--gold)",
                        marginTop: 3,
                      }}
                    >
                      {profile?.unique_id || user?.email || "—"}
                    </div>
                  </div>
                  <button
                    type="button"
                    className="btn btn-secondary"
                    style={{ padding: "6px 12px", fontSize: 12 }}
                    onClick={() =>
                      copyText(profile?.unique_id || user?.email, "memo")
                    }
                  >
                    {copiedField === "memo"
                      ? "✓ Утга хуулсан"
                      : "📋 Гүйлгээний утга хуулах"}
                  </button>
                </div>

                {bankCfg.paymentNote && (
                  <div
                    style={{
                      marginTop: 10,
                      padding: "10px 14px",
                      background: "rgba(62, 207, 142, 0.08)",
                      border: "1px solid rgba(62, 207, 142, 0.3)",
                      borderRadius: 8,
                      fontSize: 12.5,
                      color: "var(--text2)",
                      lineHeight: 1.45,
                    }}
                  >
                    💡 <strong>Нэмэлт санамж:</strong> {bankCfg.paymentNote}
                  </div>
                )}
              </div>
            )}

            <div
              style={{
                display: "flex",
                gap: 10,
                flexWrap: "wrap",
                justifyContent: "space-between",
              }}
            >
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => {
                  setSelectedPlan(null);
                  setQpayInvoice(null);
                  setQpayError(null);
                  setStatusMsg(null);
                }}
              >
                ← Багц солих
              </button>

              <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
                {isAdmin && (
                  <button
                    type="button"
                    className="btn btn-secondary"
                    onClick={handleAdminInstantActivate}
                    disabled={checkingPayment}
                    style={{
                      borderColor: "rgba(62, 207, 142, 0.5)",
                      color: "#3ecf8e",
                    }}
                  >
                    ⚡ Админаар шууд идэвхжүүлэх
                  </button>
                )}

                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={handleCheckPayment}
                  disabled={checkingPayment}
                  style={{
                    background: "linear-gradient(135deg, #f5c518, #ff8c00)",
                    color: "#111",
                    fontWeight: 700,
                    border: "none",
                  }}
                >
                  {checkingPayment
                    ? "Шалгаж байна…"
                    : "🔄 Төлбөр шалгах / Эрх шинэчлэх"}
                </button>
              </div>
            </div>
          </div>
        ) : (
          <>
            {/* Plan Category Filter Pills (hidden in Hentai-only mode -> Secret only) */}
            {!hentaiOnly && hasSecretPlans && (
              <div
                style={{
                  display: "flex",
                  justifyContent: "center",
                  gap: 8,
                  marginBottom: 20,
                  flexWrap: "wrap",
                }}
              >
                <button
                  type="button"
                  onClick={() => setPlanTab("all")}
                  style={{
                    padding: "8px 16px",
                    borderRadius: 999,
                    fontSize: 12.5,
                    fontWeight: 700,
                    cursor: "pointer",
                    border:
                      planTab === "all"
                        ? "1px solid rgba(255, 255, 255, 0.5)"
                        : "1px solid var(--border)",
                    background:
                      planTab === "all"
                        ? "rgba(255, 255, 255, 0.12)"
                        : "var(--surface2)",
                    color: planTab === "all" ? "#fff" : "var(--text2)",
                  }}
                >
                  ✨ Бүгд ({standardPlans.length + secretPlans.length})
                </button>
                <button
                  type="button"
                  onClick={() => setPlanTab("standard")}
                  style={{
                    padding: "8px 16px",
                    borderRadius: 999,
                    fontSize: 12.5,
                    fontWeight: 700,
                    cursor: "pointer",
                    border:
                      planTab === "standard"
                        ? "1px solid var(--gold)"
                        : "1px solid var(--border)",
                    background:
                      planTab === "standard"
                        ? "rgba(245, 197, 24, 0.16)"
                        : "var(--surface2)",
                    color: planTab === "standard" ? "var(--gold)" : "var(--text2)",
                  }}
                >
                  👑 Энгийн VIP
                </button>
                <button
                  type="button"
                  onClick={() => setPlanTab("secret")}
                  style={{
                    padding: "8px 16px",
                    borderRadius: 999,
                    fontSize: 12.5,
                    fontWeight: 700,
                    cursor: "pointer",
                    border:
                      planTab === "secret"
                        ? "1px solid rgba(244, 63, 94, 0.8)"
                        : "1px solid var(--border)",
                    background:
                      planTab === "secret"
                        ? "rgba(244, 63, 94, 0.18)"
                        : "var(--surface2)",
                    color: planTab === "secret" ? "#fb7185" : "var(--text2)",
                    boxShadow:
                      planTab === "secret"
                        ? "0 4px 16px rgba(244, 63, 94, 0.25)"
                        : "none",
                  }}
                >
                  🔥 Secret (18+ Порн & Хентай)
                </button>
              </div>
            )}

            {/* Pricing Cards Grid */}
            {loadingPlans ? (
              <div
                style={{
                  textAlign: "center",
                  padding: "40px 0",
                  color: "var(--text3)",
                }}
              >
                Багцуудыг ачааллаж байна…
              </div>
            ) : !hentaiOnly && planTab === "all" && hasSecretPlans ? (
              <div style={{ display: "flex", flexDirection: "column", gap: 26 }}>
                {/* Standard VIP Section */}
                <div>
                  <div className="kat-vip-section-head">
                    <span className="kat-vip-section-title" style={{ color: "var(--gold)" }}>
                      👑 Энгийн VIP багцууд
                    </span>
                    <span className="kat-vip-section-sub">
                      Бүх кино, драма, анимэ & цувралууд
                    </span>
                  </div>
                  <div className="kat-vip-grid">
                    {standardPlans.map(renderPlanCard)}
                  </div>
                </div>

                {/* Secret 18+ Section */}
                <div>
                  <div className="kat-vip-section-head kat-vip-section-head--secret">
                    <span className="kat-vip-section-title" style={{ color: "#fb7185" }}>
                      🔥 Secret (18+ Порн & Хентай) багцууд
                    </span>
                    <span className="kat-vip-section-sub">
                      18+ Порн болон Хентай хэсгийн тусгай эрх
                    </span>
                  </div>
                  <div className="kat-vip-grid">
                    {secretPlans.map(renderPlanCard)}
                  </div>
                </div>
              </div>
            ) : (
              <div className="kat-vip-grid">
                {(hentaiOnly || planTab === "secret"
                  ? secretPlans
                  : standardPlans
                ).map(renderPlanCard)}
              </div>
            )}

            {/* User recent payment history */}
            {user && payments.length > 0 && (
              <div style={{ marginTop: 24 }}>
                <div
                  style={{
                    fontSize: 13,
                    fontWeight: 700,
                    color: "var(--text2)",
                    marginBottom: 8,
                  }}
                >
                  Таны сүүлийн төлбөрүүд:
                </div>
                <div
                  style={{
                    display: "flex",
                    flexDirection: "column",
                    gap: 6,
                    maxHeight: 130,
                    overflowY: "auto",
                  }}
                >
                  {payments.slice(0, 5).map((pmt) => (
                    <div
                      key={pmt.id}
                      style={{
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "space-between",
                        background: "var(--surface2)",
                        border: "1px solid var(--border)",
                        borderRadius: 8,
                        padding: "8px 12px",
                        fontSize: 12.5,
                      }}
                    >
                      <span>
                        {new Date(pmt.created_at).toLocaleDateString("mn-MN")} —{" "}
                        <strong>
                          {Number(pmt.amount || 0).toLocaleString()}₮
                        </strong>
                      </span>
                      <span
                        style={{
                          color:
                            pmt.status === "completed"
                              ? "#3ecf8e"
                              : pmt.status === "pending"
                                ? "var(--gold)"
                                : "#ff6b6b",
                          fontWeight: 600,
                        }}
                      >
                        {pmt.status === "completed"
                          ? "✓ Төлөгдсөн"
                          : pmt.status === "pending"
                            ? "⏳ Хүлээгдэж буй"
                            : "Цуцлагдсан"}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}
