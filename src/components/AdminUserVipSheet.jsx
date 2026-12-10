import { useState, useEffect, useMemo } from "react";
import { isSecretPlan } from "../utils/auth";

const DAY_PRESETS = [3, 7, 14, 30, 60, 90, 180, 365];
const NOTE_PRESETS = ["Хаан Банк", "QPay", "Бэлэг 🎁", "Туршилт"];

function estimatePlanDays(plan) {
  if (!plan) return 30;
  const val = Number(plan.duration_value) || 1;
  const unit = String(plan.duration_unit || "months").toLowerCase();
  if (unit.startsWith("day")) return val;
  if (unit.startsWith("week")) return val * 7;
  if (unit.startsWith("year")) return val * 365;
  return val * 30;
}

function computeResultPreview({
  user,
  tier,
  mode,
  plan,
  customDays,
  customDate,
}) {
  const isAnime = tier === "anime";
  const isSecret = tier === "secret";
  const currentExp = isAnime
    ? user?.anime_vip_expiration
    : isSecret
      ? user?.secret_vip_expiration
      : user?.vip_expiration;
  const currentlyActive = isAnime
    ? Boolean(user?.is_anime_vip)
    : isSecret
      ? Boolean(user?.is_secret_vip)
      : Boolean(user?.is_vip);

  if (mode === "lifetime" || (isAnime && mode === "plan")) {
    return {
      isLifetime: true,
      text: "♾️ Хугацаа дуусахгүй байнгын эрх идэвхжинэ",
      daysAdded: null,
    };
  }

  if (mode === "date") {
    const parsed = new Date(customDate);
    if (Number.isNaN(parsed.getTime())) {
      return { isLifetime: false, text: "Огноо сонгоно уу", daysAdded: null };
    }
    return {
      isLifetime: false,
      text: `📆 ${parsed.toLocaleDateString("mn-MN")} өдрийг дуустал`,
      daysAdded: null,
    };
  }

  const days =
    mode === "days"
      ? Math.max(1, Math.round(Number(customDays) || 7))
      : estimatePlanDays(plan);

  const now = Date.now();
  const baseMs =
    currentlyActive && currentExp && new Date(currentExp).getTime() > now
      ? new Date(currentExp).getTime()
      : now;
  const endDate = new Date(baseMs + days * 24 * 60 * 60 * 1000);
  const stacked = currentlyActive && currentExp && new Date(currentExp).getTime() > now;

  return {
    isLifetime: false,
    daysAdded: days,
    text: `📅 ${endDate.toLocaleDateString("mn-MN")} хүртэл (+${days} хоног${stacked ? " сунгана" : ""})`,
  };
}

