import { useState, useMemo, useEffect } from "react";
import {
  HENTAI_GENRES,
  getDefaultHentaiCategoryLabels,
  getHentaiCategoryLabelOverrides,
  hasRemoteCategoryLabelsSynced,
  saveHentaiCategoryLabelOverrides,
  resetHentaiCategoryLabelOverrides,
  syncHentaiCategoryLabelsFromSupabase,
  getItemHentaiGenres,
} from "../utils/adminCatalog";

function buildDraftMap(overrides) {
  const defaults = getDefaultHentaiCategoryLabels();
  const map = {};
  for (const g of HENTAI_GENRES) {
    const def = defaults[g.id] || g;
    const ov = overrides?.[g.id] || {};
    map[g.id] = {
      shortLabel: ov.shortLabel ?? def.shortLabel ?? "",
      label: ov.label ?? def.label ?? "",
      subtitle: ov.subtitle ?? def.subtitle ?? "",
    };
  }
  return map;
}

export default function AdminCategoryLabelsTab({ catalog = [], onToast }) {
  const defaults = useMemo(() => getDefaultHentaiCategoryLabels(), []);
  const [savedOverrides, setSavedOverrides] = useState(() =>
    getHentaiCategoryLabelOverrides(),
  );
  const [drafts, setDrafts] = useState(() =>
    buildDraftMap(getHentaiCategoryLabelOverrides()),
  );
  const [query, setQuery] = useState("");
  const [filterMode, setFilterMode] = useState("all"); // "all" | "populated" | "customized"
  const [saving, setSaving] = useState(false);
  const [syncError, setSyncError] = useState("");
  const [remoteSynced, setRemoteSynced] = useState(() =>
    hasRemoteCategoryLabelsSynced(),
  );

  // Pull freshest Supabase overrides when opening tab; if remote has none yet
  // but this browser already has unsynced local translations, auto-upload them.
  useEffect(() => {
    let active = true;
    void (async () => {
      const remote = await syncHentaiCategoryLabelsFromSupabase();
      if (!active) return;
      const isSynced = hasRemoteCategoryLabelsSynced();
      setSavedOverrides(remote);
      setDrafts(buildDraftMap(remote));
      setRemoteSynced(isSynced);
      if (!isSynced && Object.keys(remote || {}).length > 0) {
        const res = await saveHentaiCategoryLabelOverrides(remote);
        if (!active) return;
        setRemoteSynced(Boolean(res.synced));
        if (res.synced) {
          setSyncError("");
          onToast?.("☁️ Таны орчуулгууд Supabase руу автоматаар хадгалагдлаа!");
        } else if (res.error) {
          setSyncError(res.error);
        }
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  const catCounts = useMemo(() => {
    const map = new Map();
    for (const item of catalog) {
      for (const g of getItemHentaiGenres(item)) {
        map.set(g.id, (map.get(g.id) || 0) + 1);
      }
    }
    return map;
  }, [catalog]);

  const computePendingOverrides = (currentDrafts) => {
    const out = {};
    for (const g of HENTAI_GENRES) {
      const def = defaults[g.id];
      const d = currentDrafts[g.id];
      if (!def || !d) continue;
      const patch = {};
      const cleanShort = d.shortLabel.trim();
      const cleanLabel = d.label.trim();
      const cleanSub = d.subtitle.trim();
      if (cleanShort && cleanShort !== def.shortLabel) {
        patch.shortLabel = cleanShort;
      }
      if (cleanLabel && cleanLabel !== def.label) {
        patch.label = cleanLabel;
      }
      if (cleanSub && cleanSub !== def.subtitle) {
        patch.subtitle = cleanSub;
      }
      if (Object.keys(patch).length > 0) {
        out[g.id] = patch;
      }
    }
    return out;
  };

  const pendingOverrides = useMemo(
    () => computePendingOverrides(drafts),
    [drafts, defaults],
  );

  const dirtyCount = useMemo(() => {
    let n = 0;
    for (const g of HENTAI_GENRES) {
      const a = pendingOverrides[g.id] || {};
      const b = savedOverrides[g.id] || {};
      if (
        (a.shortLabel || "") !== (b.shortLabel || "") ||
        (a.label || "") !== (b.label || "") ||
        (a.subtitle || "") !== (b.subtitle || "")
      ) {
        n++;
      }
    }
    return n;
  }, [pendingOverrides, savedOverrides]);

  const populatedCount = useMemo(
    () => HENTAI_GENRES.filter((g) => (catCounts.get(g.id) || 0) > 0).length,
    [catCounts],
  );
  const customizedCount = Object.keys(pendingOverrides).length;

  const visibleGenres = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = HENTAI_GENRES.filter((g) => {
      const count = catCounts.get(g.id) || 0;
      const isCustomized = Boolean(pendingOverrides[g.id]);
      if (filterMode === "populated" && count === 0) return false;
      if (filterMode === "customized" && !isCustomized) return false;
      if (!q) return true;
      const d = drafts[g.id] || {};
      const hay = [
        g.id,
        g.enLabel,
        g.label,
        g.shortLabel,
        d.label,
        d.shortLabel,
        d.subtitle,
        ...(g.keywords || []),
      ]
        .filter(Boolean)
        .join(" ")
        .toLowerCase();
      return hay.includes(q);
    });

    // Populated categories first (so active site pills are right at the top!), then default order
    return [...list].sort((a, b) => {
      const ca = catCounts.get(a.id) || 0;
      const cb = catCounts.get(b.id) || 0;
      if (cb !== ca) return cb - ca;
      return 0;
    });
  }, [query, filterMode, catCounts, pendingOverrides, drafts]);

  const updateField = (catId, field, value) => {
    setDrafts((prev) => {
      const cur = prev[catId] || { shortLabel: "", label: "", subtitle: "" };
      const next = { ...cur, [field]: value };
      // If user edits shortLabel and label previously matched shortLabel, keep them in sync effortlessly
      if (field === "shortLabel" && cur.label === cur.shortLabel) {
        next.label = value;
      }
      return { ...prev, [catId]: next };
    });
  };

  const handleSaveAll = async () => {
    if (saving) return;
    setSaving(true);
    try {
      const res = await saveHentaiCategoryLabelOverrides(pendingOverrides);
      setSavedOverrides(res.overrides);
      setDrafts(buildDraftMap(res.overrides));
      if (res.synced) {
        setRemoteSynced(true);
        setSyncError("");
        onToast?.(
          "✓ Ангиллын Монгол орчуулгууд Supabase-д хадгалагдаж бүх хэрэглэгчдэд шинэчлэгдлээ!",
        );
      } else {
        setRemoteSynced(false);
        const errText = res.error || "Supabase холболт эсвэл эрх амжилтгүй";
        setSyncError(errText);
        onToast?.(
          "⚠ Зөвхөн энэ төхөөрөмж дээр хадгалагдлаа — Supabase алдаа: " + errText,
        );
      }
    } finally {
      setSaving(false);
    }
  };

  const handleResetSingle = async (catId) => {
    const def = defaults[catId];
    if (!def) return;
    setDrafts((prev) => ({
      ...prev,
      [catId]: {
        shortLabel: def.shortLabel,
        label: def.label,
        subtitle: def.subtitle,
      },
    }));
    if (savedOverrides[catId]) {
      const res = await resetHentaiCategoryLabelOverrides(catId);
      setSavedOverrides(res.overrides);
      onToast?.("↺ Ангиллын нэрийг анхны орчуулга руу буцаалаа");
    }
  };

  const handleResetAll = async () => {
    if (
      typeof window !== "undefined" &&
      !window.confirm(
        "Бүх ангиллын өөрчилсөн нэрийг анхны орчуулга руу буцаах уу?",
      )
    ) {
      return;
    }
    setSaving(true);
    try {
      const res = await resetHentaiCategoryLabelOverrides(null);
      setSavedOverrides(res.overrides);
      setDrafts(buildDraftMap(res.overrides));
      onToast?.("↺ Бүх ангиллын нэрийг анхны утга руу буцаалаа");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      {/* Top Toolbar */}
      <div
        style={{
          background: "var(--surface)",
          border: "1px solid var(--border)",
          borderRadius: 14,
          padding: "16px 20px",
          display: "flex",
          flexDirection: "column",
          gap: 12,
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
          <div>
            <div
              style={{
                display: "flex",
                alignItems: "center",
                gap: 8,
                flexWrap: "wrap",
              }}
            >
              <div style={{ fontSize: 16.5, fontWeight: 700, color: "#fff" }}>
                🏷️ Ангиллын орчуулга засах ({HENTAI_GENRES.length})
              </div>
              {remoteSynced ? (
                <span
                  style={{
                    fontSize: 11,
                    fontWeight: 700,
                    padding: "2px 8px",
                    borderRadius: 999,
                    background: "rgba(34, 197, 94, 0.14)",
                    border: "1px solid rgba(34, 197, 94, 0.35)",
                    color: "#86efac",
                  }}
                >
                  ☁️ Supabase синк идэвхтэй
                </span>
              ) : customizedCount > 0 ? (
                <span
                  style={{
                    fontSize: 11,
                    fontWeight: 700,
                    padding: "2px 8px",
                    borderRadius: 999,
                    background: "rgba(245, 158, 11, 0.15)",
                    border: "1px solid rgba(245, 158, 11, 0.45)",
                    color: "#fde68a",
                  }}
                >
                  ⚠ Зөвхөн энэ хөтөч дээр — «Хадгалах» дарж бүх сайт руу илгээнэ үү
                </span>
              ) : null}
            </div>
            <div style={{ fontSize: 12.5, color: "var(--text3)", marginTop: 3 }}>
              Товч нэр нь товчнууд болон карт дээр, Бүтэн нэр нь мөрийн гарчиг
              болон Ангилал хуудас дээр харагдана. Хадгалахад бүх хэрэглэгчдэд
              шууд шинэчлэгдэнэ.
            </div>
          </div>

          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
            {customizedCount > 0 && (
              <button
                type="button"
                className="btn btn-ghost"
                disabled={saving}
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(
                      JSON.stringify(pendingOverrides, null, 2),
                    );
                    onToast?.("📋 Орчуулгын JSON хуулагдлаа");
                  } catch {
                    onToast?.("⚠ Хуулж чадсангүй");
                  }
                }}
                style={{ padding: "8px 11px", fontSize: 12 }}
                title="Бүх өөрчилсөн орчуулгыг JSON хэлбэрээр хуулах"
              >
                📋 JSON хуулах
              </button>
            )}
            <button
              type="button"
              className="btn btn-ghost"
              disabled={saving}
              onClick={async () => {
                const raw =
                  typeof window !== "undefined"
                    ? window.prompt("Хуулсан ангиллын JSON-оо энд буулгана уу:")
                    : null;
                if (!raw) return;
                try {
                  const parsed = JSON.parse(raw);
                  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
                    onToast?.("⚠ Буруу JSON формат байна");
                    return;
                  }
                  setSaving(true);
                  const res = await saveHentaiCategoryLabelOverrides(parsed);
                  setSavedOverrides(res.overrides);
                  setDrafts(buildDraftMap(res.overrides));
                  setRemoteSynced(Boolean(res.synced));
                  setSyncError(res.synced ? "" : res.error || "");
                  onToast?.(
                    res.synced
                      ? "✓ Орчуулгууд орж Supabase-д хадгалагдлаа!"
                      : "⚠ Энэ төхөөрөмжид орсон ч Supabase алдаа: " +
                          (res.error || "холболт амжилтгүй"),
                  );
                } catch {
                  onToast?.("⚠ JSON уншиж чадсангүй");
                } finally {
                  setSaving(false);
                }
              }}
              style={{ padding: "8px 11px", fontSize: 12 }}
              title="JSON-оос орчуулга шууд оруулах"
            >
              📥 JSON оруулах
            </button>
            {customizedCount > 0 && (
              <button
                type="button"
                className="btn btn-ghost"
                disabled={saving}
                onClick={handleResetAll}
                style={{ padding: "8px 13px", fontSize: 12.5 }}
              >
                ↺ Бүгдийг буцаах
              </button>
            )}
            <button
              type="button"
              className="btn btn-primary"
              disabled={saving}
              onClick={handleSaveAll}
              style={{
                padding: "9px 18px",
                fontSize: 13,
                fontWeight: 700,
                background:
                  dirtyCount > 0 || (!remoteSynced && customizedCount > 0)
                    ? "linear-gradient(135deg, #f43f5e, #e11d48)"
                    : undefined,
              }}
            >
              {saving
                ? "⏳ Хадгалж байна…"
                : dirtyCount > 0
                  ? `💾 Хадгалах (${dirtyCount} өөрчлөлт)`
                  : !remoteSynced && customizedCount > 0
                    ? `☁️ Сайт руу илгээх (${customizedCount})`
                    : "💾 Хадгалах"}
            </button>
          </div>
        </div>

        {syncError && (
          <div
            style={{
              padding: "10px 14px",
              borderRadius: 10,
              background: "rgba(239, 68, 68, 0.14)",
              border: "1px solid rgba(239, 68, 68, 0.45)",
              color: "#fca5a5",
              fontSize: 12.5,
              lineHeight: 1.5,
            }}
          >
            <strong>⚠ Supabase хадгалалтын алдаа:</strong> {syncError}
          </div>
        )}

        {/* Search + Filter Chips */}
        <div
          style={{
            display: "flex",
            gap: 8,
            flexWrap: "wrap",
            alignItems: "center",
          }}
        >
          <input
            type="search"
            className="apikey-input"
            style={{
              flex: "1 1 240px",
              marginBottom: 0,
              padding: "8px 13px",
              fontSize: 13,
            }}
            placeholder="Ангилал хайх (жнь: Creampie, Anal, NTR, Урвалт, Үйлчлэгч...)"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          {[
            { id: "all", label: `Бүгд (${HENTAI_GENRES.length})` },
            { id: "populated", label: `🎬 Контенттой (${populatedCount})` },
            { id: "customized", label: `✏️ Зассан (${customizedCount})` },
          ].map((f) => {
            const active = filterMode === f.id;
            return (
              <button
                key={f.id}
                type="button"
                onClick={() => setFilterMode(f.id)}
                style={{
                  padding: "6px 12px",
                  borderRadius: 999,
                  fontSize: 12,
                  fontWeight: 600,
                  cursor: "pointer",
                  border: active
                    ? "1px solid var(--red)"
                    : "1px solid var(--border)",
                  background: active
                    ? "rgba(229, 9, 20, 0.2)"
                    : "var(--surface2)",
                  color: active ? "#fff" : "var(--text2)",
                }}
              >
                {f.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Category Rows List */}
      {visibleGenres.length === 0 ? (
        <div
          style={{
            padding: "32px 16px",
            textAlign: "center",
            color: "var(--text3)",
            background: "var(--surface)",
            border: "1px solid var(--border)",
            borderRadius: 12,
            fontSize: 13.5,
          }}
        >
          Тохирох ангилал олдсонгүй.
        </div>
      ) : (
        <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
          {visibleGenres.map((genre) => {
            const count = catCounts.get(genre.id) || 0;
            const d = drafts[genre.id] || {
              shortLabel: genre.shortLabel,
              label: genre.label,
              subtitle: genre.subtitle,
            };
            const isCustomized = Boolean(pendingOverrides[genre.id]);
            return (
              <div
                key={genre.id}
                style={{
                  background: "var(--surface)",
                  border: isCustomized
                    ? "1px solid rgba(244, 63, 94, 0.45)"
                    : "1px solid var(--border)",
                  borderRadius: 12,
                  padding: "12px 14px",
                  display: "grid",
                  gridTemplateColumns: "minmax(150px, 200px) 1fr",
                  gap: 12,
                  alignItems: "center",
                }}
              >
                {/* Left: Original English tag + count */}
                <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                    <span
                      style={{
                        fontSize: 11,
                        fontWeight: 800,
                        letterSpacing: 0.4,
                        padding: "2px 8px",
                        borderRadius: 999,
                        background: genre.accentBg,
                        border: `1px solid ${genre.accent}`,
                        color: "#fff",
                      }}
                    >
                      {genre.enLabel}
                    </span>
                    {count > 0 && (
                      <span
                        style={{
                          fontSize: 11,
                          fontWeight: 700,
                          color: "#6ee7b7",
                          background: "rgba(16, 185, 129, 0.14)",
                          padding: "1px 7px",
                          borderRadius: 999,
                        }}
                      >
                        🎬 {count}
                      </span>
                    )}
                  </div>
                  <div style={{ fontSize: 11, color: "var(--text3)" }}>
                    Анхны: {defaults[genre.id]?.shortLabel}
                  </div>
                  {isCustomized && (
                    <button
                      type="button"
                      onClick={() => handleResetSingle(genre.id)}
                      style={{
                        alignSelf: "flex-start",
                        background: "none",
                        border: "none",
                        padding: 0,
                        color: "#fda4af",
                        fontSize: 11,
                        fontWeight: 600,
                        cursor: "pointer",
                      }}
                    >
                      ↺ Анхны утга руу буцаах
                    </button>
                  )}
                </div>

                {/* Right: Editable Mongolian Fields */}
                <div
                  style={{
                    display: "grid",
                    gridTemplateColumns:
                      "repeat(auto-fit, minmax(170px, 1fr))",
                    gap: 8,
                  }}
                >
                  <label style={{ display: "flex", flexDirection: "column", gap: 3 }}>
                    <span style={{ fontSize: 10.5, fontWeight: 700, color: "var(--text3)" }}>
                      Товч нэр (товч / карт дээр)
                    </span>
                    <input
                      className="apikey-input"
                      style={{ marginBottom: 0, padding: "7px 10px", fontSize: 13 }}
                      value={d.shortLabel}
                      placeholder={defaults[genre.id]?.shortLabel}
                      onChange={(e) =>
                        updateField(genre.id, "shortLabel", e.target.value)
                      }
                    />
                  </label>

                  <label style={{ display: "flex", flexDirection: "column", gap: 3 }}>
                    <span style={{ fontSize: 10.5, fontWeight: 700, color: "var(--text3)" }}>
                      Бүтэн нэр (гарчиг дээр)
                    </span>
                    <input
                      className="apikey-input"
                      style={{ marginBottom: 0, padding: "7px 10px", fontSize: 13 }}
                      value={d.label}
                      placeholder={defaults[genre.id]?.label}
                      onChange={(e) =>
                        updateField(genre.id, "label", e.target.value)
                      }
                    />
                  </label>

                  <label style={{ display: "flex", flexDirection: "column", gap: 3 }}>
                    <span style={{ fontSize: 10.5, fontWeight: 700, color: "var(--text3)" }}>
                      Товч тайлбар
                    </span>
                    <input
                      className="apikey-input"
                      style={{ marginBottom: 0, padding: "7px 10px", fontSize: 12.5 }}
                      value={d.subtitle}
                      placeholder={defaults[genre.id]?.subtitle}
                      onChange={(e) =>
                        updateField(genre.id, "subtitle", e.target.value)
                      }
                    />
                  </label>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Bottom Save Bar when scrolled */}
      {dirtyCount > 0 && (
        <div
          style={{
            position: "sticky",
            bottom: 14,
            zIndex: 40,
            background: "rgba(17, 17, 25, 0.96)",
            backdropFilter: "blur(12px)",
            border: "1px solid rgba(244, 63, 94, 0.55)",
            borderRadius: 12,
            padding: "11px 16px",
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 12,
            flexWrap: "wrap",
            boxShadow: "0 12px 32px rgba(0,0,0,0.6)",
          }}
        >
          <span style={{ fontSize: 13, fontWeight: 600, color: "#fecdd3" }}>
            ✏️ {dirtyCount} ангиллын нэр өөрчлөгдсөн байна — хадгалах уу?
          </span>
          <button
            type="button"
            className="btn btn-primary"
            disabled={saving}
            onClick={handleSaveAll}
            style={{
              padding: "8px 18px",
              fontSize: 13,
              fontWeight: 700,
              background: "linear-gradient(135deg, #f43f5e, #e11d48)",
            }}
          >
            {saving ? "⏳ Хадгалж байна…" : "💾 Өөрчлөлтүүдийг хадгалах"}
          </button>
        </div>
      )}
    </div>
  );
}
