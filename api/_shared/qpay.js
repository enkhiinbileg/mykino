const { createClient } = require("@supabase/supabase-js");
const { parseJsonBody } = require("./security");

const FALLBACK_PLANS = {
  "kat-plan-1m": {
    id: "kat-plan-1m",
    title: "1 Сар VIP",
    price: 6000,
    duration_value: 1,
    duration_unit: "months",
    is_nsfw: false,
  },
  "kat-plan-3m": {
    id: "kat-plan-3m",
    title: "3 Сар VIP",
    price: 15000,
    duration_value: 3,
    duration_unit: "months",
    is_nsfw: false,
  },
  "kat-plan-1y": {
    id: "kat-plan-1y",
    title: "1 Жил VIP",
    price: 50000,
    duration_value: 1,
    duration_unit: "years",
    is_nsfw: false,
  },
  "kat-secret-1m": {
    id: "kat-secret-1m",
    title: "1 Сар Secret",
    price: 9000,
    duration_value: 1,
    duration_unit: "months",
    is_nsfw: true,
  },
  "kat-secret-3m": {
    id: "kat-secret-3m",
    title: "3 Сар Secret",
    price: 22000,
    duration_value: 3,
    duration_unit: "months",
    is_nsfw: true,
  },
  "kat-secret-1y": {
    id: "kat-secret-1y",
    title: "1 Жил Secret",
    price: 70000,
    duration_value: 1,
    duration_unit: "years",
    is_nsfw: true,
  },
};

let cachedQpayToken = null;
let cachedQpayExpiry = 0;

function extractProjectRefFromUrl(url = "") {
  const m = String(url || "").match(/^https?:\/\/([a-z0-9-]+)\.supabase\.co/i);
  return m ? m[1].toLowerCase() : "";
}

function extractProjectRefFromJwt(token = "") {
  try {
    const parts = String(token || "").trim().split(".");
    if (parts.length !== 3) return "";
    const json = Buffer.from(parts[1], "base64url").toString("utf8");
    const payload = JSON.parse(json);
    return String(payload?.ref || "").toLowerCase();
  } catch {
    return "";
  }
}

function isSecretPlanMeta(plan, planId = "") {
  if (plan?.is_nsfw) return true;
  const hay = `${plan?.id || ""} ${planId || ""} ${plan?.title || ""}`.toLowerCase();
  return hay.includes("secret") || hay.includes("nsfw") || hay.includes("18+");
}

function getDurationDays(plan) {
  const val = Number(plan?.duration_value) || 1;
  if (plan?.duration_unit === "years") return val * 365;
  if (plan?.duration_unit === "months") return val * 30;
  return val;
}

function getQpayRuntimeConfig(envSource = process.env) {
  const qpayBaseUrl = String(
    envSource.QPAY_BASE_URL || "https://merchant.qpay.mn/v2",
  )
    .trim()
    .replace(/\/+$/, "");
  const qpayClientId = String(
    envSource.QPAY_CLIENT_ID || envSource.QPAY_USERNAME || "",
  ).trim();
  const qpaySecret = String(
    envSource.QPAY_CLIENT_SECRET || envSource.QPAY_PASSWORD || "",
  ).trim();
  const qpayInvoiceCode = String(envSource.QPAY_INVOICE_CODE || "").trim();

  // Prefer VITE_SUPABASE_URL so backend always matches the frontend Supabase project
  const frontendUrl = String(envSource.VITE_SUPABASE_URL || "")
    .trim()
    .replace(/\/+$/, "");
  const serverUrl = String(envSource.SUPABASE_URL || "")
    .trim()
    .replace(/\/+$/, "");
  const supabaseUrl =
    frontendUrl || serverUrl || "https://lbyvrpbvgfpffjrioppf.supabase.co";

  const supabaseAnonKey = String(
    envSource.VITE_SUPABASE_ANON_KEY ||
      envSource.SUPABASE_ANON_KEY ||
      "sb_publishable_2y9oHEzEJ1STAblWsUz_zg_VKMFI1K4",
  ).trim();
  const supabaseServiceKey = String(
    envSource.SUPABASE_SERVICE_ROLE_KEY || "",
  ).trim();

  const urlRef = extractProjectRefFromUrl(supabaseUrl);
  const serviceKeyRef = extractProjectRefFromJwt(supabaseServiceKey);
  const projectMismatch = Boolean(
    urlRef && serviceKeyRef && urlRef !== serviceKeyRef,
  );

  const configured = Boolean(
    qpayClientId && qpaySecret && qpayInvoiceCode && supabaseServiceKey,
  );

  return {
    qpayBaseUrl,
    qpayClientId,
    qpaySecret,
    qpayInvoiceCode,
    supabaseUrl,
    supabaseAnonKey,
    supabaseServiceKey,
    urlRef,
    serviceKeyRef,
    projectMismatch,
    configured,
  };
}

