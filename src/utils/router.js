import {
  getAdminItem,
  isCatalogItemVisibleOnSite,
  canCurrentUserAccessAnime,
  canCurrentUserAccessAdminMovies,
  ensureAdminCatalogSynced,
  hasCompletedInitialCatalogSync,
} from "./adminCatalog";
import { isSupabaseReady } from "./supabase";

const VALID_STATIC_PAGES = new Set([
  "library",
  "settings",
  "admin",
  "downloads",
  "social",
]);

function useHashRouting() {
  if (typeof window === "undefined") return false;
  return window.location.protocol === "file:";
}

/**
 * Parse a pathname + optional search string (e.g. "/tv/1399?s=2&e=4") into an app route object.
 */
export function parseRoutePath(rawPath = "/", rawSearch = "") {
  let cleanPath = String(rawPath || "/").trim();
  let queryStr = String(rawSearch || "").replace(/^\?/, "");

  const qIdx = cleanPath.indexOf("?");
  if (qIdx !== -1) {
    if (!queryStr) queryStr = cleanPath.slice(qIdx + 1);
    cleanPath = cleanPath.slice(0, qIdx);
  }

  cleanPath = cleanPath.replace(/^#/, "").replace(/\/+$/, "") || "/";
  const parts = cleanPath.split("/").filter(Boolean);
  const params = new URLSearchParams(queryStr);

  if (parts.length === 0) {
    return { page: "home", category: "all" };
  }

  if (parts[0] === "category" && parts[1]) {
    return { page: "home", category: decodeURIComponent(parts[1]) };
  }

  if (parts[0] === "movie" && parts[1]) {
    const id = Number(parts[1]);
    if (Number.isFinite(id) && id > 0) {
      return { page: "movie", mediaType: "movie", id };
    }
  }

  if (parts[0] === "tv" && parts[1]) {
    const id = Number(parts[1]);
    if (Number.isFinite(id) && id > 0) {
      const s = Number(params.get("s"));
      const e = Number(params.get("e"));
      return {
        page: "tv",
        mediaType: "tv",
        id,
        season: Number.isFinite(s) && s > 0 ? s : null,
        episode: Number.isFinite(e) && e > 0 ? e : null,
      };
    }
  }

  if (VALID_STATIC_PAGES.has(parts[0])) {
    return { page: parts[0] };
  }

  return { page: "home", category: "all" };
}

export function getCurrentRouteFromLocation() {
  if (typeof window === "undefined") return { page: "home", category: "all" };
  if (useHashRouting()) {
    const h = window.location.hash || "#/";
    return parseRoutePath(h);
  }
  return parseRoutePath(window.location.pathname, window.location.search);
}

/**
 * Convert an internal app route/state into a canonical URL path string.
 */
export function routeToPath({
  page = "home",
  category = "all",
  selected = null,
  episode = null,
} = {}) {
  if (page === "movie" && selected?.id) {
    return `/movie/${selected.id}`;
  }
  if (page === "tv" && selected?.id) {
    const s = episode?.season ?? selected?._initialSeason;
    const e = episode?.episode ?? selected?._initialEpisode;
    if (s && e) return `/tv/${selected.id}?s=${s}&e=${e}`;
    return `/tv/${selected.id}`;
  }
  if (page === "home") {
    return category && category !== "all"
      ? `/category/${encodeURIComponent(category)}`
      : "/";
  }
  if (VALID_STATIC_PAGES.has(page)) {
    return `/${page}`;
  }
  return "/";
}

export function syncBrowserUrl(routeOpts, { replace = false } = {}) {
  if (typeof window === "undefined" || !window.history?.pushState) return;
  const target = routeToPath(routeOpts);

  if (useHashRouting()) {
    const nextHash = `#${target}`;
    if (window.location.hash !== nextHash) {
      if (replace) {
        window.history.replaceState(null, "", nextHash);
      } else {
        window.history.pushState(null, "", nextHash);
      }
    }
    return;
  }

  const current = `${window.location.pathname}${window.location.search}`;
  // Preserve Supabase OAuth / recovery tokens in hash/search until Auth SDK reads them
  const searchParams = new URLSearchParams(window.location.search);
  const hasAuthHash =
    window.location.hash.includes("access_token=") ||
    window.location.hash.includes("refresh_token=") ||
    window.location.hash.includes("type=recovery");
  if (
    window.location.pathname === "/" &&
    (hasAuthHash || searchParams.has("code"))
  ) {
    return;
  }

  if (current !== target) {
    if (replace) {
      window.history.replaceState(null, "", target);
    } else {
      window.history.pushState(null, "", target);
    }
  }
}

export async function fetchMediaItemForRoute(route, secondArg = null, options = {}) {
  if (!route?.id || (route.mediaType !== "movie" && route.mediaType !== "tv")) {
    return null;
  }
  const opts =
    secondArg && typeof secondArg === "object" ? secondArg : options || {};
  const allowHidden = Boolean(opts.allowHidden);
  const allowAnime =
    opts.allowAnime !== undefined
      ? Boolean(opts.allowAnime)
      : allowHidden || canCurrentUserAccessAnime();
  const allowAdminMovies =
    opts.allowAdminMovies !== undefined
      ? Boolean(opts.allowAdminMovies)
      : allowHidden || canCurrentUserAccessAdminMovies();

  let adminMatch = getAdminItem(route.mediaType, route.id);
  if (!adminMatch && !hasCompletedInitialCatalogSync() && isSupabaseReady()) {
    await ensureAdminCatalogSynced();
    adminMatch = getAdminItem(route.mediaType, route.id);
  }
  if (!adminMatch) {
    return null;
  }
  if (
    !allowHidden &&
    !isCatalogItemVisibleOnSite(adminMatch, { allowAnime, allowAdminMovies })
  ) {
    return null;
  }

  const item = { ...adminMatch };
  if (route.mediaType === "tv") {
    if (route.season) item._initialSeason = route.season;
    if (route.episode) item._initialEpisode = route.episode;
  }
  return item;
}
