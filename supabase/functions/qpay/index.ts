import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
};

const FALLBACK_PLANS: Record<
  string,
  {
    id: string;
    title: string;
    price: number;
    duration_value: number;
    duration_unit: string;
    is_nsfw?: boolean;
  }
> = {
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

function isSecretPlanMeta(
  plan: { id?: string; title?: string; is_nsfw?: boolean } | null,
  planId = "",
) {
  if (plan?.is_nsfw) return true;
  const hay = `${plan?.id || ""} ${planId || ""} ${plan?.title || ""}`.toLowerCase();
  return hay.includes("secret") || hay.includes("nsfw") || hay.includes("18+");
}

let cachedQpayToken: string | null = null;
let cachedQpayExpiry = 0;

function jsonResponse(body: Record<string, unknown>, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

function getDurationDays(plan: {
  duration_value?: number | null;
  duration_unit?: string | null;
}) {
  const val = Number(plan?.duration_value) || 1;
  if (plan?.duration_unit === "years") return val * 365;
  if (plan?.duration_unit === "months") return val * 30;
  return val;
}

function getQpayConfig() {
  const username = (
    Deno.env.get("QPAY_CLIENT_ID") ||
    Deno.env.get("QPAY_USERNAME") ||
    ""
  ).trim();
  const password = (
    Deno.env.get("QPAY_CLIENT_SECRET") ||
    Deno.env.get("QPAY_PASSWORD") ||
    ""
  ).trim();
  const invoiceCode = (Deno.env.get("QPAY_INVOICE_CODE") || "").trim();
  const baseUrl = (
    Deno.env.get("QPAY_BASE_URL") || "https://merchant.qpay.mn/v2"
  )
    .trim()
    .replace(/\/+$/, "");

  return {
    username,
    password,
    invoiceCode,
    baseUrl,
    configured: Boolean(username && password && invoiceCode),
  };
}

async function getQpayToken(
  cfg: ReturnType<typeof getQpayConfig>,
  forceRefresh = false,
) {
  const now = Date.now();
  if (!forceRefresh && cachedQpayToken && cachedQpayExpiry > now + 30_000) {
    return cachedQpayToken;
  }

  const basic = btoa(`${cfg.username}:${cfg.password}`);
  const res = await fetch(`${cfg.baseUrl}/auth/token`, {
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
  cachedQpayToken = data.access_token as string;
  const expiresSec = Number(data?.expires_in) || 3600;
  // QPay sometimes returns unix epoch or duration seconds
  cachedQpayExpiry =
    expiresSec > 1_000_000_000 ? expiresSec * 1000 : now + expiresSec * 1000;
  return cachedQpayToken;
}

function isQpayDataPaid(
  data: Record<string, unknown>,
  expectedAmount: number,
) {
  if (!data) return { isPaid: false, qpayPaymentId: null, paidAmount: 0 };
  const required = Math.max(0, Number(expectedAmount) || 0);
  const rows = Array.isArray(data.rows) ? data.rows : [];
  let paidRow: Record<string, unknown> | undefined;
  let rowsPaidSum = 0;

  for (const r of rows as Record<string, unknown>[]) {
    const s = String(
      r?.payment_status || r?.status || r?.payment_state || "",
    ).toUpperCase();
    if (s === "PAID" || s === "SUCCESS" || s === "COMPLETED") {
      if (!paidRow) paidRow = r;
      const rowAmt = Number(r?.payment_amount ?? r?.amount ?? 0);
      if (Number.isFinite(rowAmt) && rowAmt > 0) rowsPaidSum += rowAmt;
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

async function checkQpayInvoiceStatus(
  cfg: ReturnType<typeof getQpayConfig>,
  token: string,
  qpayInvoiceId: string,
  expectedAmount: number,
) {
  const doCheck = (authToken: string) =>
    fetch(`${cfg.baseUrl}/payment/check`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${authToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        object_type: "INVOICE",
        object_id: qpayInvoiceId,
        offset: { page_number: 1, page_limit: 100 },
      }),
    });

  let res = await doCheck(token);
  if (res.status === 401) {
    cachedQpayToken = null;
    cachedQpayExpiry = 0;
    const freshToken = await getQpayToken(cfg, true);
    res = await doCheck(freshToken);
  }

  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) {
    const msg =
      typeof data?.message === "string"
        ? data.message
        : data?.message
          ? JSON.stringify(data.message)
          : `QPay check failed (${res.status})`;
    throw new Error(msg);
  }

  const status = isQpayDataPaid(data, expectedAmount);
  return {
    isPaid: status.isPaid,
    qpayPaymentId: status.qpayPaymentId,
    paidAmount: Number(data?.paid_amount || 0),
    raw: data,
  };
}

async function resolvePlan(
  adminDb: ReturnType<typeof createClient>,
  planId: string,
) {
  const { data } = await adminDb
    .from("streambert_pricing_plans")
    .select("*")
    .eq("id", planId)
    .maybeSingle();
  if (data) return data;
  if (FALLBACK_PLANS[planId]) {
    return FALLBACK_PLANS[planId];
  }
  return null;
}

async function fulfillKatdramaPayment(
  adminDb: ReturnType<typeof createClient>,
  payment: {
    id: string;
    user_id: string;
    plan_id: string;
    amount: number;
    status: string;
    promo_code?: string | null;
  },
  qpayPaymentId: string | null = null,
) {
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
      return rpcData as {
        granted: boolean;
        newExpiration?: string | null;
        planTitle?: string;
        isSecret?: boolean;
      };
    }
  } catch {}

  const { data: claimed, error: claimErr } = await adminDb
    .from("payments")
    .update({
      status: "completed",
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
      newExpiration: isSecret
        ? prof?.secret_vip_expiration || null
        : prof?.vip_expiration || null,
      isSecret,
    };
  }

  const { data: profile } = await adminDb
    .from("streambert_profiles")
    .select("id, is_vip, vip_expiration, is_secret_vip, secret_vip_expiration")
    .eq("id", payment.user_id)
    .maybeSingle();

  const currentExp = isSecret
    ? profile?.secret_vip_expiration
    : profile?.vip_expiration;
  const currentlyActive = isSecret
    ? Boolean(profile?.is_secret_vip)
    : Boolean(profile?.is_vip);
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
    // Roll back payment claim so user isn't marked completed without entitlement
    await adminDb
      .from("payments")
      .update({ status: "pending", updated_at: new Date().toISOString() })
      .eq("id", payment.id);
    throw new Error(
      `${isSecret ? "Secret" : "VIP"} эрх идэвхжүүлэхэд алдаа гарлаа: ${profErr.message}`,
    );
  }

  await adminDb.from("streambert_vip_grants").insert({
    user_id: payment.user_id,
    granted_by: payment.user_id,
    package_type: `${planTitle} (QPay)`,
    price: Number(payment.amount) || 0,
    duration_days: durationDays,
  });

  if (payment.promo_code) {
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
  }

  return { granted: true, newExpiration: newExp, planTitle, isSecret };
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
  const supabaseAnonKey = Deno.env.get("SUPABASE_ANON_KEY")!;
  const supabaseServiceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
  const adminDb = createClient(supabaseUrl, supabaseServiceKey);
  const qpayCfg = getQpayConfig();

  const url = new URL(req.url);
  const queryAction = url.searchParams.get("action");

  if (queryAction === "callback") {
    const invoiceNo =
      url.searchParams.get("invoice_no") ||
      url.searchParams.get("sender_invoice_no") ||
      "";
    if (!invoiceNo || !qpayCfg.configured) {
      return new Response("SUCCESS", { status: 200, headers: corsHeaders });
    }

    try {
      const { data: payment } = await adminDb
        .from("payments")
        .select("*")
        .eq("transaction_id", invoiceNo)
        .eq("access_type", "katdrama_vip")
        .maybeSingle();

      if (payment && payment.status === "pending" && payment.qpay_invoice_id) {
        const token = await getQpayToken(qpayCfg);
        const status = await checkQpayInvoiceStatus(
          qpayCfg,
          token,
          payment.qpay_invoice_id,
          Number(payment.amount),
        );
        if (status.isPaid) {
          await fulfillKatdramaPayment(adminDb, payment, status.qpayPaymentId);
        }
      }
    } catch (err) {
      console.error("QPay callback error:", err);
    }

    return new Response("SUCCESS", { status: 200, headers: corsHeaders });
  }

  let body: Record<string, unknown> = {};
  if (req.method === "POST") {
    body = await req.json().catch(() => ({}));
  }

  const action = String(body.action || queryAction || "");

  if (action === "status") {
    return jsonResponse({
      ok: true,
      configured: qpayCfg.configured,
    });
  }

  const authHeader = req.headers.get("Authorization") || "";
  if (!authHeader.startsWith("Bearer ")) {
    return jsonResponse({ ok: false, error: "Нэвтрэх шаардлагатай." }, 401);
  }
  const jwt = authHeader.slice(7).trim();
  if (!jwt) {
    return jsonResponse({ ok: false, error: "Нэвтрэх шаардлагатай." }, 401);
  }

  const {
    data: { user },
    error: authErr,
  } = await adminDb.auth.getUser(jwt);

  if (authErr || !user) {
    return jsonResponse(
      { ok: false, error: "Нэвтрэлтийн хугацаа дууссан байна. Дахин нэвтэрнэ үү." },
      401,
    );
  }

  if (!qpayCfg.configured) {
    return jsonResponse(
      {
        ok: false,
        notConfigured: true,
        error:
          "QPay Merchant API түлхүүрүүд (QPAY_CLIENT_ID, QPAY_CLIENT_SECRET, QPAY_INVOICE_CODE) Supabase дээр тохируулагдаагүй байна.",
      },
      400,
    );
  }

  if (action === "create_invoice") {
    const planId = String(body.planId || "");
    if (!planId) {
      return jsonResponse({ ok: false, error: "VIP багц сонгоно уу." }, 400);
    }

    const plan = await resolvePlan(adminDb, planId);
    if (!plan) {
      return jsonResponse(
        { ok: false, error: "Сонгосон багц олдсонгүй." },
        404,
      );
    }

    const { data: profile } = await adminDb
      .from("streambert_profiles")
      .select("id, unique_id, email, full_name")
      .eq("id", user.id)
      .maybeSingle();

    const senderInvoiceNo = `KAT-${Date.now()}-${Math.random()
      .toString(36)
      .slice(2, 8)
      .toUpperCase()}`;
    let amount = Number(plan.price);
    let appliedPromoCode: string | null = null;
    const rawPromo = String(body.promoCode || "").trim().toUpperCase();

    if (rawPromo) {
      const { data: promo } = await adminDb
        .from("streambert_promo_codes")
        .select("*")
        .eq("code", rawPromo)
        .eq("is_active", true)
        .maybeSingle();
      if (!promo) {
        return jsonResponse({ ok: false, error: "Промо код буруу эсвэл идэвхгүй байна." }, 400);
      }
      if (promo.expires_at && new Date(promo.expires_at).getTime() <= Date.now()) {
        return jsonResponse({ ok: false, error: "Промо кодын хугацаа дууссан байна." }, 400);
      }
      if (promo.max_uses != null && Number(promo.used_count || 0) >= Number(promo.max_uses)) {
        return jsonResponse({ ok: false, error: "Промо кодын ашиглах лимит дууссан байна." }, 400);
      }
      const pct = Math.min(95, Math.max(0, Number(promo.discount_percent) || 0));
      const fixedOff = Math.max(0, Math.round(Number(promo.discount_amount) || 0));
      const discounted =
        pct > 0 ? Math.round((amount * (100 - pct)) / 100) : amount - fixedOff;
      amount = Math.max(100, discounted);
      appliedPromoCode = rawPromo;
    }

    const callbackUrl = `${supabaseUrl}/functions/v1/qpay?action=callback&invoice_no=${encodeURIComponent(
      senderInvoiceNo,
    )}`;

    try {
      const token = await getQpayToken(qpayCfg);
      const qpayRes = await fetch(`${qpayCfg.baseUrl}/invoice`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          invoice_code: qpayCfg.invoiceCode,
          sender_invoice_no: senderInvoiceNo,
          invoice_receiver_code: "terminal",
          invoice_description: `UZVERSE ${plan.title} (${profile?.unique_id || user.email || user.id})`,
          amount,
          callback_url: callbackUrl,
        }),
      });

      const qpayData = await qpayRes.json().catch(() => ({}));
      if (!qpayRes.ok || !qpayData?.invoice_id) {
        return jsonResponse(
          {
            ok: false,
            error:
              qpayData?.message ||
              qpayData?.error ||
              `QPay нэхэмжлэх үүсгэхэд алдаа гарлаа (${qpayRes.status})`,
          },
          400,
        );
      }

      const { data: paymentRow, error: insertErr } = await adminDb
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

      if (insertErr) {
        return jsonResponse({ ok: false, error: insertErr.message }, 500);
      }

      return jsonResponse({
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
        durationDays: getDurationDays(plan),
      });
    } catch (err) {
      return jsonResponse(
        {
          ok: false,
          error: err instanceof Error ? err.message : "QPay холболтын алдаа.",
        },
        500,
      );
    }
  }

  if (action === "check_payment") {
    const paymentId = String(body.paymentId || "");
    const qpayInvoiceId = String(body.qpayInvoiceId || "");
    const reconcilePending = Boolean(body.reconcilePending);

    if (!paymentId && !qpayInvoiceId && !reconcilePending) {
      return jsonResponse(
        { ok: false, error: "Төлбөрийн мэдээлэл дутуу байна." },
        400,
      );
    }

    const reconcileRecentPending = async (
      excludePaymentId: string | null = null,
      existingToken: string | null = null,
    ) => {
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

      const token = existingToken || (await getQpayToken(qpayCfg));
      for (const row of candidates) {
        try {
          const st = await checkQpayInvoiceStatus(
            qpayCfg,
            token,
            row.qpay_invoice_id,
            Number(row.amount),
          );
          if (st.isPaid) {
            const result = await fulfillKatdramaPayment(
              adminDb,
              row,
              st.qpayPaymentId,
            );
            return {
              ok: true,
              paid: true,
              reconciled: true,
              isSecret: Boolean(result.isSecret),
              newExpiration: result.newExpiration,
              planTitle: result.planTitle,
            };
          }
        } catch {}
      }
      return null;
    };

    if (!paymentId && !qpayInvoiceId && reconcilePending) {
      try {
        const reconciled = await reconcileRecentPending(null, null);
        if (reconciled) return jsonResponse(reconciled);
        return jsonResponse({ ok: true, paid: false });
      } catch (err) {
        return jsonResponse(
          {
            ok: false,
            error:
              err instanceof Error
                ? err.message
                : "QPay төлбөр шалгахад алдаа гарлаа.",
          },
          500,
        );
      }
    }

    let query = adminDb
      .from("payments")
      .select("*")
      .eq("user_id", user.id)
      .eq("access_type", "katdrama_vip");

    if (paymentId) {
      query = query.eq("id", paymentId);
    } else {
      query = query.eq("qpay_invoice_id", qpayInvoiceId);
    }

    const { data: payment, error: fetchErr } = await query.maybeSingle();
    if (fetchErr || !payment) {
      return jsonResponse({ ok: false, error: "Нэхэмжлэх олдсонгүй." }, 404);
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
      return jsonResponse({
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
      return jsonResponse({ ok: true, paid: false });
    }

    try {
      const token = await getQpayToken(qpayCfg);
      const status = await checkQpayInvoiceStatus(
        qpayCfg,
        token,
        payment.qpay_invoice_id,
        Number(payment.amount),
      );

      if (!status.isPaid) {
        if (reconcilePending) {
          const reconciled = await reconcileRecentPending(payment.id, token);
          if (reconciled) return jsonResponse(reconciled);
        }
        return jsonResponse({
          ok: true,
          paid: false,
          paidAmount: status.paidAmount,
        });
      }

      const result = await fulfillKatdramaPayment(
        adminDb,
        payment,
        status.qpayPaymentId,
      );
      return jsonResponse({
        ok: true,
        paid: true,
        isSecret: Boolean(result.isSecret),
        newExpiration: result.newExpiration,
        planTitle: result.planTitle,
      });
    } catch (err) {
      return jsonResponse(
        {
          ok: false,
          error:
            err instanceof Error
              ? err.message
              : "QPay төлбөр шалгахад алдаа гарлаа.",
        },
        500,
      );
    }
  }

  return jsonResponse({ ok: false, error: "Тодорхойгүй үйлдэл." }, 400);
});
