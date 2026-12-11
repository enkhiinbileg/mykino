import { useState, useEffect, useRef, useCallback } from "react";
import { createPortal } from "react-dom";
import {
  HomeIcon,
  FilmIcon,
  TVIcon,
  CrownIcon,
  SlidersIcon,
  CloseIcon,
  StarIcon,
  FacebookIcon,
  ExternalLinkIcon,
} from "./Icons";
import { FACEBOOK_PAGE_URL, openSocialLink } from "../utils/socialLinks";
import {
  RATING_FILTER_OPTIONS,
  formatYearFilterLabel,
  formatRatingFilterLabel,
  getPublicAdminCatalog,
  isAdultCatalogItem,
  HENTAI_ONLY_MODE,
  HENTAI_GENRES,
  HENTAI_NAV_GENRES,
  ADULT_MOVIE_CATEGORY_ID,
  ADULT_MOVIE_GENRES,
  KINO_CATEGORY_ID,
  KINO_GENRES,
  isHentaiOnlyMode,
  isHentaiCatalogItem,
  isAdultMovieCatalogItem,
  isAdminMovieCatalogItem,
  isAnimeCatalogItem,
  canCurrentUserAccessAnime,
  canCurrentUserAccessAdminMovies,
} from "../utils/adminCatalog";

export const FULL_NAV_CATEGORIES = [
  { id: "all", label: "Нүүр" },
  { id: "kdrama", label: "К-Драма" },
  { id: "cdrama", label: "Хятад драма" },
  { id: "jdrama", label: "Япон драма" },
  { id: "movies", label: "Кино" },
  { id: "series", label: "Цуврал" },
  { id: "top10", label: "Шилдэг 10" },
  { id: "hentai", label: "Хентай" },
  { id: ADULT_MOVIE_CATEGORY_ID, label: "18+ Кино" },
];

const ADULT_MOVIE_SHEET_ITEM = {
  id: ADULT_MOVIE_CATEGORY_ID,
  label: "18+ Кино",
  shortLabel: "18+ Кино",
  enLabel: "18+ MOVIES",
  keywords: [
    "18+",
    "кино",
    "насанд хүрэгчдийн",
    "эротик",
    "солонгос 18+",
    "япон 18+",
    "adult",
    "movie",
    "jav",
  ],
};

export const HENTAI_NAV_CATEGORIES = [
  { id: "all", label: "Нүүр" },
  { id: ADULT_MOVIE_CATEGORY_ID, label: "18+ Кино" },
  ...HENTAI_NAV_GENRES.map((g) => ({ id: g.id, label: g.shortLabel })),
];

export const ALL_HENTAI_SHEET_CATEGORIES = [
  { id: "all", label: "Нүүр", enLabel: "HOME", keywords: ["нүүр", "all", "home"] },
  ADULT_MOVIE_SHEET_ITEM,
  ...HENTAI_GENRES.map((g) => ({
    id: g.id,
    label: g.label,
    shortLabel: g.shortLabel,
    enLabel: g.enLabel,
    keywords: g.keywords || [],
  })),
];

export const NAV_CATEGORIES = HENTAI_ONLY_MODE
  ? HENTAI_NAV_CATEGORIES
  : FULL_NAV_CATEGORIES;

const PRIVATE_ANIME_SHEET_ITEM = {
  id: "anime",
  label: "Анимэ",
  shortLabel: "Анимэ",
  enLabel: "ANIME",
  keywords: ["анимэ", "anime", "япон", "цуврал"],
};

const ADMIN_KINO_SHEET_ITEM = {
  id: KINO_CATEGORY_ID,
  label: "Кино (Админ)",
  shortLabel: "🎬 Кино",
  enLabel: "MOVIES (ADMIN)",
  keywords: [
    "кино",
    "цуврал",
    "энгийн кино",
    "драма",
    "тулаант",
    "инээдмийн",
    "movie",
    "kino",
    "admin",
  ],
};

export function getNavCategories({
  allowAnime = canCurrentUserAccessAnime(),
  allowAdminMovies = canCurrentUserAccessAdminMovies(),
} = {}) {
  if (!isHentaiOnlyMode()) {
    const out = [...FULL_NAV_CATEGORIES];
    if (allowAdminMovies) {
      out.splice(1, 0, { id: KINO_CATEGORY_ID, label: "🎬 Кино" });
    }
    if (!allowAnime) return out;
    const hentaiIdx = out.findIndex((c) => c.id === "hentai");
    if (hentaiIdx === -1) {
      return [...out, { id: "anime", label: "Анимэ" }];
    }
    return [
      ...out.slice(0, hentaiIdx),
      { id: "anime", label: "Анимэ" },
      ...out.slice(hentaiIdx),
    ];
  }
  return [
    { id: "all", label: "Нүүр" },
    { id: ADULT_MOVIE_CATEGORY_ID, label: "18+ Кино" },
    ...(allowAdminMovies ? [{ id: KINO_CATEGORY_ID, label: "🎬 Кино" }] : []),
    ...(allowAnime ? [{ id: "anime", label: "Анимэ" }] : []),
    ...HENTAI_NAV_GENRES.map((g) => ({ id: g.id, label: g.shortLabel })),
  ];
}

