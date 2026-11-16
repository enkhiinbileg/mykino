import { useState, useEffect, useRef, useMemo } from "react";
import {
  loadMongolSubtitleCues,
  hasMongolSubtitle,
  getMongolSubtitleEntry,
  uploadMongolSrtFile,
  deleteMongolSubtitle,
  parseSrtToCues,
  parseIframePlayerMessage,
  parseClockInput,
} from "../utils/mongolSubtitles";
import { idbGet, MEDIA_STORES } from "../utils/mediaStorage";
import { storage } from "../utils/storage";
import {
  applyExplicitFullscreen,
  exitAnyFullscreen,
  getFullscreenElement,
  promoteIframeFullscreenToContainer,
} from "../utils/playerFullscreen";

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

/**
 * Admin-only button to upload / update / delete a Mongolian .srt file.
 * Used ONLY inside AdminPage.jsx!
 */
export function AdminSrtUploadButton({ subKey, title, compact = false }) {
  const fileInputRef = useRef(null);
  const [entry, setEntry] = useState(() => getMongolSubtitleEntry(subKey));
  const [uploading, setUploading] = useState(false);

  useEffect(() => {
    setEntry(getMongolSubtitleEntry(subKey));
    const sync = () => setEntry(getMongolSubtitleEntry(subKey));
    window.addEventListener("streambert:mongol-subs-changed", sync);
    return () =>
      window.removeEventListener("streambert:mongol-subs-changed", sync);
  }, [subKey]);

  const handleFileChange = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploading(true);
    try {
      const saved = await uploadMongolSrtFile({
        key: subKey,
        file,
        title,
      });
      setEntry(saved);
    } finally {
      setUploading(false);
      e.target.value = "";
    }
  };

  return (
    <div style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
      <input
        ref={fileInputRef}
        type="file"
        accept=".srt,.vtt,text/plain"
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
  syncTargetLabel = "Vidrift",
  onSwitchToSyncSource = null,
}) {
  const [cues, setCues] = useState([]);
  const [sourceCues, setSourceCues] = useState([]);
  const [hasSub, setHasSub] = useState(() => hasMongolSubtitle(subKey));
  const [subEnabled, setSubEnabled] = useState(true);
  const [dualSubEnabled, setDualSubEnabled] = useState(
    () => Boolean(storage.get("dualSubEnabled")),
  );
  const [subFontSize, setSubFontSize] = useState(
    () => storage.get("subFontSize") || "md",
  );
  const [subBgStyle, setSubBgStyle] = useState(
    () => storage.get("subBgStyle") || "dark",
  );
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
  const [offsetSec, setOffsetSec] = useState(0);
  const [controlsVisible, setControlsVisible] = useState(false);

  const baseTimeRef = useRef(0);
  const basePerfRef = useRef(performance.now());
  const isPausedRef = useRef(true);
  const hasPlaybackStartedRef = useRef(false);
  const hasAutoSyncRef = useRef(false);
  const disabledNativeSubRef = useRef(false);
  const hideTimerRef = useRef(null);
  const playerWrapRefLatest = useRef(playerWrapRef);
  playerWrapRefLatest.current = playerWrapRef;
  const iframeRefLatest = useRef(iframeRef);
  iframeRefLatest.current = iframeRef;
  const setPlayerFsRef = useRef(setPlayerFullscreen);
  setPlayerFsRef.current = setPlayerFullscreen;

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

    const onSubChanged = () => load();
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
      setOffsetSec(0);
    }
    if (subKeyChanged || sourceChanged) {
      setDismissedSyncHint(false);
      setEditingClock(false);
    }
    if (subKeyChanged || sourceChanged || webviewLoading) {
      baseTimeRef.current = 0;
      basePerfRef.current = performance.now();
      isPausedRef.current = true;
      hasPlaybackStartedRef.current = false;
      hasAutoSyncRef.current = false;
      disabledNativeSubRef.current = false;
      setCurrentTime(0);
      setIsPaused(true);
      setHasPlaybackStarted(false);
      setHasAutoSync(false);
      setSyncTimedOut(false);
      setShowPauseCard(false);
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

  // Allow Escape key to exit CSS viewport fullscreen cleanly
  useEffect(() => {
    if (!playerFullscreen) return;
    const onKeyDown = (e) => {
      if (e.key === "Escape") {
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

  // Show viewer sync pill briefly when mouse moves over the player
  useEffect(() => {
    const showControls = () => {
      setControlsVisible(true);
      if (hideTimerRef.current) clearTimeout(hideTimerRef.current);
      hideTimerRef.current = setTimeout(() => {
        setControlsVisible(false);
      }, 3200);
    };
    window.addEventListener("mousemove", showControls, { passive: true });
    return () => {
      window.removeEventListener("mousemove", showControls);
      if (hideTimerRef.current) clearTimeout(hideTimerRef.current);
    };
  }, []);

  // Subscribe to iframe player state (VidRift & standard players)
  useEffect(() => {
    if (webviewLoading || nativePlayback?.active) return;

    const disableVidriftNativeSubtitle = (win) => {
      try {
        win.postMessage(
          { type: "vidrift:set", subtitle: "off" },
          "https://embed.vidrift.net",
        );
        win.postMessage({ type: "vidrift:set", subtitle: "off" }, "*");
      } catch {}
    };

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
        if (cues.length > 0 && subEnabled && !disabledNativeSubRef.current) {
          disableVidriftNativeSubtitle(win);
          disabledNativeSubRef.current = true;
        }
      } catch {}
    };

    subscribePlayer();
    let attempts = 0;
    const poll = setInterval(() => {
      attempts += 1;
      if (hasAutoSyncRef.current || attempts >= 10) {
        clearInterval(poll);
        return;
      }
      subscribePlayer();
    }, 2000);
    return () => clearInterval(poll);
  }, [webviewLoading, nativePlayback?.active, cues.length, iframeRef, subEnabled]);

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
        setControlsVisible(true);
      } else if (evtName === "vidrift:ui-hidden") {
        setControlsVisible(false);
      }

      if (dur !== null) {
        setDuration(dur);
      }

      if (ct !== null || nextPaused !== null) {
        hasAutoSyncRef.current = true;
        setHasAutoSync(true);
        setSyncTimedOut(false);
      }

      // If VidRift keeps/enables built-in subtitles (e.g. via saved pref) while MN overlay is on, turn them off
      if (
        evtName === "vidrift:state" &&
        typeof data?.subtitle === "string" &&
        data.subtitle !== "off" &&
        cuesLenRef.current > 0 &&
        subEnabledRef.current
      ) {
        const win = iframeRefLatest.current?.current?.contentWindow;
        if (win) {
          try {
            win.postMessage(
              { type: "vidrift:set", subtitle: "off" },
              "https://embed.vidrift.net",
            );
            win.postMessage({ type: "vidrift:set", subtitle: "off" }, "*");
          } catch {}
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
        hasPlaybackStartedRef.current = true;
        setHasPlaybackStarted(true);
      }
      if (nextPaused !== null) {
        isPausedRef.current = nextPaused;
        setIsPaused(nextPaused);
      }
    };

    window.addEventListener("message", handleMessage);
    return () => window.removeEventListener("message", handleMessage);
  }, []);

  // High-precision 100ms interpolation clock (or direct native <video> sync)
  useEffect(() => {
    if (nativePlayback?.active) {
      const nativeTime = nativePlayback.currentTime || 0;
      const nativePaused = Boolean(nativePlayback.paused);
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
      return;
    }
    if (webviewLoading || cues.length === 0) return;
    const interval = setInterval(() => {
      if (isPausedRef.current) {
        basePerfRef.current = performance.now();
        return;
      }
      const elapsed = (performance.now() - basePerfRef.current) / 1000;
      setCurrentTime(baseTimeRef.current + elapsed);
    }, 100);
    return () => clearInterval(interval);
  }, [
    webviewLoading,
    cues.length,
    nativePlayback?.active,
    nativePlayback?.currentTime,
    nativePlayback?.paused,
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

  const effectiveTime = Math.max(0, currentTime + offsetSec);

  const activeCues = useMemo(() => {
    if (!subEnabled || cues.length === 0) return [];

    // Match exact SRT cue timestamp window, and always return only the latest active cue
    // so previous and next lines never overlap on screen.
    const direct = cues.filter(
      (c) => effectiveTime >= c.start && effectiveTime <= c.end,
    );
    if (direct.length > 0) {
      return [direct[direct.length - 1]];
    }

    return [];
  }, [cues, effectiveTime, subEnabled]);

  const activeSourceCue = useMemo(() => {
    if (!subEnabled || !dualSubEnabled || sourceCues.length === 0) return null;
    const direct = sourceCues.filter(
      (c) => effectiveTime >= c.start && effectiveTime <= c.end,
    );
    return direct.length > 0 ? direct[direct.length - 1] : null;
  }, [sourceCues, effectiveTime, subEnabled, dualSubEnabled]);

  const adjustOffset = (delta) => {
    setOffsetSec((prev) => {
      const next = Math.max(-300, Math.min(300, Math.round((prev + delta) * 10) / 10));
      return next;
    });
  };

  const cycleFontSize = () => {
    const order = ["sm", "md", "lg"];
    const next = order[(order.indexOf(subFontSize) + 1) % order.length];
    setSubFontSize(next);
    storage.set("subFontSize", next);
  };

  const cycleBgStyle = () => {
    const order = ["dark", "solid", "transparent"];
    const next = order[(order.indexOf(subBgStyle) + 1) % order.length];
    setSubBgStyle(next);
    storage.set("subBgStyle", next);
  };

  const showSubCue = hasSub && cues.length > 0 && activeCues.length > 0;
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

  if (!hasSub && !canShowPauseCard) return null;

  const currentCue = showSubCue ? activeCues[activeCues.length - 1] : null;
  const syncModeLabel = sourceLabel || playerSource || "Энэ сервер";
  const isManualFallback = !nativePlayback?.active && !hasAutoSync;

  return (
    <>
      {hasSub && (
        <div
          className={`mn-sub-toolbar${controlsVisible || showSyncNotice ? " visible" : ""}${showSyncNotice ? " sync-alert" : ""}`}
          onClick={(e) => e.stopPropagation()}
        >
          {showSyncNotice && (
            <div className="mn-sub-sync-row">
              <span className="mn-sub-sync-text">
                {isForeignDub
                  ? `⚠ ${syncModeLabel} (өөр хэл) — монгол хадмал авто-синкгүй`
                  : `⚠ ${syncModeLabel} — монгол хадмал авто-синкгүй`}
              </span>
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
            <button
              type="button"
              className={`mn-sub-tool-btn${subEnabled ? " active" : ""}`}
              onClick={() => setSubEnabled((v) => !v)}
              title="Монгол хадмал асаах/унтраах"
            >
              CC {subEnabled ? "ON" : "OFF"}
            </button>
            {!nativePlayback?.active && (
              <>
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
                            if (e.key === "Escape") setEditingClock(false);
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
              </>
            )}
            <button
              type="button"
              className="mn-sub-tool-btn"
              onClick={() => adjustOffset(-0.5)}
              title="Хадмал -0.5с урагшлуулах"
            >
              -0.5с
            </button>
            <button
              type="button"
              className="mn-sub-tool-btn"
              onClick={() => setOffsetSec(0)}
              title="Синк 0с болгох"
            >
              {offsetSec > 0 ? `+${offsetSec.toFixed(1)}с` : `${offsetSec.toFixed(1)}с`}
            </button>
            <button
              type="button"
              className="mn-sub-tool-btn"
              onClick={() => adjustOffset(0.5)}
              title="Хадмал +0.5с хойшлуулах"
            >
              +0.5с
            </button>
            <button
              type="button"
              className="mn-sub-tool-btn"
              onClick={cycleFontSize}
              title="Хадмалын хэмжээ"
            >
              {subFontSize === "sm" ? "А-" : subFontSize === "lg" ? "А+" : "А"}
            </button>
            <button
              type="button"
              className="mn-sub-tool-btn"
              onClick={cycleBgStyle}
              title="Хадмалын дэвсгэр"
            >
              {subBgStyle === "solid" ? "Хар" : subBgStyle === "transparent" ? "Сүүдэр" : "Дэвсгэр"}
            </button>
            {sourceCues.length > 0 && (
              <button
                type="button"
                className={`mn-sub-tool-btn${dualSubEnabled ? " active" : ""}`}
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
          </div>
        </div>
      )}

      {/* Mongolian Pause Card (covers VidRift's English pause card while passing clicks through) */}
      {canShowPauseCard && (
        <div className="mn-pause-overlay">
          <div className="mn-pause-status">
            <span style={{ color: "var(--red)" }}>ТҮР ЗОГСООСОН</span>
            {episodeLabel && (
              <>
                <span style={{ color: "rgba(255,255,255,0.35)" }}>—</span>
                <span style={{ color: "rgba(255,255,255,0.75)" }}>
                  {episodeLabel}
                </span>
              </>
            )}
          </div>

          {mediaTitle && <div className="mn-pause-title">{mediaTitle}</div>}

          <div className="mn-pause-meta">
            {year && <span>{year}</span>}
            {rating && (
              <>
                <span style={{ opacity: 0.4 }}>•</span>
                <span style={{ color: "#f5c518" }}>★ {rating}</span>
              </>
            )}
            {genres.length > 0 && (
              <>
                <span style={{ opacity: 0.4 }}>•</span>
                <span style={{ letterSpacing: "0.06em" }}>
                  {genres.join(" • ").toUpperCase()}
                </span>
              </>
            )}
          </div>

          {mediaOverview && (
            <div className="mn-pause-overview">{mediaOverview}</div>
          )}
        </div>
      )}

      {/* Active Mongolian Subtitle Cue */}
      {currentCue && (
        <div className="mn-sub-container">
          <div className={`mn-sub-pill mn-sub--${subFontSize} mn-sub-bg--${subBgStyle}`}>
            {currentCue.text}
            {activeSourceCue?.text && (
              <div className="mn-sub-secondary">{activeSourceCue.text}</div>
            )}
          </div>
        </div>
      )}
    </>
  );
}
