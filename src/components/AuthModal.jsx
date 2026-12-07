import { useState, useEffect } from "react";
import { useAuth } from "../utils/auth";
import { isHentaiOnlyMode } from "../utils/adminCatalog";

function GoogleLogoSvg() {
  return (
    <svg width="20" height="20" viewBox="0 0 48 48" style={{ flexShrink: 0 }}>
      <path
        fill="#EA4335"
        d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
      />
      <path
        fill="#4285F4"
        d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
      />
      <path
        fill="#FBBC05"
        d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"
      />
      <path
        fill="#34A853"
        d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"
      />
    </svg>
  );
}

export default function AuthModal({
  initialMode = "login",
  onClose,
  onOpenVip,
  onSuccess,
}) {
  const {
    user,
    profile,
    isVip,
    isSecretVip,
    isAnimeVip,
    vipDaysLeft,
    secretVipDaysLeft,
    animeVipDaysLeft,
    isAdmin,
    signInWithGoogle,
    signInWithEmail,
    signUpWithEmail,
    resetPassword,
    updatePassword,
    clearPasswordRecovery,
    signOut,
    updateProfile,
  } = useAuth();

  const [mode, setMode] = useState(initialMode); // "login" | "signup" | "reset" | "new_password"
  useEffect(() => {
    setMode(initialMode);
  }, [initialMode]);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPw, setConfirmPw] = useState("");
  const [fullName, setFullName] = useState(profile?.full_name || "");
  const [username, setUsername] = useState(profile?.username || "");
  const [avatarUrl, setAvatarUrl] = useState(profile?.avatar_url || "");
  const [showPw, setShowPw] = useState(false);

  const [loading, setLoading] = useState(false);
  const [googleLoading, setGoogleLoading] = useState(false);
  const [error, setError] = useState(null);
  const [infoMsg, setInfoMsg] = useState(null);
  const [copiedId, setCopiedId] = useState(false);

  const handleGoogleLogin = async () => {
    setError(null);
    setInfoMsg(null);
    setGoogleLoading(true);
    const res = await signInWithGoogle();
    setGoogleLoading(false);

    if (!res.ok) {
      if (!res.cancelled) {
        setError(res.error || "Google-ээр нэвтрэхэд алдаа гарлаа.");
      }
      return;
    }

    if (!res.redirecting) {
      onSuccess?.("✓ Google хаягаар амжилттай нэвтэрлээ!");
      onClose?.();
    }
  };

  const handleEmailSubmit = async (e) => {
    e.preventDefault();
    setError(null);
    setInfoMsg(null);

    if (mode === "new_password") {
      if (!password || password.length < 6) {
        setError("Шинэ нууц үг хамгийн багадаа 6 тэмдэгт байх ёстой.");
        return;
      }
      if (password !== confirmPw) {
        setError("Нууц үг хоорондоо таарахгүй байна.");
        return;
      }
      setLoading(true);
      const res = await updatePassword(password);
      setLoading(false);
      if (!res.ok) {
        setError(res.error);
        return;
      }
      onSuccess?.("✓ Шинэ нууц үг амжилттай хадгалагдлаа!");
      onClose?.();
      return;
    }

    if (!email.trim()) {
      setError("И-мэйл хаягаа оруулна уу.");
      return;
    }

    if (mode === "reset") {
      setLoading(true);
      const res = await resetPassword(email);
      setLoading(false);
      if (!res.ok) {
        setError(res.error);
      } else {
        setInfoMsg(
          "Нууц үг сэргээх холбоосыг таны и-мэйл рүү илгээлээ. И-мэйлээ шалгана уу.",
        );
      }
      return;
    }

    if (!password || password.length < 6) {
      setError("Нууц үг хамгийн багадаа 6 тэмдэгт байх ёстой.");
      return;
    }

    if (mode === "signup") {
      if (password !== confirmPw) {
        setError("Нууц үг хоорондоо таарахгүй байна.");
        return;
      }
      setLoading(true);
      const res = await signUpWithEmail({
        email,
        password,
        fullName,
        username,
      });
      setLoading(false);
      if (!res.ok) {
        setError(res.error);
        return;
      }
      if (res.needsConfirmation) {
        setInfoMsg(
          "Бүртгэл үүслээ! Та и-мэйл хаяг руугаа орж баталгаажуулах холбоос дээр дарна уу.",
        );
        return;
      }
      onSuccess?.("🎉 Бүртгэл амжилттай үүслээ!");
      onClose?.();
      return;
    }

    // Login mode
    setLoading(true);
    const res = await signInWithEmail(email, password);
    setLoading(false);
    if (!res.ok) {
      setError(res.error);
      return;
    }
    onSuccess?.("✓ Амжилттай нэвтэрлээ!");
    onClose?.();
  };

  const handleSaveProfile = async (e) => {
    e.preventDefault();
    setError(null);
    setInfoMsg(null);
    setLoading(true);
    const res = await updateProfile({
      full_name: fullName.trim() || profile?.full_name || "Хэрэглэгч",
      username: username.trim() || profile?.username,
      avatar_url: avatarUrl.trim() || null,
    });
    setLoading(false);
    if (!res.ok) {
      setError(res.error);
    } else {
      setInfoMsg("✓ Профайл мэдээлэл амжилттай хадгалагдлаа!");
      onSuccess?.("✓ Профайл шинэчлэгдлээ");
    }
  };

  const copyUniqueId = () => {
    if (!profile?.unique_id) return;
    navigator.clipboard?.writeText(profile.unique_id);
    setCopiedId(true);
    setTimeout(() => setCopiedId(false), 2000);
  };

  // ── Logged-In Profile View ────────────────────────────────────────────────
  if (user && mode !== "new_password") {
    const displayName =
      profile?.full_name ||
      profile?.username ||
      user.user_metadata?.full_name ||
      user.email?.split("@")[0] ||
      "Хэрэглэгч";
    const displayAvatar =
      profile?.avatar_url ||
      user.user_metadata?.avatar_url ||
      user.user_metadata?.picture ||
      null;
    const expDateStr = profile?.vip_expiration
      ? new Date(profile.vip_expiration).toLocaleDateString("mn-MN", {
          year: "numeric",
          month: "short",
          day: "numeric",
        })
      : null;

    return (
      <div className="kat-modal-backdrop" onClick={onClose}>
        <div
          className="kat-auth-modal"
          onClick={(e) => e.stopPropagation()}
          style={{ maxWidth: 460 }}
        >
          <button
            className="kat-modal-close"
            onClick={onClose}
            aria-label="Хаах"
          >
            ×
          </button>

          <div style={{ display: "flex", alignItems: "center", gap: 16, marginBottom: 20 }}>
            {displayAvatar ? (
              <img
                src={displayAvatar}
                alt={displayName}
                style={{
                  width: 64,
                  height: 64,
                  borderRadius: "50%",
                  objectFit: "cover",
                  border: isVip
                    ? "2px solid var(--gold)"
                    : "2px solid var(--border)",
                }}
              />
            ) : (
              <div
                style={{
                  width: 64,
                  height: 64,
                  borderRadius: "50%",
                  background: "linear-gradient(135deg, #e50914, #990000)",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  fontSize: 26,
                  fontWeight: 700,
                  color: "#fff",
                }}
              >
                {displayName.slice(0, 1).toUpperCase()}
              </div>
            )}

            <div style={{ flex: 1, minWidth: 0 }}>
              <div
                style={{
                  fontSize: 18,
                  fontWeight: 700,
                  color: "#fff",
                  display: "flex",
                  alignItems: "center",
                  gap: 8,
                  flexWrap: "wrap",
                }}
              >
                <span>{displayName}</span>
                {isVip && <span className="kat-badge-vip">👑 VIP</span>}
                {isAdmin && <span className="kat-badge-admin">⚡ ADMIN</span>}
              </div>
              <div
                style={{
                  fontSize: 13,
                  color: "var(--text3)",
                  marginTop: 3,
                  overflow: "hidden",
                  textOverflow: "ellipsis",
                }}
              >
                {user.email}
              </div>
              {profile?.unique_id && (
                <div
                  style={{
                    marginTop: 6,
                    display: "inline-flex",
                    alignItems: "center",
                    gap: 8,
                    background: "var(--surface3)",
                    border: "1px solid var(--border)",
                    borderRadius: 6,
                    padding: "3px 9px",
                    fontSize: 12,
                  }}
                >
                  <span style={{ color: "var(--text3)" }}>ID:</span>
                  <strong style={{ color: "var(--gold)", letterSpacing: 0.5 }}>
                    {profile.unique_id}
                  </strong>
                  <button
                    type="button"
                    onClick={copyUniqueId}
                    style={{
                      background: "none",
                      border: "none",
                      color: copiedId ? "#3ecf8e" : "var(--text2)",
                      cursor: "pointer",
                      fontSize: 11.5,
                      fontWeight: 600,
                    }}
                  >
                    {copiedId ? "✓ Хуулсан" : "Хуулах"}
                  </button>
                </div>
              )}
            </div>
          </div>

          {/* VIP / Secret Banner */}
          {(() => {
            const hentaiOnly = isHentaiOnlyMode();
            const activeBanner = hentaiOnly ? isSecretVip : isVip;
            return (
              <div
                style={{
                  background: activeBanner
                    ? hentaiOnly
                      ? "linear-gradient(135deg, rgba(244,63,94,0.18), rgba(190,18,60,0.12))"
                      : "linear-gradient(135deg, rgba(245,197,24,0.16), rgba(229,9,20,0.12))"
                    : "var(--surface2)",
                  border: activeBanner
                    ? hentaiOnly
                      ? "1px solid rgba(244,63,94,0.48)"
                      : "1px solid rgba(245,197,24,0.45)"
                    : "1px solid var(--border)",
                  borderRadius: 12,
                  padding: "14px 16px",
                  marginBottom: 20,
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: 12,
                }}
              >
                <div>
                  {hentaiOnly ? (
                    <>
                      <div
                        style={{
                          fontSize: 14,
                          fontWeight: 700,
                          color: isSecretVip ? "#fb7185" : "#fff",
                        }}
                      >
                        {isSecretVip
                          ? "🔥 Secret (18+) Эрх Идэвхтэй"
                          : "🔥 Secret (18+) Эрх Идэвхгүй байна"}
                      </div>
                      <div
                        style={{
                          fontSize: 12,
                          color: "var(--text2)",
                          marginTop: 3,
                        }}
                      >
                        {isSecretVip
                          ? secretVipDaysLeft
                            ? `Дуусах хугацаа: ${secretVipDaysLeft} хоног үлдсэн`
                            : "Хугацаагүй Secret (18+) эрхтэй"
                          : "Бүх Хентай (18+) контентыг хязгааргүй үзэхийн тулд Secret багц авна уу"}
                      </div>
                      {isAnimeVip && (
                        <div
                          style={{
                            fontSize: 11.5,
                            color: "#a5b4fc",
                            marginTop: 5,
                            fontWeight: 600,
                          }}
                        >
                          {animeVipDaysLeft
                            ? `🎌 Анимэ хэсэг: Идэвхтэй (${animeVipDaysLeft} хоног үлдсэн)`
                            : "🎌 Анимэ хэсэг: Хугацаагүй тусгай эрхтэй"}
                        </div>
                      )}
                    </>
                  ) : (
                    <>
                      <div
                        style={{
                          fontSize: 14,
                          fontWeight: 700,
                          color: isVip ? "var(--gold)" : "#fff",
                        }}
                      >
                        {isVip ? "👑 VIP Эрх Идэвхтэй" : "💎 VIP Эрх Идэвхгүй байна"}
                      </div>
                      <div
                        style={{
                          fontSize: 12,
                          color: "var(--text2)",
                          marginTop: 3,
                        }}
                      >
                        {isVip
                          ? expDateStr
                            ? `Дуусах хугацаа: ${expDateStr} (${vipDaysLeft} хоног үлдсэн)`
                            : "Хугацаагүй VIP эрхтэй"
                          : "Бүх кино, драма болон VIP контентыг хязгааргүй үзээрэй"}
                      </div>
                      <div
                        style={{
                          fontSize: 11.5,
                          color: isSecretVip ? "#fb7185" : "var(--text3)",
                          marginTop: 4,
                          fontWeight: isSecretVip ? 600 : 400,
                        }}
                      >
                        {isSecretVip
                          ? secretVipDaysLeft
                            ? `🔥 Secret (18+): Идэвхтэй (${secretVipDaysLeft} хоног үлдсэн)`
                            : "🔥 Secret (18+): Хугацаагүй эрхтэй"
                          : "🔥 Secret (18+ Порн & Хентай): Тусдаа багц шаардлагатай"}
                      </div>
                      {isAnimeVip && (
                        <div
                          style={{
                            fontSize: 11.5,
                            color: "#a5b4fc",
                            marginTop: 4,
                            fontWeight: 600,
                          }}
                        >
                          {animeVipDaysLeft
                            ? `🎌 Анимэ хэсэг: Идэвхтэй (${animeVipDaysLeft} хоног үлдсэн)`
                            : "🎌 Анимэ хэсэг: Хугацаагүй тусгай эрхтэй"}
                        </div>
                      )}
                    </>
                  )}
                </div>
                <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                  {!hentaiOnly && (
                    <button
                      type="button"
                      className="btn btn-primary"
                      onClick={() => {
                        onClose?.();
                        onOpenVip?.("standard");
                      }}
                      style={{
                        background: "linear-gradient(135deg, #f5c518, #ff8c00)",
                        color: "#111",
                        fontWeight: 700,
                        padding: "8px 14px",
                        fontSize: 12.5,
                        whiteSpace: "nowrap",
                        border: "none",
                      }}
                    >
                      {isVip ? "VIP Сунгах" : "VIP Авах"}
                    </button>
                  )}
                  <button
                    type="button"
                    className={hentaiOnly ? "btn btn-primary" : "btn btn-secondary"}
                    onClick={() => {
                      onClose?.();
                      onOpenVip?.("secret");
                    }}
                    style={
                      hentaiOnly
                        ? {
                            background: "linear-gradient(135deg, #f43f5e, #be123c)",
                            color: "#fff",
                            fontWeight: 700,
                            padding: "8px 14px",
                            fontSize: 12.5,
                            whiteSpace: "nowrap",
                            border: "none",
                          }
                        : {
                            borderColor: "rgba(244, 63, 94, 0.55)",
                            color: "#fb7185",
                            background: "rgba(244, 63, 94, 0.12)",
                            fontWeight: 700,
                            padding: "6px 12px",
                            fontSize: 11.5,
                            whiteSpace: "nowrap",
                          }
                    }
                  >
                    {isSecretVip ? "🔥 Secret сунгах" : "🔥 Secret авах"}
                  </button>
                </div>
              </div>
            );
          })()}

          {error && <div className="kat-auth-error">⚠️ {error}</div>}
          {infoMsg && <div className="kat-auth-info">{infoMsg}</div>}

          <form onSubmit={handleSaveProfile}>
            <div className="kat-auth-field">
              <label>Хэрэглэгчийн нэр (Full name)</label>
              <input
                type="text"
                className="kat-auth-input"
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                placeholder="Таны нэр"
              />
            </div>

            <div className="kat-auth-field">
              <label>Username (@нэр)</label>
              <input
                type="text"
                className="kat-auth-input"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder="username"
              />
            </div>

            <div className="kat-auth-field">
              <label>Профайл зургийн холбоос (Avatar URL)</label>
              <input
                type="url"
                className="kat-auth-input"
                value={avatarUrl}
                onChange={(e) => setAvatarUrl(e.target.value)}
                placeholder="https://..."
              />
            </div>

            <div
              style={{
                display: "flex",
                gap: 10,
                marginTop: 18,
              }}
            >
              <button
                type="submit"
                className="btn btn-primary"
                disabled={loading}
                style={{ flex: 1, justifyContent: "center", padding: "11px" }}
              >
                {loading ? "Хадгалж байна…" : "Мэдээлэл хадгалах"}
              </button>
              <button
                type="button"
                className="btn btn-secondary"
                onClick={async () => {
                  await signOut();
                  onSuccess?.("Системээс гарлаа");
                  onClose?.();
                }}
                style={{
                  padding: "11px 16px",
                  color: "#ff6b6b",
                  borderColor: "rgba(255,107,107,0.3)",
                }}
              >
                Гарах
              </button>
            </div>
          </form>
        </div>
      </div>
    );
  }

  // ── Logged-Out Login / Signup / Reset / New-Password View ───────────────
  const handleDismiss = () => {
    if (mode === "new_password") clearPasswordRecovery?.();
    onClose?.();
  };
  return (
    <div
      className="kat-modal-backdrop"
      role="dialog"
      aria-modal="true"
      onClick={handleDismiss}
    >
      <div className="kat-auth-modal" onClick={(e) => e.stopPropagation()}>
        <button
          className="kat-modal-close"
          onClick={handleDismiss}
          aria-label="Хаах"
        >
          ×
        </button>

        {/* Brand header */}
        <div style={{ textAlign: "center", marginBottom: 20 }}>
          <div
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: 10,
              marginBottom: 6,
            }}
          >
            <img
              src={`${import.meta.env.BASE_URL}logo.svg`}
              alt="UZVERSE"
              className="kat-brand-logo kat-brand-logo--lg"
            />
            <span className="kat-brand-text" style={{ fontSize: 20 }}>
              UZVERSE
            </span>
          </div>
          <div style={{ fontSize: 13.5, color: "var(--text2)" }}>
            {mode === "login" &&
              "Өөрийн бүртгэлээр нэвтэрч кино, драма болон VIP эрхээ удирдаарай"}
            {mode === "signup" &&
              "Шинээр бүртгэл үүсгэж дуртай кино, драмануудаа хадгалаарай"}
            {mode === "reset" &&
              "Бүртгэлтэй и-мэйл хаягаа оруулж нууц үгээ сэргээнэ үү"}
            {mode === "new_password" &&
              "Шинэ нууц үгээ оруулж бүртгэлээ баталгаажуулна уу"}
          </div>
        </div>

        {/* Google Sign-In Button */}
        {mode !== "reset" && mode !== "new_password" && (
          <>
            <button
              type="button"
              className="kat-google-btn"
              onClick={handleGoogleLogin}
              disabled={googleLoading || loading}
            >
              <GoogleLogoSvg />
              <span>
                {googleLoading
                  ? "Google-тэй холбогдож байна…"
                  : "Google хаягаар үргэлжлүүлэх"}
              </span>
            </button>

            <div className="kat-auth-divider">
              <span>эсвэл и-мэйлээр</span>
            </div>

            {/* Login / Signup Tabs */}
            <div className="kat-auth-tabs">
              <button
                type="button"
                className={`kat-auth-tab${mode === "login" ? " active" : ""}`}
                onClick={() => {
                  setMode("login");
                  setError(null);
                  setInfoMsg(null);
                }}
              >
                Нэвтрэх
              </button>
              <button
                type="button"
                className={`kat-auth-tab${mode === "signup" ? " active" : ""}`}
                onClick={() => {
                  setMode("signup");
                  setError(null);
                  setInfoMsg(null);
                }}
              >
                Бүртгүүлэх
              </button>
            </div>
          </>
        )}

        {error && <div className="kat-auth-error">⚠️ {error}</div>}
        {infoMsg && <div className="kat-auth-info">{infoMsg}</div>}

        <form onSubmit={handleEmailSubmit}>
          {mode === "signup" && (
            <div
              style={{
                display: "grid",
                gridTemplateColumns: "1fr 1fr",
                gap: 10,
              }}
            >
              <div className="kat-auth-field">
                <label>Таны нэр</label>
                <input
                  type="text"
                  className="kat-auth-input"
                  placeholder="Болд"
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                />
              </div>
              <div className="kat-auth-field">
                <label>Хэрэглэгчийн нэр</label>
                <input
                  type="text"
                  className="kat-auth-input"
                  placeholder="bold_99"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                />
              </div>
            </div>
          )}

          {mode !== "new_password" && (
            <div className="kat-auth-field">
              <label>И-мэйл хаяг</label>
              <input
                type="email"
                className="kat-auth-input"
                placeholder="name@example.com"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
                autoFocus
              />
            </div>
          )}

          {mode !== "reset" && (
            <div className="kat-auth-field">
              <div
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                }}
              >
                <label style={{ marginBottom: 0 }}>
                  {mode === "new_password" ? "Шинэ нууц үг" : "Нууц үг"}
                </label>
                {mode === "login" && (
                  <button
                    type="button"
                    onClick={() => {
                      setMode("reset");
                      setError(null);
                      setInfoMsg(null);
                    }}
                    style={{
                      background: "none",
                      border: "none",
                      color: "var(--text3)",
                      fontSize: 12,
                      cursor: "pointer",
                    }}
                  >
                    Нууц үгээ мартсан?
                  </button>
                )}
              </div>
              <div style={{ position: "relative", marginTop: 6 }}>
                <input
                  type={showPw ? "text" : "password"}
                  className="kat-auth-input"
                  placeholder="••••••••"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  required
                  style={{ paddingRight: 42 }}
                />
                <button
                  type="button"
                  onClick={() => setShowPw((v) => !v)}
                  style={{
                    position: "absolute",
                    right: 12,
                    top: "50%",
                    transform: "translateY(-50%)",
                    background: "none",
                    border: "none",
                    color: "var(--text3)",
                    cursor: "pointer",
                    fontSize: 13,
                  }}
                >
                  {showPw ? "Нуух" : "Харах"}
                </button>
              </div>
            </div>
          )}

          {(mode === "signup" || mode === "new_password") && (
            <div className="kat-auth-field">
              <label>
                {mode === "new_password"
                  ? "Шинэ нууц үг давтах"
                  : "Нууц үг давтах"}
              </label>
              <input
                type={showPw ? "text" : "password"}
                className="kat-auth-input"
                placeholder="••••••••"
                value={confirmPw}
                onChange={(e) => setConfirmPw(e.target.value)}
                required
              />
            </div>
          )}

          <button
            type="submit"
            className="btn btn-primary"
            disabled={loading || googleLoading}
            style={{
              width: "100%",
              justifyContent: "center",
              padding: "12px",
              marginTop: 8,
              fontSize: 14,
              fontWeight: 700,
            }}
          >
            {loading
              ? "Түр хүлээнэ үү…"
              : mode === "login"
                ? "Нэвтрэх"
                : mode === "signup"
                  ? "Бүртгүүлэх"
                  : mode === "new_password"
                    ? "Нууц үг шинэчлэх"
                    : "Сэргээх холбоос илгээх"}
          </button>

          {mode === "reset" && (
            <button
              type="button"
              onClick={() => {
                setMode("login");
                setError(null);
                setInfoMsg(null);
              }}
              style={{
                width: "100%",
                marginTop: 10,
                background: "none",
                border: "none",
                color: "var(--text2)",
                fontSize: 13,
                cursor: "pointer",
                padding: "6px 0",
              }}
            >
              ← Нэвтрэх хэсэг рүү буцах
            </button>
          )}
        </form>
      </div>
    </div>
  );
}
