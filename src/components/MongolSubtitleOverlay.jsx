import { useState, useEffect, useRef, useMemo, useCallback } from "react";
import { createPortal } from "react-dom";
import {
  loadMongolSubtitleCues,
  loadMongolSubtitleText,
  hasMongolSubtitle,
  getMongolSubtitleEntry,
  uploadMongolSrtFile,
  uploadMongolSrtText,
  deleteMongolSubtitle,
  parseSrtToCues,
  parseSrtBlocksDetailed,
  buildSrtFromEditableBlocks,
  formatSrtTimestamp,
  parseSrtTimestamp,
  getActiveSubtitleCues,
  splitSubtitleSlots,
  parseIframePlayerMessage,
  parseClockInput,
  evaluateVidriftSubtitleState,
  resolveVidriftNativeAudioCommand,
  parseRichSubtitleSegments,
  findReplayCueIndex,
  SUBTITLE_FONT_FAMILIES,
  SUBTITLE_COLOR_SWATCHES,
  SUBTITLE_STYLE_PRESETS,
  DEFAULT_SUBTITLE_PREFS,
  loadSubtitlePrefs,
  saveSubtitlePrefs,
  clampSyncOffsetSec,
  computeSyncOffsetForCue,
  bakeSubtitleOffsetToSrt,
  loadEpisodeSyncOffset,
  saveEpisodeSyncOffset,
  getSubtitleFontCss,
  getSubtitleEdgeShadowCss,
  buildNativeCueStyleCss,
} from "../utils/mongolSubtitles";
import { idbGet, MEDIA_STORES } from "../utils/mediaStorage";
import { isSupabaseReady } from "../utils/supabase";
import { storage } from "../utils/storage";
import {
  applyExplicitFullscreen,
  exitAnyFullscreen,
  getFullscreenElement,
  promoteIframeFullscreenToContainer,
} from "../utils/playerFullscreen";
import {
  SlidersIcon,
  SubtitlesIcon,
  ReplayLineIcon,
  TranscriptIcon,
} from "./Icons";

function fmtClock(sec) {
  const s = Math.max(0, Math.floor(sec || 0));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  if (h > 0) {
    return `${h}:${String(m).padStart(2, "0")}:${String(r).padStart(2, "0")}`;
  }
  return `${String(m).padStart(2, "0")}:${String(r).padStart(2, "0")}`;
}

function RichSubtitleText({ item }) {
  if (!item?.richText) return item?.text || "";
  const segments = parseRichSubtitleSegments(item.richText);
  if (segments.length === 0) return item?.text || "";
  return (
    <>
      {segments.map((seg, i) => {
        const style = {};
        if (seg.italic) style.fontStyle = "italic";
        if (seg.bold) style.fontWeight = 700;
        if (seg.underline) style.textDecoration = "underline";
        if (seg.color) style.color = seg.color;
        return Object.keys(style).length > 0 ? (
          <span key={i} style={style}>
            {seg.text}
          </span>
        ) : (
          <span key={i}>{seg.text}</span>
        );
      })}
    </>
  );
}

/**
 * Admin-only button to upload / update / delete a Mongolian .srt file.
 * Used ONLY inside AdminPage.jsx!
 */
