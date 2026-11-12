import { storage } from "./storage";
import { getSupabase } from "./supabase";

export const ADMIN_CATALOG_KEY = "adminCatalog";

export const ADMIN_CATEGORIES = [
  { id: "featured", label: "Онцлох (Нүүр хуудасны эхэнд)" },
  { id: "kdrama", label: "К-Драма" },
  { id: "cdrama", label: "Хятад драма" },
  { id: "jdrama", label: "Япон драма & Анимэ" },
  { id: "movies", label: "Кино" },
  { id: "series", label: "Цуврал" },
  { id: "top10", label: "Шилдэг 10" },
];

function itemToDbRow(entry) {
  const mediaType = entry.media_type || (entry.first_air_date ? "tv" : "movie");
  return {
    item_key: `${mediaType}_${entry.id}`,
    tmdb_id: Number(entry.id),
    media_type: mediaType,
    title: entry.title || "",
    name: entry.name || entry.title || "",
    original_title: entry.originalTitle || entry.title || "",
    overview: entry.overview || "",
    poster_path: entry.poster_path || null,
    backdrop_path: entry.backdrop_path || null,
    vote_average: Number(entry.vote_average) || 0,
    release_date: entry.release_date || "",
    first_air_date: entry.first_air_date || "",
    origin_country: Array.isArray(entry.origin_country)
      ? entry.origin_country
      : [],
    categories:
      Array.isArray(entry.categories) && entry.categories.length > 0
        ? entry.categories
        : ["featured"],
    is_hero: Boolean(entry.isHero),
    custom_title: entry.customTitle || "",
    custom_overview: entry.customOverview || "",
    custom_video_url: entry.customVideoUrl || "",
    added_at: Number(entry.addedAt) || Date.now(),
    updated_at: new Date().toISOString(),
  };
}

function dbRowToItem(row) {
  return {
    id: Number(row.tmdb_id),
    media_type: row.media_type,
    title: row.custom_title || row.title || row.name || "",
    name: row.custom_title || row.name || row.title || "",
    originalTitle: row.original_title || row.title || row.name || "",
    overview: row.custom_overview || row.overview || "",
    poster_path: row.poster_path || null,
    backdrop_path: row.backdrop_path || null,
    vote_average: Number(row.vote_average) || 0,
    release_date: row.release_date || row.first_air_date || "",
    first_air_date: row.first_air_date || row.release_date || "",
    origin_country: Array.isArray(row.origin_country) ? row.origin_country : [],
    categories:
      Array.isArray(row.categories) && row.categories.length > 0
        ? row.categories
        : ["featured"],
    isHero: Boolean(row.is_hero),
    customTitle: row.custom_title || "",
    customOverview: row.custom_overview || "",
    customVideoUrl: row.custom_video_url || "",
    addedAt: Number(row.added_at) || Date.now(),
    _adminAdded: true,
  };
}

export function getAdminCatalog() {
  const list = storage.get(ADMIN_CATALOG_KEY);
  return Array.isArray(list) ? list : [];
}

export function saveAdminCatalog(list) {
  storage.set(ADMIN_CATALOG_KEY, list);
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent("streambert:admin-catalog-changed"));
  }
}

export async function pushLocalCatalogToSupabase(localList = null) {
  const sb = getSupabase();
  if (!sb) return { ok: false, count: 0 };
  const items = Array.isArray(localList) ? localList : getAdminCatalog();
  if (items.length === 0) return { ok: true, count: 0 };

  try {
    const rows = items.map(itemToDbRow);
    const { error } = await sb
      .from("streambert_catalog")
      .upsert(rows, { onConflict: "item_key" });
    if (error) return { ok: false, error: error.message, count: 0 };
    return { ok: true, count: rows.length };
  } catch (err) {
    return { ok: false, error: err?.message, count: 0 };
  }
}

export async function syncAdminCatalogFromSupabase() {
  const sb = getSupabase();
  if (!sb) return getAdminCatalog();

  try {
    const { data, error } = await sb
      .from("streambert_catalog")
      .select("*")
      .order("added_at", { ascending: false });

    if (error || !Array.isArray(data)) {
      return getAdminCatalog();
    }

    const localList = getAdminCatalog();
    // If Supabase table is empty but local has items, seed Supabase with local items
    if (data.length === 0 && localList.length > 0) {
      await pushLocalCatalogToSupabase(localList);
      return localList;
    }

    const remoteItems = data.map(dbRowToItem);
    saveAdminCatalog(remoteItems);
    return remoteItems;
  } catch {
    return getAdminCatalog();
  }
}