export function getAllSheetCategories({
  allowAnime = canCurrentUserAccessAnime(),
  allowAdminMovies = canCurrentUserAccessAdminMovies(),
} = {}) {
  if (!isHentaiOnlyMode()) {
    const out = [...FULL_NAV_CATEGORIES];
    if (allowAdminMovies) {
      out.splice(1, 0, ADMIN_KINO_SHEET_ITEM);
    }
    if (!allowAnime) return out;
    const hentaiIdx = out.findIndex((c) => c.id === "hentai");
    if (hentaiIdx === -1) {
      return [...out, PRIVATE_ANIME_SHEET_ITEM];
    }
    return [
      ...out.slice(0, hentaiIdx),
      PRIVATE_ANIME_SHEET_ITEM,
      ...out.slice(hentaiIdx),
    ];
  }
  return [
    { id: "all", label: "Нүүр", enLabel: "HOME", keywords: ["нүүр", "all", "home"] },
    ADULT_MOVIE_SHEET_ITEM,
    ...(allowAdminMovies ? [ADMIN_KINO_SHEET_ITEM] : []),
    ...(allowAnime ? [PRIVATE_ANIME_SHEET_ITEM] : []),
    ...HENTAI_GENRES.map((g) => ({
      id: g.id,
      label: g.label,
      shortLabel: g.shortLabel,
      enLabel: g.enLabel,
      keywords: g.keywords || [],
    })),
  ];
}

export function GridMenuIcon({ size = 15 }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.1"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <rect x="3" y="3" width="7" height="7" rx="1.8" />
      <rect x="14" y="3" width="7" height="7" rx="1.8" />
      <rect x="3" y="14" width="7" height="7" rx="1.8" />
      <rect x="14" y="14" width="7" height="7" rx="1.8" />
    </svg>
  );
}

function ChevronDownIcon({ size = 13 }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <polyline points="6 9 12 15 18 9" />
    </svg>
  );
}

function CheckIcon({ size = 13 }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="3"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <polyline points="20 6 9 17 4 12" />
    </svg>
  );
}

const HENTAI_GENRE_META = Object.fromEntries(
  HENTAI_GENRES.map((g) => [
    g.id,
    {
      subtitle: g.subtitle,
      accent: g.accent,
      accentBg: g.accentBg,
      monogram: g.monogram,
      adult: true,
    },
  ]),
);

const ADULT_MOVIE_GENRE_META = Object.fromEntries(
  ADULT_MOVIE_GENRES.map((g) => [
    g.id,
    {
      subtitle: g.subtitle,
      accent: g.accent,
      accentBg: g.accentBg,
      monogram: g.monogram,
      adult: true,
    },
  ]),
);

const KINO_GENRE_META = Object.fromEntries(
  KINO_GENRES.map((g) => [
    g.id,
    {
      subtitle: g.subtitle,
      accent: g.accent,
      accentBg: g.accentBg,
      monogram: g.monogram,
    },
  ]),
);

