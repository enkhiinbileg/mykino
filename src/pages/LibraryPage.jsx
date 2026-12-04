import { useCallback, useMemo, useState, useEffect } from "react";
import MediaCard from "../components/MediaCard";
import { imgUrl } from "../utils/api";
import { EyeIcon, WatchedIcon } from "../components/Icons";
import { useRatings, getRatingForItem } from "../utils/useRatings";
import { isRestricted } from "../utils/ageRating";
import { storage, STORAGE_KEYS } from "../utils/storage";
import { getAdminItem, isHentaiOnlyMode } from "../utils/adminCatalog";
import {
  getCachedMediaMetadata,
  getCachedEpisodeTranslations,
  pickPreferredMongolianText,
  isTranslatedCyrillicValue,
} from "../utils/aiSubtitleTranslator";

export default function LibraryPage({
  history,
  inProgress,
  saved,
  progress,
  onSelect,
  watched,
  onMarkWatched,
  onMarkUnwatched,
  onRemoveHistory,
}) {
  const allItems = useMemo(
    () => [...inProgress, ...saved],
    [inProgress, saved],
  );
  const { ratingsMap, ageLimitSetting } = useRatings(allItems);

  const [sort, setSort] = useState(
    () => storage.get(STORAGE_KEYS.LIBRARY_SORT) || "manual",
  );
  const [, setMetaTick] = useState(0);
  useEffect(() => {
    const handler = (e) => setSort(e.detail);
    const onMetaChanged = () => setMetaTick((n) => n + 1);
    window.addEventListener("streambert:library-sort-changed", handler);
    window.addEventListener("streambert:media-meta-changed", onMetaChanged);
    window.addEventListener("streambert:ep-meta-changed", onMetaChanged);
    window.addEventListener("streambert:admin-catalog-changed", onMetaChanged);
    return () => {
      window.removeEventListener("streambert:library-sort-changed", handler);
      window.removeEventListener("streambert:media-meta-changed", onMetaChanged);
      window.removeEventListener("streambert:ep-meta-changed", onMetaChanged);
      window.removeEventListener(
        "streambert:admin-catalog-changed",
        onMetaChanged,
      );
    };
  }, []);

  const sortLabels = {
    manual: "Өөрийн дарааллаар",
    title: "А-Я дарааллаар",
    rating: "Өндөр үнэлгээтэй",
    year: "Шинэ нь эхэндээ",
  };

  const getRating = useCallback(
    (item) => getRatingForItem(item, ratingsMap),
    [ratingsMap],
  );
  const itemRestricted = useCallback(
    (item) => isRestricted(getRating(item).minAge, ageLimitSetting),
    [getRating, ageLimitSetting],
  );

  return (
    <div className="fade-in">
      <div className="library-header">
        <div className="library-title">Миний сан</div>
        <div className="library-sub">
          Үзсэн түүх, үргэлжлүүлэх болон хадгалсан бүтээлүүд
        </div>
      </div>

      {inProgress.length > 0 && (
        <div className="library-section">
          <div className="library-section-title">Үргэлжлүүлэн үзэх</div>
          <div className="cards-grid">
            {inProgress.map((item) => {
              const pk =
                item._pk ||
                (item.media_type === "movie"
                  ? `movie_${item.id}`
                  : `tv_${item.id}_s${item.season}e${item.episode}`);
              const r = getRating(item);
              const restr = itemRestricted(item);
              return (
                <MediaCard
                  key={pk}
                  item={item}
                  onClick={() => onSelect(item)}
                  progress={progress?.[pk] ?? item._progress ?? 0}
                  continueWatching={true}
                  watched={watched}
                  onMarkWatched={onMarkWatched}
                  onMarkUnwatched={onMarkUnwatched}
                  ageRating={r.cert}
                  restricted={restr}
                />
              );
            })}
          </div>
        </div>
      )}

      {saved.length > 0 && (
        <div className="library-section">
          <div className="library-section-title">
            Хадгалсан ({saved.length})
            {sort !== "manual" && (
              <span
                style={{
                  fontSize: 12,
                  fontWeight: 400,
                  color: "var(--text3)",
                  marginLeft: 10,
                }}
              >
                {sortLabels[sort]}
              </span>
            )}
          </div>
          <div className="cards-grid">
            {saved.map((item) => {
              const r = getRating(item);
              const restr = itemRestricted(item);
              return (
                <MediaCard
                  key={`${item.media_type}_${item.id}`}
                  item={item}
                  onClick={() => onSelect(item)}
                  watched={watched}
                  onMarkWatched={onMarkWatched}
                  onMarkUnwatched={onMarkUnwatched}
                  ageRating={r.cert}
                  restricted={restr}
                />
              );
            })}
          </div>
        </div>
      )}

      {history.length > 0 && (
        <div className="library-section">
          <div className="library-section-title">Үзсэн түүх</div>
          <div className="history-rows">
            {history.map((item, i) => {
              const pk =
                item.media_type === "movie"
                  ? `movie_${item.id}`
                  : `tv_${item.id}_s${item.season}e${item.episode}`;
              const isWatched = !!watched?.[pk];
              const mt = item.media_type === "tv" ? "tv" : "movie";
              const adminEntry = getAdminItem(mt, item.id);
              const cachedMeta = getCachedMediaMetadata(mt, item.id);
              const displayTitle = pickPreferredMongolianText(
                adminEntry?.customTitle,
                cachedMeta?.title,
                item.title,
                item.name,
              );
              const epTrans =
                mt === "tv" && item.season != null && item.episode != null
                  ? getCachedEpisodeTranslations(item.id)?.[
                      `s${item.season}e${item.episode}`
                    ]
                  : null;
              const rawEpName = String(item.episodeName || "").trim();
              const displayEpName = isTranslatedCyrillicValue(epTrans?.name)
                ? epTrans.name
                : /^episode\s+\d+$/i.test(rawEpName)
                  ? `${item.episode}-р анги`
                  : item.episodeName;
              return (
                <div
                  key={`${pk}_${item.watchedAt}`}
                  className="history-row"
                  onClick={() => onSelect(item)}
                >
                  <div className="history-thumb">
                    {item.poster_path && (
                      <img src={imgUrl(item.poster_path, "w92")} alt="" />
                    )}
                  </div>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div
                      style={{
                        fontSize: 14,
                        fontWeight: 500,
                        display: "flex",
                        alignItems: "center",
                        gap: 6,
                        overflow: "hidden",
                      }}
                    >
                      <span
                        style={{
                          overflow: "hidden",
                          textOverflow: "ellipsis",
                          whiteSpace: "nowrap",
                        }}
                      >
                        {displayTitle}
                      </span>
                      {isWatched && <WatchedIcon size={16} />}
                    </div>
                    <div style={{ fontSize: 12, color: "var(--text3)" }}>
                      {item.media_type === "tv" &&
                        item.season != null &&
                        item.episode != null && (
                          <>
                            {`${item.season}-р бүлэг, ${item.episode}-р анги`}
                            {displayEpName ? ` · ${displayEpName}` : ""}
                            {" · "}
                          </>
                        )}
                      {new Date(item.watchedAt).toLocaleDateString("mn-MN", {
                        year: "numeric",
                        month: "short",
                        day: "numeric",
                      })}
                    </div>
                  </div>
                  <span
                    className={`search-result-type ${item.media_type === "tv" ? "type-tv" : "type-movie"}`}
                  >
                    {item.media_type === "tv" ? "Цуврал" : "Кино"}
                  </span>
                  {onRemoveHistory && (
                    <button
                      className="history-remove-btn"
                      title="Түүхээс устгах"
                      onClick={(e) => {
                        e.stopPropagation();
                        onRemoveHistory(item);
                      }}
                    >
                      ✕
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {inProgress.length === 0 && history.length === 0 && saved.length === 0 && (
        <div className="empty-state">
          <EyeIcon />
          <h3>Одоогоор хоосон байна</h3>
          <p>
            {isHentaiOnlyMode()
              ? "Та дуртай хентайгаа үзэж эхлэх эсвэл хадгалахад энд харагдах болно."
              : "Та дуртай кино болон цувралаа үзэж эхлэх эсвэл хадгалахад энд харагдах болно."}
          </p>
        </div>
      )}
    </div>
  );
}