function formatQpayErrorMessage(data, fallback = "QPay алдаа гарлаа.") {
  if (!data) return fallback;
  if (typeof data.message === "string" && data.message.trim()) {
    return data.message.trim();
  }
  if (typeof data.error === "string" && data.error.trim()) {
    return data.error.trim();
  }
  if (data.message && typeof data.message === "object") {
    try {
      return JSON.stringify(data.message);
    } catch {}
  }
  if (data.error && typeof data.error === "object") {
    try {
      return JSON.stringify(data.error);
    } catch {}
  }
  return fallback;
}

function buildQpayCheckPayload(qpayInvoiceId) {
  return {
    object_type: "INVOICE",
    object_id: String(qpayInvoiceId || ""),
    offset: { page_number: 1, page_limit: 100 },
  };
}

async function fetchQpayPaymentCheck(cfg, token, qpayInvoiceId) {
  const checkRes = await fetch(`${cfg.qpayBaseUrl}/payment/check`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(buildQpayCheckPayload(qpayInvoiceId)),
  });
  const checkData = await checkRes.json().catch(() => ({}));
  return { ok: checkRes.ok, status: checkRes.status, data: checkData };
}

async function getQpayToken(cfg) {
  const now = Date.now();
  if (cachedQpayToken && cachedQpayExpiry > now + 30_000) {
    return cachedQpayToken;
  }
  const basic = Buffer.from(`${cfg.qpayClientId}:${cfg.qpaySecret}`).toString(
    "base64",
  );
  const res = await fetch(`${cfg.qpayBaseUrl}/auth/token`, {
    method: "POST",
    headers: {
      Authorization: `Basic ${basic}`,
      "Content-Type": "application/json",
    },
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data?.access_token) {
    throw new Error(
      data?.message || data?.error || `QPay auth failed (${res.status})`,
    );
  }
  cachedQpayToken = data.access_token;
  const expSec = Number(data.expires_in) || 3600;
  cachedQpayExpiry =
    expSec > 1_000_000_000 ? expSec * 1000 : now + expSec * 1000;
  return cachedQpayToken;
}

function evaluateQpayPaid(data, expectedAmount = 0) {
  if (!data) return { isPaid: false, qpayPaymentId: null, paidAmount: 0 };
  const required = Math.max(0, Number(expectedAmount) || 0);
  const rows = Array.isArray(data.rows) ? data.rows : [];
  let paidRow = null;
  let rowsPaidSum = 0;

  for (const r of rows) {
    const s = String(
      r?.payment_status || r?.status || r?.payment_state || "",
    ).toUpperCase();
    if (s === "PAID" || s === "SUCCESS" || s === "COMPLETED") {
      if (!paidRow) paidRow = r;
      const amt = Number(r?.payment_amount ?? r?.amount ?? 0);
      if (Number.isFinite(amt) && amt > 0) rowsPaidSum += amt;
    }
  }

  const topPaidAmount = Number(data.paid_amount ?? data.amount ?? 0) || 0;
  const effectivePaidAmount = Math.max(topPaidAmount, rowsPaidSum);
  const topStatus = String(
    data.payment_status || data.status || data.payment_state || "",
  ).toUpperCase();

  const hasPaidSignal =
    Boolean(paidRow) ||
    ["PAID", "SUCCESS", "COMPLETED"].includes(topStatus) ||
    Number(data.count || 0) > 0;

  const amountSatisfied =
    required === 0 ||
    effectivePaidAmount >= required ||
    (Boolean(paidRow) &&
      paidRow.payment_amount == null &&
      paidRow.amount == null &&
      data.paid_amount == null &&
      data.amount == null);

  return {
    isPaid: Boolean(hasPaidSignal && amountSatisfied),
    qpayPaymentId: paidRow?.payment_id ? String(paidRow.payment_id) : null,
    paidAmount: effectivePaidAmount,
  };
}

async function verifyBearerUser(cfg, authHeader = "") {
  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    return { ok: false, status: 401, error: "Нэвтрэх шаардлагатай." };
  }
  const token = authHeader.slice(7).trim();
  if (!token) {
    return { ok: false, status: 401, error: "Нэвтрэх шаардлагатай." };
  }

  // Verify token directly against Supabase Auth REST endpoint (avoids JS SDK local-session bug)
  try {
    const res = await fetch(`${cfg.supabaseUrl}/auth/v1/user`, {
      headers: {
        Authorization: `Bearer ${token}`,
        apikey: cfg.supabaseAnonKey || cfg.supabaseServiceKey,
      },
    });
    if (!res.ok) {
      return {
        ok: false,
        status: 401,
        error: "Нэвтрэлтийн хугацаа дууссан байна. Гарч дахин нэвтэрнэ үү.",
      };
    }
    const user = await res.json();
    if (!user?.id) {
      return {
        ok: false,
        status: 401,
        error: "Хэрэглэгчийн эрх баталгаажсангүй.",
      };
    }
    return { ok: true, user };
  } catch (err) {
    return {
      ok: false,
      status: 502,
      error: err?.message || "Auth сервертэй холбогдож чадсангүй.",
    };
  }
}