const CATEGORY_META = {
  all: {
    subtitle: "Бүх онцлох кино & цуврал",
    hentaiSubtitle: "Бүх онцлох Хентай төрлүүд",
    accent: "#e50914",
    accentBg: "rgba(229, 9, 20, 0.16)",
    icon: () => <HomeIcon />,
    fullWidth: true,
  },
  kino: {
    subtitle: "Бүх төрлийн кино · Зөвхөн Админд",
    accent: "#2dd4bf",
    accentBg: "rgba(20, 184, 166, 0.18)",
    icon: () => <FilmIcon />,
  },
  anime: {
    subtitle: "Тусгай эрхтэй анимэ сан",
    accent: "#818cf8",
    accentBg: "rgba(99, 102, 241, 0.18)",
    monogram: "AN",
  },
  ...HENTAI_GENRE_META,
  ...ADULT_MOVIE_GENRE_META,
  ...KINO_GENRE_META,
  kdrama: {
    subtitle: "Солонгос олон ангит",
    accent: "#fb7185",
    accentBg: "rgba(244, 63, 94, 0.15)",
    monogram: "KR",
  },
  cdrama: {
    subtitle: "Хятад драма & түүхэн",
    accent: "#fbbf24",
    accentBg: "rgba(245, 158, 11, 0.15)",
    monogram: "CN",
  },
  jdrama: {
    subtitle: "Япон драма & Анимэ",
    accent: "#a78bfa",
    accentBg: "rgba(139, 92, 246, 0.16)",
    monogram: "JP",
  },
  movies: {
    subtitle: "Бүрэн хэмжээний кино",
    accent: "#38bdf8",
    accentBg: "rgba(56, 189, 248, 0.15)",
    icon: () => <FilmIcon />,
  },
  series: {
    subtitle: "Олон ангит цувралууд",
    accent: "#34d399",
    accentBg: "rgba(16, 185, 129, 0.15)",
    icon: () => <TVIcon />,
  },
  top10: {
    subtitle: "Хамгийн эрэлттэй",
    accent: "#f5c518",
    accentBg: "rgba(245, 197, 24, 0.16)",
    icon: () => <CrownIcon size={17} />,
  },
  hentai: {
    subtitle: "Насанд хүрэгчдийн анимэ",
    accent: "#e879f9",
    accentBg: "rgba(217, 70, 239, 0.15)",
    monogram: "18+",
    adult: true,
  },
  adult: {
    subtitle: "Насанд хүрэгчдийн кино & цуврал",
    accent: "#f43f5e",
    accentBg: "rgba(244, 63, 94, 0.2)",
    monogram: "18+",
    adult: true,
  },
};

function syncSheetDerivedCategoryLabels() {
  const byId = new Map(HENTAI_GENRES.map((g) => [g.id, g]));
  for (const item of HENTAI_NAV_CATEGORIES) {
    const g = byId.get(item.id);
    if (g) item.label = g.shortLabel;
  }
  for (const item of ALL_HENTAI_SHEET_CATEGORIES) {
    const g = byId.get(item.id);
    if (g) {
      item.label = g.label;
      item.shortLabel = g.shortLabel;
    }
  }
  for (const g of HENTAI_GENRES) {
    if (CATEGORY_META[g.id]) {
      CATEGORY_META[g.id].subtitle = g.subtitle;
    }
  }
}

if (typeof window !== "undefined") {
  window.addEventListener(
    "streambert:hentai-categories-changed",
    syncSheetDerivedCategoryLabels,
  );
}

function scrollMainToTop() {
  if (typeof document === "undefined") return;
  const mainEl = document.querySelector(".main");
  if (mainEl && typeof mainEl.scrollTo === "function") {
    mainEl.scrollTo({ top: 0, behavior: "smooth" });
  }
}

function BottomSheet({ open, onClose, title, headerRight, footer, children, className = "" }) {
  const [dragY, setDragY] = useState(0);
  const dragStartRef = useRef(null);

  useEffect(() => {
    if (!open) {
      setDragY(0);
      return;
    }
    const onKeyDown = (e) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);

    // Lock background scroll container while sheet is open
    const mainEl = document.querySelector(".main");
    const prevOverflow = mainEl ? mainEl.style.overflowY : "";
    if (mainEl) mainEl.style.overflowY = "hidden";

    return () => {
      window.removeEventListener("keydown", onKeyDown);
      if (mainEl) mainEl.style.overflowY = prevOverflow;
    };
  }, [open, onClose]);

  if (!open || typeof document === "undefined") return null;

  const handleTouchStart = (e) => {
    const touch = e.touches?.[0];
    if (!touch) return;
    dragStartRef.current = { y: touch.clientY, time: Date.now() };
  };

  const handleTouchMove = (e) => {
    if (!dragStartRef.current) return;
    const touch = e.touches?.[0];
    if (!touch) return;
    const dy = touch.clientY - dragStartRef.current.y;
    if (dy > 0) {
      setDragY(dy);
    }
  };

  const handleTouchEnd = () => {
    if (!dragStartRef.current) return;
    const elapsed = Math.max(1, Date.now() - dragStartRef.current.time);
    const velocity = dragY / elapsed;
    dragStartRef.current = null;
    if (dragY > 75 || (dragY > 28 && velocity > 0.45)) {
      setDragY(0);
      onClose();
    } else {
      setDragY(0);
    }
  };

  const sheetNode = (
    <div
      className="kat-sheet-backdrop"
      onClick={onClose}
      role="presentation"
    >
      <div
        className={`kat-sheet${className ? ` ${className}` : ""}`}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        onClick={(e) => e.stopPropagation()}
        style={
          dragY > 0
            ? {
                transform: `translateY(${dragY}px)`,
                transition: "none",
              }
            : undefined
        }
      >
        <div
          className="kat-sheet-grab-area"
          onTouchStart={handleTouchStart}
          onTouchMove={handleTouchMove}
          onTouchEnd={handleTouchEnd}
        >
          <span className="kat-sheet-handle" aria-hidden="true" />
          <div className="kat-sheet-header">
            <h2 className="kat-sheet-title">{title}</h2>
            <div className="kat-sheet-header-actions">
              {headerRight}
              <button
                type="button"
                className="kat-sheet-close"
                onClick={onClose}
                aria-label="Хаах"
              >
                <CloseIcon />
              </button>
            </div>
          </div>
        </div>
        <div className="kat-sheet-body">{children}</div>
        {footer && <div className="kat-sheet-footer">{footer}</div>}
      </div>
    </div>
  );

  return createPortal(sheetNode, document.body);
}

