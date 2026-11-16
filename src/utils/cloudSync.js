import { getSupabase } from "./supabase";

/**
 * Deterministically merge local and cloud user state without losing progress or saved titles.
 */
export function mergeUserDataSnapshots(localData = {}, remoteData = {}) {
  const localSaved =
    localData.saved && typeof localData.saved === "object" ? localData.saved : {};
  const remoteSaved =
    remoteData.saved && typeof remoteData.saved === "object"
      ? remoteData.saved
      : {};
  const mergedSaved = { ...localSaved, ...remoteSaved };

  const orderPool = [
    ...(Array.isArray(remoteData.savedOrder) ? remoteData.savedOrder : []),
    ...(Array.isArray(localData.savedOrder) ? localData.savedOrder : []),
    ...Object.keys(mergedSaved),
  ];
  const seenOrder = new Set();
  const mergedSavedOrder = [];
  for (const key of orderPool) {
    if (!mergedSaved[key] || seenOrder.has(key)) continue;
    seenOrder.add(key);
    mergedSavedOrder.push(key);
  }

  const historyMap = new Map();
  const ingestHistory = (list) => {
    if (!Array.isArray(list)) return;
    for (const entry of list) {
      if (!entry?.id) continue;
      const mt = entry.media_type || (entry.first_air_date ? "tv" : "movie");
      const key =
        mt === "tv"
          ? `tv_${entry.id}_s${entry.season ?? ""}_e${entry.episode ?? ""}`
          : `movie_${entry.id}`;
      const existing = historyMap.get(key);
      if (
        !existing ||
        (Number(entry.watchedAt) || 0) > (Number(existing.watchedAt) || 0)
      ) {
        historyMap.set(key, { ...entry, media_type: mt });
      }
    }
  };
  ingestHistory(remoteData.history);
  ingestHistory(localData.history);
  const mergedHistory = Array.from(historyMap.values())
    .sort((a, b) => (Number(b.watchedAt) || 0) - (Number(a.watchedAt) || 0))
    .slice(0, 100);

  const localProgress =
    localData.progress && typeof localData.progress === "object"
      ? localData.progress
      : {};
  const remoteProgress =
    remoteData.progress && typeof remoteData.progress === "object"
      ? remoteData.progress
      : {};
  const mergedProgress = { ...remoteProgress };
  for (const [k, v] of Object.entries(localProgress)) {
    const lv = Number(v) || 0;
    const rv = Number(mergedProgress[k]) || 0;
    if (lv > rv) mergedProgress[k] = lv;
  }

  const localWatched =
    localData.watched && typeof localData.watched === "object"
      ? localData.watched
      : {};
  const remoteWatched =
    remoteData.watched && typeof remoteData.watched === "object"
      ? remoteData.watched
      : {};
  const mergedWatched = { ...remoteWatched };
  for (const [k, v] of Object.entries(localWatched)) {
    if (v) mergedWatched[k] = true;
  }

  return {
    saved: mergedSaved,
    savedOrder: mergedSavedOrder,
    history: mergedHistory,
    progress: mergedProgress,
    watched: mergedWatched,
  };
}

export async function fetchCloudUserData(userId) {
  const sb = getSupabase();
  if (!sb || !userId) return null;
  try {
    const { data, error } = await sb
      .from("streambert_user_data")
      .select("saved, saved_order, history, progress, watched, updated_at")
      .eq("user_id", userId)
      .maybeSingle();

    if (error || !data) return null;
    return {
      saved: data.saved || {},
      savedOrder: Array.isArray(data.saved_order) ? data.saved_order : [],
      history: Array.isArray(data.history) ? data.history : [],
      progress: data.progress || {},
      watched: data.watched || {},
      updatedAt: data.updated_at || null,
    };
  } catch {
    return null;
  }
}

export async function saveCloudUserData(userId, snapshot) {
  const sb = getSupabase();
  if (!sb || !userId || !snapshot) return { ok: false };
  try {
    const { error } = await sb.from("streambert_user_data").upsert(
      {
        user_id: userId,
        saved: snapshot.saved || {},
        saved_order: Array.isArray(snapshot.savedOrder)
          ? snapshot.savedOrder
          : [],
        history: Array.isArray(snapshot.history)
          ? snapshot.history.slice(0, 100)
          : [],
        progress: snapshot.progress || {},
        watched: snapshot.watched || {},
        updated_at: new Date().toISOString(),
      },
      { onConflict: "user_id" },
    );
    return { ok: !error, error: error?.message };
  } catch (err) {
    return { ok: false, error: err?.message };
  }
}
