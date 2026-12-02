import { useState, useEffect, useRef } from "react";
import {
  SearchIcon,
  BackIcon,
  HelpIcon,
  DownloadsQueueIcon,
  HomeIcon,
  BookmarkIcon,
  SettingsIcon,
  CrownIcon,
} from "./Icons";
import { isElectron } from "../utils/storage";
import { useAuth } from "../utils/auth";

export const NAV_CATEGORIES = [
  { id: "all", label: "Нүүр" },
  { id: "kdrama", label: "К-Драма" },
  { id: "cdrama", label: "Хятад драма" },
  { id: "jdrama", label: "Япон драма" },
  { id: "movies", label: "Кино" },
  { id: "series", label: "Цуврал" },
  { id: "top10", label: "Шилдэг 10" },
  { id: "hentai", label: "Хентай" },
  { id: "adult", label: "18+ Порн" },
];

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
}) {
  const { user, profile, isVip, vipDaysLeft, isAdmin, signOut } = useAuth();
  const [menuOpen, setMenuOpen] = useState(false);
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
            alt="MyKino"
            className="kat-brand-logo"
          />
          <span className="kat-brand-text">MyKino</span>
        </div>
      </div>

      <nav className="kat-navbar-links">
        {NAV_CATEGORIES.map((cat) => {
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
        })}

        <button
          className={`kat-nav-link${page === "library" || page === "history" ? " active" : ""}`}
          onClick={() => onNavigate("history")}
        >
          Хадгалсан
          {savedList.length > 0 && (
            <span className="kat-nav-badge">{savedList.length}</span>
          )}
        </button>

        {isAdmin && (
          <button
            className={`kat-nav-link${page === "admin" ? " active" : ""}`}
            onClick={() => onNavigate("admin")}
          >
            👑 Админ
          </button>
        )}

        <button
          className={`kat-nav-link${page === "settings" ? " active" : ""}`}
          onClick={() => onNavigate("settings")}
        >
          Тохиргоо
        </button>
      </nav>

      <div className="kat-navbar-right">
        {/* VIP Button */}
        <button
          type="button"
          className={`kat-vip-nav-btn${isVip ? " active" : ""}`}
          onClick={() => onOpenVip?.()}
          title={
            isVip
              ? `VIP эрх идэвхтэй (${vipDaysLeft ? `${vipDaysLeft} хоног` : "Хугацаагүй"})`
              : "VIP эрх авах"
          }
        >
          <span>{isVip ? "👑" : "💎"}</span>
          <span>
            {isVip
              ? `VIP${vipDaysLeft ? ` · ${vipDaysLeft}х` : ""}`
              : "VIP Авах"}
          </span>
        </button>

        <button
          className="kat-nav-icon-btn kat-nav-search-btn"
          onClick={onSearch}
          title="Хайлт хийх (Ctrl+K)"
          aria-label="Хайлт хийх"
        >
          <SearchIcon />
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

        <button
          className="kat-nav-icon-btn kat-nav-hide-mobile"
          onClick={onShowShortcuts}
          title="Тусламж ба гарын товчлуурууд (?)"
        >
          <HelpIcon />
        </button>

        {/* User / Auth Menu */}
        {user ? (
          <div style={{ position: "relative" }} ref={menuRef}>
            <button
              type="button"
              className={`kat-user-pill${isVip ? " kat-user-pill--vip" : ""}`}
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
                    }}
                  >
                    <span>{displayName}</span>
                    {isVip && <span className="kat-badge-vip">VIP</span>}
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
                    onOpenVip?.();
                  }}
                >
                  <span>👑</span> {isVip ? "VIP эрх сунгах" : "VIP эрх авах"}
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

                {isAdmin && (
                  <button
                    type="button"
                    className="kat-user-dropdown-item"
                    onClick={() => {
                      setMenuOpen(false);
                      onNavigate("admin");
                    }}
                  >
                    <span>⚡</span> Админ самбар
                  </button>
                )}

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
          className={`kat-bottom-tab${page === "home" ? " active" : ""}`}
          onClick={() => handleCatClick("all")}
        >
          <span className="kat-bottom-tab-icon">
            <HomeIcon />
          </span>
          <span>Нүүр</span>
        </button>

        <button
          type="button"
          className="kat-bottom-tab"
          onClick={onSearch}
        >
          <span className="kat-bottom-tab-icon">
            <SearchIcon />
          </span>
          <span>Хайлт</span>
        </button>

        <button
          type="button"
          className={`kat-bottom-tab${page === "library" || page === "history" ? " active" : ""}`}
          onClick={() => onNavigate("history")}
        >
          <span className="kat-bottom-tab-icon">
            <BookmarkIcon />
            {savedList.length > 0 && (
              <span className="kat-bottom-badge">{savedList.length}</span>
            )}
          </span>
          <span>Хадгалсан</span>
        </button>

        {isAdmin && (
          <button
            type="button"
            className={`kat-bottom-tab${page === "admin" ? " active" : ""}`}
            onClick={() => onNavigate("admin")}
          >
            <span className="kat-bottom-tab-icon">
              <CrownIcon size={20} />
            </span>
            <span>Админ</span>
          </button>
        )}

        <button
          type="button"
          className={`kat-bottom-tab${page === "settings" ? " active" : ""}`}
          onClick={() => onNavigate("settings")}
        >
          <span className="kat-bottom-tab-icon">
            <SettingsIcon />
          </span>
          <span>Тохиргоо</span>
        </button>
      </nav>
    </>
  );
}