function computeCatalogCategoryCounts(
  allowAnime = canCurrentUserAccessAnime(),
  allowAdminMovies = canCurrentUserAccessAdminMovies(),
) {
  const items = getPublicAdminCatalog(null, { allowAnime, allowAdminMovies }) || [];
  const hentaiOnly = isHentaiOnlyMode();
  const categories = getAllSheetCategories({ allowAnime, allowAdminMovies });
  const counts = {
    all: hentaiOnly
      ? items.filter((a) => isHentaiCatalogItem(a)).length
      : items.filter((a) => !isAdultCatalogItem(a) && !isAnimeCatalogItem(a)).length,
  };
  for (const cat of categories) {
    if (cat.id === "all") continue;
    if (cat.id === "anime") {
      counts.anime = items.filter((a) => isAnimeCatalogItem(a)).length;
      continue;
    }
    if (cat.id === ADULT_MOVIE_CATEGORY_ID) {
      counts[ADULT_MOVIE_CATEGORY_ID] = items.filter((a) =>
        isAdultMovieCatalogItem(a),
      ).length;
      continue;
    }
    if (cat.id === KINO_CATEGORY_ID) {
      counts[KINO_CATEGORY_ID] = items.filter((a) =>
        isAdminMovieCatalogItem(a),
      ).length;
      continue;
    }
    counts[cat.id] = items.filter((a) =>
      (a.categories || []).includes(cat.id),
    ).length;
  }
  for (const g of ADULT_MOVIE_GENRES) {
    counts[g.id] = items.filter(
      (a) => isAdultMovieCatalogItem(a) && (a.categories || []).includes(g.id),
    ).length;
  }
  if (allowAdminMovies) {
    for (const g of KINO_GENRES) {
      counts[g.id] = items.filter(
        (a) => isAdminMovieCatalogItem(a) && (a.categories || []).includes(g.id),
      ).length;
    }
  }
  return counts;
}

