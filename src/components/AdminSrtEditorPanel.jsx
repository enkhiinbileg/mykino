import { useState, useEffect, useMemo, useRef } from "react";
import { isSupabaseReady } from "../utils/supabase";
import {
  hasMongolSubtitle,
  getMongolSubtitleEntry,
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
  parseSrtTimestamp,
  analyzeSubtitleBlockQuality,
  polishSrtBlocksNetflixQc,
  detectStretchedAsrLeadIns,
  findSubtitleGaps,
} from "../utils/mongolSubtitles";

const PAGE_SIZE = 30;

export default function AdminSrtEditorPanel({
  subKey,
  mediaTitle = "",
  episodeLabel = "",
  embedded = false,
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
  const [saveError, setSaveError] = useState("");
  const [onlyQcIssues, setOnlyQcIssues] = useState(false);
  const [pinnedEditedIndices, setPinnedEditedIndices] = useState(() => new Set());

  const dirtyRef = useRef(dirty);
  dirtyRef.current = dirty;
  const savingSelfRef = useRef(false);
  const mountedRef = useRef(true);
  const loadSeqRef = useRef(0);
  const lastLoadedSigRef = useRef("");

  const getSubEntrySig = (key) => {
    const entry = getMongolSubtitleEntry(key);
    return entry ? `${key}:${Number(entry.updatedAt) || 1}:${entry.srtUrl || ""}` : `${key}:none`;
  };

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const loadSubtitles = async ({ forceReload = false, forceRemote = true } = {}) => {
    if (!subKey) return;
    if (!forceReload && dirtyRef.current) return;
    const seq = ++loadSeqRef.current;
    setLoading(true);
    setConfirmDelete(false);
    setSaveError("");
    try {
      const [mnRaw, srcRaw] = await Promise.all([
        loadMongolSubtitleText(subKey, { forceRemote }),
        loadSourceSubtitleText(subKey),
      ]);
      if (!mountedRef.current || seq !== loadSeqRef.current) return;
      const parsedMn = mnRaw ? parseSrtBlocksDetailed(mnRaw) : [];
      const parsedSrc = srcRaw ? parseSrtBlocksDetailed(srcRaw) : [];
      setBlocks(parsedMn);
      setSourceBlocks(parsedSrc);
      setRawText(mnRaw || "");
      setHasEntry(Boolean(mnRaw) || hasMongolSubtitle(subKey));
      lastLoadedSigRef.current = getSubEntrySig(subKey);
      dirtyRef.current = false;
      setDirty(false);
      setPage(1);
    } finally {
      if (mountedRef.current && seq === loadSeqRef.current) {
        setLoading(false);
      }
    }
  };

  useEffect(() => {
    setDirty(false);
    dirtyRef.current = false;
    setSearch("");
    setPage(1);
    loadSubtitles({ forceReload: true, forceRemote: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [subKey]);

  useEffect(() => {
    const onSubChanged = (e) => {
      const existsNow = hasMongolSubtitle(subKey);
      setHasEntry(existsNow);
      if (savingSelfRef.current) return;
      const changedKey = e?.detail?.key;
      if (changedKey && changedKey === subKey) {
        // External file upload/replacement for THIS exact episode -> always reload fresh cues
        loadSubtitles({ forceReload: true, forceRemote: false });
        return;
      }
      if (!changedKey && !dirtyRef.current) {
        const nextSig = getSubEntrySig(subKey);
        if (nextSig !== lastLoadedSigRef.current) {
          loadSubtitles({ forceReload: false, forceRemote: false });
        }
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

  const stretchedAnalysis = useMemo(
    () => detectStretchedAsrLeadIns(blocks),
    [blocks],
  );

  const missingGaps = useMemo(
    () => findSubtitleGaps(blocks, { minGapSec: 25 }),
    [blocks],
  );

  const qcByIndex = useMemo(
    () =>
      blocks.map((b, idx) =>
        analyzeSubtitleBlockQuality(b, {
          stretchedInfo: stretchedAnalysis.recommendations.get(idx) || null,
        }),
      ),
    [blocks, stretchedAnalysis],
  );

  const qcSummary = useMemo(() => {
    let issueCues = 0;
    let longLines = 0;
    let fastCps = 0;
    let tooShort = 0;
    let stretchedStart = 0;
    let placeholders = 0;
    for (const q of qcByIndex) {
      if (q.issues.length > 0) issueCues += 1;
      if (q.issues.includes("long_line")) longLines += 1;
      if (q.issues.includes("fast_cps")) fastCps += 1;
      if (q.issues.includes("too_short")) tooShort += 1;
      if (q.issues.includes("stretched_start")) stretchedStart += 1;
      if (q.issues.includes("placeholder")) placeholders += 1;
    }
    return {
      issueCues,
      longLines,
      fastCps,
      tooShort,
      stretchedStart,
      placeholders,
    };
  }, [qcByIndex]);

  const filteredEntries = useMemo(() => {
    const q = search.trim().toLowerCase();
    return blocks
      .map((b, idx) => ({
        block: b,
        idx,
        srcText: sourceByIndex.get(idx) || "",
        qc: qcByIndex[idx],
      }))
      .filter(({ block, idx, srcText, qc }) => {
        if (pinnedEditedIndices.has(idx)) return true;
        if (onlyQcIssues && (!qc || qc.issues.length === 0)) return false;
        if (!q) return true;
        return (
          String(idx + 1).includes(q) ||
          block.startStr.toLowerCase().includes(q) ||
          block.text.toLowerCase().includes(q) ||
          srcText.toLowerCase().includes(q)
        );
      });
  }, [blocks, search, sourceByIndex, qcByIndex, onlyQcIssues, pinnedEditedIndices]);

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
    setPinnedEditedIndices((prev) => {
      if (prev.has(idx)) return prev;
      const nextSet = new Set(prev);
      nextSet.add(idx);
      return nextSet;
    });
    setBlocks((prev) =>
      prev.map((b, i) => {
        if (i !== idx) return b;
        const next = { ...b, ...patch };
        if (patch.startStr !== undefined) {
          next.startSec = parseSrtTimestamp(patch.startStr);
        }
        if (patch.endStr !== undefined) {
          next.endSec = Math.max(next.startSec ?? 0, parseSrtTimestamp(patch.endStr));
        }
        return next;
      }),
    );
    setDirty(true);
  };

  const handleInsertAfterCue = (idx) => {
    const cur = blocks[idx];
    const nextBlk = blocks[idx + 1];
    const startSec = cur ? Number(cur.endSec || 0) + 0.1 : 0;
    const defaultEnd = startSec + 2.5;
    const endSec =
      nextBlk && nextBlk.startSec > startSec + 0.5
        ? Math.min(defaultEnd, nextBlk.startSec - 0.05)
        : defaultEnd;
    const startStr = formatSrtTimestamp(startSec);
    const endStr = formatSrtTimestamp(Math.max(startSec + 0.5, endSec));
    const insertAt = Math.min(blocks.length, Math.max(0, idx + 1));
    const newCue = {
      id: insertAt + 1,
      startSec,
      endSec: Math.max(startSec + 0.5, endSec),
      startStr,
      endStr,
      timeLine: `${startStr} --> ${endStr}`,
      text: "Шинэ хадмалын мөр",
    };
    const nextBlocks = [
      ...blocks.slice(0, insertAt),
      newCue,
      ...blocks.slice(insertAt),
    ].map((b, i) => ({ ...b, id: i + 1 }));
    setBlocks(nextBlocks);
    setDirty(true);
    setSearch("");
    setOnlyQcIssues(false);
    setPage(Math.floor(insertAt / PAGE_SIZE) + 1);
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

  const handleInsertCueInGap = (gap) => {
    if (!gap) return;
    const startSec = Math.min(gap.endSec - 0.5, gap.startSec + 1.0);
    const endSec = Math.min(gap.endSec - 0.1, startSec + 3.0);
    const startStr = formatSrtTimestamp(startSec);
    const endStr = formatSrtTimestamp(Math.max(startSec + 0.5, endSec));
    const insertAt = Math.min(blocks.length, Math.max(0, gap.afterIndex + 1));
    const newCue = {
      id: insertAt + 1,
      startSec,
      endSec: Math.max(startSec + 0.5, endSec),
      startStr,
      endStr,
      timeLine: `${startStr} --> ${endStr}`,
      text: "Дутуу хадмалын мөр",
    };
    const nextBlocks = [
      ...blocks.slice(0, insertAt),
      newCue,
      ...blocks.slice(insertAt),
    ].map((b, i) => ({ ...b, id: i + 1 }));
    setBlocks(nextBlocks);
    setDirty(true);
    setMode("cues");
    setOnlyQcIssues(false);
    setSearch("");
    setPage(Math.floor(insertAt / PAGE_SIZE) + 1);
    onShowToast?.(
      `➕ ${startStr.slice(0, 8)} дээр шинэ мөр нэмлээ — бичвэрээ оруулаад «Хадгалах» дарна уу.`,
    );
  };

  const handleNetflixQcPolish = () => {
    const baseBlocks =
      mode === "raw" ? parseSrtBlocksDetailed(rawText) : blocks;
    if (baseBlocks.length === 0) {
      onShowToast?.("⚠️ Цэвэрлэх хадмал алга байна.");
      return;
    }
    const {
      blocks: polished,
      fixedTextCount,
      fixedTimingCount,
      fixedLeadInCount = 0,
    } = polishSrtBlocksNetflixQc(baseBlocks);
    if (fixedTextCount === 0 && fixedTimingCount === 0) {
      onShowToast?.("✓ Бүх мөр Netflix QC стандартад хэдийнэ нийцэж байна!");
      return;
    }
    setBlocks(polished);
    if (mode === "raw") {
      setRawText(buildSrtFromEditableBlocks(polished));
    }
    setDirty(true);
    const leadInPart =
      fixedLeadInCount > 0 ? `, ${fixedLeadInCount} хэт эрт эхэлсэн мөр` : "";
    onShowToast?.(
      `✨ Netflix QC дууслаа: ${fixedTextCount} мөрийн таслал/зай, ${fixedTimingCount} цагийн алдаа${leadInPart} засагдлаа — «Хадгалах» дарна уу.`,
    );
  };

  const handleSave = async () => {
    const finalSrt =
      mode === "raw" ? rawText.trim() : buildSrtFromEditableBlocks(blocks);
    if (!finalSrt || !finalSrt.includes("-->")) {
      const msg = "Хүчинтэй .SRT хадмал мөр (-->) алга байна.";
      setSaveError(msg);
      onShowToast?.(`⚠️ ${msg}`);
      return;
    }
    setSaving(true);
    setSaveError("");
    savingSelfRef.current = true;
    try {
      const normalizedBlocks = parseSrtBlocksDetailed(finalSrt);
      const cleanSrt =
        normalizedBlocks.length > 0
          ? buildSrtFromEditableBlocks(normalizedBlocks)
          : finalSrt;
      const saved = await uploadMongolSrtText({
        key: subKey,
        srtContent: cleanSrt,
        fileName: `${subKey}.mn.srt`,
        title: `${mediaTitle} ${episodeLabel}`.trim(),
      });
      setBlocks(normalizedBlocks);
      setRawText(cleanSrt);
      setHasEntry(true);
      lastLoadedSigRef.current = getSubEntrySig(subKey);
      dirtyRef.current = false;
      setDirty(false);
      if (isSupabaseReady() && saved && saved.dbOk === false) {
        const errDetail = saved.dbError || "Supabase бичилт амжилтгүй";
        setSaveError(
          `Энэ төхөөрөмжид хадгалагдсан ч Supabase (бүх хэрэглэгчдэд) синк хийгдсэнгүй: ${errDetail}`,
        );
        onShowToast?.(`⚠️ Supabase синк алдаа: ${errDetail}`);
      } else {
        onShowToast?.(
          `✓ ${episodeLabel || "Кино"}-ийн .SRT хадмал амжилттай хадгалагдаж синк хийгдлээ!`,
        );
      }
    } catch (err) {
      const errMsg = err?.message || "алдаа";
      setSaveError(errMsg);
      onShowToast?.(`⚠️ Хадмал хадгалах алдаа: ${errMsg}`);
    } finally {
      savingSelfRef.current = false;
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

  const handleSaveRef = useRef(handleSave);
  handleSaveRef.current = handleSave;

  useEffect(() => {
    const onKeyDown = (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s" && dirtyRef.current) {
        e.preventDefault();
        handleSaveRef.current?.();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  return (
    <div
      className="asrt-editor-panel"
      style={{
        marginTop: embedded ? 0 : 14,
        background: "rgba(15, 23, 42, 0.55)",
        border: dirty
          ? "1px solid rgba(245, 197, 24, 0.5)"
          : "1px solid var(--border)",
        borderRadius: 12,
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
          {blocks.length > 0 && (
            <button
              type="button"
              onClick={() => {
                setOnlyQcIssues((v) => !v);
                setPinnedEditedIndices(new Set());
                setPage(1);
              }}
              title={
                qcSummary.issueCues > 0
                  ? `Урт мөр (>42): ${qcSummary.longLines}, Хурдан (>22 CPS): ${qcSummary.fastCps}, Богино (<0.8с): ${qcSummary.tooShort}, Хэт эрт эхэлсэн: ${qcSummary.stretchedStart}, Дутуу тэмдэгт ([…], ?): ${qcSummary.placeholders} — дарж шүүх`
                  : "Бүх мөр Netflix QC стандартад цэвэр байна"
              }
              style={{
                fontSize: 11,
                fontWeight: 700,
                padding: "2px 8px",
                borderRadius: 999,
                cursor: "pointer",
                border: onlyQcIssues
                  ? "1px solid rgba(251,191,36,0.85)"
                  : "1px solid transparent",
                background:
                  qcSummary.issueCues > 0
                    ? "rgba(245, 158, 11, 0.18)"
                    : "rgba(16, 185, 129, 0.16)",
                color: qcSummary.issueCues > 0 ? "#fcd34d" : "#6ee7b7",
              }}
            >
              {qcSummary.issueCues > 0
                ? `⚠️ ${qcSummary.issueCues} QC анхааруулга${onlyQcIssues ? " (Шүүлт асаалттай)" : ""}`
                : "✓ Netflix QC Цэвэр"}
            </button>
          )}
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

      {missingGaps.length > 0 && (
        <div
          style={{
            marginBottom: 10,
            padding: "8px 11px",
            borderRadius: 8,
            background: "rgba(245, 158, 11, 0.12)",
            border: "1px solid rgba(245, 158, 11, 0.38)",
            color: "#fde68a",
            fontSize: 11.5,
            lineHeight: 1.45,
            display: "flex",
            flexDirection: "column",
            gap: 6,
          }}
        >
          <div style={{ fontWeight: 700 }}>
            ⚠️ Хадмал тасарсан завсар илэрлээ ({missingGaps.length}) — эх .SRT дотор яриа орхигдсон байж болзошгүй:
          </div>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
            {missingGaps.slice(0, 6).map((gap, gi) => (
              <button
                key={`${gap.startStr}_${gi}`}
                type="button"
                className="btn btn-ghost"
                onClick={() => handleInsertCueInGap(gap)}
                style={{
                  padding: "3px 8px",
                  fontSize: 11,
                  color: "#fef08a",
                  borderColor: "rgba(251, 191, 36, 0.45)",
                  background: "rgba(245, 158, 11, 0.14)",
                }}
                title={`#${gap.afterIndex + 1} ба #${gap.beforeIndex + 1} мөрийн хооронд ${gap.gapSec}с завсар байна — дарж мөр нэмэх`}
              >
                ➕ {gap.startStr.slice(3, 8)} → {gap.endStr.slice(3, 8)} ({Math.round(gap.gapSec)}с)
              </button>
            ))}
          </div>
        </div>
      )}

      {saveError && (
        <div
          style={{
            marginBottom: 10,
            padding: "8px 11px",
            borderRadius: 8,
            background: "rgba(239, 68, 68, 0.14)",
            border: "1px solid rgba(239, 68, 68, 0.45)",
            color: "#fca5a5",
            fontSize: 12,
            lineHeight: 1.45,
          }}
        >
          ⚠️ {saveError}
        </div>
      )}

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

          <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
            <button
              type="button"
              className="btn btn-secondary"
              onClick={handleNetflixQcPolish}
              style={{
                padding: "3px 9px",
                fontSize: 11,
                borderColor: "rgba(139, 92, 246, 0.55)",
                color: "#ddd6fe",
                background: "rgba(139, 92, 246, 0.16)",
              }}
              title="Урт мөрүүдийг <=42 тэмдэгтээр тэнцвэртэй хуваах, илүү зай засах, богино мөр болон микро-давхцал цэвэрлэх"
            >
              ✨ Netflix QC цэвэрлэх
            </button>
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
            gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))",
            gap: 6,
            alignItems: "center",
          }}
        >
          <input
            className="apikey-input"
            style={{ marginBottom: 0, padding: "5px 9px", fontSize: 11.5 }}
            placeholder="🔍 Мөр хайх..."
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPinnedEditedIndices(new Set());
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
        <div
          style={{
            minHeight: 74,
            padding: "16px 14px",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            textAlign: "center",
            borderRadius: 8,
            border: "1px dashed rgba(255,255,255,0.08)",
            fontSize: 12.5,
            color: "var(--text3)",
          }}
        >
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
            minHeight: 74,
            padding: "16px 14px",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            textAlign: "center",
            borderRadius: 8,
            border: "1px dashed var(--border)",
            color: "var(--text3)",
            fontSize: 12.5,
            lineHeight: 1.5,
          }}
        >
          {blocks.length === 0
            ? "Энэ анги/кинонд одоогоор .SRT хадмал алга байна. Дээрээс AI орчуулагч ажиллуулах, .SRT файл оруулах, эсвэл «➕ Мөр нэмэх» / «📄 Түүхий .SRT» дарж шууд бичиж болно."
            : "Хайлтад тохирох мөр олдсонгүй."}
        </div>
      ) : (
        <div style={{ display: "flex", flexDirection: "column", gap: 7 }}>
          {visibleEntries.map(({ block, idx, srcText, qc }) => (
            <div
              key={idx}
              style={{
                background: "rgba(0,0,0,0.26)",
                border:
                  qc && qc.issues.length > 0
                    ? "1px solid rgba(245, 158, 11, 0.36)"
                    : "1px solid rgba(255,255,255,0.08)",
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
                  {qc && (
                    <span
                      style={{
                        fontSize: 10.5,
                        fontWeight: 600,
                        fontVariantNumeric: "tabular-nums",
                        padding: "2px 7px",
                        borderRadius: 999,
                        background:
                          qc.issues.length > 0
                            ? "rgba(245, 158, 11, 0.16)"
                            : "rgba(255, 255, 255, 0.06)",
                        color: qc.issues.length > 0 ? "#fcd34d" : "var(--text3)",
                      }}
                      title={`Хугацаа: ${qc.duration}с · Мөрийн дээд урт: ${qc.maxLineLen} тэмдэгт · Хурд: ${qc.cps} тэмдэгт/сек`}
                    >
                      {qc.cps} т/с · {qc.maxLineLen} тэмдэгт
                      {qc.issues.includes("long_line") ? " · Урт" : ""}
                      {qc.issues.includes("fast_cps") ? " · Хурдан" : ""}
                      {qc.issues.includes("too_short") ? " · Богино" : ""}
                      {qc.issues.includes("stretched_start")
                        ? ` · Хэт эрт (${qc.duration}с)`
                        : ""}
                      {qc.issues.includes("placeholder") ? " · Дутуу" : ""}
                    </span>
                  )}
                </div>
                <div style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
                  <button
                    type="button"
                    className="btn btn-ghost"
                    onClick={() => handleInsertAfterCue(idx)}
                    style={{ padding: "2px 7px", fontSize: 11, color: "#6ee7b7" }}
                    title="Доор нь шинэ мөр нэмэх"
                  >
                    ➕
                  </button>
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

      {/* Sticky Bottom Save Bar whenever there are unsaved changes */}
      {dirty && (
        <div className="asrt-sticky-save-bar">
          <span className="asrt-sticky-save-msg">
            ● Хадгалаагүй өөрчлөлт байна (Ctrl+S)
          </span>
          <div className="asrt-sticky-save-actions">
            <button
              type="button"
              className="btn btn-secondary"
              disabled={saving}
              onClick={() => loadSubtitles({ forceReload: true, forceRemote: false })}
              style={{ padding: "7px 12px", fontSize: 12 }}
            >
              ↩ Буцаах
            </button>
            <button
              type="button"
              className="btn btn-primary asrt-sticky-save-btn"
              disabled={saving}
              onClick={handleSave}
            >
              {saving ? "⏳ Хадгалж байна…" : "💾 .SRT Хадгалах"}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
