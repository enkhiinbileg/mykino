const fs = require("fs");
const path = require("path");
const { createClient } = require("@supabase/supabase-js");
const {
  parseJsonBody,
  checkRateLimit,
  fetchWithTimeout,
} = require("./security");

const ALLOWED_RECEIPT_MIMES = new Set([
  "image/jpeg",
  "image/jpg",
  "image/png",
  "image/webp",
  "application/pdf",
]);

const VISION_FALLBACK_MODELS = [
  "gemini-3.8-flash",
  "gemini-3-flash-preview",
  "gemini-3.7-flash",
  "gemini-3.5-flash-lite",
  "gemini-3.1-flash-lite",
];

const OWNER_EMAILS = new Set(["artmongolian1@gmail.com"]);

function getSupportRuntimeConfig(envSource = process.env) {
  const supabaseUrl = String(
    envSource.VITE_SUPABASE_URL ||
      envSource.SUPABASE_URL ||
      "https://lbyvrpbvgfpffjrioppf.supabase.co",
  )
    .trim()
    .replace(/\/+$/, "");

  const supabaseAnonKey = String(
    envSource.VITE_SUPABASE_ANON_KEY ||
      envSource.SUPABASE_ANON_KEY ||
      "sb_publishable_2y9oHEzEJ1STAblWsUz_zg_VKMFI1K4",
  ).trim();

  const supabaseServiceKey = String(
    envSource.SUPABASE_SERVICE_ROLE_KEY || "",
  ).trim();

  const telegramBotToken = String(envSource.TELEGRAM_BOT_TOKEN || "").trim();
  const telegramChatId = String(envSource.TELEGRAM_ADMIN_CHAT_ID || "").trim();

  return {
    supabaseUrl,
    supabaseAnonKey,
    supabaseServiceKey,
    telegramBotToken,
    telegramChatId,
  };
}

