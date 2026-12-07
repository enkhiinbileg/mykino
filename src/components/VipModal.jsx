import { useState, useEffect, useCallback, useRef } from "react";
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
import {
  sortQpayBankApps,
  isExternalHttpUrl,
  formatCountdownSeconds,
} from "../utils/qpayHelpers";
import { storage } from "../utils/storage";
import { getSupabase } from "../utils/supabase";
import { isHentaiOnlyMode } from "../utils/adminCatalog";

const QPAY_SESSION_CACHE_KEY = "uzverse_active_qpay_invoice_v1";
const QPAY_QR_TTL_SEC = 15 * 60; // 15 min countdown

function readCachedQpayInvoice(userId, planId, promoCode) {
  try {
    const raw = sessionStorage.getItem(QPAY_SESSION_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || !parsed.qpayInvoiceId) return null;
    if (
      parsed._userId !== userId ||
      parsed._planId !== planId ||
      (parsed._promoCode || "") !== (promoCode || "")
    ) {
      return null;
    }
    const ageMs = Date.now() - Number(parsed._createdAt || 0);
    if (ageMs < 0 || ageMs > 12 * 60 * 1000) return null;
    return parsed;
  } catch {
    return null;
  }
}

function writeCachedQpayInvoice(inv) {
  try {
    if (!inv) {
      sessionStorage.removeItem(QPAY_SESSION_CACHE_KEY);
      return;
    }
    sessionStorage.setItem(QPAY_SESSION_CACHE_KEY, JSON.stringify(inv));
  } catch {}
}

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
  onOpenSupport,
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
  const [qpaySecondsLeft, setQpaySecondsLeft] = useState(QPAY_QR_TTL_SEC);
  const [qpayCompleted, setQpayCompleted] = useState(false);
  const [checkingPendingRowId, setCheckingPendingRowId] = useState(null);
  const [promoCode, setPromoCode] = useState("");
  const [promoApplied, setPromoApplied] = useState(null);
  const [promoError, setPromoError] = useState(null);
  const [checkingPromo, setCheckingPromo] = useState(false);
  const lastQuickCheckAtRef = useRef(0);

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
    setQpayCompleted(false);
  }, [selectedPlan?.id]);

  const handlePaymentSuccess = useCallback(
    async (res, fallbackPlan = null) => {
      writeCachedQpayInvoice(null);
      setQpayInvoice(null);
      setQpayCompleted(true);
      await refreshProfile();
      if (user?.id) {
        const latestPayments = await fetchUserPayments(user.id);
        setPayments(latestPayments);
      }
      const isSecretTier =
        res?.isSecret !== undefined
          ? Boolean(res.isSecret)
          : isSecretPlan(fallbackPlan || selectedPlan);
      const tierLabel = isSecretTier ? "Secret (18+)" : "VIP";
      setStatusMsg({
        type: "success",
        text: `🎉 QPay төлбөр баталгаажлаа! Таны ${tierLabel} эрх амжилттай идэвхжлээ!`,
      });
      onToast?.(`🎉 QPay төлбөр баталгаажиж ${tierLabel} эрх идэвхжлээ!`);
    },
    [user?.id, refreshProfile, onToast, selectedPlan],
  );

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
        setQpayCompleted(false);
        writeCachedQpayInvoice(null);
      }
    } finally {
      setCheckingPromo(false);
    }
  };

  const handleStartQpayInvoice = useCallback(
    async (plan, { forceFresh = false } = {}) => {
      if (!user || !plan) return;
      if (forceFresh) {
        writeCachedQpayInvoice(null);
      }
      setCreatingQpay(true);
      setQpayError(null);
      setStatusMsg(null);
      setQpayCompleted(false);
      try {
        const res = await createQpayInvoice(plan.id, activePromoCode);
        if (res?.ok && (res.alreadyPaid || res.paid)) {
          await handlePaymentSuccess(res, plan);
          return;
        }
        if (res?.ok && res.qpayInvoiceId) {
          const nextInv = {
            ...res,
            _userId: user.id,
            _planId: plan.id,
            _promoCode: activePromoCode,
            _createdAt: Date.now(),
          };
          writeCachedQpayInvoice(nextInv);
          setQpayInvoice(nextInv);
          setQpaySecondsLeft(QPAY_QR_TTL_SEC);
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
    [user, activePromoCode, handlePaymentSuccess],
  );

  // Auto-generate (or resume cached) QPay QR when a plan is chosen under QPay tab
  useEffect(() => {
    if (!selectedPlan || !user || payMethod !== "qpay" || qpayCompleted) return;
    if (
      qpayInvoice &&
      qpayInvoice._planId === selectedPlan.id &&
      (qpayInvoice._promoCode || "") === activePromoCode
    ) {
      return;
    }

    // Resume recent active QR from sessionStorage so returning from bank app / tab reload doesn't spawn duplicate invoices
    const cached = readCachedQpayInvoice(user.id, selectedPlan.id, activePromoCode);
    if (cached) {
      const elapsedSec = Math.floor((Date.now() - Number(cached._createdAt || 0)) / 1000);
      setQpayInvoice(cached);
      setQpaySecondsLeft(Math.max(0, QPAY_QR_TTL_SEC - elapsedSec));
      setQpayConfigured(true);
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
      if (res?.ok && (res.alreadyPaid || res.paid)) {
        await handlePaymentSuccess(res, selectedPlan);
        return;
      }
      if (res?.ok && res.qpayInvoiceId) {
        const nextInv = {
          ...res,
          _userId: user.id,
          _planId: selectedPlan.id,
          _promoCode: activePromoCode,
          _createdAt: Date.now(),
        };
        writeCachedQpayInvoice(nextInv);
        setQpayInvoice(nextInv);
        setQpaySecondsLeft(QPAY_QR_TTL_SEC);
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
  }, [
    selectedPlan,
    user,
    payMethod,
    activePromoCode,
    qpayInvoice,
    qpayCompleted,
    handlePaymentSuccess,
  ]);

  // Countdown timer for active QPay QR
  useEffect(() => {
    if (!qpayInvoice?.qpayInvoiceId || payMethod !== "qpay") return;
    const tick = () => {
      const elapsedSec = Math.floor(
        (Date.now() - Number(qpayInvoice._createdAt || Date.now())) / 1000,
      );
      setQpaySecondsLeft(Math.max(0, QPAY_QR_TTL_SEC - elapsedSec));
    };
    tick();
    const id = setInterval(tick, 1000);
    return () => clearInterval(id);
  }, [qpayInvoice, payMethod]);

  // Auto-poll QPay every 4s AND immediately when returning from mobile bank app (visibilitychange / focus)
  useEffect(() => {
    if (!qpayInvoice?.qpayInvoiceId || !user || payMethod !== "qpay") return;
    let stopped = false;

    const runCheck = async (reconcile = false) => {
      if (stopped) return;
      const now = Date.now();
      if (now - lastQuickCheckAtRef.current < 1500) return;
      lastQuickCheckAtRef.current = now;

      const res = await checkQpayPayment({
        paymentId: qpayInvoice.paymentId,
        qpayInvoiceId: qpayInvoice.qpayInvoiceId,
        reconcilePending: reconcile,
      });
      if (stopped) return;
      if (res?.ok && res.paid) {
        stopped = true;
        await handlePaymentSuccess(res, selectedPlan);
      }
    };

    const timer = setInterval(() => {
      runCheck(false);
    }, 4000);

    const onReturnFromBank = () => {
      if (document.visibilityState === "hidden") return;
      runCheck(true);
    };

    document.addEventListener("visibilitychange", onReturnFromBank);
    window.addEventListener("focus", onReturnFromBank);

    return () => {
      stopped = true;
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onReturnFromBank);
      window.removeEventListener("focus", onReturnFromBank);
    };
  }, [qpayInvoice, user, payMethod, selectedPlan, handlePaymentSuccess]);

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
          await handlePaymentSuccess(qRes, selectedPlan);
          return;
        }
      } else if (payMethod === "qpay") {
        const qRes = await checkQpayPayment({ reconcilePending: true });
        if (qRes?.ok && qRes.paid) {
          await handlePaymentSuccess(qRes, selectedPlan);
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
                      setQpayCompleted(false);
                      writeCachedQpayInvoice(null);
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
                ) : qpayCompleted ? (
                  <div style={{ textAlign: "center", padding: "24px 12px" }}>
                    <div style={{ fontSize: 36, marginBottom: 8 }}>🎉</div>
                    <div
                      style={{
                        fontSize: 15,
                        fontWeight: 800,
                        color: "#3ecf8e",
                        marginBottom: 6,
                      }}
                    >
                      Төлбөр амжилттай баталгаажлаа!
                    </div>
                    <div
                      style={{
                        fontSize: 12.5,
                        color: "var(--text2)",
                        marginBottom: 14,
                      }}
                    >
                      Таны {isSecretPlan(selectedPlan) ? "Secret (18+)" : "VIP"}{" "}
                      эрх идэвхжлээ — одоо хязгааргүй үзэх боломжтой.
                    </div>
                    <button
                      type="button"
                      className="btn btn-primary"
                      onClick={onClose}
                      style={{ padding: "8px 20px", fontSize: 13 }}
                    >
                      ✓ Үзэж эхлэх
                    </button>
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
                          opacity: qpaySecondsLeft === 0 ? 0.35 : 1,
                          transition: "opacity 0.2s ease",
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

                      {qpaySecondsLeft > 0 ? (
                        <div className="kat-qpay-live-pill">
                          <span className="kat-qpay-pulse-dot" />
                          <span>
                            Төлбөр хүлээж байна •{" "}
                            {formatCountdownSeconds(qpaySecondsLeft)}
                          </span>
                        </div>
                      ) : (
                        <div style={{ marginTop: 10 }}>
                          <button
                            type="button"
                            className="btn btn-secondary"
                            onClick={() =>
                              handleStartQpayInvoice(selectedPlan, {
                                forceFresh: true,
                              })
                            }
                            style={{ fontSize: 12, padding: "6px 12px" }}
                          >
                            🔄 Шинэ QR үүсгэх
                          </button>
                        </div>
                      )}

                      <div
                        style={{
                          marginTop: 7,
                          fontSize: 11.5,
                          color: "#3ecf8e",
                          fontWeight: 600,
                        }}
                      >
                        Төлмөгц{" "}
                        {isSecretPlan(selectedPlan) ? "Secret (18+)" : "VIP"} эрх
                        автоматаар идэвхжинэ
                      </div>
                      <div
                        style={{
                          fontSize: 11,
                          color: "var(--text3)",
                          marginTop: 4,
                          display: "inline-flex",
                          alignItems: "center",
                          gap: 6,
                          flexWrap: "wrap",
                          justifyContent: "center",
                        }}
                      >
                        <span>Нэхэмжлэх: {qpayInvoice.senderInvoiceNo}</span>
                        {qpayInvoice.senderInvoiceNo && (
                          <button
                            type="button"
                            className="kat-copy-mini"
                            onClick={() =>
                              copyText(qpayInvoice.senderInvoiceNo, "inv")
                            }
                          >
                            {copiedField === "inv" ? "✓" : "Хуулах"}
                          </button>
                        )}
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
                          {sortQpayBankApps(qpayInvoice.urls).map((bank, idx) => {
                            const isHttp = isExternalHttpUrl(bank.link);
                            return (
                              <a
                                key={bank.name || idx}
                                href={bank.link}
                                target={isHttp ? "_blank" : undefined}
                                rel={isHttp ? "noopener noreferrer" : undefined}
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
                            );
                          })}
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
                    {!qpayConfigured && isAdmin && (
                      <div
                        style={{
                          fontSize: 12,
                          color: "var(--text3)",
                          marginBottom: 14,
                          lineHeight: 1.5,
                        }}
                      >
                        Админ тэмдэглэл: QPay Merchant API түлхүүрүүдийг Vercel
                        болон Supabase дээр шалгана уу.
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
                        onClick={() =>
                          handleStartQpayInvoice(selectedPlan, {
                            forceFresh: true,
                          })
                        }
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
                        {(promoApplied
                          ? promoApplied.finalAmount
                          : Number(selectedPlan.price)
                        ).toLocaleString()}₮
                      </strong>
                      <button
                        type="button"
                        className="kat-copy-mini"
                        onClick={() =>
                          copyText(
                            promoApplied
                              ? promoApplied.finalAmount
                              : selectedPlan.price,
                            "price",
                          )
                        }
                      >
                        {copiedField === "price" ? "✓" : "Хуулах"}
                      </button>
                    </div>
                    {promoApplied && promoApplied.discountAmount > 0 && (
                      <div style={{ fontSize: 11, color: "#3ecf8e", marginTop: 2 }}>
                        ✓ {promoApplied.promo?.code}: -
                        {promoApplied.discountAmount.toLocaleString()}₮ хөнгөлөгдсөн
                      </div>
                    )}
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

                {onOpenSupport && (
                  <div
                    style={{
                      marginTop: 12,
                      padding: "12px 14px",
                      background: "rgba(62, 207, 142, 0.12)",
                      border: "1px solid rgba(62, 207, 142, 0.45)",
                      borderRadius: 10,
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                      flexWrap: "wrap",
                      gap: 10,
                    }}
                  >
                    <div style={{ fontSize: 12.5, color: "#fff" }}>
                      <strong>📤 Дансаар шилжүүлэг хийсэн үү?</strong>
                      <div style={{ color: "var(--text2)", fontSize: 11.5, marginTop: 2 }}>
                        Төлбөрийн баримтын скрийншотоо илгээмэгц админ шалгаад эрхийг шууд нээнэ.
                      </div>
                    </div>
                    <button
                      type="button"
                      className="btn btn-primary"
                      onClick={() => {
                        const finalAmt = promoApplied
                          ? promoApplied.finalAmount
                          : Number(selectedPlan.price);
                        onClose?.();
                        onOpenSupport({
                          mode: "new",
                          forceNew: true,
                          category: "payment_receipt",
                          plan: selectedPlan,
                          expectedAmount: finalAmt,
                          promoCode: activePromoCode,
                          paymentMethod: "bank_transfer",
                        });
                      }}
                      style={{
                        background: "#3ecf8e",
                        color: "#0b1310",
                        fontWeight: 800,
                        border: "none",
                        fontSize: 12.5,
                        padding: "8px 14px",
                      }}
                    >
                      📤 Төлбөрийн баримт илгээх →
                    </button>
                  </div>
                )}
              </div>
            )}

            {onOpenSupport && payMethod === "qpay" && (
              <div
                style={{
                  marginBottom: 14,
                  padding: "10px 14px",
                  background: "rgba(255,255,255,0.03)",
                  border: "1px solid var(--border)",
                  borderRadius: 10,
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  flexWrap: "wrap",
                  gap: 10,
                  fontSize: 12,
                }}
              >
                <span style={{ color: "var(--text2)" }}>
                  💬 QPay төлбөр төлсөн боловч эрх нээгдээгүй эсвэл баримтаа шалгуулах уу?
                </span>
                <button
                  type="button"
                  className="btn btn-secondary"
                  style={{ fontSize: 12, padding: "6px 12px" }}
                  onClick={() => {
                    const finalAmt = promoApplied
                      ? promoApplied.finalAmount
                      : Number(selectedPlan.price);
                    onClose?.();
                    onOpenSupport({
                      mode: "new",
                      forceNew: true,
                      category: "payment_inquiry",
                      plan: selectedPlan,
                      expectedAmount: finalAmt,
                      promoCode: activePromoCode,
                      paymentMethod: "qpay",
                      relatedPaymentId: qpayInvoice?.paymentId || null,
                      qpayInvoiceId: qpayInvoice?.qpayInvoiceId || "",
                    });
                  }}
                >
                  🎧 Админаас лавлах / Баримт илгээх
                </button>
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
                          display: "inline-flex",
                          alignItems: "center",
                          gap: 8,
                          color:
                            pmt.status === "completed"
                              ? "#3ecf8e"
                              : pmt.status === "pending"
                                ? "var(--gold)"
                                : "#ff6b6b",
                          fontWeight: 600,
                        }}
                      >
                        <span>
                          {pmt.status === "completed"
                            ? "✓ Төлөгдсөн"
                            : pmt.status === "pending"
                              ? "⏳ Хүлээгдэж буй"
                              : "Хугацаа дууссан"}
                        </span>
                        {pmt.status === "pending" &&
                          String(pmt.id || "").startsWith("qpay-") && (
                            <button
                              type="button"
                              className="kat-copy-mini"
                              disabled={checkingPendingRowId === pmt.id}
                              onClick={async () => {
                                const rawPaymentId = String(pmt.id).replace(
                                  /^qpay-/,
                                  "",
                                );
                                setCheckingPendingRowId(pmt.id);
                                try {
                                  const res = await checkQpayPayment({
                                    paymentId: rawPaymentId,
                                    reconcilePending: true,
                                  });
                                  if (res?.ok && res.paid) {
                                    await handlePaymentSuccess(res);
                                  } else {
                                    onToast?.(
                                      "ℹ️ Энэ нэхэмжлэх хараахан төлөгдөөгүй байна.",
                                    );
                                  }
                                } finally {
                                  setCheckingPendingRowId(null);
                                }
                              }}
                            >
                              {checkingPendingRowId === pmt.id
                                ? "…"
                                : "🔄 Шалгах"}
                            </button>
                          )}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {onOpenSupport && (
              <div
                style={{
                  marginTop: 20,
                  padding: "12px 16px",
                  background: "var(--surface2)",
                  border: "1px solid var(--border)",
                  borderRadius: 12,
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  flexWrap: "wrap",
                  gap: 10,
                }}
              >
                <div style={{ fontSize: 12.5, color: "var(--text2)" }}>
                  🎧 <strong style={{ color: "#fff" }}>Төлбөрийн баримт илгээх</strong> эсвэл{" "}
                  төлбөр төлсөн ч эрх нээгдээгүй бол админтай шууд холбогдоно уу.
                </div>
                <button
                  type="button"
                  className="btn btn-secondary"
                  style={{ fontSize: 12.5, padding: "7px 14px", fontWeight: 700 }}
                  onClick={() => {
                    onClose?.();
                    onOpenSupport({ mode: "new", category: "payment_receipt" });
                  }}
                >
                  📤 Баримт илгээх / Админаас лавлах
                </button>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}