function createAdminSupabase(cfg) {
  return createClient(cfg.supabaseUrl, cfg.supabaseServiceKey, {
    auth: {
      autoRefreshToken: false,
      persistSession: false,
    },
  });
}

async function resolvePlan(adminDb, planId) {
  const { data } = await adminDb
    .from("streambert_pricing_plans")
    .select("*")
    .eq("id", planId)
    .maybeSingle();
  if (data) return data;
  if (FALLBACK_PLANS[planId]) return FALLBACK_PLANS[planId];
  return null;
}

async function fulfillPayment(adminDb, payment, qpayPaymentId = null) {
  const plan = await resolvePlan(adminDb, String(payment.plan_id || ""));
  const isSecret = isSecretPlanMeta(plan, String(payment.plan_id || ""));
  let durationDays = plan ? getDurationDays(plan) : 30;
  const planTitle =
    plan?.title || `${durationDays} хоног ${isSecret ? "Secret" : "VIP"}`;

  if (payment.promo_code) {
    const { data: promoRow } = await adminDb
      .from("streambert_promo_codes")
      .select("bonus_days")
      .eq("code", payment.promo_code)
      .maybeSingle();
    if (promoRow?.bonus_days) {
      durationDays += Number(promoRow.bonus_days) || 0;
    }
  }

  // Prefer atomic PostgreSQL transaction RPC when deployed
  try {
    const { data: rpcData, error: rpcErr } = await adminDb.rpc(
      "fulfill_vip_payment",
      {
        p_payment_id: payment.id,
        p_qpay_payment_id: qpayPaymentId,
        p_duration_days: durationDays,
        p_plan_title: planTitle,
        p_is_secret: isSecret,
      },
    );
    if (!rpcErr && rpcData) {
      return { ...rpcData, isSecret };
    }
  } catch {}

  const { data: claimed, error: claimErr } = await adminDb
    .from("payments")
    .update({
      status: "completed",
      qpay_payment_id: qpayPaymentId || payment.qpay_payment_id || null,
      updated_at: new Date().toISOString(),
    })
    .eq("id", payment.id)
    .eq("status", "pending")
    .select("id")
    .maybeSingle();

  if (claimErr || !claimed) {
    const { data: prof } = await adminDb
      .from("streambert_profiles")
      .select("vip_expiration, secret_vip_expiration")
      .eq("id", payment.user_id)
      .maybeSingle();
    return {
      granted: false,
      isSecret,
      newExpiration: isSecret
        ? prof?.secret_vip_expiration || null
        : prof?.vip_expiration || null,
    };
  }

  const { data: prof } = await adminDb
    .from("streambert_profiles")
    .select("*")
    .eq("id", payment.user_id)
    .maybeSingle();

  const currentExp = isSecret
    ? prof?.secret_vip_expiration
    : prof?.vip_expiration;
  const currentlyActive = isSecret
    ? Boolean(prof?.is_secret_vip)
    : Boolean(prof?.is_vip);
  const baseDate =
    currentlyActive &&
    currentExp &&
    new Date(currentExp).getTime() > Date.now()
      ? new Date(currentExp)
      : new Date();
  const newExp = new Date(
    baseDate.getTime() + durationDays * 24 * 60 * 60 * 1000,
  ).toISOString();

  const profilePatch = isSecret
    ? {
        is_secret_vip: true,
        secret_vip_expiration: newExp,
        updated_at: new Date().toISOString(),
      }
    : {
        is_vip: true,
        vip_expiration: newExp,
        updated_at: new Date().toISOString(),
      };

  const { error: profErr } = await adminDb
    .from("streambert_profiles")
    .update(profilePatch)
    .eq("id", payment.user_id);

  if (profErr) {
    await adminDb
      .from("payments")
      .update({ status: "pending", updated_at: new Date().toISOString() })
      .eq("id", payment.id);
    throw new Error(
      `${isSecret ? "Secret" : "VIP"} эрх идэвхжүүлэхэд алдаа гарлаа: ${profErr.message}`,
    );
  }

  try {
    await adminDb.from("streambert_vip_grants").insert({
      user_id: payment.user_id,
      granted_by: payment.user_id,
      package_type: `${planTitle} (QPay)`,
      price: Number(payment.amount) || 0,
      duration_days: durationDays,
    });
  } catch {}

  if (payment.promo_code) {
    try {
      const { data: promo } = await adminDb
        .from("streambert_promo_codes")
        .select("used_count")
        .eq("code", payment.promo_code)
        .maybeSingle();
      if (promo) {
        await adminDb
          .from("streambert_promo_codes")
          .update({ used_count: Number(promo.used_count || 0) + 1 })
          .eq("code", payment.promo_code);
      }
    } catch {}
  }

  return { granted: true, isSecret, newExpiration: newExp, planTitle };
}