export default function AdminUserVipSheet({
  user,
  vipStatus,
  vipPlans = [],
  initialTier = "vip",
  initialMode = "plan",
  initialPlanId = "",
  initialDays = 30,
  initialDate = "",
  initialNote = "",
  granting = false,
  isPrimaryOwner = false,
  userGrants = [],
  onGrant,
  onRevoke,
  onToggleAdmin,
  onCopyField,
  copiedUserField = null,
  onClose,
}) {
  const [sheetTab, setSheetTab] = useState("grant"); // "grant" | "manage"
  const [tier, setTier] = useState(initialTier);
  const [mode, setMode] = useState(() =>
    initialTier === "anime" && initialMode === "plan" ? "lifetime" : initialMode,
  );
  const [planId, setPlanId] = useState(initialPlanId);
  const [days, setDays] = useState(Number(initialDays) || 30);
  const [expDate, setExpDate] = useState(
    initialDate ||
      new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10),
  );
  const [note, setNote] = useState(initialNote || "");
  const [confirmRevokeTier, setConfirmRevokeTier] = useState(null);
  const [justGrantedMsg, setJustGrantedMsg] = useState("");

  // Sync valid plan whenever tier changes
  const tierPlans = useMemo(
    () =>
      vipPlans.filter((p) =>
        tier === "secret" ? isSecretPlan(p) : !isSecretPlan(p),
      ),
    [vipPlans, tier],
  );

  const selectedPlan = useMemo(
    () =>
      tierPlans.find((p) => String(p.id) === String(planId)) ||
      tierPlans[0] ||
      vipPlans[0] ||
      null,
    [tierPlans, vipPlans, planId],
  );

  useEffect(() => {
    if (tier === "anime") {
      if (mode === "plan") setMode("lifetime");
      return;
    }
    if (
      tierPlans.length > 0 &&
      !tierPlans.some((p) => String(p.id) === String(planId))
    ) {
      setPlanId(String(tierPlans[0].id));
    }
  }, [tier, tierPlans, planId, mode]);

  // Escape key & scroll lock while sheet is open
  useEffect(() => {
    const onKey = (e) => {
      if (e.key === "Escape") onClose?.();
    };
    window.addEventListener("keydown", onKey);
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = prevOverflow;
    };
  }, [onClose]);

  const preview = useMemo(
    () =>
      computeResultPreview({
        user,
        tier,
        mode,
        plan: selectedPlan,
        customDays: days,
        customDate: expDate,
      }),
    [user, tier, mode, selectedPlan, days, expDate],
  );

  const isAnime = tier === "anime";
  const isSecret = tier === "secret";
  const currentlyActiveForTier = isAnime
    ? vipStatus.activeAnime
    : isSecret
      ? vipStatus.activeSecret
      : vipStatus.activeVip;
  const actionVerb = currentlyActiveForTier ? "сунгах" : "олгох";
  const tierIcon = isAnime ? "🎌" : isSecret ? "🔥" : "👑";
  const tierName = isAnime ? "Анимэ" : isSecret ? "Secret" : "VIP";

  const ctaLabel = (() => {
    if (granting) return "⏳ Эрх олгож байна…";
    if (mode === "lifetime" || (isAnime && mode === "plan")) {
      return `♾️ Хугацаагүй ${tierName} ${actionVerb}`;
    }
    if (mode === "days") {
      return `${tierIcon} +${Math.max(1, Number(days) || 1)} хоног ${tierName} ${actionVerb}`;
    }
    if (mode === "date") {
      return `📆 ${expDate} хүртэл ${tierName} ${actionVerb}`;
    }
    const priceStr = selectedPlan?.price
      ? ` · ${Number(selectedPlan.price).toLocaleString()}₮`
      : "";
    return `${tierIcon} ${selectedPlan?.title || tierName} ${actionVerb}${priceStr}`;
  })();

  const handleConfirmGrant = async () => {
    if (!user || granting) return;
    const overrideOpts = {
      tier,
      note,
    };
    if (mode === "lifetime" || (isAnime && mode === "plan")) {
      overrideOpts.isLifetime = true;
    } else if (mode === "days") {
      overrideOpts.customDays = Math.max(1, Math.round(Number(days) || 7));
    } else if (mode === "date") {
      overrideOpts.customExpirationDate = expDate;
    } else {
      overrideOpts.plan = selectedPlan;
    }

    const res = await onGrant?.(user, overrideOpts);
    if (res?.ok) {
      setJustGrantedMsg(
        `✅ ${res.packageTitle || selectedPlan?.title || tierName} амжилттай олголоо!`,
      );
      setTimeout(() => setJustGrantedMsg(""), 3500);
    }
  };

  if (!user) return null;

  const activeTiersCount =
    (vipStatus.activeVip ? 1 : 0) +
    (vipStatus.activeSecret ? 1 : 0) +
    (vipStatus.activeAnime ? 1 : 0);

  return (
    <div
      className="avip-sheet-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="Хэрэглэгчид VIP эрх олгох"
      onClick={onClose}
    >
      <div className="avip-sheet-panel" onClick={(e) => e.stopPropagation()}>
        {/* Mobile grab bar */}
        <div className="avip-sheet-grab-wrap">
          <span className="avip-sheet-grab" />
        </div>

        {/* Sticky Sheet Header */}
        <div className="avip-sheet-header">
          <div className="avip-sheet-user-row">
            <div className="avip-sheet-avatar-wrap">
              {user.avatar_url ? (
                <img
                  src={user.avatar_url}
                  alt={user.full_name || user.email}
                  className="avip-sheet-avatar-img"
                />
              ) : (
                <div
                  className={`avip-sheet-avatar-fallback${vipStatus.activeVip ? " is-vip" : ""}`}
                >
                  {(user.full_name || user.email || "U")
                    .slice(0, 1)
                    .toUpperCase()}
                </div>
              )}
              {vipStatus.isOnline && <span className="avip-online-dot" />}
            </div>

            <div className="avip-sheet-user-meta">
              <div className="avip-sheet-user-name">
                {user.full_name || user.username || "Хэрэглэгч"}
              </div>
              <div className="avip-sheet-id-row">
                {user.unique_id && (
                  <button
                    type="button"
                    className="avip-id-chip"
                    onClick={() =>
                      onCopyField?.(user.unique_id, `sheet_uid_${user.id}`)
                    }
                  >
                    {copiedUserField === `sheet_uid_${user.id}`
                      ? "✓ Хуулсан"
                      : `ID: ${user.unique_id}`}
                  </button>
                )}
                {user.email && (
                  <button
                    type="button"
                    className="avip-email-chip"
                    onClick={() =>
                      onCopyField?.(user.email, `sheet_email_${user.id}`)
                    }
                  >
                    {copiedUserField === `sheet_email_${user.id}`
                      ? "✓ Хуулсан"
                      : user.email}
                  </button>
                )}
              </div>
            </div>

            <button
              type="button"
              className="avip-sheet-close"
              onClick={onClose}
              aria-label="Хаах"
            >
              ✕
            </button>
          </div>

          {/* 2-Tab Segmented Switcher */}
          <div className="avip-sheet-tabs" role="tablist">
            <button
              type="button"
              role="tab"
              aria-selected={sheetTab === "grant"}
              className={`avip-sheet-tab${sheetTab === "grant" ? " active" : ""}`}
              onClick={() => setSheetTab("grant")}
            >
              ⚡ Эрх олгох / Сунгах
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={sheetTab === "manage"}
              className={`avip-sheet-tab${sheetTab === "manage" ? " active" : ""}`}
              onClick={() => setSheetTab("manage")}
            >
              ⚙️ Цуцлах & Түүх
              {activeTiersCount > 0 && (
                <span className="avip-sheet-tab-badge">{activeTiersCount}</span>
              )}
            </button>
          </div>
        </div>

        {/* Scrollable Sheet Body */}
        <div className="avip-sheet-body">
          {/* Current Status Mini Cards (tapping a card switches tier!) */}
          <div className="avip-sheet-status-grid">
            <button
              type="button"
              className={`avip-sheet-status-card${vipStatus.activeVip ? " is-vip" : ""}${tier === "vip" && sheetTab === "grant" ? " is-selected" : ""}`}
              onClick={() => {
                setTier("vip");
                setSheetTab("grant");
              }}
            >
              <span className="avip-st-label">👑 VIP</span>
              <strong className="avip-st-val">
                {vipStatus.activeVip
                  ? vipStatus.isLifetime
                    ? "♾️ Хугацаагүй"
                    : `${vipStatus.daysLeft}х үлдсэн`
                  : "Идэвхгүй"}
              </strong>
            </button>

            <button
              type="button"
              className={`avip-sheet-status-card${vipStatus.activeSecret ? " is-secret" : ""}${tier === "secret" && sheetTab === "grant" ? " is-selected" : ""}`}
              onClick={() => {
                setTier("secret");
                setSheetTab("grant");
              }}
            >
              <span className="avip-st-label">🔥 Secret</span>
              <strong className="avip-st-val">
                {vipStatus.activeSecret
                  ? vipStatus.isSecretLifetime
                    ? "♾️ Хугацаагүй"
                    : `${vipStatus.secretDaysLeft}х үлдсэн`
                  : "Идэвхгүй"}
              </strong>
            </button>

            <button
              type="button"
              className={`avip-sheet-status-card${vipStatus.activeAnime ? " is-anime" : ""}${tier === "anime" && sheetTab === "grant" ? " is-selected" : ""}`}
              onClick={() => {
                setTier("anime");
                setSheetTab("grant");
              }}
            >
              <span className="avip-st-label">🎌 Анимэ</span>
              <strong className="avip-st-val">
                {vipStatus.activeAnime
                  ? vipStatus.isAnimeLifetime
                    ? "♾️ Хугацаагүй"
                    : `${vipStatus.animeDaysLeft}х үлдсэн`
                  : "Идэвхгүй"}
              </strong>
            </button>
          </div>

          {justGrantedMsg && (
            <div className="avip-sheet-success-banner">{justGrantedMsg}</div>
          )}

          {sheetTab === "grant" ? (
            <div className="avip-sheet-grant-flow">
              {/* Step 1: Tier Picker */}
              <div className="avip-sheet-section">
                <div className="avip-sheet-sec-label">1. Эрхийн төрөл сонгох</div>
                <div className="avip-tier-seg-grid">
                  {[
                    { id: "vip", icon: "👑", label: "Энгийн VIP" },
                    { id: "secret", icon: "🔥", label: "Secret 18+" },
                    { id: "anime", icon: "🎌", label: "Анимэ эрх" },
                  ].map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      className={`avip-tier-choice avip-tier-choice--${item.id}${tier === item.id ? " active" : ""}`}
                      onClick={() => setTier(item.id)}
                    >
                      <span className="avip-tier-choice-ico">{item.icon}</span>
                      <span>{item.label}</span>
                    </button>
                  ))}
                </div>
              </div>

              {/* Step 2: Mode & Plan/Days Picker */}
              <div className="avip-sheet-section">
                <div className="avip-sheet-sec-label">2. Хугацаа / Багц сонгох</div>
                <div className="avip-mode-pills-row">
                  {[
                    ...(isAnime ? [] : [{ id: "plan", label: "📦 Багцаар" }]),
                    { id: "days", label: "📅 Хоногоор" },
                    { id: "date", label: "📆 Огноо" },
                    { id: "lifetime", label: "♾️ Хугацаагүй" },
                  ].map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      className={`avip-mode-pill${mode === m.id ? " active" : ""}`}
                      onClick={() => setMode(m.id)}
                    >
                      {m.label}
                    </button>
                  ))}
                </div>

                {/* Big Tap-Friendly Visual Plan Cards (No fiddly mobile <select>!) */}
                {mode === "plan" && !isAnime && (
                  <div className="avip-plan-cards-grid">
                    {(tierPlans.length > 0 ? tierPlans : vipPlans).map((p) => {
                      const active = String(selectedPlan?.id) === String(p.id);
                      return (
                        <button
                          key={p.id}
                          type="button"
                          className={`avip-plan-card avip-plan-card--${tier}${active ? " active" : ""}`}
                          onClick={() => setPlanId(String(p.id))}
                        >
                          <div className="avip-plan-card-title">{p.title}</div>
                          <div className="avip-plan-card-price">
                            {Number(p.price || 0).toLocaleString()}₮
                          </div>
                        </button>
                      );
                    })}
                  </div>
                )}

                {/* Big Touch Day Presets + Stepper */}
                {mode === "days" && (
                  <div className="avip-days-picker">
                    <div className="avip-days-grid">
                      {DAY_PRESETS.map((d) => (
                        <button
                          key={d}
                          type="button"
                          className={`avip-day-btn${Number(days) === d ? " active" : ""}`}
                          onClick={() => setDays(d)}
                        >
                          +{d}х
                        </button>
                      ))}
                    </div>
                    <div className="avip-days-stepper">
                      <button
                        type="button"
                        className="avip-stepper-btn"
                        onClick={() => setDays((d) => Math.max(1, (Number(d) || 1) - 1))}
                        aria-label="1 хоног хасах"
                      >
                        −
                      </button>
                      <input
                        type="number"
                        inputMode="numeric"
                        min={1}
                        max={3650}
                        className="kat-auth-input avip-days-input"
                        value={days}
                        onChange={(e) => setDays(e.target.value)}
                      />
                      <span className="avip-days-unit">хоног</span>
                      <button
                        type="button"
                        className="avip-stepper-btn"
                        onClick={() => setDays((d) => Math.min(3650, (Number(d) || 0) + 1))}
                        aria-label="1 хоног нэмэх"
                      >
                        +
                      </button>
                    </div>
                  </div>
                )}

                {/* Date Picker */}
                {mode === "date" && (
                  <input
                    type="date"
                    className="kat-auth-input avip-date-input"
                    value={expDate}
                    onChange={(e) => setExpDate(e.target.value)}
                  />
                )}

                {/* Live Expiration Result Preview */}
                <div className={`avip-preview-box avip-preview-box--${tier}`}>
                  {preview.text}
                </div>
              </div>

              {/* Step 3: Optional Note with 1-Tap Chips */}
              <div className="avip-sheet-section">
                <div className="avip-sheet-sec-label">
                  3. Тэмдэглэл (заавал биш)
                </div>
                <div className="avip-note-chips">
                  {NOTE_PRESETS.map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      className={`avip-note-chip${note === preset ? " active" : ""}`}
                      onClick={() =>
                        setNote((prev) => (prev === preset ? "" : preset))
                      }
                    >
                      {preset}
                    </button>
                  ))}
                </div>
                <input
                  type="text"
                  className="kat-auth-input avip-note-input"
                  placeholder="Жнь: Хаан банк 15,000₮ шилжүүлэг…"
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                />
              </div>
            </div>
          ) : (
            /* Manage / Revoke / Role / History Tab */
            <div className="avip-sheet-manage-flow">
              {/* Active Tiers Revoke Section */}
              <div className="avip-sheet-section">
                <div className="avip-sheet-sec-label">Идэвхтэй эрх цуцлах</div>
                {activeTiersCount === 0 ? (
                  <div className="avip-empty-inline">
                    Энэ хэрэглэгчид одоогоор идэвхтэй VIP / Secret / Анимэ эрх
                    байхгүй байна.
                  </div>
                ) : (
                  <div className="avip-revoke-list">
                    {[
                      vipStatus.activeVip && {
                        id: "vip",
                        label: "👑 Энгийн VIP эрх цуцлах",
                        exp: vipStatus.isLifetime
                          ? "Хугацаагүй"
                          : `${vipStatus.expStr} хүртэл`,
                      },
                      vipStatus.activeSecret && {
                        id: "secret",
                        label: "🔥 Secret (18+) эрх цуцлах",
                        exp: vipStatus.isSecretLifetime
                          ? "Хугацаагүй"
                          : `${vipStatus.secretExpStr} хүртэл`,
                      },
                      vipStatus.activeAnime && {
                        id: "anime",
                        label: "🎌 Анимэ эрх цуцлах",
                        exp: vipStatus.isAnimeLifetime
                          ? "Хугацаагүй"
                          : `${vipStatus.animeExpStr} хүртэл`,
                      },
                    ]
                      .filter(Boolean)
                      .map((item) => (
                        <div key={item.id} className="avip-revoke-row">
                          <div>
                            <div className="avip-revoke-title">{item.label}</div>
                            <div className="avip-revoke-sub">{item.exp}</div>
                          </div>
                          {confirmRevokeTier === item.id ? (
                            <div className="avip-revoke-confirm-pair">
                              <button
                                type="button"
                                className="avip-revoke-yes"
                                disabled={granting}
                                onClick={async () => {
                                  await onRevoke?.(user, item.id);
                                  setConfirmRevokeTier(null);
                                }}
                              >
                                Тийм, цуцлах
                              </button>
                              <button
                                type="button"
                                className="avip-revoke-no"
                                onClick={() => setConfirmRevokeTier(null)}
                              >
                                Болих
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              className="avip-revoke-trigger"
                              disabled={granting}
                              onClick={() => setConfirmRevokeTier(item.id)}
                            >
                              ✕ Цуцлах
                            </button>
                          )}
                        </div>
                      ))}
                  </div>
                )}
              </div>

              {/* Admin Role Toggle */}
              {!isPrimaryOwner && (
                <div className="avip-sheet-section">
                  <div className="avip-sheet-sec-label">Админ эрхийн төлөв</div>
                  <button
                    type="button"
                    className={`avip-admin-toggle-btn${user.is_admin ? " is-admin" : ""}`}
                    disabled={granting}
                    onClick={() => onToggleAdmin?.(user)}
                  >
                    {user.is_admin
                      ? "🛡️ Админ эрх хасах"
                      : "🛡️ Админ эрх олгох"}
                  </button>
                </div>
              )}

              {/* User Grant History */}
              <div className="avip-sheet-section">
                <div className="avip-sheet-sec-label">
                  📜 Эрх олгосон сүүлийн түүх ({userGrants.length})
                </div>
                {userGrants.length === 0 ? (
                  <div className="avip-empty-inline">
                    Өмнө нь гараар эрх олгосон түүх алга байна.
                  </div>
                ) : (
                  <div className="avip-history-list">
                    {userGrants.slice(0, 6).map((g) => (
                      <div key={g.id} className="avip-history-item">
                        <div>
                          <strong>{g.package_type}</strong>
                          {g.price > 0 && (
                            <span style={{ color: "#3ecf8e", marginLeft: 6 }}>
                              {Number(g.price).toLocaleString()}₮
                            </span>
                          )}
                        </div>
                        <span className="avip-history-date">
                          {new Date(g.granted_at).toLocaleString("mn-MN")}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>

        {/* Sticky Thumb-Zone Footer */}
        <div className="avip-sheet-footer">
          {sheetTab === "grant" ? (
            <button
              type="button"
              className={`avip-sheet-confirm-btn avip-sheet-confirm-btn--${tier}`}
              disabled={granting}
              onClick={handleConfirmGrant}
            >
              {ctaLabel}
            </button>
          ) : (
            <button
              type="button"
              className="btn btn-secondary avip-sheet-done-btn"
              onClick={onClose}
            >
              Болсон / Хаах
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
