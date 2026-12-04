import { useEffect, useRef, useState, useCallback } from "react";
import Hls from "hls.js";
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
  VolumeMuteIcon,
  SkipBack10Icon,
  SkipForward10Icon,
  FullscreenEnterIcon,
  FullscreenExitIcon,
  PipIcon,
} from "./Icons";

const VIDEO_EXT_RE = /\.(m3u8|mp4|webm|mov|m4v)(?:$|[?#])/i;

export function isDirectVideoUrl(url) {
  if (!url || typeof url !== "string") return false;
  const trimmed = url.trim();
  if (!/^https?:\/\//i.test(trimmed) && !trimmed.startsWith("/")) return false;
  if (VIDEO_EXT_RE.test(trimmed)) return true;
  if (trimmed.includes("/storage/v1/object/public/") && !trimmed.endsWith(".srt")) {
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

  const nativeVttUrl =
    subKey && subEnabled
      ? `/api/subtitles/vtt?key=${encodeURIComponent(subKey)}`
      : "";

  const [paused, setPaused] = useState(true);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [bufferedPct, setBufferedPct] = useState(0);
  const [volume, setVolume] = useState(1);
  const [muted, setMuted] = useState(false);
  const [playbackRate, setPlaybackRate] = useState(1);
  const [levels, setLevels] = useState([]);
  const [currentLevel, setCurrentLevel] = useState(-1); // -1 = Auto
  const [uiVisible, setUiVisible] = useState(true);
  const [seekBadge, setSeekBadge] = useState(null); // { label: "-10с" | "+10с", side: "left" | "right" | "center" }
  const [streamError, setStreamError] = useState(null);
  const [isFullscreen, setIsFullscreen] = useState(false);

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
      setIsFullscreen(nativeFs || videoFs || cssFs);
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
      if (videoRef.current && !videoRef.current.paused) {
        setUiVisible(false);
      }
    }, 3200);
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

  const togglePlay = useCallback(() => {
    const v = videoRef.current;
    if (!v) return;
    if (v.paused) v.play().catch(() => {});
    else v.pause();
    revealUi();
  }, [revealUi]);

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
      setSeekBadge({
        label: delta > 0 ? `+${delta}с` : `${delta}с`,
        side,
      });
      if (seekBadgeTimerRef.current) clearTimeout(seekBadgeTimerRef.current);
      seekBadgeTimerRef.current = setTimeout(() => setSeekBadge(null), 650);
      revealUi();
    },
    [revealUi, syncOverlay, emitProgress],
  );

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
    revealUi();
  };

  const handleRateChange = () => {
    const rates = [0.75, 1, 1.25, 1.5, 2];
    const next = rates[(rates.indexOf(playbackRate) + 1) % rates.length];
    setPlaybackRate(next);
    if (videoRef.current) videoRef.current.playbackRate = next;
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

  const hudVisible = uiVisible || paused;
  const progressPct =
    duration > 0 ? Math.min(100, Math.max(0, (currentTime / duration) * 100)) : 0;

  return (
    <div
      className={`native-hls-player${hudVisible ? " hud-visible" : ""}${paused ? " is-paused" : ""}`}
      onMouseMove={() => {
        if (!touchActiveRef.current) revealUi();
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
        onClick={handleSurfaceClick}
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
          syncOverlay(e.currentTarget);
          revealUi();
        }}
        onSeeked={(e) => syncOverlay(e.currentTarget)}
        onRateChange={(e) => syncOverlay(e.currentTarget)}
        onPause={(e) => {
          const v = e.currentTarget;
          setPaused(true);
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
          syncOverlay(e.currentTarget);
          onEnded?.();
        }}
      >
        {nativeVttUrl && (
          <track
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

      {!streamError && (
        <div
          className={`native-hls-center-controls${hudVisible ? " visible" : ""}`}
          onClick={(e) => e.stopPropagation()}
        >
          <button
            type="button"
            className="native-hls-center-btn native-hls-center-btn--skip"
            onClick={() => seekBy(-10)}
            title="-10 секунд"
            aria-label="10 секунд ухраах"
          >
            <SkipBack10Icon size={24} />
          </button>
          <button
            type="button"
            className="native-hls-center-btn native-hls-center-btn--play"
            onClick={togglePlay}
            title={paused ? "Тоглуулах" : "Түр зогсоох"}
            aria-label={paused ? "Тоглуулах" : "Түр зогсоох"}
          >
            {paused ? <PlayIcon /> : <PauseIcon size={26} />}
          </button>
          <button
            type="button"
            className="native-hls-center-btn native-hls-center-btn--skip"
            onClick={() => seekBy(10)}
            title="+10 секунд"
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

      <div
        className={`native-hls-controls${hudVisible ? " visible" : ""}`}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="native-hls-progress-wrap">
          <div className="native-hls-track">
            <div
              className="native-hls-buffered"
              style={{ width: `${bufferedPct}%` }}
            />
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
              onClick={togglePlay}
              title={paused ? "Тоглуулах" : "Түр зогсоох"}
              aria-label={paused ? "Тоглуулах" : "Түр зогсоох"}
            >
              {paused ? <PlayIcon /> : <PauseIcon size={16} />}
            </button>
            <button
              type="button"
              className="native-hls-btn native-hls-btn--icon native-hls-desktop-only"
              onClick={() => seekBy(-10)}
              title="-10 секунд"
              aria-label="10 секунд ухраах"
            >
              <SkipBack10Icon size={17} />
            </button>
            <button
              type="button"
              className="native-hls-btn native-hls-btn--icon native-hls-desktop-only"
              onClick={() => seekBy(10)}
              title="+10 секунд"
              aria-label="10 секунд урагшлуулах"
            >
              <SkipForward10Icon size={17} />
            </button>
            <button
              type="button"
              className="native-hls-btn native-hls-btn--icon"
              onClick={() => {
                const nextMuted = !muted;
                setMuted(nextMuted);
                if (videoRef.current) videoRef.current.muted = nextMuted;
                revealUi();
              }}
              title={muted ? "Дуу нээх" : "Дуу хаах"}
              aria-label={muted ? "Дуу нээх" : "Дуу хаах"}
            >
              {muted || volume === 0 ? (
                <VolumeMuteIcon size={17} />
              ) : (
                <VolumeOnIcon size={17} />
              )}
            </button>
            <span className="native-hls-time">
              <span className="native-hls-time-cur">{fmtDuration(currentTime)}</span>
              <span className="native-hls-time-sep">/</span>
              <span className="native-hls-time-dur">{fmtDuration(duration)}</span>
            </span>
          </div>

          <div className="native-hls-right">
            <button
              type="button"
              className="native-hls-btn native-hls-btn--pill"
              onClick={handleRateChange}
              title="Хурд өөрчлөх"
              aria-label="Тоглуулах хурд"
            >
              {playbackRate}x
            </button>
            {levels.length > 0 && (
              <select
                className="native-hls-quality"
                value={currentLevel}
                onChange={(e) => handleQualityChange(Number(e.target.value))}
                title="Дүрсний чанар"
                aria-label="Дүрсний чанар"
              >
                <option value={-1}>Авто</option>
                {levels.map((l) => (
                  <option key={l.idx} value={l.idx}>
                    {l.label}
                  </option>
                ))}
              </select>
            )}
            {typeof document !== "undefined" && document.pictureInPictureEnabled && (
              <button
                type="button"
                className="native-hls-btn native-hls-btn--icon native-hls-pip-btn"
                onClick={handlePiP}
                title="Жижиг цонх (PiP)"
                aria-label="Жижиг цонх"
              >
                <PipIcon size={16} />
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
                    onBeforeNativeVideoFullscreen: () => {
                      nativeVideoFsRef.current = true;
                      syncVideoTextTracks();
                    },
                  })
                }
                title={isFullscreen ? "Жижгэрүүлэх" : "Бүтэн дэлгэц"}
                aria-label={isFullscreen ? "Бүтэн дэлгэцээс гарах" : "Бүтэн дэлгэц"}
              >
                {isFullscreen ? (
                  <FullscreenExitIcon size={17} />
                ) : (
                  <FullscreenEnterIcon size={17} />
                )}
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