if (typeof window !== "undefined") {
  syncAdminCatalogFromSupabase();
  window.addEventListener("streambert:supabase-config-changed", () => {
    syncAdminCatalogFromSupabase();
  });
}

export function addOrUpdateAdminItem(tmdbItem, options = {}) {
  const list = getAdminCatalog();
  const media_type =
    tmdbItem.media_type || (tmdbItem.first_air_date ? "tv" : "movie");
  const key = `${media_type}_${tmdbItem.id}`;

  const customTitle = (options.customTitle || "").trim();
  const customOverview = (options.customOverview || "").trim();
  const customVideoUrl = (options.customVideoUrl || "").trim();
  const poster_path =
    options.posterPath !== undefined
      ? (options.posterPath || "").trim() || null
      : tmdbItem.poster_path || null;
  const backdrop_path =
    options.backdropPath !== undefined
      ? (options.backdropPath || "").trim() || null
      : tmdbItem.backdrop_path || null;
  const categories =
    Array.isArray(options.categories) && options.categories.length > 0
      ? options.categories
      : ["featured"];
  const isHero = !!options.isHero;

  const entry = {
    id: tmdbItem.id,
    media_type,
    title: customTitle || tmdbItem.title || tmdbItem.name || "",
    name: customTitle || tmdbItem.name || tmdbItem.title || "",
    originalTitle: tmdbItem.originalTitle || tmdbItem.title || tmdbItem.name || "",
    overview: customOverview || tmdbItem.overview || "",
    poster_path,
    backdrop_path,
    originalPosterPath:
      tmdbItem.originalPosterPath !== undefined
        ? tmdbItem.originalPosterPath
        : tmdbItem.poster_path || null,
    originalBackdropPath:
      tmdbItem.originalBackdropPath !== undefined
        ? tmdbItem.originalBackdropPath
        : tmdbItem.backdrop_path || null,
    vote_average: tmdbItem.vote_average || 0,
    release_date: tmdbItem.release_date || tmdbItem.first_air_date || "",
    first_air_date: tmdbItem.first_air_date || tmdbItem.release_date || "",
    origin_country: tmdbItem.origin_country || [],
    categories,
    isHero,
    customTitle,
    customOverview,
    customVideoUrl,
    addedAt: Date.now(),
    _adminAdded: true,
  };

  let nextList = list.map((item) =>
    isHero ? { ...item, isHero: false } : item,
  );

  const existingIdx = nextList.findIndex(
    (item) => `${item.media_type}_${item.id}` === key,
  );
  if (existingIdx >= 0) {
    nextList[existingIdx] = { ...nextList[existingIdx], ...entry };
  } else {
    nextList = [entry, ...nextList];
  }

  saveAdminCatalog(nextList);

  // Sync to Supabase asynchronously
  const sb = getSupabase();
  if (sb) {
    (async () => {
      try {
        if (isHero) {
          await sb
            .from("streambert_catalog")
            .update({ is_hero: false })
            .eq("is_hero", true)
            .neq("item_key", key);
        }
        await sb
          .from("streambert_catalog")
          .upsert(itemToDbRow(entry), { onConflict: "item_key" });
      } catch {}
    })();
  }

  return nextList;
}

export function removeAdminItem(mediaType, id) {
  const list = getAdminCatalog();
  const key = `${mediaType}_${id}`;
  const nextList = list.filter((i) => `${i.media_type}_${i.id}` !== key);
  saveAdminCatalog(nextList);

  const sb = getSupabase();
  if (sb) {
    sb.from("streambert_catalog")
      .delete()
      .eq("item_key", key)
      .then(() => {})
      .catch(() => {});
  }

  return nextList;
}

export function getAdminItem(mediaType, id) {
  const list = getAdminCatalog();
  const key = `${mediaType}_${id}`;
  return list.find((i) => `${i.media_type}_${i.id}` === key) || null;
}
