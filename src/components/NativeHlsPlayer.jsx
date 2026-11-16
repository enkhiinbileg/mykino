import { useEffect, useRef, useState, useCallback } from "react";
import Hls from "hls.js";
import { toggleContainerFullscreen } from "../utils/playerFullscreen";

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
  playerWrapRef = null,
  setPlayerFullscreen = null,
  onProgress,
  onEnded,
  onPlaybackSync,
  onReady,
  onFallbackToServer,
}) {
  const videoRef = useRef(null);
  const hlsRef = useRef(null);
  const restoredPosRef = useRef(false);
  const hideUiTimerRef = useRef(null);
  const lastTapRef = useRef({ time: 0, side: null });

  const [paused, setPaused] = useState(true);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [volume, setVolume] = useState(1);
  const [muted, setMuted] = useState(false);
  const [playbackRate, setPlaybackRate] = useState(1);
  const [levels, setLevels] = useState([]);
  const [currentLevel, setCurrentLevel] = useState(-1); // -1 = Auto
  const [uiVisible, setUiVisible] = useState(true);
  const [seekBadge, setSeekBadge] = useState(null); // "-10с" | "+10с"
  const [streamError, setStreamError] = useState(null);

  const revealUi = useCallback(() => {
    setUiVisible(true);
    if (hideUiTimerRef.current) clearTimeout(hideUiTimerRef.current);
    hideUiTimerRef.current = setTimeout(() => {
      if (videoRef.current && !videoRef.current.paused) {
        setUiVisible(false);
      }
    }, 3000);
  }, []);

  useEffect(() => {
    const video = videoRef.current;
    if (!video || !src) return;

    restoredPosRef.current = false;
    setStreamError(null);
    setLevels([]);
    setCurrentLevel(-1);

    const isHlsSource = /\.m3u8(?:$|[?#])/i.test(src);

    if (isHlsSource && Hls.isSupported()) {
      const hls = new Hls({
        enableWorker: true,
        lowLatencyMode: false,
        backBufferLength: 60,
      });
      hlsRef.current = hls;
      hls.loadSource(src);
      hls.attachMedia(video);

      hls.on(Hls.Events.MANIFEST_PARSED, (_evt, data) => {
        const list = (data?.levels || []).map((lvl, idx) => ({
          idx,
          label: lvl.height ? `${lvl.height}p` : `Түвшин ${idx + 1}`,
        }));
        setLevels(list);
        onReady?.();
        video.play().catch(() => {});
      });

      hls.on(Hls.Events.ERROR, (_evt, data) => {
        if (data?.fatal) {
          if (data.type === Hls.ErrorTypes.NETWORK_ERROR) {
            hls.startLoad();
          } else if (data.type === Hls.ErrorTypes.MEDIA_ERROR) {
            hls.recoverMediaError();
          } else {
            setStreamError("Видео урсгалыг ачааллаж чадсангүй.");
            onReady?.();
          }
        }
      });

      return () => {
        hls.destroy();
        hlsRef.current = null;
      };
    }

    video.src = src;
    const onLoadedMeta = () => {
      onReady?.();
      video.play().catch(() => {});
    };
    const onError = () => {
      setStreamError("Видео файлыг тоглуулах боломжгүй байна.");
      onReady?.();
    };
    video.addEventListener("loadedmetadata", onLoadedMeta);
    video.addEventListener("error", onError);
    return () => {
      video.removeEventListener("loadedmetadata", onLoadedMeta);
      video.removeEventListener("error", onError);
      video.removeAttribute("src");
      video.load();
    };
  }, [src, onReady]);

  useEffect(() => {
    return () => {
      if (hideUiTimerRef.current) clearTimeout(hideUiTimerRef.current);
    };
  }, []);

  const syncOverlay = useCallback(
    (v) => {
      if (!v) return;
      onPlaybackSync?.({
        active: true,
        currentTime: v.currentTime || 0,
        duration: v.duration || 0,
        paused: v.paused,
      });
    },
    [onPlaybackSync],
  );

  useEffect(() => {
    return () => {
      onPlaybackSync?.({ active: false, currentTime: 0, duration: 0, paused: true });
    };
  }, [onPlaybackSync]);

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
      setSeekBadge(delta > 0 ? `+${delta}с` : `${delta}с`);
      setTimeout(() => setSeekBadge(null), 650);
      revealUi();
    },
    [revealUi, syncOverlay],
  );

  const handleSurfaceClick = (e) => {
    const now = Date.now();
    const rect = e.currentTarget.getBoundingClientRect();
    const relX = (e.clientX - rect.left) / Math.max(1, rect.width);
    const side = relX < 0.35 ? "left" : relX > 0.65 ? "right" : "center";

    if (
      side !== "center" &&
      lastTapRef.current.side === side &&
      now - lastTapRef.current.time < 300
    ) {
      seekBy(side === "left" ? -10 : 10);
      lastTapRef.current = { time: 0, side: null };
      return;
    }

    lastTapRef.current = { time: now, side };
    if (side === "center" || e.pointerType === "mouse") {
      togglePlay();
    } else {
      revealUi();
    }
  };

  const handleQualityChange = (idx) => {
    setCurrentLevel(idx);
    if (hlsRef.current) {
      hlsRef.current.currentLevel = idx;
    }
  };

  const handleRateChange = () => {
    const rates = [0.75, 1, 1.25, 1.5, 2];
    const next = rates[(rates.indexOf(playbackRate) + 1) % rates.length];
    setPlaybackRate(next);
    if (videoRef.current) videoRef.current.playbackRate = next;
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
  };

  return (
    <div
      className="native-hls-player"
      onMouseMove={revealUi}
      onTouchStart={revealUi}
    >
      <video
        ref={videoRef}
        className="native-hls-video"
        poster={poster || undefined}
        playsInline
        preload="metadata"
        onClick={handleSurfaceClick}
        onLoadedMetadata={(e) => {
          const v = e.currentTarget;
          const dur = Number.isFinite(v.duration) ? v.duration : 0;
          setDuration(dur);
          if (!restoredPosRef.current && initialPct > 2 && initialPct < 96 && dur > 30) {
            v.currentTime = (initialPct / 100) * dur;
            restoredPosRef.current = true;
          }
          syncOverlay(v);
        }}
        onPlay={(e) => {
          setPaused(false);
          syncOverlay(e.currentTarget);
          revealUi();
        }}
        onPause={(e) => {
          setPaused(true);
          syncOverlay(e.currentTarget);
          setUiVisible(true);
        }}
        onTimeUpdate={(e) => {
          const v = e.currentTarget;
          const ct = v.currentTime || 0;
          const dur = Number.isFinite(v.duration) ? v.duration : 0;
          setCurrentTime(ct);
          setDuration(dur);
          syncOverlay(v);
          if (dur > 0) {
            onProgress?.(Math.min(100, Math.round((ct / dur) * 100)), ct, dur);
          }
        }}
        onEnded={(e) => {
          setPaused(true);
          syncOverlay(e.currentTarget);
          onEnded?.();
        }}
      />

      {seekBadge && <div className="native-seek-badge">{seekBadge}</div>}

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
        className={`native-hls-controls${uiVisible || paused ? " visible" : ""}`}
        onClick={(e) => e.stopPropagation()}
      >
        <input
          type="range"
          min={0}
          max={duration || 100}
          step={0.5}
          value={Math.min(currentTime, duration || 100)}
          className="native-hls-seekbar"
          onChange={(e) => {
            const val = Number(e.target.value);
            if (videoRef.current) {
              videoRef.current.currentTime = val;
              setCurrentTime(val);
              syncOverlay(videoRef.current);
            }
          }}
        />

        <div className="native-hls-row">
          <div className="native-hls-left">
            <button
              type="button"
              className="native-hls-btn"
              onClick={togglePlay}
              title={paused ? "Тоглуулах" : "Түр зогсоох"}
            >
              {paused ? "▶" : "⏸"}
            </button>
            <button
              type="button"
              className="native-hls-btn"
              onClick={() => seekBy(-10)}
              title="-10 секунд"
            >
              -10с
            </button>
            <button
              type="button"
              className="native-hls-btn"
              onClick={() => seekBy(10)}
              title="+10 секунд"
            >
              +10с
            </button>
            <button
              type="button"
              className="native-hls-btn"
              onClick={() => {
                const nextMuted = !muted;
                setMuted(nextMuted);
                if (videoRef.current) videoRef.current.muted = nextMuted;
              }}
              title={muted ? "Дуу нээх" : "Дуу хаах"}
            >
              {muted || volume === 0 ? "🔇" : "🔊"}
            </button>
            <span className="native-hls-time">
              {fmtDuration(currentTime)} / {fmtDuration(duration)}
            </span>
          </div>

          <div className="native-hls-right">
            <button
              type="button"
              className="native-hls-btn"
              onClick={handleRateChange}
              title="Хурд өөрчлөх"
            >
              {playbackRate}x
            </button>
            {levels.length > 0 && (
              <select
                className="native-hls-quality"
                value={currentLevel}
                onChange={(e) => handleQualityChange(Number(e.target.value))}
                title="Дүрсний чанар"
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
                className="native-hls-btn"
                onClick={handlePiP}
                title="Жижиг цонх (PiP)"
              >
                ⧉
              </button>
            )}
            {playerWrapRef && (
              <button
                type="button"
                className="native-hls-btn"
                onClick={() =>
                  toggleContainerFullscreen({
                    wrapEl: playerWrapRef.current,
                    isCssFullscreen:
                      typeof document !== "undefined" &&
                      document.documentElement.getAttribute(
                        "data-player-fullscreen",
                      ) === "1",
                    setCssFullscreen: setPlayerFullscreen,
                  })
                }
                title="Бүтэн дэлгэц"
              >
                ⛶
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
