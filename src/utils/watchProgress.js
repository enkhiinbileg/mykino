import { storage } from "./storage";

const TIME_PREFIX = "dlTime_";
const DURATION_PREFIX = "watchDur_";

export function getProgressKey(item) {
  if (!item?.id) return null;
  const isTV =
    item.media_type === "tv" ||
    (!item.media_type &&
      (Boolean(item.first_air_date) ||
        (item.season != null && item.episode != null)));
  if (isTV) {
    if (item.season != null && item.episode != null) {
      return `tv_${item.id}_s${Number(item.season)}e${Number(item.episode)}`;
    }
    return null;
  }
  return `movie_${item.id}`;
}

export function normalizeProgressPercent(rawPct) {
  const n = Number(rawPct);
  if (!Number.isFinite(n) || n <= 0) return 0;
  return Math.min(100, Math.round(n));
}

export function formatWatchTime(seconds) {
  const s = Math.floor(Number(seconds) || 0);
  if (!Number.isFinite(s) || s <= 0) return "";
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  if (h > 0) {
    return `${h}:${String(m).padStart(2, "0")}:${String(r).padStart(2, "0")}`;
  }
  return `${String(m).padStart(2, "0")}:${String(r).padStart(2, "0")}`;
}

export function getSavedPlaybackTimes(progressKey) {
  if (!progressKey) return { currentTime: 0, duration: 0 };
  const rawCt = Number(storage.get(TIME_PREFIX + progressKey));
  const rawDur = Number(storage.get(DURATION_PREFIX + progressKey));
  return {
    currentTime: Number.isFinite(rawCt) && rawCt > 0 ? Math.floor(rawCt) : 0,
    duration: Number.isFinite(rawDur) && rawDur > 0 ? Math.floor(rawDur) : 0,
  };
}

export function savePlaybackTimes(progressKey, currentTime, duration = 0) {
  if (!progressKey) return;
  const ct = Math.floor(Number(currentTime) || 0);
  if (ct > 0) {
    storage.set(TIME_PREFIX + progressKey, ct);
  }
  const dur = Math.floor(Number(duration) || 0);
  if (dur > 0) {
    storage.set(DURATION_PREFIX + progressKey, dur);
  }
}

export function clearPlaybackTimes(progressKey) {
  if (!progressKey) return;
  storage.set(TIME_PREFIX + progressKey, null);
  storage.remove(DURATION_PREFIX + progressKey);
}

/**
 * Build deduplicated Continue Watching list (1 card per title, showing the most
 * recently watched in-progress episode/movie).
 */
export function buildContinueWatchingList(
  history = [],
  progress = {},
  watched = {},
) {
  if (!Array.isArray(history) || history.length === 0) return [];

  const validEntries = history
    .map((h, idx) => ({ h, idx }))
    .filter(({ h }) => {
      if (!h?.id) return false;
      const mt = h.media_type === "tv" ? "tv" : "movie";
      if (mt === "tv" && (h.season == null || h.episode == null)) {
        return false;
      }
      return true;
    })
    .sort((a, b) => {
      const diff = (Number(b.h.watchedAt) || 0) - (Number(a.h.watchedAt) || 0);
      return diff !== 0 ? diff : a.idx - b.idx;
    })
    .map(({ h }) => {
      const mt = h.media_type === "tv" ? "tv" : "movie";
      const season = mt === "tv" ? Number(h.season) : null;
      const episode = mt === "tv" ? Number(h.episode) : null;
      const _pk =
        mt === "movie" ? `movie_${h.id}` : `tv_${h.id}_s${season}e${episode}`;
      return {
        ...h,
        media_type: mt,
        season,
        episode,
        _pk,
      };
    });

  const byTitle = new Map();
  for (const entry of validEntries) {
    const titleKey = `${entry.media_type}_${entry.id}`;
    if (!byTitle.has(titleKey)) byTitle.set(titleKey, []);
    byTitle.get(titleKey).push(entry);
  }

  const result = [];
  for (const entries of byTitle.values()) {
    const latest = entries[0];
    const latestPct = Number(progress?.[latest._pk]) || 0;
    const latestCompleted = Boolean(watched?.[latest._pk]) || latestPct >= 98;

    let chosen = null;
    for (const entry of entries) {
      if (watched?.[entry._pk]) continue;
      const pct = Number(progress?.[entry._pk]) || 0;
      if (pct <= 2 || pct >= 98) continue;

      // Don't resurrect an earlier unfinished episode when the user already
      // moved forward and finished a later episode of the same series.
      if (
        latestCompleted &&
        entry.media_type === "tv" &&
        (latest.season > entry.season ||
          (latest.season === entry.season && latest.episode > entry.episode))
      ) {
        continue;
      }

      chosen = {
        ...entry,
        _progress: normalizeProgressPercent(pct),
      };
      break;
    }

    if (chosen) result.push(chosen);
  }

  result.sort(
    (a, b) => (Number(b.watchedAt) || 0) - (Number(a.watchedAt) || 0),
  );
  return result;
}

/**
 * Top-left red badge label for Continue Watching cards (e.g. "АНГИ 2", "S2 · АНГИ 4", "▶ 42:15").
 */
export function formatContinueBadge(item, { pct = 0, watchedSec = 0 } = {}) {
  const isTV =
    item?.media_type === "tv" ||
    (!item?.media_type &&
      (Boolean(item?.first_air_date) ||
        (item?.season != null && item?.episode != null)));

  if (isTV && item?.season != null && item?.episode != null) {
    const s = Number(item.season);
    const e = Number(item.episode);
    if (s > 1) return `S${s} · АНГИ ${e}`;
    return `АНГИ ${e}`;
  }

  const timeStr = formatWatchTime(watchedSec);
  if (timeStr) return `▶ ${timeStr}`;

  const cleanPct = normalizeProgressPercent(pct);
  if (cleanPct > 0) return `▶ ${cleanPct}%`;

  return "ҮРГЭЛЖЛҮҮЛЭХ";
}

/**
 * Bottom progress readout shown above the card's red progress bar.
 */
export function formatContinueStatus(
  _item,
  { pct = 0, watchedSec = 0, durationSec = 0 } = {},
) {
  const cleanPct = normalizeProgressPercent(pct);
  const ctStr = formatWatchTime(watchedSec);
  const durStr = formatWatchTime(durationSec);

  if (ctStr && durStr) {
    return {
      leftText: `${ctStr} / ${durStr}`,
      rightText: cleanPct > 0 ? `${cleanPct}%` : "",
      compactText:
        cleanPct > 0 ? `${ctStr} / ${durStr} · ${cleanPct}%` : `${ctStr} / ${durStr}`,
    };
  }

  if (ctStr) {
    return {
      leftText: ctStr,
      rightText: cleanPct > 0 ? `${cleanPct}%` : "",
      compactText: cleanPct > 0 ? `${ctStr} · ${cleanPct}%` : ctStr,
    };
  }

  if (cleanPct > 0) {
    return {
      leftText: "Үргэлжлүүлэх",
      rightText: `${cleanPct}%`,
      compactText: `${cleanPct}% үзсэн`,
    };
  }

  return {
    leftText: "",
    rightText: "",
    compactText: "",
  };
}
