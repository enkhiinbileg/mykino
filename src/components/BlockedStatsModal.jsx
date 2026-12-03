import { useEffect, useState } from "react";
import { CloseIcon, ShieldBlockIcon } from "./Icons";
import {
  ADBLOCK_EXTENSION_URL,
  isAdblockHintDismissed,
  setAdblockHintDismissed,
} from "./WebAdBlockBanner";
import {
  ADGUARD_DNS_HOST,
  ADGUARD_IOS_GUIDE_URL,
  BRAVE_DOWNLOAD_URL,
  UBLOCK_LITE_EXTENSION_URL,
  POPUP_SHIELD_CHANGED_EVENT,
  detectAdShieldPlatform,
  getPopupShieldMode,
  setPopupShieldMode,
} from "../utils/adShield";

const SHIELD_MODE_OPTIONS = [
  {
    id: "auto",
    label: "🛡️ Ухаалаг",
    desc: "Vidfast, VidSrc болон тусгай линкүүд дээр popup-ийг автоматаар хаана",
  },
  {
    id: "strict",
    label: "🔒 Бүрэн хаалт",
    desc: "Бүх embed сервер дээр popup/redirect-ийг хүчээр хаана (зарим сервер тоглохгүй байж болно)",
  },
  {
    id: "off",
    label: "Унтраах",
    desc: "Хэрэв ямар нэг сервер sandbox хориглож тоглохгүй байвал түр унтраана",
  },
];

const DEVICE_TABS = [
  { id: "desktop", label: "💻 Компьютер" },
  { id: "android", label: "📱 Android" },
  { id: "ios", label: "🍎 iPhone / iPad" },
];

/**
 * Modal showing blocked ad/tracker stats in Electron, or the full cross-platform
 * ad & popup protection suite (built-in Sandbox Popup Shield + 30s Desktop /
 * Android Private DNS / iPhone setup guide) in web browsers.
 */