function buildCallbackUrl(req, cfg, senderInvoiceNo) {
  const host = String(req?.headers?.host || "").trim();
  const isPublicHost =
    host && !/^localhost(?::|$)|^127\.0\.0\.1(?::|$)/i.test(host);
  if (isPublicHost) {
    const proto = String(req?.headers?.["x-forwarded-proto"] || "https")
      .split(",")[0]
      .trim();
    return `${proto}://${host}/api/qpay/callback?invoice_no=${encodeURIComponent(senderInvoiceNo)}`;
  }
  return `${cfg.supabaseUrl}/functions/v1/qpay?action=callback&invoice_no=${encodeURIComponent(senderInvoiceNo)}`;
}

async function handleQpayStatus(req, res, envSource = process.env) {
  const cfg = getQpayRuntimeConfig(envSource);
  return res.status(200).json({
    ok: true,
    configured: cfg.configured && !cfg.projectMismatch,
    projectMismatch: cfg.projectMismatch,
    mode: "api",
  });
}

async function handleQpayCreate(req, res, envSource = process.env) {
  if (req.method !== "POST") {
    return res.status(405).json({ ok: false, error: "Method not allowed" });
  }
  const cfg = getQpayRuntimeConfig(envSource);
  if (!cfg.configured) {
    return res.status(400).json({
      ok: false,
      notConfigured: true,
      error:
        "QPay тохиргоо дутуу байна (QPAY_CLIENT_ID, QPAY_CLIENT_SECRET, QPAY_INVOICE_CODE, SUPABASE_SERVICE_ROLE_KEY).",
    });
  }
  if (cfg.projectMismatch) {
    return res.status(500).json({
      ok: false,
      error: `SUPABASE_SERVICE_ROLE_KEY нь хуучин төсөл (${cfg.serviceKeyRef}) дээр байна. Шинэ Supabase төслийн (${cfg.urlRef}) service_role түлхүүрийг .env.local болон Vercel дээр шинэчилнэ үү.`,
    });
  }

  const auth = await verifyBearerUser(cfg, String(req.headers.authorization || ""));
  if (!auth.ok) {
    return res.status(auth.status).json({ ok: false, error: auth.error });
  }
  const user = auth.user;

  try {
    const body = parseJsonBody(req);
    const planId = String(body.planId || "");
    if (!planId) {
      return res.status(400).json({ ok: false, error: "Багц сонгоно уу." });
    }

    const adminDb = createAdminSupabase(cfg);
    const plan = await resolvePlan(adminDb, planId);
    if (!plan) {
      return res.status(404).json({ ok: false, error: "Сонгосон багц олдсонгүй." });
    }

    const { data: profile } = await adminDb
      .from("streambert_profiles")
      .select("id, unique_id, email, full_name")
      .eq("id", user.id)
      .maybeSingle();

    let amount = Number(plan.price);
    let appliedPromoCode = null;
    const rawPromo = String(body.promoCode || "").trim().toUpperCase();

    if (rawPromo) {
      const { data: promo } = await adminDb
        .from("streambert_promo_codes")
        .select("*")
        .eq("code", rawPromo)
        .eq("is_active", true)
        .maybeSingle();
      if (!promo) {
        return res
          .status(400)
          .json({ ok: false, error: "Промо код буруу эсвэл идэвхгүй байна." });
      }
      if (promo.expires_at && new Date(promo.expires_at).getTime() <= Date.now()) {
        return res
          .status(400)
          .json({ ok: false, error: "Промо кодын хугацаа дууссан байна." });
      }
      if (
        promo.max_uses != null &&
        Number(promo.used_count || 0) >= Number(promo.max_uses)
      ) {
        return res
          .status(400)
          .json({ ok: false, error: "Промо кодын ашиглах хязгаар дууссан байна." });
      }
      const pct = Math.min(95, Math.max(0, Number(promo.discount_percent) || 0));
      const fixedOff = Math.max(0, Math.round(Number(promo.discount_amount) || 0));
      const discounted =
        pct > 0 ? Math.round((amount * (100 - pct)) / 100) : amount - fixedOff;
      amount = Math.max(100, discounted);
      appliedPromoCode = rawPromo;
    }

    const senderInvoiceNo = `KAT-${Date.now()}-${Math.random()
      .toString(36)
      .slice(2, 8)
      .toUpperCase()}`;
    const callbackUrl = buildCallbackUrl(req, cfg, senderInvoiceNo);

    const token = await getQpayToken(cfg);
    const qpayRes = await fetch(`${cfg.qpayBaseUrl}/invoice`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        invoice_code: cfg.qpayInvoiceCode,
        sender_invoice_no: senderInvoiceNo,
        invoice_receiver_code: "terminal",
        invoice_description: `UZVERSE ${plan.title} (${profile?.unique_id || user.email || user.id})`,
        amount,
        callback_url: callbackUrl,
      }),
    });

    const qpayData = await qpayRes.json().catch(() => ({}));
    if (!qpayRes.ok || !qpayData?.invoice_id) {
      return res.status(400).json({
        ok: false,
        error:
          qpayData?.message ||
          qpayData?.error ||
          `QPay нэхэмжлэх үүсгэхэд алдаа гарлаа (${qpayRes.status})`,
      });
    }

    const { data: paymentRow, error: insErr } = await adminDb
      .from("payments")
      .insert({
        user_id: user.id,
        plan_id: String(plan.id),
        amount,
        promo_code: appliedPromoCode,
        qpay_invoice_id: String(qpayData.invoice_id),
        status: "pending",
        transaction_id: senderInvoiceNo,
        access_type: "katdrama_vip",
      })
      .select("*")
      .single();

    if (insErr) {
      const msg = String(insErr.message || "");
      if (
        insErr.code === "PGRST205" ||
        insErr.code === "42P01" ||
        /public\.payments|relation "payments"/i.test(msg)
      ) {
        return res.status(500).json({
          ok: false,
          error:
            "Supabase дээр 'payments' хүснэгт үүсээгүй байна. supabase/migrations/003_secret_vip_tier.sql файлыг Supabase SQL Editor дээр Run хийнэ үү.",
        });
      }
      return res.status(500).json({ ok: false, error: msg });
    }

    return res.status(200).json({
      ok: true,
      paymentId: paymentRow.id,
      qpayInvoiceId: qpayData.invoice_id,
      senderInvoiceNo,
      qrText: qpayData.qr_text || "",
      qrImage: qpayData.qr_image || "",
      shortUrl: qpayData.qPay_shortUrl || qpayData.qpay_short_url || "",
      urls: Array.isArray(qpayData.urls) ? qpayData.urls : [],
      amount,
      planTitle: plan.title,
      isSecret: isSecretPlanMeta(plan, String(plan.id)),
      durationDays: getDurationDays(plan),
    });
  } catch (err) {
    return res
      .status(500)
      .json({ ok: false, error: err?.message || "QPay нэхэмжлэх үүсгэхэд алдаа гарлаа." });
  }
}