export function CategoryBottomSheet({
  open,
  onClose,
  activeCategory = "all",
  onSelectCategory,
  onOpenSocial = null,
  categoryCounts = null,
  canAccessAnime = undefined,
  canAccessAdminMovies = undefined,
}) {
  const allowAnime =
    canAccessAnime !== undefined
      ? Boolean(canAccessAnime)
      : canCurrentUserAccessAnime();
  const allowAdminMovies =
    canAccessAdminMovies !== undefined
      ? Boolean(canAccessAdminMovies)
      : canCurrentUserAccessAdminMovies();
  const [liveCounts, setLiveCounts] = useState(() =>
    categoryCounts
      ? categoryCounts
      : computeCatalogCategoryCounts(allowAnime, allowAdminMovies),
  );
  const [sheetQuery, setSheetQuery] = useState("");
  const [, setLabelsTick] = useState(0);

  useEffect(() => {
    const syncLabels = () => {
      const byId = new Map(HENTAI_GENRES.map((g) => [g.id, g]));
      for (const item of HENTAI_NAV_CATEGORIES) {
        const g = byId.get(item.id);
        if (g) item.label = g.shortLabel;
      }
      for (const item of ALL_HENTAI_SHEET_CATEGORIES) {
        const g = byId.get(item.id);
        if (g) {
          item.label = g.label;
          item.shortLabel = g.shortLabel;
        }
      }
      for (const g of HENTAI_GENRES) {
        if (CATEGORY_META[g.id]) {
          CATEGORY_META[g.id].subtitle = g.subtitle;
        }
      }
      setLabelsTick((t) => t + 1);
    };
    window.addEventListener("streambert:hentai-categories-changed", syncLabels);
    return () =>
      window.removeEventListener(
        "streambert:hentai-categories-changed",
        syncLabels,
      );
  }, []);

  useEffect(() => {
    if (!open) setSheetQuery("");
  }, [open]);

  useEffect(() => {
    if (categoryCounts) {
      setLiveCounts(categoryCounts);
      return;
    }
    if (!open) return;
    const refresh = () =>
      setLiveCounts(computeCatalogCategoryCounts(allowAnime, allowAdminMovies));
    refresh();
    window.addEventListener("streambert:admin-catalog-changed", refresh);
    window.addEventListener("streambert:anime-access-changed", refresh);
    window.addEventListener("streambert:admin-access-changed", refresh);
    return () => {
      window.removeEventListener("streambert:admin-catalog-changed", refresh);
      window.removeEventListener("streambert:anime-access-changed", refresh);
      window.removeEventListener("streambert:admin-access-changed", refresh);
    };
  }, [open, categoryCounts, allowAnime, allowAdminMovies]);

  const counts = categoryCounts || liveCounts;
  const hentaiOnly = isHentaiOnlyMode();
  const allCategories = getAllSheetCategories({ allowAnime, allowAdminMovies });

  const visibleCategories = (() => {
    const q = sheetQuery.trim().toLowerCase();
    const list = q
      ? allCategories.filter((cat) => {
          if (cat.id === "all") return false;
          const hay = [
            cat.label,
            cat.shortLabel,
            cat.enLabel,
            ...(cat.keywords || []),
            CATEGORY_META[cat.id]?.subtitle,
          ]
            .filter(Boolean)
            .join(" ")
            .toLowerCase();
          return hay.includes(q);
        })
      : allCategories;
    if (!hentaiOnly || q) return list;
    // Keep "all" pinned first, then "18+ Кино", then Admin-only "kino", then private "anime", then populated Hentai categories
    const homeItem = list.find((c) => c.id === "all");
    const adultMovieItem = list.find((c) => c.id === ADULT_MOVIE_CATEGORY_ID);
    const adminKinoItem = allowAdminMovies
      ? list.find((c) => c.id === KINO_CATEGORY_ID)
      : null;
    const animeItem = allowAnime ? list.find((c) => c.id === "anime") : null;
    const rest = list.filter(
      (c) =>
        c.id !== "all" &&
        c.id !== ADULT_MOVIE_CATEGORY_ID &&
        c.id !== KINO_CATEGORY_ID &&
        c.id !== "anime",
    );
    const populated = rest
      .filter((c) => (Number(counts?.[c.id]) || 0) > 0)
      .sort((a, b) => (Number(counts?.[b.id]) || 0) - (Number(counts?.[a.id]) || 0));
    const empty = rest.filter((c) => (Number(counts?.[c.id]) || 0) === 0);
    return [
      ...(homeItem ? [homeItem] : []),
      ...(adultMovieItem ? [adultMovieItem] : []),
      ...(adminKinoItem ? [adminKinoItem] : []),
      ...(animeItem ? [animeItem] : []),
      ...populated,
      ...empty,
    ];
  })();

  const handleSelect = (catId) => {
    onSelectCategory?.(catId);
    onClose?.();
    scrollMainToTop();
  };

  const socialFooter = (
    <div className="kat-sheet-social-bar">
      <a
        href={FACEBOOK_PAGE_URL}
        target="_blank"
        rel="noopener noreferrer"
        className="kat-sheet-social-fb"
        onClick={(e) => openSocialLink(FACEBOOK_PAGE_URL, e)}
      >
        <FacebookIcon size={15} />
        <span>Facebook хуудас</span>
        <ExternalLinkIcon size={12} />
      </a>
      {onOpenSocial && (
        <button
          type="button"
          className="kat-sheet-social-all"
          onClick={() => {
            onClose?.();
            onOpenSocial();
          }}
        >
          Сошиал →
        </button>
      )}
    </div>
  );

  return (
    <BottomSheet
      open={open}
      onClose={onClose}
      title={
        hentaiOnly
          ? `Хентай төрөл сонгох (${HENTAI_GENRES.length})`
          : "Ангилал сонгох"
      }
      footer={socialFooter}
      className="kat-sheet--categories"
    >
      {hentaiOnly && (
        <div style={{ marginBottom: 12 }}>
          <input
            type="search"
            className="kat-cat-sheet-search"
            placeholder="Ангилал хайх (Цензургүй, Үйлчлэгч, Урвалт...)"
            value={sheetQuery}
            onChange={(e) => setSheetQuery(e.target.value)}
            aria-label="Хентай ангилал хайх"
          />
        </div>
      )}
      <div className="kat-cat-grid" role="listbox" aria-label="Бүх ангилал">
        {visibleCategories.map((cat) => {
          const meta = CATEGORY_META[cat.id] || {};
          const isActive = activeCategory === cat.id;
          const count = Number(counts?.[cat.id]) || 0;
          const subtitle =
            cat.id === "all" && hentaiOnly
              ? meta.hentaiSubtitle || meta.subtitle
              : meta.subtitle;
          return (
            <button
              key={cat.id}
              type="button"
              role="option"
              aria-selected={isActive}
              className={`kat-cat-card${isActive ? " active" : ""}${meta.fullWidth ? " kat-cat-card--wide" : ""}${meta.adult ? " kat-cat-card--adult" : ""}`}
              onClick={() => handleSelect(cat.id)}
            >
              <span
                className="kat-cat-card-icon"
                style={{
                  color: meta.accent || "#fff",
                  background: meta.accentBg || "rgba(255,255,255,0.08)",
                  borderColor: isActive
                    ? "rgba(229, 9, 20, 0.45)"
                    : "rgba(255,255,255,0.08)",
                }}
              >
                {meta.icon ? (
                  meta.icon()
                ) : (
                  <span className="kat-cat-card-mono">{meta.monogram}</span>
                )}
              </span>
              <span className="kat-cat-card-info">
                <span className="kat-cat-card-title">
                  {cat.shortLabel || cat.label}
                </span>
                {subtitle && (
                  <span className="kat-cat-card-sub">{subtitle}</span>
                )}
              </span>
              <span className="kat-cat-card-end">
                {isActive ? (
                  <span className="kat-cat-card-check" aria-hidden="true">
                    <CheckIcon size={12} />
                  </span>
                ) : count > 0 ? (
                  <span className="kat-cat-card-count">{count}</span>
                ) : null}
              </span>
            </button>
          );
        })}
      </div>
    </BottomSheet>
  );
}

