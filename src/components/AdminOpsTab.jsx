import { useState, useEffect, useCallback } from "react";
import { getSupabase } from "../utils/supabase";
import {
  adminReconcileQpayPayments,
  adminTestTelegramAlert,
  checkQpayStatus,
} from "../utils/auth";

/**
 * Admin operations sub-panel for QPay Transactions & Reconciliation, Telegram Alerts, Promo Codes, and User Reports.
 */
export default function AdminOpsTab({ onToast }) {
  const [promos, setPromos] = useState([]);
  const [reports, setReports] = useState([]);
  const [qpayRows, setQpayRows] = useState([]);
  const [qpayFilter, setQpayFilter] = useState("all"); // "all" | "completed" | "pending" | "expired"
  const [qpayQuery, setQpayQuery] = useState("");
  const [reconciling, setReconciling] = useState(false);
  const [checkingRowId, setCheckingRowId] = useState(null);
  const [reconcileResult, setReconcileResult] = useState(null);
  const [telegramConfigured, setTelegramConfigured] = useState(false);
  const [testingTelegram, setTestingTelegram] = useState(false);
  const [telegramResult, setTelegramResult] = useState(null);
  const [paymentStats, setPaymentStats] = useState({
    count: 0,
    totalAmount: 0,
    qpayAmount: 0,
    bankAmount: 0,
    pendingCount: 0,
  });
  const [loading, setLoading] = useState(true);

  const [newCode, setNewCode] = useState("");
  const [discountType, setDiscountType] = useState("percent");
  const [discountValue, setDiscountValue] = useState(20);
  const [maxUses, setMaxUses] = useState(100);
  const [creating, setCreating] = useState(false);

  const loadAll = useCallback(async () => {
    const sb = getSupabase();
    if (!sb) {
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const [promoRes, repRes, payRes, plansRes] = await Promise.all([
        sb
          .from("streambert_promo_codes")
          .select("*")
          .order("created_at", { ascending: false })
          .limit(30),
        sb
          .from("streambert_reports")
          .select("*")
          .order("created_at", { ascending: false })
          .limit(30),
        sb
          .from("payments")
          .select(
            "id, user_id, plan_id, amount, status, transaction_id, qpay_payment_id, promo_code, created_at",
          )
          .eq("access_type", "katdrama_vip")
          .order("created_at", { ascending: false })
          .limit(60),
        sb.from("streambert_pricing_plans").select("id, title, is_nsfw"),
      ]);
      if (!promoRes.error && Array.isArray(promoRes.data)) {
        setPromos(promoRes.data);
      }
      if (!repRes.error && Array.isArray(repRes.data)) {
        setReports(repRes.data);
      }
      if (!payRes.error && Array.isArray(payRes.data)) {
        const completed = payRes.data.filter((r) => r.status === "completed");
        const pending = payRes.data.filter((r) => r.status === "pending");
        let total = 0;
        let qpayAmount = 0;
        let bankAmount = 0;
        for (const r of completed) {
          const amt = Number(r.amount) || 0;
          total += amt;
          if (String(r.transaction_id || "").startsWith("SUP-")) {
            bankAmount += amt;
          } else {
            qpayAmount += amt;
          }
        }
        setPaymentStats({
          count: completed.length,
          totalAmount: total,
          qpayAmount,
          bankAmount,
          pendingCount: pending.length,
        });

        const planMap = {};
        for (const pl of plansRes.data || []) {
          planMap[String(pl.id)] = pl;
        }

        const userIds = Array.from(
          new Set(payRes.data.map((r) => r.user_id).filter(Boolean)),
        );
        const profileMap = {};
        if (userIds.length > 0) {
          const { data: profRows } = await sb
            .from("streambert_profiles")
            .select("id, email, full_name, unique_id")
            .in("id", userIds);
          for (const pr of profRows || []) {
            profileMap[pr.id] = pr;
          }
        }

        setQpayRows(
          payRes.data.map((row) => ({
            ...row,
            profile: profileMap[row.user_id] || null,
            plan: planMap[String(row.plan_id)] || null,
          })),
        );
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadAll();
    checkQpayStatus().then((st) => {
      if (st && typeof st.telegramConfigured === "boolean") {
        setTelegramConfigured(st.telegramConfigured);
      }
    });
  }, [loadAll]);

  const handleCreatePromo = async (e) => {
    e.preventDefault();
    const sb = getSupabase();
    const code = newCode.trim().toUpperCase().replace(/[^A-Z0-9_-]/g, "");
    if (!sb || !code) return;
    setCreating(true);
    try {
      const { error } = await sb.from("streambert_promo_codes").insert({
        code,
        discount_percent: discountType === "percent" ? Number(discountValue) || 10 : 0,
        discount_amount: discountType === "amount" ? Number(discountValue) || 1000 : 0,
        max_uses: Number(maxUses) || null,
        is_active: true,
      });
      if (error) {
        onToast?.(`⚠️ ${error.message}`);
      } else {
        setNewCode("");
        onToast?.(`✓ «${code}» промо код үүслээ!`);
        await loadAll();
      }
    } finally {
      setCreating(false);
    }
  };

  const togglePromoActive = async (promo) => {
    const sb = getSupabase();
    if (!sb) return;
    await sb
      .from("streambert_promo_codes")
      .update({ is_active: !promo.is_active })
      .eq("id", promo.id);
    await loadAll();
  };

  const resolveReport = async (repId) => {
    const sb = getSupabase();
    if (!sb) return;
    await sb
      .from("streambert_reports")
      .update({ status: "resolved" })
      .eq("id", repId);
    setReports((prev) =>
      prev.map((r) => (r.id === repId ? { ...r, status: "resolved" } : r)),
    );
    onToast?.("✓ Алдааны мэдэгдэл шийдвэрлэгдлээ.");
  };

  const handleReconcilePendingQpay = async () => {
    if (reconciling) return;
    setReconciling(true);
    setReconcileResult(null);
    try {
      const res = await adminReconcileQpayPayments();
      if (!res?.ok) {
        const msg = res?.error || "QPay нөхөн шалгахад алдаа гарлаа.";
        setReconcileResult({ ok: false, text: `⚠️ ${msg}` });
        onToast?.(`⚠️ ${msg}`);
        return;
      }
      const parts = [
        `Шалгасан: ${res.checked || 0}`,
        `Баталгаажсан: ${res.fulfilled || 0}`,
        res.expiredMarked ? `Хугацаа дууссан болгосон: ${res.expiredMarked}` : null,
        `Хүлээгдэж буй: ${res.stillPending || 0}`,
      ].filter(Boolean);
      const summaryText =
        res.fulfilled > 0
          ? `🎉 ${res.fulfilled} төлбөр баталгаажиж эрх орлоо! (${parts.join(" • ")})`
          : `✓ Бүх pending гүйлгээ шалгагдлаа (${parts.join(" • ")})`;
      setReconcileResult({ ok: true, text: summaryText });
      onToast?.(summaryText);
      await loadAll();
    } finally {
      setReconciling(false);
    }
  };

  const handleCheckSingleQpay = async (row) => {
    if (!row?.id || checkingRowId) return;
    setCheckingRowId(row.id);
    try {
      const res = await adminReconcileQpayPayments({ paymentId: row.id });
      if (!res?.ok) {
        onToast?.(`⚠️ ${res?.error || "Шалгахад алдаа гарлаа."}`);
        return;
      }
      if (res.fulfilled > 0) {
        const msg = `🎉 ${row.profile?.full_name || row.profile?.email || "Хэрэглэгч"}-ийн ${Number(row.amount || 0).toLocaleString()}₮ төлбөр баталгаажиж эрх орлоо!`;
        setReconcileResult({ ok: true, text: msg });
        onToast?.(msg);
        await loadAll();
      } else {
        onToast?.("ℹ️ Энэ нэхэмжлэх QPay дээр хараахан төлөгдөөгүй байна.");
      }
    } finally {
      setCheckingRowId(null);
    }
  };

  const handleTestTelegram = async () => {
    if (testingTelegram) return;
    setTestingTelegram(true);
    setTelegramResult(null);
    try {
      const res = await adminTestTelegramAlert();
      if (res?.ok) {
        setTelegramConfigured(true);
        const msg = "✓ Telegram тест мэдэгдэл амжилттай илгээгдлээ!";
        setTelegramResult({ ok: true, text: msg });
        onToast?.(msg);
      } else {
        const msg = res?.error || "Telegram мэдэгдэл илгээж чадсангүй.";
        setTelegramResult({ ok: false, text: `⚠️ ${msg}` });
        onToast?.(`⚠️ ${msg}`);
      }
    } finally {
      setTestingTelegram(false);
    }
  };

  const normalizedQ = qpayQuery.trim().toLowerCase();
  const filteredQpayRows = qpayRows.filter((row) => {
    if (qpayFilter !== "all" && row.status !== qpayFilter) return false;
    if (!normalizedQ) return true;
    const hay = `${row.profile?.full_name || ""} ${row.profile?.email || ""} ${row.profile?.unique_id || ""} ${row.transaction_id || ""} ${row.plan?.title || ""} ${row.plan_id || ""}`.toLowerCase();
    return hay.includes(normalizedQ);
  });

  if (loading) {
    return (
      <div style={{ padding: 20, color: "var(--text2)", fontSize: 13 }}>
        Статистик, промо болон мэдэгдлүүдийг ачааллаж байна…
      </div>
    );
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 18 }}>
      {/* Revenue summary */}
      <div
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))",
          gap: 12,
        }}
      >
        <div
          style={{
            background: "var(--surface)",
            border: "1px solid var(--border)",
            borderRadius: 10,
            padding: 14,
          }}
        >
          <div style={{ fontSize: 12, color: "var(--text3)" }}>
            QPay Амжилттай гүйлгээ
          </div>
          <div style={{ fontSize: 22, fontWeight: 800, color: "#3ecf8e", marginTop: 4 }}>
            {paymentStats.count} удаа
          </div>
        </div>
        <div
          style={{
            background: "var(--surface)",
            border: "1px solid var(--border)",
            borderRadius: 10,
            padding: 14,
          }}
        >
          <div style={{ fontSize: 12, color: "var(--text3)" }}>
            Нийт орлого (QPay + Данс)
          </div>
          <div style={{ fontSize: 22, fontWeight: 800, color: "var(--gold)", marginTop: 4 }}>
            {paymentStats.totalAmount.toLocaleString()}₮
          </div>
          {paymentStats.bankAmount > 0 && (
            <div style={{ fontSize: 11, color: "var(--text3)", marginTop: 3 }}>
              QPay: {paymentStats.qpayAmount.toLocaleString()}₮ · Данс:{" "}
              {paymentStats.bankAmount.toLocaleString()}₮
            </div>
          )}
        </div>
        <div
          style={{
            background: "var(--surface)",
            border: "1px solid var(--border)",
            borderRadius: 10,
            padding: 14,
          }}
        >
          <div style={{ fontSize: 12, color: "var(--text3)" }}>
            Хүлээгдэж буй (QPay)
          </div>
          <div
            style={{
              fontSize: 22,
              fontWeight: 800,
              color: paymentStats.pendingCount > 0 ? "#fbbf24" : "var(--text2)",
              marginTop: 4,
            }}
          >
            {paymentStats.pendingCount}
          </div>
        </div>
        <div
          style={{
            background: "var(--surface)",
            border: "1px solid var(--border)",
            borderRadius: 10,
            padding: 14,
          }}
        >
          <div style={{ fontSize: 12, color: "var(--text3)" }}>
            Нээлттэй алдааны мэдэгдэл
          </div>
          <div style={{ fontSize: 22, fontWeight: 800, color: "#ff9f43", marginTop: 4 }}>
            {reports.filter((r) => r.status !== "resolved").length}
          </div>
        </div>
      </div>

      {/* QPay Transactions & 1-Click Pending Reconciliation */}
      <div
        style={{
          background: "var(--surface)",
          border: "1px solid var(--border)",
          borderRadius: 10,
          padding: 16,
        }}
      >
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 10,
            flexWrap: "wrap",
            marginBottom: 12,
          }}
        >
          <div>
            <div style={{ fontSize: 14, fontWeight: 700 }}>
              💳 QPay гүйлгээнүүд & Нөхөн шалгалт ({qpayRows.length})
            </div>
            <div style={{ fontSize: 11.5, color: "var(--text3)", marginTop: 2 }}>
              Хүлээгдэж буй нэхэмжлэхүүдийг QPay серверээс шууд шалгаж төлөгдсөн эрхийг нөхөж идэвхжүүлнэ.
            </div>
          </div>
          <button
            type="button"
            className="btn btn-primary"
            disabled={reconciling}
            onClick={handleReconcilePendingQpay}
            style={{ padding: "7px 13px", fontSize: 12 }}
          >
            {reconciling
              ? "⏳ QPay шалгаж байна…"
              : `🔄 Бүх pending шалгах (${paymentStats.pendingCount})`}
          </button>
        </div>

        {reconcileResult && (
          <div
            style={{
              marginBottom: 10,
              padding: "8px 11px",
              borderRadius: 8,
              fontSize: 12,
              fontWeight: 600,
              background: reconcileResult.ok
                ? "rgba(62, 207, 142, 0.12)"
                : "rgba(239, 68, 68, 0.14)",
              border: reconcileResult.ok
                ? "1px solid rgba(62, 207, 142, 0.35)"
                : "1px solid rgba(239, 68, 68, 0.35)",
              color: reconcileResult.ok ? "#6ee7b7" : "#fca5a5",
            }}
          >
            {reconcileResult.text}
          </div>
        )}

        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 8,
            flexWrap: "wrap",
            marginBottom: 10,
          }}
        >
          <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
            {[
              { id: "all", label: `Бүгд (${qpayRows.length})` },
              { id: "completed", label: `✓ Амжилттай (${paymentStats.count})` },
              { id: "pending", label: `⏳ Хүлээгдэж буй (${paymentStats.pendingCount})` },
              {
                id: "expired",
                label: `Хугацаа дууссан (${qpayRows.filter((r) => r.status === "expired").length})`,
              },
            ].map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setQpayFilter(tab.id)}
                style={{
                  padding: "4px 10px",
                  borderRadius: 999,
                  fontSize: 11.5,
                  fontWeight: 600,
                  cursor: "pointer",
                  border:
                    qpayFilter === tab.id
                      ? "1px solid var(--gold)"
                      : "1px solid var(--border)",
                  background:
                    qpayFilter === tab.id
                      ? "rgba(245, 197, 24, 0.14)"
                      : "var(--surface2)",
                  color: qpayFilter === tab.id ? "var(--gold)" : "var(--text2)",
                }}
              >
                {tab.label}
              </button>
            ))}
          </div>
          <input
            type="search"
            className="kat-auth-input"
            placeholder="🔍 И-мэйл, нэр, ID, KAT-... хайх"
            value={qpayQuery}
            onChange={(e) => setQpayQuery(e.target.value)}
            style={{ width: 220, padding: "5px 10px", fontSize: 12 }}
          />
        </div>

        {filteredQpayRows.length === 0 ? (
          <div style={{ fontSize: 12.5, color: "var(--text3)" }}>
            Энэ ангилалд QPay гүйлгээ алга байна.
          </div>
        ) : (
          <div
            style={{
              display: "flex",
              flexDirection: "column",
              gap: 6,
              maxHeight: 280,
              overflowY: "auto",
            }}
          >
            {filteredQpayRows.slice(0, 30).map((row) => {
              const u = row.profile;
              const userLabel = u?.full_name || u?.email || row.user_id?.slice(0, 8);
              const planLabel = row.plan?.title || row.plan_id;
              const statusColor =
                row.status === "completed"
                  ? "#3ecf8e"
                  : row.status === "pending"
                    ? "#fbbf24"
                    : "var(--text3)";
              const statusText =
                row.status === "completed"
                  ? "✓ Төлөгдсөн"
                  : row.status === "pending"
                    ? "⏳ Хүлээгдэж буй"
                    : "Хугацаа дууссан";
              return (
                <div
                  key={row.id}
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: 10,
                    flexWrap: "wrap",
                    padding: "8px 11px",
                    borderRadius: 8,
                    background: "var(--surface2)",
                    border: "1px solid rgba(255,255,255,0.06)",
                    fontSize: 12,
                  }}
                >
                  <div style={{ minWidth: 0 }}>
                    <div style={{ fontWeight: 700, color: "#fff" }}>
                      {userLabel}{" "}
                      {u?.unique_id && (
                        <span style={{ color: "var(--gold)", fontWeight: 600 }}>
                          #{u.unique_id}
                        </span>
                      )}
                    </div>
                    <div style={{ fontSize: 11, color: "var(--text3)", marginTop: 2 }}>
                      {planLabel} • {new Date(row.created_at).toLocaleString("mn-MN")}
                      {row.transaction_id ? ` • ${row.transaction_id}` : ""}
                    </div>
                  </div>
                  <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                    <strong style={{ color: "var(--gold)", fontSize: 13 }}>
                      {Number(row.amount || 0).toLocaleString()}₮
                    </strong>
                    <span style={{ color: statusColor, fontWeight: 700, fontSize: 11.5 }}>
                      {statusText}
                    </span>
                    {row.status === "pending" && (
                      <button
                        type="button"
                        className="btn btn-secondary"
                        disabled={checkingRowId === row.id || reconciling}
                        onClick={() => handleCheckSingleQpay(row)}
                        style={{ padding: "3px 8px", fontSize: 11 }}
                      >
                        {checkingRowId === row.id ? "…" : "🔄 Шалгах"}
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Telegram Admin Notification Status & Test */}
      <div
        style={{
          background: "var(--surface)",
          border: "1px solid var(--border)",
          borderRadius: 10,
          padding: 16,
        }}
      >
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 10,
            flexWrap: "wrap",
          }}
        >
          <div>
            <div
              style={{
                display: "flex",
                alignItems: "center",
                gap: 8,
                fontSize: 14,
                fontWeight: 700,
              }}
            >
              <span>📲 Telegram төлбөрийн мэдэгдэл</span>
              <span
                style={{
                  fontSize: 11,
                  fontWeight: 700,
                  padding: "2px 8px",
                  borderRadius: 999,
                  background: telegramConfigured
                    ? "rgba(62, 207, 142, 0.16)"
                    : "rgba(251, 191, 36, 0.15)",
                  color: telegramConfigured ? "#6ee7b7" : "#fcd34d",
                }}
              >
                {telegramConfigured ? "✓ Холбогдсон" : "Тохируулаагүй"}
              </span>
            </div>
            <div style={{ fontSize: 11.5, color: "var(--text3)", marginTop: 4 }}>
              QPay төлбөр ормогц болон алдаа гармагц админы Telegram руу шууд мэдэгдэнэ.
              {!telegramConfigured && (
                <>
                  {" "}
                  Идэвхжүүлэхдээ Vercel Environment Variables дээр{" "}
                  <code>TELEGRAM_BOT_TOKEN</code> ба{" "}
                  <code>TELEGRAM_ADMIN_CHAT_ID</code> нэмээд redeploy хийнэ үү.
                </>
              )}
            </div>
          </div>
          <button
            type="button"
            className="btn btn-secondary"
            disabled={testingTelegram}
            onClick={handleTestTelegram}
            style={{ padding: "7px 12px", fontSize: 12 }}
          >
            {testingTelegram ? "⏳ Илгээж байна…" : "📨 Тест мэдэгдэл илгээх"}
          </button>
        </div>
        {telegramResult && (
          <div
            style={{
              marginTop: 10,
              padding: "7px 10px",
              borderRadius: 8,
              fontSize: 12,
              fontWeight: 600,
              background: telegramResult.ok
                ? "rgba(62, 207, 142, 0.12)"
                : "rgba(239, 68, 68, 0.14)",
              color: telegramResult.ok ? "#6ee7b7" : "#fca5a5",
            }}
          >
            {telegramResult.text}
          </div>
        )}
      </div>

      {/* Promo Code Manager */}
      <div
        style={{
          background: "var(--surface)",
          border: "1px solid var(--border)",
          borderRadius: 10,
          padding: 16,
        }}
      >
        <div style={{ fontSize: 14, fontWeight: 700, marginBottom: 10 }}>
          🎟 Промо код үүсгэх & удирдах
        </div>
        <form
          onSubmit={handleCreatePromo}
          style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 14 }}
        >
          <input
            type="text"
            className="kat-auth-input"
            style={{ flex: "1 1 140px", textTransform: "uppercase" }}
            placeholder="Код (Ж: VIP20)"
            value={newCode}
            onChange={(e) => setNewCode(e.target.value)}
            required
          />
          <select
            className="kat-auth-input"
            style={{ width: 140 }}
            value={discountType}
            onChange={(e) => setDiscountType(e.target.value)}
          >
            <option value="percent">Хувь (%)</option>
            <option value="amount">Дүн (₮)</option>
          </select>
          <input
            type="number"
            min={1}
            className="kat-auth-input"
            style={{ width: 110 }}
            value={discountValue}
            onChange={(e) => setDiscountValue(e.target.value)}
            placeholder="Хөнгөлөлт"
          />
          <input
            type="number"
            min={1}
            className="kat-auth-input"
            style={{ width: 110 }}
            value={maxUses}
            onChange={(e) => setMaxUses(e.target.value)}
            placeholder="Лимит"
          />
          <button type="submit" className="btn btn-primary" disabled={creating}>
            {creating ? "Үүсгэж байна…" : "+ Код үүсгэх"}
          </button>
        </form>

        {promos.length === 0 ? (
          <div style={{ fontSize: 12.5, color: "var(--text3)" }}>
            Промо код бүртгэгдээгүй байна.
          </div>
        ) : (
          <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
            {promos.map((p) => (
              <div
                key={p.id}
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: 10,
                  padding: "8px 10px",
                  borderRadius: 8,
                  background: "var(--surface2)",
                  fontSize: 12.5,
                }}
              >
                <div>
                  <strong>{p.code}</strong>{" "}
                  <span style={{ color: "var(--gold)" }}>
                    {p.discount_percent > 0
                      ? `-${p.discount_percent}%`
                      : `-${Number(p.discount_amount || 0).toLocaleString()}₮`}
                  </span>{" "}
                  <span style={{ color: "var(--text3)" }}>
                    ({p.used_count || 0}/{p.max_uses ?? "∞"} ашигласан)
                  </span>
                </div>
                <button
                  type="button"
                  className="btn btn-ghost"
                  style={{ padding: "4px 10px", fontSize: 11.5 }}
                  onClick={() => togglePromoActive(p)}
                >
                  {p.is_active ? "✓ Идэвхтэй" : "Зогсоосон"}
                </button>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Broken link / subtitle reports */}
      <div
        style={{
          background: "var(--surface)",
          border: "1px solid var(--border)",
          borderRadius: 10,
          padding: 16,
        }}
      >
        <div style={{ fontSize: 14, fontWeight: 700, marginBottom: 10 }}>
          ⚠️ Ирсэн алдааны мэдэгдлүүд ({reports.length})
        </div>
        {reports.length === 0 ? (
          <div style={{ fontSize: 12.5, color: "var(--text3)" }}>
            Алдааны мэдэгдэл байхгүй байна.
          </div>
        ) : (
          <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
            {reports.map((r) => (
              <div
                key={r.id}
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: 10,
                  padding: "10px 12px",
                  borderRadius: 8,
                  background: "var(--surface2)",
                  fontSize: 12.5,
                }}
              >
                <div>
                  <div style={{ fontWeight: 700 }}>
                    {r.item_key}
                    {r.season != null && r.episode != null
                      ? ` · S${r.season}E${r.episode}`
                      : ""}{" "}
                    — <span style={{ color: "#ff9f43" }}>{r.reason}</span>
                  </div>
                  {r.note && (
                    <div style={{ color: "var(--text2)", marginTop: 2 }}>{r.note}</div>
                  )}
                </div>
                {r.status === "resolved" ? (
                  <span style={{ color: "#3ecf8e", fontWeight: 700 }}>✓ Шийдсэн</span>
                ) : (
                  <button
                    type="button"
                    className="btn btn-secondary"
                    style={{ fontSize: 11.5, padding: "5px 10px" }}
                    onClick={() => resolveReport(r.id)}
                  >
                    Шийдвэрлэсэн
                  </button>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
