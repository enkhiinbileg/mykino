import { useState, useEffect, useRef } from "react";
import {
  SearchIcon,
  BackIcon,
  HelpIcon,
  DownloadsQueueIcon,
  HomeIcon,
  BookmarkIcon,
  CrownIcon,
  GemIcon,
  FilmIcon,
} from "./Icons";
import { isElectron } from "../utils/storage";
import { useAuth } from "../utils/auth";
import {
  isHentaiOnlyMode,
  HENTAI_GENRES,
  ADULT_MOVIE_CATEGORY_ID,
  KINO_CATEGORY_ID,
  isAdultMovieCategoryId,
  isKinoCategoryId,
} from "../utils/adminCatalog";
import {
  NAV_CATEGORIES,
  getNavCategories,
  CategoryBottomSheet,
  GridMenuIcon,
} from "./MobileCategoryBar";

export { NAV_CATEGORIES };

export default function Sidebar({
  page,
  activeCategory = "all",
  onSelectCategory,
  onNavigate,
  onSearch,
  savedList = [],
  activeDownloads = 0,
  canGoBack,
  onBack,
  onShowShortcuts,
  onOpenAuth,
  onOpenVip,
  onOpenSupport,
  supportUnreadCount = 0,
  adminPendingSupportCount = 0,
  vipModalOpen = false,
}) {
  const {
    user,
    profile,
    isVip,
    isSecretVip,
    isAnimeVip,
    canAccessAnime,
    vipDaysLeft,
    secretVipDaysLeft,
    isAdmin,
    signOut,
  } = useAuth();
  const [menuOpen, setMenuOpen] = useState(false);
  const [catSheetOpen, setCatSheetOpen] = useState(false);
  const menuRef = useRef(null);

  useEffect(() => {
    if (!menuOpen) return;
    const handleOutside = (e) => {
      if (menuRef.current && !menuRef.current.contains(e.target)) {
        setMenuOpen(false);
      }
    };
    document.addEventListener("mousedown", handleOutside);
    return () => document.removeEventListener("mousedown", handleOutside);
  }, [menuOpen]);

  const handleCatClick = (catId) => {
    if (onSelectCategory) {
      onSelectCategory(catId);
    } else {
      onNavigate("home");
    }
    if (typeof document !== "undefined") {
      document.querySelector(".main")?.scrollTo?.({ top: 0, behavior: "smooth" });
    }
  };

  const displayName =
    profile?.full_name ||
    profile?.username ||
    user?.user_metadata?.full_name ||
    user?.email?.split("@")[0] ||
    "Хэрэглэгч";

  const displayAvatar =
    profile?.avatar_url ||
    user?.user_metadata?.avatar_url ||
    user?.user_metadata?.picture ||
    null;

  const hentaiOnly = isHentaiOnlyMode();
  const canAccessAdminMovies = Boolean(user && isAdmin);
  const navCategories = getNavCategories({
    allowAnime: canAccessAnime,
    allowAdminMovies: canAccessAdminMovies,
  });

  return (
    <>
      <header className="kat-navbar">
      <div className="kat-navbar-left">
        {canGoBack && (
          <button
            className="kat-nav-icon-btn"
            onClick={onBack}
            title="Буцах (Ctrl+Z)"
          >
            <BackIcon />
          </button>
        )}
        <div
          className="kat-brand"
          onClick={() => handleCatClick("all")}
          role="button"
          tabIndex={0}
        >
          <img
            src={`${import.meta.env.BASE_URL}logo.svg`}
            alt="UZVERSE"
            className="kat-brand-logo"
          />
          <span className="kat-brand-text">UZVERSE</span>
          {hentaiOnly && <span className="kat-brand-18-badge">18+</span>}
        </div>
      </div>

      <nav className="kat-navbar-links" aria-label="Үндсэн цэс">
        {hentaiOnly ? (
          <>
            <button
              type="button"
              className={`kat-nav-link${page === "home" && activeCategory === "all" ? " active" : ""}`}
              onClick={() => handleCatClick("all")}
            >
              Нүүр
            </button>

            <button
              type="button"
              className={`kat-nav-link${page === "home" && activeCategory === "catalog" ? " active" : ""}`}
              onClick={() => handleCatClick("catalog")}
              title="Бүх Хентай жагсаалт"
            >
              Бүгд
            </button>

            <button
              type="button"
              className={`kat-nav-link${
                page === "home" &&
                activeCategory !== "all" &&
                activeCategory !== "catalog" &&
                activeCategory !== "anime" &&
                !isAdultMovieCategoryId(activeCategory) &&
                !isKinoCategoryId(activeCategory)
                  ? " active"
                  : ""
              }`}
              onClick={() => handleCatClick("categories")}
              title="Бүх Хентай ангиллууд"
            >
              Ангилал
            </button>

            <button
              type="button"
              className={`kat-nav-link kat-nav-link--adult${
                page === "home" && isAdultMovieCategoryId(activeCategory)
                  ? " active"
                  : ""
              }`}
              onClick={() => handleCatClick(ADULT_MOVIE_CATEGORY_ID)}
              title="Насанд хүрэгчдийн (18+) кино хэсэг"
            >
              18+ Кино
            </button>

            {canAccessAdminMovies && (
              <button
                type="button"
                className={`kat-nav-link kat-nav-link--kino${
                  page === "home" && isKinoCategoryId(activeCategory)
                    ? " active"
                    : ""
                }`}
                onClick={() => handleCatClick(KINO_CATEGORY_ID)}
                title="Энгийн бүх төрлийн кино хэсэг (Зөвхөн Админд)"
              >
                🎬 Кино
              </button>
            )}

            {canAccessAnime && (
              <button
                type="button"
                className={`kat-nav-link kat-nav-link--anime${
                  page === "home" && activeCategory === "anime" ? " active" : ""
                }`}
                onClick={() => handleCatClick("anime")}
                title="Анимэ хэсэг (Зөвхөн эрхтэй хэрэглэгчдэд)"
              >
                Анимэ
              </button>
            )}
          </>
        ) : (
          navCategories.map((cat) => {
            const isActive = page === "home" && activeCategory === cat.id;
            return (
              <button
                key={cat.id}
                className={`kat-nav-link${isActive ? " active" : ""}`}
                onClick={() => handleCatClick(cat.id)}
              >
                {cat.label}
              </button>
            );
          })
        )}

        <button
          type="button"
          className={`kat-nav-link${page === "library" || page === "history" ? " active" : ""}`}
          onClick={() => onNavigate("history")}
        >
          Хадгалсан
          {savedList.length > 0 && (
            <span className="kat-nav-badge">{savedList.length}</span>
          )}
        </button>

        <button
          type="button"
          className={`kat-nav-link${page === "social" ? " active" : ""}`}
          onClick={() => onNavigate("social")}
          title="Албан ёсны сошиал сувгууд"
        >
          Сошиал
        </button>

        {isAdmin && (
          <button
            type="button"
            className={`kat-nav-link${page === "admin" ? " active" : ""}`}
            onClick={() => onNavigate("admin")}
          >
            Админ
            {adminPendingSupportCount > 0 && (
              <span className="kat-nav-badge">{adminPendingSupportCount}</span>
            )}
          </button>
        )}

      </nav>

      <div className="kat-navbar-right">
        {/* Compact VIP & Secret Status Pill (Secret-only in Hentai mode) */}
        {hentaiOnly ? (
          isSecretVip ? (
            <button
              type="button"
              className="kat-tier-pill kat-tier-pill--secret"
              onClick={() => onOpenVip?.("secret")}
              title={`Secret (18+) эрх идэвхтэй (${secretVipDaysLeft ? `${secretVipDaysLeft} хоног` : "Хугацаагүй"})`}
            >
              <span className="kat-tier-ico">🔥</span>
              <span className="kat-tier-full">
                {`Secret${secretVipDaysLeft ? ` · ${secretVipDaysLeft}х` : ""}`}
              </span>
              <span className="kat-tier-compact">
                {secretVipDaysLeft ? `${secretVipDaysLeft}х` : "18+"}
              </span>
            </button>
          ) : (
            <button
              type="button"
              className="kat-tier-pill kat-tier-pill--secret kat-tier-pill--secret-cta"
              onClick={() => onOpenVip?.("secret")}
              title="Secret (18+) Хентай багц авах"
            >
              <span className="kat-tier-ico">🔥</span>
              <span className="kat-tier-full">Secret Авах</span>
              <span className="kat-tier-compact">18+</span>
            </button>
          )
        ) : isVip && isSecretVip ? (
          <div
            className="kat-tier-pill kat-tier-pill--dual"
            role="group"
            aria-label="VIP болон Secret эрх"
          >
            <button
              type="button"
              className="kat-tier-seg kat-tier-seg--vip"
              onClick={() => onOpenVip?.()}
              title={`VIP эрх идэвхтэй (${vipDaysLeft ? `${vipDaysLeft} хоног` : "Хугацаагүй"})`}
            >
              <span className="kat-tier-ico">👑</span>
              <span className="kat-tier-full">
                {`VIP${vipDaysLeft ? ` · ${vipDaysLeft}х` : ""}`}
              </span>
              <span className="kat-tier-compact">
                {vipDaysLeft ? `${vipDaysLeft}х` : "VIP"}
              </span>
            </button>
            <span className="kat-tier-sep" aria-hidden="true" />
            <button
              type="button"
              className="kat-tier-seg kat-tier-seg--secret"
              onClick={() => onOpenVip?.("secret")}
              title={`Secret (18+) эрх идэвхтэй (${secretVipDaysLeft ? `${secretVipDaysLeft} хоног` : "Хугацаагүй"})`}
            >
              <span className="kat-tier-ico">🔥</span>
              <span className="kat-tier-full">
                {`Secret${secretVipDaysLeft ? ` · ${secretVipDaysLeft}х` : ""}`}
              </span>
              <span className="kat-tier-compact">
                {secretVipDaysLeft ? `${secretVipDaysLeft}х` : "18+"}
              </span>
            </button>
          </div>
        ) : isVip ? (
          <button
            type="button"
            className="kat-tier-pill kat-tier-pill--vip"
            onClick={() => onOpenVip?.()}
            title={`VIP эрх идэвхтэй (${vipDaysLeft ? `${vipDaysLeft} хоног` : "Хугацаагүй"})`}
          >
            <span className="kat-tier-ico">👑</span>
            <span>{`VIP${vipDaysLeft ? ` · ${vipDaysLeft}х` : ""}`}</span>
          </button>
        ) : isSecretVip ? (
          <button
            type="button"
            className="kat-tier-pill kat-tier-pill--secret"
            onClick={() => onOpenVip?.("secret")}
            title={`Secret (18+) эрх идэвхтэй (${secretVipDaysLeft ? `${secretVipDaysLeft} хоног` : "Хугацаагүй"})`}
          >
            <span className="kat-tier-ico">🔥</span>
            <span>{`Secret${secretVipDaysLeft ? ` · ${secretVipDaysLeft}х` : ""}`}</span>
          </button>
        ) : (
          <button
            type="button"
            className="kat-tier-pill kat-tier-pill--cta"
            onClick={() => onOpenVip?.()}
            title="VIP & Secret багц авах"
          >
            <span className="kat-tier-ico">💎</span>
            <span className="kat-tier-full">VIP Авах</span>
            <span className="kat-tier-compact">VIP</span>
          </button>
        )}

        <button
          type="button"
          className="kat-nav-search-pill"
          onClick={onSearch}
          title="Хайлт хийх (Ctrl+K)"
          aria-label="Хайлт хийх"
        >
          <SearchIcon />
          <span className="kat-nav-search-pill-text">Хайх…</span>
          <kbd className="kat-nav-search-pill-kbd">Ctrl K</kbd>
        </button>

        {isElectron && (
          <button
            className={`kat-nav-icon-btn${page === "downloads" ? " active" : ""}`}
            onClick={() => onNavigate("downloads")}
            title="Татсан файлууд"
          >
            <DownloadsQueueIcon />
            {activeDownloads > 0 && (
              <span className="kat-nav-badge">{activeDownloads}</span>
            )}
          </button>
        )}

        {!hentaiOnly && (
          <button
            className="kat-nav-icon-btn kat-nav-hide-mobile"
            onClick={onShowShortcuts}
            title="Тусламж ба гарын товчлуурууд (?)"
          >
            <HelpIcon />
          </button>
        )}

        {/* User / Auth Menu */}
        {user ? (
          <div style={{ position: "relative" }} ref={menuRef}>
            <button
              type="button"
              className={`kat-user-pill${(hentaiOnly ? isSecretVip : isVip) ? " kat-user-pill--vip" : ""}`}
              onClick={() => setMenuOpen((v) => !v)}
              title={displayName}
              aria-label={displayName}
            >
              {displayAvatar ? (
                <img
                  src={displayAvatar}
                  alt={displayName}
                  className="kat-user-avatar-img"
                />
              ) : (
                <span className="kat-user-avatar-fallback">
                  {displayName.slice(0, 1).toUpperCase()}
                </span>
              )}
              <span className="kat-user-name">{displayName}</span>
              {supportUnreadCount > 0 && (
                <span
                  style={{
                    background: "#e50914",
                    color: "#fff",
                    borderRadius: 999,
                    padding: "1px 6px",
                    fontSize: 10.5,
                    fontWeight: 800,
                    marginLeft: 2,
                  }}
                  title={`${supportUnreadCount} шинэ хариу ирсэн`}
                >
                  {supportUnreadCount}
                </span>
              )}
            </button>

            {menuOpen && (
              <div className="kat-user-dropdown">
                <div className="kat-user-dropdown-header">
                  <div
                    style={{
                      fontWeight: 700,
                      fontSize: 13.5,
                      color: "#fff",
                      display: "flex",
                      alignItems: "center",
                      gap: 6,
                      flexWrap: "wrap",
                    }}
                  >
                    <span>{displayName}</span>
                    {!hentaiOnly && isVip && <span className="kat-badge-vip">VIP</span>}
                    {isSecretVip && (
                      <span className="kat-badge-secret">🔥 SECRET</span>
                    )}
                    {isAnimeVip && (
                      <span className="kat-badge-anime">🎌 АНИМЭ</span>
                    )}
                    {isAdmin && <span className="kat-badge-admin">ADMIN</span>}
                  </div>
                  <div
                    style={{
                      fontSize: 11.5,
                      color: "var(--text3)",
                      marginTop: 2,
                      overflow: "hidden",
                      textOverflow: "ellipsis",
                    }}
                  >
                    {user.email}
                  </div>
                  {profile?.unique_id && (
                    <div
                      style={{
                        fontSize: 11.5,
                        color: "var(--gold)",
                        marginTop: 4,
                        fontWeight: 600,
                      }}
                    >
                      ID: {profile.unique_id}
                    </div>
                  )}
                </div>

                <button
                  type="button"
                  className="kat-user-dropdown-item"
                  onClick={() => {
                    setMenuOpen(false);
                    onOpenAuth?.("profile");
                  }}
                >
                  <span>👤</span> Миний профайл
                </button>

                <button
                  type="button"
                  className="kat-user-dropdown-item"
                  onClick={() => {
                    setMenuOpen(false);
                    onOpenVip?.(hentaiOnly ? "secret" : "all");
                  }}
                >
                  <span>{hentaiOnly ? "🔥" : "👑"}</span>{" "}
                  {hentaiOnly
                    ? isSecretVip
                      ? "Secret (18+) багц сунгах"
                      : "Secret (18+) багц авах"
                    : isVip || isSecretVip
                      ? "VIP & Secret багц сунгах"
                      : "VIP & Secret багц авах"}
                </button>

                <button
                  type="button"
                  className="kat-user-dropdown-item"
                  onClick={() => {
                    setMenuOpen(false);
                    onOpenSupport?.({
                      mode: supportUnreadCount > 0 ? "tickets" : "new",
                    });
                  }}
                >
                  <span>🎧</span>
                  <span style={{ flex: 1, textAlign: "left" }}>
                    Тусламж & Төлбөр лавлах
                  </span>
                  {supportUnreadCount > 0 && (
                    <span
                      style={{
                        background: "#e50914",
                        color: "#fff",
                        borderRadius: 999,
                        padding: "1px 7px",
                        fontSize: 11,
                        fontWeight: 800,
                      }}
                    >
                      {supportUnreadCount}
                    </span>
                  )}
                </button>

                <button
                  type="button"
                  className="kat-user-dropdown-item"
                  onClick={() => {
                    setMenuOpen(false);
                    onNavigate("history");
                  }}
                >
                  <span>🔖</span> Хадгалсан жагсаалт ({savedList.length})
                </button>

                <button
                  type="button"
                  className="kat-user-dropdown-item"
                  onClick={() => {
                    setMenuOpen(false);
                    handleCatClick(ADULT_MOVIE_CATEGORY_ID);
                  }}
                >
                  <span>🔞</span> 18+ Кино хэсэг
                </button>

                <button
                  type="button"
                  className="kat-user-dropdown-item"
                  onClick={() => {
                    setMenuOpen(false);
                    onNavigate("social");
                  }}
                >
                  <span>🌐</span> Сошиал сувгууд
                </button>

                {canAccessAdminMovies && (
                  <button
                    type="button"
                    className="kat-user-dropdown-item"
                    onClick={() => {
                      setMenuOpen(false);
                      handleCatClick(KINO_CATEGORY_ID);
                    }}
                  >
                    <span>🎬</span> Кино хэсэг (Админ)
                  </button>
                )}

                {canAccessAnime && (
                  <button
                    type="button"
                    className="kat-user-dropdown-item"
                    onClick={() => {
                      setMenuOpen(false);
                      handleCatClick("anime");
                    }}
                  >
                    <span>🎌</span> Анимэ хэсэг
                  </button>
                )}

                {isAdmin && (
                  <button
                    type="button"
                    className="kat-user-dropdown-item"
                    onClick={() => {
                      setMenuOpen(false);
                      onNavigate(
                        "admin",
                        adminPendingSupportCount > 0
                          ? { initialTab: "support" }
                          : null,
                      );
                    }}
                  >
                    <span>⚡</span>
                    <span style={{ flex: 1, textAlign: "left" }}>
                      Админ самбар
                    </span>
                    {adminPendingSupportCount > 0 && (
                      <span
                        style={{
                          background: "#e50914",
                          color: "#fff",
                          borderRadius: 999,
                          padding: "1px 7px",
                          fontSize: 11,
                          fontWeight: 800,
                        }}
                      >
                        {adminPendingSupportCount}
                      </span>
                    )}
                  </button>
                )}

                <button
                  type="button"
                  className="kat-user-dropdown-item"
                  onClick={() => {
                    setMenuOpen(false);
                    onShowShortcuts?.();
                  }}
                >
                  <span>⌨️</span> Гарын товчлуурууд
                </button>

                <div className="kat-user-dropdown-sep" />

                <button
                  type="button"
                  className="kat-user-dropdown-item danger"
                  onClick={async () => {
                    setMenuOpen(false);
                    await signOut();
                  }}
                >
                  <span>🚪</span> Гарах
                </button>
              </div>
            )}
          </div>
        ) : (
          <button
            type="button"
            className="kat-login-btn"
            onClick={() => onOpenAuth?.("login")}
          >
            Нэвтрэх
          </button>
        )}
      </div>
      </header>

      <nav className="kat-mobile-bottom-nav" aria-label="Гар утасны цэс">
        <button
          type="button"
          className={`kat-bottom-tab${page === "home" && activeCategory === "all" && !catSheetOpen && !vipModalOpen ? " active" : ""}`}
          onClick={() => {
            setCatSheetOpen(false);
            handleCatClick("all");
          }}
        >
          <span className="kat-bottom-tab-icon">
            <HomeIcon />
          </span>
          <span>Нүүр</span>
        </button>

        <button
          type="button"
          className={`kat-bottom-tab${catSheetOpen || (page === "home" && activeCategory !== "all" && activeCategory !== "catalog" && !vipModalOpen) ? " active" : ""}`}
          onClick={() => setCatSheetOpen((v) => !v)}
          aria-haspopup="dialog"
          aria-expanded={catSheetOpen}
        >
          <span className="kat-bottom-tab-icon">
            <GridMenuIcon size={20} />
            {activeCategory !== "all" && activeCategory !== "catalog" && (
              <span className="kat-bottom-cat-dot" aria-hidden="true" />
            )}
          </span>
          <span>Ангилал</span>
        </button>

        <button
          type="button"
          className={`kat-bottom-tab${(page === "library" || page === "history") && !catSheetOpen && !vipModalOpen ? " active" : ""}`}
          onClick={() => {
            setCatSheetOpen(false);
            onNavigate("history");
          }}
        >
          <span className="kat-bottom-tab-icon">
            <BookmarkIcon />
            {savedList.length > 0 && (
              <span className="kat-bottom-badge">{savedList.length}</span>
            )}
          </span>
          <span>Хадгалсан</span>
        </button>

        {hentaiOnly ? (
          <button
            type="button"
            className={`kat-bottom-tab${page === "home" && activeCategory === "catalog" && !catSheetOpen && !vipModalOpen ? " active" : ""}`}
            onClick={() => {
              setCatSheetOpen(false);
              handleCatClick("catalog");
            }}
          >
            <span className="kat-bottom-tab-icon">
              <FilmIcon />
            </span>
            <span>Бүгд</span>
          </button>
        ) : (
          isAdmin && (
            <button
              type="button"
              className={`kat-bottom-tab${page === "admin" && !catSheetOpen && !vipModalOpen ? " active" : ""}`}
              onClick={() => {
                setCatSheetOpen(false);
                onNavigate("admin");
              }}
            >
              <span className="kat-bottom-tab-icon">
                <CrownIcon size={20} />
              </span>
              <span>Админ</span>
            </button>
          )
        )}

        <button
          type="button"
          className={`kat-bottom-tab${vipModalOpen && !catSheetOpen ? " active" : ""}`}
          onClick={() => {
            setCatSheetOpen(false);
            onOpenVip?.(hentaiOnly ? "secret" : "all");
          }}
        >
          <span className="kat-bottom-tab-icon">
            <GemIcon size={20} />
            {(hentaiOnly ? isSecretVip : isVip) && (
              <span className="kat-bottom-vip-dot" aria-hidden="true" />
            )}
          </span>
          <span>Багц</span>
        </button>
      </nav>

      <CategoryBottomSheet
        open={catSheetOpen}
        onClose={() => setCatSheetOpen(false)}
        activeCategory={activeCategory}
        canAccessAnime={canAccessAnime}
        canAccessAdminMovies={canAccessAdminMovies}
        onSelectCategory={(catId) => {
          setCatSheetOpen(false);
          handleCatClick(catId);
        }}
        onOpenSocial={() => {
          setCatSheetOpen(false);
          onNavigate("social");
        }}
      />
    </>
  );
}
