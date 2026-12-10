import {
  useState,
  useEffect,
  useLayoutEffect,
  useRef,
  useMemo,
  useCallback,
  memo,
} from "react";
import {
  EPISODE_GROUP_IDS,
  applyEpisodeMapping,
  buildEpisodeGroupMap,
} from "../utils/episodeMappings";
import {
  tmdbFetch,
  imgUrl,
  PLAYER_SOURCES,
  getSourceUrl,
  sourceSupportsProgress,
  sourceSkipsResetGuard,
  sourceProgressViaFrames,
  sourceIsAsync,
  sourceSupportsAnime,
  sourceIsAnimeCapable,
  sourceIsMovieOnly,
  getAnimeSourceUrl,
  fetchAnilistData,
  fetchEpisodeGroup,
  buildAnilistSeasons,
  cleanAnilistDescription,
  isAnimeContent,
  getDefaultAnimeSource,
  getAvailablePlayerSources,
  resolveInitialBrowserPlayerSource,
  pickAutoPlayerSource,
  NON_ANIME_DEFAULT_SOURCE,
  CLEAN_USER_AGENT,
  sourceUsesCleanUa,
  getNextNonAsyncSource,
  sourceIsForeignDub,
  sourceSupportsPostMessageSync,
  sourceSupportsNativeSubControl,
  getPlayerSourceLabel,
  saveManualPlayerSource,
} from "../utils/api";
import {
  POPUP_SHIELD_CHANGED_EVENT,
  getPopupShieldMode,
  setPopupShieldMode,
  resolveIframeSandbox,
} from "../utils/adShield";
import {
  BookmarkIcon,
  BookmarkFillIcon,
  BackIcon,
  StarIcon,
  PlayIcon,
  TVIcon,
  DownloadIcon,
  WatchedIcon,
  TrailerIcon,
  RatingShieldIcon,
  RatingLockIcon,
  SourceIcon,
  ShieldBlockIcon,
  PopOutIcon,
  CastIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
} from "../components/Icons";
import DownloadModal from "../components/DownloadModal";
import TrailerModal from "../components/TrailerModal";
import BlockedStatsModal from "../components/BlockedStatsModal";
import WebAdBlockBanner from "../components/WebAdBlockBanner";
import { useBlockedStats } from "../utils/useBlockedStats";
import {
  storage,
  STORAGE_KEYS,
  getFailoverSource,
  setFailoverSource,
  clearFailoverSource,
  isElectron,
} from "../utils/storage";
import { useAutoplay } from "../utils/useAutoplay";
import { fetchAniSkipTimings } from "../utils/aniSkip";
import { computeFixedDropdownPos } from "../utils/playerFullscreen";
import {
  PlayerFullscreenCornerControls,
  PlayerFullscreenDock,
} from "../components/PlayerFullscreenBar";
import {
  fetchTVRating,
  isRestricted,
  getAgeLimitSetting,
  getRatingCountry,
} from "../utils/ageRating";
import CastModal from "../components/CastModal";
import { useCredits } from "../utils/useCredits";
import {
  GAMEPAD_PLAYER_SCRIPT,
  GAMEPAD_EXIT_CHECK_JS,
  GAMEPAD_EXIT_RESET_JS,
  GAMEPAD_CLEANUP_JS,
} from "../utils/playerGamepadScript";
import { useSourceId } from "../utils/useSourceId";
import { setPlayerGamepadActive } from "../utils/gamepadPlayerState";
import HiAnimeLoader from "../components/HiAnimeLoader";
import MongolSubtitleOverlay from "../components/MongolSubtitleOverlay";
import NativeHlsPlayer, {
  isDirectVideoUrl,
  SlowServerHint,
} from "../components/NativeHlsPlayer";
import TitleCommunitySection from "../components/TitleCommunitySection";
import { useAuth } from "../utils/auth";
import { getCurrentRouteFromLocation } from "../utils/router";
import {
  getAdminItem,
  addOrUpdateAdminItem,
  isAdultCatalogItem,
  isAnimeCatalogItem,
  isHentaiOnlyMode,
  isCatalogItemHidden,
  setAdminItemSiteVisibility,
} from "../utils/adminCatalog";
import {
  getCachedEpisodeTranslations,
  fetchEpisodeTranslations,
  getCachedRichMediaMeta,
  getEpisodeCustomVideoUrl,
  isEpisodeHidden,
  filterVisibleEpisodes,
  setEpisodeVisibility,
  setEpisodesVisibilityBatch,
  normalizeVideoUrlInput,
  translateSeasonEpisodesWithGemini,
  getCachedMediaMetadata,
  ensureMediaMetadataTranslated,
  enqueueMediaAutoTranslateJob,
  startAiSubtitleJob,
  getAiSubtitleJobState,
  subscribeAiSubtitleJob,
  hasAnyGeminiKey,
  hasCyrillicText,
  isTranslatedCyrillicValue,
  pickPreferredMongolianText,
  translateGenreToMongolian,
  translateTvStatusToMongolian,
  formatElapsedDuration,
} from "../utils/aiSubtitleTranslator";
import {
  getSubKey,
  hasMongolSubtitle,
  getMongolSubsManifest,
  hasEpisodeSubtitleInManifest,
  countSeasonSubtitles,
  getEpisodeSubtitleStats,
  filterEpisodesBySubtitleStatus,
  loadMongolSubtitleText,
  analyzeSrtMongolianCoverage,
  parseIframePlayerMessage,
} from "../utils/mongolSubtitles";
import {
  getSavedPlaybackTimes,
  savePlaybackTimes,
  clearPlaybackTimes,
  formatWatchTime,
} from "../utils/watchProgress";
import { useElapsedMs } from "../utils/useElapsedMs";
import GeminiKeyManagerPanel from "../components/GeminiKeyManagerPanel";
import AdminQuickManageModal, {
  guessDefaultAdminCategories,
} from "../components/AdminQuickManageModal";
import AdminQuickStrip from "../components/AdminQuickStrip";
import {
  AiInlineJobStatusCard,
  getAiJobPercent,
} from "../components/AiJobProgressDetails";

// ── Partial-circle progress icon (cached per pct tier) ───────────────────────
// Uses a single SVG arc. Three instances (25/50/75)
function _makePartialCircle(pct) {
  const r = 5;
  const cx = 7;
  const cy = 7;
  const angle = (pct / 100) * 2 * Math.PI - Math.PI / 2;
  const x = cx + r * Math.cos(angle);
  const y = cy + r * Math.sin(angle);
  const large = pct > 50 ? 1 : 0;
  return (
    <svg
      width="14"
      height="14"
      viewBox="0 0 14 14"
      style={{
        display: "inline-block",
        verticalAlign: "middle",
        marginRight: 4,
        flexShrink: 0,
      }}
    >
      {/* Background ring */}
      <circle
        cx={cx}
        cy={cy}
        r={r}
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        opacity="0.25"
      />
      {/* Filled arc */}
      <path
        d={`M ${cx} ${cy - r} A ${r} ${r} 0 ${large} 1 ${x.toFixed(3)} ${y.toFixed(3)} L ${cx} ${cy} Z`}
        fill="currentColor"
        opacity="0.9"
      />
    </svg>
  );
}
const _CIRCLE_25 = _makePartialCircle(25);
const _CIRCLE_50 = _makePartialCircle(50);
const _CIRCLE_75 = _makePartialCircle(75);
const _CIRCLE_MAP = { 25: _CIRCLE_25, 50: _CIRCLE_50, 75: _CIRCLE_75 };
function PartialCircleIcon({ pct }) {
  return _CIRCLE_MAP[pct] ?? null;
}

// Generic context menu (used for both episode and season actions)
function ContextMenu({
  x,
  y,
  isWatched,
  hasProgress,
  watchedLabel,
  unwatchedLabel,
  onMarkWatched,
  onMarkUnwatched,
  onMarkNotStarted,
  onClose,
}) {
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  useEffect(() => {
    const close = () => onCloseRef.current();
    window.addEventListener("click", close);
    window.addEventListener("contextmenu", close);
    return () => {
      window.removeEventListener("click", close);
      window.removeEventListener("contextmenu", close);
    };
  }, []);
  return (
    <div
      className="context-menu"
      style={{ top: y, left: x }}
      onClick={(e) => e.stopPropagation()}
    >
      {isWatched ? (
        <button
          className="context-menu-item"
          onClick={(e) => {
            e.stopPropagation();
            onMarkUnwatched();
            onCloseRef.current();
          }}
        >
          ↩ {unwatchedLabel}
        </button>
      ) : (
        <button
          className="context-menu-item"
          onClick={(e) => {
            e.stopPropagation();
            onMarkWatched();
            onCloseRef.current();
          }}
        >
          ✓ {watchedLabel}
        </button>
      )}
      {onMarkNotStarted && !isWatched && hasProgress && (
        <button
          className="context-menu-item"
          onClick={(e) => {
            e.stopPropagation();
            onMarkNotStarted();
            onCloseRef.current();
          }}
        >
          ⊘ Эхлүүлээгүй болгох
        </button>
      )}
    </div>
  );
}

// Expandable episode description
function EpisodeDesc({ overview, episodeName }) {
  const [open, setOpen] = useState(false);
  if (!overview) return <div className="episode-desc" />;

  return (
    <>
      <div className="episode-desc-wrap">
        <div className="episode-desc">{overview}</div>
        <button
          className="episode-desc-toggle"
          onClick={(e) => {
            e.stopPropagation();
            setOpen(true);
          }}
        >
          Дэлгэрэнгүй
        </button>
      </div>

      {open && (
        <div
          className="ep-desc-overlay"
          onClick={(e) => {
            e.stopPropagation();
            setOpen(false);
          }}
        >
          <div className="ep-desc-popup" onClick={(e) => e.stopPropagation()}>
            {episodeName && (
              <div className="ep-desc-popup-title">{episodeName}</div>
            )}
            <p className="ep-desc-popup-text">{overview}</p>
            <button
              className="ep-desc-popup-close"
              onClick={() => setOpen(false)}
            >
              Хаах
            </button>
          </div>
        </div>
      )}
    </>
  );
}

// Injected into the webview DOM
const INJECT_SKIP_CONTROLS = `
(function() {
  if (window.__skipControlsInjected) return;
  var style = document.createElement('style');
  style.innerHTML =
    '*:focus, *:focus-visible {' +
    'outline: none !important;' +
    'box-shadow: none !important;' +
    '}' +
    'video:focus, video:focus-visible {' +
    'outline: none !important;' +
    'box-shadow: none !important;' +
    '}';
  document.head.appendChild(style);
  window.__skipControlsInjected = true;

  var BACK_SVG = '<svg viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2.2\" stroke-linecap=\"round\" stroke-linejoin=\"round\" style=\"width:26px;height:26px\"><polyline points=\"1 4 1 10 7 10\"/><path d=\"M3.51 15a9 9 0 1 0 .49-4.53\"/><text x=\"13.5\" y=\"15.5\" text-anchor=\"middle\" font-size=\"6.5\" fill=\"currentColor\" stroke=\"none\" font-weight=\"800\" font-family=\"system-ui,sans-serif\">15</text></svg>';
  var FWD_SVG  = '<svg viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2.2\" stroke-linecap=\"round\" stroke-linejoin=\"round\" style=\"width:26px;height:26px\"><polyline points=\"23 4 23 10 17 10\"/><path d=\"M20.49 15a9 9 0 1 1-.49-4.53\"/><text x=\"10.5\" y=\"15.5\" text-anchor=\"middle\" font-size=\"6.5\" fill=\"currentColor\" stroke=\"none\" font-weight=\"800\" font-family=\"system-ui,sans-serif\">15</text></svg>';

  var wrap = document.createElement('div');
  wrap.id = '__skip-ui';
  wrap.style.cssText = [
    'position:fixed',
    'top:0','left:0','right:0','bottom:0',
    'pointer-events:none',
    'z-index:2147483647',
    'opacity:0',
    'transition:opacity 0.25s ease',
  ].join(';');

  function makeBtn(seconds, svg, label, side) {
    var btn = document.createElement('button');
    btn.innerHTML = svg + '<span style="font-size:11px;font-family:system-ui,sans-serif">' + label + '</span>';
    btn.setAttribute('tabindex', '-1');
    btn.title = label;
    btn.style.cssText = [
      'pointer-events:auto',
      'background:rgba(0,0,0,0.72)',
      'border:1px solid rgba(255,255,255,0.18)',
      'border-radius:8px',
      'color:white',
      'cursor:pointer',
      'padding:10px 18px',
      'display:flex',
      'align-items:center',
      'gap:7px',
      'backdrop-filter:blur(6px)',
      '-webkit-backdrop-filter:blur(6px)',
      'transition:background 0.15s',
      'font-size:12px',
    ].join(';');
    btn.style.position = 'absolute';
    btn.style.top = '50%';
    btn.style.transform = 'translateY(-50%)';

    if (side === 'left') {
      btn.style.left = '24px';
    } else {
      btn.style.right = '24px';
    }
    btn.onmouseenter = function() { btn.style.background = 'rgba(229,9,20,0.85)'; btn.style.borderColor = '#e5091466'; };
    btn.onmouseleave = function() { btn.style.background = 'rgba(0,0,0,0.72)'; btn.style.borderColor = 'rgba(255,255,255,0.18)'; };
    btn.onclick = function(e) {
      e.stopPropagation();
      var v = document.querySelector('video');
      if (v) v.currentTime = Math.max(0, Math.min(v.duration || 0, v.currentTime + seconds));
      show();
    };
    return btn;
  }

  wrap.appendChild(makeBtn(-15, BACK_SVG, '−15s', 'left'));
  wrap.appendChild(makeBtn(15,  FWD_SVG,  '+15s', 'right'));
  document.documentElement.appendChild(wrap);

  var idleTimer;
  function show() {
    wrap.style.opacity = '1';
    clearTimeout(idleTimer);
    idleTimer = setTimeout(function() { wrap.style.opacity = '0'; }, 2500);
  }
  document.addEventListener('mousemove', show, true);
  document.addEventListener('keydown', function(e) {
    const active = document.activeElement;

    // Keine Shortcuts wenn User tippt
    if (
      active &&
      active.matches('input, textarea, [contenteditable="true"]')
    ) {
      return;
    }

    // Key repeat blockieren (wenn Taste gehalten wird)
    if (e.repeat) return;

    const v = document.querySelector('video');
    if (!v) return;

    // Throttle (max 1 Aktion alle 250ms)
    const now = Date.now();
    if (window.__skipKeyCooldown && now < window.__skipKeyCooldown) return;
    window.__skipKeyCooldown = now + 250;

    if (e.code === 'Space') {
      e.preventDefault(); // verhindert Scrollen
      if (v.paused) v.play();
      else v.pause();
      show();
    }

    if (e.key === 'ArrowLeft') {
      v.currentTime = Math.max(0, v.currentTime - 10);
      show();
    }

    if (e.key === 'ArrowRight') {
      v.currentTime = Math.min(v.duration || 0, v.currentTime + 10);
      show();
    }
  }, true);
})();
`;

// ── Release-date helpers ─────────────────────────────────────────────────────
// Parses "YYYY-MM-DD" as LOCAL midnight (new Date("YYYY-MM-DD") would be UTC
// midnight and shift the release day depending on the user's timezone).
function parseAirDate(airDate) {
  if (!airDate) return null;
  const [y, m, d] = String(airDate).slice(0, 10).split("-").map(Number);
  if (!y || !m || !d) return null;
  return new Date(y, m - 1, d);
}

// Recompute on every call so the value never goes stale when the app stays
// open past midnight.
function startOfToday() {
  const t = new Date();
  t.setHours(0, 0, 0, 0);
  return t;
}

// True only if the air date lies strictly in the future. Episodes without a
// known air date are treated as released.
function isUnreleased(airDate) {
  const target = parseAirDate(airDate);
  return !!target && target > startOfToday();
}

function getDaysUntilRelease(airDate) {
  const target = parseAirDate(airDate);
  if (!target) return "";
  const days = Math.round((target - startOfToday()) / 86400000);
  if (days <= 0) return "Өнөөдөр гарна";
  if (days === 1) return "Маргааш гарна";
  return `${days} хоног үлдлээ`;
}

