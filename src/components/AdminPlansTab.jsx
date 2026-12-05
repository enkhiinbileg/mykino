import { useState, useEffect, useCallback, useRef } from "react";
import {
  fetchPricingPlans,
  adminSavePricingPlan,
  adminDeletePricingPlan,
  isSecretPlan,
} from "../utils/auth";
import { isHentaiOnlyMode } from "../utils/adminCatalog";

function toEditablePlan(plan) {
  return {
    id: String(plan.id || ""),
    title: String(plan.title || ""),
    price: Number(plan.price) || 0,
    duration_value: Number(plan.duration_value) || 1,
    duration_unit: plan.duration_unit || "months",
    is_nsfw: isSecretPlan(plan),
    is_recommended: Boolean(plan.is_recommended),
    order_index: Number(plan.order_index) || 0,
    featuresText: Array.isArray(plan.features)
      ? plan.features.filter(Boolean).join("\n")
      : "",
  };
}

function PlanEditorCard({
  plan,
  savingId,
  deletingId,
  confirmDeleteId,
  onSetConfirmDelete,
  onSave,
  onDelete,
}) {
  const orig = toEditablePlan(plan);
  const origSnapshot = JSON.stringify(orig);
  const [draft, setDraft] = useState(orig);
  const [showFeatures, setShowFeatures] = useState(false);

  useEffect(() => {
    setDraft(JSON.parse(origSnapshot));
  }, [origSnapshot]);

  const isDirty =
    draft.title !== orig.title ||
    Number(draft.price) !== Number(orig.price) ||
    Number(draft.duration_value) !== Number(orig.duration_value) ||
    draft.duration_unit !== orig.duration_unit ||
    draft.is_nsfw !== orig.is_nsfw ||
    draft.is_recommended !== orig.is_recommended ||
    Number(draft.order_index) !== Number(orig.order_index) ||
    draft.featuresText !== orig.featuresText;

  const isSecret = draft.is_nsfw;
  const accentBorder = isSecret
    ? "rgba(244, 63, 94, 0.4)"
    : "rgba(245, 197, 24, 0.35)";
  const accentColor = isSecret ? "#fb7185" : "var(--gold)";
  const isSaving = savingId === draft.id;
  const isDeleting = deletingId === draft.id;

  return (
    <div
      style={{
        background: "var(--surface2)",
        border: `1px solid ${isDirty ? accentColor : accentBorder}`,
        borderRadius: 12,
        padding: "14px 16px",
        display: "flex",
        flexDirection: "column",
        gap: 11,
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
        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <span
            style={{
              fontSize: 11,
              fontWeight: 800,
              padding: "2px 8px",
              borderRadius: 999,
              background: isSecret
                ? "rgba(244, 63, 94, 0.18)"
                : "rgba(245, 197, 24, 0.16)",
              color: accentColor,
              border: `1px solid ${accentBorder}`,
            }}
          >
            {isSecret ? "🔥 SECRET 18+" : "👑 VIP"}
          </span>
          <span
            style={{ fontSize: 11.5, color: "var(--text3)", fontFamily: "monospace" }}
            title={draft.id}
          >
            {draft.id.length > 16 ? `${draft.id.slice(0, 8)}…` : draft.id}
          </span>
          {isDirty && (
            <span style={{ fontSize: 11, color: "#fbbf24", fontWeight: 700 }}>
              • Өөрчлөгдсөн
            </span>
          )}
        </div>
        <div style={{ fontSize: 17, fontWeight: 800, color: accentColor }}>
          {(Number(draft.price) || 0).toLocaleString()}₮
        </div>
      </div>

      {/* Main Editable Fields */}
      <div
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(auto-fit, minmax(145px, 1fr))",
          gap: 10,
        }}
      >
        <div>
          <label
            style={{
              display: "block",
              fontSize: 11,
              color: "var(--text3)",
              marginBottom: 4,
            }}
          >
            Багцын нэр
          </label>
          <input
            type="text"
            className="search-input"
            style={{ width: "100%", padding: "7px 10px", fontSize: 13 }}
            value={draft.title}
            onChange={(e) => setDraft((d) => ({ ...d, title: e.target.value }))}
          />
        </div>

        <div>
          <label
            style={{
              display: "block",
              fontSize: 11,
              color: "var(--text3)",
              marginBottom: 4,
            }}
          >
            Үнэ (₮)
          </label>
          <input
            type="number"
            min={100}
            step={1}
            className="search-input"
            style={{
              width: "100%",
              padding: "7px 10px",
              fontSize: 13.5,
              fontWeight: 700,
              color: accentColor,
            }}
            value={draft.price}
            onChange={(e) => setDraft((d) => ({ ...d, price: e.target.value }))}
          />
        </div>

        <div>
          <label
            style={{
              display: "block",
              fontSize: 11,
              color: "var(--text3)",
              marginBottom: 4,
            }}
          >
            Хугацаа
          </label>
          <div style={{ display: "flex", gap: 6 }}>
            <input
              type="number"
              min={1}
              max={3650}
              className="search-input"
              style={{ width: 64, padding: "7px 8px", fontSize: 13, textAlign: "center" }}
              value={draft.duration_value}
              onChange={(e) =>
                setDraft((d) => ({ ...d, duration_value: e.target.value }))
              }
            />
            <select
              value={draft.duration_unit}
              onChange={(e) =>
                setDraft((d) => ({ ...d, duration_unit: e.target.value }))
              }
              style={{
                flex: 1,
                background: "var(--surface)",
                color: "#fff",
                border: "1px solid var(--border)",
                borderRadius: 8,
                padding: "7px 8px",
                fontSize: 12.5,
              }}
            >
              <option value="days">Хоног</option>
              <option value="months">Сар</option>
              <option value="years">Жил</option>
            </select>
          </div>
        </div>

        <div>
          <label
            style={{
              display: "block",
              fontSize: 11,
              color: "var(--text3)",
              marginBottom: 4,
            }}
          >
            Төрөл / Дараалал
          </label>
          <div style={{ display: "flex", gap: 6 }}>
            <select
              value={draft.is_nsfw ? "secret" : "vip"}
              onChange={(e) =>
                setDraft((d) => ({ ...d, is_nsfw: e.target.value === "secret" }))
              }
              style={{
                flex: 1,
                background: "var(--surface)",
                color: "#fff",
                border: "1px solid var(--border)",
                borderRadius: 8,
                padding: "7px 8px",
                fontSize: 12.5,
              }}
            >
              <option value="vip">👑 VIP</option>
              <option value="secret">🔥 Secret</option>
            </select>
            <input
              type="number"
              className="search-input"
              style={{ width: 52, padding: "7px 6px", fontSize: 12.5, textAlign: "center" }}
              title="Дараалал"
              value={draft.order_index}
              onChange={(e) =>
                setDraft((d) => ({ ...d, order_index: e.target.value }))
              }
            />
          </div>
        </div>
      </div>

      {/* Collapsible Features Editor */}
      {showFeatures && (
        <div>
          <label
            style={{
              display: "block",
              fontSize: 11,
              color: "var(--text3)",
              marginBottom: 4,
            }}
          >
            Давуу талууд (мөр бүрт 1 тайлбар):
          </label>
          <textarea
            rows={4}
            className="search-input"
            style={{
              width: "100%",
              padding: "8px 10px",
              fontSize: 12.5,
              resize: "vertical",
              lineHeight: 1.5,
            }}
            value={draft.featuresText}
            onChange={(e) =>
              setDraft((d) => ({ ...d, featuresText: e.target.value }))
            }
          />
        </div>
      )}

      {/* Footer Actions */}
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 10,
          flexWrap: "wrap",
          paddingTop: 4,
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
          <label
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: 6,
              fontSize: 12,
              color: "var(--text2)",
              cursor: "pointer",
            }}
          >
            <input
              type="checkbox"
              checked={draft.is_recommended}
              onChange={(e) =>
                setDraft((d) => ({ ...d, is_recommended: e.target.checked }))
              }
            />
            🔥 Санал болгох тэмдэг
          </label>

          <button
            type="button"
            className="btn btn-secondary"
            onClick={() => setShowFeatures((v) => !v)}
            style={{ padding: "4px 10px", fontSize: 11.5 }}
          >
            {showFeatures ? "▲ Тайлбар нуух" : "📝 Тайлбар засах"}
          </button>
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          {confirmDeleteId === draft.id ? (
            <div style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
              <button
                type="button"
                disabled={isDeleting}
                onClick={() => onDelete(draft.id)}
                style={{
                  background: "var(--red)",
                  color: "#fff",
                  border: "none",
                  borderRadius: 7,
                  padding: "6px 10px",
                  fontSize: 11.5,
                  fontWeight: 700,
                  cursor: "pointer",
                }}
              >
                {isDeleting ? "Устгаж байна…" : "Тийм, устгах"}
              </button>
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => onSetConfirmDelete(null)}
                style={{ padding: "5px 9px", fontSize: 11.5 }}
              >
                Болих
              </button>
            </div>
          ) : (
            <button
              type="button"
              className="btn btn-secondary"
              disabled={isSaving || isDeleting}
              onClick={() => onSetConfirmDelete(draft.id)}
              style={{
                padding: "6px 10px",
                fontSize: 11.5,
                color: "#ff6b6b",
                borderColor: "rgba(255,107,107,0.3)",
              }}
            >
              🗑 Устгах
            </button>
          )}

          <button
            type="button"
            className="btn btn-primary"
            disabled={isSaving}
            onClick={() =>
              onSave({
                ...draft,
                features: draft.featuresText
                  .split(/\r?\n/)
                  .map((x) => x.trim())
                  .filter(Boolean),
              })
            }
            style={{
              padding: "7px 14px",
              fontSize: 12.5,
              fontWeight: 800,
              border: "none",
              background: isSecret
                ? "linear-gradient(135deg, #f43f5e, #be123c)"
                : "linear-gradient(135deg, #f5c518, #ff8c00)",
              color: isSecret ? "#fff" : "#111",
              opacity: isDirty ? 1 : 0.82,
            }}
          >
            {isSaving ? "Хадгалж байна…" : "✓ Хадгалах"}
          </button>
        </div>
      </div>
    </div>
  );
}

