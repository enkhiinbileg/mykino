import { useState, useEffect, useCallback } from "react";
import { getSupabase } from "../utils/supabase";

/**
 * Admin operations sub-panel for Promo Codes, User Broken-Link Reports, and Payment Analytics.
 */
export default function AdminOpsTab({ onToast }) {
  const [promos, setPromos] = useState([]);
  const [reports, setReports] = useState([]);
  const [paymentStats, setPaymentStats] = useState({ count: 0, totalAmount: 0 });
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
      const [promoRes, repRes, payRes] = await Promise.all([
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
          .select("amount, status")
          .eq("access_type", "katdrama_vip")
          .eq("status", "completed"),
      ]);
      if (!promoRes.error && Array.isArray(promoRes.data)) {
        setPromos(promoRes.data);
      }
      if (!repRes.error && Array.isArray(repRes.data)) {
        setReports(repRes.data);
      }
      if (!payRes.error && Array.isArray(payRes.data)) {
        const total = payRes.data.reduce((s, r) => s + (Number(r.amount) || 0), 0);
        setPaymentStats({ count: payRes.data.length, totalAmount: total });
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadAll();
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
          <div style={{ fontSize: 12, color: "var(--text3)" }}>Нийт орлого (QPay)</div>
          <div style={{ fontSize: 22, fontWeight: 800, color: "var(--gold)", marginTop: 4 }}>
            {paymentStats.totalAmount.toLocaleString()}₮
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