export function AdminSrtUploadButton({
  subKey,
  title,
  compact = false,
  onToast = null,
}) {
  const fileInputRef = useRef(null);
  const [entry, setEntry] = useState(() => getMongolSubtitleEntry(subKey));
  const [uploading, setUploading] = useState(false);
  const [statusMsg, setStatusMsg] = useState(null);

  useEffect(() => {
    setEntry(getMongolSubtitleEntry(subKey));
    setStatusMsg(null);
    const sync = () => setEntry(getMongolSubtitleEntry(subKey));
    window.addEventListener("streambert:mongol-subs-changed", sync);
    return () =>
      window.removeEventListener("streambert:mongol-subs-changed", sync);
  }, [subKey]);

  const handleFileChange = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploading(true);
    setStatusMsg(null);
    try {
      const saved = await uploadMongolSrtFile({
        key: subKey,
        file,
        title,
      });
      setEntry(saved);
      if (isSupabaseReady() && saved && saved.dbOk === false) {
        const errText = saved.dbError || "Supabase синк амжилтгүй";
        const msg = `⚠️ Локал орсон ч Supabase алдаа: ${errText}`;
        setStatusMsg({ ok: false, text: msg });
        onToast?.(msg);
      } else {
        const msg = `✓ Шинэчлэгдлээ: ${file.name}`;
        setStatusMsg({ ok: true, text: msg });
        onToast?.(msg);
      }
    } catch (err) {
      const msg = `⚠️ ${err?.message || "Хадмал оруулахад алдаа гарлаа"}`;
      setStatusMsg({ ok: false, text: msg });
      onToast?.(msg);
    } finally {
      setUploading(false);
      e.target.value = "";
    }
  };

  return (
    <div style={{ display: "inline-flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
      <input
        ref={fileInputRef}
        type="file"
        accept=".srt,.vtt,.ass,.ssa,.txt,text/plain"
        style={{ display: "none" }}
        onChange={handleFileChange}
      />
      <button
        type="button"
        className={entry ? "btn btn-secondary" : "btn btn-primary"}
        onClick={(e) => {
          e.stopPropagation();
          fileInputRef.current?.click();
        }}
        disabled={uploading}
        style={
          compact
            ? {
                padding: "5px 10px",
                fontSize: 11.5,
                borderColor: entry ? "rgba(72,199,116,0.5)" : undefined,
                color: entry ? "#48c774" : undefined,
              }
            : {
                borderColor: entry ? "rgba(72,199,116,0.5)" : undefined,
                color: entry ? "#48c774" : undefined,
              }
        }
        title={
          entry
            ? `Монгол хадмал орсон (${entry.fileName}) — Дарж шинэчлэх`
            : "Энэ кино/анги дээр Монгол .SRT хадмал файл оруулах"
        }
      >
        {uploading
          ? "Оруулж байна…"
          : entry
            ? "✓ .SRT Хадмал орсон (Солих)"
            : "🇲🇳 + .SRT Хадмал оруулах"}
      </button>
      {entry && (
        <button
          type="button"
          className="btn btn-ghost"
          onClick={(e) => {
            e.stopPropagation();
            deleteMongolSubtitle(subKey);
            setStatusMsg(null);
          }}
          style={{
            padding: compact ? "5px 8px" : "8px 10px",
            fontSize: 12,
            color: "#ff4d4f",
          }}
          title="Монгол хадмал устгах"
        >
          ×
        </button>
      )}
      {statusMsg && (
        <span
          style={{
            fontSize: 11.5,
            fontWeight: 600,
            color: statusMsg.ok ? "#6ee7b7" : "#fca5a5",
          }}
        >
          {statusMsg.text}
        </span>
      )}
    </div>
  );
}

/**
 * Automatic Mongolian Subtitle Overlay rendered inside .player-wrap.
 * - Shows NO upload buttons to regular users.
 * - Automatically syncs with VidRift (vidrift:get-state / vidrift:state / vidrift:progress / vidrift:paused / vidrift:unpaused)
 *   and other iframe players, and renders Mongolian subtitles at the bottom of the video by default.
 */
export default function MongolSubtitleOverlay({
  subKey,
  webviewLoading = false,
  iframeRef = null,
  playerWrapRef = null,
  toolbarPortalEl = null,
  playerFullscreen = false,
  setPlayerFullscreen = null,
  mediaTitle = "",
  mediaOverview = "",
  episodeLabel = "",
  year = "",
  rating = null,
  genres = [],
  nativePlayback = null,
  playerSource = "",
  sourceLabel = "",
  isForeignDub = false,
  supportsAutoSync = true,
  supportsNativeSubControl = true,
  syncTargetLabel = "Vidrift",
  onSwitchToSyncSource = null,
  originalLang = "",
  dubMode = "sub",
  onSubEnabledChange = null,
  isAdmin = false,
}) {
  const [cues, setCues] = useState([]);
  const [sourceCues, setSourceCues] = useState([]);
  const [hasSub, setHasSub] = useState(() => hasMongolSubtitle(subKey));
  const [subEnabled, setSubEnabled] = useState(true);
  const [dualSubEnabled, setDualSubEnabled] = useState(
    () => Boolean(storage.get("dualSubEnabled")),
  );
  const [subPrefs, setSubPrefs] = useState(() => loadSubtitlePrefs());
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(3600);
  const [isPaused, setIsPaused] = useState(true);
  const [hasPlaybackStarted, setHasPlaybackStarted] = useState(false);
  const [hasAutoSync, setHasAutoSync] = useState(false);
  const [syncTimedOut, setSyncTimedOut] = useState(false);
  const [dismissedSyncHint, setDismissedSyncHint] = useState(false);
  const [editingClock, setEditingClock] = useState(false);
  const [clockDraft, setClockDraft] = useState("");
  const [showPauseCard, setShowPauseCard] = useState(false);
  const [offsetSec, setOffsetSec] = useState(() => loadEpisodeSyncOffset(subKey));
  const [editingOffset, setEditingOffset] = useState(false);
  const [offsetDraft, setOffsetDraft] = useState("");
  const [savingBakedSync, setSavingBakedSync] = useState(false);
  const [controlsVisible, setControlsVisible] = useState(false);
  const [toolbarHovered, setToolbarHovered] = useState(false);
  const [subMenuOpen, setSubMenuOpen] = useState(false);
  const [transcriptOpen, setTranscriptOpen] = useState(false);
  const [transcriptQuery, setTranscriptQuery] = useState("");
  const [adminEditMode, setAdminEditMode] = useState(false);
  const adminEditModeRef = useRef(false);
  adminEditModeRef.current = adminEditMode;
  const [editBlocks, setEditBlocks] = useState([]);
  const [editingCueIdx, setEditingCueIdx] = useState(null);
  const [pinnedEditIndices, setPinnedEditIndices] = useState(() => new Set());
  const [editDirty, setEditDirty] = useState(false);
  const [savingEditedSrt, setSavingEditedSrt] = useState(false);
  const [hudToast, setHudToast] = useState("");
  const editDirtyRef = useRef(false);
  editDirtyRef.current = editDirty;
  const [iframeUiState, setIframeUiState] = useState("unknown");
  const [nativeFsActive, setNativeFsActive] = useState(() =>
    Boolean(getFullscreenElement()),
  );

  const hudTimerRef = useRef(null);
  const customizerHoverRef = useRef(false);
  const transcriptActiveRef = useRef(null);
  const toolbarRef = useRef(null);
  const transcriptRef = useRef(null);

  const baseTimeRef = useRef(0);
  const basePerfRef = useRef(performance.now());
  const isPausedRef = useRef(true);
  const hasPlaybackStartedRef = useRef(false);
  const hasAutoSyncRef = useRef(false);
  const nativeSubConfirmedOffRef = useRef(false);
  const lastSubSuppressAtRef = useRef(0);
  const postSwitchSubTimerRef = useRef(null);
  const nativeAudioEnforcedRef = useRef({
    server: false,
    source: false,
    audio: false,
  });
  const originalLangRef = useRef(originalLang);
  originalLangRef.current = originalLang;
  const dubModeRef = useRef(dubMode);
  dubModeRef.current = dubMode;
  const hideTimerRef = useRef(null);
  const playerWrapRefLatest = useRef(playerWrapRef);
  playerWrapRefLatest.current = playerWrapRef;
  const iframeRefLatest = useRef(iframeRef);
  iframeRefLatest.current = iframeRef;
  const setPlayerFsRef = useRef(setPlayerFullscreen);
  setPlayerFsRef.current = setPlayerFullscreen;
  const onSubEnabledChangeRef = useRef(onSubEnabledChange);
  onSubEnabledChangeRef.current = onSubEnabledChange;

  useEffect(() => {
    onSubEnabledChangeRef.current?.(subEnabled);
  }, [subEnabled]);

  // Load cues whenever subKey or uploaded subtitle changes
  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      const exists = hasMongolSubtitle(subKey);
      if (exists) setHasSub(true);
      const [parsed, srcRaw] = await Promise.all([
        loadMongolSubtitleCues(subKey),
        idbGet(MEDIA_STORES.SUBTITLES, `${subKey}_src`),
      ]);
      if (!cancelled) {
        setCues(parsed);
        setSourceCues(srcRaw ? parseSrtToCues(String(srcRaw)) : []);
        setHasSub(parsed.length > 0);
        if (parsed.length > 0) {
          const lastEnd = parsed[parsed.length - 1]?.end || 3600;
          setDuration((prev) => Math.max(prev, Math.ceil(lastEnd + 60)));
        }
      }
    };
    load();

    const onSubChanged = () => {
      if (editDirtyRef.current) return;
      load();
    };
    window.addEventListener("streambert:mongol-subs-changed", onSubChanged);
    return () => {
      cancelled = true;
      window.removeEventListener(
        "streambert:mongol-subs-changed",
        onSubChanged,
      );
    };
  }, [subKey]);

  // Reset clock & sync state whenever switching title/episode/server or reloading
  const prevSubKeyRef = useRef(subKey);
  const prevSourceRef = useRef(playerSource);
  useEffect(() => {
    const subKeyChanged = prevSubKeyRef.current !== subKey;
    const sourceChanged = prevSourceRef.current !== playerSource;
    prevSubKeyRef.current = subKey;
    prevSourceRef.current = playerSource;
    if (subKeyChanged) {
      setOffsetSec(loadEpisodeSyncOffset(subKey));
      setTranscriptOpen(false);
      setTranscriptQuery("");
      setAdminEditMode(false);
      setEditBlocks([]);
      setEditingCueIdx(null);
      setPinnedEditIndices(new Set());
      setEditDirty(false);
    }
    if (subKeyChanged || sourceChanged) {
      setDismissedSyncHint(false);
      setEditingClock(false);
      setSubMenuOpen(false);
    }
    if (subKeyChanged || sourceChanged || webviewLoading) {
      baseTimeRef.current = 0;
      basePerfRef.current = performance.now();
      isPausedRef.current = true;
      hasPlaybackStartedRef.current = false;
      hasAutoSyncRef.current = false;
      nativeSubConfirmedOffRef.current = false;
      lastSubSuppressAtRef.current = 0;
      if (postSwitchSubTimerRef.current) {
        clearTimeout(postSwitchSubTimerRef.current);
        postSwitchSubTimerRef.current = null;
      }
      nativeAudioEnforcedRef.current = {
        server: false,
        source: false,
        audio: false,
      };
      setCurrentTime(0);
      setIsPaused(true);
      setHasPlaybackStarted(false);
      setHasAutoSync(false);
      setSyncTimedOut(false);
      setShowPauseCard(false);
      setIframeUiState("unknown");
    }
  }, [subKey, playerSource, webviewLoading]);

  // Show Mongolian Pause Card ~2.2s after user pauses (never before playback or during manual fallback)
  useEffect(() => {
    const syncActive = hasAutoSync || nativePlayback?.active;
    if (!isPaused || !hasPlaybackStarted || !syncActive) {
      setShowPauseCard(false);
      return;
    }
    const timer = setTimeout(() => {
      setShowPauseCard(true);
    }, 2200);
    return () => clearTimeout(timer);
  }, [isPaused, hasPlaybackStarted, hasAutoSync, nativePlayback?.active]);

  const playerFsRef = useRef(playerFullscreen);
  playerFsRef.current = playerFullscreen;
  const cuesLenRef = useRef(0);
  cuesLenRef.current = cues.length;
  const subEnabledRef = useRef(subEnabled);
  subEnabledRef.current = subEnabled;
  const shouldSuppressNativeSubRef = useRef(false);
  shouldSuppressNativeSubRef.current = (hasSub || cues.length > 0) && subEnabled;
  const showPauseCardRef = useRef(false);
  showPauseCardRef.current =
    showPauseCard &&
    isPaused &&
    hasPlaybackStarted &&
    (hasAutoSync || Boolean(nativePlayback?.active)) &&
    !webviewLoading;
  const suppressNextNullExitRef = useRef(false);
  const prevFsElementRef = useRef(getFullscreenElement());

  // Automatically promote iframe-only fullscreen to .player-wrap (or CSS fallback),
  // and exit fullscreen cleanly when toggling off from inside the player.
  useEffect(() => {
    const onFullscreenChange = () => {
      const nextFsElement = getFullscreenElement();
      const prevFsElement = prevFsElementRef.current;
      prevFsElementRef.current = nextFsElement;
      setNativeFsActive(Boolean(nextFsElement));

      promoteIframeFullscreenToContainer({
        fsElement: nextFsElement,
        prevFsElement,
        iframeEl: iframeRefLatest.current?.current,
        wrapEl: playerWrapRefLatest.current?.current,
        hasOverlayContent:
          (cuesLenRef.current > 0 && subEnabledRef.current) ||
          showPauseCardRef.current,
        isCssFullscreen: playerFsRef.current,
        setCssFullscreen: setPlayerFsRef.current,
        suppressNextNullExitRef,
      });
    };
    document.addEventListener("fullscreenchange", onFullscreenChange);
    document.addEventListener("webkitfullscreenchange", onFullscreenChange);
    return () => {
      document.removeEventListener("fullscreenchange", onFullscreenChange);
      document.removeEventListener("webkitfullscreenchange", onFullscreenChange);
    };
  }, []);

  // Allow Escape key to exit CSS viewport fullscreen cleanly (close open popovers first)
  useEffect(() => {
    if (!playerFullscreen) return;
    const onKeyDown = (e) => {
      if (e.key === "Escape") {
        if (subMenuOpenRef.current || transcriptOpenRef.current) return;
        exitAnyFullscreen(setPlayerFsRef.current);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [playerFullscreen]);

  // Keep VidRift informed about parent container fullscreen state (fs=parent)
  useEffect(() => {
    const syncFullscreenToIframe = () => {
      const win = iframeRefLatest.current?.current?.contentWindow;
      if (!win) return;
      const isFs = !!(getFullscreenElement() || playerFsRef.current);
      try {
        win.postMessage(
          { type: "vidrift:fullscreen-state", on: isFs },
          "https://embed.vidrift.net",
        );
        win.postMessage({ type: "vidrift:fullscreen-state", on: isFs }, "*");
      } catch {}
    };
    syncFullscreenToIframe();
    document.addEventListener("fullscreenchange", syncFullscreenToIframe);
    document.addEventListener("webkitfullscreenchange", syncFullscreenToIframe);
    return () => {
      document.removeEventListener("fullscreenchange", syncFullscreenToIframe);
      document.removeEventListener(
        "webkitfullscreenchange",
        syncFullscreenToIframe,
      );
    };
  }, [playerFullscreen]);

  // Show viewer sync pill briefly when mouse moves or screen is touched
  useEffect(() => {
    let lastX = -1;
    let lastY = -1;
    const showControls = (e) => {
      if (e?.type === "mousemove") {
        if (e.clientX === lastX && e.clientY === lastY) return;
        lastX = e.clientX;
        lastY = e.clientY;
      }
      setControlsVisible(true);
      if (hideTimerRef.current) clearTimeout(hideTimerRef.current);
      hideTimerRef.current = setTimeout(() => {
        setControlsVisible(false);
      }, 3200);
    };
    window.addEventListener("mousemove", showControls, { passive: true });
    window.addEventListener("touchstart", showControls, { passive: true });
    return () => {
      window.removeEventListener("mousemove", showControls);
      window.removeEventListener("touchstart", showControls);
      if (hideTimerRef.current) clearTimeout(hideTimerRef.current);
    };
  }, []);

  // Reset hover/HUD/popover state cleanly when entering or leaving fullscreen
  useEffect(() => {
    setToolbarHovered(false);
    customizerHoverRef.current = false;
    if (playerFullscreen || nativeFsActive) {
      setSubMenuOpen(false);
      setTranscriptOpen(false);
      if (hideTimerRef.current) clearTimeout(hideTimerRef.current);
      if (!isPausedRef.current) {
        setControlsVisible(false);
      }
    }
  }, [playerFullscreen, nativeFsActive]);

  // Close Settings ("Загвар") / Transcript ("Бичвэр") popovers on outside click, iframe click, or Escape
  useEffect(() => {
    if (!subMenuOpen && !transcriptOpen) return;
    const closePopovers = () => {
      setSubMenuOpen(false);
      setTranscriptOpen(false);
    };
    const onOutsidePointer = (e) => {
      const target = e.target;
      if (toolbarRef.current?.contains(target)) return;
      if (transcriptRef.current?.contains(target)) return;
      // Keep the admin subtitle editor pinned open while playing/pausing/scrubbing the video!
      if (adminEditModeRef.current && transcriptOpenRef.current) {
        setSubMenuOpen(false);
        return;
      }
      closePopovers();
    };
    const onKeyDown = (e) => {
      if (e.key !== "Escape") return;
      if (e.target?.classList?.contains?.("mn-sub-time-input")) return;
      closePopovers();
    };
    const onWindowBlur = () => {
      setTimeout(() => {
        if (document.activeElement?.tagName === "IFRAME") {
          closePopovers();
        }
      }, 0);
    };
    document.addEventListener("pointerdown", onOutsidePointer, true);
    document.addEventListener("mousedown", onOutsidePointer, true);
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("blur", onWindowBlur);
    return () => {
      document.removeEventListener("pointerdown", onOutsidePointer, true);
      document.removeEventListener("mousedown", onOutsidePointer, true);
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("blur", onWindowBlur);
    };
  }, [subMenuOpen, transcriptOpen]);

  // Auto-collapse in-player subtitle tuning popover when playback resumes and native HUD hides
  useEffect(() => {
    if (
      nativePlayback?.active &&
      nativePlayback.controlsVisible === false &&
      !isPaused &&
      !customizerHoverRef.current &&
      (!toolbarPortalEl || playerFullscreen || nativeFsActive)
    ) {
      setSubMenuOpen(false);
    }
  }, [
    nativePlayback?.active,
    nativePlayback?.controlsVisible,
    isPaused,
    toolbarPortalEl,
    playerFullscreen,
    nativeFsActive,
  ]);

  const postDisableVidriftSubtitle = (win, offValue = "off") => {
    if (!win) return;
    try {
      win.postMessage(
        { type: "vidrift:set", subtitle: offValue },
        "https://embed.vidrift.net",
      );
      win.postMessage({ type: "vidrift:set", subtitle: offValue }, "*");
    } catch {}
  };

  // Subscribe to iframe player state (VidRift & standard players) and keep built-in subtitles off
  useEffect(() => {
    if (webviewLoading || nativePlayback?.active) return;

    if (shouldSuppressNativeSubRef.current) {
      nativeSubConfirmedOffRef.current = false;
    }

    const subscribePlayer = () => {
      const win = iframeRef?.current?.contentWindow;
      if (!win) return;
      try {
        // VidRift official postMessage API: sends vidrift:state immediately and on every change
        win.postMessage({ type: "vidrift:get-state" }, "https://embed.vidrift.net");
        win.postMessage({ type: "vidrift:get-state" }, "*");
        win.postMessage(
          {
            type: "vidrift:fullscreen-state",
            on: !!(document.fullscreenElement || playerFsRef.current),
          },
          "https://embed.vidrift.net",
        );
        if (shouldSuppressNativeSubRef.current && !nativeSubConfirmedOffRef.current) {
          lastSubSuppressAtRef.current = Date.now();
          postDisableVidriftSubtitle(win, "off");
        }
      } catch {}
    };

    subscribePlayer();
    let attempts = 0;
    const poll = setInterval(() => {
      attempts += 1;
      const doneSync = hasAutoSyncRef.current;
      const doneSub =
        !shouldSuppressNativeSubRef.current || nativeSubConfirmedOffRef.current;
      if ((doneSync && doneSub) || attempts >= 15) {
        clearInterval(poll);
        return;
      }
      subscribePlayer();
    }, 1500);
    return () => clearInterval(poll);
  }, [
    webviewLoading,
    nativePlayback?.active,
    hasSub,
    cues.length,
    iframeRef,
    subEnabled,
  ]);

  // Surface a sync warning / recovery control if the active iframe emits no playback events
  useEffect(() => {
    if (
      webviewLoading ||
      nativePlayback?.active ||
      !hasSub ||
      cues.length === 0 ||
      hasAutoSync
    ) {
      return;
    }
    const delayMs = supportsAutoSync ? 5000 : 1000;
    const timer = setTimeout(() => {
      if (!hasAutoSyncRef.current) {
        setSyncTimedOut(true);
      }
    }, delayMs);
    return () => clearTimeout(timer);
  }, [
    webviewLoading,
    nativePlayback?.active,
    hasSub,
    cues.length,
    hasAutoSync,
    supportsAutoSync,
    playerSource,
    subKey,
  ]);

  // Listen to postMessage events from embedded iframe players
  useEffect(() => {
    const handleMessage = (event) => {
      const parsed = parseIframePlayerMessage(event.data);
      if (!parsed) return;
      const { evtName, rawData: data, duration: dur, currentTime: ct, paused: nextPaused } = parsed;

      if (evtName === "vidrift:fullscreen") {
        const currentFs = !!(
          document.fullscreenElement || playerFsRef.current
        );
        const wantsFs = data.on !== undefined ? !!data.on : !currentFs;
        applyExplicitFullscreen({
          wantsFs,
          wrapEl: playerWrapRefLatest.current?.current,
          setCssFullscreen: setPlayerFsRef.current,
        });
        return;
      }

      if (evtName === "vidrift:ui-visible") {
        if (hideTimerRef.current) clearTimeout(hideTimerRef.current);
        setControlsVisible(true);
        setIframeUiState("visible");
      } else if (evtName === "vidrift:ui-hidden") {
        if (hideTimerRef.current) clearTimeout(hideTimerRef.current);
        setControlsVisible(false);
        setIframeUiState("hidden");
      }

      if (dur !== null) {
        setDuration(dur);
      }

      if (ct !== null || nextPaused !== null) {
        hasAutoSyncRef.current = true;
        setHasAutoSync(true);
        setSyncTimedOut(false);
      }

      // Enforce Mongolian overlay subtitle preference and original/native audio track on VidRift
      if (evtName === "vidrift:state") {
        const win = iframeRefLatest.current?.current?.contentWindow;
        if (win && shouldSuppressNativeSubRef.current) {
          const subEval = evaluateVidriftSubtitleState(data);
          if (subEval.command) {
            nativeSubConfirmedOffRef.current = false;
            lastSubSuppressAtRef.current = Date.now();
            postDisableVidriftSubtitle(win, subEval.command.subtitle);
          } else if (subEval.confirmedOff) {
            nativeSubConfirmedOffRef.current = true;
          }
        }

        if (win) {
          const action = resolveVidriftNativeAudioCommand(data, {
            originalLang: originalLangRef.current,
            dubMode: dubModeRef.current,
            serverCorrected: nativeAudioEnforcedRef.current.server,
            sourceCorrected: nativeAudioEnforcedRef.current.source,
            audioCorrected: nativeAudioEnforcedRef.current.audio,
          });
          if (action?.command) {
            if (action.kind === "server") {
              nativeAudioEnforcedRef.current.server = true;
              nativeAudioEnforcedRef.current.source = false;
              nativeAudioEnforcedRef.current.audio = false;
            } else if (action.kind === "source") {
              nativeAudioEnforcedRef.current.source = true;
              nativeAudioEnforcedRef.current.audio = false;
            } else if (action.kind === "audio") {
              nativeAudioEnforcedRef.current.audio = true;
            }
            try {
              win.postMessage(action.command, "https://embed.vidrift.net");
              win.postMessage(action.command, "*");
            } catch {}
            // Switching server/source reloads tracks and may re-enable English subtitles
            if (
              (action.kind === "server" || action.kind === "source") &&
              shouldSuppressNativeSubRef.current
            ) {
              nativeSubConfirmedOffRef.current = false;
              if (postSwitchSubTimerRef.current) {
                clearTimeout(postSwitchSubTimerRef.current);
              }
              postSwitchSubTimerRef.current = setTimeout(() => {
                postSwitchSubTimerRef.current = null;
                const latestWin = iframeRefLatest.current?.current?.contentWindow;
                if (
                  latestWin &&
                  shouldSuppressNativeSubRef.current &&
                  !nativeSubConfirmedOffRef.current
                ) {
                  lastSubSuppressAtRef.current = Date.now();
                  postDisableVidriftSubtitle(latestWin, "off");
                  try {
                    latestWin.postMessage(
                      { type: "vidrift:get-state" },
                      "https://embed.vidrift.net",
                    );
                    latestWin.postMessage({ type: "vidrift:get-state" }, "*");
                  } catch {}
                }
              }, 1500);
            }
          } else {
            if (Array.isArray(data?.sources) && data.sources.length > 1) {
              nativeAudioEnforcedRef.current.source = true;
            }
            if (Array.isArray(data?.audios) && data.audios.length > 1) {
              nativeAudioEnforcedRef.current.audio = true;
            }
          }
        }
      } else if (
        (evtName === "vidrift:progress" || evtName === "vidrift:unpaused") &&
        shouldSuppressNativeSubRef.current &&
        !nativeSubConfirmedOffRef.current
      ) {
        const now = Date.now();
        if (now - lastSubSuppressAtRef.current >= 2000) {
          const win = iframeRefLatest.current?.current?.contentWindow;
          if (win) {
            lastSubSuppressAtRef.current = now;
            postDisableVidriftSubtitle(win, "off");
            try {
              win.postMessage(
                { type: "vidrift:get-state" },
                "https://embed.vidrift.net",
              );
              win.postMessage({ type: "vidrift:get-state" }, "*");
            } catch {}
          }
        }
      }

      if (ct !== null) {
        baseTimeRef.current = ct;
        basePerfRef.current = performance.now();
        setCurrentTime(ct);
      } else if (nextPaused === true && !isPausedRef.current) {
        // Freeze interpolated time at the moment of pause
        const nowTime =
          baseTimeRef.current +
          (performance.now() - basePerfRef.current) / 1000;
        baseTimeRef.current = nowTime;
        basePerfRef.current = performance.now();
        setCurrentTime(nowTime);
      } else if (nextPaused === false && isPausedRef.current) {
        basePerfRef.current = performance.now();
      }

      if (nextPaused === false) {
        const isFirstPlay = !hasPlaybackStartedRef.current;
        hasPlaybackStartedRef.current = true;
        setHasPlaybackStarted(true);
        // Re-assert subtitle off once playback actually begins in case provider loaded tracks lazily
        if (isFirstPlay && shouldSuppressNativeSubRef.current) {
          const win = iframeRefLatest.current?.current?.contentWindow;
          if (win) {
            nativeSubConfirmedOffRef.current = false;
            lastSubSuppressAtRef.current = Date.now();
            postDisableVidriftSubtitle(win, "off");
            try {
              win.postMessage(
                { type: "vidrift:get-state" },
                "https://embed.vidrift.net",
              );
              win.postMessage({ type: "vidrift:get-state" }, "*");
            } catch {}
          }
        }
      }
      if (nextPaused !== null) {
        isPausedRef.current = nextPaused;
        setIsPaused(nextPaused);
        if (nextPaused === true) {
          setIframeUiState("visible");
        }
      }
    };

    window.addEventListener("message", handleMessage);
    return () => {
      window.removeEventListener("message", handleMessage);
      if (postSwitchSubTimerRef.current) {
        clearTimeout(postSwitchSubTimerRef.current);
        postSwitchSubTimerRef.current = null;
      }
    };
  }, []);

  // High-precision interpolation clock for both native <video> (between ~250ms timeupdate ticks)
  // and embedded iframe players so rapid/short simultaneous cues never get skipped.
  useEffect(() => {
    if (nativePlayback?.active) {
      const nativeTime = nativePlayback.currentTime || 0;
      const nativePaused = Boolean(nativePlayback.paused);
      const nativeRate =
        Number.isFinite(Number(nativePlayback.playbackRate)) &&
        Number(nativePlayback.playbackRate) > 0
          ? Number(nativePlayback.playbackRate)
          : 1;
      baseTimeRef.current = nativeTime;
      basePerfRef.current = performance.now();
      isPausedRef.current = nativePaused;
      setCurrentTime(nativeTime);
      setIsPaused(nativePaused);
      if (!nativePaused || nativeTime > 0) {
        hasPlaybackStartedRef.current = true;
        setHasPlaybackStarted(true);
      }
      if (nativePlayback.duration > 0) setDuration(nativePlayback.duration);
      if (nativePaused || cues.length === 0) return;

      const maxDriftSec = Math.max(0.35, 0.35 * nativeRate);
      const interval = setInterval(() => {
        if (isPausedRef.current) {
          basePerfRef.current = performance.now();
          return;
        }
        const elapsed =
          ((performance.now() - basePerfRef.current) / 1000) * nativeRate;
        setCurrentTime(baseTimeRef.current + Math.min(elapsed, maxDriftSec));
      }, 50);
      return () => clearInterval(interval);
    }
    if (webviewLoading || cues.length === 0) return;
    const interval = setInterval(() => {
      if (isPausedRef.current) {
        basePerfRef.current = performance.now();
        return;
      }
      const rawElapsed = (performance.now() - basePerfRef.current) / 1000;
      // When iframe auto-sync is active, cap interpolation during network stalls/buffering
      // so subtitles do not run far ahead while waiting for the next progress tick.
      const elapsed = hasAutoSyncRef.current
        ? Math.min(rawElapsed, 3.0)
        : rawElapsed;
      setCurrentTime(baseTimeRef.current + elapsed);
    }, 100);
    return () => clearInterval(interval);
  }, [
    webviewLoading,
    cues.length,
    nativePlayback?.active,
    nativePlayback?.currentTime,
    nativePlayback?.paused,
    nativePlayback?.playbackRate,
    nativePlayback?.duration,
  ]);

  const setManualTime = (newSec, { startClock = false } = {}) => {
    const clamped = Math.max(0, Number(newSec) || 0);
    baseTimeRef.current = clamped;
    basePerfRef.current = performance.now();
    setCurrentTime(clamped);
    if (startClock) {
      isPausedRef.current = false;
      hasPlaybackStartedRef.current = true;
      setIsPaused(false);
      setHasPlaybackStarted(true);
    }

    // Also seek VidRift player if supported
    const win = iframeRef?.current?.contentWindow;
    if (win) {
      try {
        win.postMessage(
          { type: "vidrift:resume", currentTime: clamped },
          "*",
        );
      } catch {}
    }
  };

  const stepManualTime = (deltaSec) => {
    const base =
      isPausedRef.current
        ? baseTimeRef.current
        : baseTimeRef.current + (performance.now() - basePerfRef.current) / 1000;
    setManualTime(base + deltaSec, { startClock: true });
  };

  const handleClockJumpSubmit = (e) => {
    e.preventDefault();
    const parsed = parseClockInput(clockDraft);
    if (parsed !== null) {
      setManualTime(parsed, { startClock: true });
    }
    setEditingClock(false);
  };

  const toggleManualPlayPause = () => {
    if (isPausedRef.current) {
      basePerfRef.current = performance.now();
      isPausedRef.current = false;
      hasPlaybackStartedRef.current = true;
      setIsPaused(false);
      setHasPlaybackStarted(true);
    } else {
      const nowTime =
        baseTimeRef.current +
        (performance.now() - basePerfRef.current) / 1000;
      baseTimeRef.current = nowTime;
      basePerfRef.current = performance.now();
      isPausedRef.current = true;
      setCurrentTime(nowTime);
      setIsPaused(true);
    }
  };

  const showHudToast = useCallback((msg) => {
    setHudToast(msg);
    if (hudTimerRef.current) clearTimeout(hudTimerRef.current);
    hudTimerRef.current = setTimeout(() => {
      setHudToast("");
      hudTimerRef.current = null;
    }, 1500);
  }, []);

  useEffect(() => {
    return () => {
      if (hudTimerRef.current) clearTimeout(hudTimerRef.current);
    };
  }, []);

  const updateSubPrefs = useCallback((patch) => {
    setSubPrefs((prev) => saveSubtitlePrefs({ ...prev, ...patch }));
  }, []);

  const resetSubPrefs = useCallback(() => {
    setSubPrefs(saveSubtitlePrefs(DEFAULT_SUBTITLE_PREFS));
    showHudToast("↺ Хадмалын загвар анхдагч боллоо");
  }, [showHudToast]);

  const effectiveTime = Math.max(0, currentTime + offsetSec);

  const activeCues = useMemo(() => {
    if (!subEnabled || cues.length === 0) return [];
    return getActiveSubtitleCues(cues, effectiveTime);
  }, [cues, effectiveTime, subEnabled]);

  const activeSourceCues = useMemo(() => {
    if (!subEnabled || !dualSubEnabled || sourceCues.length === 0) return [];
    return getActiveSubtitleCues(sourceCues, effectiveTime);
  }, [sourceCues, effectiveTime, subEnabled, dualSubEnabled]);

  const { topItems, bottomItems } = useMemo(() => {
    if (!hasSub || cues.length === 0 || activeCues.length === 0) {
      return { topItems: [], bottomItems: [] };
    }
    return splitSubtitleSlots(activeCues, activeSourceCues);
  }, [hasSub, cues.length, activeCues, activeSourceCues]);

  const adjustOffset = useCallback(
    (delta, { toast = false } = {}) => {
      setOffsetSec((prev) => {
        const next = clampSyncOffsetSec(prev + delta);
        saveEpisodeSyncOffset(subKey, next);
        if (toast) {
          showHudToast(
            `⏱ Синк: ${next > 0 ? `+${next.toFixed(1)}` : next.toFixed(1)}с`,
          );
        }
        return next;
      });
    },
    [subKey, showHudToast],
  );

  const setExactOffset = useCallback(
    (nextVal, { toast = true, label = "⏱ Синк" } = {}) => {
      const next = clampSyncOffsetSec(nextVal);
      setOffsetSec(next);
      saveEpisodeSyncOffset(subKey, next);
      if (toast) {
        showHudToast(
          `${label}: ${next > 0 ? `+${next.toFixed(1)}` : next.toFixed(1)}с`,
        );
      }
    },
    [subKey, showHudToast],
  );

  const resetOffset = useCallback(() => {
    setOffsetSec(0);
    setEditingOffset(false);
    saveEpisodeSyncOffset(subKey, 0);
    showHudToast("⏱ Синк: 0.0с");
  }, [subKey, showHudToast]);

  const handleOffsetDraftSubmit = (e) => {
    e.preventDefault();
    const cleaned = String(offsetDraft || "")
      .trim()
      .replace(/,/g, ".")
      .replace(/[сs]+$/i, "");
    const parsed = Number(cleaned);
    if (Number.isFinite(parsed)) {
      setExactOffset(parsed, { toast: true });
    }
    setEditingOffset(false);
  };

  const syncCueToCurrentTime = useCallback(
    (cueStartSec) => {
      const liveVideoSec = nativePlayback?.active
        ? currentTime
        : isPausedRef.current
          ? baseTimeRef.current
          : baseTimeRef.current +
            (hasAutoSyncRef.current
              ? Math.min((performance.now() - basePerfRef.current) / 1000, 3.0)
              : (performance.now() - basePerfRef.current) / 1000);
      const next = computeSyncOffsetForCue(cueStartSec, liveVideoSec);
      setExactOffset(next, { toast: true, label: "🎯 Энд таарууллаа" });
    },
    [nativePlayback?.active, currentTime, setExactOffset],
  );

  const loadEditableBlocks = useCallback(async () => {
    const raw = await loadMongolSubtitleText(subKey);
    const parsed = raw ? parseSrtBlocksDetailed(raw) : [];
    if (parsed.length > 0) return parsed;
    return cuesRef.current.map((c, idx) => {
      const startStr = formatSrtTimestamp(c.start);
      const endStr = formatSrtTimestamp(c.end);
      return {
        id: idx + 1,
        startSec: c.start,
        endSec: c.end,
        startStr,
        endStr,
        timeLine: `${startStr} --> ${endStr}`,
        text: c.rawText || c.text || "",
      };
    });
  }, [subKey]);

  const applyDraftBlocks = useCallback((nextBlocks) => {
    setEditBlocks(nextBlocks);
    setEditDirty(true);
    const previewSrt = buildSrtFromEditableBlocks(nextBlocks);
    if (previewSrt && previewSrt.includes("-->")) {
      setCues(parseSrtToCues(previewSrt));
    }
  }, []);

  const enterAdminEditMode = useCallback(
    async (focusIdx = null) => {
      if (!isAdmin) return;
      setSubMenuOpen(false);
      setTranscriptOpen(true);
      setAdminEditMode(true);
      let working = editBlocks;
      if (!editDirtyRef.current || working.length === 0) {
        working = await loadEditableBlocks();
        setEditBlocks(working);
      }
      if (typeof focusIdx === "number" && focusIdx >= 0 && focusIdx < working.length) {
        setEditingCueIdx(focusIdx);
      } else {
        const curActive = getActiveSubtitleCues(cuesRef.current, effectiveTimeRef.current)[0];
        const curIdx = curActive
          ? working.findIndex(
              (b) =>
                Math.abs(b.startSec - curActive.start) < 0.15 &&
                Math.abs(b.endSec - curActive.end) < 0.15,
            )
          : -1;
        setEditingCueIdx(curIdx >= 0 ? curIdx : working.length > 0 ? 0 : null);
      }
    },
    [isAdmin, editBlocks, loadEditableBlocks],
  );

  const handleEditCueField = useCallback(
    (idx, patch) => {
      setPinnedEditIndices((prev) => {
        if (prev.has(idx)) return prev;
        const nextSet = new Set(prev);
        nextSet.add(idx);
        return nextSet;
      });
      const next = editBlocks.map((b, i) => {
        if (i !== idx) return b;
        const merged = { ...b, ...patch };
        const startSec =
          patch.startStr !== undefined
            ? parseSrtTimestamp(patch.startStr)
            : merged.startSec;
        const endSec =
          patch.endStr !== undefined
            ? Math.max(startSec, parseSrtTimestamp(patch.endStr))
            : Math.max(startSec, merged.endSec);
        return { ...merged, startSec, endSec };
      });
      applyDraftBlocks(next);
    },
    [editBlocks, applyDraftBlocks],
  );

  const handleNudgeCueTime = useCallback(
    (idx, deltaSec) => {
      const next = editBlocks.map((b, i) => {
        if (i !== idx) return b;
        const durationSec = Math.max(0.4, (b.endSec || 0) - (b.startSec || 0));
        const nextStart = Math.max(0, (b.startSec || 0) + deltaSec);
        const nextEnd = Math.max(nextStart + durationSec, (b.endSec || 0) + deltaSec);
        return {
          ...b,
          startSec: nextStart,
          endSec: nextEnd,
          startStr: formatSrtTimestamp(nextStart),
          endStr: formatSrtTimestamp(nextEnd),
        };
      });
      applyDraftBlocks(next);
    },
    [editBlocks, applyDraftBlocks],
  );

  const handleSnapCueToVideoTime = useCallback(
    (idx) => {
      const liveSec = Math.max(0, effectiveTimeRef.current);
      const next = editBlocks.map((b, i) => {
        if (i !== idx) return b;
        const durationSec = Math.max(0.8, (b.endSec || 0) - (b.startSec || 0));
        const nextEnd = liveSec + durationSec;
        return {
          ...b,
          startSec: liveSec,
          endSec: nextEnd,
          startStr: formatSrtTimestamp(liveSec),
          endStr: formatSrtTimestamp(nextEnd),
        };
      });
      applyDraftBlocks(next);
      showHudToast(`🎯 ${fmtClock(liveSec)} цагт таарууллаа`);
    },
    [editBlocks, applyDraftBlocks, showHudToast],
  );

  const handleInsertCueAfter = useCallback(
    (idx) => {
      const refCue = editBlocks[idx];
      const nextCue = editBlocks[idx + 1];
      const startSec = refCue
        ? Number(refCue.endSec || 0) + 0.1
        : Math.max(0, effectiveTimeRef.current);
      const defaultEnd = startSec + 2.5;
      const endSec =
        nextCue && nextCue.startSec > startSec + 0.5
          ? Math.min(defaultEnd, nextCue.startSec - 0.05)
          : defaultEnd;
      const startStr = formatSrtTimestamp(startSec);
      const endStr = formatSrtTimestamp(Math.max(startSec + 0.5, endSec));
      const newBlock = {
        id: idx + 2,
        startSec,
        endSec: Math.max(startSec + 0.5, endSec),
        startStr,
        endStr,
        timeLine: `${startStr} --> ${endStr}`,
        text: "Шинэ мөр",
      };
      const insertAt = Math.min(editBlocks.length, Math.max(0, idx + 1));
      const next = [
        ...editBlocks.slice(0, insertAt),
        newBlock,
        ...editBlocks.slice(insertAt),
      ].map((b, i) => ({ ...b, id: i + 1 }));
      applyDraftBlocks(next);
      setEditingCueIdx(insertAt);
      setTranscriptQuery("");
    },
    [editBlocks, applyDraftBlocks],
  );

  const handleDeleteEditCue = useCallback(
    (idx) => {
      const next = editBlocks
        .filter((_, i) => i !== idx)
        .map((b, i) => ({ ...b, id: i + 1 }));
      applyDraftBlocks(next);
      setEditingCueIdx(null);
    },
    [editBlocks, applyDraftBlocks],
  );

  const handleDiscardAdminEdits = useCallback(async () => {
    setEditDirty(false);
    editDirtyRef.current = false;
    setEditingCueIdx(null);
    const [freshCues, freshBlocks] = await Promise.all([
      loadMongolSubtitleCues(subKey),
      loadEditableBlocks(),
    ]);
    setCues(freshCues);
    setEditBlocks(freshBlocks);
    showHudToast("↩ Өөрчлөлтийг буцаалаа");
  }, [subKey, loadEditableBlocks, showHudToast]);

  const handleSaveAdminEditedSrt = useCallback(async () => {
    if (!isAdmin || !subKey || savingEditedSrt) return;
    const cleanSrt = buildSrtFromEditableBlocks(editBlocks);
    if (!cleanSrt || !cleanSrt.includes("-->")) {
      showHudToast("⚠ Хадгалах хүчинтэй .SRT мөр алга");
      return;
    }
    setSavingEditedSrt(true);
    try {
      const entry = getMongolSubtitleEntry(subKey);
      const res = await uploadMongolSrtText({
        key: subKey,
        srtContent: cleanSrt,
        fileName: entry?.fileName || `${subKey}.mn.srt`,
        title: entry?.title || mediaTitle || subKey,
      });
      const normalized = parseSrtBlocksDetailed(cleanSrt);
      setEditBlocks(normalized);
      setCues(parseSrtToCues(cleanSrt));
      setEditDirty(false);
      editDirtyRef.current = false;
      setEditingCueIdx(null);
      if (isSupabaseReady() && res && res.dbOk === false) {
        showHudToast("⚠ Локал хадгалагдлаа (Supabase синк алдаа)");
      } else {
        showHudToast("✓ Хадмал засагдаж бүх үзэгчдэд хадгалагдлаа!");
      }
    } catch {
      showHudToast("❌ Хадмал хадгалахад алдаа гарлаа");
    } finally {
      setSavingEditedSrt(false);
    }
  }, [isAdmin, subKey, savingEditedSrt, editBlocks, mediaTitle, showHudToast]);

  const handleBakeSyncForAllViewers = useCallback(async () => {
    const activeOffset = clampSyncOffsetSec(offsetSecRef.current);
    if (!isAdmin || !subKey || activeOffset === 0 || savingBakedSync) return;
    setSavingBakedSync(true);
    try {
      const raw = await loadMongolSubtitleText(subKey);
      if (!raw) {
        showHudToast("⚠ Эх .SRT файл уншигдсангүй");
        return;
      }
      const nextSrt = bakeSubtitleOffsetToSrt(raw, activeOffset);
      const entry = getMongolSubtitleEntry(subKey);
      const res = await uploadMongolSrtText({
        key: subKey,
        srtContent: nextSrt,
        fileName: entry?.fileName || `${subKey}.srt`,
        title: entry?.title || mediaTitle || subKey,
      });
      setCues(parseSrtToCues(nextSrt));
      setOffsetSec(0);
      setEditingOffset(false);
      saveEpisodeSyncOffset(subKey, 0);
      if (isSupabaseReady() && res && res.dbOk === false) {
        showHudToast("✓ Локал SRT шинэчлэгдлээ (Supabase синк алдаа)");
      } else {
        showHudToast("✓ Хадмалын цаг бүх үзэгчдэд хадгалагдлаа!");
      }
    } catch {
      showHudToast("❌ Хадмалын цаг хадгалахад алдаа гарлаа");
    } finally {
      setSavingBakedSync(false);
    }
  }, [isAdmin, subKey, savingBakedSync, mediaTitle, showHudToast]);

  const seekPlayerTo = useCallback(
    (targetSec) => {
      const clamped = Math.max(0, Number(targetSec) || 0);
      const wrapEl = playerWrapRefLatest.current?.current;
      const videoEl =
        wrapEl?.querySelector?.("video") ||
        (nativePlayback?.active
          ? document.querySelector(".native-hls-video")
          : null);
      if (videoEl) {
        try {
          videoEl.currentTime = clamped;
        } catch {}
        baseTimeRef.current = clamped;
        basePerfRef.current = performance.now();
        setCurrentTime(clamped);
        return;
      }
      setManualTime(clamped, { startClock: !isPausedRef.current });
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [nativePlayback?.active],
  );

  const cuesRef = useRef(cues);
  cuesRef.current = cues;
  const effectiveTimeRef = useRef(effectiveTime);
  effectiveTimeRef.current = effectiveTime;
  const offsetSecRef = useRef(offsetSec);
  offsetSecRef.current = offsetSec;
  const subMenuOpenRef = useRef(subMenuOpen);
  subMenuOpenRef.current = subMenuOpen;
  const transcriptOpenRef = useRef(transcriptOpen);
  transcriptOpenRef.current = transcriptOpen;

  const handleReplayLastCue = useCallback(() => {
    const idx = findReplayCueIndex(cuesRef.current, effectiveTimeRef.current);
    if (idx < 0) return;
    const cue = cuesRef.current[idx];
    const targetVideoSec = Math.max(0, cue.start - offsetSecRef.current - 0.08);
    seekPlayerTo(targetVideoSec);
    showHudToast(`⟲ Давтах · ${fmtClock(cue.start)}`);
  }, [seekPlayerTo, showHudToast]);

  // Cinema keyboard shortcuts: C (toggle CC), G/H (±0.1s sync), R (replay last line), Escape (close drawer)
  useEffect(() => {
    if (!hasSub || cues.length === 0) return;
    const onKeyDown = (e) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const tag = String(e.target?.tagName || "").toUpperCase();
      if (
        tag === "INPUT" ||
        tag === "TEXTAREA" ||
        tag === "SELECT" ||
        e.target?.isContentEditable
      ) {
        return;
      }
      const key = String(e.key || "").toLowerCase();
      if (key === "c") {
        e.preventDefault();
        setSubEnabled((v) => {
          const next = !v;
          showHudToast(next ? "CC Асаалттай" : "CC Унтарсан");
          return next;
        });
      } else if (key === "g") {
        e.preventDefault();
        adjustOffset(e.shiftKey ? -1.0 : -0.1, { toast: true });
      } else if (key === "h") {
        e.preventDefault();
        adjustOffset(e.shiftKey ? 1.0 : 0.1, { toast: true });
      } else if (key === "r") {
        e.preventDefault();
        handleReplayLastCue();
      } else if (e.key === "Escape") {
        if (transcriptOpenRef.current || subMenuOpenRef.current) {
          setTranscriptOpen(false);
          setSubMenuOpen(false);
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [hasSub, cues.length, adjustOffset, handleReplayLastCue, showHudToast]);

  // Auto-scroll active transcript cue into view when drawer is open
  const activeTranscriptIdx = useMemo(() => {
    if (!transcriptOpen || cues.length === 0) return -1;
    const active = activeCues[0];
    if (!active) return -1;
    return cues.findIndex(
      (c) => c.start === active.start && c.end === active.end && c.text === active.text,
    );
  }, [transcriptOpen, cues, activeCues]);

  useEffect(() => {
    if (!transcriptOpen || activeTranscriptIdx < 0 || editingCueIdx !== null) return;
    try {
      transcriptActiveRef.current?.scrollIntoView?.({
        block: "nearest",
        behavior: "smooth",
      });
    } catch {}
  }, [transcriptOpen, activeTranscriptIdx, editingCueIdx]);

  const filteredTranscript = useMemo(() => {
    if (!transcriptOpen) return [];
    const q = transcriptQuery.trim().toLowerCase();
    if (adminEditMode && editBlocks.length > 0) {
      return editBlocks
        .map((blk, idx) => ({
          cue: { start: blk.startSec, end: blk.endSec, text: blk.text },
          block: blk,
          idx,
        }))
        .filter(({ block, idx }) => {
          if (!q) return true;
          if (idx === editingCueIdx || pinnedEditIndices.has(idx)) return true;
          return (
            String(idx + 1).includes(q) ||
            block.text.toLowerCase().includes(q) ||
            block.startStr.toLowerCase().includes(q) ||
            fmtClock(block.startSec).includes(q)
          );
        });
    }
    return cues
      .map((cue, idx) => ({ cue, block: null, idx }))
      .filter(({ cue }) => {
        if (!q) return true;
        return (
          cue.text.toLowerCase().includes(q) ||
          fmtClock(cue.start).includes(q)
        );
      });
  }, [
    transcriptOpen,
    adminEditMode,
    editBlocks,
    cues,
    transcriptQuery,
    editingCueIdx,
    pinnedEditIndices,
  ]);

  const bgAlpha = Math.max(0, Math.min(100, Number(subPrefs.bgOpacity ?? 74))) / 100;
  const isTransparentBg = bgAlpha <= 0.02;
  const legacyBgClass = isTransparentBg
    ? "transparent"
    : bgAlpha >= 0.9
      ? "solid"
      : "dark";

  const pillStyle = useMemo(
    () => ({
      color: subPrefs.color,
      fontFamily: getSubtitleFontCss(subPrefs.fontFamily),
      backgroundColor: isTransparentBg
        ? "transparent"
        : `rgba(6, 6, 10, ${bgAlpha.toFixed(2)})`,
      borderColor: isTransparentBg
        ? "transparent"
        : `rgba(255, 255, 255, ${(bgAlpha * 0.16).toFixed(2)})`,
      boxShadow: isTransparentBg ? "none" : undefined,
      ...(subPrefs.edgeStyle === "outline"
        ? {}
        : { textShadow: getSubtitleEdgeShadowCss(subPrefs.edgeStyle) }),
    }),
    [subPrefs.color, subPrefs.fontFamily, subPrefs.edgeStyle, isTransparentBg, bgAlpha],
  );

  const bottomContainerStyle = useMemo(
    () =>
      subPrefs.bottomOffset > 0
        ? { "--mn-sub-lift": `${subPrefs.bottomOffset}%` }
        : undefined,
    [subPrefs.bottomOffset],
  );

  const nativeCueCss = useMemo(
    () => buildNativeCueStyleCss(subPrefs),
    [subPrefs],
  );

  const canShowPauseCard =
    (hasAutoSync || Boolean(nativePlayback?.active)) &&
    showPauseCard &&
    Boolean(mediaTitle || mediaOverview);
  const showSyncNotice =
    hasSub &&
    cues.length > 0 &&
    syncTimedOut &&
    !hasAutoSync &&
    !dismissedSyncHint &&
    !nativePlayback?.active &&
    !webviewLoading;
  const showNativeSubNotice =
    !showSyncNotice &&
    !supportsNativeSubControl &&
    hasSub &&
    cues.length > 0 &&
    subEnabled &&
    !dismissedSyncHint &&
    !nativePlayback?.active &&
    !webviewLoading;
  const showToolbarAlert = showSyncNotice || showNativeSubNotice;

  if (!hasSub && !canShowPauseCard) return null;

  const syncModeLabel = sourceLabel || playerSource || "Энэ сервер";
  const isManualFallback = !nativePlayback?.active && !hasAutoSync;
  const isPlayerControlsHidden = nativePlayback?.active
    ? nativePlayback.controlsVisible === false && !isPaused
    : iframeUiState === "hidden" && !isPaused && !controlsVisible;
  const isNativeVideoOverlay = Boolean(
    nativePlayback?.active && nativePlayback?.isNativeVideo,
  );
  const isFullscreenActive = Boolean(playerFullscreen || nativeFsActive);
  const dockedAbove = Boolean(toolbarPortalEl && !isFullscreenActive);
  const toolbarVisible = dockedAbove
    ? true
    : nativePlayback?.active
      ? nativePlayback.controlsVisible !== false ||
        isPaused ||
        subMenuOpen ||
        transcriptOpen ||
        toolbarHovered ||
        showToolbarAlert
      : controlsVisible ||
        subMenuOpen ||
        transcriptOpen ||
        toolbarHovered ||
        showToolbarAlert;
  const toolsExpanded = subMenuOpen;

  const toolbarAndTranscriptNodes =
    hasSub && !isFullscreenActive ? (
    <>
      {(subMenuOpen || (transcriptOpen && !(dockedAbove && adminEditMode))) && (
        <div
          className="mn-sub-sheet-backdrop"
          onClick={(e) => {
            e.stopPropagation();
            setSubMenuOpen(false);
            setTranscriptOpen(false);
          }}
          aria-hidden="true"
        />
      )}

      <div
        ref={toolbarRef}
        className={`mn-sub-toolbar${dockedAbove ? " mn-sub-toolbar--docked" : ""}${toolbarVisible ? " visible" : ""}${showToolbarAlert ? " sync-alert" : ""}${toolsExpanded ? " expanded" : ""}${isNativeVideoOverlay ? " mn-sub-toolbar--native" : ""}`}
        onClick={(e) => e.stopPropagation()}
        onMouseEnter={() => {
          customizerHoverRef.current = true;
          if (!dockedAbove && toolbarVisible) {
            setToolbarHovered(true);
          }
        }}
        onMouseLeave={() => {
          customizerHoverRef.current = false;
          setToolbarHovered(false);
        }}
      >
        <div className="mn-sub-sheet-handle" aria-hidden="true" />
        {showToolbarAlert && (
          <div className="mn-sub-sync-row">
            <span className="mn-sub-sync-text">
              {showSyncNotice
                ? isForeignDub
                  ? `⚠ ${syncModeLabel} (өөр хэл) — монгол хадмал авто-синкгүй`
                  : `⚠ ${syncModeLabel} — монгол хадмал авто-синкгүй`
                : `⚠ ${syncModeLabel} — давхар хадмал гарвал CC унтраах эсвэл ${syncTargetLabel} ашиглана уу`}
            </span>
            {showSyncNotice && !subMenuOpen && (
              <button
                type="button"
                className="mn-sub-tool-btn"
                onClick={() => {
                  setSubMenuOpen(true);
                  setTranscriptOpen(false);
                }}
                title="Хадмалын цагийг гараар тааруулах"
              >
                ⏱ Гар цаг
              </button>
            )}
            {onSwitchToSyncSource && (
              <button
                type="button"
                className="mn-sub-sync-cta"
                onClick={onSwitchToSyncSource}
              >
                {syncTargetLabel} рүү буцах
              </button>
            )}
            <button
              type="button"
              className="mn-sub-tool-btn"
              onClick={() => setDismissedSyncHint(true)}
              title="Анхааруулга нуух"
            >
              ✕
            </button>
          </div>
        )}
        <div className="mn-sub-tools-row">
          <div className="mn-sub-primary-group">
            {dockedAbove && (
              <span className="mn-sub-dock-brand">
                <span
                  className={`mn-sub-dock-dot${subEnabled ? " active" : ""}`}
                  aria-hidden="true"
                />
                Хадмал
                {offsetSec !== 0 && (
                  <span className="mn-sub-dock-offset">
                    {offsetSec > 0
                      ? `+${offsetSec.toFixed(1)}с`
                      : `${offsetSec.toFixed(1)}с`}
                  </span>
                )}
              </span>
            )}
            <span className="mn-sub-sheet-title">Хадмалын тохиргоо</span>
            <div className="mn-sub-primary-btns">
              <button
                type="button"
                className={`mn-sub-tool-btn mn-sub-cc-btn${subEnabled ? " active" : ""}`}
                onClick={() => {
                  setSubEnabled((v) => {
                    const next = !v;
                    showHudToast(next ? "CC Асаалттай" : "CC Унтарсан");
                    return next;
                  });
                }}
                title="Монгол хадмал асаах/унтраах (C)"
              >
                <SubtitlesIcon size={14} />
                <span>
                  CC <span className="mn-sub-cc-state">{subEnabled ? "ON" : "OFF"}</span>
                </span>
              </button>
              <button
                type="button"
                className="mn-sub-tool-btn mn-sub-icon-btn mn-sub-secondary-icon"
                onClick={handleReplayLastCue}
                title="Өмнөх мөрийг давтаж сонсох (R)"
                aria-label="Өмнөх мөрийг давтах"
              >
                <ReplayLineIcon size={14} />
                {dockedAbove && <span className="mn-sub-dock-btn-label">Давтах</span>}
              </button>
              <button
                type="button"
                className={`mn-sub-tool-btn mn-sub-icon-btn mn-sub-secondary-icon${transcriptOpen && !adminEditMode ? " active" : ""}`}
                onClick={() => {
                  if (transcriptOpen && adminEditMode) {
                    setAdminEditMode(false);
                    setEditingCueIdx(null);
                  } else {
                    setAdminEditMode(false);
                    setTranscriptOpen((v) => !v);
                  }
                  setSubMenuOpen(false);
                }}
                title="Хадмалын бүрэн бичвэр (дарж үсрэх)"
                aria-label="Хадмалын бичвэр"
                aria-expanded={transcriptOpen}
              >
                <TranscriptIcon size={14} />
                {dockedAbove && <span className="mn-sub-dock-btn-label">Бичвэр</span>}
              </button>
              {isAdmin && (
                <button
                  type="button"
                  className={`mn-sub-tool-btn mn-sub-admin-edit-btn${transcriptOpen && adminEditMode ? " active" : ""}${editDirty ? " is-dirty" : ""}`}
                  onClick={() => {
                    if (transcriptOpen && adminEditMode) {
                      setTranscriptOpen(false);
                    } else {
                      enterAdminEditMode();
                    }
                  }}
                  title="Админ: хадмалын мөр засаж хадгалах"
                  aria-label="Хадмал засах"
                >
                  <span>✏️</span>
                  {dockedAbove && (
                    <span className="mn-sub-dock-btn-label mn-sub-dock-btn-label--always">
                      Засах{editDirty ? " ●" : ""}
                    </span>
                  )}
                </button>
              )}
              <button
                type="button"
                className={`mn-sub-tool-btn mn-sub-more-btn${subMenuOpen ? " active" : ""}${offsetSec !== 0 ? " has-offset" : ""}`}
                onClick={() => {
                  setSubMenuOpen((v) => !v);
                  setTranscriptOpen(false);
                }}
                title="Хадмалын тохиргоо (загвар, хэмжээ, өнгө, синк)"
                aria-label="Хадмалын тохиргоо"
                aria-expanded={toolsExpanded}
              >
                <SlidersIcon size={14} />
                {dockedAbove && (
                  <span className="mn-sub-dock-btn-label mn-sub-dock-btn-label--always">
                    Загвар
                  </span>
                )}
                {offsetSec !== 0 && (
                  <span className="mn-sub-offset-dot" aria-hidden="true" />
                )}
              </button>
            </div>
          </div>

          <div className={`mn-sub-tools-extra${toolsExpanded ? " open" : ""}`}>
            {dockedAbove && (
              <div className="mn-sub-dock-sheet-head">
                <div className="mn-sub-sheet-handle" aria-hidden="true" />
                <div className="mn-sub-dock-sheet-head-row">
                  <span className="mn-sub-dock-sheet-title">Хадмалын тохиргоо</span>
                  <button
                    type="button"
                    className="mn-sub-tool-btn"
                    onClick={() => setSubMenuOpen(false)}
                    title="Хаах"
                    aria-label="Тохиргоо хаах"
                  >
                    ✕
                  </button>
                </div>
              </div>
            )}
              {!nativePlayback?.active && (
                <div className="mn-sub-manual-bar">
                  <button
                    type="button"
                    className={`mn-sub-tool-btn${!isPaused ? " active" : ""}`}
                    onClick={toggleManualPlayPause}
                    title={isPaused ? "Хадмал эхлүүлэх" : "Хадмал түр зогсоох"}
                    style={{ fontVariantNumeric: "tabular-nums" }}
                  >
                    {isPaused ? "▶" : "⏸"} {fmtClock(effectiveTime)}
                  </button>
                  {isManualFallback && (
                    <>
                      {editingClock ? (
                        <form
                          onSubmit={handleClockJumpSubmit}
                          style={{ display: "inline-flex", alignItems: "center", gap: 3 }}
                        >
                          <input
                            type="text"
                            className="mn-sub-time-input"
                            value={clockDraft}
                            onChange={(e) => setClockDraft(e.target.value)}
                            placeholder="09:53"
                            autoFocus
                            onKeyDown={(e) => {
                              if (e.key === "Escape") {
                                e.stopPropagation();
                                setEditingClock(false);
                              }
                            }}
                          />
                          <button type="submit" className="mn-sub-tool-btn active">
                            Очих
                          </button>
                        </form>
                      ) : (
                        <button
                          type="button"
                          className="mn-sub-tool-btn"
                          onClick={() => {
                            setClockDraft(fmtClock(effectiveTime));
                            setEditingClock(true);
                          }}
                          title="Тоглуулагчийн цагийг гараар оруулах (жнь 09:53)"
                        >
                          Цаг тавих
                        </button>
                      )}
                      <button
                        type="button"
                        className="mn-sub-tool-btn"
                        onClick={() => stepManualTime(-60)}
                        title="-1 минут ухраах"
                      >
                        -1м
                      </button>
                      <button
                        type="button"
                        className="mn-sub-tool-btn"
                        onClick={() => stepManualTime(-10)}
                        title="-10 секунд ухраах"
                      >
                        -10с
                      </button>
                      <button
                        type="button"
                        className="mn-sub-tool-btn"
                        onClick={() => stepManualTime(10)}
                        title="+10 секунд гүйлгэх"
                      >
                        +10с
                      </button>
                      <button
                        type="button"
                        className="mn-sub-tool-btn"
                        onClick={() => stepManualTime(60)}
                        title="+1 минут гүйлгэх"
                      >
                        +1м
                      </button>
                    </>
                  )}
                  <button
                    type="button"
                    className="mn-sub-tool-btn"
                    onClick={() => setManualTime(0)}
                    title="Хадмалын цагийг 00:00 болгож тэглэх"
                  >
                    ↺
                  </button>
                </div>
              )}

              {/* Netflix-grade Live Preview Subtitle Customizer */}
              <div className="mn-sub-customizer">
                <div className="mn-sub-preview-stage">
                  <div
                    className={`mn-sub-preview-pill mn-sub-preview--${subPrefs.fontSize} mn-sub-edge--${subPrefs.edgeStyle}`}
                    style={pillStyle}
                  >
                    — Сайн байна уу? Өнөөдөр сайхан өдөр байна.
                  </div>
                </div>

                {/* Cinema Style Presets */}
                <div className="mn-sub-cust-section">
                  <span className="mn-sub-cust-label">Загвар</span>
                  <div className="mn-sub-cust-chips">
                    {SUBTITLE_STYLE_PRESETS.map((preset) => {
                      const isActive =
                        subPrefs.color === preset.prefs.color &&
                        subPrefs.edgeStyle === preset.prefs.edgeStyle &&
                        subPrefs.bgOpacity === preset.prefs.bgOpacity &&
                        subPrefs.fontFamily === preset.prefs.fontFamily;
                      return (
                        <button
                          key={preset.id}
                          type="button"
                          className={`mn-sub-chip${isActive ? " active" : ""}`}
                          onClick={() => updateSubPrefs(preset.prefs)}
                        >
                          {preset.label}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Size + Edge Row */}
                <div className="mn-sub-cust-grid">
                  <div className="mn-sub-cust-section">
                    <span className="mn-sub-cust-label">Хэмжээ</span>
                    <div className="mn-sub-cust-chips">
                      {[
                        { id: "sm", label: "А-" },
                        { id: "md", label: "А" },
                        { id: "lg", label: "А+" },
                        { id: "xl", label: "XL" },
                      ].map((sz) => (
                        <button
                          key={sz.id}
                          type="button"
                          className={`mn-sub-chip${subPrefs.fontSize === sz.id ? " active" : ""}`}
                          onClick={() => updateSubPrefs({ fontSize: sz.id })}
                        >
                          {sz.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="mn-sub-cust-section">
                    <span className="mn-sub-cust-label">Хүрээ</span>
                    <div className="mn-sub-cust-chips">
                      {[
                        { id: "shadow", label: "Сүүдэр" },
                        { id: "outline", label: "Хүрээ" },
                        { id: "none", label: "Үгүй" },
                      ].map((edge) => (
                        <button
                          key={edge.id}
                          type="button"
                          className={`mn-sub-chip${subPrefs.edgeStyle === edge.id ? " active" : ""}`}
                          onClick={() => updateSubPrefs({ edgeStyle: edge.id })}
                        >
                          {edge.label}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>

                {/* Colors + Cyrillic Font */}
                <div className="mn-sub-cust-grid">
                  <div className="mn-sub-cust-section">
                    <span className="mn-sub-cust-label">Өнгө</span>
                    <div className="mn-sub-swatches">
                      {SUBTITLE_COLOR_SWATCHES.map((sw) => (
                        <button
                          key={sw.id}
                          type="button"
                          className={`mn-sub-swatch${subPrefs.color === sw.id ? " active" : ""}`}
                          style={{ background: sw.id }}
                          onClick={() => updateSubPrefs({ color: sw.id })}
                          title={sw.label}
                          aria-label={sw.label}
                        />
                      ))}
                    </div>
                  </div>

                  <div className="mn-sub-cust-section">
                    <span className="mn-sub-cust-label">Фонт</span>
                    <div className="mn-sub-cust-chips">
                      {SUBTITLE_FONT_FAMILIES.map((ff) => (
                        <button
                          key={ff.id}
                          type="button"
                          className={`mn-sub-chip${subPrefs.fontFamily === ff.id ? " active" : ""}`}
                          onClick={() => updateSubPrefs({ fontFamily: ff.id })}
                        >
                          {ff.label}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>

                {/* Opacity + Vertical Position Sliders */}
                <div className="mn-sub-cust-grid">
                  <label className="mn-sub-slider-field">
                    <span className="mn-sub-cust-label">
                      Дэвсгэр <b>{subPrefs.bgOpacity}%</b>
                    </span>
                    <input
                      type="range"
                      min={0}
                      max={100}
                      step={5}
                      value={subPrefs.bgOpacity}
                      onChange={(e) =>
                        updateSubPrefs({ bgOpacity: Number(e.target.value) })
                      }
                      aria-label="Хадмалын дэвсгэрийн тунгалагшил"
                    />
                  </label>
                  <label className="mn-sub-slider-field">
                    <span className="mn-sub-cust-label">
                      Өндөр <b>+{subPrefs.bottomOffset}%</b>
                    </span>
                    <input
                      type="range"
                      min={0}
                      max={22}
                      step={1}
                      value={subPrefs.bottomOffset}
                      onChange={(e) =>
                        updateSubPrefs({ bottomOffset: Number(e.target.value) })
                      }
                      aria-label="Хадмалын босоо байрлал"
                    />
                  </label>
                </div>

                {/* Per-episode Sync Offset + Dual Sub + Reset */}
                <div className="mn-sub-cust-footer">
                  <div className="mn-sub-sync-group">
                    <span className="mn-sub-cust-label">Синк</span>
                    {[
                      { d: -5, label: "-5", title: "Хадмал 5с хойшлуулах (түрүүлж гарсан бол)" },
                      { d: -1, label: "-1", title: "Хадмал 1с хойшлуулах (Shift+G)" },
                      { d: -0.5, label: "-0.5", title: "Хадмал 0.5с хойшлуулах" },
                      { d: -0.1, label: "-0.1", title: "Хадмал 0.1с хойшлуулах (G)" },
                    ].map((btn) => (
                      <button
                        key={btn.label}
                        type="button"
                        className="mn-sub-chip"
                        onClick={() => adjustOffset(btn.d, { toast: true })}
                        title={btn.title}
                      >
                        {btn.label}
                      </button>
                    ))}
                    {editingOffset ? (
                      <form
                        onSubmit={handleOffsetDraftSubmit}
                        style={{ display: "inline-flex", alignItems: "center", gap: 3 }}
                      >
                        <input
                          type="text"
                          className="mn-sub-time-input"
                          style={{ width: 54 }}
                          value={offsetDraft}
                          onChange={(e) => setOffsetDraft(e.target.value)}
                          placeholder="+12.5"
                          autoFocus
                          onBlur={() => setEditingOffset(false)}
                          onKeyDown={(e) => {
                            if (e.key === "Escape") {
                              e.stopPropagation();
                              setEditingOffset(false);
                            }
                          }}
                        />
                      </form>
                    ) : (
                      <button
                        type="button"
                        className={`mn-sub-chip mn-sub-chip--mono${offsetSec !== 0 ? " active" : ""}`}
                        onClick={() => {
                          setOffsetDraft(offsetSec.toFixed(1));
                          setEditingOffset(true);
                        }}
                        onDoubleClick={resetOffset}
                        title="Дарж тоо оруулах · 0 болгох бол «0с» дарна уу"
                      >
                        {offsetSec > 0
                          ? `+${offsetSec.toFixed(1)}с`
                          : `${offsetSec.toFixed(1)}с`}
                      </button>
                    )}
                    {[
                      { d: 0.1, label: "+0.1", title: "Хадмал 0.1с эрт гаргуулах (H)" },
                      { d: 0.5, label: "+0.5", title: "Хадмал 0.5с эрт гаргуулах" },
                      { d: 1, label: "+1", title: "Хадмал 1с эрт гаргуулах (Shift+H)" },
                      { d: 5, label: "+5", title: "Хадмал 5с эрт гаргуулах (хоцорч гарсан бол)" },
                    ].map((btn) => (
                      <button
                        key={btn.label}
                        type="button"
                        className="mn-sub-chip"
                        onClick={() => adjustOffset(btn.d, { toast: true })}
                        title={btn.title}
                      >
                        {btn.label}
                      </button>
                    ))}
                    {offsetSec !== 0 && (
                      <button
                        type="button"
                        className="mn-sub-chip"
                        onClick={resetOffset}
                        title="Синкийг 0.0с болгож тэглэх"
                      >
                        ↺ 0с
                      </button>
                    )}
                  </div>

                  <div className="mn-sub-sync-hint">
                    Хоцорвол <b>+</b> (эрт гаргуулах) · Түрүүлбэл <b>−</b> (хойшлуулах) · эсвэл{" "}
                    <button
                      type="button"
                      className="mn-sub-sync-hint-link"
                      onClick={() => {
                        setSubMenuOpen(false);
                        setTranscriptOpen(true);
                      }}
                    >
                      ☰ Бичвэрээс 🎯 1 даралтаар тааруулах
                    </button>
                  </div>

                  {isAdmin && offsetSec !== 0 && (
                    <button
                      type="button"
                      className="mn-sub-sync-save-btn"
                      disabled={savingBakedSync}
                      onClick={handleBakeSyncForAllViewers}
                      title="Энэ цагийн зөрүүг .SRT файлд бүрмөсөн шингээж бүх хэрэглэгчдэд хадгалах"
                    >
                      {savingBakedSync
                        ? "⏳ SRT файл шинэчилж байна…"
                        : `💾 ${offsetSec > 0 ? `+${offsetSec.toFixed(1)}с` : `${offsetSec.toFixed(1)}с`} синк бүх үзэгчдэд хадгалах (SRT засах)`}
                    </button>
                  )}

                  <div className="mn-sub-cust-actions">
                    {sourceCues.length > 0 && (
                      <button
                        type="button"
                        className={`mn-sub-chip${dualSubEnabled ? " active" : ""}`}
                        onClick={() => {
                          setDualSubEnabled((v) => {
                            const next = !v;
                            storage.set("dualSubEnabled", next);
                            return next;
                          });
                        }}
                        title="Хос хадмал (MN + Эх хэл)"
                      >
                        Хос хэл
                      </button>
                    )}
                    <button
                      type="button"
                      className="mn-sub-chip"
                      onClick={resetSubPrefs}
                      title="Хадмалын загварыг анхны байдалд оруулах"
                    >
                      ↺ Анхдагч
                    </button>
                  </div>
                </div>

                <div className="mn-sub-hotkeys-hint">
                  <span><kbd>C</kbd> CC</span>
                  <span><kbd>G</kbd>/<kbd>H</kbd> ±0.1с (Shift ±1с)</span>
                  <span><kbd>R</kbd> Давтах</span>
                </div>
              </div>
            </div>
          </div>
        </div>

      {/* Clickable, Searchable & Admin-Editable Transcript Drawer */}
      {transcriptOpen && (
        <div
          ref={transcriptRef}
          className={`mn-sub-transcript${dockedAbove ? " mn-sub-transcript--docked" : ""}${adminEditMode ? " mn-sub-transcript--edit" : ""}`}
          onClick={(e) => e.stopPropagation()}
          role="dialog"
          aria-label="Хадмалын бичвэр"
        >
          <div className="mn-sub-sheet-handle" aria-hidden="true" />
          <div className="mn-sub-transcript-head">
            <span className="mn-sub-transcript-title">
              {adminEditMode
                ? `✏️ Хадмал засах (${editBlocks.length || cues.length})`
                : `☰ Хадмалын бичвэр (${cues.length})`}
            </span>
            <div style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
              {isAdmin && (
                <button
                  type="button"
                  className={`mn-sub-tool-btn${adminEditMode ? " active" : ""}`}
                  onClick={() => {
                    if (adminEditMode) {
                      setAdminEditMode(false);
                      setEditingCueIdx(null);
                    } else {
                      enterAdminEditMode();
                    }
                  }}
                  title="Хадмал засах горим асаах/унтраах"
                >
                  {adminEditMode ? "👁 Унших" : "✏️ Засах"}
                </button>
              )}
              <button
                type="button"
                className="mn-sub-tool-btn"
                onClick={() => setTranscriptOpen(false)}
                title="Хаах"
              >
                ✕
              </button>
            </div>
          </div>
          <input
            type="text"
            className="mn-sub-transcript-search"
            placeholder={
              adminEditMode
                ? "🔍 Засах мөр хайх (текст, дугаар, цаг)…"
                : "🔍 Хадмалаас хайх..."
            }
            value={transcriptQuery}
            onChange={(e) => {
              setTranscriptQuery(e.target.value);
              setPinnedEditIndices(new Set());
            }}
          />
          {!adminEditMode ? (
            <div className="mn-sub-transcript-sync-tip">
              🎯 Видео <b>{fmtClock(currentTime)}</b> — яг хэлэгдэж буй мөрийн <b>🎯</b> дээр дарж 1 даралтаар тааруулна
              {offsetSec !== 0 && (
                <span className="mn-sub-transcript-sync-pill">
                  {offsetSec > 0 ? `+${offsetSec.toFixed(1)}с` : `${offsetSec.toFixed(1)}с`}
                </span>
              )}
            </div>
          ) : (
            <div className="mn-sub-admin-edit-bar">
              <div className="mn-sub-admin-edit-bar-top">
                <span className="mn-sub-admin-edit-hint">
                  {editDirty
                    ? "● Хадгалаагүй өөрчлөлт байна (видео дээр шууд харагдана)"
                    : "Аль ч мөр дээр дараад шууд засаж хадгална"}
                </span>
                <button
                  type="button"
                  className="mn-sub-admin-mini-btn"
                  onClick={() =>
                    handleInsertCueAfter(
                      editingCueIdx != null
                        ? editingCueIdx
                        : activeTranscriptIdx >= 0
                          ? activeTranscriptIdx
                          : editBlocks.length - 1,
                    )
                  }
                >
                  ➕ Мөр нэмэх
                </button>
              </div>
              {editDirty && (
                <div className="mn-sub-admin-save-row">
                  <button
                    type="button"
                    className="mn-sub-admin-save-btn"
                    disabled={savingEditedSrt}
                    onClick={handleSaveAdminEditedSrt}
                  >
                    {savingEditedSrt
                      ? "⏳ Хадгалж байна…"
                      : "💾 Бүх үзэгчдэд хадгалах"}
                  </button>
                  <button
                    type="button"
                    className="mn-sub-admin-discard-btn"
                    disabled={savingEditedSrt}
                    onClick={handleDiscardAdminEdits}
                  >
                    ↩ Буцаах
                  </button>
                </div>
              )}
            </div>
          )}
          {isAdmin && offsetSec !== 0 && !adminEditMode && (
            <button
              type="button"
              className="mn-sub-sync-save-btn mn-sub-sync-save-btn--drawer"
              disabled={savingBakedSync}
              onClick={handleBakeSyncForAllViewers}
            >
              {savingBakedSync
                ? "⏳ Хадгалж байна…"
                : `💾 ${offsetSec > 0 ? `+${offsetSec.toFixed(1)}с` : `${offsetSec.toFixed(1)}с`} синк бүх үзэгчдэд хадгалах`}
            </button>
          )}
          <div className="mn-sub-transcript-list">
            {filteredTranscript.length === 0 ? (
              <div className="mn-sub-transcript-empty">
                Тохирох мөр олдсонгүй
              </div>
            ) : (
              filteredTranscript.map(({ cue, block, idx }) => {
                const isCur = idx === activeTranscriptIdx;
                const isEditingThis = adminEditMode && editingCueIdx === idx && block;

                if (isEditingThis) {
                  return (
                    <div
                      key={`edit_${idx}`}
                      ref={isCur ? transcriptActiveRef : null}
                      className="mn-sub-inline-editor"
                    >
                      <div className="mn-sub-inline-editor-head">
                        <span className="mn-sub-inline-num">#{idx + 1}</span>
                        <input
                          type="text"
                          className="mn-sub-inline-ts"
                          value={block.startStr}
                          aria-label="Эхлэх цаг"
                          onChange={(e) =>
                            handleEditCueField(idx, { startStr: e.target.value })
                          }
                        />
                        <span style={{ opacity: 0.55, fontSize: 11 }}>→</span>
                        <input
                          type="text"
                          className="mn-sub-inline-ts"
                          value={block.endStr}
                          aria-label="Дуусах цаг"
                          onChange={(e) =>
                            handleEditCueField(idx, { endStr: e.target.value })
                          }
                        />
                      </div>

                      <textarea
                        className="mn-sub-inline-textarea"
                        rows={Math.min(4, Math.max(2, block.text.split("\n").length))}
                        value={block.text}
                        autoFocus
                        aria-label="Хадмалын текст засах"
                        onChange={(e) =>
                          handleEditCueField(idx, { text: e.target.value })
                        }
                        onKeyDown={(e) => {
                          if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
                            e.preventDefault();
                            handleSaveAdminEditedSrt();
                          }
                        }}
                      />

                      <div className="mn-sub-inline-tools">
                        <div className="mn-sub-inline-tools-left">
                          <button
                            type="button"
                            className="mn-sub-admin-mini-btn"
                            onClick={() => handleNudgeCueTime(idx, -0.5)}
                            title="Энэ мөрийг 0.5с урагшлуулах"
                          >
                            −0.5с
                          </button>
                          <button
                            type="button"
                            className="mn-sub-admin-mini-btn"
                            onClick={() => handleNudgeCueTime(idx, 0.5)}
                            title="Энэ мөрийг 0.5с хойшлуулах"
                          >
                            +0.5с
                          </button>
                          <button
                            type="button"
                            className="mn-sub-admin-mini-btn"
                            onClick={() => handleSnapCueToVideoTime(idx)}
                            title="Одоогийн видео цагт эхлэх цагийг тааруулах"
                          >
                            🎯 {fmtClock(effectiveTime)}
                          </button>
                          <button
                            type="button"
                            className="mn-sub-admin-mini-btn"
                            onClick={() => handleInsertCueAfter(idx)}
                            title="Доор нь шинэ мөр нэмэх"
                          >
                            ➕ Доор
                          </button>
                        </div>

                        <div className="mn-sub-inline-tools-right">
                          <button
                            type="button"
                            className="mn-sub-admin-mini-btn is-danger"
                            onClick={() => handleDeleteEditCue(idx)}
                            title="Энэ мөрийг устгах"
                          >
                            🗑
                          </button>
                          <button
                            type="button"
                            className="mn-sub-admin-mini-btn is-done"
                            onClick={() => setEditingCueIdx(null)}
                          >
                            ✓ Хаах
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                }

                return (
                  <div
                    key={`${cue.start}_${idx}`}
                    ref={isCur ? transcriptActiveRef : null}
                    className={`mn-sub-transcript-item${isCur ? " active" : ""}`}
                  >
                    <button
                      type="button"
                      className={`mn-sub-transcript-row${isCur ? " active" : ""}`}
                      onClick={() => {
                        const targetSec = Math.max(0, cue.start - offsetSec);
                        if (adminEditMode) {
                          setEditingCueIdx(idx);
                          if (Math.abs(effectiveTimeRef.current - targetSec) > 3) {
                            seekPlayerTo(targetSec);
                          }
                        } else {
                          seekPlayerTo(targetSec);
                          showHudToast(`▶ ${fmtClock(cue.start)}`);
                        }
                      }}
                    >
                      <span className="mn-sub-transcript-time">
                        {fmtClock(cue.start)}
                      </span>
                      <span className="mn-sub-transcript-text">{cue.text}</span>
                    </button>
                    {isAdmin && (
                      <button
                        type="button"
                        className="mn-sub-transcript-edit-btn"
                        onClick={(e) => {
                          e.stopPropagation();
                          enterAdminEditMode(idx);
                        }}
                        title="Энэ мөрийг засах"
                        aria-label={`${fmtClock(cue.start)} мөрийг засах`}
                      >
                        ✏️
                      </button>
                    )}
                    <button
                      type="button"
                      className="mn-sub-transcript-sync-btn"
                      onClick={(e) => {
                        e.stopPropagation();
                        syncCueToCurrentTime(cue.start);
                      }}
                      title={`Энэ мөрийг одоогийн видеоны цаг (${fmtClock(currentTime)}) дээр тааруулах`}
                      aria-label={`${fmtClock(cue.start)} мөрийг одоогийн цагт тааруулах`}
                    >
                      🎯
                    </button>
                  </div>
                );
              })
            )}
          </div>
        </div>
      )}
    </>
  ) : null;

  return (
    <>
      {hasSub && subEnabled && (
        <style data-mn-native-cue="1">{nativeCueCss}</style>
      )}

      {hasSub && hudToast && (
        <div className="mn-sub-hud-toast" role="status" aria-live="polite">
          {hudToast}
        </div>
      )}

      {dockedAbove && toolbarAndTranscriptNodes
        ? createPortal(toolbarAndTranscriptNodes, toolbarPortalEl)
        : toolbarAndTranscriptNodes}

      {/* Mongolian Pause Card (covers VidRift's English pause card while passing clicks through) */}
      {canShowPauseCard && (
        <div
          className={`mn-pause-overlay${isNativeVideoOverlay ? " mn-pause-overlay--native" : ""}`}
        >
          <div className="mn-pause-status">
            <span className="mn-pause-live-pill">
              <span className="mn-pause-dot" aria-hidden="true" />
              ТҮР ЗОГСООСОН
            </span>
            {episodeLabel && (
              <span className="mn-pause-ep-pill">{episodeLabel}</span>
            )}
          </div>

          {mediaTitle && <div className="mn-pause-title">{mediaTitle}</div>}

          <div className="mn-pause-meta">
            {year && <span className="mn-pause-meta-item">{year}</span>}
            {rating && (
              <span className="mn-pause-meta-item" style={{ color: "#f5c518" }}>
                ★ {rating}
              </span>
            )}
            {genres.length > 0 && (
              <span className="mn-pause-meta-item mn-pause-meta-genres">
                {genres.join(" · ").toUpperCase()}
              </span>
            )}
          </div>

          {mediaOverview && (
            <div className="mn-pause-overview">{mediaOverview}</div>
          )}
        </div>
      )}

      {/* Top-of-screen Subtitle Slot (2nd simultaneous / split speaker / ASS {\an8}) */}
      {topItems.length > 0 && (
        <div
          className={`mn-sub-top-container${isPlayerControlsHidden ? " mn-sub-top-container--controls-hidden" : ""}${isNativeVideoOverlay ? " mn-sub-top-container--native" : ""}`}
        >
          {topItems.map((item) => (
            <div
              key={item.id}
              className={`mn-sub-pill mn-sub-pill--dialogue mn-sub-pill--top mn-sub--${subPrefs.fontSize} mn-sub-bg--${legacyBgClass} mn-sub-edge--${subPrefs.edgeStyle}`}
              style={pillStyle}
            >
              <RichSubtitleText item={item} />
              {item.secondaryText && (
                <div className="mn-sub-secondary">{item.secondaryText}</div>
              )}
            </div>
          ))}
        </div>
      )}

      {/* Bottom-of-screen Subtitle Slot (primary speaker) */}
      {bottomItems.length > 0 && (
        <div
          className={`mn-sub-container${topItems.length > 0 || bottomItems.length > 1 ? " mn-sub-container--multi" : ""}${isPlayerControlsHidden ? " mn-sub-container--controls-hidden" : ""}${isNativeVideoOverlay ? " mn-sub-container--native" : ""}`}
          style={bottomContainerStyle}
        >
          {bottomItems.map((item, idx) => (
            <div
              key={item.id}
              className={`mn-sub-pill mn-sub--${subPrefs.fontSize} mn-sub-bg--${legacyBgClass} mn-sub-edge--${subPrefs.edgeStyle}${topItems.length > 0 || bottomItems.length > 1 ? ` mn-sub-pill--dialogue mn-sub-pill--speaker-${topItems.length > 0 ? 2 : (idx % 2) + 1}` : ""}`}
              style={pillStyle}
            >
              <RichSubtitleText item={item} />
              {item.secondaryText && (
                <div className="mn-sub-secondary">{item.secondaryText}</div>
              )}
            </div>
          ))}
        </div>
      )}
    </>
  );
}
