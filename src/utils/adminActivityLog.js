import { storage } from "./storage";
import { getSupabase } from "./supabase";

export const ADMIN_ACTIVITY_STORAGE_KEY = "adminActivityLog_v1";
export const SUPABASE_ADMIN_LOG_PREFIX = "__config_admin_log_";
export const LEGACY_ADMIN_ID = "__legacy__";
export const LEGACY_ADMIN_LABEL = "Өмнөх бүртгэл (админ тэмдэггүй)";

const PROFILE_CACHE_KEY = "streambert_cached_profile";
const OWNER_EMAILS = new Set(["artmongolian1@gmail.com"]);
const MAX_LOCAL_EVENTS = 4000;

let _activityTableSupported = null;
const _writeQueues = new Map();

export function _resetAdminActivityStateForTests() {
  _activityTableSupported = null;
  _writeQueues.clear();
}

export function formatActivityDateKey(input = Date.now()) {
  const d =
    input instanceof Date
      ? input
      : new Date(
          typeof input === "number" && Number.isFinite(input) && input > 0
            ? input
            : typeof input === "string" && input.trim()
              ? input
              : Date.now(),
        );
  if (Number.isNaN(d.getTime())) {
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
  }
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  return `${yyyy}-${mm}-${dd}`;
}

export function parseEpisodeSubKey(subKey = "") {
  const s = String(subKey || "").trim();
  const tvMatch = s.match(/^tv_(\d+)_s(\d+)e(\d+)$/i);
  if (tvMatch) {
    return {
      mediaType: "tv",
      tmdbId: Number(tvMatch[1]),
      season: Number(tvMatch[2]),
      episode: Number(tvMatch[3]),
      targetKey: `tv_${tvMatch[1]}_s${Number(tvMatch[2])}e${Number(tvMatch[3])}`,
    };
  }
  const movieMatch = s.match(/^movie_(\d+)$/i);
  if (movieMatch) {
    return {
      mediaType: "movie",
      tmdbId: Number(movieMatch[1]),
      season: 1,
      episode: 1,
      targetKey: `movie_${movieMatch[1]}`,
    };
  }
  return null;
}

export function extractTimestampFromVideoUrl(url = "") {
  const m = String(url || "").match(/_s\d+e\d+_(\d{13})_|\/s\d+e\d+_(\d{13})_/i);
  const raw = m?.[1] || m?.[2];
  if (!raw) return null;
  const ts = Number(raw);
  if (!Number.isFinite(ts) || ts < 1_577_836_800_000 || ts > 2_524_608_000_000) {
    return null;
  }
  return ts;
}

