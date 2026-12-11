import { useState, useEffect, useRef, useCallback, memo } from "react";
import { imgUrl, isAnimeContent } from "../utils/api";
import {
  hasMongolSubtitle,
  uploadMongolSrtFile,
} from "../utils/mongolSubtitles";
import {
  getAdminItem,
  getItemHentaiGenres,
  getItemAdultMovieGenres,
  getItemKinoGenres,
  isAdultMovieCatalogItem,
  isAdminMovieCatalogItem,
  isAnimeCatalogItem,
  isHentaiOnlyMode,
} from "../utils/adminCatalog";
import {
  getCachedMediaMetadata,
  pickPreferredMongolianText,
} from "../utils/aiSubtitleTranslator";
import {
  getProgressKey,
  normalizeProgressPercent,
  getSavedPlaybackTimes,
  formatContinueBadge,
  formatContinueStatus,
} from "../utils/watchProgress";
import {
  PlayIcon,
  FilmIcon,
  TVIcon,
  WatchedIcon,
  RatingShieldIcon,
  RatingLockIcon,
  StarIcon,
  BookmarkIcon,
} from "./Icons";

const MediaCard = memo(function MediaCard({
  item,
  onClick,
  progress,
  continueWatching = false,
  watched,
  onMarkWatched,
  onMarkUnwatched,
  saved = false,
  onToggleSave = null,
  ageRating,
  restricted,
}) {
  const isTV = item.media_type === "tv" || (!item.media_type && !!item.first_air_date);
  const mediaKind = isTV ? "tv" : "movie";
  const [adminOverride, setAdminOverride] = useState(() =>
    getAdminItem(mediaKind, item.id),
  );
  const [cachedMeta, setCachedMeta] = useState(() =>
    getCachedMediaMetadata(mediaKind, item.id),
  );
  useEffect(() => {
    const syncMeta = () => {
      setAdminOverride(getAdminItem(mediaKind, item.id));
      setCachedMeta(getCachedMediaMetadata(mediaKind, item.id));
    };
    syncMeta();
    window.addEventListener("streambert:admin-catalog-changed", syncMeta);
    window.addEventListener("streambert:media-meta-changed", syncMeta);
    window.addEventListener("streambert:hentai-categories-changed", syncMeta);
    return () => {
      window.removeEventListener("streambert:admin-catalog-changed", syncMeta);
      window.removeEventListener("streambert:media-meta-changed", syncMeta);
      window.removeEventListener(
        "streambert:hentai-categories-changed",
        syncMeta,
      );
    };
  }, [mediaKind, item.id]);

  const title = pickPreferredMongolianText(
    adminOverride?.customTitle,
    cachedMeta?.title,
    item.title,
    item.name,
  );
  const posterPath = adminOverride?.poster_path || item.poster_path;
  const year = (item.release_date || item.first_air_date || "").slice(0, 4);
  const isAnime = isAnimeContent(item);
  const score =
    item.vote_average && item.vote_average > 0
      ? Number(item.vote_average).toFixed(1)
      : null;

  // Unreleased detection
  const rawDate = item.release_date || item.first_air_date;
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const isUnreleased = rawDate ? new Date(rawDate) > today : false;

  // Build watched key for TV cards from Continue Watching we get season/episode
  const watchedKey = isTV
    ? item.season != null && item.episode != null
      ? `tv_${item.id}_s${item.season}e${item.episode}`
      : `tv_${item.id}`
    : `movie_${item.id}`;

  const isWatched = !!watched?.[watchedKey];

  const progressKey = item._pk || getProgressKey(item);
  const clampedPct = normalizeProgressPercent(progress ?? item._progress ?? 0);
  const savedTimes =
    continueWatching || clampedPct > 0
      ? getSavedPlaybackTimes(progressKey)
      : { currentTime: 0, duration: 0 };
  const showContinueStyle = Boolean(
    continueWatching &&
      !isUnreleased &&
      !isWatched &&
      (clampedPct > 0 || (isTV && item.season != null && item.episode != null)),
  );
  const continueBadgeText = showContinueStyle
    ? formatContinueBadge(item, {
        pct: clampedPct,
        watchedSec: savedTimes.currentTime,
      })
    : "";
  const continueStatus = showContinueStyle
    ? formatContinueStatus(item, {
        pct: clampedPct,
        watchedSec: savedTimes.currentTime,
        durationSec: savedTimes.duration,
      })
    : null;
  const hoverContinueText = showContinueStyle
    ? isTV && continueBadgeText && continueStatus?.compactText
      ? `${continueBadgeText} · ${continueStatus.compactText}`
      : continueStatus?.compactText || continueBadgeText
    : "";

  // Context menu state
  const [menu, setMenu] = useState(null); // { x, y }
  const menuRef = useRef(null);
  const srtInputRef = useRef(null);

  const subKey = isTV
    ? `tv_${item.id}_s${item.season || 1}e${item.episode || 1}`
    : `movie_${item.id}`;
  const [hasMnSub, setHasMnSub] = useState(() => hasMongolSubtitle(subKey));

  useEffect(() => {
    setHasMnSub(hasMongolSubtitle(subKey));
    const sync = () => setHasMnSub(hasMongolSubtitle(subKey));
    window.addEventListener("streambert:mongol-subs-changed", sync);
    return () =>
      window.removeEventListener("streambert:mongol-subs-changed", sync);
  }, [subKey]);

  // For TV series cards without a specific episode, watched marking is disabled
  const canMarkWatched = !isTV || (item.season != null && item.episode != null);

  const openMenu = useCallback(
    (e) => {
      if (!canMarkWatched) return;
      e.preventDefault();
      e.stopPropagation();
      setMenu({ x: e.clientX, y: e.clientY });
    },
    [canMarkWatched],
  );

  useEffect(() => {
    if (!menu) return;
    const close = () => setMenu(null);
    window.addEventListener("click", close);
    window.addEventListener("contextmenu", close);
    return () => {
      window.removeEventListener("click", close);
      window.removeEventListener("contextmenu", close);
    };
  }, [menu]);

  const handleMarkWatched = (e) => {
    e.stopPropagation();
    onMarkWatched?.(watchedKey);
    setMenu(null);
  };
  const handleMarkUnwatched = (e) => {
    e.stopPropagation();
    onMarkUnwatched?.(watchedKey);
    setMenu(null);
  };

  const resolvedItem = adminOverride || item;
  const isAdultMovie = isAdultMovieCatalogItem(resolvedItem);
  const isAdminKino = isAdminMovieCatalogItem(resolvedItem);
  const itemAdultGenres = isAdultMovie ? getItemAdultMovieGenres(resolvedItem) : [];
  const itemKinoGenres = isAdminKino ? getItemKinoGenres(resolvedItem) : [];
  const itemHentaiGenres =
    isHentaiOnlyMode() && !isAdultMovie && !isAdminKino
      ? getItemHentaiGenres(resolvedItem)
      : [];
  const primaryAdultGenre = itemAdultGenres[0] || null;
  const primaryKinoGenre = itemKinoGenres[0] || null;
  const primaryHentaiGenre = itemHentaiGenres[0] || null;
  const hoverGenres = isAdultMovie
    ? itemAdultGenres
    : isAdminKino
      ? itemKinoGenres
      : itemHentaiGenres;

  const isPrivateAnime = isAnimeCatalogItem(resolvedItem);
  const typeLabel =
    isTV && item.season != null && item.episode != null
      ? `${item.season}-р бүлэг, ${item.episode}-р анги`
      : isPrivateAnime
        ? "Анимэ"
        : isAdultMovie
          ? primaryAdultGenre?.shortLabel || (isTV ? "18+ Цуврал" : "18+ Кино")
          : isAdminKino
            ? primaryKinoGenre?.shortLabel || (isTV ? "Цуврал" : "Кино")
            : isHentaiOnlyMode()
              ? primaryHentaiGenre?.shortLabel || "Хентай"
              : isAnime
                ? "Анимэ"
                : isTV
                  ? "Цуврал"
                  : "Кино";

  const handleCardKeyDown = (e) => {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      onClick?.();
    }
  };

  const hasProgressBar = !isUnreleased && clampedPct > 0 && !isWatched;

  return (
    <>
      <div
        className={`card${isWatched ? " ep-watched" : ""}${isUnreleased ? " card--unreleased" : ""}${showContinueStyle ? " card--continue" : ""}${hasProgressBar ? " card--has-progress" : ""}`}
        onClick={onClick}
        onKeyDown={handleCardKeyDown}
        onContextMenu={isUnreleased ? undefined : openMenu}
        role="button"
        tabIndex={0}
        aria-label={title}
      >
        <div className="card-poster">
          {posterPath ? (
            <img
              src={imgUrl(posterPath, "w342")}
              alt={title}
              loading="lazy"
            />
          ) : (
            <div className="no-poster">
              {isTV ? <TVIcon /> : <FilmIcon />}
              <span style={{ fontSize: 10, color: "var(--text3)" }}>
                Зураггүй
              </span>
            </div>
          )}

          {/* Top-left red progress/episode pill for Continue Watching */}
          {showContinueStyle && continueBadgeText && (
            <div
              className="card-continue-badge"
              title={continueStatus?.compactText || continueBadgeText}
            >
              {continueBadgeText}
            </div>
          )}

          {/* Top-right ★ Rating Pill */}
          {score && (
            <div className="kat-rating-badge">
              <StarIcon size={11} />
              <span>{score}</span>
            </div>
          )}

          {onToggleSave && !isUnreleased && (
            <button
              type="button"
              className={`card-save-btn${saved ? " is-saved" : ""}`}
              onClick={(e) => {
                e.stopPropagation();
                onToggleSave(item);
              }}
              title={saved ? "Хадгалснаас хасах" : "Хадгалах"}
              aria-label={saved ? "Хадгалснаас хасах" : "Хадгалах"}
            >
              <BookmarkIcon filled={saved} />
            </button>
          )}

          {ageRating &&
            ageRating !== "NR" &&
            (!isHentaiOnlyMode() || restricted) &&
            (!showContinueStyle || restricted) && (
            <div
              className={`card-age-badge${restricted ? " card-age-badge--restricted" : ""}`}
            >
              {restricted ? (
                <RatingLockIcon size={9} />
              ) : (
                <RatingShieldIcon size={9} />
              )}
              {ageRating}
            </div>
          )}

          <div className="card-overlay">
            {isUnreleased ? (
              <div className="card-unreleased-overlay">
                <span className="card-unreleased-label">🔒 Тун удахгүй</span>
              </div>
            ) : (
              <div className="kat-hover-content">
                <div className="card-play">
                  <PlayIcon />
                </div>
                {hoverContinueText && (
                  <div className="kat-hover-progress">{hoverContinueText}</div>
                )}
                {hoverGenres.length > 0 && (
                  <div className="kat-hover-tags">
                    {hoverGenres.slice(0, 2).map((g) => (
                      <span key={g.id} className="kat-hover-tag">
                        {g.shortLabel}
                      </span>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
          <div className="card-poster-bottom">
            {hasMnSub && !showContinueStyle && (
              <div className="card-sub-badge" title="Монгол хадмалтай">
                MN SUB
              </div>
            )}
            {showContinueStyle &&
              (continueStatus?.leftText || continueStatus?.rightText) && (
                <div className="card-continue-bottom">
                  {continueStatus.leftText && (
                    <span className="card-continue-time">
                      {continueStatus.leftText}
                    </span>
                  )}
                  {continueStatus.rightText && (
                    <span className="card-continue-pct">
                      {continueStatus.rightText}
                    </span>
                  )}
                </div>
              )}
            <div className="card-info">
              <div className="card-title" title={title}>
                {title}
              </div>
              <div className="card-meta-row">
                <span className="card-year">{year || "—"}</span>
                <span className="card-type-label">{typeLabel}</span>
              </div>
            </div>
          </div>
          {!isUnreleased && clampedPct > 0 && !isWatched && (
            <div
              className={`card-progress${showContinueStyle ? " card-progress--continue" : ""}`}
              role="progressbar"
              aria-valuenow={clampedPct}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-label={`Үзсэн явц ${clampedPct}%`}
            >
              <div
                className="card-progress-fill"
                style={{ width: `${Math.max(3, Math.min(clampedPct, 100))}%` }}
              />
            </div>
          )}
          {!isUnreleased && isWatched && (
            <div className="card-watched-badge">
              <WatchedIcon size={26} />
            </div>
          )}
        </div>
      </div>

      {menu && (
        <div
          ref={menuRef}
          className="context-menu"
          style={{ top: menu.y, left: menu.x }}
          onClick={(e) => e.stopPropagation()}
        >
          {isWatched ? (
            <button className="context-menu-item" onClick={handleMarkUnwatched}>
              ↩ Үзээгүй болгох
            </button>
          ) : (
            <button className="context-menu-item" onClick={handleMarkWatched}>
              ✓ Үзсэнээр тэмдэглэх
            </button>
          )}
        </div>
      )}
    </>
  );
});
export default MediaCard;
