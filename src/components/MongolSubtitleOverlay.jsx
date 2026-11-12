import { useState, useEffect, useRef, useMemo } from "react";
import {
  loadMongolSubtitleCues,
  hasMongolSubtitle,
  getMongolSubtitleEntry,
  uploadMongolSrtFile,
  deleteMongolSubtitle,
} from "../utils/mongolSubtitles";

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
  mediaTitle = "",
  mediaOverview = "",
  episodeLabel = "",
  year = "",
  rating = null,
  genres = [],
}) {
  const [cues, setCues] = useState([]);
  const [hasSub, setHasSub] = useState(() => hasMongolSubtitle(subKey));
  const [subEnabled, setSubEnabled] = useState(true);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(3600);
  const [isPaused, setIsPaused] = useState(false);
  const [showPauseCard, setShowPauseCard] = useState(false);
  const [offsetSec, setOffsetSec] = useState(0);
  const [controlsVisible, setControlsVisible] = useState(false);

  const baseTimeRef = useRef(0);
  const basePerfRef = useRef(performance.now());
  const isPausedRef = useRef(false);
  const disabledNativeSubRef = useRef(false);
  const hideTimerRef = useRef(null);
  const playerWrapRefLatest = useRef(playerWrapRef);
  playerWrapRefLatest.current = playerWrapRef;
  const iframeRefLatest = useRef(iframeRef);
  iframeRefLatest.current = iframeRef;

  // Load cues whenever subKey or uploaded subtitle changes
  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      const exists = hasMongolSubtitle(subKey);
      if (exists) setHasSub(true);
      const parsed = await loadMongolSubtitleCues(subKey);
      if (!cancelled) {
        setCues(parsed);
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

  // Reset clock when switching movie/episode
  useEffect(() => {
    baseTimeRef.current = 0;
    basePerfRef.current = performance.now();
    isPausedRef.current = false;
    disabledNativeSubRef.current = false;
    setCurrentTime(0);
    setIsPaused(false);
    setShowPauseCard(false);
    setOffsetSec(0);
  }, [subKey]);

  // Show Mongolian Pause Card ~2.2s after pause (covering external player's English pause card)
  useEffect(() => {
    if (!isPaused) {
      setShowPauseCard(false);
      return;
    }
    const timer = setTimeout(() => {
      setShowPauseCard(true);
    }, 2200);
    return () => clearTimeout(timer);
  }, [isPaused]);

  // Keep VidRift informed about parent container fullscreen state (fs=parent)
  useEffect(() => {
    const syncFullscreenToIframe = () => {
      const win = iframeRefLatest.current?.current?.contentWindow;
      if (!win) return;
      const isFs = !!document.fullscreenElement;
      try {
        win.postMessage(
          { type: "vidrift:fullscreen-state", on: isFs },
          "https://embed.vidrift.net",
        );
        win.postMessage({ type: "vidrift:fullscreen-state", on: isFs }, "*");
      } catch {}
    };
    document.addEventListener("fullscreenchange", syncFullscreenToIframe);
    return () =>
      document.removeEventListener("fullscreenchange", syncFullscreenToIframe);
  }, []);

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
    if (webviewLoading) return;

    const subscribePlayer = () => {
      const win = iframeRef?.current?.contentWindow;
      if (!win) return;
      try {
        // VidRift official postMessage API: sends vidrift:state immediately and on every change
        win.postMessage({ type: "vidrift:get-state" }, "https://embed.vidrift.net");
        win.postMessage({ type: "vidrift:get-state" }, "*");
        win.postMessage(
          { type: "vidrift:fullscreen-state", on: !!document.fullscreenElement },
          "https://embed.vidrift.net",
        );
        if (cues.length > 0 && subEnabled && !disabledNativeSubRef.current) {
          win.postMessage(
            { type: "vidrift:set", subtitle: "off" },
            "https://embed.vidrift.net",
          );
          disabledNativeSubRef.current = true;
        }
      } catch {}
    };

    subscribePlayer();
    const t1 = setTimeout(subscribePlayer, 1500);
    const t2 = setTimeout(subscribePlayer, 4000);
    return () => {
      clearTimeout(t1);
      clearTimeout(t2);
    };
  }, [webviewLoading, cues.length, iframeRef, subEnabled]);

  // Listen to postMessage events from embedded iframe players
  useEffect(() => {
    const handleMessage = (event) => {
      let data = event.data;
      if (!data) return;
      if (typeof data === "string") {
        try {
          data = JSON.parse(data);
        } catch {
          return;
        }
      }
      if (typeof data !== "object") return;

      const evtName = String(
        data.type || data.event || data?.data?.event || "",
      ).toLowerCase();

      if (evtName === "vidrift:fullscreen") {
        const wantsFs =
          data.on !== undefined ? !!data.on : !document.fullscreenElement;
        const wrapEl = playerWrapRefLatest.current?.current;
        if (wantsFs && wrapEl && !document.fullscreenElement) {
          wrapEl.requestFullscreen?.().catch(() => {});
        } else if (!wantsFs && document.fullscreenElement) {
          document.exitFullscreen?.().catch(() => {});
        }
        return;
      }

      if (evtName === "vidrift:ui-visible") {
        setControlsVisible(true);
      } else if (evtName === "vidrift:ui-hidden") {
        setControlsVisible(false);
      }

      // Extract duration if present
      const dur =
        data.duration ??
        data?.data?.duration ??
        data?.detail?.duration ??
        data?.info?.duration;
      if (typeof dur === "number" && Number.isFinite(dur) && dur > 0) {
        setDuration(dur);
      }

      // Extract currentTime if present
      const ct =
        data.currentTime ??
        data.time ??
        data?.data?.currentTime ??
        data?.detail?.currentTime ??
        data?.info?.currentTime ??
        (evtName === "time" && typeof data.value === "number"
          ? data.value
          : undefined);

      // Determine pause/play state accurately (note: "vidrift:unpaused" must set paused=false!)
      let nextPaused = null;
      if (typeof data.paused === "boolean") {
        nextPaused = data.paused;
      } else if (
        evtName === "vidrift:unpaused" ||
        evtName === "vidrift:progress" ||
        evtName.includes("unpause") ||
        evtName.includes("playing") ||
        evtName === "play" ||
        evtName.includes("timeupdate")
      ) {
        nextPaused = false;
      } else if (
        evtName === "vidrift:paused" ||
        evtName === "pause" ||
        evtName === "paused"
      ) {
        nextPaused = true;
      }

      if (typeof ct === "number" && !Number.isNaN(ct) && ct >= 0) {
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

      if (nextPaused !== null) {
        isPausedRef.current = nextPaused;
        setIsPaused(nextPaused);
      }
    };

    window.addEventListener("message", handleMessage);
    return () => window.removeEventListener("message", handleMessage);
  }, []);

  // High-precision 100ms interpolation clock between postMessage updates
  useEffect(() => {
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
  }, [webviewLoading, cues.length]);

  const setManualTime = (newSec) => {
    const clamped = Math.max(0, Number(newSec) || 0);
    baseTimeRef.current = clamped;
    basePerfRef.current = performance.now();
    setCurrentTime(clamped);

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

  const effectiveTime = Math.max(0, currentTime + offsetSec);
  const firstCueStart = cues.length > 0 ? cues[0].start : 0;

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

  const showSubCue = hasSub && cues.length > 0 && activeCues.length > 0;
  const showMongolPause = showPauseCard && (mediaTitle || mediaOverview);

  if (!showSubCue && !showMongolPause) return null;

  const currentCue = showSubCue ? activeCues[activeCues.length - 1] : null;

  return (
    <>
      {/* Mongolian Pause Card (covers VidRift's English pause card while passing clicks through) */}
      {showMongolPause && (
        <div
          style={{
            position: "absolute",
            top: 0,
            left: 0,
            bottom: 58,
            width: "80%",
            zIndex: 20,
            pointerEvents: "none",
            background:
              "linear-gradient(90deg, rgba(8, 8, 10, 0.98) 0%, rgba(8, 8, 10, 0.94) 55%, rgba(8, 8, 10, 0.55) 78%, transparent 100%)",
            display: "flex",
            flexDirection: "column",
            justifyContent: "center",
            padding: "28px 64px 28px 44px",
          }}
        >
          <div
            style={{
              display: "flex",
              alignItems: "center",
              gap: 10,
              fontSize: 12,
              fontWeight: 700,
              letterSpacing: "0.14em",
              textTransform: "uppercase",
              marginBottom: 10,
            }}
          >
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

          {mediaTitle && (
            <div
              style={{
                fontFamily: "var(--font-display)",
                fontSize: "clamp(26px, 3.6vw, 46px)",
                lineHeight: 1.08,
                fontWeight: 800,
                color: "#ffffff",
                letterSpacing: 0.5,
                marginBottom: 10,
                maxWidth: "85%",
                textShadow: "0 4px 18px rgba(0,0,0,0.8)",
              }}
            >
              {mediaTitle}
            </div>
          )}

          <div
            style={{
              display: "flex",
              alignItems: "center",
              gap: 10,
              flexWrap: "wrap",
              fontSize: 12.5,
              color: "rgba(255,255,255,0.75)",
              marginBottom: 12,
              fontWeight: 600,
            }}
          >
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
            <div
              style={{
                fontSize: "clamp(13px, 1.3vw, 15px)",
                lineHeight: 1.55,
                color: "rgba(255,255,255,0.82)",
                maxWidth: 520,
                display: "-webkit-box",
                WebkitLineClamp: 4,
                WebkitBoxOrient: "vertical",
                overflow: "hidden",
              }}
            >
              {mediaOverview}
            </div>
          )}
        </div>
      )}

      {/* Active Mongolian Subtitle Cue */}
      {currentCue && (
        <div
          style={{
            position: "absolute",
            left: "6%",
            right: "6%",
            bottom: 66,
            zIndex: 22,
            pointerEvents: "none",
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            textAlign: "center",
          }}
        >
          <div
            style={{
              background: "rgba(0, 0, 0, 0.78)",
              color: "#ffffff",
              fontFamily: "var(--font-body)",
              fontSize: "clamp(17px, 2.2vw, 25px)",
              fontWeight: 600,
              lineHeight: 1.42,
              padding: "7px 18px",
              borderRadius: 7,
              textShadow: "0 2px 4px rgba(0,0,0,0.95)",
              whiteSpace: "pre-line",
              maxWidth: "92%",
              border: "1px solid rgba(255,255,255,0.08)",
            }}
          >
            {currentCue.text}
          </div>
        </div>
      )}
    </>
  );
}