export default function BlockedStatsModal({
  sessionDomains = [],
  sessionTotal = 0,
  alltimeTotal = 0,
  isElectron = false,
  sandboxActive = false,
  canSwitchToSafeServer = false,
  onSwitchToSafeServer = null,
  initialPlatform = null,
  onClose,
}) {
  const [deviceTab, setDeviceTab] = useState(
    () => initialPlatform || detectAdShieldPlatform(),
  );
  const [shieldMode, setShieldMode] = useState(() => getPopupShieldMode());
  const [copiedDns, setCopiedDns] = useState(false);

  // Close on Escape
  useEffect(() => {
    const handler = (e) => {
      if (e.key === "Escape") onClose?.();
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [onClose]);

  useEffect(() => {
    const syncMode = () => setShieldMode(getPopupShieldMode());
    window.addEventListener(POPUP_SHIELD_CHANGED_EVENT, syncMode);
    return () => window.removeEventListener(POPUP_SHIELD_CHANGED_EVENT, syncMode);
  }, []);

  const showWebGuide = !isElectron && sessionTotal === 0;
  const hintDismissed = showWebGuide && isAdblockHintDismissed();

  const handleSelectShieldMode = (nextMode) => {
    const applied = setPopupShieldMode(nextMode);
    setShieldMode(applied);
  };

  const handleCopyDns = async () => {
    try {
      await navigator.clipboard?.writeText?.(ADGUARD_DNS_HOST);
      setCopiedDns(true);
      setTimeout(() => setCopiedDns(false), 2200);
    } catch {}
  };

  return (
    <div className="blocked-modal-overlay" onClick={onClose}>
      <div
        className="blocked-modal blocked-modal--wide"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="blocked-modal-header">
          <div className="blocked-modal-title">
            <ShieldBlockIcon size={15} />
            {showWebGuide
              ? "Сурталчилгаа хаах & Popup Хамгаалалт"
              : "Ads & Trackers Blocked"}
          </div>
          <button
            className="blocked-modal-close"
            onClick={onClose}
            title="Хаах"
          >
            <CloseIcon />
          </button>
        </div>

        {showWebGuide ? (
          <>
            <div className="web-adblock-modal-body">
              {/* Built-in Player Popup Shield (Sandbox) */}
              <div className="adshield-card">
                <div className="adshield-card__head">
                  <span className="adshield-card__title">
                    🛡️ Тоглуулагчийн Popup Хаагч (Sandbox)
                  </span>
                  <span
                    className={`adshield-status-pill${sandboxActive ? " active" : ""}`}
                  >
                    {sandboxActive ? "Идэвхтэй" : "Унтраалттай"}
                  </span>
                </div>
                <div className="adshield-mode-group" role="radiogroup" aria-label="Popup хаагчийн горим">
                  {SHIELD_MODE_OPTIONS.map((opt) => {
                    const active = shieldMode === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        role="radio"
                        aria-checked={active}
                        className={`adshield-mode-btn${active ? " active" : ""}`}
                        onClick={() => handleSelectShieldMode(opt.id)}
                      >
                        {opt.label}
                      </button>
                    );
                  })}
                </div>
                <p className="adshield-card__hint">
                  {
                    SHIELD_MODE_OPTIONS.find((o) => o.id === shieldMode)?.desc
                  }
                </p>
                {canSwitchToSafeServer && onSwitchToSafeServer && (
                  <button
                    type="button"
                    className="adshield-switch-btn"
                    onClick={() => {
                      handleSelectShieldMode("auto");
                      onSwitchToSafeServer();
                      onClose?.();
                    }}
                  >
                    🛡️ Popup-гүй сервер (Vidfast) руу шууд шилжих →
                  </button>
                )}
              </div>

              {/* 30-Second Device Setup Tabs */}
              <div className="adshield-tabs" role="tablist">
                {DEVICE_TABS.map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    role="tab"
                    aria-selected={deviceTab === t.id}
                    className={`adshield-tab${deviceTab === t.id ? " active" : ""}`}
                    onClick={() => setDeviceTab(t.id)}
                  >
                    {t.label}
                  </button>
                ))}
              </div>

              {deviceTab === "desktop" && (
                <div className="adshield-guide-panel">
                  <p className="web-adblock-modal-copy">
                    Chrome / Edge дээр доорх өргөтгөлүүдийн нэгийг 1 удаа суулгахад
                    бүх серверийн сурталчилгаа <strong>99% алга болно</strong>:
                  </p>
                  <div className="web-adblock-modal-actions">
                    <a
                      className="web-adblock-cta web-adblock-cta--full"
                      href={ADBLOCK_EXTENSION_URL}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      AdBlock өргөтгөл татах ↗
                    </a>
                    <div className="adshield-link-row">
                      <a
                        className="adshield-alt-link"
                        href={UBLOCK_LITE_EXTENSION_URL}
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        uBlock Origin Lite ↗
                      </a>
                      <a
                        className="adshield-alt-link"
                        href={BRAVE_DOWNLOAD_URL}
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        Brave хөтөч (суурилагдсан) ↗
                      </a>
                    </div>
                  </div>
                </div>
              )}

              {deviceTab === "android" && (
                <div className="adshield-guide-panel">
                  <p className="web-adblock-modal-copy">
                    <strong>Апп суулгах шаардлагагүй (30 секунд):</strong>{" "}
                    Android-ийн <strong>Private DNS</strong> тохируулбал Chrome болон
                    бүх хөтөч дээрх сурталчилгаа шууд хаагдана.
                  </p>
                  <div className="adshield-dns-box">
                    <code className="adshield-dns-code">{ADGUARD_DNS_HOST}</code>
                    <button
                      type="button"
                      className="adshield-copy-btn"
                      onClick={handleCopyDns}
                    >
                      {copiedDns ? "✓ Хуулагдлаа" : "📋 Хуулах"}
                    </button>
                  </div>
                  <ol className="adshield-steps">
                    <li>
                      Утасны <strong>Settings</strong> →{" "}
                      <strong>Network &amp; Internet</strong> (Samsung дээр{" "}
                      <strong>Connections → More connection settings</strong>)
                    </li>
                    <li>
                      <strong>Private DNS</strong> →{" "}
                      <strong>Private DNS provider hostname</strong> сонгоно
                    </li>
                    <li>
                      <code>{ADGUARD_DNS_HOST}</code> гэж наагаад{" "}
                      <strong>Save</strong> дарж хуудсаа шинэчилнэ
                    </li>
                  </ol>
                  <a
                    className="adshield-alt-link adshield-alt-link--full"
                    href={BRAVE_DOWNLOAD_URL}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    Эсвэл Brave хөтөч татаж үзэх ↗
                  </a>
                </div>
              )}

              {deviceTab === "ios" && (
                <div className="adshield-guide-panel">
                  <p className="web-adblock-modal-copy">
                    iPhone / iPad дээр сурталчилгаагүй үзэх хамгийн хялбар 2 арга:
                  </p>
                  <ol className="adshield-steps">
                    <li>
                      <strong>Хамгийн амархан (10 сек):</strong> App Store-оос үнэгүй{" "}
                      <strong>Brave Browser</strong> татаад <code>uzverse.site</code>{" "}
                      хаягаа Brave дотроос нээж үзнэ (popup 100% хаагддаг).
                    </li>
                    <li>
                      <strong>Safari дээр үзэх бол:</strong>{" "}
                      <strong>AdGuard DNS</strong> профайл суулгаад{" "}
                      <em>Settings → General → VPN &amp; Device Management</em>{" "}
                      хэсгээс идэвхжүүлнэ.
                    </li>
                  </ol>
                  <div className="adshield-link-row">
                    <a
                      className="web-adblock-cta"
                      style={{ flex: 1, justifyContent: "center" }}
                      href={BRAVE_DOWNLOAD_URL}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      Brave Browser ↗
                    </a>
                    <a
                      className="adshield-alt-link"
                      href={ADGUARD_IOS_GUIDE_URL}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      AdGuard iOS DNS ↗
                    </a>
                  </div>
                </div>
              )}

              {hintDismissed && (
                <button
                  type="button"
                  className="btn btn-ghost web-adblock-restore-btn"
                  onClick={() => {
                    setAdblockHintDismissed(false);
                    onClose?.();
                  }}
                >
                  Тоглуулагч дээр санамж дахин харуулах
                </button>
              )}
            </div>
            <div className="blocked-modal-footer">
              <ShieldBlockIcon size={13} />
              <span>
                Компьютер дээр <strong>UZVERSE Desktop App</strong> ашиглавал
                суурилагдсан AdBlock-той 0% сурталчилгаатай ажилладаг.
              </span>
            </div>
          </>
        ) : (
          <>
            <div className="blocked-modal-subtitle">
              {sessionTotal > 0
                ? `${sessionTotal} ad/tracker request${sessionTotal === 1 ? "" : "s"} blocked this session`
                : "Start playing content to see blocked ads & trackers."}
            </div>

            <div className="blocked-modal-list">
              {sessionDomains.length === 0 ? (
                <div className="blocked-modal-empty">
                  No ads or trackers blocked yet, play something to start.
                </div>
              ) : (
                sessionDomains.map(([domain, count]) => (
                  <div key={domain} className="blocked-modal-row">
                    <span className="blocked-modal-domain">{domain}</span>
                    <span className="blocked-modal-count">
                      {count.toLocaleString()}
                    </span>
                  </div>
                ))
              )}
            </div>

            <div className="blocked-modal-footer">
              <ShieldBlockIcon size={13} />
              All-time:&nbsp;
              <strong>
                {alltimeTotal.toLocaleString()} ad &amp; tracker request
                {alltimeTotal === 1 ? "" : "s"}
              </strong>
              &nbsp;blocked
            </div>
          </>
        )}
      </div>
    </div>
  );
}
