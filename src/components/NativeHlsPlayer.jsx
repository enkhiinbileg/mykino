import { useEffect, useRef, useState, useCallback, useMemo } from "react";
import Hls from "hls.js";
import {
  getMongolSubtitleEntry,
  loadMongolSubtitleCues,
  getActiveSubtitleCues,
  DEFAULT_SUBTITLE_PREFS,
  loadSubtitlePrefs,
  computeNativeVttBottomLine,
} from "../utils/mongolSubtitles";
import { storage } from "../utils/storage";
import {
  getFullscreenElement,
  toggleContainerFullscreen,
  canUseNativeElementFullscreen,
  isTouchMobileDevice,
  isCssRotatedLandscape,
  tryLockMobileLandscape,
} from "../utils/playerFullscreen";
import {
  PlayIcon,
  PauseIcon,
  VolumeOnIcon,
  VolumeLowIcon,
  VolumeMuteIcon,
  SkipBack10Icon,
  SkipForward10Icon,
  FullscreenEnterIcon,
  FullscreenExitIcon,
  PipIcon,
} from "./Icons";

const VIDEO_EXT_RE = /\.(m3u8|mp4|webm|mov|m4v|mkv|ogv|ogg)(?:$|[?#])/i;
const NON_VIDEO_EXT_RE =
  /\.(srt|vtt|ass|ssa|txt|json|html?|jpe?g|png|webp|gif|svg|css|js)(?:$|[?#])/i;
const DIRECT_MEDIA_HOST_RE =
  /(?:^https?:\/\/(?:cdn\.uzverse\.site|[^/]+\.r2\.dev|[^/]+\.cloudflarestorage\.com)\/|^https?:\/\/[^/]*r2-media[^/]*\.workers\.dev\/v\/|\/storage\/v1\/object\/public\/)/i;

export function isDirectVideoUrl(url) {
  if (!url || typeof url !== "string") return false;
  const trimmed = url.trim();
  if (!/^https?:\/\//i.test(trimmed) && !trimmed.startsWith("/")) return false;
  if (VIDEO_EXT_RE.test(trimmed)) return true;
  if (DIRECT_MEDIA_HOST_RE.test(trimmed) && !NON_VIDEO_EXT_RE.test(trimmed)) {
    return true;
  }
  return false;
}

/**
 * Timed hint shown inside iframe/webview loading overlay when an external embed server takes >9s.
 */
export function SlowServerHint({ loading, sourceLabel = "Сервер", onSwitchNext }) {
  const [slow, setSlow] = useState(false);

  useEffect(() => {
    if (!loading) {
      setSlow(false);
      return;
    }
    const timer = setTimeout(() => setSlow(true), 9000);
    return () => clearTimeout(timer);
  }, [loading, sourceLabel]);

  if (!loading || !slow || !onSwitchNext) return null;

  return (
    <div className="slow-server-banner" onClick={(e) => e.stopPropagation()}>
      <span>⚠️ {sourceLabel} удаан ачааллаж байна.</span>
      <button type="button" className="btn btn-primary" onClick={onSwitchNext}>
        Өөр сервер рүү шилжих →
      </button>
    </div>
  );
}

function fmtDuration(sec) {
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
 * Custom HTML5 + hls.js video player for direct .m3u8/.mp4 streams.
 * Supports ABR quality switching, 0.5x..2x speed, double-tap mobile +/-10s seek,
 * picture-in-picture, and exact frame-level sync with MongolSubtitleOverlay.
 */
export default function NativeHlsPlayer({
  src,
  poster = "",
  initialPct = 0,
  initialTime = 0,
  subKey = "",
  subEnabled = false,
  suppressNativeSubtitles = true,
  playerWrapRef = null,
  setPlayerFullscreen = null,
  onProgress,
  onEnded,
  onPlaybackSync,
  onReady,
  onFallbackToServer,
}) {
  const videoRef = useRef(null);
  const mnTrackRef = useRef(null);
  const hlsRef = useRef(null);
  const nativeVideoFsRef = useRef(false);
  const restoredPosRef = useRef(false);
  const metadataReadyRef = useRef(false);
  const lastPlaybackRef = useRef({ ct: 0, dur: 0 });
  const hideUiTimerRef = useRef(null);
  const seekBadgeTimerRef = useRef(null);
  const lastTapRef = useRef({ time: 0, side: null });
  const touchActiveRef = useRef(false);
  const onReadyRef = useRef(onReady);
  onReadyRef.current = onReady;
  const onProgressRef = useRef(onProgress);
  onProgressRef.current = onProgress;
  const onPlaybackSyncRef = useRef(onPlaybackSync);
  onPlaybackSyncRef.current = onPlaybackSync;
  const initialPctRef = useRef(initialPct);
  initialPctRef.current = initialPct;
  const initialTimeRef = useRef(initialTime);
  initialTimeRef.current = initialTime;
  const suppressNativeSubtitlesRef = useRef(suppressNativeSubtitles);
  suppressNativeSubtitlesRef.current = suppressNativeSubtitles;
  const subEnabledRef = useRef(subEnabled);
  subEnabledRef.current = subEnabled;

  const [subVersion, setSubVersion] = useState(
    () => (subKey ? getMongolSubtitleEntry(subKey)?.updatedAt || 0 : 0),
  );
  const [subPrefs, setSubPrefs] = useState(() => loadSubtitlePrefs());
  const nativeBottomLine = useMemo(
    () => computeNativeVttBottomLine(subPrefs?.bottomOffset),
    [subPrefs?.bottomOffset],
  );
  const nativeBottomLineRef = useRef(nativeBottomLine);
  nativeBottomLineRef.current = nativeBottomLine;

  useEffect(() => {
    const syncVer = () => {
      setSubVersion(subKey ? getMongolSubtitleEntry(subKey)?.updatedAt || 0 : 0);
    };
    syncVer();
    if (typeof window !== "undefined") {
      window.addEventListener("streambert:mongol-subs-changed", syncVer);
      return () =>
        window.removeEventListener("streambert:mongol-subs-changed", syncVer);
    }
    return undefined;
  }, [subKey]);

  useEffect(() => {
    const syncPrefs = (evt) => {
      const next = evt?.detail && typeof evt.detail === "object" ? evt.detail : loadSubtitlePrefs();
      setSubPrefs(next);
    };
    syncPrefs();
    if (typeof window !== "undefined") {
      window.addEventListener("streambert:subtitle-prefs-changed", syncPrefs);
      window.addEventListener("storage", syncPrefs);
      return () => {
        window.removeEventListener("streambert:subtitle-prefs-changed", syncPrefs);
        window.removeEventListener("storage", syncPrefs);
      };
    }
    return undefined;
  }, []);

  const nativeVttUrl = useMemo(() => {
    if (!subKey || !subEnabled) return "";
    const params = new URLSearchParams();
    params.set("key", subKey);
    if (subVersion) params.set("v", String(subVersion));
    params.set("line", String(nativeBottomLine));
    if (subPrefs?.bgOpacity && Number(subPrefs.bgOpacity) > 0) {
      params.set("bg", String(Math.round(Number(subPrefs.bgOpacity))));
    }
    if (subPrefs?.color && subPrefs.color.toLowerCase() !== DEFAULT_SUBTITLE_PREFS.color) {
      params.set("color", subPrefs.color.replace(/^#/, ""));
    }
    if (subPrefs?.fontFamily && subPrefs.fontFamily !== DEFAULT_SUBTITLE_PREFS.fontFamily) {
      params.set("font", subPrefs.fontFamily);
    }
    if (subPrefs?.edgeStyle && subPrefs.edgeStyle !== DEFAULT_SUBTITLE_PREFS.edgeStyle) {
      params.set("edge", subPrefs.edgeStyle);
    }
    if (subPrefs?.fontSize && subPrefs.fontSize !== DEFAULT_SUBTITLE_PREFS.fontSize) {
      params.set("size", subPrefs.fontSize);
    }
    return `/api/subtitles/vtt?${params.toString()}`;
  }, [
    subKey,
    subEnabled,
    subVersion,
    nativeBottomLine,
    subPrefs?.bgOpacity,
    subPrefs?.color,
    subPrefs?.fontFamily,
    subPrefs?.edgeStyle,
    subPrefs?.fontSize,
  ]);

  const [paused, setPaused] = useState(true);
  const [buffering, setBuffering] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [bufferedPct, setBufferedPct] = useState(0);
  const [volume, setVolume] = useState(() => {
    const raw = storage.get("playerVolume");
    if (raw === null || raw === undefined || raw === "") return 1;
    const saved = Number(raw);
    return Number.isFinite(saved) && saved >= 0 && saved <= 1 ? saved : 1;
  });
  const [muted, setMuted] = useState(() => Boolean(storage.get("playerMuted")));
  const [playbackRate, setPlaybackRate] = useState(1);
  const [levels, setLevels] = useState([]);
  const [currentLevel, setCurrentLevel] = useState(-1); // -1 = Auto
  const [uiVisible, setUiVisible] = useState(true);
  const [seekBadge, setSeekBadge] = useState(null); // { label: "-10с" | "+10с" | "🔊 80%", side: "left" | "right" | "center" }
  const [streamError, setStreamError] = useState(null);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [showRemaining, setShowRemaining] = useState(false);
  const [openMenu, setOpenMenu] = useState(null); // null | "speed" | "quality"
  const [hoverScrub, setHoverScrub] = useState(null); // { pct: 0..100, sec: number }
  const [previewCues, setPreviewCues] = useState([]);
  const lastNonZeroVolRef = useRef(volume > 0 ? volume : 0.8);
  const controlsHoverRef = useRef(false);
  const lastMousePosRef = useRef({ x: -1, y: -1 });
  const wasFullscreenRef = useRef(false);
  const waitingTimerRef = useRef(null);
  const stallRecoveryTimerRef = useRef(null);
  const lastAdvancingTimeRef = useRef(-1);
  const openMenuRef = useRef(openMenu);
  openMenuRef.current = openMenu;

  const clearBuffering = useCallback(() => {
    if (waitingTimerRef.current) {
      clearTimeout(waitingTimerRef.current);
      waitingTimerRef.current = null;
    }
    if (stallRecoveryTimerRef.current) {
      clearTimeout(stallRecoveryTimerRef.current);
      stallRecoveryTimerRef.current = null;
    }
    setBuffering(false);
  }, []);

  const scheduleBuffering = useCallback(() => {
    if (waitingTimerRef.current) clearTimeout(waitingTimerRef.current);
    waitingTimerRef.current = setTimeout(() => {
      const v = videoRef.current;
      if (v && !v.paused && v.readyState < 3) {
        setBuffering(true);
      }
    }, 220);

    if (stallRecoveryTimerRef.current) clearTimeout(stallRecoveryTimerRef.current);
    stallRecoveryTimerRef.current = setTimeout(() => {
      const v = videoRef.current;
      if (v && !v.paused && !hlsRef.current && v.readyState < 3) {
        try {
          if (Number.isFinite(v.currentTime) && v.currentTime > 0) {
            v.currentTime = v.currentTime + 0.001;
          }
          v.play()?.catch?.(() => {});
        } catch {}
      }
    }, 7000);
  }, []);

  // Load subtitle cues for timeline hover-scrub dialogue previews
  useEffect(() => {
    let cancelled = false;
    if (!subKey) {
      setPreviewCues([]);
      return undefined;
    }
    loadMongolSubtitleCues(subKey)
      .then((parsed) => {
        if (!cancelled) setPreviewCues(Array.isArray(parsed) ? parsed : []);
      })
      .catch(() => {
        if (!cancelled) setPreviewCues([]);
      });
    return () => {
      cancelled = true;
    };
  }, [subKey, subVersion]);

  // Apply persisted volume/mute to video element
  useEffect(() => {
    const v = videoRef.current;
    if (!v) return;
    v.volume = Math.max(0, Math.min(1, volume));
    v.muted = Boolean(muted);
  }, [src, volume, muted]);

  const syncVideoTextTracks = useCallback(() => {
    const video = videoRef.current;
    if (!video) return;
    try {
      const tracks = video.textTracks;
      if (!tracks) return;
      const mnTrackObj = mnTrackRef.current?.track || null;
      for (let i = 0; i < tracks.length; i++) {
        const t = tracks[i];
        const isMn =
          (mnTrackObj && t === mnTrackObj) ||
          t.language === "mn" ||
          t.label === "Монгол";
        if (isMn) {
          const desired = !subEnabledRef.current
            ? "disabled"
            : nativeVideoFsRef.current
              ? "showing"
              : "hidden";
          if (t.mode !== desired) t.mode = desired;
          // Ensure bottom cues stay comfortably lifted above mobile home indicator
          const cueList = t.cues;
          if (cueList && cueList.length > 0) {
            const targetLine = nativeBottomLineRef.current;
            for (let j = 0; j < cueList.length; j++) {
              const cue = cueList[j];
              if (!cue) continue;
              const isTopCue =
                typeof cue.line === "number" && cue.line >= 0 && cue.line <= 25;
              if (!isTopCue) {
                try {
                  cue.snapToLines = false;
                  cue.line = targetLine;
                } catch {}
              }
            }
          }
        } else if (suppressNativeSubtitlesRef.current && t.mode !== "disabled") {
          t.mode = "disabled";
        }
      }
    } catch {}
  }, []);

  useEffect(() => {
    const video = videoRef.current;
    const syncFs = () => {
      const nativeFs = Boolean(getFullscreenElement());
      const videoFs = Boolean(
        video?.webkitDisplayingFullscreen || nativeVideoFsRef.current,
      );
      const cssFs =
        typeof document !== "undefined" &&
        document.documentElement.getAttribute("data-player-fullscreen") === "1";
      const nextFs = nativeFs || videoFs || cssFs;
      const enteredFs = !wasFullscreenRef.current && nextFs;
      if (wasFullscreenRef.current !== nextFs) {
        // Layout jump on fullscreen enter/exit moves controls away from the cursor without firing mouseleave
        controlsHoverRef.current = false;
      }
      wasFullscreenRef.current = nextFs;
      setIsFullscreen(nextFs);
      if (enteredFs && video && !video.paused && !openMenuRef.current) {
        if (hideUiTimerRef.current) clearTimeout(hideUiTimerRef.current);
        setUiVisible(false);
      }
      if (nativeFs && playerWrapRef?.current && getFullscreenElement() === playerWrapRef.current) {
        tryLockMobileLandscape();
      }
    };
    const onWebkitBeginFs = () => {
      nativeVideoFsRef.current = true;
      syncVideoTextTracks();
      syncFs();
    };
    const onWebkitEndFs = () => {
      nativeVideoFsRef.current = false;
      syncVideoTextTracks();
      syncFs();
    };

    syncFs();
    document.addEventListener("fullscreenchange", syncFs);
    document.addEventListener("webkitfullscreenchange", syncFs);
    video?.addEventListener?.("webkitbeginfullscreen", onWebkitBeginFs);
    video?.addEventListener?.("webkitendfullscreen", onWebkitEndFs);
    const mo =
      typeof MutationObserver !== "undefined"
        ? new MutationObserver(syncFs)
        : null;
    if (mo && typeof document !== "undefined") {
      mo.observe(document.documentElement, {
        attributes: true,
        attributeFilter: ["data-player-fullscreen", "data-player-rotated"],
      });
    }
    return () => {
      document.removeEventListener("fullscreenchange", syncFs);
      document.removeEventListener("webkitfullscreenchange", syncFs);
      video?.removeEventListener?.("webkitbeginfullscreen", onWebkitBeginFs);
      video?.removeEventListener?.("webkitendfullscreen", onWebkitEndFs);
      mo?.disconnect();
    };
  }, [playerWrapRef, syncVideoTextTracks]);

  const revealUi = useCallback(() => {
    setUiVisible(true);
    if (hideUiTimerRef.current) clearTimeout(hideUiTimerRef.current);
    hideUiTimerRef.current = setTimeout(() => {
      if (
        videoRef.current &&
        !videoRef.current.paused &&
        !controlsHoverRef.current &&
        !openMenuRef.current
      ) {
        setUiVisible(false);
      }
    }, 3200);
  }, []);

  const flashHudBadge = useCallback((label, side = "center", durationMs = 750) => {
    setSeekBadge({ label, side });
    if (seekBadgeTimerRef.current) clearTimeout(seekBadgeTimerRef.current);
    seekBadgeTimerRef.current = setTimeout(() => setSeekBadge(null), durationMs);
  }, []);

  const updateBuffered = useCallback((v) => {
    if (!v || !Number.isFinite(v.duration) || v.duration <= 0) return;
    try {
      const buf = v.buffered;
      if (buf && buf.length > 0) {
        const end = buf.end(buf.length - 1);
        setBufferedPct(Math.min(100, Math.max(0, (end / v.duration) * 100)));
      }
    } catch {}
  }, []);

  useEffect(() => {
    const video = videoRef.current;
    if (!video || !src) return;

    restoredPosRef.current = false;
    metadataReadyRef.current = false;
    lastPlaybackRef.current = { ct: 0, dur: 0 };
    setStreamError(null);
    setLevels([]);
    setCurrentLevel(-1);

    const isHlsSource =
      /\.m3u8(?:$|[?#])/i.test(src) || src.includes("/api/vidnest/m3u8");

    const disableVideoTextTracks = () => {
      syncVideoTextTracks();
    };

    disableVideoTextTracks();
    const textTracks = video.textTracks;
    textTracks?.addEventListener?.("addtrack", disableVideoTextTracks);
    textTracks?.addEventListener?.("change", disableVideoTextTracks);

    if (isHlsSource && Hls.isSupported()) {
      const hls = new Hls({
        enableWorker: true,
        lowLatencyMode: false,
        backBufferLength: 60,
        ...(suppressNativeSubtitlesRef.current
          ? {
              enableWebVTT: false,
              enableIMSC1: false,
              enableCEA708Captions: false,
              renderTextTracksNatively: false,
            }
          : {}),
      });
      hlsRef.current = hls;
      hls.loadSource(src);
      hls.attachMedia(video);

      hls.on(Hls.Events.MANIFEST_PARSED, (_evt, data) => {
        if (suppressNativeSubtitlesRef.current) {
          hls.subtitleDisplay = false;
          hls.subtitleTrack = -1;
          disableVideoTextTracks();
        }
        const list = (data?.levels || []).map((lvl, idx) => ({
          idx,
          label: lvl.height ? `${lvl.height}p` : `Түвшин ${idx + 1}`,
        }));
        setLevels(list);
        onReadyRef.current?.();
        video.play()?.catch?.(() => {});
      });

      if (Hls.Events.SUBTITLE_TRACKS_UPDATED) {
        hls.on(Hls.Events.SUBTITLE_TRACKS_UPDATED, () => {
          if (suppressNativeSubtitlesRef.current) {
            hls.subtitleDisplay = false;
            hls.subtitleTrack = -1;
            disableVideoTextTracks();
          }
        });
      }

      hls.on(Hls.Events.ERROR, (_evt, data) => {
        if (data?.fatal) {
          if (data.type === Hls.ErrorTypes.NETWORK_ERROR) {
            hls.startLoad();
          } else if (data.type === Hls.ErrorTypes.MEDIA_ERROR) {
            hls.recoverMediaError();
          } else {
            setStreamError("Видео урсгалыг ачааллаж чадсангүй.");
            onReadyRef.current?.();
          }
        }
      });

      return () => {
        textTracks?.removeEventListener?.("addtrack", disableVideoTextTracks);
        textTracks?.removeEventListener?.("change", disableVideoTextTracks);
        hls.destroy();
        hlsRef.current = null;
      };
    }

    video.src = src;
    const onLoadedMeta = () => {
      disableVideoTextTracks();
      onReadyRef.current?.();
      video.play()?.catch?.(() => {});
    };
    const onError = () => {
      setStreamError("Видео файлыг тоглуулах боломжгүй байна.");
      onReadyRef.current?.();
    };
    video.addEventListener("loadedmetadata", onLoadedMeta);
    video.addEventListener("error", onError);
    return () => {
      textTracks?.removeEventListener?.("addtrack", disableVideoTextTracks);
      textTracks?.removeEventListener?.("change", disableVideoTextTracks);
      video.removeEventListener("loadedmetadata", onLoadedMeta);
      video.removeEventListener("error", onError);
      video.removeAttribute("src");
      video.load();
    };
  }, [src]);

  // Apply native subtitle suppression & Mongolian track state dynamically without tearing down the video stream
  useEffect(() => {
    if (suppressNativeSubtitles && hlsRef.current) {
      try {
        hlsRef.current.subtitleDisplay = false;
        hlsRef.current.subtitleTrack = -1;
      } catch {}
    }
    syncVideoTextTracks();
  }, [suppressNativeSubtitles, subEnabled, nativeVttUrl, syncVideoTextTracks]);

  useEffect(() => {
    return () => {
      if (hideUiTimerRef.current) clearTimeout(hideUiTimerRef.current);
      if (seekBadgeTimerRef.current) clearTimeout(seekBadgeTimerRef.current);
      if (waitingTimerRef.current) clearTimeout(waitingTimerRef.current);
      if (stallRecoveryTimerRef.current) clearTimeout(stallRecoveryTimerRef.current);
    };
  }, []);

  const controlsVisibleRef = useRef(true);
  controlsVisibleRef.current = uiVisible || paused;

  const syncOverlay = useCallback(
    (v, nextControlsVisible = controlsVisibleRef.current) => {
      if (!v) return;
      onPlaybackSyncRef.current?.({
        active: true,
        isNativeVideo: true,
        currentTime: v.currentTime || 0,
        duration: v.duration || 0,
        paused: v.paused,
        playbackRate: Number(v.playbackRate) || 1,
        controlsVisible: Boolean(nextControlsVisible),
      });
    },
    [],
  );

  useEffect(() => {
    const v = videoRef.current;
    if (!v || !src) return;
    syncOverlay(v, uiVisible || paused);
  }, [src, uiVisible, paused, syncOverlay]);

  const emitProgress = useCallback((ct, dur, { force = false } = {}) => {
    if (!Number.isFinite(dur) || dur <= 0) return;
    if (!metadataReadyRef.current && !force) return;
    const safeCt = Math.max(0, Math.min(dur, Number(ct) || 0));
    lastPlaybackRef.current = { ct: safeCt, dur };
    onProgressRef.current?.(
      Math.min(100, Math.round((safeCt / dur) * 100)),
      safeCt,
      dur,
      { force },
    );
  }, []);

  const restorePositionIfNeeded = useCallback((v, dur) => {
    if (!v || !Number.isFinite(dur) || dur <= 0) return false;
    if (restoredPosRef.current) return false;
    restoredPosRef.current = true;
    const targetSec = Number(initialTimeRef.current) || 0;
    const targetPct = Number(initialPctRef.current) || 0;
    let seekTo = 0;
    if (dur > 30 && targetSec > 5 && targetSec < dur - 5) {
      seekTo = targetSec;
    } else if (dur > 30 && targetPct > 2 && targetPct < 96) {
      seekTo = (targetPct / 100) * dur;
    }
    metadataReadyRef.current = true;
    if (seekTo > 0) {
      v.currentTime = seekTo;
      setCurrentTime(seekTo);
      lastPlaybackRef.current = { ct: seekTo, dur };
      return true;
    }
    return false;
  }, []);

  useEffect(() => {
    return () => {
      const { ct, dur } = lastPlaybackRef.current;
      if (metadataReadyRef.current && dur > 0 && ct > 0) {
        onProgressRef.current?.(
          Math.min(100, Math.round((ct / dur) * 100)),
          ct,
          dur,
          { force: true },
        );
      }
      onPlaybackSyncRef.current?.({
        active: false,
        isNativeVideo: false,
        currentTime: 0,
        duration: 0,
        paused: true,
        controlsVisible: true,
      });
    };
  }, []);

  const togglePlay = useCallback(
    ({ showBadge = false } = {}) => {
      const v = videoRef.current;
      if (!v) return;
      if (v.paused) {
        v.play().catch(() => {});
        if (showBadge) flashHudBadge("▶ Тоглуулж байна", "center", 600);
      } else {
        v.pause();
        if (showBadge) flashHudBadge("⏸ Түр зогсоов", "center", 600);
      }
      revealUi();
    },
    [revealUi, flashHudBadge],
  );

  const applyVolume = useCallback(
    (nextVol, { showBadge = false } = {}) => {
      const clamped = Math.max(0, Math.min(1, Math.round(nextVol * 100) / 100));
      setVolume(clamped);
      const nextMuted = clamped === 0;
      setMuted(nextMuted);
      if (clamped > 0) lastNonZeroVolRef.current = clamped;
      storage.set("playerVolume", clamped);
      storage.set("playerMuted", nextMuted);
      if (videoRef.current) {
        videoRef.current.volume = clamped;
        videoRef.current.muted = nextMuted;
      }
      if (showBadge) {
        flashHudBadge(
          nextMuted ? "🔇 Дуу хаалаа" : `🔊 ${Math.round(clamped * 100)}%`,
          "center",
          750,
        );
      }
      revealUi();
    },
    [flashHudBadge, revealUi],
  );

  const toggleMute = useCallback(
    ({ showBadge = false } = {}) => {
      if (muted || volume === 0) {
        const restore = Math.max(0.2, lastNonZeroVolRef.current || 1);
        applyVolume(restore, { showBadge });
      } else {
        lastNonZeroVolRef.current = volume;
        setMuted(true);
        storage.set("playerMuted", true);
        if (videoRef.current) videoRef.current.muted = true;
        if (showBadge) flashHudBadge("🔇 Дуу хаалаа", "center", 750);
        revealUi();
      }
    },
    [muted, volume, applyVolume, flashHudBadge, revealUi],
  );

  const seekBy = useCallback(
    (delta) => {
      const v = videoRef.current;
      if (!v || !Number.isFinite(v.duration)) return;
      const next = Math.max(0, Math.min(v.duration, (v.currentTime || 0) + delta));
      v.currentTime = next;
      setCurrentTime(next);
      syncOverlay(v);
      emitProgress(next, v.duration, { force: true });
      const side = delta < 0 ? "left" : "right";
      flashHudBadge(delta > 0 ? `+${delta}с` : `${delta}с`, side, 650);
      revealUi();
    },
    [revealUi, syncOverlay, emitProgress, flashHudBadge],
  );

  const handleToggleFullscreen = useCallback(() => {
    if (!playerWrapRef) return;
    const enteringFs = !(
      Boolean(getFullscreenElement()) ||
      Boolean(videoRef.current?.webkitDisplayingFullscreen || nativeVideoFsRef.current) ||
      (typeof document !== "undefined" &&
        document.documentElement.getAttribute("data-player-fullscreen") === "1")
    );
    controlsHoverRef.current = false;
    toggleContainerFullscreen({
      wrapEl: playerWrapRef.current,
      videoEl: videoRef.current,
      isCssFullscreen:
        typeof document !== "undefined" &&
        document.documentElement.getAttribute("data-player-fullscreen") === "1",
      setCssFullscreen: setPlayerFullscreen,
      onBeforeNativeVideoFullscreen: () => {
        nativeVideoFsRef.current = true;
        syncVideoTextTracks();
      },
    });
    if (enteringFs && videoRef.current && !videoRef.current.paused && !openMenuRef.current) {
      if (hideUiTimerRef.current) clearTimeout(hideUiTimerRef.current);
      setUiVisible(false);
    } else {
      revealUi();
    }
  }, [playerWrapRef, setPlayerFullscreen, syncVideoTextTracks, revealUi]);

  // Cinema keyboard shortcuts: Space/K (play/pause), ←/→ (±5s), J/L (±10s), ↑/↓ (volume), M (mute), F (fullscreen)
  useEffect(() => {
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
      const key = String(e.key || "");
      const lower = key.toLowerCase();
      if (key === " " || lower === "k") {
        e.preventDefault();
        togglePlay({ showBadge: true });
      } else if (key === "ArrowLeft") {
        e.preventDefault();
        seekBy(-5);
      } else if (key === "ArrowRight") {
        e.preventDefault();
        seekBy(5);
      } else if (lower === "j") {
        e.preventDefault();
        seekBy(-10);
      } else if (lower === "l") {
        e.preventDefault();
        seekBy(10);
      } else if (key === "ArrowUp") {
        e.preventDefault();
        applyVolume((muted ? 0 : volume) + 0.1, { showBadge: true });
      } else if (key === "ArrowDown") {
        e.preventDefault();
        applyVolume((muted ? 0 : volume) - 0.1, { showBadge: true });
      } else if (lower === "m") {
        e.preventDefault();
        toggleMute({ showBadge: true });
      } else if (lower === "f") {
        e.preventDefault();
        handleToggleFullscreen();
      } else if (key === "Escape" && openMenuRef.current) {
        setOpenMenu(null);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [togglePlay, seekBy, applyVolume, toggleMute, handleToggleFullscreen, muted, volume]);

  const handleSurfaceClick = (e) => {
    const now = Date.now();
    const rect = e.currentTarget.getBoundingClientRect();
    const relX = isCssRotatedLandscape()
      ? (e.clientY - rect.top) / Math.max(1, rect.height)
      : (e.clientX - rect.left) / Math.max(1, rect.width);
    const side = relX < 0.34 ? "left" : relX > 0.66 ? "right" : "center";

    if (
      side !== "center" &&
      lastTapRef.current.side === side &&
      now - lastTapRef.current.time < 320
    ) {
      seekBy(side === "left" ? -10 : 10);
      lastTapRef.current = { time: 0, side: null };
      return;
    }

    lastTapRef.current = { time: now, side };
    const isTouch =
      touchActiveRef.current || e.nativeEvent?.pointerType === "touch";
    touchActiveRef.current = false;

    if (isTouch) {
      if (paused) {
        setUiVisible(true);
      } else if (uiVisible) {
        if (hideUiTimerRef.current) clearTimeout(hideUiTimerRef.current);
        setUiVisible(false);
      } else {
        revealUi();
      }
      return;
    }

    togglePlay();
  };

  const handleQualityChange = (idx) => {
    setCurrentLevel(idx);
    if (hlsRef.current) {
      hlsRef.current.currentLevel = idx;
    }
    setOpenMenu(null);
    revealUi();
  };

  const handleSelectRate = (rate) => {
    setPlaybackRate(rate);
    if (videoRef.current) videoRef.current.playbackRate = rate;
    setOpenMenu(null);
    flashHudBadge(`${rate}x хурд`, "center", 650);
    revealUi();
  };

  const handlePiP = async () => {
    const v = videoRef.current;
    if (!v || !document.pictureInPictureEnabled) return;
    try {
      if (document.pictureInPictureElement) {
        await document.exitPictureInPicture();
      } else {
        await v.requestPictureInPicture();
      }
    } catch {}
    revealUi();
  };

  const handleProgressHover = (e) => {
    if (!duration || duration <= 0) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const rel = Math.max(0, Math.min(1, (e.clientX - rect.left) / Math.max(1, rect.width)));
    setHoverScrub({ pct: rel * 100, sec: rel * duration });
  };

  const hoverCueText = useMemo(() => {
    if (!hoverScrub || previewCues.length === 0) return "";
    const active = getActiveSubtitleCues(previewCues, hoverScrub.sec);
    if (active.length === 0) return "";
    const raw = active[0].text.replace(/\s+/g, " ").trim();
    return raw.length > 54 ? `${raw.slice(0, 52)}…` : raw;
  }, [hoverScrub, previewCues]);

  const activeQualityLabel = useMemo(() => {
    if (currentLevel === -1) return "Авто";
    return levels.find((l) => l.idx === currentLevel)?.label || "Авто";
  }, [levels, currentLevel]);

  const hudVisible = uiVisible || paused || Boolean(openMenu);
  const progressPct =
    duration > 0 ? Math.min(100, Math.max(0, (currentTime / duration) * 100)) : 0;
  const remainingSec = Math.max(0, (duration || 0) - (currentTime || 0));

  return (
    <div
      className={`native-hls-player${hudVisible ? " hud-visible" : " native-hls-player--idle"}${paused ? " is-paused" : ""}`}
      onMouseMove={(e) => {
        if (touchActiveRef.current) return;
        const prev = lastMousePosRef.current;
        if (prev.x === e.clientX && prev.y === e.clientY) return;
        lastMousePosRef.current = { x: e.clientX, y: e.clientY };
        revealUi();
      }}
      onTouchStart={() => {
        touchActiveRef.current = true;
      }}
    >
      <video
        ref={videoRef}
        className="native-hls-video"
        poster={poster || undefined}
        playsInline
        preload="auto"
        onClick={(e) => {
          if (openMenu) {
            setOpenMenu(null);
            return;
          }
          handleSurfaceClick(e);
        }}
        onDoubleClick={() => {
          if (!isTouchMobileDevice()) {
            handleToggleFullscreen();
          }
        }}
        onWaiting={scheduleBuffering}
        onStalled={scheduleBuffering}
        onPlaying={clearBuffering}
        onCanPlay={clearBuffering}
        onCanPlayThrough={clearBuffering}
        onLoadedData={clearBuffering}
        onLoadedMetadata={(e) => {
          const v = e.currentTarget;
          const dur = Number.isFinite(v.duration) ? v.duration : 0;
          setDuration(dur);
          updateBuffered(v);
          restorePositionIfNeeded(v, dur);
          syncOverlay(v);
        }}
        onProgress={(e) => updateBuffered(e.currentTarget)}
        onPlay={(e) => {
          setPaused(false);
          clearBuffering();
          syncOverlay(e.currentTarget);
          revealUi();
        }}
        onSeeked={(e) => {
          clearBuffering();
          syncOverlay(e.currentTarget);
        }}
        onRateChange={(e) => syncOverlay(e.currentTarget)}
        onPause={(e) => {
          const v = e.currentTarget;
          setPaused(true);
          clearBuffering();
          syncOverlay(v);
          setUiVisible(true);
          if (metadataReadyRef.current && Number.isFinite(v.duration) && v.duration > 0) {
            emitProgress(v.currentTime || 0, v.duration, { force: true });
          }
        }}
        onTimeUpdate={(e) => {
          const v = e.currentTarget;
          const ct = v.currentTime || 0;
          const dur = Number.isFinite(v.duration) ? v.duration : 0;
          if (
            !v.paused &&
            (v.readyState >= 3 ||
              (lastAdvancingTimeRef.current >= 0 &&
                Math.abs(ct - lastAdvancingTimeRef.current) > 0.02))
          ) {
            clearBuffering();
          }
          lastAdvancingTimeRef.current = ct;
          if (!restoredPosRef.current && dur > 0) {
            const didSeek = restorePositionIfNeeded(v, dur);
            if (didSeek) {
              setDuration(dur);
              updateBuffered(v);
              syncOverlay(v);
              return;
            }
          }
          setCurrentTime(ct);
          setDuration(dur);
          updateBuffered(v);
          syncOverlay(v);
          if (dur > 0) {
            emitProgress(ct, dur);
          }
        }}
        onEnded={(e) => {
          setPaused(true);
          clearBuffering();
          syncOverlay(e.currentTarget);
          onEnded?.();
        }}
      >
        {nativeVttUrl && (
          <track
            key={nativeVttUrl}
            ref={mnTrackRef}
            kind="subtitles"
            srcLang="mn"
            label="Монгол"
            src={nativeVttUrl}
            onLoad={syncVideoTextTracks}
          />
        )}
      </video>

      <div className={`native-hls-top-scrim${hudVisible ? " visible" : ""}`} />

      {buffering && !paused && !streamError && (
        <div className="native-hls-spinner" aria-label="Ачааллаж байна" />
      )}

      {!streamError && (
        <div
          className={`native-hls-center-controls${hudVisible ? " visible" : ""}`}
          onClick={(e) => e.stopPropagation()}
        >
          <button
            type="button"
            className="native-hls-center-btn native-hls-center-btn--skip"
            onClick={() => seekBy(-10)}
            title="-10 секунд (J)"
            aria-label="10 секунд ухраах"
          >
            <SkipBack10Icon size={24} />
          </button>
          <button
            type="button"
            className="native-hls-center-btn native-hls-center-btn--play"
            onClick={() => togglePlay()}
            title={paused ? "Тоглуулах (Space)" : "Түр зогсоох (Space)"}
            aria-label={paused ? "Тоглуулах" : "Түр зогсоох"}
          >
            {paused ? <PlayIcon /> : <PauseIcon size={26} />}
          </button>
          <button
            type="button"
            className="native-hls-center-btn native-hls-center-btn--skip"
            onClick={() => seekBy(10)}
            title="+10 секунд (L)"
            aria-label="10 секунд урагшлуулах"
          >
            <SkipForward10Icon size={24} />
          </button>
        </div>
      )}

      {seekBadge && (
        <div
          className={`native-seek-badge native-seek-badge--${seekBadge.side || "center"}`}
        >
          {seekBadge.label}
        </div>
      )}

      {streamError && (
        <div className="native-hls-error">
          <div style={{ fontSize: 28 }}>⚠️</div>
          <div style={{ fontSize: 14, fontWeight: 600 }}>{streamError}</div>
          {onFallbackToServer && (
            <button
              type="button"
              className="btn btn-primary"
              onClick={onFallbackToServer}
            >
              Өөр сервер рүү шилжих
            </button>
          )}
        </div>
      )}

      {openMenu && (
        <div
          className="native-hls-sheet-backdrop"
          onClick={(e) => {
            e.stopPropagation();
            setOpenMenu(null);
          }}
          aria-hidden="true"
        />
      )}

      <div
        className={`native-hls-controls${hudVisible ? " visible" : ""}${openMenu ? " menu-open" : ""}`}
        onClick={(e) => e.stopPropagation()}
        onMouseEnter={() => {
          controlsHoverRef.current = true;
          revealUi();
        }}
        onMouseLeave={() => {
          controlsHoverRef.current = false;
          setHoverScrub(null);
          revealUi();
        }}
      >
        <div
          className="native-hls-progress-wrap"
          onMouseMove={handleProgressHover}
          onMouseLeave={() => setHoverScrub(null)}
        >
          {hoverScrub && duration > 0 && (
            <div
              className="native-hls-scrub-tip"
              style={{
                left: `${Math.max(7, Math.min(93, hoverScrub.pct))}%`,
              }}
            >
              {hoverCueText && (
                <div className="native-hls-scrub-cue">{hoverCueText}</div>
              )}
              <span className="native-hls-scrub-time">
                {fmtDuration(hoverScrub.sec)}
              </span>
            </div>
          )}
          <div className="native-hls-track">
            <div
              className="native-hls-buffered"
              style={{ width: `${bufferedPct}%` }}
            />
            {hoverScrub && (
              <div
                className="native-hls-hover-fill"
                style={{ width: `${hoverScrub.pct}%` }}
              />
            )}
            <div
              className="native-hls-fill"
              style={{ width: `${progressPct}%` }}
            />
          </div>
          <input
            type="range"
            min={0}
            max={duration || 100}
            step={0.5}
            value={Math.min(currentTime, duration || 100)}
            className="native-hls-seekbar"
            aria-label="Видео гүйлгэх"
            onChange={(e) => {
              const val = Number(e.target.value);
              if (videoRef.current) {
                videoRef.current.currentTime = val;
                setCurrentTime(val);
                syncOverlay(videoRef.current);
                emitProgress(val, videoRef.current.duration, { force: true });
              }
              revealUi();
            }}
          />
        </div>

        <div className="native-hls-row">
          <div className="native-hls-left">
            <button
              type="button"
              className="native-hls-btn native-hls-btn--icon native-hls-desktop-only"
              onClick={() => togglePlay()}
              title={paused ? "Тоглуулах (Space)" : "Түр зогсоох (Space)"}
              aria-label={paused ? "Тоглуулах" : "Түр зогсоох"}
            >
              {paused ? <PlayIcon /> : <PauseIcon size={17} />}
            </button>
            <button
              type="button"
              className="native-hls-btn native-hls-btn--icon native-hls-desktop-only"
              onClick={() => seekBy(-10)}
              title="-10 секунд (J)"
              aria-label="10 секунд ухраах"
            >
              <SkipBack10Icon size={18} />
            </button>
            <button
              type="button"
              className="native-hls-btn native-hls-btn--icon native-hls-desktop-only"
              onClick={() => seekBy(10)}
              title="+10 секунд (L)"
              aria-label="10 секунд урагшлуулах"
            >
              <SkipForward10Icon size={18} />
            </button>

            <div className="native-hls-volume-wrap">
              <button
                type="button"
                className="native-hls-btn native-hls-btn--icon"
                onClick={() => toggleMute()}
                title={muted || volume === 0 ? "Дуу нээх (M)" : "Дуу хаах (M)"}
                aria-label={muted || volume === 0 ? "Дуу нээх" : "Дуу хаах"}
              >
                {muted || volume === 0 ? (
                  <VolumeMuteIcon size={18} />
                ) : volume < 0.5 ? (
                  <VolumeLowIcon size={18} />
                ) : (
                  <VolumeOnIcon size={18} />
                )}
              </button>
              <div className="native-hls-volume-slider-box">
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.05}
                  value={muted ? 0 : volume}
                  onChange={(e) => applyVolume(Number(e.target.value))}
                  className="native-hls-volume-slider"
                  aria-label="Дууны түвшин"
                />
              </div>
            </div>

            <button
              type="button"
              className="native-hls-time native-hls-time-btn"
              onClick={() => setShowRemaining((v) => !v)}
              title="Үлдсэн хугацаа харах"
            >
              <span className="native-hls-time-cur">{fmtDuration(currentTime)}</span>
              <span className="native-hls-time-sep">/</span>
              <span className="native-hls-time-dur">
                {showRemaining ? `-${fmtDuration(remainingSec)}` : fmtDuration(duration)}
              </span>
            </button>
          </div>

          <div className="native-hls-right">
            <div className="native-hls-menu-anchor">
              <button
                type="button"
                className={`native-hls-btn native-hls-btn--pill${openMenu === "speed" || playbackRate !== 1 ? " active" : ""}`}
                onClick={() =>
                  setOpenMenu((prev) => (prev === "speed" ? null : "speed"))
                }
                title="Тоглуулах хурд"
                aria-label="Тоглуулах хурд"
                aria-expanded={openMenu === "speed"}
              >
                {playbackRate}x
              </button>
              {openMenu === "speed" && (
                <div className="native-hls-popover" role="menu" aria-label="Хурд сонгох">
                  <div className="mn-sub-sheet-handle" aria-hidden="true" />
                  <div className="native-hls-popover-title">Хурд</div>
                  {[0.5, 0.75, 1, 1.25, 1.5, 1.75, 2].map((r) => (
                    <button
                      key={r}
                      type="button"
                      className={`native-hls-popover-item${playbackRate === r ? " active" : ""}`}
                      onClick={() => handleSelectRate(r)}
                    >
                      <span>{r === 1 ? "1x (Энгийн)" : `${r}x`}</span>
                      {playbackRate === r && <span className="native-hls-check">✓</span>}
                    </button>
                  ))}
                </div>
              )}
            </div>

            {levels.length > 0 && (
              <div className="native-hls-menu-anchor">
                <button
                  type="button"
                  className={`native-hls-btn native-hls-btn--pill${openMenu === "quality" ? " active" : ""}`}
                  onClick={() =>
                    setOpenMenu((prev) => (prev === "quality" ? null : "quality"))
                  }
                  title="Дүрсний чанар"
                  aria-label="Дүрсний чанар"
                  aria-expanded={openMenu === "quality"}
                >
                  {activeQualityLabel}
                </button>
                {openMenu === "quality" && (
                  <div className="native-hls-popover" role="menu" aria-label="Чанар сонгох">
                    <div className="mn-sub-sheet-handle" aria-hidden="true" />
                    <div className="native-hls-popover-title">Дүрсний чанар</div>
                    <button
                      type="button"
                      className={`native-hls-popover-item${currentLevel === -1 ? " active" : ""}`}
                      onClick={() => handleQualityChange(-1)}
                    >
                      <span>Авто (HD)</span>
                      {currentLevel === -1 && <span className="native-hls-check">✓</span>}
                    </button>
                    {levels.map((l) => (
                      <button
                        key={l.idx}
                        type="button"
                        className={`native-hls-popover-item${currentLevel === l.idx ? " active" : ""}`}
                        onClick={() => handleQualityChange(l.idx)}
                      >
                        <span>{l.label}</span>
                        {currentLevel === l.idx && <span className="native-hls-check">✓</span>}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}

            {typeof document !== "undefined" && document.pictureInPictureEnabled && (
              <button
                type="button"
                className="native-hls-btn native-hls-btn--icon native-hls-pip-btn"
                onClick={handlePiP}
                title="Жижиг цонх (PiP)"
                aria-label="Жижиг цонх"
              >
                <PipIcon size={17} />
              </button>
            )}
            {playerWrapRef &&
              isTouchMobileDevice() &&
              !canUseNativeElementFullscreen(playerWrapRef.current) && (
                <button
                  type="button"
                  className="native-hls-btn native-hls-btn--icon"
                  onClick={() =>
                    toggleContainerFullscreen({
                      wrapEl: playerWrapRef.current,
                      videoEl: videoRef.current,
                      isCssFullscreen:
                        typeof document !== "undefined" &&
                        document.documentElement.getAttribute(
                          "data-player-fullscreen",
                        ) === "1",
                      setCssFullscreen: setPlayerFullscreen,
                      preferCssLandscape: true,
                    })
                  }
                  title="Хэвтээ дэлгэцээр үзэх (Portrait Lock-той үед)"
                  aria-label="Хэвтээ дэлгэц"
                >
                  <svg
                    width="17"
                    height="17"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2.1"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    aria-hidden="true"
                  >
                    <rect x="7" y="3" width="10" height="18" rx="2" transform="rotate(90 12 12)" />
                    <path d="M16 4l2.5 2.5L16 9" />
                    <path d="M18.5 6.5H14" />
                  </svg>
                </button>
              )}
            {playerWrapRef && (
              <button
                type="button"
                className="native-hls-btn native-hls-btn--icon"
                onClick={handleToggleFullscreen}
                title={isFullscreen ? "Жижгэрүүлэх (F)" : "Бүтэн дэлгэц (F)"}
                aria-label={isFullscreen ? "Бүтэн дэлгэцээс гарах" : "Бүтэн дэлгэц"}
              >
                {isFullscreen ? (
                  <FullscreenExitIcon size={18} />
                ) : (
                  <FullscreenEnterIcon size={18} />
                )}
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