async function handleQpayCheck(req, res, envSource = process.env) {
  if (req.method !== "POST") {
    return res.status(405).json({ ok: false, error: "Method not allowed" });
  }
  const cfg = getQpayRuntimeConfig(envSource);
  if (!cfg.configured) {
    return res.status(400).json({
      ok: false,
      notConfigured: true,
      error: "QPay түлхүүрүүд тохируулагдаагүй байна.",
    });
  }
  if (cfg.projectMismatch) {
    return res.status(500).json({
      ok: false,
      error: `SUPABASE_SERVICE_ROLE_KEY нь хуучин төсөл (${cfg.serviceKeyRef}) дээр байна. Шинэ Supabase төслийн (${cfg.urlRef}) service_role түлхүүрийг шинэчилнэ үү.`,
    });
  }

  const auth = await verifyBearerUser(cfg, String(req.headers.authorization || ""));
  if (!auth.ok) {
    return res.status(auth.status).json({ ok: false, error: auth.error });
  }
  const user = auth.user;

  try {
    const body = parseJsonBody(req);
    const paymentId = String(body.paymentId || "");
    const qpayInvoiceId = String(body.qpayInvoiceId || "");
    const reconcilePending = Boolean(body.reconcilePending);
    if (!paymentId && !qpayInvoiceId && !reconcilePending) {
      return res
        .status(400)
        .json({ ok: false, error: "Төлбөрийн мэдээлэл дутуу байна." });
    }

    const adminDb = createAdminSupabase(cfg);

    const reconcileRecentPending = async (excludePaymentId = null, existingToken = null) => {
      const cutoffIso = new Date(Date.now() - 48 * 60 * 60 * 1000).toISOString();
      const { data: pendingRows } = await adminDb
        .from("payments")
        .select("*")
        .eq("user_id", user.id)
        .eq("access_type", "katdrama_vip")
        .eq("status", "pending")
        .gte("created_at", cutoffIso)
        .order("created_at", { ascending: false })
        .limit(6);

      const candidates = (pendingRows || []).filter(
        (row) => row.qpay_invoice_id && row.id !== excludePaymentId,
      );
      if (candidates.length === 0) return null;

      const token = existingToken || (await getQpayToken(cfg));
      for (const row of candidates) {
        const check = await fetchQpayPaymentCheck(cfg, token, row.qpay_invoice_id);
        if (!check.ok) continue;
        const st = evaluateQpayPaid(check.data, Number(row.amount));
        if (st.isPaid) {
          const result = await fulfillPayment(adminDb, row, st.qpayPaymentId);
          return {
            ok: true,
            paid: true,
            reconciled: true,
            isSecret: Boolean(result.isSecret),
            newExpiration: result.newExpiration,
            planTitle: result.planTitle,
          };
        }
      }
      return null;
    };

    if (!paymentId && !qpayInvoiceId && reconcilePending) {
      const reconciled = await reconcileRecentPending(null, null);
      if (reconciled) {
        return res.status(200).json(reconciled);
      }
      return res.status(200).json({ ok: true, paid: false });
    }

    let q = adminDb
      .from("payments")
      .select("*")
      .eq("user_id", user.id)
      .eq("access_type", "katdrama_vip");
    if (paymentId) q = q.eq("id", paymentId);
    else q = q.eq("qpay_invoice_id", qpayInvoiceId);

    const { data: payment } = await q.maybeSingle();
    if (!payment) {
      return res.status(404).json({ ok: false, error: "Нэхэмжлэх олдсонгүй." });
    }

    if (payment.status === "completed") {
      const completedPlan = await resolvePlan(adminDb, String(payment.plan_id || ""));
      const completedIsSecret = isSecretPlanMeta(
        completedPlan,
        String(payment.plan_id || ""),
      );
      const { data: prof } = await adminDb
        .from("streambert_profiles")
        .select("vip_expiration, secret_vip_expiration")
        .eq("id", user.id)
        .maybeSingle();
      return res.status(200).json({
        ok: true,
        paid: true,
        alreadyCompleted: true,
        isSecret: completedIsSecret,
        newExpiration: completedIsSecret
          ? prof?.secret_vip_expiration || null
          : prof?.vip_expiration || null,
      });
    }

    if (!payment.qpay_invoice_id) {
      return res.status(200).json({ ok: true, paid: false });
    }

    const token = await getQpayToken(cfg);
    const check = await fetchQpayPaymentCheck(cfg, token, payment.qpay_invoice_id);
    if (!check.ok) {
      const errMsg = formatQpayErrorMessage(
        check.data,
        `QPay шалгах алдаа (${check.status})`,
      );
      console.error("[QPay check] QPay API error:", check.status, errMsg);
      return res.status(400).json({ ok: false, error: errMsg });
    }

    const st = evaluateQpayPaid(check.data, Number(payment.amount));
    if (!st.isPaid) {
      // Also check if user paid an earlier recent pending invoice (e.g. regenerated QR after paying)
      if (reconcilePending) {
        const reconciled = await reconcileRecentPending(payment.id, token);
        if (reconciled) {
          return res.status(200).json(reconciled);
        }
      }
      return res.status(200).json({
        ok: true,
        paid: false,
        paidAmount: st.paidAmount,
      });
    }

    const result = await fulfillPayment(adminDb, payment, st.qpayPaymentId);
    return res.status(200).json({
      ok: true,
      paid: true,
      isSecret: Boolean(result.isSecret),
      newExpiration: result.newExpiration,
      planTitle: result.planTitle,
    });
  } catch (err) {
    console.error("[QPay check] Unexpected error:", err);
    return res
      .status(500)
      .json({ ok: false, error: err?.message || "QPay шалгахад алдаа гарлаа." });
  }
}