function parseKeyList(raw = "") {
  if (!raw) return [];
  const seen = new Set();
  const keys = [];
  for (const line of String(raw).split(/\r?\n/)) {
    const clean = line
      .replace(/#.*$/, "")
      .trim()
      .replace(/^(?:export\s+)?[A-Z][A-Z0-9_]{2,}\s*=\s*/i, "")
      .trim()
      .replace(/^["']|["']$/g, "");
    if (!clean) continue;
    for (const part of clean.split(/[,;\s]+/)) {
      const k = part.trim().replace(/^["']|["']$/g, "");
      if (k.length >= 10 && !seen.has(k)) {
        seen.add(k);
        keys.push(k);
      }
    }
  }
  return keys;
}

function collectGeminiKeys(envSource = process.env, extraRaw = "") {
  const parts = [
    extraRaw,
    envSource.GEMINI_API_KEYS,
    envSource.GEMINI_API_KEY,
    envSource.VITE_GEMINI_API_KEYS,
    envSource.VITE_GEMINI_API_KEY,
  ].filter(Boolean);

  try {
    const cacheFile = path.resolve(
      process.cwd(),
      "node_modules",
      ".cache",
      "streambert_gemini_keys.json",
    );
    if (fs.existsSync(cacheFile)) {
      const parsed = JSON.parse(fs.readFileSync(cacheFile, "utf8") || "{}");
      if (Array.isArray(parsed.keys)) {
        parts.push(parsed.keys.join("\n"));
      }
    }
  } catch {}

  return parseKeyList(parts.join("\n"));
}

async function verifySupportBearer(cfg, authHeader = "") {
  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    return { ok: false, status: 401, error: "Нэвтрэх шаардлагатай." };
  }
  const token = authHeader.slice(7).trim();
  if (!token) {
    return { ok: false, status: 401, error: "Нэвтрэх шаардлагатай." };
  }

  try {
    const res = await fetchWithTimeout(
      `${cfg.supabaseUrl}/auth/v1/user`,
      {
        headers: {
          Authorization: `Bearer ${token}`,
          apikey: cfg.supabaseAnonKey || cfg.supabaseServiceKey,
        },
      },
      10_000,
    );
    if (!res.ok) {
      return {
        ok: false,
        status: 401,
        error: "Нэвтрэлтийн хугацаа дууссан байна. Дахин нэвтэрнэ үү.",
      };
    }
    const user = await res.json();
    if (!user?.id) {
      return { ok: false, status: 401, error: "Хэрэглэгч баталгаажсангүй." };
    }

    const email = String(user.email || "").trim().toLowerCase();
    let isAdmin = OWNER_EMAILS.has(email);
    if (!isAdmin) {
      try {
        const profRes = await fetchWithTimeout(
          `${cfg.supabaseUrl}/rest/v1/streambert_profiles?id=eq.${encodeURIComponent(user.id)}&select=is_admin,unique_id,full_name`,
          {
            headers: {
              Authorization: cfg.supabaseServiceKey
                ? `Bearer ${cfg.supabaseServiceKey}`
                : `Bearer ${token}`,
              apikey: cfg.supabaseServiceKey || cfg.supabaseAnonKey,
            },
          },
          6_000,
        );
        if (profRes.ok) {
          const rows = await profRes.json();
          isAdmin = Boolean(Array.isArray(rows) && rows[0]?.is_admin);
        }
      } catch {}
    }

    return { ok: true, user, token, isAdmin };
  } catch (err) {
    return {
      ok: false,
      status: 502,
      error: err?.message || "Auth сервертэй холбогдож чадсангүй.",
    };
  }
}

function createServiceSupabase(cfg) {
  if (!cfg.supabaseServiceKey) return null;
  return createClient(cfg.supabaseUrl, cfg.supabaseServiceKey, {
    auth: {
      autoRefreshToken: false,
      persistSession: false,
    },
  });
}

function normalizeDigits(val = "") {
  return String(val || "").replace(/[^0-9]/g, "");
}

function parseAmountInteger(raw) {
  if (typeof raw === "number" && Number.isFinite(raw)) {
    return Math.round(raw);
  }
  const s = String(raw || "").trim();
  if (!s) return null;
  // Strip currency symbols & spaces, remove trailing .00 or ,00 decimals
  const cleaned = s
    .replace(/[₮₸$€¥]|MNT|mnt|төгрөг|төг/gi, "")
    .replace(/\s+/g, "")
    .replace(/[.,](\d{1,2})$/, "");
  const digits = cleaned.replace(/[^0-9]/g, "");
  if (!digits) return null;
  const num = Number(digits);
  return Number.isFinite(num) && num > 0 ? Math.round(num) : null;
}

/**
 * Matches Mongolian legacy bank accounts (e.g. 10-digit 5954613802) AND
 * modern 20-character Mongolian IBANs (e.g. MN220005005954613802 where the
 * trailing digits match the legacy account number).
 */
function accountsMatch(detectedAccount = "", expectedAccount = "") {
  const detDigits = normalizeDigits(detectedAccount);
  const expDigits = normalizeDigits(expectedAccount);
  if (!detDigits || !expDigits || expDigits.length < 6) return false;
  if (detDigits === expDigits) return true;
  if (detDigits.length > expDigits.length && detDigits.endsWith(expDigits)) {
    return true;
  }
  if (expDigits.length > detDigits.length && detDigits.length >= 8 && expDigits.endsWith(detDigits)) {
    return true;
  }
  // Masked receipt accounts like "5954****02" or "MN**...3802"
  const rawDet = String(detectedAccount || "").replace(/\s|-/g, "");
  if (/[*xX•]/.test(rawDet) && detDigits.length >= 4) {
    const last4 = expDigits.slice(-4);
    if (rawDet.endsWith(last4)) return "masked_partial";
  }
  return false;
}

function memoMatchesUser(detectedMemo = "", { userUniqueId = "", userEmail = "" } = {}) {
  const hay = String(detectedMemo || "").trim().toLowerCase();
  if (!hay) return false;
  const uid = String(userUniqueId || "").trim().toLowerCase();
  if (uid && uid.length >= 4 && hay.includes(uid)) {
    return "unique_id";
  }
  const email = String(userEmail || "").trim().toLowerCase();
  if (email && hay.includes(email)) {
    return "email";
  }
  const emailPrefix = email.includes("@") ? email.split("@")[0] : "";
  if (emailPrefix && emailPrefix.length >= 4 && hay.includes(emailPrefix)) {
    return "email_prefix";
  }
  return false;
}

function extractJsonObjectFromText(rawText = "") {
  const trimmed = String(rawText || "").trim();
  if (!trimmed) return null;
  const stripped = trimmed
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();
  try {
    return JSON.parse(stripped);
  } catch {}
  const firstBrace = stripped.indexOf("{");
  const lastBrace = stripped.lastIndexOf("}");
  if (firstBrace >= 0 && lastBrace > firstBrace) {
    try {
      return JSON.parse(stripped.slice(firstBrace, lastBrace + 1));
    } catch {}
  }
  return null;
}

function evaluateReceiptVerification(extracted = {}, expected = {}) {
  const isReceipt = extracted?.isPaymentReceipt !== false;
  const detectedAmount = parseAmountInteger(extracted?.amount);
  const expectedAmount = parseAmountInteger(expected?.expectedAmount);
  const detectedBank = String(extracted?.bankName || "").trim();
  const recipientAccount = String(extracted?.recipientAccount || "").trim();
  const recipientName = String(extracted?.recipientName || "").trim();
  const memo = String(extracted?.memo || "").trim();
  const transactionDate = String(extracted?.transactionDate || "").trim();
  const transactionRef = String(extracted?.transactionRef || "").trim();
  const statusText = String(extracted?.transactionStatus || "").trim();

  if (!isReceipt) {
    return {
      analyzedAt: new Date().toISOString(),
      isPaymentReceipt: false,
      verdict: "not_a_receipt",
      confidence: Number(extracted?.confidence) || 0.9,
      summaryMn: "Илгээсэн зураг төлбөрийн баримт биш байна.",
      checks: {
        accountMatch: false,
        amountMatch: "unknown",
        memoMatch: false,
      },
      detected: {
        bankName: "",
        amount: null,
        recipientAccount: "",
        recipientName: "",
        memo: "",
        transactionDate: "",
        transactionRef: "",
        transactionStatus: "",
      },
    };
  }

  const accMatch = expected?.expectedAccount
    ? accountsMatch(recipientAccount, expected.expectedAccount)
    : null;

  let amountMatch = "unknown";
  if (detectedAmount != null && expectedAmount != null && expectedAmount > 0) {
    if (detectedAmount === expectedAmount) amountMatch = "exact";
    else if (detectedAmount > expectedAmount) amountMatch = "overpaid";
    else amountMatch = "underpaid";
  }

  const memoMatch = memoMatchesUser(memo, {
    userUniqueId: expected?.userUniqueId,
    userEmail: expected?.userEmail,
  });

  let verdict = "partial_match";
  const accountOk = accMatch === true || accMatch === "masked_partial" || !recipientAccount;
  const amountOk = amountMatch === "exact" || amountMatch === "overpaid";

  if (accMatch === true && amountOk && Boolean(memoMatch)) {
    verdict = "verified_match";
  } else if (
    (accMatch === false && recipientAccount.length >= 6) ||
    amountMatch === "underpaid"
  ) {
    verdict = "mismatch";
  } else if (amountOk && accountOk) {
    verdict = "likely_match";
  }

  const summaryParts = [];
  if (detectedBank) summaryParts.push(detectedBank);
  if (detectedAmount != null) summaryParts.push(`${detectedAmount.toLocaleString()}₮`);
  if (accMatch === true) summaryParts.push("Данс таарсан");
  else if (accMatch === false && recipientAccount) summaryParts.push("Данс зөрүүтэй");
  if (amountMatch === "exact") summaryParts.push("Дүн таарсан");
  else if (amountMatch === "underpaid") summaryParts.push("Дүн дутуу");
  if (memoMatch) summaryParts.push("Утга таарсан");

  return {
    analyzedAt: new Date().toISOString(),
    isPaymentReceipt: true,
    verdict,
    confidence: Math.min(1, Math.max(0, Number(extracted?.confidence) || 0.85)),
    summaryMn:
      summaryParts.length > 0
        ? summaryParts.join(" • ")
        : "Баримтын мэдээллийг уншлаа.",
    checks: {
      accountMatch: accMatch,
      amountMatch,
      memoMatch,
    },
    detected: {
      bankName: detectedBank,
      amount: detectedAmount,
      recipientAccount,
      recipientName,
      memo,
      transactionDate,
      transactionRef,
      transactionStatus: statusText,
    },
  };
}

function buildTelegramSupportMessage(payload = {}) {
  const ticketLabel = payload.ticketNo ? `#UZ-${payload.ticketNo}` : "#UZ-NEW";
  const isReply = Boolean(payload.isReply);
  const category = String(payload.category || "payment_receipt");
  const tierIcon = payload.requestedTier === "secret" ? "🔥 Secret (18+)" : "👑 VIP";

  let header = `🎧 ШИНЭ ТУСЛАМЖИЙН ХҮСЭЛТ (${ticketLabel})`;
  if (isReply) {
    header = payload.hasReceipt
      ? `📎 ХЭРЭГЛЭГЧ ШИНЭ БАРИМТ ИЛГЭЭЛЭЭ (${ticketLabel})`
      : `💬 ХЭРЭГЛЭГЧ ХАРИУ БИЧЛЭЭ (${ticketLabel})`;
  } else if (category === "payment_receipt") {
    header = `🧾 ШИНЭ ТӨЛБӨРИЙН БАРИМТ (${ticketLabel})`;
  } else if (category === "payment_inquiry") {
    header = `💳 ТӨЛБӨРИЙН ЛАВЛАГАА — ЭРХ ОРООГҮЙ (${ticketLabel})`;
  }

  const lines = [header];
  const userLabel =
    payload.userName && payload.userEmail
      ? `${payload.userName} (${payload.userEmail})`
      : payload.userEmail || payload.userName || "Хэрэглэгч";
  lines.push(`👤 Хэрэглэгч: ${userLabel}`);
  if (payload.userUniqueId) {
    lines.push(`🆔 Unique ID: ${payload.userUniqueId}`);
  }
  if (payload.planTitle || payload.expectedAmount) {
    const amtStr = payload.expectedAmount
      ? `${Number(payload.expectedAmount).toLocaleString()}₮`
      : "—";
    lines.push(`💎 Багц: ${payload.planTitle || tierIcon} (${amtStr})`);
  }
  if (payload.aiSummary) {
    lines.push(`🤖 AI Шалгалт: ${payload.aiSummary}`);
  }
  if (payload.duplicateAlert) {
    lines.push(`🚨 АНХААР: Давхардсан баримтын сэжиг илэрлээ!`);
  }
  if (payload.messagePreview) {
    lines.push(`📝 Зурвас: ${String(payload.messagePreview).slice(0, 320)}`);
  }
  lines.push(`⚡ Админ самбарын «🎧 Тусламж & Төлбөр» хэсгээс 1 товчоор батална уу.`);
  return lines.join("\n");
}

async function sendTelegramMessage(cfg, text) {
  if (!cfg.telegramBotToken || !cfg.telegramChatId || !text) {
    return { sent: false, reason: "not_configured" };
  }
  try {
    const res = await fetchWithTimeout(
      `https://api.telegram.org/bot${cfg.telegramBotToken}/sendMessage`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          chat_id: cfg.telegramChatId,
          text: String(text).slice(0, 3800),
          disable_web_page_preview: true,
        }),
      },
      5_000,
    );
    return { sent: res.ok, status: res.status };
  } catch (err) {
    return { sent: false, reason: err?.message || "network_error" };
  }
}

async function handleSupportNotify(req, res, envSource = process.env) {
  if (req.method !== "POST") {
    return res.status(405).json({ ok: false, error: "Method not allowed" });
  }
  const cfg = getSupportRuntimeConfig(envSource);
  const auth = await verifySupportBearer(cfg, String(req.headers.authorization || ""));
  if (!auth.ok) {
    return res.status(auth.status).json({ ok: false, error: auth.error });
  }

  const rl = checkRateLimit(`support_notify:${auth.user.id}`, 12, 60_000);
  if (!rl.allowed) {
    return res.status(429).json({
      ok: false,
      error: `Хэт олон хүсэлт. ${rl.retryAfterSec} сек хүлээнэ үү.`,
    });
  }

  const body = parseJsonBody(req);
  const text = buildTelegramSupportMessage({
    ticketNo: body.ticketNo,
    isReply: Boolean(body.isReply),
    hasReceipt: Boolean(body.hasReceipt),
    category: body.category,
    requestedTier: body.requestedTier,
    userName: body.userName,
    userEmail: auth.user.email || body.userEmail,
    userUniqueId: body.userUniqueId,
    planTitle: body.planTitle,
    expectedAmount: body.expectedAmount,
    aiSummary: body.aiSummary,
    duplicateAlert: Boolean(body.duplicateAlert),
    messagePreview: body.messagePreview,
  });

  const tg = await sendTelegramMessage(cfg, text);
  return res.status(200).json({ ok: true, telegramSent: tg.sent });
}

async function handleSupportAnalyzeReceipt(req, res, envSource = process.env) {
  if (req.method !== "POST") {
    return res.status(405).json({ ok: false, error: "Method not allowed" });
  }
  const cfg = getSupportRuntimeConfig(envSource);
  const auth = await verifySupportBearer(cfg, String(req.headers.authorization || ""));
  if (!auth.ok) {
    return res.status(auth.status).json({ ok: false, error: auth.error });
  }

  const rl = checkRateLimit(`support_ocr:${auth.user.id}`, 10, 60_000);
  if (!rl.allowed) {
    return res.status(429).json({
      ok: false,
      error: `Хэт олон баримт шалгах хүсэлт. ${rl.retryAfterSec} сек хүлээнэ үү.`,
    });
  }

  const body = parseJsonBody(req);
  const rawBase64 = String(body.imageBase64 || "").trim();
  const cleanBase64 = rawBase64.replace(/^data:[^;]+;base64,/i, "").trim();
  const mimeType = String(body.mimeType || "image/webp")
    .toLowerCase()
    .split(";")[0]
    .trim();

  if (!cleanBase64 || cleanBase64.length < 64) {
    return res.status(400).json({ ok: false, error: "Баримтын зураг хоосон байна." });
  }
  if (cleanBase64.length > 11_500_000) {
    return res.status(413).json({ ok: false, error: "Баримтын хэмжээ хэт том байна (<= 8MB)." });
  }
  if (!ALLOWED_RECEIPT_MIMES.has(mimeType)) {
    return res.status(400).json({ ok: false, error: "Зөвшөөрөгдөөгүй файлын төрөл байна." });
  }

  const extraAdminKey = auth.isAdmin ? String(body.clientApiKey || "") : "";
  const geminiKeys = collectGeminiKeys(envSource, extraAdminKey);

  let aiVerification = {
    analyzedAt: new Date().toISOString(),
    verdict: "unavailable",
    summaryMn: "AI түлхүүр тохируулагдаагүй тул гараар шалгана уу.",
    checks: {},
    detected: {},
  };

  if (geminiKeys.length > 0) {
    const prompt = [
      "Analyze this Mongolian bank transfer or QPay payment receipt image/PDF.",
      "Return ONLY a strict JSON object with these exact keys (use empty string or null when not visible, never invent data):",
      "{",
      '  "isPaymentReceipt": boolean,',
      '  "bankName": string (e.g. "Хаан Банк", "Голомт Банк", "ХХБ", "Төрийн Банк", "ХасБанк", "М Банк", "SocialPay", "QPay", "MonPay"),',
      '  "amount": number or null (integer MNT amount transferred),',
      '  "recipientAccount": string (recipient account number or IBAN digits shown),',
      '  "recipientName": string (recipient / beneficiary name if shown),',
      '  "memo": string (transaction description / Гүйлгээний утга),',
      '  "transactionDate": string (date & time shown on receipt),',
      '  "transactionRef": string (transaction ID / journal number / Гүйлгээний дугаар / Лавлах код),',
      '  "transactionStatus": string (e.g. "Амжилттай", "Хийгдсэн"),',
      '  "confidence": number (0.0 to 1.0)',
      "}",
    ].join("\n");

    const geminiPayload = {
      contents: [
        {
          role: "user",
          parts: [
            { text: prompt },
            {
              inlineData: {
                mimeType: mimeType === "image/jpg" ? "image/jpeg" : mimeType,
                data: cleanBase64,
              },
            },
          ],
        },
      ],
      generationConfig: {
        temperature: 0.1,
        responseMimeType: "application/json",
      },
    };

    let extracted = null;
    for (const apiKey of geminiKeys.slice(0, 4)) {
      for (const model of VISION_FALLBACK_MODELS) {
        try {
          const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;
          const gRes = await fetchWithTimeout(
            endpoint,
            {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify(geminiPayload),
            },
            20_000,
          );
          if (!gRes.ok) {
            if (gRes.status === 404 || gRes.status === 503) continue;
            break;
          }
          const gData = await gRes.json();
          const candidateText =
            gData?.candidates?.[0]?.content?.parts
              ?.map((p) => p?.text || "")
              .join("\n") || "";
          const parsed = extractJsonObjectFromText(candidateText);
          if (parsed && typeof parsed === "object") {
            extracted = parsed;
            break;
          }
        } catch {
          continue;
        }
      }
      if (extracted) break;
    }

    if (extracted) {
      aiVerification = evaluateReceiptVerification(extracted, {
        expectedAmount: body.expectedAmount,
        expectedAccount: body.expectedAccount,
        userUniqueId: body.userUniqueId,
        userEmail: auth.user.email || body.userEmail,
      });
    }
  }

  let duplicateWarning = null;
  const ticketId = String(body.ticketId || "").trim();
  const sha256 = String(body.sha256 || "").trim();
  const serviceDb = createServiceSupabase(cfg);

  if (serviceDb && ticketId) {
    try {
      const { data: ticketRow } = await serviceDb
        .from("streambert_support_tickets")
        .select("id, user_id, ticket_no")
        .eq("id", ticketId)
        .maybeSingle();

      // Prevent IDOR: only ticket owner or admin may attach OCR result to this ticket
      if (ticketRow && (ticketRow.user_id === auth.user.id || auth.isAdmin)) {
        const txRef = aiVerification?.detected?.transactionRef || null;

        if (sha256) {
          await serviceDb
            .from("streambert_receipt_fingerprints")
            .update({
              transaction_ref: txRef,
              detected_amount: aiVerification?.detected?.amount || null,
              detected_bank: aiVerification?.detected?.bankName || null,
            })
            .eq("ticket_id", ticketId)
            .eq("sha256", sha256);
        }

        const orClauses = [];
        if (sha256) orClauses.push(`sha256.eq.${sha256}`);
        if (txRef && txRef.trim().length >= 4) {
          const safeRef = txRef.trim().replace(/[,()]/g, "");
          if (safeRef) orClauses.push(`transaction_ref.ilike.${safeRef}`);
        }

        if (orClauses.length > 0) {
          const { data: dupRows } = await serviceDb
            .from("streambert_receipt_fingerprints")
            .select("ticket_id, sha256, transaction_ref, user_id, created_at")
            .neq("ticket_id", ticketId)
            .or(orClauses.join(","))
            .order("created_at", { ascending: false })
            .limit(5);

          if (Array.isArray(dupRows) && dupRows.length > 0) {
            const dupTicketIds = Array.from(
              new Set(dupRows.map((r) => r.ticket_id).filter(Boolean)),
            );
            const { data: otherTickets } = await serviceDb
              .from("streambert_support_tickets")
              .select("id, ticket_no, user_email, user_unique_id, status, granted_vip")
              .in("id", dupTicketIds);

            duplicateWarning = {
              isDuplicate: true,
              detectedAt: new Date().toISOString(),
              matches: (otherTickets || []).map((t) => ({
                ticketId: t.id,
                ticketNo: t.ticket_no,
                userEmail: t.user_email,
                userUniqueId: t.user_unique_id,
                status: t.status,
                grantedVip: t.granted_vip,
              })),
            };
          }
        }

        await serviceDb
          .from("streambert_support_tickets")
          .update({
            ai_verification: aiVerification,
            ...(duplicateWarning ? { duplicate_warning: duplicateWarning } : {}),
            updated_at: new Date().toISOString(),
          })
          .eq("id", ticketId);
      }
    } catch {}
  }

  return res.status(200).json({
    ok: true,
    aiVerification,
    duplicateWarning,
  });
}

module.exports = {
  handleSupportNotify,
  handleSupportAnalyzeReceipt,
  normalizeDigits,
  parseAmountInteger,
  accountsMatch,
  memoMatchesUser,
  extractJsonObjectFromText,
  evaluateReceiptVerification,
  buildTelegramSupportMessage,
};
