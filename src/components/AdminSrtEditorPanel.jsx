import { useState, useEffect, useMemo, useRef } from "react";
import {
  hasMongolSubtitle,
  loadMongolSubtitleText,
  loadSourceSubtitleText,
  uploadMongolSrtText,
  deleteMongolSubtitle,
  downloadMongolSrt,
  parseSrtBlocksDetailed,
  buildSrtFromEditableBlocks,
  shiftSrtBlocksTimestamps,
  replaceTextInSrtBlocks,
  formatSrtTimestamp,
} from "../utils/mongolSubtitles";

const PAGE_SIZE = 30;

export default function AdminSrtEditorPanel({
  subKey,
  mediaTitle = "",
  episodeLabel = "",
  onShowToast,
}) {
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [mode, setMode] = useState("cues"); // "cues" | "raw"
  const [blocks, setBlocks] = useState([]);
  const [sourceBlocks, setSourceBlocks] = useState([]);
  const [rawText, setRawText] = useState("");
  const [dirty, setDirty] = useState(false);
  const [hasEntry, setHasEntry] = useState(() => hasMongolSubtitle(subKey));
  const [search, setSearch] = useState("");
  const [findText, setFindText] = useState("");
  const [replaceText, setReplaceText] = useState("");
  const [caseSensitive, setCaseSensitive] = useState(false);
  const [customShift, setCustomShift] = useState("0.5");
  const [page, setPage] = useState(1);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const dirtyRef = useRef(dirty);
  dirtyRef.current = dirty;

  const loadSubtitles = async ({ forceReload = false } = {}) => {
    if (!subKey) return;
    if (!forceReload && dirtyRef.current) return;
    setLoading(true);
    setConfirmDelete(false);
    try {
      const [mnRaw, srcRaw] = await Promise.all([
        loadMongolSubtitleText(subKey),
        loadSourceSubtitleText(subKey),
      ]);
      const parsedMn = mnRaw ? parseSrtBlocksDetailed(mnRaw) : [];
      const parsedSrc = srcRaw ? parseSrtBlocksDetailed(srcRaw) : [];
      setBlocks(parsedMn);
      setSourceBlocks(parsedSrc);
      setRawText(mnRaw || "");
      setHasEntry(Boolean(mnRaw) || hasMongolSubtitle(subKey));
      setDirty(false);
      setPage(1);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    setDirty(false);
    dirtyRef.current = false;
    setSearch("");
    setPage(1);
    loadSubtitles({ forceReload: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [subKey]);

  useEffect(() => {
    const onSubChanged = () => {
      setHasEntry(hasMongolSubtitle(subKey));
      if (!dirtyRef.current) {
        loadSubtitles();
      }
    };
    window.addEventListener("streambert:mongol-subs-changed", onSubChanged);
    return () =>
      window.removeEventListener("streambert:mongol-subs-changed", onSubChanged);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [subKey]);

  const sourceByIndex = useMemo(() => {
    const map = new Map();
    sourceBlocks.forEach((b, idx) => map.set(idx, b.text));
    return map;
  }, [sourceBlocks]);

  const filteredEntries = useMemo(() => {
    const q = search.trim().toLowerCase();
    return blocks
      .map((b, idx) => ({ block: b, idx, srcText: sourceByIndex.get(idx) || "" }))
      .filter(({ block, idx, srcText }) => {
        if (!q) return true;
        return (
          String(idx + 1).includes(q) ||
          block.startStr.toLowerCase().includes(q) ||
          block.text.toLowerCase().includes(q) ||
          srcText.toLowerCase().includes(q)
        );
      });
  }, [blocks, search, sourceByIndex]);

  const totalPages = Math.max(1, Math.ceil(filteredEntries.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const visibleEntries = useMemo(() => {
    const start = (safePage - 1) * PAGE_SIZE;
    return filteredEntries.slice(start, start + PAGE_SIZE);
  }, [filteredEntries, safePage]);

  const handleSwitchMode = (nextMode) => {
    if (nextMode === mode) return;
    if (nextMode === "raw") {
      setRawText(buildSrtFromEditableBlocks(blocks));
    } else {
      setBlocks(parseSrtBlocksDetailed(rawText));
      setPage(1);
    }
    setMode(nextMode);
  };

  const handleCueChange = (idx, patch) => {
    setBlocks((prev) =>
      prev.map((b, i) => (i === idx ? { ...b, ...patch } : b)),
    );
    setDirty(true);
  };

  const handleDeleteCue = (idx) => {
    setBlocks((prev) => prev.filter((_, i) => i !== idx));
    setDirty(true);
  };

  const handleAddCue = () => {
    const last = blocks[blocks.length - 1];
    const startSec = last ? Number(last.endSec || 0) + 0.2 : 0;
    const endSec = startSec + 3;
    const startStr = formatSrtTimestamp(startSec);
    const endStr = formatSrtTimestamp(endSec);
    const nextBlocks = [
      ...blocks,
      {
        id: blocks.length + 1,
        startSec,
        endSec,
        startStr,
        endStr,
        timeLine: `${startStr} --> ${endStr}`,
        text: "Шинэ хадмалын мөр",
      },
    ];
    setBlocks(nextBlocks);
    setDirty(true);
    setSearch("");
    setPage(Math.max(1, Math.ceil(nextBlocks.length / PAGE_SIZE)));
  };

  const handleShiftTimes = (deltaSec) => {
    const delta = Number(deltaSec);
    if (!Number.isFinite(delta) || delta === 0) return;
    const baseBlocks =
      mode === "raw" ? parseSrtBlocksDetailed(rawText) : blocks;
    if (baseBlocks.length === 0) {
      onShowToast?.("⚠️ Цаг шилжүүлэх хадмал алга байна.");
      return;
    }
    const shifted = shiftSrtBlocksTimestamps(baseBlocks, delta);
    setBlocks(shifted);
    if (mode === "raw") {
      setRawText(buildSrtFromEditableBlocks(shifted));
    }
    setDirty(true);
    onShowToast?.(
      `⏱️ Бүх мөрийн цагийг ${delta > 0 ? `+${delta}` : delta} сек шилжүүллээ — «Хадгалах» дарж баталгаажуулна уу.`,
    );
  };

  const handleReplaceAll = () => {
    const needle = findText;
    if (!needle) {
      onShowToast?.("⚠️ Хайх үгээ оруулна уу.");
      return;
    }
    const baseBlocks =
      mode === "raw" ? parseSrtBlocksDetailed(rawText) : blocks;
    const res = replaceTextInSrtBlocks(baseBlocks, needle, replaceText, {
      caseSensitive,
    });
    if (res.replacedCount === 0) {
      onShowToast?.(`«${needle}» гэсэн үг хадмал дотор олдсонгүй.`);
      return;
    }
    setBlocks(res.blocks);
    if (mode === "raw") {
      setRawText(buildSrtFromEditableBlocks(res.blocks));
    }
    setDirty(true);
    onShowToast?.(
      `✓ ${res.affectedCues} мөрөнд «${needle}» → «${replaceText}» (${res.replacedCount} удаа) солигдлоо!`,
    );
  };

  const handleSave = async () => {
    const finalSrt =
      mode === "raw" ? rawText.trim() : buildSrtFromEditableBlocks(blocks);
    if (!finalSrt || !finalSrt.includes("-->")) {
      onShowToast?.("⚠️ Хүчинтэй .SRT хадмал мөр алга байна.");
      return;
    }
    setSaving(true);
    try {
      const normalizedBlocks = parseSrtBlocksDetailed(finalSrt);
      const cleanSrt =
        normalizedBlocks.length > 0
          ? buildSrtFromEditableBlocks(normalizedBlocks)
          : finalSrt;
      await uploadMongolSrtText({
        key: subKey,
        srtContent: cleanSrt,
        fileName: `${subKey}.mn.srt`,
        title: `${mediaTitle} ${episodeLabel}`.trim(),
      });
      setBlocks(normalizedBlocks);
      setRawText(cleanSrt);
      setHasEntry(true);
      setDirty(false);
      onShowToast?.(
        `✓ ${episodeLabel || "Кино"}-ийн .SRT хадмал амжилттай хадгалагдаж синк хийгдлээ!`,
      );
    } catch (err) {
      onShowToast?.(`⚠️ Хадмал хадгалах алдаа: ${err?.message || "алдаа"}`);
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    await deleteMongolSubtitle(subKey);
    setBlocks([]);
    setRawText("");
    setHasEntry(false);
    setDirty(false);
    setConfirmDelete(false);
    onShowToast?.(`🗑 ${episodeLabel || "Кино"}-ийн .SRT хадмал устгагдлаа.`);
  };

  return (
    <div
      style={{
        marginTop: 14,
        background: "rgba(15, 23, 42, 0.55)",
        border: dirty
          ? "1px solid rgba(245, 197, 24, 0.5)"
          : "1px solid var(--border)",
        borderRadius: 10,
        padding: "13px 15px",
      }}
    >
      {/* Header Row */}
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          flexWrap: "wrap",
          gap: 8,
          marginBottom: 10,
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
          <span style={{ fontSize: 13, fontWeight: 700, color: "#fff" }}>
            ✏️ .SRT Хадмал Засварлагч
          </span>
          <span
            style={{
              fontSize: 11,
              fontWeight: 700,
              padding: "2px 8px",
              borderRadius: 999,
              background: hasEntry
                ? "rgba(72,199,116,0.18)"
                : "rgba(255,255,255,0.07)",
              color: hasEntry ? "#6ee7b7" : "var(--text3)",
            }}
          >
            {episodeLabel || subKey} • {blocks.length} мөр
          </span>
          {dirty && (
            <span
              style={{
                fontSize: 11,
                fontWeight: 700,
                color: "#fde047",
              }}
            >
              ● Хадгалаагүй өөрчлөлт байна
            </span>
          )}
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
          <button
            type="button"
            className={mode === "cues" ? "btn btn-primary" : "btn btn-ghost"}
            onClick={() => handleSwitchMode("cues")}
            style={{ padding: "4px 10px", fontSize: 11.5 }}
          >
            📋 Мөрөөр засах
          </button>
          <button
            type="button"
            className={mode === "raw" ? "btn btn-primary" : "btn btn-ghost"}
            onClick={() => handleSwitchMode("raw")}
            style={{ padding: "4px 10px", fontSize: 11.5 }}
          >
            📄 Түүхий .SRT
          </button>
          {hasEntry && (
            <button
              type="button"
              className="btn btn-ghost"
              onClick={() => downloadMongolSrt(subKey)}
              style={{ padding: "4px 9px", fontSize: 11.5 }}
              title=".SRT файл татах"
            >
              ⬇ Татах
            </button>
          )}
          <button
            type="button"
            className="btn btn-primary"
            disabled={saving}
            onClick={handleSave}
            style={{
              padding: "5px 12px",
              fontSize: 11.5,
              fontWeight: 700,
              background: dirty
                ? "linear-gradient(135deg, #10b981, #059669)"
                : undefined,
              border: dirty ? "none" : undefined,
            }}
          >
            {saving ? "⏳ Хадгалж байна…" : "💾 .SRT Хадгалах"}
          </button>
        </div>
      </div>

      {/* Sync Shift + Find/Replace Tools */}
      <div
        style={{
          display: "flex",
          flexDirection: "column",
          gap: 8,
          marginBottom: 12,
          padding: "9px 11px",
          borderRadius: 8,
          background: "rgba(0,0,0,0.28)",
          border: "1px solid rgba(255,255,255,0.08)",
        }}
      >
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            flexWrap: "wrap",
            gap: 8,
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: 5, flexWrap: "wrap" }}>
            <span style={{ fontSize: 11.5, color: "var(--text2)", fontWeight: 600 }}>
              ⏱️ Цаг тааруулах (Бүх мөр):
            </span>
            {[-2, -0.5, 0.5, 2].map((d) => (
              <button
                key={d}
                type="button"
                className="btn btn-ghost"
                onClick={() => handleShiftTimes(d)}
                style={{ padding: "3px 8px", fontSize: 11 }}
              >
                {d > 0 ? `+${d}с` : `${d}с`}
              </button>
            ))}
            <input
              type="number"
              step="0.1"
              className="apikey-input"
              style={{
                width: 64,
                marginBottom: 0,
                padding: "3px 6px",
                fontSize: 11.5,
              }}
              value={customShift}
              onChange={(e) => setCustomShift(e.target.value)}
            />
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => handleShiftTimes(parseFloat(customShift))}
              style={{ padding: "3px 9px", fontSize: 11 }}
            >
              Шилжүүлэх
            </button>
          </div>

          <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
            <button
              type="button"
              className="btn btn-ghost"
              onClick={handleAddCue}
              style={{ padding: "3px 9px", fontSize: 11, color: "#6ee7b7" }}
            >
              ➕ Мөр нэмэх
            </button>
            {hasEntry &&
              (confirmDelete ? (
                <div style={{ display: "inline-flex", gap: 4, alignItems: "center" }}>
                  <button
                    type="button"
                    onClick={handleDelete}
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
                    Тийм, устгах
                  </button>
                  <button
                    type="button"
                    className="btn btn-ghost"
                    onClick={() => setConfirmDelete(false)}
                    style={{ padding: "3px 7px", fontSize: 11 }}
                  >
                    Болих
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  className="btn btn-ghost"
                  onClick={() => setConfirmDelete(true)}
                  style={{ padding: "3px 8px", fontSize: 11, color: "#ff6b6b" }}
                >
                  🗑 Устгах
                </button>
              ))}
          </div>
        </div>

        {/* Search & Find/Replace */}
        <div
          style={{
            display: "grid",
            gridTemplateColumns: "repeat(auto-fit, minmax(170px, 1fr))",
            gap: 6,
            alignItems: "center",
          }}
        >
          <input
            className="apikey-input"
            style={{ marginBottom: 0, padding: "5px 9px", fontSize: 11.5 }}
            placeholder="🔍 Мөр хайх (текст, цаг, дугаар)..."
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(1);
            }}
          />
          <input
            className="apikey-input"
            style={{ marginBottom: 0, padding: "5px 9px", fontSize: 11.5 }}
            placeholder="Олох үг (ж: буруу нэр)..."
            value={findText}
            onChange={(e) => setFindText(e.target.value)}
          />
          <input
            className="apikey-input"
            style={{ marginBottom: 0, padding: "5px 9px", fontSize: 11.5 }}
            placeholder="Солих үг (ж: зөв нэр)..."
            value={replaceText}
            onChange={(e) => setReplaceText(e.target.value)}
          />
          <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
            <label
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: 4,
                fontSize: 11,
                color: "var(--text3)",
                cursor: "pointer",
                whiteSpace: "nowrap",
              }}
              title="Том жижиг үсэг ялгах"
            >
              <input
                type="checkbox"
                checked={caseSensitive}
                onChange={(e) => setCaseSensitive(e.target.checked)}
              />
              Аа
            </label>
            <button
              type="button"
              className="btn btn-secondary"
              onClick={handleReplaceAll}
              style={{
                flex: 1,
                padding: "5px 9px",
                fontSize: 11.5,
                justifyContent: "center",
              }}
            >
              🔄 Бүгдийг солих
            </button>
          </div>
        </div>
      </div>

      {/* Main Content */}
      {loading ? (
        <div style={{ padding: "18px 0", textAlign: "center", fontSize: 12.5, color: "var(--text3)" }}>
          Хадмалын мөрүүдийг ачааллаж байна…
        </div>
      ) : mode === "raw" ? (
        <div>
          <textarea
            className="apikey-input"
            style={{
              width: "100%",
              minHeight: 280,
              marginBottom: 0,
              fontFamily: "monospace",
              fontSize: 12,
              lineHeight: 1.45,
              resize: "vertical",
            }}
            placeholder={"1\n00:00:01,000 --> 00:00:04,000\nЭнд .SRT хадмалын текстээ наах эсвэл бичнэ үү..."}
            value={rawText}
            onChange={(e) => {
              setRawText(e.target.value);
              setDirty(true);
            }}
          />
        </div>
      ) : visibleEntries.length === 0 ? (
        <div
          style={{
            padding: "20px 14px",
            textAlign: "center",
            borderRadius: 8,
            border: "1px dashed var(--border)",
            color: "var(--text3)",
            fontSize: 12.5,
          }}
        >
          {blocks.length === 0
            ? "Энэ анги/кинонд одоогоор .SRT хадмал алга байна. Дээрээс AI орчуулагч ажиллуулах, .SRT файл оруулах, эсвэл «➕ Мөр нэмэх» / «📄 Түүхий .SRT» дарж шууд бичиж болно."
            : "Хайлтад тохирох мөр олдсонгүй."}
        </div>
      ) : (
        <div style={{ display: "flex", flexDirection: "column", gap: 7 }}>
          {visibleEntries.map(({ block, idx, srcText }) => (
            <div
              key={`${idx}_${block.startStr}`}
              style={{
                background: "rgba(0,0,0,0.26)",
                border: "1px solid rgba(255,255,255,0.08)",
                borderRadius: 8,
                padding: "8px 10px",
                display: "flex",
                flexDirection: "column",
                gap: 5,
              }}
            >
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: 6,
                  flexWrap: "wrap",
                }}
              >
                <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                  <span
                    style={{
                      fontSize: 11,
                      fontWeight: 700,
                      color: "#63cab7",
                      minWidth: 32,
                    }}
                  >
                    #{idx + 1}
                  </span>
                  <input
                    className="apikey-input"
                    style={{
                      width: 108,
                      marginBottom: 0,
                      padding: "3px 6px",
                      fontSize: 11,
                      fontFamily: "monospace",
                    }}
                    value={block.startStr}
                    onChange={(e) =>
                      handleCueChange(idx, { startStr: e.target.value })
                    }
                  />
                  <span style={{ fontSize: 11, color: "var(--text3)" }}>→</span>
                  <input
                    className="apikey-input"
                    style={{
                      width: 108,
                      marginBottom: 0,
                      padding: "3px 6px",
                      fontSize: 11,
                      fontFamily: "monospace",
                    }}
                    value={block.endStr}
                    onChange={(e) =>
                      handleCueChange(idx, { endStr: e.target.value })
                    }
                  />
                </div>
                <button
                  type="button"
                  className="btn btn-ghost"
                  onClick={() => handleDeleteCue(idx)}
                  style={{ padding: "2px 6px", fontSize: 11, color: "#ff6b6b" }}
                  title="Энэ мөрийг устгах"
                >
                  ✕
                </button>
              </div>

              {srcText && (
                <div
                  style={{
                    fontSize: 11,
                    color: "var(--text3)",
                    paddingLeft: 2,
                    lineHeight: 1.35,
                  }}
                >
                  Эх мөр: {srcText}
                </div>
              )}

              <textarea
                className="apikey-input"
                rows={Math.min(3, Math.max(1, block.text.split("\n").length))}
                style={{
                  width: "100%",
                  marginBottom: 0,
                  padding: "6px 9px",
                  fontSize: 12.5,
                  resize: "vertical",
                  fontFamily: "var(--font-body)",
                  lineHeight: 1.4,
                }}
                value={block.text}
                onChange={(e) => handleCueChange(idx, { text: e.target.value })}
              />
            </div>
          ))}

          {/* Pagination */}
          {totalPages > 1 && (
            <div
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                paddingTop: 6,
                fontSize: 12,
                color: "var(--text2)",
              }}
            >
              <button
                type="button"
                className="btn btn-ghost"
                disabled={safePage <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                style={{ padding: "4px 10px", fontSize: 11.5 }}
              >
                ← Өмнөх
              </button>
              <span>
                Хуудас {safePage} / {totalPages} ({filteredEntries.length} мөр)
              </span>
              <button
                type="button"
                className="btn btn-ghost"
                disabled={safePage >= totalPages}
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                style={{ padding: "4px 10px", fontSize: 11.5 }}
              >
                Дараагийн →
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