async function handleQpayCallback(req, res, envSource = process.env) {
  const cfg = getQpayRuntimeConfig(envSource);
  const url = new URL(req.url || "/", "http://localhost");
  const invoiceNo =
    url.searchParams.get("invoice_no") ||
    url.searchParams.get("sender_invoice_no") ||
    "";

  if (!invoiceNo || !cfg.configured || cfg.projectMismatch) {
    return res.status(200).send("SUCCESS");
  }

  try {
    const adminDb = createAdminSupabase(cfg);
    const { data: payment } = await adminDb
      .from("payments")
      .select("*")
      .eq("transaction_id", invoiceNo)
      .eq("access_type", "katdrama_vip")
      .maybeSingle();

    if (payment && payment.status === "pending" && payment.qpay_invoice_id) {
      const token = await getQpayToken(cfg);
      const check = await fetchQpayPaymentCheck(cfg, token, payment.qpay_invoice_id);
      if (check.ok) {
        const st = evaluateQpayPaid(check.data, Number(payment.amount));
        if (st.isPaid) {
          await fulfillPayment(adminDb, payment, st.qpayPaymentId);
        }
      } else {
        console.error(
          "[QPay callback] QPay check failed:",
          invoiceNo,
          check.status,
          formatQpayErrorMessage(check.data),
        );
      }
    }
  } catch (err) {
    console.error("[QPay callback] Error:", invoiceNo, err);
  }

  return res.status(200).send("SUCCESS");
}

module.exports = {
  FALLBACK_PLANS,
  buildQpayCheckPayload,
  evaluateQpayPaid,
  fulfillPayment,
  getQpayRuntimeConfig,
  handleQpayStatus,
  handleQpayCreate,
  handleQpayCheck,
  handleQpayCallback,
};