function readCachedProfileSafe() {
  try {
    if (typeof localStorage === "undefined") return null;
    const raw = localStorage.getItem(PROFILE_CACHE_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

export async function resolveCurrentAdminActor(overrideActor = null) {
  if (overrideActor?.adminId) {
    return {
      adminId: String(overrideActor.adminId).trim(),
      adminName: String(overrideActor.adminName || "Админ").trim() || "Админ",
    };
  }

  const cached = readCachedProfileSafe();
  let sessionUser = null;
  try {
    const sb = getSupabase();
    if (sb?.auth?.getSession) {
      const { data } = await sb.auth.getSession();
      sessionUser = data?.session?.user || null;
    }
  } catch {}

  const adminId = String(sessionUser?.id || cached?.id || "").trim();
  if (!adminId) return null;

  const meta = sessionUser?.user_metadata || {};
  const profileMatches = cached && String(cached.id || "") === adminId;
  const adminName = String(
    (profileMatches ? cached.full_name || cached.username : "") ||
      meta.full_name ||
      meta.name ||
      (sessionUser?.email ? sessionUser.email.split("@")[0] : "") ||
      "Админ",
  ).trim();

  return {
    adminId,
    adminName: adminName || "Админ",
  };
}

function normalizeSources(sources) {
  const arr = Array.isArray(sources) ? sources : sources ? [sources] : [];
  return Array.from(
    new Set(arr.map((s) => String(s || "").trim()).filter(Boolean)),
  );
}

export function normalizeActivityEvent(raw) {
  if (!raw || typeof raw !== "object") return null;
  const actionType =
    raw.actionType === "hentai_add" || raw.action_type === "hentai_add"
      ? "hentai_add"
      : raw.actionType === "episode_add" || raw.action_type === "episode_add"
        ? "episode_add"
        : "";
  const targetKey = String(raw.targetKey || raw.target_key || "").trim();
  const adminId = String(raw.adminId || raw.admin_id || "").trim();
  if (!actionType || !targetKey || !adminId) return null;

  const rawTs = Number(
    raw.timestamp ??
      raw.ts ??
      (raw.created_at ? new Date(raw.created_at).getTime() : NaN),
  );
  const timestamp = Number.isFinite(rawTs) && rawTs > 0 ? rawTs : Date.now();
  const eventDate = String(
    raw.eventDate || raw.event_date || raw.date || formatActivityDateKey(timestamp),
  ).slice(0, 10);

  const rawTmdb = Number(raw.tmdbId ?? raw.tmdb_id);
  const tmdbId = Number.isFinite(rawTmdb) && rawTmdb > 0 ? rawTmdb : null;
  const rawSeason = Number(raw.season);
  const rawEpisode = Number(raw.episode);

  return {
    id: `${adminId}:${actionType}:${targetKey}`,
    adminId,
    adminName:
      String(raw.adminName || raw.admin_name || "").trim() ||
      (adminId === LEGACY_ADMIN_ID ? LEGACY_ADMIN_LABEL : "Админ"),
    eventDate: /^\d{4}-\d{2}-\d{2}$/.test(eventDate)
      ? eventDate
      : formatActivityDateKey(timestamp),
    timestamp,
    actionType,
    targetKey,
    tmdbId,
    mediaType: raw.mediaType === "movie" || raw.media_type === "movie" ? "movie" : "tv",
    title: String(raw.title || "").trim(),
    season: Number.isFinite(rawSeason) && rawSeason > 0 ? rawSeason : null,
    episode: Number.isFinite(rawEpisode) && rawEpisode > 0 ? rawEpisode : null,
    sources: normalizeSources(raw.sources || raw.source),
    isLegacy: Boolean(raw.isLegacy) || adminId === LEGACY_ADMIN_ID,
  };
}

export function mergeActivityEvent(existing, incoming) {
  if (!existing) return incoming;
  if (!incoming) return existing;
  const keepEarlier =
    existing.timestamp > 0 && incoming.timestamp > 0
      ? existing.timestamp <= incoming.timestamp
      : true;
  const base = keepEarlier ? existing : incoming;
  const other = keepEarlier ? incoming : existing;

  return {
    ...base,
    adminName:
      (other.adminName && other.adminName !== "Админ" ? other.adminName : "") ||
      base.adminName,
    title: other.title || base.title,
    tmdbId: base.tmdbId || other.tmdbId,
    season: base.season || other.season,
    episode: base.episode || other.episode,
    sources: normalizeSources([...base.sources, ...other.sources]),
    isLegacy: base.isLegacy && other.isLegacy,
  };
}

export function mergeActivityEventLists(...lists) {
  const byId = new Map();
  for (const list of lists) {
    if (!Array.isArray(list)) continue;
    for (const raw of list) {
      const ev = normalizeActivityEvent(raw);
      if (!ev) continue;
      byId.set(ev.id, mergeActivityEvent(byId.get(ev.id), ev));
    }
  }
  return Array.from(byId.values()).sort((a, b) => b.timestamp - a.timestamp);
}

export function getLocalAdminActivityEvents() {
  const saved = storage.get(ADMIN_ACTIVITY_STORAGE_KEY);
  if (!Array.isArray(saved)) return [];
  return mergeActivityEventLists(saved);
}

function saveLocalAdminActivityEvents(events) {
  const merged = mergeActivityEventLists(events).slice(0, MAX_LOCAL_EVENTS);
  storage.set(ADMIN_ACTIVITY_STORAGE_KEY, merged);
  return merged;
}

function isMissingTableError(error) {
  if (!error) return false;
  const code = String(error.code || "");
  const msg = String(error.message || error.details || "").toLowerCase();
  return (
    code === "42P01" ||
    code === "PGRST205" ||
    msg.includes("does not exist") ||
    msg.includes("could not find the table") ||
    msg.includes("schema cache")
  );
}

function toCompactSubRowEvent(ev) {
  return {
    d: ev.eventDate,
    ts: ev.timestamp,
    t: ev.actionType === "hentai_add" ? "h" : "e",
    k: ev.targetKey,
    id: ev.tmdbId,
    mt: ev.mediaType,
    ti: ev.title,
    s: ev.season,
    ep: ev.episode,
    src: ev.sources,
    an: ev.adminName,
  };
}

function parseCompactSubRowEvents(subKey, rawContent) {
  const suffix = String(subKey || "").slice(SUPABASE_ADMIN_LOG_PREFIX.length);
  const monthMatch = suffix.match(/^(.+)_(\d{4}-\d{2})$/);
  const fallbackAdminId = monthMatch ? monthMatch[1] : "";

  let parsed = null;
  try {
    parsed = typeof rawContent === "string" ? JSON.parse(rawContent) : rawContent;
  } catch {
    return [];
  }
  const items = Array.isArray(parsed)
    ? parsed
    : Array.isArray(parsed?.events)
      ? parsed.events
      : [];
  const rowAdminId = String(parsed?.adminId || fallbackAdminId || "").trim();
  const rowAdminName = String(parsed?.adminName || "").trim();

  const out = [];
  for (const item of items) {
    if (!item || typeof item !== "object") continue;
    const ev = normalizeActivityEvent({
      adminId: item.adminId || rowAdminId,
      adminName: item.an || item.adminName || rowAdminName || "Админ",
      eventDate: item.d || item.eventDate,
      timestamp: item.ts || item.timestamp,
      actionType:
        item.t === "h"
          ? "hentai_add"
          : item.t === "e"
            ? "episode_add"
            : item.actionType,
      targetKey: item.k || item.targetKey,
      tmdbId: item.id ?? item.tmdbId,
      mediaType: item.mt || item.mediaType || "tv",
      title: item.ti || item.title || "",
      season: item.s ?? item.season ?? null,
      episode: item.ep ?? item.episode ?? null,
      sources: item.src || item.sources || [],
    });
    if (ev) out.push(ev);
  }
  return out;
}

async function persistEventsToDedicatedTable(sb, events) {
  if (_activityTableSupported === false || events.length === 0) return false;
  try {
    const rows = events.map((ev) => ({
      admin_id: ev.adminId,
      admin_name: ev.adminName,
      event_date: ev.eventDate,
      action_type: ev.actionType,
      target_key: ev.targetKey,
      tmdb_id: ev.tmdbId,
      media_type: ev.mediaType,
      title: ev.title,
      season: ev.season,
      episode: ev.episode,
      sources: ev.sources,
      created_at: new Date(ev.timestamp).toISOString(),
      updated_at: new Date().toISOString(),
    }));
    const { error } = await sb
      .from("streambert_admin_activity_logs")
      .upsert(rows, { onConflict: "admin_id,action_type,target_key" });
    if (!error) {
      _activityTableSupported = true;
      return true;
    }
    if (isMissingTableError(error)) {
      _activityTableSupported = false;
    }
    return false;
  } catch {
    return false;
  }
}

async function persistEventsToSubtitlesPartition(sb, adminId, adminName, monthKey, incomingEvents) {
  const subKey = `${SUPABASE_ADMIN_LOG_PREFIX}${adminId}_${monthKey}`;
  const prevChain = _writeQueues.get(subKey) || Promise.resolve();
  const nextChain = prevChain
    .catch(() => {})
    .then(async () => {
      let existingEvents = [];
      try {
        const { data } = await sb
          .from("streambert_subtitles")
          .select("srt_content")
          .eq("sub_key", subKey)
          .maybeSingle();
        if (data?.srt_content) {
          existingEvents = parseCompactSubRowEvents(subKey, data.srt_content);
        }
      } catch {}

      const merged = mergeActivityEventLists(existingEvents, incomingEvents);
      const payload = {
        v: 1,
        adminId,
        adminName,
        month: monthKey,
        events: merged.map(toCompactSubRowEvent),
      };

      const { error } = await sb.from("streambert_subtitles").upsert(
        {
          sub_key: subKey,
          file_name: `${subKey}.json`,
          title: `Admin Log ${monthKey}`,
          srt_content: JSON.stringify(payload),
          srt_url: "",
          updated_at: Date.now(),
        },
        { onConflict: "sub_key" },
      );
      return !error;
    });
  _writeQueues.set(subKey, nextChain);
  return nextChain;
}

/**
 * Record one or more admin content additions (new hentai or new episodes).
 * Deduplicates by (adminId, actionType, targetKey) and persists to Supabase
 * (dedicated table when deployed, otherwise zero-migration per-admin monthly partition).
 */
export async function logAdminActivitiesBatch(rawEntries = [], options = {}) {
  if (!Array.isArray(rawEntries) || rawEntries.length === 0) return [];
  const actor = await resolveCurrentAdminActor(options.actor || null);
  if (!actor?.adminId) return [];

  const nowTs = Number(options.timestamp) || Date.now();
  const normalized = [];
  for (const item of rawEntries) {
    const ev = normalizeActivityEvent({
      ...item,
      adminId: actor.adminId,
      adminName: actor.adminName,
      timestamp: item.timestamp || nowTs,
      eventDate: item.eventDate || formatActivityDateKey(item.timestamp || nowTs),
    });
    if (ev) normalized.push(ev);
  }
  if (normalized.length === 0) return [];

  const dedupedBatch = mergeActivityEventLists(normalized);
  const existingLocal = getLocalAdminActivityEvents();
  saveLocalAdminActivityEvents([...existingLocal, ...dedupedBatch]);

  if (typeof window !== "undefined") {
    window.dispatchEvent(
      new CustomEvent("streambert:admin-activity-changed", {
        detail: { events: dedupedBatch },
      }),
    );
  }

  const sb = getSupabase();
  if (sb) {
    const savedTable = await persistEventsToDedicatedTable(sb, dedupedBatch);
    if (!savedTable) {
      // Group by YYYY-MM month key so each admin's partition stays compact and race-free
      const byMonth = new Map();
      for (const ev of dedupedBatch) {
        const monthKey = ev.eventDate.slice(0, 7);
        if (!byMonth.has(monthKey)) byMonth.set(monthKey, []);
        byMonth.get(monthKey).push(ev);
      }
      for (const [monthKey, monthEvents] of byMonth.entries()) {
        await persistEventsToSubtitlesPartition(
          sb,
          actor.adminId,
          actor.adminName,
          monthKey,
          monthEvents,
        ).catch(() => false);
      }
    }
  }

  return dedupedBatch;
}

export async function logAdminActivity(entry, options = {}) {
  const list = await logAdminActivitiesBatch([entry], options);
  return list[0] || null;
}

/**
 * Build legacy (pre-tracking) activity events from existing catalog + subtitle + episode meta rows
 * ONLY for target keys that don't already have an attributed admin entry.
 */
export function buildLegacyBackfillEvents({
  catalogRows = [],
  subtitleRows = [],
  epMetaRows = [],
  attributedEvents = [],
} = {}) {
  const attributedHentai = new Set();
  const attributedEpisodes = new Set();
  for (const ev of attributedEvents) {
    if (ev.actionType === "hentai_add") attributedHentai.add(ev.targetKey);
    if (ev.actionType === "episode_add") attributedEpisodes.add(ev.targetKey);
  }

  const titleByTmdbId = new Map();
  const legacyHentai = [];

  for (const row of catalogRows) {
    const itemKey = String(row.item_key || `${row.media_type || "tv"}_${row.tmdb_id || row.id || ""}`).trim();
    const tmdbId = Number(row.tmdb_id ?? row.id) || null;
    const title = String(row.custom_title || row.customTitle || row.title || row.name || "").trim();
    if (tmdbId && title) {
      titleByTmdbId.set(tmdbId, title);
    }
    if (!itemKey || attributedHentai.has(itemKey)) continue;
    const ts = Number(row.added_at ?? row.addedAt) || (row.updated_at ? new Date(row.updated_at).getTime() : 0);
    if (!ts) continue;
    const ev = normalizeActivityEvent({
      adminId: LEGACY_ADMIN_ID,
      adminName: LEGACY_ADMIN_LABEL,
      timestamp: ts,
      eventDate: formatActivityDateKey(ts),
      actionType: "hentai_add",
      targetKey: itemKey,
      tmdbId,
      mediaType: row.media_type === "movie" ? "movie" : "tv",
      title: title || itemKey,
      sources: ["catalog"],
      isLegacy: true,
    });
    if (ev) legacyHentai.push(ev);
  }

  const legacyEpMap = new Map();
  const upsertLegacyEp = (rawEv) => {
    const ev = normalizeActivityEvent(rawEv);
    if (!ev || attributedEpisodes.has(ev.targetKey)) return;
    legacyEpMap.set(ev.id, mergeActivityEvent(legacyEpMap.get(ev.id), ev));
  };

  for (const sub of subtitleRows) {
    const subKey = String(sub.sub_key || "").trim();
    if (!subKey || subKey.startsWith("__config_")) continue;
    const parsed = parseEpisodeSubKey(subKey);
    if (!parsed) continue;
    const ts = Number(sub.updated_at) || 0;
    if (!ts) continue;
    const rawTitle = String(sub.title || "")
      .replace(/\s+S\d+E\d+\s*$/i, "")
      .trim();
    const resolvedTitle = titleByTmdbId.get(parsed.tmdbId) || rawTitle || `TMDB #${parsed.tmdbId}`;
    upsertLegacyEp({
      adminId: LEGACY_ADMIN_ID,
      adminName: LEGACY_ADMIN_LABEL,
      timestamp: ts,
      eventDate: formatActivityDateKey(ts),
      actionType: "episode_add",
      targetKey: parsed.targetKey,
      tmdbId: parsed.tmdbId,
      mediaType: parsed.mediaType,
      title: resolvedTitle,
      season: parsed.season,
      episode: parsed.episode,
      sources: ["subtitle"],
      isLegacy: true,
    });
  }

  for (const metaRow of epMetaRows) {
    const subKey = String(metaRow.sub_key || "").trim();
    const m = subKey.match(/^__config_ep_meta_(\d+)$/);
    if (!m) continue;
    const tmdbId = Number(m[1]);
    let parsedJson = null;
    try {
      parsedJson =
        typeof metaRow.srt_content === "string"
          ? JSON.parse(metaRow.srt_content)
          : metaRow.srt_content;
    } catch {
      continue;
    }
    if (!parsedJson || typeof parsedJson !== "object") continue;
    const metaTitle =
      String(parsedJson.__meta_tv?.title || "").trim() ||
      titleByTmdbId.get(tmdbId) ||
      `TMDB #${tmdbId}`;
    const fallbackTs = Number(metaRow.updated_at) || 0;

    for (const [epKey, val] of Object.entries(parsedJson)) {
      const epMatch = epKey.match(/^s(\d+)e(\d+)$/i);
      if (!epMatch || !val || typeof val !== "object") continue;
      const videoUrl = String(val.videoUrl || "").trim();
      if (!videoUrl) continue;
      const season = Number(epMatch[1]);
      const episode = Number(epMatch[2]);
      const targetKey = `tv_${tmdbId}_s${season}e${episode}`;
      const ts = extractTimestampFromVideoUrl(videoUrl) || fallbackTs;
      if (!ts) continue;
      upsertLegacyEp({
        adminId: LEGACY_ADMIN_ID,
        adminName: LEGACY_ADMIN_LABEL,
        timestamp: ts,
        eventDate: formatActivityDateKey(ts),
        actionType: "episode_add",
        targetKey,
        tmdbId,
        mediaType: "tv",
        title: metaTitle,
        season,
        episode,
        sources: ["video"],
        isLegacy: true,
      });
    }
  }

  return [...legacyHentai, ...Array.from(legacyEpMap.values())];
}

/**
 * Fetch all admin activity logs, admin profiles, and optional legacy backfill data from Supabase.
 */
export async function fetchAdminActivityDataset() {
  const sb = getSupabase();
  const localEvents = getLocalAdminActivityEvents();

  if (!sb) {
    return {
      ok: true,
      storageMode: "local",
      attributedEvents: localEvents,
      legacyEvents: [],
      admins: [],
      catalogTitleMap: {},
    };
  }

  let tableEvents = [];
  let storageMode = "subtitles_partition";

  // 1. Try dedicated table if not known missing
  if (_activityTableSupported !== false) {
    try {
      const { data, error } = await sb
        .from("streambert_admin_activity_logs")
        .select("*")
        .order("created_at", { ascending: false })
        .limit(5000);
      if (!error && Array.isArray(data)) {
        _activityTableSupported = true;
        storageMode = "dedicated_table";
        tableEvents = data.map(normalizeActivityEvent).filter(Boolean);
      } else if (isMissingTableError(error)) {
        _activityTableSupported = false;
      }
    } catch {}
  }

  // 2. Parallel fetch: partition logs, profiles, lightweight catalog metadata, subtitle timestamps, ep_meta
  const [partRes, profRes, catRes, subRes, epMetaRes] = await Promise.all([
    sb
      .from("streambert_subtitles")
      .select("sub_key, srt_content, updated_at")
      .like("sub_key", `${SUPABASE_ADMIN_LOG_PREFIX}%`)
      .limit(500)
      .then((r) => r)
      .catch(() => ({ data: [] })),
    sb
      .from("streambert_profiles")
      .select("id, email, full_name, username, avatar_url, is_admin")
      .limit(500)
      .then((r) => r)
      .catch(() => ({ data: [] })),
    sb
      .from("streambert_catalog")
      .select("item_key, tmdb_id, media_type, title, name, custom_title, categories, added_at, updated_at")
      .limit(2000)
      .then((r) => r)
      .catch(() => ({ data: [] })),
    sb
      .from("streambert_subtitles")
      .select("sub_key, title, updated_at")
      .not("sub_key", "like", "__config_%")
      .limit(5000)
      .then((r) => r)
      .catch(() => ({ data: [] })),
    sb
      .from("streambert_subtitles")
      .select("sub_key, srt_content, updated_at")
      .like("sub_key", "__config_ep_meta_%")
      .limit(1000)
      .then((r) => r)
      .catch(() => ({ data: [] })),
  ]);

  const partitionEvents = [];
  if (Array.isArray(partRes?.data)) {
    for (const row of partRes.data) {
      partitionEvents.push(...parseCompactSubRowEvents(row.sub_key, row.srt_content));
    }
  }

  const attributedEvents = mergeActivityEventLists(
    tableEvents,
    partitionEvents,
    localEvents,
  );

  // Build title lookup map from catalog so every event has a crisp Mongolian title
  const catalogRows = Array.isArray(catRes?.data) ? catRes.data : [];
  const catalogTitleMap = {};
  for (const row of catalogRows) {
    const tmdbId = Number(row.tmdb_id);
    const title = String(row.custom_title || row.title || row.name || "").trim();
    if (tmdbId && title) {
      catalogTitleMap[tmdbId] = title;
    }
  }

  const enrichedAttributed = attributedEvents.map((ev) => ({
    ...ev,
    title:
      (ev.tmdbId && catalogTitleMap[ev.tmdbId]) ||
      ev.title ||
      ev.targetKey,
  }));

  const legacyEvents = buildLegacyBackfillEvents({
    catalogRows,
    subtitleRows: Array.isArray(subRes?.data) ? subRes.data : [],
    epMetaRows: Array.isArray(epMetaRes?.data) ? epMetaRes.data : [],
    attributedEvents: enrichedAttributed,
  });

  // Collect all admins from profiles + any adminId that appeared in attributed logs
  const seenAdminIds = new Set(enrichedAttributed.map((e) => e.adminId));
  const allProfiles = Array.isArray(profRes?.data) ? profRes.data : [];
  const admins = allProfiles.filter(
    (p) =>
      p.is_admin === true ||
      OWNER_EMAILS.has(String(p.email || "").trim().toLowerCase()) ||
      seenAdminIds.has(p.id),
  );

  return {
    ok: true,
    storageMode,
    attributedEvents: enrichedAttributed,
    legacyEvents,
    admins,
    catalogTitleMap,
  };
}

function parseDateKeyUtc(dateKey) {
  const [y, m, d] = String(dateKey || "").split("-").map(Number);
  if (!y || !m || !d) return null;
  return Date.UTC(y, m - 1, d);
}

function formatUtcDateKey(utcMs) {
  const d = new Date(utcMs);
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-${String(d.getUTCDate()).padStart(2, "0")}`;
}

/**
 * Pure report aggregation: filters events by date range, admin, and search query, and builds
 * KPI totals (with previous-period trend comparison), per-admin leaderboard summaries,
 * per-day per-admin breakdowns, chart series, and calendar lookup map.
 */
export function aggregateAdminActivityReport({
  attributedEvents = [],
  legacyEvents = [],
  admins = [],
  startDate = "",
  endDate = "",
  selectedAdminId = "all",
  includeLegacy = true,
  searchQuery = "",
  todayKey = formatActivityDateKey(Date.now()),
} = {}) {
  const profileMap = new Map();
  for (const p of admins) {
    if (!p?.id) continue;
    profileMap.set(p.id, {
      adminId: p.id,
      adminName:
        String(p.full_name || p.username || "").trim() ||
        (p.email ? p.email.split("@")[0] : "Админ"),
      adminEmail: String(p.email || "").trim(),
      avatarUrl: p.avatar_url || null,
      isLegacy: false,
    });
  }

  const combined = includeLegacy
    ? [...attributedEvents, ...legacyEvents]
    : [...attributedEvents];

  const resolveAdminInfo = (ev) => {
    if (ev.isLegacy || ev.adminId === LEGACY_ADMIN_ID) {
      return {
        adminId: LEGACY_ADMIN_ID,
        adminName: LEGACY_ADMIN_LABEL,
        adminEmail: "",
        avatarUrl: null,
        isLegacy: true,
      };
    }
    const prof = profileMap.get(ev.adminId);
    if (prof) return prof;
    return {
      adminId: ev.adminId,
      adminName: ev.adminName || "Админ",
      adminEmail: "",
      avatarUrl: null,
      isLegacy: false,
    };
  };

  const normQuery = String(searchQuery || "").trim().toLowerCase();
  const matchesAdminAndSearch = (ev) => {
    if (selectedAdminId && selectedAdminId !== "all" && ev.adminId !== selectedAdminId) {
      return false;
    }
    if (normQuery) {
      const info = resolveAdminInfo(ev);
      const epTag = ev.season && ev.episode ? `s${ev.season}e${ev.episode}` : "";
      const hay = `${ev.title || ""} ${ev.targetKey || ""} ${epTag} ${info.adminName || ""} ${info.adminEmail || ""} ${ev.eventDate || ""}`.toLowerCase();
      if (!hay.includes(normQuery)) return false;
    }
    return true;
  };

  // All events matching admin + search (used for calendar across months & trend comparison)
  const scopedEvents = combined.filter(matchesAdminAndSearch);

  // Filter events by date range
  const filtered = scopedEvents.filter((ev) => {
    if (startDate && ev.eventDate < startDate) return false;
    if (endDate && ev.eventDate > endDate) return false;
    return true;
  });

  // Compute previous equal-length period comparison when both startDate and endDate exist
  let hasComparison = false;
  let prevHentaiCount = 0;
  let prevEpisodeCount = 0;
  if (startDate && endDate) {
    const startUtc = parseDateKeyUtc(startDate);
    const endUtc = parseDateKeyUtc(endDate);
    if (startUtc !== null && endUtc !== null && endUtc >= startUtc) {
      const spanDays = Math.round((endUtc - startUtc) / 86_400_000) + 1;
      const prevEndKey = formatUtcDateKey(startUtc - 86_400_000);
      const prevStartKey = formatUtcDateKey(startUtc - spanDays * 86_400_000);
      hasComparison = true;
      for (const ev of scopedEvents) {
        if (ev.eventDate < prevStartKey || ev.eventDate > prevEndKey) continue;
        if (ev.actionType === "hentai_add") prevHentaiCount += 1;
        else if (ev.actionType === "episode_add") prevEpisodeCount += 1;
      }
    }
  }

  // Per-day lookup across ALL scoped events (so the calendar view can browse any month cleanly)
  const calendarByDate = {};
  for (const ev of scopedEvents) {
    if (!calendarByDate[ev.eventDate]) {
      calendarByDate[ev.eventDate] = { hentaiCount: 0, episodeCount: 0 };
    }
    if (ev.actionType === "hentai_add") {
      calendarByDate[ev.eventDate].hentaiCount += 1;
    } else if (ev.actionType === "episode_add") {
      calendarByDate[ev.eventDate].episodeCount += 1;
    }
  }

  // Per-admin summary map (seed with all known team admins when showing all & no search)
  const adminMap = new Map();
  if (selectedAdminId === "all" && !normQuery) {
    for (const [id, info] of profileMap.entries()) {
      adminMap.set(id, {
        ...info,
        hentaiCount: 0,
        episodeCount: 0,
        videoEpisodes: 0,
        subtitleEpisodes: 0,
        totalCount: 0,
        activeDaySet: new Set(),
        lastTimestamp: 0,
        lastDate: "",
      });
    }
  }

  const dayMap = new Map();
  const uniqueHentaiKeys = new Set();
  const uniqueEpisodeKeys = new Set();
  let todayHentai = 0;
  let todayEpisodes = 0;
  let videoEpisodes = 0;
  let subtitleEpisodes = 0;

  for (const ev of filtered) {
    const info = resolveAdminInfo(ev);
    if (!adminMap.has(info.adminId)) {
      adminMap.set(info.adminId, {
        ...info,
        hentaiCount: 0,
        episodeCount: 0,
        videoEpisodes: 0,
        subtitleEpisodes: 0,
        totalCount: 0,
        activeDaySet: new Set(),
        lastTimestamp: 0,
        lastDate: "",
      });
    }
    const adminRec = adminMap.get(info.adminId);
    adminRec.activeDaySet.add(ev.eventDate);
    if (ev.timestamp > adminRec.lastTimestamp) {
      adminRec.lastTimestamp = ev.timestamp;
      adminRec.lastDate = ev.eventDate;
    }

    if (!dayMap.has(ev.eventDate)) {
      dayMap.set(ev.eventDate, {
        date: ev.eventDate,
        hentaiCount: 0,
        episodeCount: 0,
        adminMap: new Map(),
      });
    }
    const dayRec = dayMap.get(ev.eventDate);
    if (!dayRec.adminMap.has(info.adminId)) {
      dayRec.adminMap.set(info.adminId, {
        ...info,
        hentaiCount: 0,
        episodeCount: 0,
        videoEpisodes: 0,
        subtitleEpisodes: 0,
        hentaiItems: [],
        episodeItems: [],
      });
    }
    const dayAdminRec = dayRec.adminMap.get(info.adminId);

    if (ev.actionType === "hentai_add") {
      adminRec.hentaiCount += 1;
      adminRec.totalCount += 1;
      dayRec.hentaiCount += 1;
      dayAdminRec.hentaiCount += 1;
      dayAdminRec.hentaiItems.push(ev);
      uniqueHentaiKeys.add(ev.targetKey);
      if (ev.eventDate === todayKey) todayHentai += 1;
    } else if (ev.actionType === "episode_add") {
      const hasVid = ev.sources?.includes("video");
      const hasSub = ev.sources?.includes("subtitle");
      adminRec.episodeCount += 1;
      if (hasVid) {
        adminRec.videoEpisodes += 1;
        dayAdminRec.videoEpisodes += 1;
        videoEpisodes += 1;
      }
      if (hasSub) {
        adminRec.subtitleEpisodes += 1;
        dayAdminRec.subtitleEpisodes += 1;
        subtitleEpisodes += 1;
      }
      adminRec.totalCount += 1;
      dayRec.episodeCount += 1;
      dayAdminRec.episodeCount += 1;
      dayAdminRec.episodeItems.push(ev);
      uniqueEpisodeKeys.add(ev.targetKey);
      if (ev.eventDate === todayKey) todayEpisodes += 1;
    }
  }

  const adminSummaries = Array.from(adminMap.values())
    .map((a) => ({
      adminId: a.adminId,
      adminName: a.adminName,
      adminEmail: a.adminEmail,
      avatarUrl: a.avatarUrl,
      isLegacy: a.isLegacy,
      hentaiCount: a.hentaiCount,
      episodeCount: a.episodeCount,
      videoEpisodes: a.videoEpisodes,
      subtitleEpisodes: a.subtitleEpisodes,
      totalCount: a.totalCount,
      activeDays: a.activeDaySet.size,
      avgPerActiveDay:
        a.activeDaySet.size > 0
          ? Number((a.totalCount / a.activeDaySet.size).toFixed(1))
          : 0,
      lastTimestamp: a.lastTimestamp,
      lastDate: a.lastDate,
    }))
    .sort((a, b) => {
      // Keep legacy bucket at bottom
      if (a.isLegacy !== b.isLegacy) return a.isLegacy ? 1 : -1;
      if (b.totalCount !== a.totalCount) return b.totalCount - a.totalCount;
      return a.adminName.localeCompare(b.adminName);
    });

  const dailyRows = Array.from(dayMap.values())
    .map((d) => ({
      date: d.date,
      hentaiCount: d.hentaiCount,
      episodeCount: d.episodeCount,
      admins: Array.from(d.adminMap.values())
        .map((ad) => ({
          ...ad,
          hentaiItems: [...ad.hentaiItems].sort((a, b) => b.timestamp - a.timestamp),
          episodeItems: [...ad.episodeItems].sort((a, b) => {
            const titleCmp = String(a.title || "").localeCompare(String(b.title || ""));
            if (titleCmp !== 0) return titleCmp;
            if ((a.season || 0) !== (b.season || 0)) return (a.season || 0) - (b.season || 0);
            return (a.episode || 0) - (b.episode || 0);
          }),
        }))
        .sort((a, b) => {
          if (a.isLegacy !== b.isLegacy) return a.isLegacy ? 1 : -1;
          return b.hentaiCount + b.episodeCount - (a.hentaiCount + a.episodeCount);
        }),
    }))
    .sort((a, b) => b.date.localeCompare(a.date));

  const chartDays = [...dailyRows]
    .slice(0, 30)
    .reverse()
    .map((d) => ({
      date: d.date,
      hentaiCount: d.hentaiCount,
      episodeCount: d.episodeCount,
    }));

  const activeRealAdmins = adminSummaries.filter(
    (a) => !a.isLegacy && a.totalCount > 0,
  ).length;

  const hentaiCount = filtered.filter((e) => e.actionType === "hentai_add").length;
  const episodeCount = filtered.filter((e) => e.actionType === "episode_add").length;

  let peakDay = null;
  for (const d of dailyRows) {
    const t = d.hentaiCount + d.episodeCount;
    if (!peakDay || t > peakDay.total) {
      peakDay = {
        date: d.date,
        hentaiCount: d.hentaiCount,
        episodeCount: d.episodeCount,
        total: t,
      };
    }
  }

  const topAdmin =
    adminSummaries.find((a) => !a.isLegacy && a.totalCount > 0) || null;

  return {
    totals: {
      hentaiCount,
      episodeCount,
      videoEpisodes,
      subtitleEpisodes,
      uniqueHentaiCount: uniqueHentaiKeys.size,
      uniqueEpisodeCount: uniqueEpisodeKeys.size,
      activeDays: dailyRows.length,
      activeAdmins: activeRealAdmins,
      todayHentai,
      todayEpisodes,
      hasComparison,
      prevHentaiCount,
      prevEpisodeCount,
      hentaiDelta: hentaiCount - prevHentaiCount,
      episodeDelta: episodeCount - prevEpisodeCount,
      peakDay,
      topAdmin,
    },
    adminSummaries,
    dailyRows,
    chartDays,
    calendarByDate,
  };
}

/**
 * Build a Mon–Sun monthly calendar grid for a given YYYY-MM month key.
 */
export function buildMonthCalendarCells(
  monthKey = "",
  calendarByDate = {},
  todayKey = formatActivityDateKey(Date.now()),
) {
  const [y, m] = String(monthKey || todayKey.slice(0, 7))
    .split("-")
    .map(Number);
  if (!y || !m) return [];

  const firstDay = new Date(y, m - 1, 1);
  const daysInMonth = new Date(y, m, 0).getDate();
  // Convert JS Sun=0..Sat=6 to Mon=0..Sun=6
  const startOffset = (firstDay.getDay() + 6) % 7;

  let maxTotal = 0;
  for (let day = 1; day <= daysInMonth; day++) {
    const key = `${y}-${String(m).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
    const rec = calendarByDate[key];
    if (rec) {
      maxTotal = Math.max(maxTotal, (rec.hentaiCount || 0) + (rec.episodeCount || 0));
    }
  }

  const cells = [];
  for (let i = 0; i < startOffset; i++) {
    cells.push({ key: `pad-start-${i}`, inMonth: false });
  }
  for (let day = 1; day <= daysInMonth; day++) {
    const date = `${y}-${String(m).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
    const rec = calendarByDate[date] || { hentaiCount: 0, episodeCount: 0 };
    const total = rec.hentaiCount + rec.episodeCount;
    let level = 0;
    if (total > 0 && maxTotal > 0) {
      const ratio = total / maxTotal;
      if (ratio >= 0.75) level = 4;
      else if (ratio >= 0.45) level = 3;
      else if (ratio >= 0.2) level = 2;
      else level = 1;
    }
    cells.push({
      key: date,
      date,
      dayNum: day,
      inMonth: true,
      isToday: date === todayKey,
      hentaiCount: rec.hentaiCount,
      episodeCount: rec.episodeCount,
      total,
      level,
    });
  }
  while (cells.length % 7 !== 0) {
    cells.push({ key: `pad-end-${cells.length}`, inMonth: false });
  }
  return cells;
}

/**
 * Format a concise Mongolian text report ready to copy & paste into Telegram / Messenger.
 */
export function buildAdminReportShareText({
  report,
  startDate = "",
  endDate = "",
} = {}) {
  if (!report) return "";
  const rangeLabel =
    startDate && endDate
      ? startDate === endDate
        ? startDate.replace(/-/g, ".")
        : `${startDate.replace(/-/g, ".")} – ${endDate.replace(/-/g, ".")}`
      : startDate
        ? `${startDate.replace(/-/g, ".")}-с хойш`
        : endDate
          ? `${endDate.replace(/-/g, ".")} хүртэл`
          : "Бүх хугацаа";

  const lines = [
    `📊 UZVERSE Админ тайлан (${rangeLabel})`,
    `Нийт: ${report.totals.hentaiCount} хентай · ${report.totals.episodeCount} анги (${report.totals.activeDays} өдөр)`,
    "",
  ];

  const activeSummaries = (report.adminSummaries || []).filter(
    (a) => a.totalCount > 0,
  );
  if (activeSummaries.length > 0) {
    lines.push("👮 Админ бүрээр:");
    activeSummaries.forEach((a, idx) => {
      lines.push(
        `${idx + 1}. ${a.adminName} — ${a.hentaiCount} хентай, ${a.episodeCount} анги (${a.activeDays} өдөр)`,
      );
    });
  }

  if ((report.dailyRows || []).length > 0) {
    lines.push("");
    lines.push("📅 Өдөр бүрээр (сүүлийн өдрүүд):");
    report.dailyRows.slice(0, 14).forEach((day) => {
      const perAdmin = day.admins
        .map((ad) => `${ad.adminName}: ${ad.hentaiCount}Х/${ad.episodeCount}А`)
        .join(", ");
      lines.push(`• ${day.date}: ${day.hentaiCount} хентай, ${day.episodeCount} анги (${perAdmin})`);
    });
  }

  return lines.join("\n");
}

function escapeCsvCell(val) {
  const s = String(val ?? "");
  if (/[",\r\n]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

export function buildAdminReportCsv(dailyRows = []) {
  const header = [
    "Огноо",
    "Админ",
    "И-мэйл",
    "Нэмсэн Хентай",
    "Нэмсэн Анги",
    "Хентай нэрс",
    "Нэмсэн ангиуд",
  ];
  const lines = [header.map(escapeCsvCell).join(",")];

  for (const day of dailyRows) {
    for (const adm of day.admins || []) {
      const hentaiList = (adm.hentaiItems || [])
        .map((h) => h.title || h.targetKey)
        .join(" | ");
      const episodeList = (adm.episodeItems || [])
        .map((ep) => {
          const epTag =
            ep.season && ep.episode ? `S${ep.season}E${ep.episode}` : ep.targetKey;
          return `${ep.title || ep.targetKey} (${epTag})`;
        })
        .join(" | ");

      lines.push(
        [
          day.date,
          adm.adminName,
          adm.adminEmail || "",
          adm.hentaiCount,
          adm.episodeCount,
          hentaiList,
          episodeList,
        ]
          .map(escapeCsvCell)
          .join(","),
      );
    }
  }

  return `\uFEFF${lines.join("\r\n")}`;
}