export default function MobileCategoryBar({
  activeCategory = "all",
  onSelectCategory,
  categoryCounts = {},
  yearBuckets = { years: [], decades: [] },
  selectedYear = "all",
  onSelectYear,
  selectedMinRating = "all",
  onSelectMinRating,
  onlyMongolSubs = false,
  onToggleMongolSubs,
  onClearAllFilters,
  visibleCount = 0,
  canAccessAnime = undefined,
  canAccessAdminMovies = undefined,
}) {
  const allowAnime =
    canAccessAnime !== undefined
      ? Boolean(canAccessAnime)
      : canCurrentUserAccessAnime();
  const allowAdminMovies =
    canAccessAdminMovies !== undefined
      ? Boolean(canAccessAdminMovies)
      : canCurrentUserAccessAdminMovies();
  const [catSheetOpen, setCatSheetOpen] = useState(false);
  const [filterSheetOpen, setFilterSheetOpen] = useState(false);
  const [railScrollState, setRailScrollState] = useState({
    left: false,
    right: true,
  });

  const railRef = useRef(null);

  const navCategories = getNavCategories({ allowAnime, allowAdminMovies });
  const allSheetCats = getAllSheetCategories({ allowAnime, allowAdminMovies });
  const activeCatObj =
    allSheetCats.find((c) => c.id === activeCategory) ||
    ADULT_MOVIE_GENRES.find((g) => g.id === activeCategory) ||
    (allowAdminMovies ? KINO_GENRES.find((g) => g.id === activeCategory) : null) ||
    navCategories.find((c) => c.id === activeCategory) ||
    navCategories[0];
  const isFilteredCategory = activeCategory !== "all";

  const activeFilterCount =
    (selectedYear !== "all" ? 1 : 0) +
    (selectedMinRating !== "all" ? 1 : 0) +
    (onlyMongolSubs ? 1 : 0);

  const syncRailScrollEdges = useCallback(() => {
    const el = railRef.current;
    if (!el) return;
    const maxScroll = Math.max(0, el.scrollWidth - el.clientWidth);
    setRailScrollState({
      left: el.scrollLeft > 8,
      right: maxScroll > 8 && el.scrollLeft < maxScroll - 8,
    });
  }, []);

  useEffect(() => {
    syncRailScrollEdges();
    window.addEventListener("resize", syncRailScrollEdges, { passive: true });
    return () => window.removeEventListener("resize", syncRailScrollEdges);
  }, [syncRailScrollEdges]);

  // Reset quick rail scroll position smoothly when category changes
  useEffect(() => {
    const el = railRef.current;
    if (el && typeof el.scrollTo === "function") {
      try {
        el.scrollTo({ left: 0, behavior: "smooth" });
      } catch {
        el.scrollLeft = 0;
      }
    }
    const t = setTimeout(syncRailScrollEdges, 220);
    return () => clearTimeout(t);
  }, [activeCategory, syncRailScrollEdges]);

  const handlePickCategory = useCallback(
    (catId) => {
      onSelectCategory?.(catId);
      setCatSheetOpen(false);
      scrollMainToTop();
    },
    [onSelectCategory],
  );

  const handleResetFilters = useCallback(() => {
    if (onClearAllFilters) {
      onClearAllFilters();
    } else {
      onSelectYear?.("all");
      onSelectMinRating?.("all");
      if (onlyMongolSubs) onToggleMongolSubs?.();
    }
  }, [
    onClearAllFilters,
    onSelectYear,
    onSelectMinRating,
    onlyMongolSubs,
    onToggleMongolSubs,
  ]);

  const railMaskClass =
    railScrollState.left && railScrollState.right
      ? " fade-both"
      : railScrollState.right
        ? " fade-right"
        : railScrollState.left
          ? " fade-left"
          : "";

  return (
    <>
      <div className="kat-mobile-catbar-wrap">
        <div className="kat-mobile-catbar" role="region" aria-label="Ангилал ба шүүлтүүр">
          {/* Pinned Left: Quick reset (when filtered) + All Categories Sheet Trigger */}
          <div className="kat-mobile-catbar-pinned-left">
            {isFilteredCategory && (
              <button
                type="button"
                className="kat-mobile-cat-reset"
                onClick={() => handlePickCategory("all")}
                aria-label="Нүүр рүү буцах"
                title="Бүгд"
              >
                <CloseIcon />
              </button>
            )}
            <button
              type="button"
              className={`kat-mobile-cat-trigger${isFilteredCategory ? " active" : ""}${catSheetOpen ? " open" : ""}`}
              onClick={() => setCatSheetOpen(true)}
              aria-haspopup="dialog"
              aria-expanded={catSheetOpen}
              aria-label="Ангилал сонгох"
            >
              <GridMenuIcon size={14} />
              <span className="kat-mobile-cat-trigger-label">
                {isFilteredCategory
                  ? activeCatObj.shortLabel || activeCatObj.label
                  : "Ангилал"}
              </span>
              <span className="kat-mobile-cat-trigger-chevron">
                <ChevronDownIcon size={12} />
              </span>
            </button>
          </div>

          {/* Center: Smooth Edge-Faded Quick Category Chip Rail (siblings without duplicating pinned active/Home) */}
          <div
            ref={railRef}
            className={`kat-mobile-catbar-rail${railMaskClass}`}
            role="tablist"
            aria-label="Ангилал"
            onScroll={syncRailScrollEdges}
          >
            {navCategories.filter(
              (cat) => cat.id !== "all" && cat.id !== activeCategory,
            ).map((cat) => (
              <button
                key={cat.id}
                type="button"
                role="tab"
                aria-selected={false}
                className="kat-mobile-chip"
                onClick={() => handlePickCategory(cat.id)}
              >
                {cat.label}
              </button>
            ))}
          </div>

          {/* Pinned Right: Dedicated Filter Bottom-Sheet Trigger */}
          <button
            type="button"
            className={`kat-mobile-filter-trigger${activeFilterCount > 0 ? " active" : ""}`}
            onClick={() => setFilterSheetOpen(true)}
            aria-haspopup="dialog"
            aria-expanded={filterSheetOpen}
            aria-label="Шүүлтүүр"
            title="Шүүлтүүр (Он, үнэлгээ, хадмал)"
          >
            <SlidersIcon size={15} />
            {activeFilterCount > 0 && (
              <span className="kat-mobile-filter-badge">{activeFilterCount}</span>
            )}
          </button>
        </div>

        {/* Active Filter Pills Summary (1-tap removable when filters applied) */}
        {activeFilterCount > 0 && (
          <div className="kat-mobile-active-filters" aria-label="Идэвхтэй шүүлтүүрүүд">
            {onlyMongolSubs && (
              <button
                type="button"
                className="kat-mobile-active-pill"
                onClick={() => onToggleMongolSubs?.()}
              >
                <span>Монгол хадмалтай</span>
                <span className="kat-mobile-active-pill-x" aria-hidden="true">×</span>
              </button>
            )}
            {selectedMinRating !== "all" && (
              <button
                type="button"
                className="kat-mobile-active-pill"
                onClick={() => onSelectMinRating?.("all")}
              >
                <span>{formatRatingFilterLabel(selectedMinRating)}</span>
                <span className="kat-mobile-active-pill-x" aria-hidden="true">×</span>
              </button>
            )}
            {selectedYear !== "all" && (
              <button
                type="button"
                className="kat-mobile-active-pill"
                onClick={() => onSelectYear?.("all")}
              >
                <span>{formatYearFilterLabel(selectedYear)}</span>
                <span className="kat-mobile-active-pill-x" aria-hidden="true">×</span>
              </button>
            )}
            <button
              type="button"
              className="kat-mobile-active-clear"
              onClick={handleResetFilters}
            >
              Цэвэрлэх
            </button>
          </div>
        )}
      </div>

      {/* World-Class Category Picker Bottom Sheet */}
      <CategoryBottomSheet
        open={catSheetOpen}
        onClose={() => setCatSheetOpen(false)}
        activeCategory={activeCategory}
        canAccessAnime={allowAnime}
        canAccessAdminMovies={allowAdminMovies}
        onSelectCategory={handlePickCategory}
        categoryCounts={categoryCounts}
      />

      {/* World-Class Filter Bottom Sheet (Year, Rating, Subtitles — Zero Clunky Native <select>) */}
      <BottomSheet
        open={filterSheetOpen}
        onClose={() => setFilterSheetOpen(false)}
        title="Шүүлтүүр"
        className="kat-sheet--filters"
        headerRight={
          activeFilterCount > 0 ? (
            <button
              type="button"
              className="kat-sheet-reset-btn"
              onClick={handleResetFilters}
            >
              Цэвэрлэх
            </button>
          ) : null
        }
        footer={
          <button
            type="button"
            className="kat-sheet-apply-btn"
            onClick={() => setFilterSheetOpen(false)}
          >
            Үр дүн харах ({visibleCount})
          </button>
        }
      >
        {/* Subtitle Toggle Row */}
        <div className="kat-filter-section">
          <div className="kat-filter-section-label">Хадмал орчуулга</div>
          <button
            type="button"
            role="switch"
            aria-checked={onlyMongolSubs}
            className={`kat-filter-switch-card${onlyMongolSubs ? " active" : ""}`}
            onClick={() => onToggleMongolSubs?.()}
          >
            <div className="kat-filter-switch-copy">
              <div className="kat-filter-switch-title">Монгол хадмалтай</div>
              <div className="kat-filter-switch-sub">
                {isHentaiOnlyMode()
                  ? "Зөвхөн монгол хадмал орсон Хентай"
                  : "Зөвхөн монгол хадмал орсон кино, цуврал"}
              </div>
            </div>
            <span className={`kat-ios-switch${onlyMongolSubs ? " on" : ""}`} aria-hidden="true">
              <span className="kat-ios-switch-thumb" />
            </span>
          </button>
        </div>

        {/* Rating Segmented Pill Grid */}
        <div className="kat-filter-section">
          <div className="kat-filter-section-label">Үнэлгээ</div>
          <div className="kat-filter-pill-grid">
            {RATING_FILTER_OPTIONS.map((opt) => {
              const isActive = selectedMinRating === opt.id;
              const cleanLabel = opt.id === "all" ? "Бүгд" : `${opt.id}.0+`;
              return (
                <button
                  key={opt.id}
                  type="button"
                  className={`kat-filter-option-pill${isActive ? " active" : ""}`}
                  onClick={() => onSelectMinRating?.(opt.id)}
                >
                  {opt.id !== "all" && (
                    <span className="kat-filter-star" aria-hidden="true">
                      <StarIcon size={12} />
                    </span>
                  )}
                  <span>{cleanLabel}</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Release Year Pill Grid */}
        {(yearBuckets.years.length > 0 || yearBuckets.decades.length > 0) && (
          <div className="kat-filter-section">
            <div className="kat-filter-section-label">Гарсан он</div>
            <div className="kat-filter-pill-grid">
              <button
                type="button"
                className={`kat-filter-option-pill${selectedYear === "all" ? " active" : ""}`}
                onClick={() => onSelectYear?.("all")}
              >
                Бүх он
              </button>
              {yearBuckets.years.map((y) => (
                <button
                  key={y}
                  type="button"
                  className={`kat-filter-option-pill${selectedYear === y ? " active" : ""}`}
                  onClick={() =>
                    onSelectYear?.(selectedYear === y ? "all" : y)
                  }
                >
                  {y}
                </button>
              ))}
              {yearBuckets.decades.map((d) => (
                <button
                  key={d.id}
                  type="button"
                  className={`kat-filter-option-pill${selectedYear === d.id ? " active" : ""}`}
                  onClick={() =>
                    onSelectYear?.(selectedYear === d.id ? "all" : d.id)
                  }
                >
                  {d.label}
                </button>
              ))}
            </div>
          </div>
        )}
      </BottomSheet>
    </>
  );
}
