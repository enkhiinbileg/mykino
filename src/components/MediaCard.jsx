import { useState, useEffect, useRef, useCallback, memo } from "react";
import { imgUrl, isAnimeContent } from "../utils/api";
import {
  hasMongolSubtitle,
  uploadMongolSrtFile,
} from "../utils/mongolSubtitles";
import { getAdminItem } from "../utils/adminCatalog";
import {
  getCachedMediaMetadata,
  pickPreferredMongolianText,
} from "../utils/aiSubtitleTranslator";
import {
  PlayIcon,
  FilmIcon,
  TVIcon,
  WatchedIcon,
  RatingShieldIcon,
  RatingLockIcon,
  StarIcon,
} from "./Icons";

const MediaCard = memo(function MediaCard({
  item,
  onClick,
  progress,
  watched,
  onMarkWatched,
  onMarkUnwatched,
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
    return () => {
      window.removeEventListener("streambert:admin-catalog-changed", syncMeta);
      window.removeEventListener("streambert:media-meta-changed", syncMeta);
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

  const typeLabel =
    isTV && item.season != null && item.episode != null
      ? `${item.season}-р бүлэг, ${item.episode}-р анги`
      : isAnime
        ? "Анимэ"
        : isTV
          ? "Цуврал"
          : "Кино";

  return (
    <>
      <div
        className={`card${isWatched ? " ep-watched" : ""}${isUnreleased ? " card--unreleased" : ""}`}
        onClick={onClick}
        onContextMenu={isUnreleased ? undefined : openMenu}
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

          {/* Top-right ★ Rating Pill (KATDRAMA style) */}
          {score && (
            <div className="kat-rating-badge">
              <StarIcon size={11} />
              <span>{score}</span>
            </div>
          )}

          {hasMnSub && (
            <div
              style={{
                position: "absolute",
                top: 8,
                left: 8,
                zIndex: 3,
                background: "rgba(16, 150, 72, 0.92)",
                color: "#fff",
                fontSize: 10,
                fontWeight: 700,
                padding: "2px 7px",
                borderRadius: 5,
                boxShadow: "0 2px 8px rgba(0,0,0,0.45)",
              }}
            >
              🇲🇳 ХАДМАЛ
            </div>
          )}

          {ageRating && (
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
                <div className="kat-hover-title">{title}</div>
                <div className="kat-hover-meta">
                  {year && <span>{year}</span>}
                  {score && (
                    <span className="kat-hover-score">
                      <StarIcon size={11} /> {score}
                    </span>
                  )}
                </div>
              </div>
            )}
          </div>
          {!isUnreleased && progress > 0 && !isWatched && (
            <div className="card-progress">
              <div
                className="card-progress-fill"
                style={{ width: `${Math.min(progress, 100)}%` }}
              />
            </div>
          )}
          {!isUnreleased && isWatched && (
            <div className="card-watched-badge">
              <WatchedIcon size={26} />
            </div>
          )}
        </div>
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