export default function TVPage({
  item,
  apiKey,
  playerSettings,
  onSave,
  isSaved,
  onHistory,
  progress,
  saveProgress,
  onBack,
  onSettings,
  onDownloadStarted,
  watched,
  onMarkWatched,
  onMarkUnwatched,
  downloads,
  onGoToDownloads,
  onEpisodeChange,
  onOpenVip,
  onOpenAuth,
}) {
  const { user, isVip, isSecretVip, canAccessAnime, isAdmin, authLoading } = useAuth();
  const initialUrlRoute = useMemo(() => {
    const r = getCurrentRouteFromLocation();
    return r.page === "tv" && Number(r.id) === Number(item.id) ? r : null;
  }, [item.id]);
  const initialRequestedSeason =
    item.season ?? item._initialSeason ?? initialUrlRoute?.season ?? null;
  const initialRequestedEpisode =
    item.episode ?? item._initialEpisode ?? initialUrlRoute?.episode ?? null;
  const [details, setDetails] = useState(null);
  const [seasonData, setSeasonData] = useState(null);
  const [failedSeasons, setFailedSeasons] = useState(() => new Set()); // season numbers which give 404 on TMDB
  const [selectedSeason, setSelectedSeason] = useState(() =>
    initialRequestedSeason != null ? Number(initialRequestedSeason) : 1,
  );
  const [selectedEp, setSelectedEp] = useState(null);
  const [playing, setPlaying] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadingSeason, setLoadingSeason] = useState(false);
  const [showDownload, setShowDownload] = useState(false);
  const [trailerKey, setTrailerKey] = useState(null);
  const [showTrailer, setShowTrailer] = useState(false);
  const [showCast, setShowCast] = useState(false);
  const [overviewExpanded, setOverviewExpanded] = useState(false);
  useEffect(() => {
    setOverviewExpanded(false);
  }, [item.id]);
  const credits = useCredits("tv", item.id, apiKey);
  const [m3u8Url, setM3u8Url] = useState(null);
  const [interceptedSubs, setInterceptedSubs] = useState([]);
  const [playerSource, setPlayerSource] = useState(() =>
    resolveInitialBrowserPlayerSource(storage, isElectron),
  );
  // Accent colour + subtitle lang come from App-level state (via props),
  // so they are always fresh after Settings save without any extra storage reads.
  const playerAccentColor = playerSettings?.accentColor ?? null;
  const playerSubLang = playerSettings?.subtitleLang ?? null;
  const [showSourceMenu, setShowSourceMenu] = useState(false);
  const [popupShieldMode, setPopupShieldModeState] = useState(() =>
    getPopupShieldMode(),
  );
  useEffect(() => {
    const syncShield = () => setPopupShieldModeState(getPopupShieldMode());
    window.addEventListener(POPUP_SHIELD_CHANGED_EVENT, syncShield);
    return () =>
      window.removeEventListener(POPUP_SHIELD_CHANGED_EVENT, syncShield);
  }, []);
  // Derived from playerSource, computed once per render instead of 5-6× inline
  const isAsync = useMemo(() => sourceIsAsync(playerSource), [playerSource]);
  const supportsProgress = useMemo(
    () => sourceSupportsProgress(playerSource),
    [playerSource],
  );
  const progressViaFrames = useMemo(
    () => sourceProgressViaFrames(playerSource),
    [playerSource],
  );
  const [dubMode, setDubMode] = useState(
    () => storage.get(STORAGE_KEYS.HIANIME_DUB_MODE) || "sub",
  );
  // async URL resolution
  const [resolvedPlayerUrl, setResolvedPlayerUrl] = useState(null);
  const [resolvingUrl, setResolvingUrl] = useState(false);
  const [resolveError, setResolveError] = useState(null);
  // Refs mirror the above so the resolve-effect can guard without stale closures
  const resolvingUrlRef = useRef(false);
  const resolvedPlayerUrlRef = useRef(null);
  const [anilistData, setAnilistData] = useState(null);
  const [anilistSeasons, setAnilistSeasons] = useState(null); // [{seasonNum, title, episodes, year}]
  const [anilistLoading, setAnilistLoading] = useState(false);
  const [episodeGroupData, setEpisodeGroupData] = useState(null); // Raw TMDB episode group response
  const [episodeGroupMap, setEpisodeGroupMap] = useState(null); // Map built from TMDB episode group
  // Webview loading overlay
  const [webviewLoading, setWebviewLoading] = useState(false);

  // ID the selected source expects (TMDB id, or converted IMDb id)
  const srcId = useSourceId(playerSource, "tv", item.id, apiKey);
  // Re-show the loading overlay once a resolved IMDb id swaps in the real URL
  useEffect(() => {
    if (srcId.id && playing) setWebviewLoading(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [srcId.id]);
  const [playerFullscreen, setPlayerFullscreen] = useState(false);
  const [pipOpen, setPipOpen] = useState(false);
  const pipUrlRef = useRef(null);
  const pipWebContentsIdRef = useRef(null); // cached WebContents ID of the pop-out window
  const [menuPos, setMenuPos] = useState(null);
  // AniSkip
  const [skipTimings, setSkipTimings] = useState(null); // { intro?, outro? }
  const [skipPrompt, setSkipPrompt] = useState(null); // "intro" | "outro" | null
  const [introSkipMode] = useState(
    () => storage.get(STORAGE_KEYS.INTRO_SKIP_MODE) || "off",
  );
  const sourceRef = useRef(null);
  const playerWrapRef = useRef(null);
  const [subDockEl, setSubDockEl] = useState(null);
  const webviewRef = useRef(null);
  // Always-current refs for interval callbacks, avoids stale closures without restarting the interval
  const saveProgressRef = useRef(saveProgress);
  saveProgressRef.current = saveProgress;
  const onMarkWatchedRef = useRef(onMarkWatched);
  onMarkWatchedRef.current = onMarkWatched;
  const watchedRef = useRef(watched);
  watchedRef.current = watched;

  // Derived: detect anime before any effects so effects can use it
  const isAnime = useMemo(
    () => isAnimeContent(item, details),
    [item.id, details],
  );

  const [downloaderFolder, setDownloaderFolder] = useState(
    () => storage.get("downloaderFolder") || "",
  );
  const [epMenu, setEpMenu] = useState(null); // { x, y, pk }

  // Blocked request stats, reset key includes season+episode so counter resets on each ep
  const blockedResetKey = `${item.id}_s${selectedSeason}_e${selectedEp?.episode_number ?? 0}`;
  const {
    sessionTotal: blockedSession,
    alltimeTotal: blockedAlltime,
    showModal: showBlockedModal,
    setShowModal: setShowBlockedModal,
    getSessionDomains: getBlockedDomains,
  } = useBlockedStats(blockedResetKey);

  // Age rating
  const [rating, setRating] = useState({ cert: null, minAge: null });
  const ageLimitSetting = useMemo(() => getAgeLimitSetting(storage), []);
  const ratingCountry = useMemo(() => getRatingCountry(storage), []);
  const restricted = isRestricted(rating.minAge, ageLimitSetting);
  const [seasonMenu, setSeasonMenu] = useState(null); // { x, y, seasonNum }

  const autoSelectKeyRef = useRef(null);

  // Report the currently selected episode up to App.jsx for Discord RPC
  useEffect(() => {
    if (!onEpisodeChange) return;
    if (!selectedEp) {
      if (
        initialRequestedEpisode != null &&
        autoSelectKeyRef.current !== `${item.id}_e${initialRequestedEpisode}` &&
        (loading || loadingSeason || anilistLoading)
      ) {
        return;
      }
      onEpisodeChange(null);
      return;
    }
    onEpisodeChange({
      season: selectedSeason,
      episode: selectedEp.episode_number,
      episodeName: selectedEp.name || null,
    });
  }, [
    onEpisodeChange,
    selectedSeason,
    selectedEp?.episode_number,
    initialRequestedEpisode,
    item.id,
    loading,
    loadingSeason,
    anilistLoading,
  ]);

  const resetAutoplayRef = useRef(() => {});
  const triggerAutoplayRef = useRef(() => {});
  const setCountdownStartedRef = useRef(() => {});
  const localCountdownStartedRef = useRef(false);

  // Read threshold from settings (default 20s), stable across renders
  const [watchedThreshold] = useState(
    () => storage.get("watchedThreshold") ?? 20,
  );
  const autoMarkedRef = useRef(false);
  const lastKnownTimeRef = useRef(0);
  const durationRef = useRef(0); // tracked for AniSkip progress bar markers
  const seekBackCooldownRef = useRef(0);

  useEffect(() => {
    let mounted = true;
    setLoading(true);
    tmdbFetch(`/tv/${item.id}`, apiKey)
      .then((d) => {
        if (!mounted) return;
        setDetails(d);
        // Only fall back when no specific season was requested
        if (initialRequestedSeason == null) {
          const validSeasons = (d.seasons || []).filter(
            (s) => s.season_number > 0,
          );
          // Find the lowest season that isn't fully watched
          const incomplete = validSeasons.find((s) => {
            const count = s.episode_count || 0;
            if (!count) return false;
            for (let i = 1; i <= count; i++) {
              if (
                !watchedRef.current?.[`tv_${item.id}_s${s.season_number}e${i}`]
              )
                return true;
            }
            return false;
          });
          const target = incomplete || validSeasons[0] || d.seasons?.[0];
          if (target) setSelectedSeason(target.season_number);
        }
      })
      .catch(() => {
        if (mounted) setDetails(item);
      })
      .finally(() => {
        if (mounted) setLoading(false);
      });
    return () => {
      mounted = false;
    };
  }, [item.id, apiKey, initialRequestedSeason]);

  // ── Fetch episode group mapping if this show has one ─────────────────────
  useEffect(() => {
    const groupId = EPISODE_GROUP_IDS[Number(item.id)];
    if (!groupId || !apiKey) {
      setEpisodeGroupData(null);
      setEpisodeGroupMap(null);
      return;
    }
    let mounted = true;
    fetchEpisodeGroup(groupId, apiKey)
      .then((data) => {
        if (!mounted) return;
        setEpisodeGroupData(data);
        setEpisodeGroupMap(buildEpisodeGroupMap(data));
      })
      .catch(() => {
        if (mounted) {
          setEpisodeGroupData(null);
          setEpisodeGroupMap(null);
        }
      });
    return () => {
      mounted = false;
    };
  }, [item.id, apiKey]);

  useEffect(() => {
    let mounted = true;
    tmdbFetch(`/tv/${item.id}/videos`, apiKey)
      .then((data) => {
        if (!mounted) return;
        const videos = data.results || [];
        const trailer =
          videos.find((v) => v.type === "Trailer" && v.site === "YouTube") ||
          videos.find((v) => v.site === "YouTube");
        if (trailer) setTrailerKey(trailer.key);
      })
      .catch(() => {});
    return () => {
      mounted = false;
    };
  }, [item.id, apiKey]);

  useEffect(() => {
    let mounted = true;
    fetchTVRating(item.id, apiKey, ratingCountry).then((r) => {
      if (mounted) setRating(r);
    });
    return () => {
      mounted = false;
    };
  }, [item.id, apiKey, ratingCountry]);

  const prevShowSeasonRef = useRef(`${item.id}_${selectedSeason}`);
  useEffect(() => {
    const currentShowSeasonKey = `${item.id}_${selectedSeason}`;
    if (prevShowSeasonRef.current !== currentShowSeasonKey) {
      prevShowSeasonRef.current = currentShowSeasonKey;
      setSelectedEp(null);
      setPlaying(false);
    }
  }, [item.id, selectedSeason]);

  // AniList virtual seasons on a single-season show: always fetch TMDB S1.
  const tmdbSeasonToFetch =
    isAnime &&
    anilistSeasons?.length > 0 &&
    (details?.seasons || []).filter((s) => s.season_number > 0).length <= 1
      ? 1
      : selectedSeason;

  useEffect(() => {
    if (!apiKey || !item.id) return;
    // Episode group data already contains all episodes -> no TMDB season fetch
    if (episodeGroupData) {
      setSeasonData(null);
      setLoadingSeason(false);
      return;
    }

    setLoadingSeason(true);
    setSeasonData(null); // clear stale episodes immediately
    let mounted = true;
    tmdbFetch(`/tv/${item.id}/season/${tmdbSeasonToFetch}`, apiKey)
      .then((d) => {
        if (mounted) setSeasonData(d);
      })
      .catch(() => {
        if (mounted) {
          setSeasonData(null);
          // Record this season as unavailable (e.g. TMDB has no episode data for it)
          if (tmdbSeasonToFetch === 0) {
            setFailedSeasons((prev) => new Set([...prev, tmdbSeasonToFetch]));
          }
        }
      })
      .finally(() => {
        if (mounted) setLoadingSeason(false);
      });
    return () => {
      mounted = false;
    };
  }, [item.id, tmdbSeasonToFetch, apiKey, episodeGroupData]);

  // Reset m3u8 URL, subtitle URL and source menu whenever the series, episode, or source changes
  useEffect(() => {
    setM3u8Url(null);
    setInterceptedSubs([]);
    setShowSourceMenu(false);
    resolvedPlayerUrlRef.current = null;
    setResolvedPlayerUrl(null);
    resolvingUrlRef.current = false;
    setResolvingUrl(false);
    setResolveError(null);
    setWebviewLoading(true); // instantly blank the player on every source/episode switch
  }, [
    item.id,
    selectedEp?.episode_number,
    selectedSeason,
    playerSource,
    dubMode,
  ]);

  // Fetch AniList metadata + auto-set anime source
  const fetchedAnilistIdRef = useRef(null);
  useEffect(() => {
    let mounted = true;
    if (fetchedAnilistIdRef.current !== item.id) {
      setAnilistData(null);
      setAnilistSeasons(null);
    }
    if (isAnime) {
      const anilistTitle =
        details?.original_name ||
        details?.original_title ||
        item.original_name ||
        item.original_title ||
        item.originalTitle ||
        details?.name ||
        item.name ||
        item.title;
      if (fetchedAnilistIdRef.current !== item.id && anilistTitle) {
        setAnilistLoading(true);
        fetchAnilistData(anilistTitle, "ANIME", item.id)
          .then((data) => {
            if (!mounted) return;
            if (data) {
              fetchedAnilistIdRef.current = item.id;
              setAnilistData(data);
              const seasons = buildAnilistSeasons(data);
              if (seasons?.length) setAnilistSeasons(seasons);
            }
            setAnilistLoading(false);
          })
          .catch(() => {
            if (mounted) setAnilistLoading(false);
          });
      } else {
        setAnilistLoading(false);
      }
      // Switch to anime source if current source is not an anime source
      // (anime-only tagged sources and anime-capable ones like Vidrift/Vidnest are fine)
      const next = pickAutoPlayerSource({
        isAnime: true,
        currentSource: playerSource,
        savedSource: storage.get("playerSource"),
        isElectronEnv: isElectron,
      });
      if (next) setPlayerSource(next);
    } else {
      setAnilistLoading(false);
      // Switch back to non-anime source if current source is anime-only
      const next = pickAutoPlayerSource({
        isAnime: false,
        currentSource: playerSource,
        savedSource: storage.get("playerSource"),
        isElectronEnv: isElectron,
      });
      if (next) setPlayerSource(next);
    }
    return () => {
      mounted = false;
    };
  }, [item.id, isAnime, details?.original_name]);

  // Movie-only sources (e.g. KinoHub) can't play series -> fall back to the
  // default source for this page (the saved choice is kept for the movie page)
  useEffect(() => {
    if (sourceIsMovieOnly(playerSource)) {
      setPlayerSource(NON_ANIME_DEFAULT_SOURCE);
    }
  }, [playerSource]);

  // Resolve HiAnime episode URL via main-process IPC (scraping, no CORS)
  useEffect(() => {
    if (!playing || !selectedEp) return;
    const epNum = selectedEp.episode_number;
    const epKey = `tv_${item.id}_s${selectedSeason}_e${epNum}_${dubMode}`;

    // Auto-failover: if a previous attempt taught us HiAnime doesn't have
    // this episode, skip straight to the cached fallback source.
    if (isAsync) {
      const cached = getFailoverSource(epKey);
      if (cached && cached !== playerSource) {
        setM3u8Url(null);
        setInterceptedSubs([]);
        resolvedPlayerUrlRef.current = null;
        setResolvedPlayerUrl(null);
        resolvingUrlRef.current = false;
        setResolvingUrl(false);
        setResolveError(null);
        setPlayerSource(cached);
        return;
      }
    }

    if (!isAsync) return;
    if (!isElectron || !window.electron?.resolveHiAnime) {
      const next = getNextNonAsyncSource(playerSource) || getDefaultAnimeSource(false);
      if (next && next !== playerSource) {
        setPlayerSource(next);
      }
      return;
    }
    // Use refs as guards
    if (resolvedPlayerUrlRef.current || resolvingUrlRef.current) return;
    resolvingUrlRef.current = true;
    setResolvingUrl(true);
    setResolveError(null);
    const progressKey = `tv_${item.id}_s${selectedSeason}e${epNum}`;
    const startTime = storage.get("dlTime_" + progressKey) || 0;
    let mounted = true;
    window.electron
      .resolveHiAnime({
        title,
        seasonNumber: selectedSeason,
        episodeNumber: epNum,
        translationType: dubMode,
      })
      .then((res) => {
        if (!mounted) return;
        if (res?.ok && res.url) {
          clearFailoverSource(epKey);
          if (res.isDirectMp4 !== undefined) {
            const suppressNativeSub = hasMongolSubtitle(progressKey);
            window.electron
              .setPlayerVideo({
                url: res.url,
                referer: res.referer || "https://hianime.at/",
                subtitle: suppressNativeSub ? null : res.subtitle || null,
                startTime,
              })
              .then((r) => {
                if (!mounted) return;
                resolvedPlayerUrlRef.current = r.playerUrl;
                setResolvedPlayerUrl(r.playerUrl);
                // Also expose raw url so download button can use it
                setM3u8Url(res.url);
              })
              .catch(() => {
                if (mounted) setResolveError("Failed to start local player");
              });
          } else {
            resolvedPlayerUrlRef.current = res.url;
            setResolvedPlayerUrl(res.url);
          }
        } else {
          // HiAnime doesn't have this episode → switch to the next source
          // automatically and remember the choice for next time.
          const next = getNextNonAsyncSource(playerSource);
          if (next) {
            setFailoverSource(epKey, next);
            setM3u8Url(null);
            setInterceptedSubs([]);
            resolvedPlayerUrlRef.current = null;
            setResolvedPlayerUrl(null);
            setResolveError(null);
            setPlayerSource(next);
          } else {
            setResolveError(res?.error || "Episode not found on HiAnime");
          }
        }
      })
      .catch((e) => {
        if (mounted) setResolveError(e.message || "Error");
      })
      .finally(() => {
        if (mounted) {
          resolvingUrlRef.current = false;
          setResolvingUrl(false);
        }
      });
    return () => {
      mounted = false;
    };
  }, [playing, selectedEp, playerSource, selectedSeason, dubMode]);

  useEffect(() => {
    if (!window.electron) return;
    const handler = window.electron.onM3u8Found((url) => {
      setM3u8Url((prev) => (prev !== url ? url : prev));
    });
    return () => window.electron.offM3u8Found(handler);
  }, []);

  // Close source dropdown on scroll or click-outside
  useEffect(() => {
    if (!showSourceMenu) return;
    const close = () => setShowSourceMenu(false);
    window.addEventListener("scroll", close, { capture: true, passive: true });
    const handleClick = (e) => {
      if (
        sourceRef.current?.contains(e.target) ||
        e.target.closest(".source-dropdown")
      )
        return;
      close();
    };
    document.addEventListener("mousedown", handleClick);
    return () => {
      window.removeEventListener("scroll", close, { capture: true });
      document.removeEventListener("mousedown", handleClick);
    };
  }, [showSourceMenu]);

  useEffect(() => {
    if (!window.electron) return;
    const handler = window.electron.onSubtitleFound(({ url, lang }) => {
      if (!url || !url.toLowerCase().includes(".vtt")) return;
      setInterceptedSubs((prev) => {
        const filtered = prev.filter((s) => s.lang !== lang);
        return [...filtered, { url, lang: lang || "unknown" }];
      });
    });
    return () => window.electron.offSubtitleFound(handler);
  }, []);

  const [adminOverride, setAdminOverride] = useState(() =>
    getAdminItem("tv", item.id),
  );
  const isSecretContent = useMemo(
    () => isAdultCatalogItem(adminOverride) || isAdultCatalogItem(item),
    [adminOverride, item],
  );
  const isAnimePrivateContent = useMemo(
    () => isAnimeCatalogItem(adminOverride) || isAnimeCatalogItem(item),
    [adminOverride, item],
  );
  const hasWatchAccess = isAnimePrivateContent
    ? canAccessAnime
    : isSecretContent
      ? isSecretVip
      : isVip;
  const [cachedMeta, setCachedMeta] = useState(() =>
    getCachedMediaMetadata("tv", item.id),
  );
  const [translatingMeta, setTranslatingMeta] = useState(false);
  const [showAiKeyPanel, setShowAiKeyPanel] = useState(false);
  const [showAdminEditModal, setShowAdminEditModal] = useState(false);
  const [adminModalTab, setAdminModalTab] = useState("general");
  const [adminSubTarget, setAdminSubTarget] = useState({
    season: null,
    episode: null,
  });
  const [adminFocusEp, setAdminFocusEp] = useState(null);
  const [translatingEpNum, setTranslatingEpNum] = useState(null);
  const openAdminStudio = useCallback((tab = "general", opts = {}) => {
    setAdminModalTab(tab || "general");
    setAdminSubTarget({
      season: opts.season ?? null,
      episode: opts.episode ?? null,
    });
    setAdminFocusEp(opts.focusEpisode ?? null);
    setShowAdminEditModal(true);
  }, []);
  const [aiStatusMsg, setAiStatusMsg] = useState(null);
  const [useCustomStream, setUseCustomStream] = useState(true);
  const [nativePlayback, setNativePlayback] = useState(null);
  const [mnSubEnabled, setMnSubEnabled] = useState(true);
  useEffect(() => {
    setUseCustomStream(true);
    setNativePlayback(null);
    setAiStatusMsg(null);
    setAdminFocusEp(null);
    setTranslatingEpNum(null);
    const refresh = () => {
      setAdminOverride(getAdminItem("tv", item.id));
      setCachedMeta(getCachedMediaMetadata("tv", item.id));
    };
    refresh();
    window.addEventListener("streambert:admin-catalog-changed", refresh);
    window.addEventListener("streambert:media-meta-changed", refresh);
    return () => {
      window.removeEventListener("streambert:admin-catalog-changed", refresh);
      window.removeEventListener("streambert:media-meta-changed", refresh);
    };
  }, [item.id]);

  const [epTranslations, setEpTranslations] = useState(() =>
    getCachedEpisodeTranslations(item.id),
  );
  const episodeCustomVideoUrl = selectedEp
    ? getEpisodeCustomVideoUrl(
        epTranslations,
        selectedSeason,
        selectedEp.episode_number,
      )
    : "";
  const customVideoUrl = normalizeVideoUrlInput(
    episodeCustomVideoUrl || adminOverride?.customVideoUrl || "",
  );
  const usingCustomVideo = useCustomStream && Boolean(customVideoUrl);
  const usingNativeHls = usingCustomVideo && isDirectVideoUrl(customVideoUrl);
  const iframeSandbox = resolveIframeSandbox({
    mode: popupShieldMode,
    usingCustomVideo,
    isElectron,
    usingNativeHls,
  });
  const disableSandboxQuick = () => {
    setPopupShieldModeState(setPopupShieldMode("off"));
    setWebviewLoading(true);
  };

  useEffect(() => {
    if (episodeCustomVideoUrl) {
      setUseCustomStream(true);
      setResolveError(null);
    }
  }, [selectedSeason, selectedEp?.episode_number, episodeCustomVideoUrl]);

  const syncPreferredSource =
    isElectron && isAnime
      ? getDefaultAnimeSource(true)
      : NON_ANIME_DEFAULT_SOURCE;

  const applyPlayerSourceChange = (
    nextId,
    { persist = false, clearFailover = false } = {},
  ) => {
    if (!nextId) return;
    setShowSourceMenu(false);
    setUseCustomStream(false);
    setNativePlayback(null);
    if (nextId === playerSource && !usingCustomVideo) return;
    if (clearFailover && selectedEp) {
      clearFailoverSource(
        `tv_${item.id}_s${selectedSeason}_e${selectedEp.episode_number}_${dubMode}`,
      );
    }
    if (persist) {
      saveManualPlayerSource(storage, nextId);
    }
    setPlayerSource(nextId);
    setM3u8Url(null);
    setInterceptedSubs([]);
    resolvedPlayerUrlRef.current = null;
    setResolvedPlayerUrl(null);
    resolvingUrlRef.current = false;
    setResolvingUrl(false);
    setResolveError(null);
  };

  const d = details || item;
  const title =
    (adminOverride?.customTitle || "").trim() ||
    pickPreferredMongolianText(
      adminOverride?.customTitle,
      cachedMeta?.title,
      d.name,
      d.title,
    );
  const displayPosterPath = adminOverride?.poster_path || d.poster_path;
  const displayBackdropPath = adminOverride?.backdrop_path || d.backdrop_path;
  const year = (d.first_air_date || "").slice(0, 4);
  const status = translateTvStatusToMongolian(d.status);

  // ── Season list: prefer episode-group > AniList > TMDB ──────────────────
  // tmdbSeasons excludes specials (season 0) (only for AniList)
  const tmdbSeasons = useMemo(
    () => (d.seasons || []).filter((s) => s.season_number > 0),
    [d.seasons],
  );
  // tmdbSeasonsWithSpecials includes season 0 for display purposes.
  // Excluded for anime: HiAnime
  const tmdbSeasonsWithSpecials = useMemo(() => {
    if (isAnime) return tmdbSeasons;
    if (failedSeasons.has(0)) return tmdbSeasons;
    const specials = (d.seasons || []).filter((s) => s.season_number === 0);
    return [...tmdbSeasons, ...specials];
  }, [d.seasons, tmdbSeasons, isAnime, failedSeasons]);
  const useAnilistSeasons = useMemo(
    () =>
      isAnime &&
      anilistSeasons?.length > 0 &&
      (tmdbSeasons.length <= 1 || anilistSeasons.length > tmdbSeasons.length),
    [isAnime, anilistSeasons, tmdbSeasons],
  );

  // Episode-group virtual seasons (highest priority, e.g. Netflix order)
  const episodeGroupSeasons = useMemo(() => {
    if (!episodeGroupData?.groups) return null;
    return [...episodeGroupData.groups]
      .sort((a, b) => a.order - b.order)
      .map((g, i) => ({
        season_number: i + 1,
        name: g.name || `Season ${i + 1}`,
        episode_count: (g.episodes || []).length,
      }));
  }, [episodeGroupData]);

  const seasons = useMemo(() => {
    if (episodeGroupSeasons) return episodeGroupSeasons;
    if (useAnilistSeasons)
      return anilistSeasons.map((s) => ({
        season_number: s.seasonNum,
        name: s.title || `Season ${s.seasonNum}`,
        episode_count: s.episodes || 0,
      }));
    return tmdbSeasonsWithSpecials;
  }, [
    episodeGroupSeasons,
    useAnilistSeasons,
    anilistSeasons,
    tmdbSeasonsWithSpecials,
  ]);

  // Episodes for the currently selected season from episode group
  const episodeGroupCurrentEpisodes = useMemo(() => {
    if (!episodeGroupData?.groups) return null;
    const sortedGroups = [...episodeGroupData.groups].sort(
      (a, b) => a.order - b.order,
    );
    const group = sortedGroups[selectedSeason - 1];
    if (!group) return null;
    return [...(group.episodes || [])]
      .sort((a, b) => a.order - b.order)
      .map((ep, i) => ({
        ...ep,
        episode_number: i + 1, // display number within this group-season
        _tmdbSeason: ep.season_number, // real TMDB season for player mapping
        _tmdbAbsolute: ep.episode_number, // real TMDB episode for player mapping
      }));
  }, [episodeGroupData, selectedSeason]);

  // ── Episode slice (AniList virtual seasons only) ───────────────────────────
  const getSeasonEpisodes = useCallback(
    (rawEpisodes) => {
      if (!useAnilistSeasons || !rawEpisodes) return rawEpisodes;
      if (tmdbSeasons.length > 1) return rawEpisodes;
      let offset = 0;
      for (const s of anilistSeasons) {
        if (s.seasonNum < selectedSeason) offset += s.episodes || 0;
      }
      const count =
        anilistSeasons.find((s) => s.seasonNum === selectedSeason)?.episodes ||
        rawEpisodes.length;
      return rawEpisodes.slice(offset, offset + count).map((ep, i) => ({
        ...ep,
        episode_number: i + 1,
        _tmdbAbsolute: ep.episode_number,
      }));
    },
    [useAnilistSeasons, tmdbSeasons.length, anilistSeasons, selectedSeason],
  );

  // ── Player episode mapping
  const playerEp = useMemo(() => {
    if (!selectedEp) return { season: selectedSeason, episode: undefined };
    // In episode-group mode: use the real TMDB season/episode stored on the ep
    const rawSeason = selectedEp._tmdbSeason ?? selectedSeason;
    const rawEpisode = selectedEp._tmdbAbsolute ?? selectedEp.episode_number;
    return applyEpisodeMapping(item.id, rawSeason, rawEpisode, episodeGroupMap);
  }, [selectedEp, selectedSeason, item.id, episodeGroupMap]);

  // ── Direct (non-async) player URL ─────────────────────────────────────────
  // Anime-capable sources (Vidnest) use their anime route: AniList id of the
  // selected season + episode number inside that entry + sub/dub.
  // Falls back to the regular TMDB route if no AniList data is available.
  const playerDirectUrl = useMemo(() => {
    if (isAnime && sourceSupportsAnime(playerSource)) {
      // Wait for AniList data instead of loading the wrong (TMDB) route first
      if (anilistLoading) return null;
      const seasonEntry = anilistSeasons?.find(
        (s) => s.seasonNum === selectedSeason,
      );
      const anilistId = seasonEntry?.id ?? (anilistData?.id || null);
      const animeUrl = getAnimeSourceUrl(
        playerSource,
        anilistId,
        selectedEp?.episode_number,
        dubMode,
      );
      if (animeUrl) return animeUrl;
    }
    const epSubKey =
      selectedEp?.episode_number != null
        ? getSubKey("tv", item.id, selectedSeason, selectedEp.episode_number)
        : null;
    const suppressNativeSubtitles = epSubKey ? hasMongolSubtitle(epSubKey) : false;
    return getSourceUrl(
      playerSource,
      "tv",
      srcId.id,
      playerEp.season,
      playerEp.episode,
      {},
      playerAccentColor,
      playerSubLang,
      { suppressNativeSubtitles },
    );
  }, [
    isAnime,
    playerSource,
    anilistLoading,
    anilistSeasons,
    anilistData,
    item.id,
    selectedSeason,
    selectedEp,
    dubMode,
    srcId.id,
    playerEp,
    playerAccentColor,
    playerSubLang,
  ]);

  // ── Memoized current season episodes ──────────────────────────────────────
  // While episode group or AniList data is still loading, return [] to prevent
  // a flash of wrong TMDB episodes before the correct data arrives.
  const episodeGroupPending = useMemo(
    () => !!EPISODE_GROUP_IDS[Number(item.id)] && !episodeGroupData,
    [item.id, episodeGroupData],
  );
  const richMeta = useMemo(
    () => getCachedRichMediaMeta("tv", item.id, epTranslations),
    [item.id, epTranslations],
  );
  const displayTitle = useMemo(
    () =>
      (adminOverride?.customTitle || "").trim() ||
      pickPreferredMongolianText(
        adminOverride?.customTitle,
        cachedMeta?.title,
        richMeta?.title,
        title,
      ),
    [adminOverride?.customTitle, cachedMeta?.title, richMeta?.title, title],
  );
  const [epTranslationsLoaded, setEpTranslationsLoaded] = useState(false);
  const [geminiConfigTick, setGeminiConfigTick] = useState(0);

  useEffect(() => {
    const onGeminiChanged = () => setGeminiConfigTick((n) => n + 1);
    window.addEventListener("streambert:gemini-config-changed", onGeminiChanged);
    return () =>
      window.removeEventListener(
        "streambert:gemini-config-changed",
        onGeminiChanged,
      );
  }, []);

  useEffect(() => {
    let active = true;
    setEpTranslationsLoaded(false);
    setEpTranslations(getCachedEpisodeTranslations(item.id));
    fetchEpisodeTranslations(item.id)
      .then((map) => {
        if (active && map) setEpTranslations(map);
      })
      .finally(() => {
        if (active) setEpTranslationsLoaded(true);
      });
    const onUpdated = (e) => {
      if (!e?.detail?.tmdbId || Number(e.detail.tmdbId) === Number(item.id)) {
        setEpTranslations(
          e?.detail?.translations || getCachedEpisodeTranslations(item.id),
        );
      }
    };
    window.addEventListener("streambert:ep-meta-changed", onUpdated);
    return () => {
      active = false;
      window.removeEventListener("streambert:ep-meta-changed", onUpdated);
    };
  }, [item.id]);

  const rawSeasonEpisodes = useMemo(() => {
    if (episodeGroupPending) return [];
    const available =
      episodeGroupCurrentEpisodes ||
      getSeasonEpisodes(seasonData?.episodes);
    if (available?.length) return available;
    if (anilistLoading) return [];
    return [];
  }, [
    episodeGroupPending,
    anilistLoading,
    episodeGroupCurrentEpisodes,
    getSeasonEpisodes,
    seasonData,
  ]);

  // Automatically translate episode names & overviews for the viewed season into Mongolian
  const attemptedSeasonTransRef = useRef(new Set());
  useEffect(() => {
    if (
      !item.id ||
      !epTranslationsLoaded ||
      rawSeasonEpisodes.length === 0 ||
      !hasAnyGeminiKey()
    ) {
      return;
    }
    const attemptKey = `${item.id}_s${selectedSeason}_k${geminiConfigTick}`;
    if (attemptedSeasonTransRef.current.has(attemptKey)) return;

    const hasMissing = rawSeasonEpisodes.some((ep) => {
      const tr = epTranslations[`s${selectedSeason}e${ep.episode_number}`];
      if (tr?.manual) return false;
      const rawName = (ep.name || "").trim();
      const isGeneric = /^episode\s+\d+$/i.test(rawName) || /^\d+-р анги$/i.test(rawName);
      const validName =
        isTranslatedCyrillicValue(tr?.name) &&
        !(rawName && !isGeneric && tr?.name === `${ep.episode_number}-р анги`);
      const needsName = Boolean(rawName) && !validName;
      const needsOverview =
        Boolean((ep.overview || "").trim()) && !hasCyrillicText(tr?.overview);
      return needsName || needsOverview;
    });
    if (!hasMissing) return;

    attemptedSeasonTransRef.current.add(attemptKey);
    let cancelled = false;
    translateSeasonEpisodesWithGemini({
      tmdbId: item.id,
      seriesTitle: title,
      seasonNumber: selectedSeason,
      episodes: rawSeasonEpisodes,
    })
      .then((updatedMap) => {
        if (!cancelled && updatedMap) {
          setEpTranslations(updatedMap);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [
    item.id,
    selectedSeason,
    rawSeasonEpisodes,
    epTranslations,
    epTranslationsLoaded,
    geminiConfigTick,
    title,
  ]);

  const currentSeasonEpisodes = useMemo(
    () =>
      rawSeasonEpisodes.map((ep) => {
        const tr = epTranslations[`s${selectedSeason}e${ep.episode_number}`];
        const rawName = (ep.name || "").trim();
        const fallbackMnName = /^episode\s+\d+$/i.test(rawName)
          ? `${ep.episode_number}-р анги`
          : ep.name;
        if (!tr) {
          return rawName === fallbackMnName
            ? ep
            : { ...ep, name: fallbackMnName };
        }
        return {
          ...ep,
          name: tr.manual
            ? (tr.name || "").trim() || fallbackMnName
            : isTranslatedCyrillicValue(tr.name)
              ? tr.name
              : fallbackMnName,
          overview: tr.manual
            ? (tr.overview || "").trim() || ep.overview
            : hasCyrillicText(tr.overview)
              ? tr.overview
              : ep.overview,
        };
      }),
    [rawSeasonEpisodes, epTranslations, selectedSeason],
  );

  const visibleSeasonEpisodes = useMemo(
    () =>
      filterVisibleEpisodes(
        currentSeasonEpisodes,
        epTranslations,
        selectedSeason,
        { includeHidden: false },
      ),
    [currentSeasonEpisodes, epTranslations, selectedSeason],
  );

  const playableSeasonEpisodes = isAdmin
    ? currentSeasonEpisodes
    : visibleSeasonEpisodes;

  const epVisibilityStats = useMemo(
    () => ({
      total: currentSeasonEpisodes.length,
      visible: visibleSeasonEpisodes.length,
      hidden: Math.max(
        0,
        currentSeasonEpisodes.length - visibleSeasonEpisodes.length,
      ),
    }),
    [currentSeasonEpisodes.length, visibleSeasonEpisodes.length],
  );

  // Auto-select specific episode when navigating from "Continue Watching" / history / deep link.
  // Key includes item.id + targetEp so the ref resets whenever the target changes.
  useEffect(() => {
    const requestedEp = initialRequestedEpisode;
    if (!requestedEp || currentSeasonEpisodes.length === 0) return;
    if (!isAdmin && !epTranslationsLoaded) return;
    const key = `${item.id}_e${requestedEp}`;
    if (autoSelectKeyRef.current === key) return; // already handled this target
    const target = Number(requestedEp);
    const ep = currentSeasonEpisodes.find((e) => e.episode_number === target);
    if (ep) {
      if (!isAdmin && isEpisodeHidden(epTranslations, selectedSeason, ep.episode_number)) {
        autoSelectKeyRef.current = key;
        return;
      }
      autoSelectKeyRef.current = key;
      setSelectedEp(ep);
      if (hasWatchAccess && !restricted && !isUnreleased(ep.air_date)) {
        setPlaying(true);
        onHistory?.({
          ...d,
          media_type: "tv",
          season: selectedSeason,
          episode: ep.episode_number,
          episodeName: ep.name,
        });
      }
    }
  }, [
    item.id,
    initialRequestedEpisode,
    currentSeasonEpisodes,
    isAdmin,
    epTranslations,
    epTranslationsLoaded,
    selectedSeason,
    hasWatchAccess,
    restricted,
    d,
    onHistory,
  ]);

  // If a non-admin somehow has a hidden episode selected (e.g. after remote sync), clear it.
  useEffect(() => {
    if (isAdmin || !selectedEp) return;
    if (isEpisodeHidden(epTranslations, selectedSeason, selectedEp.episode_number)) {
      setPlaying(false);
      setSelectedEp(null);
    }
  }, [isAdmin, selectedEp, epTranslations, selectedSeason]);

  // ── Downloads lookup map: O(1) per episode instead of O(n) ───────────────
  const downloadsByEpisodeKey = useMemo(() => {
    const map = new Map();
    for (const dl of downloads || []) {
      if (
        dl.mediaType === "tv" &&
        (dl.tmdbId === item.id || dl.mediaId === item.id) &&
        (dl.status === "completed" ||
          dl.status === "local" ||
          dl.status === "downloading")
      ) {
        map.set(`s${dl.season}e${dl.episode}`, dl);
      }
    }
    return map;
  }, [downloads, item.id]);

  // Prefer AniList metadata for anime when available
  const displaySeasonCount = useMemo(
    () => (anilistLoading ? null : seasons.length || d.number_of_seasons || 0),
    [anilistLoading, seasons, d.number_of_seasons],
  );
  const displayEpisodeCount = useMemo(
    () =>
      anilistLoading
        ? null
        : useAnilistSeasons
          ? anilistSeasons.reduce((sum, s) => sum + (s.episodes || 0), 0)
          : d.number_of_episodes || 0,
    [anilistLoading, useAnilistSeasons, anilistSeasons, d.number_of_episodes],
  );

  const targetEpNum =
    selectedEp?.episode_number || currentSeasonEpisodes?.[0]?.episode_number || 1;
  const [subManifest, setSubManifest] = useState(() => getMongolSubsManifest());
  const [epSubFilter, setEpSubFilter] = useState("all");
  const [epSubCoverageMap, setEpSubCoverageMap] = useState({});
  const hasMnSub = useMemo(
    () =>
      hasEpisodeSubtitleInManifest(
        subManifest,
        item.id,
        selectedSeason,
        targetEpNum,
      ),
    [subManifest, item.id, selectedSeason, targetEpNum],
  );
  const targetSubKey = useMemo(
    () => getSubKey("tv", item.id, selectedSeason, targetEpNum),
    [item.id, selectedSeason, targetEpNum],
  );
  const targetSubCoverage = epSubCoverageMap[targetSubKey] || null;
  const [aiJobState, setAiJobState] = useState(() =>
    getAiSubtitleJobState({
      mediaType: "tv",
      tmdbId: item.id,
      season: selectedSeason,
      episode: targetEpNum,
    }),
  );
  const aiJobElapsedMs = useElapsedMs(
    Boolean(aiJobState?.running) && Number(aiJobState?.tmdbId) === Number(item.id),
    aiJobState?.startedAt,
    aiJobState?.finishedAt,
  );

  useEffect(() => {
    setEpSubFilter("all");
  }, [item.id, selectedSeason, isAdmin]);

  useEffect(() => {
    if (!isAdmin || !hasMnSub || !targetSubKey) return;
    let cancelled = false;
    loadMongolSubtitleText(targetSubKey)
      .then((txt) => {
        if (cancelled || !txt) return;
        const cov = analyzeSrtMongolianCoverage(txt);
        setEpSubCoverageMap((prev) => ({
          ...prev,
          [targetSubKey]: cov,
        }));
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [isAdmin, hasMnSub, targetSubKey, subManifest]);

  useEffect(() => {
    const refreshSub = () => {
      setSubManifest(getMongolSubsManifest());
      setAiJobState(
        getAiSubtitleJobState({
          mediaType: "tv",
          tmdbId: item.id,
          season: selectedSeason,
          episode: targetEpNum,
        }),
      );
    };
    const onAiDataUpdated = (e) => {
      const det = e?.detail;
      if (!det?.tmdbId || Number(det.tmdbId) === Number(item.id)) {
        setAdminOverride(getAdminItem("tv", item.id));
        setCachedMeta(getCachedMediaMetadata("tv", item.id));
        setEpTranslations(getCachedEpisodeTranslations(item.id));
        refreshSub();
      }
    };
    refreshSub();
    const unsub = subscribeAiSubtitleJob(refreshSub);
    window.addEventListener("streambert:mongol-subs-changed", refreshSub);
    window.addEventListener("streambert:mongol-subtitles-changed", refreshSub);
    window.addEventListener("streambert-ai-data-updated", onAiDataUpdated);
    return () => {
      unsub();
      window.removeEventListener("streambert:mongol-subs-changed", refreshSub);
      window.removeEventListener(
        "streambert:mongol-subtitles-changed",
        refreshSub,
      );
      window.removeEventListener("streambert-ai-data-updated", onAiDataUpdated);
    };
  }, [item.id, selectedSeason, targetEpNum]);

  const epSubtitleStats = useMemo(
    () =>
      getEpisodeSubtitleStats(currentSeasonEpisodes, {
        tmdbId: item.id,
        seasonNumber: selectedSeason,
        manifest: subManifest,
      }),
    [currentSeasonEpisodes, item.id, selectedSeason, subManifest],
  );

  const displayedSeasonEpisodes = useMemo(() => {
    if (!isAdmin) {
      return visibleSeasonEpisodes;
    }
    if (epSubFilter === "visible") {
      return visibleSeasonEpisodes;
    }
    if (epSubFilter === "hidden") {
      return currentSeasonEpisodes.filter((ep) =>
        isEpisodeHidden(epTranslations, selectedSeason, ep.episode_number),
      );
    }
    return filterEpisodesBySubtitleStatus(currentSeasonEpisodes, {
      tmdbId: item.id,
      seasonNumber: selectedSeason,
      manifest: subManifest,
      filter: epSubFilter,
      isAdmin,
    });
  }, [
    currentSeasonEpisodes,
    visibleSeasonEpisodes,
    epTranslations,
    item.id,
    selectedSeason,
    subManifest,
    epSubFilter,
    isAdmin,
  ]);

  // Automatically translate series overview & title into Mongolian when Gemini keys exist
  useEffect(() => {
    if (!item.id || anilistLoading) return;
    const currentMnTitle =
      (adminOverride?.customTitle || "").trim() ||
      pickPreferredMongolianText(
        adminOverride?.customTitle,
        cachedMeta?.title,
      );
    const currentMnOverview =
      (adminOverride?.customOverview || "").trim() ||
      pickPreferredMongolianText(
        adminOverride?.customOverview,
        cachedMeta?.overview,
      );
    const hasCustomTitle = Boolean((adminOverride?.customTitle || "").trim());
    const hasCustomOverview = Boolean(
      (adminOverride?.customOverview || "").trim(),
    );
    if (
      (hasCustomTitle || isTranslatedCyrillicValue(currentMnTitle)) &&
      (hasCustomOverview || hasCyrillicText(currentMnOverview))
    ) {
      return;
    }
    const rawOverview =
      (isAnime && anilistData?.description
        ? cleanAnilistDescription(anilistData.description)
        : details?.overview || d.overview) || "";
    const rawTitle =
      details?.name ||
      details?.title ||
      d.originalTitle ||
      d.name ||
      d.title ||
      "";
    if (!rawOverview && !rawTitle) return;

    let cancelled = false;
    ensureMediaMetadataTranslated({
      tmdbId: item.id,
      mediaType: "tv",
      title: rawTitle,
      overview: rawOverview,
      tmdbApiKey: apiKey,
    })
      .then((res) => {
        if (cancelled || !res) return;
        setCachedMeta((prev) =>
          prev?.title === res.title && prev?.overview === res.overview
            ? prev
            : res,
        );
        setAdminOverride(getAdminItem("tv", item.id));
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [
    item.id,
    anilistLoading,
    adminOverride?.customTitle,
    adminOverride?.customOverview,
    cachedMeta?.title,
    cachedMeta?.overview,
    isAnime,
    anilistData?.description,
    details?.overview,
    details?.name,
    details?.title,
    d.overview,
    d.originalTitle,
    d.name,
    d.title,
    apiKey,
  ]);

  const handleTranslateTvNow = useCallback(() => {
    if (!hasAnyGeminiKey()) {
      setShowAiKeyPanel(true);
      setAiStatusMsg(
        "⚠ Эхлээд Gemini API түлхүүрээ оруулаад 'Нэмэх & Хадгалах' дарна уу.",
      );
      return;
    }
    const rawOverview =
      (isAnime && anilistData?.description
        ? cleanAnilistDescription(anilistData.description)
        : details?.overview || d.overview) || "";
    const rawTitle =
      details?.name ||
      details?.title ||
      d.originalTitle ||
      d.name ||
      d.title ||
      "";

    setAiStatusMsg("");
    void startAiSubtitleJob({
      item: {
        ...d,
        id: item.id,
        media_type: "tv",
        title: rawTitle,
        name: rawTitle,
        overview: rawOverview,
      },
      mediaType: "tv",
      tmdbId: item.id,
      season: selectedSeason,
      episode: targetEpNum,
      title: rawTitle,
      overview: rawOverview,
      tmdbApiKey: apiKey,
      autoTranslateMeta: false,
      autoTranslateMainMeta: true,
      autoTranslateEpisodeMeta:
        Array.isArray(rawSeasonEpisodes) && rawSeasonEpisodes.length > 0
          ? {
              seasonNumber: selectedSeason,
              episodes: rawSeasonEpisodes,
            }
          : null,
      forceMeta: false,
      force: true,
      queueIfBusy: true,
      onMetadataTranslated: (meta) => {
        if (meta) {
          setCachedMeta(meta);
          setAdminOverride(getAdminItem("tv", item.id));
        }
      },
      onEpisodeMetaTranslated: (updatedMap) => {
        if (updatedMap) setEpTranslations(updatedMap);
      },
      onTargetComplete: () => {
        setSubManifest(getMongolSubsManifest());
      },
    })
      .then((res) => {
        setSubManifest(getMongolSubsManifest());
        if (res?.queued) {
          setAiStatusMsg(
            `🕒 S${selectedSeason}E${targetEpNum} ангийг дараалалд нэмлээ — одоо явж буй ажил дуусмагц автоматаар эхэлнэ.`,
          );
        } else if (res?.failedList?.length > 0 && res.completedCount === 0) {
          const subErr =
            res.failedList[0]?.error || "Эх хадмал олдсонгүй эсвэл алдаа гарлаа";
          setAiStatusMsg(
            `⚠ S${selectedSeason}E${targetEpNum} ангийн хадмал орсонгүй: ${subErr}`,
          );
        } else if (res?.completedCount > 0) {
          setAiStatusMsg(
            `✓ S${selectedSeason}E${targetEpNum} ангийн Монгол хадмал (.SRT) болон тайлбар амжилттай орчуулагдлаа!`,
          );
        }
      })
      .catch((err) => {
        if (!/зогсоо/i.test(String(err?.message || ""))) {
          setAiStatusMsg(
            `❌ Орчуулгын алдаа: ${err?.message || "Орчуулга амжилтгүй"}`,
          );
        }
      });
  }, [
    item.id,
    isAnime,
    anilistData?.description,
    details?.overview,
    details?.name,
    details?.title,
    d,
    apiKey,
    selectedSeason,
    targetEpNum,
    rawSeasonEpisodes,
  ]);

  const handleTranslateSingleEpisode = useCallback(
    (ep) => {
      const epNum = Number(ep?.episode_number);
      if (!epNum) return;
      if (!hasAnyGeminiKey()) {
        openAdminStudio("keys");
        setAiStatusMsg(
          "⚠ Эхлээд Gemini API түлхүүрээ оруулаад 'Нэмэх & Хадгалах' дарна уу.",
        );
        return;
      }

      const rawEp =
        rawSeasonEpisodes.find((e) => Number(e.episode_number) === epNum) || ep;
      const rawTitle =
        details?.name ||
        details?.title ||
        d.originalTitle ||
        d.name ||
        d.title ||
        "";
      const rawOverview =
        (isAnime && anilistData?.description
          ? cleanAnilistDescription(anilistData.description)
          : details?.overview || d.overview) || "";

      setAiStatusMsg("");
      void startAiSubtitleJob({
        item: {
          ...d,
          id: item.id,
          media_type: "tv",
          title: rawTitle,
          name: rawTitle,
          overview: rawOverview,
        },
        mediaType: "tv",
        tmdbId: item.id,
        season: selectedSeason,
        episode: epNum,
        title: rawTitle,
        overview: rawOverview,
        tmdbApiKey: apiKey,
        autoTranslateMeta: false,
        autoTranslateEpisodeMeta: {
          seasonNumber: selectedSeason,
          episodes: [rawEp],
        },
        forceMeta: false,
        force: true,
        queueIfBusy: true,
        onEpisodeMetaTranslated: (updatedMap) => {
          if (updatedMap) setEpTranslations(updatedMap);
        },
        onTargetComplete: () => {
          setSubManifest(getMongolSubsManifest());
        },
      })
        .then((res) => {
          setSubManifest(getMongolSubsManifest());
          if (res?.queued) {
            setAiStatusMsg(
              `🕒 S${selectedSeason}E${epNum} ангийг дараалалд нэмлээ — одоо явж буй орчуулга дуусмагц автоматаар эхэлнэ.`,
            );
          } else if (res?.failedList?.length > 0 && res.completedCount === 0) {
            setAiStatusMsg(
              `⚠ S${selectedSeason}E${epNum} нэр/тайлбар шинэчлэгдлээ, харин хадмал: ${res.failedList[0]?.error || "олдсонгүй"}`,
            );
          } else if (res?.completedCount > 0) {
            setAiStatusMsg(
              `✓ S${selectedSeason}E${epNum} ангийн нэр, тайлбар болон Монгол хадмал (.SRT) бэлэн боллоо!`,
            );
          }
        })
        .catch((err) => {
          if (!/зогсоо/i.test(String(err?.message || ""))) {
            setAiStatusMsg(
              `❌ S${selectedSeason}E${epNum} орчуулах үед алдаа: ${err?.message || "Амжилтгүй"}`,
            );
          }
        });
    },
    [
      item.id,
      selectedSeason,
      rawSeasonEpisodes,
      details?.name,
      details?.title,
      details?.overview,
      anilistData?.description,
      isAnime,
      d,
      apiKey,
      openAdminStudio,
    ],
  );

  const handleQuickAddTvToSite = useCallback(() => {
    const baseItem = {
      ...d,
      id: item.id,
      media_type: "tv",
      originalPosterPath: d.poster_path || null,
      originalBackdropPath: d.backdrop_path || null,
    };
    addOrUpdateAdminItem(baseItem, {
      categories:
        adminOverride?.categories?.length
          ? adminOverride.categories
          : guessDefaultAdminCategories(d, "tv"),
      isHero: Boolean(adminOverride?.isHero),
      customTitle: adminOverride?.customTitle || cachedMeta?.title || "",
      customOverview:
        adminOverride?.customOverview || cachedMeta?.overview || "",
      customVideoUrl: adminOverride?.customVideoUrl || "",
      posterPath: adminOverride?.poster_path || d.poster_path || "",
      backdropPath: adminOverride?.backdrop_path || d.backdrop_path || "",
    });
    setAdminOverride(getAdminItem("tv", item.id));
    enqueueMediaAutoTranslateJob({
      item: {
        ...baseItem,
        title: d.name || d.title || "",
        originalTitle: d.original_name || d.original_title || "",
      },
      tmdbId: item.id,
      mediaType: "tv",
      tmdbApiKey: apiKey,
      translateMetadata: true,
      translateSubtitles: true,
      localizePoster: false,
    });
    setAiStatusMsg(
      "✓ Энэ цуврал сайтад нэмэгдлээ — AI бүх нэр, тайлбар, жүжигчид, бүлэг/ангиуд & хадмалыг Монгол болгож байна!",
    );
  }, [d, item.id, adminOverride, cachedMeta, apiKey]);

  const displayOverview = useMemo(
    () =>
      (adminOverride?.customOverview || "").trim() ||
      pickPreferredMongolianText(
        adminOverride?.customOverview,
        cachedMeta?.overview,
        richMeta?.overview,
      ) ||
      (anilistLoading
        ? null
        : isAnime && anilistData?.description
          ? cleanAnilistDescription(anilistData.description)
          : d.overview),
    [
      adminOverride?.customOverview,
      cachedMeta?.overview,
      richMeta?.overview,
      anilistLoading,
      isAnime,
      anilistData?.description,
      d.overview,
    ],
  );
  const tvAdminQuickStats = useMemo(() => {
    const epMetaTranslated = rawSeasonEpisodes.filter((ep) => {
      const tr = epTranslations[`s${selectedSeason}e${ep.episode_number}`];
      return Boolean(
        tr?.manual ||
          isTranslatedCyrillicValue(tr?.name) ||
          hasCyrillicText(tr?.overview),
      );
    }).length;
    const epVideoCount = rawSeasonEpisodes.filter((ep) =>
      Boolean(
        getEpisodeCustomVideoUrl(
          epTranslations,
          selectedSeason,
          ep.episode_number,
        ),
      ),
    ).length;
    const topCast = (credits?.cast || []).slice(0, 20);
    const castTranslated = topCast.filter((p) =>
      Boolean((richMeta?.cast?.[String(p.id)]?.name || "").trim()),
    ).length;
    return {
      epMetaTranslated,
      epVideoCount,
      castTotal: topCast.length,
      castTranslated,
    };
  }, [
    rawSeasonEpisodes,
    epTranslations,
    selectedSeason,
    credits?.cast,
    richMeta?.cast,
  ]);
  const displayScore = useMemo(
    () =>
      anilistLoading
        ? null
        : isAnime && anilistData?.averageScore
          ? (anilistData.averageScore / 10).toFixed(1)
          : d.vote_average > 0
            ? d.vote_average.toFixed(1)
            : null,
    [anilistLoading, isAnime, anilistData?.averageScore, d.vote_average],
  );
  const displayGenres = useMemo(() => {
    const rawList = anilistLoading
      ? []
      : isAnime && anilistData?.genres?.length
        ? anilistData.genres.map((g, i) => ({ id: i, name: g }))
        : d.genres || [];
    return rawList.map((g) => ({
      ...g,
      name: translateGenreToMongolian(g.name || g, richMeta?.genres),
    }));
  }, [anilistLoading, isAnime, anilistData?.genres, d.genres, richMeta?.genres]);

  // ── Season watched helpers ─────────────────────────────────────────────────
  // Memoized map: seasonNum → "all" | "some" | "none"
  // Recomputed only when watched/seasons change, not on every render.
  const seasonWatchedMap = useMemo(() => {
    const map = {};
    for (const s of seasons) {
      const num = s.season_number;
      const count =
        num === selectedSeason
          ? currentSeasonEpisodes.length || s.episode_count || 0
          : s.episode_count || 0;
      if (!count) {
        map[num] = "none";
        continue;
      }
      let totalVisible = 0;
      let watchedCount = 0;
      for (let i = 1; i <= count; i++) {
        if (!isAdmin && isEpisodeHidden(epTranslations, num, i)) continue;
        totalVisible++;
        if (watched?.[`tv_${item.id}_s${num}e${i}`]) watchedCount++;
      }
      if (watchedCount === 0 || totalVisible === 0) {
        map[num] = "none";
      } else if (watchedCount === totalVisible) {
        map[num] = "all";
      } else {
        const pct = watchedCount / totalVisible;
        map[num] = pct < 0.375 ? "some25" : pct < 0.625 ? "some50" : "some75";
      }
    }
    return map;
  }, [seasons, selectedSeason, currentSeasonEpisodes, watched, item.id, isAdmin, epTranslations]);

  const isSeasonWatched = useCallback(
    (seasonNum) => seasonWatchedMap[seasonNum] === "all",
    [seasonWatchedMap],
  );

  const markSeasonWatched = useCallback(
    (seasonNum) => {
      const seasonInfo = seasons.find((s) => s.season_number === seasonNum);
      const episodes =
        seasonNum === selectedSeason ? currentSeasonEpisodes : null;
      const count = episodes?.length || seasonInfo?.episode_count || 0;
      for (let i = 1; i <= count; i++) {
        if (!isAdmin && isEpisodeHidden(epTranslations, seasonNum, i)) continue;
        if (episodes) {
          const ep = episodes.find((e) => e.episode_number === i);
          if (ep && isUnreleased(ep.air_date)) continue;
        }
        onMarkWatched?.(`tv_${item.id}_s${seasonNum}e${i}`);
      }
    },
    [
      seasons,
      selectedSeason,
      currentSeasonEpisodes,
      item.id,
      isAdmin,
      epTranslations,
      onMarkWatched,
    ],
  );

  const markSeasonUnwatched = useCallback(
    (seasonNum) => {
      const seasonInfo = seasons.find((s) => s.season_number === seasonNum);
      const episodes =
        seasonNum === selectedSeason ? currentSeasonEpisodes : null;
      const count = episodes?.length || seasonInfo?.episode_count || 0;
      for (let i = 1; i <= count; i++) {
        onMarkUnwatched?.(`tv_${item.id}_s${seasonNum}e${i}`);
      }
    },
    [seasons, selectedSeason, currentSeasonEpisodes, item.id, onMarkUnwatched],
  );

  const currentProgressKey = selectedEp
    ? `tv_${item.id}_s${selectedSeason}e${selectedEp.episode_number}`
    : null;
  const initialEpSavedTime = useMemo(
    () =>
      currentProgressKey
        ? getSavedPlaybackTimes(currentProgressKey).currentTime
        : 0,
    [currentProgressKey],
  );
  const lastSavedTimeRef = useRef({ key: "", sec: -1 });
  const recordPlaybackProgress = useCallback(
    (key, nextPct, ct, dur, { force = false } = {}) => {
      if (!key) return;
      if (Number.isFinite(nextPct) && nextPct >= 0) {
        saveProgressRef.current?.(key, Math.min(100, Math.round(nextPct)));
      }
      const sec = Math.floor(Number(ct) || 0);
      const total = Math.floor(Number(dur) || 0);
      if (
        sec > 0 &&
        (force ||
          lastSavedTimeRef.current.key !== key ||
          Math.abs(sec - lastSavedTimeRef.current.sec) >= 2)
      ) {
        lastSavedTimeRef.current = { key, sec };
        savePlaybackTimes(key, sec, total);
      }
      if (total > 30 && sec > 0) {
        const remaining = total - sec;
        if (
          !autoMarkedRef.current &&
          remaining <= watchedThreshold &&
          remaining >= 0
        ) {
          autoMarkedRef.current = true;
          onMarkWatchedRef.current?.(key);
        }
      }
    },
    [watchedThreshold],
  );

  // Check if currently-playing episode is already downloaded or downloading
  const currentEpDownload = selectedEp
    ? (downloadsByEpisodeKey.get(
        `s${selectedSeason}e${selectedEp.episode_number}`,
      ) ?? null)
    : null;

  // Reset auto-mark guard and autoplay when episode changes
  useEffect(() => {
    autoMarkedRef.current = false;
    lastKnownTimeRef.current = 0;
    seekBackCooldownRef.current = 0;
    durationRef.current = 0;
    localCountdownStartedRef.current = false;
    resetAutoplayRef.current?.();
  }, [currentProgressKey]);

  // Show loader instantly when playback starts
  useEffect(() => {
    if (playing) setWebviewLoading(true);
  }, [playing]);

  // Safety unhide for browser iframes whose third-party sub-resources delay window.onload
  useEffect(() => {
    if (
      isElectron ||
      !playing ||
      !webviewLoading ||
      isAsync ||
      (!playerDirectUrl && !usingCustomVideo)
    ) {
      return;
    }
    const timer = setTimeout(() => {
      setWebviewLoading(false);
    }, 3500);
    return () => clearTimeout(timer);
  }, [
    isElectron,
    playing,
    webviewLoading,
    isAsync,
    playerDirectUrl,
    usingCustomVideo,
  ]);

  // ── Webview memory cleanup ────────────────────────────────────────────────
  // useLayoutEffect fires synchronously BEFORE React mutates the DOM, so the
  // webview is still attached when we navigate it to about:blank.
  // This lets Chromium unload the streaming page.
  useLayoutEffect(() => {
    if (playing) return; // only act when playing stops
    const wv = webviewRef.current;
    if (wv) {
      try {
        wv.src = "about:blank";
      } catch {}
    }
  }, [playing]);

  // On unmount: signal main process to destroy the player WebContents and flush session cahce
  useEffect(() => {
    return () => {
      window.electron?.playerStopped?.();
    };
  }, []);

  // Attach webview load events so we know when the new source has painted.
  // Also poll for video duration so AniSkip markers appear without waiting for the 5s progress tick.
  useEffect(() => {
    if (!playing) return;
    const wv = webviewRef.current;
    if (!wv) return;
    const done = () => setWebviewLoading(false);
    wv.addEventListener?.("did-finish-load", done);
    wv.addEventListener?.("did-fail-load", done);
    wv.addEventListener?.("load", done);

    // Poll up to 30s for video duration (metadata may load after buffering starts).
    // Only needed for AniSkip markers on async (anime) sources.
    let attempts = 0;
    const pollDuration = !isAsync || !wv.executeJavaScript
      ? null
      : setInterval(async () => {
          if (durationRef.current > 0 || attempts++ > 30) {
            clearInterval(pollDuration);
            return;
          }
          try {
            const dur = await wv.executeJavaScript(
              `(() => { const v = document.querySelector('video'); return (v && v.duration > 0 && isFinite(v.duration)) ? v.duration : null; })()`,
            );
            if (dur) {
              durationRef.current = dur;
              // let markers re-render
              setSkipTimings((t) => (t ? { ...t } : t));
              clearInterval(pollDuration);
            }
          } catch {}
        }, 1000);

    return () => {
      wv.removeEventListener?.("did-finish-load", done);
      wv.removeEventListener?.("did-fail-load", done);
      wv.removeEventListener?.("load", done);
      if (pollDuration) clearInterval(pollDuration);
    };
  }, [playing, playerSource, isAsync, item.id, selectedEp?.episode_number]);

  // ── AniSkip: fetch timings when episode changes ───────────────────────────
  useEffect(() => {
    setSkipTimings(null);
    setSkipPrompt(null);
    if (introSkipMode === "off" || !isAsync || !isAnime) return;
    const anilistId = anilistData?.idMal;
    const epNum = selectedEp?.episode_number;
    if (!anilistId || !epNum) return;

    let cancelled = false;
    fetchAniSkipTimings(anilistId, epNum).then((timings) => {
      if (!cancelled) setSkipTimings(timings);
    });
    return () => {
      cancelled = true;
    };
  }, [
    anilistData?.idMal,
    selectedEp?.episode_number,
    playerSource,
    isAnime,
    introSkipMode,
  ]);

  // ── AniSkip: auto-skip or show manual prompt ─────────────────
  // ── AniSkip: manual skip handler ─────────────────────────────────────────
  const handleManualSkip = useCallback(async () => {
    if (!skipPrompt || !skipTimings?.[skipPrompt]) return;
    const rawEnd = skipTimings[skipPrompt].endTime;
    const endTime = Number(rawEnd);
    if (!Number.isFinite(endTime)) return;
    const wv = webviewRef.current;
    if (!wv) return;
    try {
      await wv.executeJavaScript(
        `(() => { const v = document.querySelector('video'); if (v) v.currentTime = ${endTime}; })()`,
      );
    } catch {}
    setSkipPrompt(null);
  }, [skipPrompt, skipTimings]);

  // Use webview before-input-event so Enter reaches main-ui before the webview
  // handles it (avoids the webview's Space/Enter play-pause intercepting it).
  useEffect(() => {
    if (!skipPrompt) return;
    const wv = webviewRef.current;
    if (!wv) return;
    const handler = (e) => {
      if (e.key === "Return" && e.type === "keyDown") {
        handleManualSkip();
      }
    };
    wv.addEventListener?.("before-input-event", handler);
    return () => wv.removeEventListener?.("before-input-event", handler);
  }, [skipPrompt, handleManualSkip]);

  // Unified progress/skip timing tick for HiAnime and other sources.
  // Skip detection runs every tick, progress is saved every 5th tick (5s).
  useEffect(() => {
    const aniSkipActive =
      introSkipMode !== "off" && playing && !!skipTimings && isAsync;

    if (!aniSkipActive) setSkipPrompt(null);
    if (!playing || !currentProgressKey || !isElectron) return;

    const TICK = aniSkipActive ? 1000 : 5000;
    let tickCount = 0;
    let interval = null;

    const timer = setTimeout(() => {
      interval = setInterval(async () => {
        try {
          const wv = webviewRef.current;
          if (!wv) return;

          let result;
          // When the pop-out window is open the main webview shows about:blank
          // -> query the pip window's webContents directly.
          if (
            pipWebContentsIdRef.current != null &&
            window.electron?.queryVideoProgress
          ) {
            result = await window.electron.queryVideoProgress(
              pipWebContentsIdRef.current,
            );
          } else if (progressViaFrames && window.electron?.queryVideoProgress) {
            result = await window.electron.queryVideoProgress(
              wv.getWebContentsId(),
            );
          } else {
            result = await wv.executeJavaScript(`
              (() => {
                const v = document.querySelector('video')
                if (!v || !v.duration || v.duration === Infinity || v.paused) return null
                // Re-attach seek tracker if video element was recreated (e.g. quality change)
                if (!v._seekTracked) {
                  v._seekTracked = true
                  v.addEventListener('seeked', () => {
                    v._lastUserSeek = Date.now()
                    v._lastUserSeekTo = v.currentTime
                  })
                }
                return {
                  currentTime: v.currentTime,
                  duration: v.duration,
                  recentUserSeek: v._lastUserSeek ? (Date.now() - v._lastUserSeek < 6000) : false,
                  lastUserSeekTo: v._lastUserSeekTo ?? null,
                }
              })()
            `);
          }

          // ── AniSkip logic: runs every tick (only when aniSkipActive) ────
          if (aniSkipActive && result?.currentTime != null) {
            const ct = result.currentTime;
            const { intro, outro } = skipTimings;
            const inIntro =
              intro && ct >= intro.startTime && ct < intro.endTime - 1;
            const inOutro =
              outro && ct >= outro.startTime && ct < outro.endTime - 1;
            const activeSegment = inIntro ? "intro" : inOutro ? "outro" : null;
            if (!activeSegment) {
              setSkipPrompt(null);
            } else if (introSkipMode === "auto") {
              setSkipPrompt(null);
              const endTime = Number(skipTimings[activeSegment].endTime);
              if (Number.isFinite(endTime)) {
                try {
                  await wv.executeJavaScript(
                    `(() => { const v = document.querySelector('video'); if (v) v.currentTime = ${endTime}; })()`,
                  );
                } catch {}
              }
            } else {
              setSkipPrompt(activeSegment);
            }
          }

          // ── Progress logic: every 5s regardless of tick rate ────────────
          tickCount++;
          if (aniSkipActive && tickCount % 5 !== 0) return;

          if (result && result.duration > 0) {
            durationRef.current = result.duration;
            const ct = result.currentTime;

            // ── Resolution-change reset detection ──────────────────────────
            // Videasy resets to 0 on quality change. We only seek back if:
            // - ct is near zero (≤5s)
            // - we were well into the video (>30s)
            // - the user did NOT manually seek in the last 6s
            const now = Date.now();
            if (
              !sourceSkipsResetGuard(playerSource) &&
              lastKnownTimeRef.current > 30 &&
              ct <= 5 &&
              !result.recentUserSeek
            ) {
              if (now > seekBackCooldownRef.current) {
                // First reset: seek back and start cooldown
                const seekTo = lastKnownTimeRef.current;
                seekBackCooldownRef.current = now + 8000;
                try {
                  await wv.executeJavaScript(`
                    (() => {
                      const v = document.querySelector('video')
                      if (v) v.currentTime = ${seekTo}
                    })()
                  `);
                } catch {}
              }
              // In both cases (first reset or cooldown): skip progress save with wrong position
              return;
            }

            // If user seeked, update ref to their chosen position immediately
            if (result.recentUserSeek && result.lastUserSeekTo !== null) {
              lastKnownTimeRef.current = result.lastUserSeekTo;
            } else {
              lastKnownTimeRef.current = ct;
            }
            const p = Math.floor((ct / result.duration) * 100);
            saveProgressRef.current(currentProgressKey, Math.min(p, 100));
            // Also persist actual seconds & duration so Continue Watching & Downloads show exact resume position
            savePlaybackTimes(currentProgressKey, ct, result.duration);

            // Auto-mark watched when remaining time ≤ threshold
            const remaining = result.duration - ct;
            if (
              !autoMarkedRef.current &&
              remaining <= watchedThreshold &&
              remaining >= 0
            ) {
              autoMarkedRef.current = true;
              onMarkWatchedRef.current?.(currentProgressKey);
            }

            // Autoplay trigger
            if (
              remaining <= watchedThreshold &&
              !localCountdownStartedRef.current
            ) {
              localCountdownStartedRef.current = true;
              setCountdownStartedRef.current?.(true);
              triggerAutoplayRef.current?.();
            }
          }
        } catch {}
      }, TICK);
    }, 3000);

    return () => {
      clearTimeout(timer);
      clearInterval(interval);
      setSkipPrompt(null);
    };
  }, [
    playing,
    skipTimings,
    playerSource,
    introSkipMode,
    currentProgressKey,
    watchedThreshold,
    progressViaFrames,
  ]);

  // ── Web browser iframe postMessage progress sync ─────────────────────────
  useEffect(() => {
    if (!playing || !currentProgressKey || isElectron || usingNativeHls) return;
    let knownDuration = selectedEp?.runtime ? selectedEp.runtime * 60 : 0;
    const handleMessage = (event) => {
      const parsed = parseIframePlayerMessage(event.data);
      if (!parsed) return;
      if (parsed.duration && parsed.duration > 30) {
        knownDuration = parsed.duration;
      }
      if (parsed.currentTime != null && parsed.currentTime > 0 && knownDuration > 30) {
        const nextPct = Math.min(100, Math.round((parsed.currentTime / knownDuration) * 100));
        recordPlaybackProgress(
          currentProgressKey,
          nextPct,
          parsed.currentTime,
          knownDuration,
          { force: parsed.paused === true },
        );
      }
    };
    window.addEventListener("message", handleMessage);
    return () => window.removeEventListener("message", handleMessage);
  }, [
    playing,
    currentProgressKey,
    usingNativeHls,
    selectedEp?.runtime,
    recordPlaybackProgress,
  ]);

  // Skip backward/forward by N seconds via webview JS injection
  const seekBy = useCallback(async (seconds) => {
    try {
      const wv = webviewRef.current;
      if (!wv) return;
      await wv.executeJavaScript(`
        (() => {
          const v = document.querySelector('video');
          if (v) v.currentTime = Math.max(0, Math.min(v.duration || 0, v.currentTime + ${seconds}));
        })()
      `);
    } catch {}
  }, []);

  useEffect(() => {
    const wv = webviewRef.current;
    if (!wv || !playing || !isAsync || !wv.executeJavaScript) return;

    const inject = () => {
      wv.executeJavaScript(INJECT_SKIP_CONTROLS).catch(() => {});
    };

    wv.addEventListener?.("dom-ready", inject);

    try {
      inject();
    } catch {}

    return () => {
      wv.removeEventListener?.("dom-ready", inject);
      try {
        wv.executeJavaScript(`
          (() => {
            const el = document.getElementById('__skip-ui');
            if (el) el.remove();
            window.__skipControlsInjected = false;
          })()
        `);
      } catch {}
    };
  }, [playing, playerSource]);

  // ── Controller support: play/pause, seek, volume, fullscreen ─────────────
  // Runs for any source (not just async ones) since it only needs a <video>
  // element inside the webview. Also lets the app-wide gamepad navigation
  // (App.jsx) know to stand down while a video is actually playing.
  // Only active while the "controller support" setting is on.
  const [gamepadEnabled, setGamepadEnabled] = useState(
    () => storage.get(STORAGE_KEYS.GAMEPAD_ENABLED) !== false, // default on
  );
  useEffect(() => {
    const handler = () =>
      setGamepadEnabled(storage.get(STORAGE_KEYS.GAMEPAD_ENABLED) !== false);
    window.addEventListener("streambert:gamepad-settings-changed", handler);
    return () =>
      window.removeEventListener(
        "streambert:gamepad-settings-changed",
        handler,
      );
  }, []);

  useEffect(() => {
    setPlayerGamepadActive(gamepadEnabled && playing);
    return () => setPlayerGamepadActive(false);
  }, [playing, gamepadEnabled]);

  useEffect(() => {
    const wv = webviewRef.current;
    if (!wv || !playing || !gamepadEnabled || !wv.executeJavaScript) return;

    const inject = () => {
      wv.executeJavaScript(GAMEPAD_PLAYER_SCRIPT).catch(() => {});
    };
    wv.addEventListener?.("dom-ready", inject);
    try {
      inject();
    } catch {}

    // Poll for a B-button "leave the player" request from the guest script.
    const exitPoll = setInterval(async () => {
      try {
        const requested = await wv.executeJavaScript(GAMEPAD_EXIT_CHECK_JS);
        if (requested) {
          wv.executeJavaScript(GAMEPAD_EXIT_RESET_JS).catch(() => {});
          setPlaying(false);
        }
      } catch {}
    }, 250);

    return () => {
      wv.removeEventListener?.("dom-ready", inject);
      clearInterval(exitPoll);
      try {
        wv.executeJavaScript(GAMEPAD_CLEANUP_JS);
      } catch {}
    };
    // playerSource: the webview is remounted when the UA mode changes
  }, [playing, gamepadEnabled, playerSource]);

  useEffect(() => {
    if (!authLoading && !hasWatchAccess && playing) {
      setPlaying(false);
    }
  }, [authLoading, hasWatchAccess, playing]);

  const handleToggleEpisodeVisibility = useCallback(
    async (ep) => {
      if (!isAdmin || !ep?.episode_number) return;
      const epNum = Number(ep.episode_number);
      const currentlyHidden = isEpisodeHidden(
        epTranslations,
        selectedSeason,
        epNum,
      );
      const nextVisible = currentlyHidden;
      const updated = await setEpisodeVisibility(
        item.id,
        selectedSeason,
        epNum,
        nextVisible,
      );
      setEpTranslations(updated);
      setAiStatusMsg(
        nextVisible
          ? `👁 S${selectedSeason}E${epNum} сайт дээр ил гарлаа!`
          : `🙈 S${selectedSeason}E${epNum} сайтаас нуугдлаа (зөвхөн админ харна)`,
      );
    },
    [isAdmin, item.id, selectedSeason, epTranslations],
  );

  const handleRevealAllHiddenInSeason = useCallback(async () => {
    if (!isAdmin) return;
    const hiddenEps = currentSeasonEpisodes.filter((ep) =>
      isEpisodeHidden(epTranslations, selectedSeason, ep.episode_number),
    );
    if (hiddenEps.length === 0) return;
    const updated = await setEpisodesVisibilityBatch(
      item.id,
      hiddenEps.map((ep) => ({
        season: selectedSeason,
        episode: ep.episode_number,
        visible: true,
      })),
    );
    setEpTranslations(updated);
    setAiStatusMsg(
      `👁 ${selectedSeason}-р бүлгийн нуусан ${hiddenEps.length} анги сайт дээр ил гарлаа!`,
    );
  }, [isAdmin, item.id, selectedSeason, currentSeasonEpisodes, epTranslations]);

  const playEpisode = useCallback(
    (ep) => {
      if (!ep) return;
      if (
        !isAdmin &&
        isEpisodeHidden(epTranslations, selectedSeason, ep.episode_number)
      ) {
        return;
      }
      setSelectedEp(ep);
      if (!hasWatchAccess) {
        setPlaying(false);
        if (isAnimePrivateContent) {
          if (!user) onOpenAuth?.("login");
          return;
        }
        onOpenVip?.(isSecretContent ? "secret" : "standard");
        return;
      }
      setM3u8Url(null);
      setInterceptedSubs([]);
      resolvedPlayerUrlRef.current = null;
      setResolvedPlayerUrl(null);
      resolvingUrlRef.current = false;
      setResolvingUrl(false);
      setResolveError(null);
      setPlaying(true);
      onHistory({
        ...d,
        media_type: "tv",
        season: selectedSeason,
        episode: ep.episode_number,
        episodeName: ep.name,
      });
      // d and selectedSeason are stable within a season view; onHistory is useCallback in App
    },
    [
      isAdmin,
      epTranslations,
      hasWatchAccess,
      isAnimePrivateContent,
      isSecretContent,
      user,
      onOpenAuth,
      onOpenVip,
      d,
      selectedSeason,
      onHistory,
    ],
  );

  const nextEp = useMemo(() => {
    if (!selectedEp || !playableSeasonEpisodes) return null;
    const idx = playableSeasonEpisodes.findIndex(
      (e) => e.episode_number === selectedEp.episode_number,
    );
    if (idx >= 0 && idx < playableSeasonEpisodes.length - 1) {
      const candidate = playableSeasonEpisodes[idx + 1];
      // Never autoplay an episode that has not aired yet
      return isUnreleased(candidate.air_date) ? null : candidate;
    }
    return null;
  }, [selectedEp, playableSeasonEpisodes]);

  const {
    autoplayCountdown,
    countdownStarted,
    setCountdownStarted,
    triggerAutoplay,
    cancelAutoplay,
    playNow,
    resetAutoplay,
  } = useAutoplay({ nextEp, playEpisode, restricted });

  useEffect(() => {
    resetAutoplayRef.current = resetAutoplay;
    triggerAutoplayRef.current = triggerAutoplay;
    setCountdownStartedRef.current = setCountdownStarted;
  }, [resetAutoplay, triggerAutoplay, setCountdownStarted]);

  useEffect(() => {
    localCountdownStartedRef.current = countdownStarted;
  }, [countdownStarted]);

  const autoplayNextLayout =
    storage.get(STORAGE_KEYS.AUTOPLAY_NEXT_LAYOUT) || "right";

  const handleSetDownloaderFolder = useCallback((folder) => {
    setDownloaderFolder(folder);
    storage.set("downloaderFolder", folder);
  }, []);

  // Electron <webview>: suppress built-in embed/HTML5 subtitles & sync live playback time
  // to MongolSubtitleOverlay across all nested frames.
  useEffect(() => {
    if (!isElectron || !playing || usingNativeHls || pipOpen) return;
    const wv = webviewRef.current;
    if (!wv) return;
    const shouldSuppress = Boolean(hasMnSub && mnSubEnabled);

    let cancelled = false;
    const applySubSuppression = () => {
      if (cancelled || !window.electron?.setWebviewNativeSubtitles) return;
      try {
        const wcId = wv.getWebContentsId?.();
        if (wcId != null) {
          window.electron
            .setWebviewNativeSubtitles(wcId, shouldSuppress)
            .catch(() => {});
        }
      } catch {}
    };

    applySubSuppression();
    wv.addEventListener?.("dom-ready", applySubSuppression);
    wv.addEventListener?.("did-frame-finish-load", applySubSuppression);
    const suppressTimer = shouldSuppress
      ? setInterval(applySubSuppression, 2000)
      : null;

    let syncTimer = null;
    if (hasMnSub && window.electron?.queryVideoPlayback) {
      let inflight = false;
      syncTimer = setInterval(async () => {
        if (cancelled || inflight) return;
        inflight = true;
        try {
          const wcId = wv.getWebContentsId?.();
          if (wcId != null) {
            const state = await window.electron.queryVideoPlayback(wcId);
            if (!cancelled && state && state.duration > 0) {
              setNativePlayback({
                active: true,
                currentTime: state.currentTime || 0,
                duration: state.duration,
                paused: Boolean(state.paused),
              });
            }
          }
        } catch {
        } finally {
          inflight = false;
        }
      }, 250);
    }

    return () => {
      cancelled = true;
      wv.removeEventListener?.("dom-ready", applySubSuppression);
      wv.removeEventListener?.("did-frame-finish-load", applySubSuppression);
      if (suppressTimer) clearInterval(suppressTimer);
      if (syncTimer) clearInterval(syncTimer);
      setNativePlayback(null);
    };
  }, [
    isElectron,
    playing,
    usingNativeHls,
    pipOpen,
    hasMnSub,
    mnSubEnabled,
    playerSource,
    selectedSeason,
    selectedEp?.episode_number,
  ]);

  // Intercept fullscreen requests from embedded Electron <webview> players
  // so .player-wrap--fullscreen keeps Mongolian subtitles above the guest frame.
  useEffect(() => {
    if (!playing) return;
    const enterH = window.electron?.onWebviewEnterFullscreen?.(() => {
      // requestFullscreen() is rejected when Electron is already in fullscreen -> use css overlay
      setPlayerFullscreen(true);
      document.documentElement.setAttribute("data-player-fullscreen", "1");
    });
    const leaveH = window.electron?.onWebviewLeaveFullscreen?.(() => {
      setPlayerFullscreen(false);
      document.documentElement.removeAttribute("data-player-fullscreen");
      if (document.fullscreenElement) document.exitFullscreen?.();
    });
    return () => {
      if (enterH) window.electron?.offWebviewEnterFullscreen?.(enterH);
      if (leaveH) window.electron?.offWebviewLeaveFullscreen?.(leaveH);
      // Clean up attribute if component unmounts while fullscreen
      document.documentElement.removeAttribute("data-player-fullscreen");
    };
  }, [playing, playerSource]);

  // ── PiP pop-out: navigate main webview away so only one stream is active ──
  useEffect(() => {
    if (!playing) return;
    const openH = window.electron?.onPipOpened?.(async () => {
      setPipOpen(true);
      pipWebContentsIdRef.current =
        (await window.electron.getPipWebContentsId?.()) ?? null;
    });
    const closeH = window.electron?.onPipClosed?.(() => {
      pipUrlRef.current = null;
      pipWebContentsIdRef.current = null;
      setPipOpen(false);
    });
    return () => {
      if (openH) window.electron?.offPipOpened?.(openH);
      if (closeH) window.electron?.offPipClosed?.(closeH);
    };
  }, [playing]);

  const effectiveYear =
    year ||
    (isAnime && anilistData?.startDate?.year
      ? String(anilistData.startDate.year)
      : "");
  const mediaName = selectedEp
    ? `${title}${effectiveYear ? ` (${effectiveYear})` : ""} S${String(selectedSeason).padStart(2, "0")} E${String(selectedEp.episode_number).padStart(2, "0")}`
    : title;

  const currentEpWatched = currentProgressKey
    ? !!watched?.[currentProgressKey]
    : false;

  return (
    <div className="fade-in">
      {loading && (
        <div className="loader">
          <div className="spinner" />
        </div>
      )}
      {!loading && (
        <>
          <div className="detail-hero">
            <div
              className="detail-bg"
              style={{
                backgroundImage: `url(${imgUrl(displayBackdropPath, "w1280")})`,
              }}
            />
            <div className="detail-gradient" />
            <div className="detail-content">
              <div className="detail-poster">
                {displayPosterPath ? (
                  <img
                    src={imgUrl(displayPosterPath)}
                    alt={title}
                    loading="lazy"
                  />
                ) : (
                  <div
                    style={{
                      width: "100%",
                      height: "100%",
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "center",
                      color: "var(--text3)",
                    }}
                  >
                    <TVIcon />
                  </div>
                )}
              </div>
              <div className="detail-info">
                <div className="detail-type">
                  {isAnime ? "Анимэ цуврал" : "Олон ангит цуврал"}
                </div>
                <div className="detail-title">{displayTitle}</div>
                {richMeta?.tagline && (
                  <div
                    style={{
                      fontSize: 13,
                      color: "var(--text2)",
                      fontStyle: "italic",
                      marginBottom: 8,
                    }}
                  >
                    «{richMeta.tagline}»
                  </div>
                )}
                <div className="genres">
                  {displayGenres.map((g) => (
                    <span key={g.id} className="genre-tag">
                      {g.name}
                    </span>
                  ))}
                </div>
                <div className="detail-meta">
                  {displayScore && (
                    <span className="detail-rating">
                      <StarIcon /> {displayScore}
                    </span>
                  )}
                  {year && <span>{year}</span>}
                  {displaySeasonCount > 0 && (
                    <span>{displaySeasonCount} Бүлэг</span>
                  )}
                  {displayEpisodeCount > 0 && (
                    <span>{displayEpisodeCount} Анги</span>
                  )}
                  {(richMeta?.status || status) && (
                    <span>{richMeta?.status || status}</span>
                  )}
                </div>
                {rating.cert && (
                  <div
                    className={`age-rating-pill${restricted ? " age-rating-pill--restricted" : ""}`}
                  >
                    {restricted ? (
                      <RatingLockIcon size={13} />
                    ) : (
                      <RatingShieldIcon size={13} />
                    )}
                    <span className="age-rating-pill-cert">{rating.cert}</span>
                    {restricted && (
                      <span className="age-rating-pill-label">
                        Таны насны хязгаарын тохиргоонд тохирохгүй
                      </span>
                    )}
                  </div>
                )}
                {displayOverview && (
                  <div className="detail-overview-wrap">
                    <p
                      className={`detail-overview${overviewExpanded ? " expanded" : ""}`}
                    >
                      {displayOverview}
                    </p>
                    {displayOverview.length > 140 && (
                      <button
                        type="button"
                        className="detail-overview-toggle"
                        onClick={() => setOverviewExpanded((v) => !v)}
                      >
                        {overviewExpanded ? "Хураангуй ▴" : "Дэлгэрэнгүй ▾"}
                      </button>
                    )}
                  </div>
                )}
                <div className="detail-actions">
                  {restricted ? (
                    <button
                      className="btn btn-primary btn-restricted"
                      disabled
                      title="Насны хязгаарлалттай"
                    >
                      🔒 Хязгаарлагдсан
                    </button>
                  ) : !hasWatchAccess ? (
                    isAnimePrivateContent ? (
                      <button
                        className="btn btn-secondary"
                        onClick={() => (user ? onBack?.() : onOpenAuth?.("login"))}
                      >
                        🔒 {user ? "Зөвхөн эрхтэй хэрэглэгчид" : "Нэвтэрч шалгах"}
                      </button>
                    ) : (
                      <button
                        className="btn btn-primary"
                        onClick={() =>
                          onOpenVip?.(isSecretContent ? "secret" : "standard")
                        }
                        style={
                          isSecretContent
                            ? {
                                background:
                                  "linear-gradient(135deg, #f43f5e 0%, #be123c 100%)",
                                border: "none",
                              }
                            : undefined
                        }
                      >
                        {isSecretContent
                          ? "🔥 Secret Эрхээр Үзэх"
                          : "👑 VIP Эрхээр Үзэх"}
                      </button>
                    )
                  ) : !isAdmin &&
                    !loadingSeason &&
                    currentSeasonEpisodes.length > 0 &&
                    playableSeasonEpisodes.length === 0 ? (
                    <button
                      className="btn btn-secondary"
                      disabled
                      title="Энэ бүлэгт одоогоор нээлттэй анги ороогүй байна"
                    >
                      ⏳ Тун удахгүй
                    </button>
                  ) : (
                    <button
                      className="btn btn-primary"
                      onClick={() => {
                        const ep =
                          (selectedEp &&
                          (isAdmin ||
                            !isEpisodeHidden(
                              epTranslations,
                              selectedSeason,
                              selectedEp.episode_number,
                            ))
                            ? selectedEp
                            : null) || playableSeasonEpisodes?.[0];
                        if (ep) playEpisode(ep);
                      }}
                    >
                      <PlayIcon /> {playing ? "Дахин эхлүүлэх" : "Тоглуулах"}
                    </button>
                  )}
                  {trailerKey &&
                    (restricted ? (
                      <button
                        className="btn btn-secondary btn-restricted"
                        disabled
                        title="Насны хязгаарлалттай"
                      >
                        🔒 Трейлер
                      </button>
                    ) : (
                      <button
                        className="btn btn-secondary"
                        onClick={() => setShowTrailer(true)}
                      >
                        <TrailerIcon /> Трейлер
                      </button>
                    ))}
                  <button
                    className="btn btn-secondary"
                    onClick={() => setShowCast(true)}
                  >
                    <CastIcon /> Жүжигчид
                  </button>
                  <button className="btn btn-secondary" onClick={onSave}>
                    {isSaved ? <BookmarkFillIcon /> : <BookmarkIcon />}
                    {isSaved ? "Хадгалсан" : "Хадгалах"}
                  </button>
                  {isAdmin && (
                    <>
                      {!adminOverride && (
                        <button
                          className="btn btn-primary"
                          onClick={handleQuickAddTvToSite}
                          style={{
                            background:
                              "linear-gradient(135deg, #10b981, #059669)",
                            border: "none",
                          }}
                          title="Энэ цувралыг 1 даралтаар сайтын жагсаалтад шууд нэмэх"
                        >
                          ➕ Сайтад шууд нэмэх
                        </button>
                      )}
                      <button
                        className="btn btn-secondary"
                        onClick={() =>
                          openAdminStudio("general", {
                            season: selectedSeason,
                            episode: targetEpNum,
                          })
                        }
                        style={{
                          background: adminOverride
                            ? "rgba(72,199,116,0.18)"
                            : "rgba(245,197,24,0.16)",
                          borderColor: adminOverride
                            ? "rgba(72,199,116,0.5)"
                            : "rgba(245,197,24,0.45)",
                          color: adminOverride ? "#6ee7b7" : "#fde047",
                        }}
                        title="Цувралыг сайтад нэмэх, ангилал, баннер, постер, бүх ангийн AI хадмал, видео линк тохируулах"
                      >
                        {adminOverride
                          ? "✓ Сайтад орсон (Админ засах)"
                          : "⚙️ Админ тохируулж нэмэх"}
                      </button>
                      <button
                        className="btn btn-secondary"
                        onClick={handleTranslateTvNow}
                        disabled={
                          (Boolean(aiJobState?.running) &&
                            Number(aiJobState?.tmdbId) === Number(item.id) &&
                            aiJobState?.mediaType === "tv" &&
                            (aiJobState?.season == null ||
                              Number(aiJobState?.season) === Number(selectedSeason)) &&
                            (aiJobState?.episode == null ||
                              Number(aiJobState?.episode) === Number(targetEpNum))) ||
                          Boolean(
                            Array.isArray(aiJobState?.queuedJobs) &&
                              aiJobState.queuedJobs.some(
                                (q) =>
                                  Number(q.tmdbId) === Number(item.id) &&
                                  q.mediaType === "tv" &&
                                  (q.season == null ||
                                    Number(q.season) === Number(selectedSeason)) &&
                                  (q.episode == null ||
                                    Number(q.episode) === Number(targetEpNum)),
                              ),
                          ) ||
                          translatingMeta
                        }
                        style={{
                          background: hasMnSub
                            ? targetSubCoverage?.isIncomplete
                              ? "rgba(245,158,11,0.18)"
                              : "rgba(70,211,105,0.16)"
                            : "rgba(96,165,250,0.16)",
                          borderColor: hasMnSub
                            ? targetSubCoverage?.isIncomplete
                              ? "rgba(245,158,11,0.55)"
                              : "rgba(70,211,105,0.45)"
                            : "rgba(96,165,250,0.45)",
                          color: hasMnSub
                            ? targetSubCoverage?.isIncomplete
                              ? "#fbbf24"
                              : "#6ee7b7"
                            : "#93c5fd",
                        }}
                        title="Энэ цувралын тайлбар болон сонгогдсон ангийн .SRT хадмалыг Gemini AI-аар монгол хэл рүү орчуулах"
                      >
                        {aiJobState?.running &&
                        Number(aiJobState?.tmdbId) === Number(item.id)
                          ? `⏳ ${getAiJobPercent(aiJobState)}% • ${aiJobState.startedAt ? `[${formatElapsedDuration(aiJobElapsedMs)}] ` : ""}${aiJobState.progress?.stage || `S${selectedSeason}E${targetEpNum}...`}`
                          : Array.isArray(aiJobState?.queuedJobs) &&
                              aiJobState.queuedJobs.some(
                                (q) =>
                                  Number(q.tmdbId) === Number(item.id) &&
                                  q.mediaType === "tv" &&
                                  (q.season == null ||
                                    Number(q.season) === Number(selectedSeason)) &&
                                  (q.episode == null ||
                                    Number(q.episode) === Number(targetEpNum)),
                              )
                            ? `🕒 S${selectedSeason}E${targetEpNum} дараалалд`
                            : translatingMeta
                              ? "⏳ Тайлбар орчуулж байна..."
                              : hasMnSub
                                ? targetSubCoverage?.isIncomplete
                                  ? `⚠️ Дутуу хадмал S${selectedSeason}E${targetEpNum} (Дахин орчуулах)`
                                  : `✓ МН Хадмал S${selectedSeason}E${targetEpNum} (Шинэчлэх)`
                                : `🤖 AI Хадмал & Тайлбар (S${selectedSeason}E${targetEpNum})`}
                      </button>
                      <button
                        className="btn btn-ghost"
                        onClick={() => setShowAiKeyPanel((v) => !v)}
                        title="Gemini AI API түлхүүрийн сан удирдах"
                        style={{
                          borderColor: showAiKeyPanel
                            ? "rgba(96,165,250,0.5)"
                            : undefined,
                        }}
                      >
                        🔑 AI Түлхүүр
                      </button>
                    </>
                  )}
                  <button className="btn btn-ghost" onClick={onBack}>
                    <BackIcon /> Буцах
                  </button>
                </div>
                {isAdmin && (
                  <AdminQuickStrip
                    mediaType="tv"
                    inCatalog={Boolean(adminOverride)}
                    isHidden={isCatalogItemHidden(adminOverride)}
                    onToggleVisibility={(nextHidden) => {
                      setAdminItemSiteVisibility("tv", item.id, !nextHidden);
                      setAdminOverride(getAdminItem("tv", item.id));
                      setAiStatusMsg(
                        nextHidden
                          ? "🙈 Энэ цуврал сайтаас нуугдлаа (зөвхөн админ харна)"
                          : "👁 Энэ цуврал сайт дээр шууд харагддаг боллоо!",
                      );
                    }}
                    hasMnTitle={Boolean(
                      (adminOverride?.customTitle || "").trim() ||
                        isTranslatedCyrillicValue(cachedMeta?.title) ||
                        isTranslatedCyrillicValue(richMeta?.title),
                    )}
                    hasMnOverview={Boolean(
                      (adminOverride?.customOverview || "").trim() ||
                        hasCyrillicText(cachedMeta?.overview) ||
                        hasCyrillicText(richMeta?.overview),
                    )}
                    hasMnSub={hasMnSub}
                    subCount={epSubtitleStats.withSub}
                    epTotal={epSubtitleStats.total}
                    epMetaTranslated={tvAdminQuickStats.epMetaTranslated}
                    epVideoCount={tvAdminQuickStats.epVideoCount}
                    hiddenEpCount={epVisibilityStats.hidden}
                    castTranslatedCount={tvAdminQuickStats.castTranslated}
                    castTotalCount={tvAdminQuickStats.castTotal}
                    hasCustomImages={Boolean(
                      adminOverride?.poster_path || adminOverride?.backdrop_path,
                    )}
                    onOpenTab={(tab) =>
                      openAdminStudio(tab, {
                        season: selectedSeason,
                        episode: targetEpNum,
                      })
                    }
                  />
                )}
                {isAdmin && adminOverride && isCatalogItemHidden(adminOverride) && (
                  <div
                    style={{
                      marginTop: 10,
                      padding: "9px 13px",
                      borderRadius: 9,
                      background: "rgba(245, 158, 11, 0.14)",
                      border: "1px solid rgba(245, 158, 11, 0.45)",
                      color: "#fde68a",
                      fontSize: 12.5,
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                      gap: 10,
                      flexWrap: "wrap",
                      maxWidth: 680,
                    }}
                  >
                    <span>
                      🙈 <b>Нуусан (Ноорог):</b> Энэ цуврал одоогоор энгийн хэрэглэгчдэд сайт дээр харагдахгүй байна.
                    </span>
                    <button
                      type="button"
                      className="btn btn-primary"
                      style={{
                        padding: "4px 11px",
                        fontSize: 11.5,
                        background: "linear-gradient(135deg, #10b981, #059669)",
                        border: "none",
                      }}
                      onClick={() => {
                        setAdminItemSiteVisibility("tv", item.id, true);
                        setAdminOverride(getAdminItem("tv", item.id));
                        setAiStatusMsg("👁 Энэ цуврал сайт дээр шууд харагддаг боллоо!");
                      }}
                    >
                      👁 Сайтад гаргах
                    </button>
                  </div>
                )}
                {isAdmin && targetSubCoverage?.isIncomplete && (
                  <div
                    style={{
                      marginTop: 10,
                      fontSize: 12.5,
                      color: "#fbbf24",
                      background: "rgba(120,53,15,0.35)",
                      border: "1px solid rgba(245,158,11,0.45)",
                      borderRadius: 8,
                      padding: "7px 12px",
                      maxWidth: 680,
                    }}
                  >
                    ⚠️ Бүлэг {selectedSeason} · Анги {targetEpNum} хадмал дутуу орчуулагдсан байна (
                    {targetSubCoverage.cyrillicCues}/{targetSubCoverage.totalCues} мөр монголоор, #
                    {targetSubCoverage.firstUntranslatedCue}-р мөрөөс эхлэн эх хэлээр үлдсэн). Дээрх товчоор дахин орчуулна уу.
                  </div>
                )}
                {isAdmin && (
                  <AiInlineJobStatusCard
                    job={aiJobState}
                    elapsedMs={aiJobElapsedMs}
                    tmdbId={item.id}
                    mediaType="tv"
                    queuedMatches={(aiJobState?.queuedJobs || []).filter(
                      (q) =>
                        Number(q.tmdbId) === Number(item.id) &&
                        q.mediaType === "tv",
                    )}
                    style={{ maxWidth: 680 }}
                  />
                )}
                {isAdmin && aiStatusMsg && (
                  <div
                    style={{
                      marginTop: 10,
                      fontSize: 12.5,
                      color: String(aiStatusMsg || "").startsWith("❌")
                        ? "#fca5a5"
                        : "#93c5fd",
                      background: "rgba(15,23,42,0.75)",
                      border: "1px solid rgba(96,165,250,0.3)",
                      borderRadius: 8,
                      padding: "7px 12px",
                      maxWidth: 680,
                    }}
                  >
                    {aiStatusMsg}
                  </div>
                )}
                {isAdmin && showAiKeyPanel && (
                  <div style={{ marginTop: 12, maxWidth: 740 }}>
                    <GeminiKeyManagerPanel
                      compact
                      onShowToast={(msg) => setAiStatusMsg(msg)}
                    />
                  </div>
                )}
                {isAdmin && showAdminEditModal && (
                  <AdminQuickManageModal
                    item={{ ...d, id: item.id, media_type: "tv" }}
                    mediaType="tv"
                    apiKey={apiKey}
                    initialSeason={adminSubTarget.season ?? selectedSeason}
                    initialEpisode={adminSubTarget.episode ?? targetEpNum}
                    initialTab={adminModalTab}
                    initialFocusEpisode={adminFocusEp}
                    tmdbDetails={d}
                    credits={credits}
                    onClose={() => setShowAdminEditModal(false)}
                    onSaved={() => {
                      setAdminOverride(getAdminItem("tv", item.id));
                      setCachedMeta(getCachedMediaMetadata("tv", item.id));
                      setEpTranslations(getCachedEpisodeTranslations(item.id));
                      setSubManifest(getMongolSubsManifest());
                    }}
                    onShowToast={(msg) => setAiStatusMsg(msg)}
                  />
                )}
              </div>
            </div>
          </div>

          {!hasWatchAccess && !restricted && (
            <div className="section">
              <div
                className={`vip-player-gate${isSecretContent ? " vip-player-gate--secret" : ""}`}
              >
                <div className="vip-player-gate-icon">
                  {isAnimePrivateContent ? "🔒" : isSecretContent ? "🔥" : "👑"}
                </div>
                <div className="vip-player-gate-title">
                  {isAnimePrivateContent
                    ? "Хандах эрх шаардлагатай"
                    : selectedEp
                      ? `${selectedSeason}-р бүлэг · ${selectedEp.episode_number}-р анги — ${
                          isSecretContent
                            ? "Secret (18+) Эрх Шаардлагатай"
                            : "VIP Эрх Шаардлагатай"
                        }`
                      : isSecretContent
                        ? "Secret (18+) Эрхтэй Хэрэглэгчид Үзэх Боломжтой"
                        : "VIP Эрхтэй Хэрэглэгчид Үзэх Боломжтой"}
                </div>
                <div className="vip-player-gate-desc">
                  {isAnimePrivateContent
                    ? "Энэ контентыг зөвхөн админаас тусгай эрх олгосон хэрэглэгчид үзэх боломжтой."
                    : isSecretContent
                      ? isHentaiOnlyMode()
                        ? "Бүх Хентай (18+) цувралуудыг өндөр чанартай, монгол хадмалтайгаар шууд үзэхийн тулд Secret багц идэвхжүүлнэ үү."
                        : isVip
                          ? "18+ Порн болон Хентай контентуудыг үзэхийн тулд тусдаа Secret багц шаардлагатай (Энгийн VIP багцад багтахгүй)."
                          : "18+ Порн болон Хентай контентуудыг өндөр чанартай, монгол хадмалтайгаар шууд үзэхийн тулд Secret багц идэвхжүүлнэ үү."
                      : "Олон ангит драма болон кинонуудыг өндөр чанартай, монгол хадмалтайгаар шууд үзэхийн тулд VIP эрх идэвхжүүлнэ үү."}
                </div>
                <div className="vip-player-gate-actions">
                  {!isAnimePrivateContent ? (
                    <button
                      className="btn btn-primary"
                      onClick={() =>
                        onOpenVip?.(isSecretContent ? "secret" : "standard")
                      }
                      style={
                        isSecretContent
                          ? {
                              background:
                                "linear-gradient(135deg, #f43f5e 0%, #be123c 100%)",
                              border: "none",
                            }
                          : undefined
                      }
                    >
                      {isSecretContent ? "🔥 Secret Багц Авах" : "👑 VIP Эрх Авах"}
                    </button>
                  ) : (
                    <button
                      className="btn btn-secondary"
                      onClick={() => onBack?.()}
                    >
                      Нүүр хуудас руу буцах
                    </button>
                  )}
                  {!user && (
                    <button
                      className="btn btn-secondary"
                      onClick={() => onOpenAuth?.("login")}
                    >
                      Нэвтрэх / Бүртгүүлэх
                    </button>
                  )}
                </div>
              </div>
            </div>
          )}

          {hasWatchAccess && playing && selectedEp && (() => {
            const curEpIdx = playableSeasonEpisodes.findIndex(
              (e) => e.episode_number === selectedEp.episode_number,
            );
            const prevPlayableEp =
              curEpIdx > 0 ? playableSeasonEpisodes[curEpIdx - 1] : null;
            const nextPlayableEp =
              curEpIdx >= 0 && curEpIdx < playableSeasonEpisodes.length - 1
                ? playableSeasonEpisodes[curEpIdx + 1]
                : null;
            const hasEpNav = Boolean(prevPlayableEp || nextPlayableEp);
            return (
            <div className="section player-section">
              <div className="player-shell">
                <div className="player-now-bar">
                  <div className="player-now-meta">
                    <span className="tag tag-red">
                      {selectedSeason}-р бүлэг · {selectedEp.episode_number}-р анги
                    </span>
                    <span className="player-now-title" title={selectedEp.name}>
                      {selectedEp.name}
                    </span>
                    {isAdmin &&
                      isEpisodeHidden(
                        epTranslations,
                        selectedSeason,
                        selectedEp.episode_number,
                      ) && (
                        <>
                          <span
                            className="ep-vis-badge"
                            onClick={() => handleToggleEpisodeVisibility(selectedEp)}
                            title="Энэ анги энгийн хэрэглэгчдээс нуугдсан байна — дарж ил болгох"
                          >
                            🙈 Нуусан анги
                          </span>
                          <button
                            type="button"
                            className="btn btn-secondary"
                            style={{
                              padding: "3px 9px",
                              fontSize: 11.5,
                              borderColor: "rgba(16, 185, 129, 0.55)",
                              color: "#6ee7b7",
                            }}
                            onClick={() => handleToggleEpisodeVisibility(selectedEp)}
                          >
                            👁 Ил гаргах
                          </button>
                        </>
                      )}
                  </div>
                  <div className="player-now-actions">
                    {hasEpNav && (
                      <div className="player-ep-nav" role="group" aria-label="Анги шилжүүлэх">
                        <button
                          type="button"
                          className="player-ep-nav-btn"
                          disabled={!prevPlayableEp || isUnreleased(prevPlayableEp.air_date)}
                          onClick={() => prevPlayableEp && playEpisode(prevPlayableEp)}
                          title={prevPlayableEp ? `Өмнөх анги (${prevPlayableEp.episode_number}-р анги)` : "Өмнөх анги алга"}
                          aria-label="Өмнөх анги"
                        >
                          <ChevronLeftIcon size={16} />
                        </button>
                        <button
                          type="button"
                          className="player-ep-nav-btn"
                          disabled={!nextPlayableEp || isUnreleased(nextPlayableEp.air_date)}
                          onClick={() => nextPlayableEp && playEpisode(nextPlayableEp)}
                          title={nextPlayableEp ? `Дараагийн анги (${nextPlayableEp.episode_number}-р анги)` : "Дараагийн анги алга"}
                          aria-label="Дараагийн анги"
                        >
                          <ChevronRightIcon size={16} />
                        </button>
                      </div>
                    )}
                    {currentEpWatched ? (
                      <button
                        className="btn btn-ghost watched-btn player-watched-toggle"
                        onClick={() => onMarkUnwatched?.(currentProgressKey)}
                      >
                        <WatchedIcon size={14} /> <span>Үзсэн</span>
                      </button>
                    ) : (
                      <button
                        className="btn btn-ghost player-watched-toggle"
                        onClick={() => onMarkWatched?.(currentProgressKey)}
                      >
                        ✓ <span className="player-watched-label-full">Үзсэнээр тэмдэглэх</span>
                        <span className="player-watched-label-short">Үзсэн</span>
                      </button>
                    )}
                  </div>
                </div>
              <WebAdBlockBanner
                isElectron={isElectron}
                usingNativeHls={usingNativeHls}
                sandboxActive={Boolean(iframeSandbox)}
                onDisableSandbox={disableSandboxQuick}
                onOpenGuide={() => {
                  setShowSourceMenu(false);
                  setShowBlockedModal(true);
                }}
              />
              <div className="player-stage">
                <div ref={setSubDockEl} className="mn-sub-top-dock-host" />
                <div
                  className={`player-wrap${playerFullscreen ? " player-wrap--fullscreen" : ""}`}
                  ref={playerWrapRef}
                >
                {/* Universal source-loading overlay, shown instantly on every source/episode switch */}
                {webviewLoading && !resolveError && !usingNativeHls && (
                  <div
                    style={{
                      position: "absolute",
                      inset: 0,
                      zIndex: 10,
                      display: "flex",
                      flexDirection: "column",
                      alignItems: "center",
                      justifyContent: "center",
                      background: "rgba(0,0,0,0.92)",
                      gap: 14,
                      borderRadius: "inherit",
                    }}
                  >
                    {sourceIsAsync(playerSource) ? (
                      <HiAnimeLoader
                        what="episode"
                        playerStarting={!resolvingUrl && !!resolvedPlayerUrl}
                      />
                    ) : (
                      <>
                        <div className="spinner" />
                        <span style={{ fontSize: 14, color: "var(--text2)" }}>
                          {`${PLAYER_SOURCES.find((s) => s.id === playerSource)?.label ?? "Сервер"} ачааллаж байна…`}
                        </span>
                        <SlowServerHint
                          loading={webviewLoading}
                          sourceLabel={getPlayerSourceLabel(playerSource)}
                          onSwitchNext={() => {
                            const next = getNextNonAsyncSource(playerSource, {
                              excludeMovieOnly: true,
                            });
                            if (next && next !== playerSource) {
                              applyPlayerSourceChange(next);
                            }
                          }}
                        />
                      </>
                    )}
                  </div>
                )}
                {/* error if lookup failed */}
                {isAsync && resolveError && !resolvingUrl && (
                  <div
                    style={{
                      position: "absolute",
                      inset: 0,
                      zIndex: 10,
                      display: "flex",
                      flexDirection: "column",
                      alignItems: "center",
                      justifyContent: "center",
                      background: "rgba(0,0,0,0.85)",
                      gap: 10,
                      borderRadius: "inherit",
                    }}
                  >
                    <span style={{ fontSize: 28 }}>⚠️</span>
                    <span style={{ fontSize: 14, color: "var(--text2)" }}>
                      HiAnime дээр энэ анги олдсонгүй
                    </span>
                    <span style={{ fontSize: 12, color: "var(--text3)" }}>
                      {resolveError}
                    </span>
                    <span style={{ fontSize: 12, color: "var(--text3)" }}>
                      Өөр тоглуулагч эх сурвалж эсвэл sub/dub горим сольж үзнэ үү.
                    </span>
                  </div>
                )}
                {/* ID conversion failed (sources that need an IMDb / Kinopoisk ID) */}
                {srcId.error && (
                  <div
                    style={{
                      position: "absolute",
                      inset: 0,
                      zIndex: 11,
                      display: "flex",
                      flexDirection: "column",
                      alignItems: "center",
                      justifyContent: "center",
                      background: "rgba(0,0,0,0.85)",
                      gap: 10,
                      borderRadius: "inherit",
                    }}
                  >
                    <span style={{ fontSize: 28 }}>⚠️</span>
                    <span style={{ fontSize: 14, color: "var(--text2)" }}>
                      Энэ цувралын {srcId.idLabel} таних дугаарыг олж чадсангүй
                    </span>
                    <span style={{ fontSize: 12, color: "var(--text3)" }}>
                      {srcId.error}. Өөр эх сурвалж сонгоно уу.
                    </span>
                  </div>
                )}
                {/* Pop-out active: main stream paused, pop-out has real player */}
                {pipOpen && (
                  <div
                    style={{
                      position: "absolute",
                      inset: 0,
                      zIndex: 20,
                      display: "flex",
                      flexDirection: "column",
                      alignItems: "center",
                      justifyContent: "center",
                      background: "rgba(0,0,0,0.92)",
                      gap: 16,
                      borderRadius: "inherit",
                    }}
                  >
                    <PopOutIcon size={36} />
                    <span
                      style={{
                        fontSize: 15,
                        color: "var(--text1)",
                        fontWeight: 600,
                      }}
                    >
                      Тусдаа цонхоор тоглуулж байна
                    </span>
                    <span
                      style={{
                        fontSize: 12,
                        color: "var(--text2)",
                        textAlign: "center",
                        maxWidth: 260,
                      }}
                    >
                      Жижиг цонхыг хаахад тоглуулагч энд дахин ачааллагдана.
                    </span>
                    <button
                      className="player-overlay-btn"
                      onClick={() => window.electron?.closePipWindow?.()}
                      style={{ marginTop: 4 }}
                    >
                      Жижиг цонхыг хааж буцах
                    </button>
                  </div>
                )}
                {autoplayCountdown !== null && (
                  <div
                    className={`autoplay-next-overlay${autoplayNextLayout === "left" ? " autoplay-next-overlay--left" : ""}`}
                  >
                    <div
                      className={`autoplay-next-panel${autoplayNextLayout === "left" ? " autoplay-next-panel--left" : ""}`}
                    >
                      <div className="autoplay-next-kicker">
                        Дараагийн анги
                      </div>

                      {/* Cover Still */}
                      <div className="autoplay-next-thumb">
                        {nextEp?.still_path ? (
                          <img
                            src={imgUrl(nextEp.still_path, "w300")}
                            alt={nextEp?.name}
                          />
                        ) : (
                          <span className="autoplay-next-thumb-fallback">
                            <PlayIcon />
                          </span>
                        )}
                      </div>

                      {/* Episode Meta */}
                      <div className="autoplay-next-meta">
                        {selectedSeason}-р бүлэг · {nextEp?.episode_number}-р анги
                      </div>
                      <div className="autoplay-next-title">
                        {nextEp?.name}
                      </div>

                      {/* Countdown */}
                      {autoplayCountdown > 0 ? (
                        <div className="autoplay-next-countdown">
                          <span>{autoplayCountdown}</span> секундын дараа эхэлнэ...
                        </div>
                      ) : (
                        <div className="autoplay-next-countdown-spacer" />
                      )}

                      {/* Buttons */}
                      <div className="autoplay-next-actions">
                        <button
                          className="btn btn-primary"
                          onClick={playNow}
                        >
                          Шууд тоглуулах
                        </button>
                        <button
                          className="btn btn-ghost"
                          onClick={cancelAutoplay}
                        >
                          Болих
                        </button>
                      </div>
                    </div>
                  </div>
                )}
                {usingNativeHls ? (
                  <NativeHlsPlayer
                    key={customVideoUrl}
                    src={customVideoUrl}
                    poster={imgUrl(displayBackdropPath || displayPosterPath, "w1280")}
                    initialPct={progress[currentProgressKey] || 0}
                    initialTime={initialEpSavedTime}
                    subKey={`tv_${item.id}_s${selectedSeason}e${selectedEp.episode_number}`}
                    subEnabled={Boolean(hasMnSub && mnSubEnabled)}
                    suppressNativeSubtitles={hasMnSub && mnSubEnabled}
                    playerWrapRef={playerWrapRef}
                    setPlayerFullscreen={setPlayerFullscreen}
                    onProgress={(nextPct, ct, dur, opts) =>
                      recordPlaybackProgress(currentProgressKey, nextPct, ct, dur, opts)
                    }
                    onEnded={() => onMarkWatchedRef.current?.(currentProgressKey)}
                    onPlaybackSync={setNativePlayback}
                    onReady={() => setWebviewLoading(false)}
                    onFallbackToServer={() => {
                      setUseCustomStream(false);
                      setNativePlayback(null);
                    }}
                  />
                ) : isElectron ? (
                  <webview
                    ref={webviewRef}
                    key={
                      sourceUsesCleanUa(playerSource) ? "ua-clean" : "ua-default"
                    }
                    useragent={
                      sourceUsesCleanUa(playerSource)
                        ? CLEAN_USER_AGENT
                        : undefined
                    }
                    src={
                      pipOpen
                        ? "about:blank"
                        : usingCustomVideo
                          ? customVideoUrl
                          : isAsync
                            ? resolvedPlayerUrl || "about:blank"
                            : playerDirectUrl || "about:blank"
                    }
                    partition="persist:player"
                    allowpopups="false"
                    style={{
                      position: "absolute",
                      inset: 0,
                      width: "100%",
                      height: "100%",
                      border: "none",
                      outline: "none",
                      boxShadow: "none",
                      background: "black",
                      visibility:
                        webviewLoading ||
                        (isAsync && !resolvedPlayerUrl && !usingCustomVideo)
                          ? "hidden"
                          : "visible",
                    }}
                    tabIndex={-1}
                  />
                ) : (
                  <iframe
                    ref={webviewRef}
                    key={`${playerSource}-${usingCustomVideo ? `custom-${customVideoUrl}` : "src"}-${iframeSandbox ? "sb" : "nosb"}`}
                    src={
                      pipOpen
                        ? "about:blank"
                        : usingCustomVideo
                          ? customVideoUrl
                          : isAsync
                            ? resolvedPlayerUrl || "about:blank"
                            : playerDirectUrl || "about:blank"
                    }
                    sandbox={iframeSandbox}
                    allow="autoplay; fullscreen; picture-in-picture; encrypted-media"
                    allowFullScreen
                    referrerPolicy="strict-origin-when-cross-origin"
                    style={{
                      position: "absolute",
                      inset: 0,
                      width: "100%",
                      height: "100%",
                      border: "none",
                      outline: "none",
                      boxShadow: "none",
                      background: "black",
                      visibility:
                        webviewLoading ||
                        (isAsync && !resolvedPlayerUrl && !usingCustomVideo)
                          ? "hidden"
                          : "visible",
                    }}
                    tabIndex={-1}
                    onLoad={(e) => {
                      const loadedSrc = e.currentTarget?.getAttribute("src") || "";
                      if (loadedSrc && loadedSrc !== "about:blank") {
                        setWebviewLoading(false);
                      }
                    }}
                  />
                )}
                <MongolSubtitleOverlay
                  subKey={`tv_${item.id}_s${selectedSeason}e${selectedEp.episode_number}`}
                  webviewLoading={usingNativeHls ? false : webviewLoading}
                  iframeRef={webviewRef}
                  playerWrapRef={playerWrapRef}
                  toolbarPortalEl={subDockEl}
                  playerFullscreen={playerFullscreen}
                  setPlayerFullscreen={setPlayerFullscreen}
                  mediaTitle={displayTitle}
                  mediaOverview={
                    epTranslations[`s${selectedSeason}e${selectedEp.episode_number}`]
                      ?.overview || displayOverview
                  }
                  episodeLabel={`Бүлэг ${selectedSeason} · Анги ${selectedEp.episode_number}`}
                  year={year}
                  rating={displayScore}
                  genres={displayGenres.map((g) => g.name || g).slice(0, 3)}
                  nativePlayback={nativePlayback}
                  playerSource={playerSource}
                  sourceLabel={
                    usingCustomVideo && !usingNativeHls
                      ? "Өөрийн embed"
                      : getPlayerSourceLabel(playerSource)
                  }
                  isForeignDub={sourceIsForeignDub(playerSource)}
                  supportsAutoSync={
                    !isElectron && sourceSupportsPostMessageSync(playerSource)
                  }
                  supportsNativeSubControl={
                    isElectron ||
                    usingNativeHls ||
                    sourceSupportsNativeSubControl(playerSource)
                  }
                  syncTargetLabel={getPlayerSourceLabel(syncPreferredSource)}
                  onSubEnabledChange={setMnSubEnabled}
                  isAdmin={isAdmin}
                  originalLang={
                    details?.original_language ||
                    item?.original_language ||
                    (isAnime ? "ja" : "")
                  }
                  dubMode={
                    isAsync || (isAnime && sourceSupportsAnime(playerSource))
                      ? dubMode
                      : "sub"
                  }
                  onSwitchToSyncSource={
                    playerSource !== syncPreferredSource
                      ? () =>
                          applyPlayerSourceChange(syncPreferredSource, {
                            persist: true,
                            clearFailover: true,
                          })
                      : null
                  }
                />
                <PlayerFullscreenCornerControls
                  playerFullscreen={playerFullscreen}
                  setPlayerFullscreen={setPlayerFullscreen}
                  playerWrapRef={playerWrapRef}
                  hidden={usingNativeHls || webviewLoading || pipOpen}
                />
                {isElectron && (
                  <button
                    className="player-overlay-btn"
                    onClick={() =>
                      currentEpDownload
                        ? onGoToDownloads?.(currentEpDownload.id)
                        : (setShowSourceMenu(false), setShowDownload(true))
                    }
                    title={
                      currentEpDownload
                        ? currentEpDownload.status === "downloading"
                          ? "Downloading… - view in Downloads"
                          : "Already downloaded - view in Downloads"
                        : "Download"
                    }
                  >
                    {currentEpDownload ? (
                      <span
                        className="player-downloaded-icon"
                        style={{
                          color:
                            currentEpDownload.status === "downloading"
                              ? "var(--red)"
                              : "#4caf50",
                        }}
                      >
                        {currentEpDownload.status === "downloading" ? "↓" : "✓"}
                      </span>
                    ) : (
                      <DownloadIcon />
                    )}
                    {!currentEpDownload && m3u8Url && (
                      <span className="player-overlay-dot" />
                    )}
                    {!supportsProgress && (
                      <span
                        className="player-no-progress-hint"
                        title="No automatic progress tracking for this source"
                      >
                        ⚠ no tracking
                      </span>
                    )}
                  </button>
                )}

                {/* Skip controls are injected directly into the webview DOM*/}

                {/* AniSkip manual prompt, rendered in streambert UI, outside webview */}
                {skipPrompt && (
                  <button
                    onClick={handleManualSkip}
                    style={{
                      position: "absolute",
                      bottom: 24,
                      right: 24,
                      zIndex: 50,
                      display: "flex",
                      flexDirection: "column",
                      alignItems: "center",
                      gap: 1,
                      background: "rgba(0,0,0,0.72)",
                      border: "1px solid rgba(255,255,255,0.18)",
                      borderRadius: 8,
                      color: "white",
                      cursor: "pointer",
                      padding: "9px 18px",
                      backdropFilter: "blur(6px)",
                      WebkitBackdropFilter: "blur(6px)",
                      transition: "background 0.15s, border-color 0.15s",
                      fontFamily: "var(--font-body)",
                      animation: "slideDown 0.2s ease",
                    }}
                    onMouseEnter={(e) => {
                      e.currentTarget.style.background = "rgba(229,9,20,0.85)";
                      e.currentTarget.style.borderColor = "rgba(229,9,20,0.5)";
                    }}
                    onMouseLeave={(e) => {
                      e.currentTarget.style.background = "rgba(0,0,0,0.72)";
                      e.currentTarget.style.borderColor =
                        "rgba(255,255,255,0.18)";
                    }}
                  >
                    <span
                      style={{
                        fontSize: 11,
                        fontWeight: 700,
                        letterSpacing: 1,
                      }}
                    >
                      SKIP
                    </span>
                    <span
                      style={{
                        fontSize: 10,
                        color: "rgba(255,255,255,0.7)",
                        letterSpacing: 1,
                      }}
                    >
                      {skipPrompt === "intro" ? "INTRO" : "OUTRO"}
                    </span>
                  </button>
                )}
              </div>

              {/* Controls: hover overlay on desktop, docked touch bar below video on mobile */}
              <div className="player-overlay-group" hidden style={{ display: "none" }}>
                {isAdmin && selectedEp && (
                  <button
                    className="player-overlay-btn"
                    onClick={() =>
                      openAdminStudio("episodes", {
                        season: selectedSeason,
                        episode: selectedEp.episode_number,
                        focusEpisode: selectedEp.episode_number,
                      })
                    }
                    title={`S${selectedSeason}E${selectedEp.episode_number} ангид өөрийн видео линк оруулах / засах`}
                    style={
                      episodeCustomVideoUrl
                        ? {
                            borderColor: "rgba(16, 185, 129, 0.7)",
                            color: "#6ee7b7",
                          }
                        : undefined
                    }
                  >
                    🎬 {episodeCustomVideoUrl ? `S${selectedSeason}E${selectedEp.episode_number} Линк ✓` : `S${selectedSeason}E${selectedEp.episode_number} Линк оруулах`}
                  </button>
                )}
                <button
                  ref={sourceRef}
                  className="player-overlay-btn"
                  onClick={() => {
                    const rect = sourceRef.current?.getBoundingClientRect();
                    if (rect) setMenuPos(computeFixedDropdownPos(rect));
                    setShowSourceMenu((v) => !v);
                  }}
                  title="Change source"
                >
                  <SourceIcon />
                  {usingCustomVideo
                    ? "🎬 Өөрийн линк"
                    : (PLAYER_SOURCES.find((s) => s.id === playerSource)?.label ??
                      "Source")}
                </button>
                {/* Sub/Dub toggle: HiAnime, and anime-capable sources (Vidnest) on anime titles */}
                {(isAsync ||
                  (isAnime && sourceSupportsAnime(playerSource))) && (
                  <button
                    className="player-overlay-btn"
                    onClick={() => {
                      const next = dubMode === "sub" ? "dub" : "sub";
                      setDubMode(next);
                      storage.set(STORAGE_KEYS.HIANIME_DUB_MODE, next);
                      setM3u8Url(null);
                      setInterceptedSubs([]);
                      resolvedPlayerUrlRef.current = null;
                      setResolvedPlayerUrl(null);
                      resolvingUrlRef.current = false;
                      setResolvingUrl(false);
                      setResolveError(null);
                    }}
                    title="Toggle Sub/Dub"
                  >
                    {dubMode === "sub" ? "SUB" : "DUB"}
                  </button>
                )}
                {/* Blocked ads & trackers button */}
                <button
                  className="player-overlay-btn"
                  onClick={() => {
                    setShowSourceMenu(false);
                    setShowBlockedModal(true);
                  }}
                  title={
                    isElectron
                      ? "Хаасан сурталчилгаанууд"
                      : "Сурталчилгаа хаах (30 сек заавар)"
                  }
                >
                  <ShieldBlockIcon />
                  {blockedSession > 0 && (
                    <span className="player-blocked-badge">
                      {blockedSession}
                    </span>
                  )}
                </button>
                {/* Pop-out button */}
                {isElectron && (
                  <button
                    className="player-overlay-btn"
                    onClick={() => {
                      if (pipOpen) {
                        window.electron?.closePipWindow?.();
                        return;
                      }
                      const url = isAsync ? resolvedPlayerUrl : playerDirectUrl;
                      if (!url) return;
                      pipUrlRef.current = url;
                      window.electron?.openPipWindow?.(
                        url,
                        item.name ?? item.title,
                        sourceUsesCleanUa(playerSource)
                          ? CLEAN_USER_AGENT
                          : null,
                      );
                    }}
                    title={pipOpen ? "Close pop-out" : "Pop out player"}
                    disabled={
                      !pipOpen &&
                      (webviewLoading || !!(isAsync && !resolvedPlayerUrl))
                    }
                    style={pipOpen ? { color: "var(--red)" } : undefined}
                  >
                    <PopOutIcon />
                  </button>
                )}
              </div>
              {showSourceMenu && menuPos && (
                <>
                  <div
                    className="source-sheet-backdrop"
                    onClick={() => setShowSourceMenu(false)}
                  />
                  <div
                    className="source-dropdown source-dropdown--fixed"
                    style={{ top: menuPos.top, left: menuPos.left }}
                    onClick={(e) => e.stopPropagation()}
                  >
                    <div className="source-dropdown__mobile-head">
                      <span className="source-dropdown__mobile-handle" aria-hidden="true" />
                      <div className="source-dropdown__mobile-title-row">
                        <span>Сервер сонгох</span>
                        <button
                          type="button"
                          className="source-dropdown__mobile-close"
                          onClick={() => setShowSourceMenu(false)}
                          aria-label="Хаах"
                        >
                          ✕
                        </button>
                      </div>
                    </div>
                  {customVideoUrl && (
                    <button
                      className={
                        "source-dropdown__item" +
                        (usingCustomVideo ? " source-dropdown__item--active" : "")
                      }
                      onClick={() => {
                        setShowSourceMenu(false);
                        setUseCustomStream(true);
                        setResolveError(null);
                      }}
                    >
                      <span>🎬 Өөрийн видео линк</span>
                      <span className="source-dropdown__tag">
                        {episodeCustomVideoUrl && selectedEp
                          ? `S${selectedSeason}E${selectedEp.episode_number}`
                          : "CUSTOM"}
                      </span>
                    </button>
                  )}
                  {getAvailablePlayerSources(isElectron, { excludeMovieOnly: true }).map((src) => (
                    <button
                      key={src.id}
                      className={
                        "source-dropdown__item" +
                        (!usingCustomVideo && playerSource === src.id
                          ? " source-dropdown__item--active"
                          : "")
                      }
                      title={
                        src.foreignDub
                          ? "Өөр хэлний дуутай · Монгол хадмал авто-синкгүй"
                          : undefined
                      }
                      onClick={() =>
                        applyPlayerSourceChange(src.id, {
                          persist: true,
                          clearFailover: true,
                        })
                      }
                    >
                      <span>{src.label}</span>
                      {!isElectron && src.sandboxFriendly && (
                        <span className="source-dropdown__shield">🛡️ Popup-гүй</span>
                      )}
                      {src.tag && (
                        <span className="source-dropdown__tag">{src.tag}</span>
                      )}
                      {src.note && (
                        <span className="source-dropdown__note">
                          {src.note}
                        </span>
                      )}
                    </button>
                  ))}
                  </div>
                </>
              )}
              </div>

              <PlayerFullscreenDock
                playerFullscreen={playerFullscreen}
                setPlayerFullscreen={setPlayerFullscreen}
                playerWrapRef={playerWrapRef}
                className={usingNativeHls ? "player-fs-dock--native" : ""}
              />

              {currentProgressKey &&
                (() => {
                  const epPct = progress[currentProgressKey] || 0;
                  const dur = durationRef.current;
                  const hasMarkers =
                    dur > 0 && (skipTimings?.intro || skipTimings?.outro);
                  return (
                    <div className="progress-watch-card">
                      {(epPct > 0 || hasMarkers) && (
                        <div className="progress-bar-row">
                          <div
                            className="progress-bar-outer"
                            style={{ position: "relative" }}
                          >
                            <div
                              className="progress-bar-fill"
                              style={{ width: `${Math.min(epPct, 100)}%` }}
                            />
                            {/* AniSkip intro/outro markers */}
                            {dur > 0 && skipTimings?.intro && (
                              <div
                                title="Intro"
                                style={{
                                  position: "absolute",
                                  top: 0,
                                  left: `${(skipTimings.intro.startTime / dur) * 100}%`,
                                  width: `${((skipTimings.intro.endTime - skipTimings.intro.startTime) / dur) * 100}%`,
                                  height: "100%",
                                  background: "rgba(251,191,36,0.75)",
                                  borderRadius: 2,
                                  pointerEvents: "none",
                                }}
                              />
                            )}
                            {dur > 0 && skipTimings?.outro && (
                              <div
                                title="Outro"
                                style={{
                                  position: "absolute",
                                  top: 0,
                                  left: `${(skipTimings.outro.startTime / dur) * 100}%`,
                                  width: `${((skipTimings.outro.endTime - skipTimings.outro.startTime) / dur) * 100}%`,
                                  height: "100%",
                                  background: "rgba(251,191,36,0.75)",
                                  borderRadius: 2,
                                  pointerEvents: "none",
                                }}
                              />
                            )}
                          </div>
                          <span className="progress-bar-pct">
                            {(() => {
                              const saved = getSavedPlaybackTimes(currentProgressKey);
                              if (saved.currentTime > 0 && saved.duration > 0) {
                                return `${formatWatchTime(saved.currentTime)} / ${formatWatchTime(saved.duration)} · ${epPct.toFixed(0)}%`;
                              }
                              if (saved.currentTime > 0) {
                                return `${formatWatchTime(saved.currentTime)} · ${epPct.toFixed(0)}%`;
                              }
                              return epPct > 0 ? `${epPct.toFixed(0)}% үзсэн` : "";
                            })()}
                          </span>
                        </div>
                      )}
                      <div className="progress-mark-row">
                        <span className="progress-mark-label">
                          Үзсэн хувь тэмдэглэх:
                        </span>
                        <div className="progress-mark-pills">
                          {[25, 50, 75, 100].map((p) => {
                            const isTierActive = epPct >= p && (p === 100 || epPct < p + 25);
                            return (
                              <button
                                key={p}
                                type="button"
                                className={`btn btn-ghost progress-mark-btn${isTierActive ? " active" : ""}`}
                                onClick={() => saveProgress(currentProgressKey, p)}
                              >
                                {p}%
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    </div>
                  );
                })()}
              </div>
            </div>
            );
          })()}

          <div className="section">
            <div className="section-title">Ангиуд</div>
            {seasons.length > 0 && (
              <div className="season-selector">
                {seasons.map((s) => {
                  const sw = seasonWatchedMap[s.season_number] ?? "none";
                  const seasonTotal =
                    s.season_number === selectedSeason &&
                    currentSeasonEpisodes.length > 0
                      ? epSubtitleStats.total
                      : s.episode_count || 0;
                  const seasonSubCount =
                    s.season_number === selectedSeason &&
                    currentSeasonEpisodes.length > 0
                      ? epSubtitleStats.withSub
                      : countSeasonSubtitles(
                          subManifest,
                          item.id,
                          s.season_number,
                        );
                  return (
                    <button
                      key={s.season_number}
                      className={`season-btn ${selectedSeason === s.season_number ? "active" : ""} ${sw === "all" ? "season-watched" : sw.startsWith("some") ? "season-partial" : ""}`}
                      onClick={() => setSelectedSeason(s.season_number)}
                      onContextMenu={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        setSeasonMenu({
                          x: e.clientX,
                          y: e.clientY,
                          seasonNum: s.season_number,
                        });
                      }}
                      title="Баруун товч дарж бүлгийг үзсэнээр тэмдэглэх"
                    >
                      {sw === "all" && (
                        <span className="season-watched-icon">✓</span>
                      )}
                      {sw === "some25" && <PartialCircleIcon pct={25} />}
                      {sw === "some50" && <PartialCircleIcon pct={50} />}
                      {sw === "some75" && <PartialCircleIcon pct={75} />}
                      {(richMeta?.seasons?.[String(s.season_number)] || "").trim() ||
                        (s.season_number === 0
                          ? "Тусгай ангиуд"
                          : pickPreferredMongolianText(
                              richMeta?.seasons?.[String(s.season_number)],
                              `${s.season_number}-р бүлэг`,
                            ))}
                      {isAdmin && seasonTotal > 0 && (
                        <span className="season-admin-sub-count">
                          ({seasonSubCount}/{seasonTotal})
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            )}
            {isAdmin && !loadingSeason && currentSeasonEpisodes.length > 0 && (
              <div
                className="episodes-admin-sub-bar"
                role="group"
                aria-label="Админ хадмалын шүүлтүүр"
              >
                <span className="episodes-admin-sub-label">👑 Админ:</span>
                {[
                  {
                    id: "all",
                    label: `Бүгд (${epSubtitleStats.total})`,
                    tone: "all",
                  },
                  {
                    id: "visible",
                    label: `👁 Ил (${epVisibilityStats.visible})`,
                    tone: "has",
                  },
                  {
                    id: "hidden",
                    label: `🙈 Нуусан (${epVisibilityStats.hidden})`,
                    tone: "missing",
                  },
                  {
                    id: "with_sub",
                    label: `🇲🇳 Хадмалтай (${epSubtitleStats.withSub})`,
                    tone: "has",
                  },
                  {
                    id: "no_sub",
                    label: `Хадмалгүй (${epSubtitleStats.noSub})`,
                    tone: "missing",
                  },
                ].map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    className={`ep-sub-filter-pill ep-sub-filter-pill--${opt.tone}${epSubFilter === opt.id ? " active" : ""}`}
                    onClick={() => setEpSubFilter(opt.id)}
                  >
                    {opt.label}
                  </button>
                ))}
                {epSubFilter === "hidden" && epVisibilityStats.hidden > 0 && (
                  <button
                    type="button"
                    className="ep-sub-filter-pill ep-sub-filter-pill--has"
                    onClick={handleRevealAllHiddenInSeason}
                    title="Энэ бүлгийн нуусан бүх ангийг сайт дээр ил болгох"
                  >
                    👁 Бүгдийг ил болгох ({epVisibilityStats.hidden})
                  </button>
                )}
                <button
                  type="button"
                  className="ep-sub-filter-pill"
                  style={{ marginLeft: "auto" }}
                  onClick={() =>
                    openAdminStudio("episodes", {
                      season: selectedSeason,
                      episode: selectedEp?.episode_number || targetEpNum,
                    })
                  }
                  title="Энэ бүлгийн нэр болон ангиудын тайлбарыг засах, AI орчуулах"
                >
                  ✏️ Бүлэг & анги засах
                </button>
                <button
                  type="button"
                  className="ep-sub-filter-pill"
                  onClick={() =>
                    openAdminStudio("subtitles", {
                      season: selectedSeason,
                      episode: selectedEp?.episode_number || targetEpNum,
                    })
                  }
                  title="Бүлгийн бүх ангид .SRT хадмал оруулах, AI орчуулах, засах"
                >
                  🇲🇳 Бүлгийн хадмал & AI
                </button>
              </div>
            )}
            {selectedSeason === 0 && !loadingSeason && (
              <div
                style={{
                  margin: "8px 0",
                  padding: "8px 12px",
                  borderRadius: 8,
                  background: "rgba(255,200,50,0.08)",
                  border: "1px solid rgba(255,200,50,0.2)",
                  fontSize: 12,
                  color: "var(--text3)",
                  display: "flex",
                  alignItems: "center",
                  gap: 8,
                }}
              >
                <span>⚠️</span>
                <span>
                  Тусгай ангиудын тоглуулагчийн дэмжлэг эх сурвалжаас хамааран
                  өөр байдаг. Хэрэв буруу анги тогловол өөр тоглуулагч эх сурвалж
                  сонгож үзнэ үү.
                </span>
              </div>
            )}
            {loadingSeason && (
              <div className="loader">
                <div className="spinner" />
              </div>
            )}
            {!loadingSeason &&
              (seasonData?.episodes || episodeGroupCurrentEpisodes?.length) &&
              (displayedSeasonEpisodes.length > 0 ? (
                <div className="episodes-grid">
                  {displayedSeasonEpisodes.map((ep) => {
                    const pk = `tv_${item.id}_s${selectedSeason}e${ep.episode_number}`;
                    const epSubKey = getSubKey(
                      "tv",
                      item.id,
                      selectedSeason,
                      ep.episode_number,
                    );
                    const epHasMnSub = isAdmin
                      ? hasEpisodeSubtitleInManifest(
                          subManifest,
                          item.id,
                          selectedSeason,
                          ep.episode_number,
                        )
                      : false;
                    const epSubCov = isAdmin
                      ? epSubCoverageMap[epSubKey] || null
                      : null;
                    const epHidden = isEpisodeHidden(
                      epTranslations,
                      selectedSeason,
                      ep.episode_number,
                    );
                    return (
                      <EpisodeCard
                        key={ep.episode_number}
                        ep={ep}
                        itemId={item.id}
                        selectedSeason={selectedSeason}
                        epPct={progress[pk] || 0}
                        epWatched={!!watched?.[pk]}
                        playing={hasWatchAccess && playing}
                        selectedEpNumber={selectedEp?.episode_number}
                        downloadsByEpisodeKey={downloadsByEpisodeKey}
                        restricted={restricted}
                        isVip={hasWatchAccess}
                        isSecretContent={isSecretContent}
                        isAdmin={isAdmin}
                        isHidden={epHidden}
                        hasMnSub={epHasMnSub}
                        subIncomplete={Boolean(epSubCov?.isIncomplete)}
                        subCoverage={epSubCov}
                        onPlay={playEpisode}
                        onContextMenu={setEpMenu}
                        onGoToDownloads={onGoToDownloads}
                        onToggleHidden={handleToggleEpisodeVisibility}
                        onEditEpisode={(target) =>
                          openAdminStudio("episodes", {
                            season: selectedSeason,
                            episode: target.episode_number,
                            focusEpisode: target.episode_number,
                          })
                        }
                        onEditEpisodeSubtitle={(target) =>
                          openAdminStudio("subtitles", {
                            season: selectedSeason,
                            episode: target.episode_number,
                          })
                        }
                        onTranslateEpisode={handleTranslateSingleEpisode}
                        isTranslatingEp={
                          translatingEpNum === ep.episode_number ||
                          (Boolean(aiJobState?.running) &&
                            Number(aiJobState?.tmdbId) === Number(item.id) &&
                            aiJobState?.mediaType === "tv" &&
                            Number(aiJobState?.season) ===
                              Number(selectedSeason) &&
                            Number(aiJobState?.episode) ===
                              Number(ep.episode_number))
                        }
                        isQueuedEp={Boolean(
                          Array.isArray(aiJobState?.queuedJobs) &&
                            aiJobState.queuedJobs.some(
                              (q) =>
                                Number(q.tmdbId) === Number(item.id) &&
                                q.mediaType === "tv" &&
                                ((Number(q.season) === Number(selectedSeason) &&
                                  Number(q.episode) === Number(ep.episode_number)) ||
                                  (Array.isArray(q.subKeys) &&
                                    q.subKeys.includes(
                                      getSubKey(
                                        "tv",
                                        item.id,
                                        selectedSeason,
                                        ep.episode_number,
                                      ),
                                    ))),
                            ),
                        )}
                        translatingPct={
                          Boolean(aiJobState?.running) &&
                          Number(aiJobState?.tmdbId) === Number(item.id) &&
                          aiJobState?.mediaType === "tv" &&
                          Number(aiJobState?.season) ===
                            Number(selectedSeason) &&
                          Number(aiJobState?.episode) ===
                            Number(ep.episode_number)
                            ? getAiJobPercent(aiJobState)
                            : null
                        }
                      />
                    );
                  })}
                </div>
              ) : isAdmin && currentSeasonEpisodes.length > 0 ? (
                <div className="episodes-admin-empty">
                  <span>
                    {epSubFilter === "with_sub"
                      ? "Энэ бүлэгт Монгол хадмалтай анги одоогоор алга байна."
                      : epSubFilter === "visible"
                        ? "Энэ бүлэгт ил гарсан анги одоогоор алга байна."
                        : epSubFilter === "hidden"
                          ? "Энэ бүлэгт нуусан анги алга байна ✓"
                          : "Энэ бүлгийн бүх анги Монгол хадмалтай байна ✓"}
                  </span>
                  <button
                    type="button"
                    className="btn btn-ghost"
                    style={{ padding: "5px 12px", fontSize: 12 }}
                    onClick={() => setEpSubFilter("all")}
                  >
                    Бүгд ({epSubtitleStats.total}) харах
                  </button>
                </div>
              ) : !isAdmin && currentSeasonEpisodes.length > 0 ? (
                <div className="episodes-admin-empty">
                  <span>
                    ⏳ Энэ бүлэгт одоогоор нээлттэй анги ороогүй байна. Удахгүй нэмэгдэнэ.
                  </span>
                </div>
              ) : null)}
          </div>
        </>
      )}

      {showTrailer && trailerKey && (
        <TrailerModal
          trailerKey={trailerKey}
          title={displayTitle}
          onClose={() => setShowTrailer(false)}
        />
      )}

      {showCast && (
        <CastModal
          cast={credits.cast}
          crew={credits.crew}
          creators={details?.created_by || []}
          castTranslations={richMeta?.cast}
          crewTranslations={richMeta?.crew}
          title={displayTitle}
          isAdmin={isAdmin}
          onOpenAdminCast={() => {
            setShowCast(false);
            openAdminStudio("cast");
          }}
          onClose={() => setShowCast(false)}
        />
      )}

      {epMenu && (
        <ContextMenu
          x={epMenu.x}
          y={epMenu.y}
          isWatched={!!watched?.[epMenu.pk]}
          hasProgress={(progress?.[epMenu.pk] ?? 0) > 0}
          watchedLabel="Үзсэнээр тэмдэглэх"
          unwatchedLabel="Үзээгүй болгох"
          onMarkWatched={() => onMarkWatched?.(epMenu.pk)}
          onMarkUnwatched={() => onMarkUnwatched?.(epMenu.pk)}
          onMarkNotStarted={() => {
            onMarkUnwatched?.(epMenu.pk);
            saveProgress?.(epMenu.pk, 0);
            clearPlaybackTimes(epMenu.pk);
          }}
          onClose={() => setEpMenu(null)}
        />
      )}

      {seasonMenu && (
        <ContextMenu
          x={seasonMenu.x}
          y={seasonMenu.y}
          isWatched={isSeasonWatched(seasonMenu.seasonNum)}
          watchedLabel="Бүлгийг үзсэнээр тэмдэглэх"
          unwatchedLabel="Бүлгийг үзээгүй болгох"
          onMarkWatched={() => markSeasonWatched(seasonMenu.seasonNum)}
          onMarkUnwatched={() => markSeasonUnwatched(seasonMenu.seasonNum)}
          onClose={() => setSeasonMenu(null)}
        />
      )}

      {showBlockedModal && (
        <BlockedStatsModal
          sessionDomains={getBlockedDomains()}
          sessionTotal={blockedSession}
          alltimeTotal={blockedAlltime}
          isElectron={isElectron}
          sandboxActive={Boolean(iframeSandbox)}
          onClose={() => setShowBlockedModal(false)}
        />
      )}

      {showDownload && (
        <DownloadModal
          onClose={() => setShowDownload(false)}
          m3u8Url={m3u8Url}
          subtitles={interceptedSubs}
          mediaName={mediaName}
          downloaderFolder={downloaderFolder}
          setDownloaderFolder={handleSetDownloaderFolder}
          onOpenSettings={onSettings}
          onDownloadStarted={onDownloadStarted}
          mediaId={item.id}
          mediaType="tv"
          season={selectedSeason}
          episode={selectedEp?.episode_number}
          posterPath={d.poster_path}
          tmdbId={item.id}
        />
      )}

      <TitleCommunitySection
        tmdbId={item.id}
        mediaType="tv"
        title={title}
        season={selectedSeason}
        episode={selectedEp?.episode_number ?? null}
        onOpenAuth={onOpenAuth}
      />
    </div>
  );
}

// ── EpisodeCard ────────────────────────────────────────────────────────────
// Isolated memo'd component so progress-bar updates (every 5s) only re-render
// the one currently-playing card, not all 24+ cards in the grid.

export const EpisodeCard = memo(function EpisodeCard({
  ep,
  itemId,
  selectedSeason,
  epPct,
  epWatched,
  playing,
  selectedEpNumber,
  downloadsByEpisodeKey,
  restricted,
  isVip,
  isSecretContent = false,
  isAdmin = false,
  isHidden = false,
  hasMnSub = false,
  subIncomplete = false,
  subCoverage = null,
  isTranslatingEp = false,
  isQueuedEp = false,
  translatingPct = null,
  onPlay,
  onContextMenu,
  onGoToDownloads,
  onToggleHidden,
  onEditEpisode,
  onEditEpisodeSubtitle,
  onTranslateEpisode,
}) {
  const pk = `tv_${itemId}_s${selectedSeason}e${ep.episode_number}`;
  const isPlaying = playing && selectedEpNumber === ep.episode_number;
  const epUnreleased = isUnreleased(ep.air_date);
  const epDownload =
    downloadsByEpisodeKey.get(`s${selectedSeason}e${ep.episode_number}`) ??
    null;

  return (
    <div
      className={`episode-card ${isPlaying ? "playing" : ""} ${epWatched ? "ep-watched" : ""} ${restricted ? "episode-card--restricted" : ""} ${epUnreleased ? "episode-card--unreleased" : ""} ${isAdmin && isHidden ? "episode-card--hidden" : ""}`}
      onClick={() => (restricted || epUnreleased ? null : onPlay(ep))}
      onContextMenu={(e) => {
        e.preventDefault();
        e.stopPropagation();
        if (!restricted && !epUnreleased)
          onContextMenu({ x: e.clientX, y: e.clientY, pk });
      }}
      style={epUnreleased ? { cursor: "default" } : undefined}
    >
      <div className="episode-thumb">
        {ep.still_path ? (
          <img
            src={imgUrl(ep.still_path, "w300")}
            alt={ep.name}
            loading="lazy"
          />
        ) : (
          <div
            style={{
              width: "100%",
              height: "100%",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              color: "var(--text3)",
            }}
          >
            <PlayIcon />
          </div>
        )}
        {restricted ? (
          <div className="episode-restricted-overlay">
            🔒<span>Насны хязгаарлалттай</span>
          </div>
        ) : epUnreleased ? (
          <div className="episode-restricted-overlay">
            🔒<span>Тун удахгүй</span>
            <span>{getDaysUntilRelease(ep.air_date)}</span>
          </div>
        ) : isPlaying ? (
          <div className="episode-playing-badge">
            <span className="episode-playing-dot" />
            Тоглож байна
          </div>
        ) : !isVip ? (
          <div
            className={`episode-vip-pill${isSecretContent ? " episode-vip-pill--secret" : ""}`}
          >
            {isSecretContent ? "🔥 Secret" : "👑 VIP"}
          </div>
        ) : (
          <div className="episode-thumb-play">
            <PlayIcon />
          </div>
        )}
      </div>
      <div className="episode-info">
        <div
          className="episode-num"
          style={{
            display: "flex",
            alignItems: "center",
            gap: 5,
            flexWrap: "wrap",
          }}
        >
          <span>{ep.episode_number}-р анги</span>
          {epWatched && <WatchedIcon size={14} />}
          {epDownload && (
            <span
              className="ep-downloaded-badge"
              title={
                epDownload.status === "downloading"
                  ? "Downloading… - click to view in Downloads"
                  : "Downloaded - click to view in Downloads"
              }
              style={{
                borderColor:
                  epDownload.status === "downloading"
                    ? "rgba(229,9,20,0.5)"
                    : "rgba(72,199,116,0.5)",
                color:
                  epDownload.status === "downloading"
                    ? "var(--red)"
                    : "#4caf50",
                background:
                  epDownload.status === "downloading"
                    ? "rgba(229,9,20,0.12)"
                    : "rgba(72,199,116,0.18)",
              }}
              onClick={(e) => {
                e.stopPropagation();
                onGoToDownloads?.(epDownload.id);
              }}
            >
              ↓
            </span>
          )}
          {isAdmin && isHidden && (
            <span
              className="ep-vis-badge"
              onClick={
                onToggleHidden
                  ? (e) => {
                      e.stopPropagation();
                      onToggleHidden(ep);
                    }
                  : undefined
              }
              title="Энэ анги энгийн үзэгчдээс нуугдсан байна — дарж ил гаргах"
            >
              🙈 Нуусан
            </span>
          )}
          {isAdmin && (
            <span
              className={`ep-sub-badge ${
                hasMnSub
                  ? subIncomplete
                    ? "ep-sub-badge--missing"
                    : "ep-sub-badge--has"
                  : "ep-sub-badge--missing"
              }`}
              style={onEditEpisodeSubtitle ? { cursor: "pointer" } : undefined}
              onClick={
                onEditEpisodeSubtitle
                  ? (e) => {
                      e.stopPropagation();
                      onEditEpisodeSubtitle(ep);
                    }
                  : undefined
              }
              title={
                hasMnSub
                  ? subIncomplete && subCoverage
                    ? `Хадмал дутуу орчуулагдсан (${subCoverage.cyrillicCues}/${subCoverage.totalCues} мөр) — дарж шинэчлэх`
                    : "Энэ ангид Монгол хадмал (.SRT) орсон байна — дарж хадмал засах"
                  : "Энэ ангид Монгол хадмал ороогүй байна — дарж .SRT оруулах"
              }
            >
              {hasMnSub
                ? subIncomplete
                  ? `⚠️ Дутуу (${subCoverage?.cyrillicCues ?? 0}/${subCoverage?.totalCues ?? 0})`
                  : "🇲🇳 Хадмалтай"
                : "Хадмалгүй"}
            </span>
          )}
        </div>
        <div className="episode-name">{ep.name}</div>
        <EpisodeDesc overview={ep.overview} episodeName={ep.name} />
        {isAdmin &&
          (onToggleHidden ||
            onEditEpisode ||
            onEditEpisodeSubtitle ||
            onTranslateEpisode) && (
            <div className="ep-admin-actions">
              {onToggleHidden && (
                <button
                  type="button"
                  className={`ep-admin-mini-btn ${
                    isHidden
                      ? "ep-admin-mini-btn--show"
                      : "ep-admin-mini-btn--hide"
                  }`}
                  onClick={(e) => {
                    e.stopPropagation();
                    onToggleHidden(ep);
                  }}
                  title={
                    isHidden
                      ? "Энэ ангийг сайт дээр шууд ил болгох"
                      : "Энэ ангийг энгийн хэрэглэгчдээс нуух"
                  }
                >
                  {isHidden ? "👁 Гаргах" : "🙈 Нуух"}
                </button>
              )}
              {onEditEpisode && (
                <button
                  type="button"
                  className="ep-admin-mini-btn"
                  onClick={(e) => {
                    e.stopPropagation();
                    onEditEpisode(ep);
                  }}
                  title="Ангийн нэр болон тайлбар засах"
                >
                  ✏️ Засах
                </button>
              )}
              {onEditEpisodeSubtitle && (
                <button
                  type="button"
                  className="ep-admin-mini-btn"
                  onClick={(e) => {
                    e.stopPropagation();
                    onEditEpisodeSubtitle(ep);
                  }}
                  title="Энэ ангийн .SRT хадмал засах эсвэл оруулах"
                >
                  📄 .SRT
                </button>
              )}
              {onTranslateEpisode && (
                <button
                  type="button"
                  className="ep-admin-mini-btn"
                  disabled={isTranslatingEp || isQueuedEp}
                  onClick={(e) => {
                    e.stopPropagation();
                    onTranslateEpisode(ep);
                  }}
                  title="Энэ ангийн нэр, тайлбар болон хадмалыг AI-аар орчуулах"
                >
                  {isTranslatingEp
                    ? translatingPct != null
                      ? `⏳ ${translatingPct}%`
                      : "⏳ AI..."
                    : isQueuedEp
                      ? "🕒 Дараалалд"
                      : "🤖 AI"}
                </button>
              )}
            </div>
          )}
        {isTranslatingEp && translatingPct != null && (
          <div
            className="ep-ai-progress-bar"
            style={{
              height: 4,
              background: "rgba(255,255,255,0.12)",
              borderRadius: 4,
              overflow: "hidden",
              marginTop: 5,
            }}
          >
            <div
              style={{
                height: "100%",
                width: `${translatingPct}%`,
                background: "linear-gradient(90deg, #48c774, #63cab7)",
                transition: "width 0.25s ease",
              }}
            />
          </div>
        )}
        {!epWatched && epPct > 0 && (
          <div className="episode-progress-bar">
            <div
              className="episode-progress-fill"
              style={{ width: `${Math.min(epPct, 100)}%` }}
            />
          </div>
        )}
      </div>
    </div>
  );
});