export default function AdminPlansTab({ onToast, onPlansUpdated }) {
  const [plans, setPlans] = useState([]);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState("");
  const [savingId, setSavingId] = useState(null);
  const [deletingId, setDeletingId] = useState(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState(null);
  const onPlansUpdatedRef = useRef(onPlansUpdated);
  const mountedRef = useRef(true);

  useEffect(() => {
    onPlansUpdatedRef.current = onPlansUpdated;
  }, [onPlansUpdated]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  // New plan creation state
  const hentaiOnly = isHentaiOnlyMode();
  const [showCreate, setShowCreate] = useState(false);
  const [newPlan, setNewPlan] = useState(() => ({
    title: "",
    price: 10000,
    duration_value: 1,
    duration_unit: "months",
    is_nsfw: hentaiOnly,
    is_recommended: false,
    featuresText: hentaiOnly
      ? "Бүх Хентай (18+) хязгааргүй үзэх\n1080p Full HD чанар\nЗар сурталчилгаагүй\nМонгол AI хадмал"
      : "Бүх кино, цуврал хязгааргүй үзэх\n1080p Full HD чанар\nЗар сурталчилгаагүй",
  }));

  const loadPlans = useCallback(async ({ silent = false } = {}) => {
    if (!silent) setLoading(true);
    try {
      const list = await fetchPricingPlans();
      if (!mountedRef.current) return;
      setPlans(list);
      onPlansUpdatedRef.current?.(list);
    } finally {
      if (mountedRef.current && !silent) setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadPlans();
  }, [loadPlans]);

  const handleSave = async (planDraft) => {
    setErrorMsg("");
    setSavingId(planDraft.id);
    try {
      const res = await adminSavePricingPlan(planDraft);
      if (res.ok) {
        onToast?.(
          `✓ «${planDraft.title}» (${Number(planDraft.price).toLocaleString()}₮) хадгалагдлаа!`,
        );
        await loadPlans({ silent: true });
      } else {
        setErrorMsg(res.error || "Багц хадгалахад алдаа гарлаа.");
        onToast?.(`⚠️ Алдаа: ${res.error}`);
      }
    } finally {
      if (mountedRef.current) setSavingId(null);
    }
  };

  const handleDelete = async (planId) => {
    setErrorMsg("");
    setDeletingId(planId);
    try {
      const res = await adminDeletePricingPlan(planId);
      if (res.ok) {
        setConfirmDeleteId(null);
        onToast?.("✓ Багцыг устгалаа.");
        await loadPlans({ silent: true });
      } else {
        setErrorMsg(res.error || "Багц устгахад алдаа гарлаа.");
        onToast?.(`⚠️ Алдаа: ${res.error}`);
      }
    } finally {
      if (mountedRef.current) setDeletingId(null);
    }
  };

  const handleCreateNew = async (e) => {
    e.preventDefault();
    setErrorMsg("");
    const title = String(newPlan.title || "").trim();
    if (!title) {
      onToast?.("⚠️ Багцын нэрээ оруулна уу.");
      return;
    }
    const maxOrder = plans.reduce(
      (max, p) => Math.max(max, Number(p.order_index) || 0),
      0,
    );
    setSavingId("__new__");
    try {
      const res = await adminSavePricingPlan({
        title,
        price: Number(newPlan.price) || 0,
        duration_value: Number(newPlan.duration_value) || 1,
        duration_unit: newPlan.duration_unit,
        is_nsfw: Boolean(newPlan.is_nsfw),
        is_recommended: Boolean(newPlan.is_recommended),
        order_index: maxOrder + 1,
        features: newPlan.featuresText
          .split(/\r?\n/)
          .map((x) => x.trim())
          .filter(Boolean),
      });
      if (res.ok) {
        onToast?.(`✓ Шинэ «${title}» багц нэмэгдлээ!`);
        setShowCreate(false);
        setNewPlan((prev) => ({ ...prev, title: "" }));
        await loadPlans({ silent: true });
      } else {
        setErrorMsg(res.error || "Шинэ багц үүсгэхэд алдаа гарлаа.");
        onToast?.(`⚠️ Алдаа: ${res.error}`);
      }
    } finally {
      if (mountedRef.current) setSavingId(null);
    }
  };

  const standardPlans = plans.filter((p) => !isSecretPlan(p));
  const secretPlans = plans.filter((p) => isSecretPlan(p));

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 18 }}>
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 12,
          flexWrap: "wrap",
          background: "var(--surface2)",
          border: "1px solid var(--border)",
          borderRadius: 12,
          padding: "14px 16px",
        }}
      >
        <div>
          <div style={{ fontSize: 15, fontWeight: 700, color: "#fff" }}>
            💎 VIP болон Secret (18+) Багцын Үнэ Удирдах
          </div>
          <div style={{ fontSize: 12, color: "var(--text3)", marginTop: 3 }}>
            Энд зассан үнэ болон хугацаа вебсайт болон QPay төлбөрийн нэхэмжлэх дээр шууд шинэчлэгдэнэ.
          </div>
        </div>
        <button
          type="button"
          className="btn btn-primary"
          onClick={() => setShowCreate((v) => !v)}
          style={{ padding: "8px 14px", fontSize: 12.5, fontWeight: 700 }}
        >
          {showCreate ? "✕ Хаах" : "+ Шинэ багц нэмэх"}
        </button>
      </div>

      {errorMsg && (
        <div
          role="alert"
          style={{
            background: "rgba(239, 68, 68, 0.14)",
            border: "1px solid rgba(239, 68, 68, 0.45)",
            color: "#fca5a5",
            borderRadius: 10,
            padding: "10px 14px",
            fontSize: 12.5,
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 10,
          }}
        >
          <span>⚠️ {errorMsg}</span>
          <button
            type="button"
            className="btn btn-secondary"
            onClick={() => setErrorMsg("")}
            style={{ padding: "3px 8px", fontSize: 11 }}
          >
            ✕
          </button>
        </div>
      )}

      {/* Create New Plan Form */}
      {showCreate && (
        <form
          onSubmit={handleCreateNew}
          style={{
            background: "var(--surface2)",
            border: "1px solid rgba(62, 207, 142, 0.45)",
            borderRadius: 12,
            padding: "16px",
            display: "flex",
            flexDirection: "column",
            gap: 12,
          }}
        >
          <div style={{ fontSize: 14, fontWeight: 700, color: "#3ecf8e" }}>
            + Шинэ багц үүсгэх
          </div>
          <div
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))",
              gap: 10,
            }}
          >
            <div>
              <label style={{ display: "block", fontSize: 11, color: "var(--text3)", marginBottom: 4 }}>
                Төрөл
              </label>
              <select
                value={newPlan.is_nsfw ? "secret" : "vip"}
                onChange={(e) => {
                  const isSec = e.target.value === "secret";
                  setNewPlan((p) => ({
                    ...p,
                    is_nsfw: isSec,
                    featuresText: isSec
                      ? "Бүх 18+ Порн болон Хентай хязгааргүй үзэх\n1080p Full HD чанар\nЗар сурталчилгаагүй\nМонгол AI хадмал"
                      : "Бүх кино, драма, анимэ хязгааргүй үзэх\n1080p Full HD чанар\nЗар сурталчилгаагүй",
                  }));
                }}
                style={{
                  width: "100%",
                  background: "var(--surface)",
                  color: "#fff",
                  border: "1px solid var(--border)",
                  borderRadius: 8,
                  padding: "8px 10px",
                  fontSize: 13,
                }}
              >
                <option value="vip">👑 Энгийн VIP</option>
                <option value="secret">🔥 Secret (18+)</option>
              </select>
            </div>
            <div>
              <label style={{ display: "block", fontSize: 11, color: "var(--text3)", marginBottom: 4 }}>
                Багцын нэр
              </label>
              <input
                type="text"
                className="search-input"
                placeholder="жнь: 7 Хоног Secret"
                style={{ width: "100%", padding: "8px 10px", fontSize: 13 }}
                value={newPlan.title}
                onChange={(e) => setNewPlan((p) => ({ ...p, title: e.target.value }))}
                required
              />
            </div>
            <div>
              <label style={{ display: "block", fontSize: 11, color: "var(--text3)", marginBottom: 4 }}>
                Үнэ (₮)
              </label>
              <input
                type="number"
                min={100}
                step={1}
                className="search-input"
                style={{ width: "100%", padding: "8px 10px", fontSize: 13 }}
                value={newPlan.price}
                onChange={(e) => setNewPlan((p) => ({ ...p, price: e.target.value }))}
                required
              />
            </div>
            <div>
              <label style={{ display: "block", fontSize: 11, color: "var(--text3)", marginBottom: 4 }}>
                Хугацаа
              </label>
              <div style={{ display: "flex", gap: 6 }}>
                <input
                  type="number"
                  min={1}
                  className="search-input"
                  style={{ width: 64, padding: "8px 6px", fontSize: 13, textAlign: "center" }}
                  value={newPlan.duration_value}
                  onChange={(e) =>
                    setNewPlan((p) => ({ ...p, duration_value: e.target.value }))
                  }
                />
                <select
                  value={newPlan.duration_unit}
                  onChange={(e) =>
                    setNewPlan((p) => ({ ...p, duration_unit: e.target.value }))
                  }
                  style={{
                    flex: 1,
                    background: "var(--surface)",
                    color: "#fff",
                    border: "1px solid var(--border)",
                    borderRadius: 8,
                    padding: "8px 8px",
                    fontSize: 12.5,
                  }}
                >
                  <option value="days">Хоног</option>
                  <option value="months">Сар</option>
                  <option value="years">Жил</option>
                </select>
              </div>
            </div>
          </div>

          <div>
            <label style={{ display: "block", fontSize: 11, color: "var(--text3)", marginBottom: 4 }}>
              Давуу талууд (мөр бүрт 1 тайлбар)
            </label>
            <textarea
              rows={3}
              className="search-input"
              style={{ width: "100%", padding: "8px 10px", fontSize: 12.5 }}
              value={newPlan.featuresText}
              onChange={(e) =>
                setNewPlan((p) => ({ ...p, featuresText: e.target.value }))
              }
            />
          </div>

          <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => setShowCreate(false)}
            >
              Болих
            </button>
            <button
              type="submit"
              className="btn btn-primary"
              disabled={savingId === "__new__"}
            >
              {savingId === "__new__" ? "Үүсгэж байна…" : "✓ Багц үүсгэх"}
            </button>
          </div>
        </form>
      )}

      {loading ? (
        <div style={{ color: "var(--text3)", fontSize: 13, padding: "20px 0", textAlign: "center" }}>
          Багцуудыг ачааллаж байна…
        </div>
      ) : (
        <>
          {/* Secret 18+ Plans (Top priority in Hentai-only mode) */}
          <div
            style={{
              display: "flex",
              flexDirection: "column",
              gap: 10,
              order: hentaiOnly ? 1 : 2,
            }}
          >
            <div
              style={{
                fontSize: 13.5,
                fontWeight: 700,
                color: "#fb7185",
                display: "flex",
                alignItems: "center",
                gap: 6,
              }}
            >
              <span>🔥</span>{" "}
              {hentaiOnly
                ? `Secret (18+ Хентай) багцууд (${secretPlans.length}) — Сайт дээр идэвхтэй`
                : `Secret (18+ Порн & Хентай) багцууд (${secretPlans.length})`}
            </div>
            {secretPlans.map((plan) => (
              <PlanEditorCard
                key={plan.id}
                plan={plan}
                savingId={savingId}
                deletingId={deletingId}
                confirmDeleteId={confirmDeleteId}
                onSetConfirmDelete={setConfirmDeleteId}
                onSave={handleSave}
                onDelete={handleDelete}
              />
            ))}
          </div>

          {/* Standard VIP Plans */}
          <div
            style={{
              display: "flex",
              flexDirection: "column",
              gap: 10,
              order: hentaiOnly ? 2 : 1,
              opacity: hentaiOnly ? 0.72 : 1,
            }}
          >
            <div
              style={{
                fontSize: 13.5,
                fontWeight: 700,
                color: "var(--gold)",
                display: "flex",
                alignItems: "center",
                gap: 6,
                flexWrap: "wrap",
              }}
            >
              <span>👑</span> Энгийн VIP багцууд ({standardPlans.length})
              {hentaiOnly && (
                <span
                  style={{
                    fontSize: 11,
                    fontWeight: 600,
                    color: "#fbbf24",
                    background: "rgba(245, 158, 11, 0.14)",
                    border: "1px solid rgba(245, 158, 11, 0.35)",
                    padding: "1px 8px",
                    borderRadius: 999,
                  }}
                >
                  🙈 Сайтаас түр нуусан
                </span>
              )}
            </div>
            {standardPlans.map((plan) => (
              <PlanEditorCard
                key={plan.id}
                plan={plan}
                savingId={savingId}
                deletingId={deletingId}
                confirmDeleteId={confirmDeleteId}
                onSetConfirmDelete={setConfirmDeleteId}
                onSave={handleSave}
                onDelete={handleDelete}
              />
            ))}
          </div>
        </>
      )}
    </div>
  );
}
