import { useEffect, useState } from "react";
import { CloseIcon, ShieldBlockIcon } from "./Icons";
import { STORAGE_KEYS, storage } from "../utils/storage";
import {
  ADGUARD_DNS_HOST,
  BRAVE_DOWNLOAD_URL,
  detectAdShieldPlatform,
  setPopupShieldMode,
} from "../utils/adShield";

export const ADBLOCK_EXTENSION_URL =
  "https://chromewebstore.google.com/detail/adblock-%E2%80%94-block-ads-acros/gighmmpiobklfepjocnamgkkbiglidom";

const ADBLOCK_HINT_EVENT = "streambert:adblock-hint-changed";

/** Returns whether the user has dismissed the web AdBlock installation hint. */
export function isAdblockHintDismissed() {
  return Boolean(storage.get(STORAGE_KEYS.ADBLOCK_HINT_DISMISSED));
}

/** Persists the AdBlock banner dismissed state and syncs across active views. */
export function setAdblockHintDismissed(dismissed) {
  if (dismissed) {
    storage.set(STORAGE_KEYS.ADBLOCK_HINT_DISMISSED, true);
  } else {
    storage.remove(STORAGE_KEYS.ADBLOCK_HINT_DISMISSED);
  }
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent(ADBLOCK_HINT_EVENT));
  }
}

/**
 * Pure visibility check: only show the extension recommendation on web browser
 * sessions using third-party iframe embeds (never inside Electron or NativeHlsPlayer).
 */
export function shouldShowWebAdblockBanner({
  isElectron = false,
  usingNativeHls = false,
  dismissed = false,
} = {}) {
  return !isElectron && !usingNativeHls && !dismissed;
}

/**
 * Dismissible ad-protection bar above the web player with built-in Popup Shield
 * awareness and platform-tailored setup (Desktop AdBlock, Android Private DNS,
 * iPhone Brave / AdGuard DNS).
 */
export default function WebAdBlockBanner({
  isElectron = false,
  usingNativeHls = false,
  sandboxActive = false,
  canSwitchToSafeServer = false,
  onSwitchToSafeServer = null,
  onOpenGuide = null,
  platform: platformOverride = null,
}) {
  const [dismissed, setDismissed] = useState(() => isAdblockHintDismissed());
  const [copiedDns, setCopiedDns] = useState(false);

  useEffect(() => {
    const sync = () => setDismissed(isAdblockHintDismissed());
    window.addEventListener(ADBLOCK_HINT_EVENT, sync);
    window.addEventListener("storage", sync);
    return () => {
      window.removeEventListener(ADBLOCK_HINT_EVENT, sync);
      window.removeEventListener("storage", sync);
    };
  }, []);

  if (
    !shouldShowWebAdblockBanner({
      isElectron,
      usingNativeHls,
      dismissed,
    })
  ) {
    return null;
  }

  const platform = platformOverride || detectAdShieldPlatform();

  const handleCopyDns = async () => {
    try {
      await navigator.clipboard?.writeText?.(ADGUARD_DNS_HOST);
      setCopiedDns(true);
      setTimeout(() => setCopiedDns(false), 2200);
    } catch {
      onOpenGuide?.();
    }
  };

  const titleText = sandboxActive
    ? "🛡️ Popup хаагч идэвхтэй — шинэ таб / үсрэх цонх хаагдсан"
    : "Сурталчилгаа болон өөр хуудас руу үсрэхээс хамгаалах";

  const descContent =
    platform === "android" ? (
      <>
        Android дээр <strong>Private DNS → {ADGUARD_DNS_HOST}</strong> тавьбал
        30 сек дотор бүх сурталчилгаа хаагдана.
      </>
    ) : platform === "ios" ? (
      <>
        iPhone/iPad дээр <strong>Brave хөтөч</strong> эсвэл{" "}
        <strong>AdGuard DNS</strong> ашиглавал popup сурталчилгаа гарахгүй.
      </>
    ) : sandboxActive ? (
      <>
        Нэмэлтээр <strong>AdBlock</strong> суулгавал дотоод баннер сурталчилгаа ч
        бүрэн алга болно (тоглохгүй бол Popup хаагчаа түр унтраагаарай).
      </>
    ) : (
      <>
        Кино үзэхэд сурталчилгаа гаргахгүйн тулд{" "}
        <strong>AdBlock</strong> суулгах эсвэл{" "}
        <strong>Popup-гүй сервер</strong> сонгоорой.
      </>
    );

  return (
    <div
      className={`web-adblock-banner${sandboxActive ? " web-adblock-banner--shielded" : ""}`}
      role="region"
      aria-label="AdBlock зөвлөмж"
    >
      <div className="web-adblock-banner__left">
        <span className="web-adblock-banner__icon" aria-hidden="true">
          <ShieldBlockIcon size={16} />
        </span>
        <div className="web-adblock-banner__text">
          <div className="web-adblock-banner__title">{titleText}</div>
          <div className="web-adblock-banner__desc">{descContent}</div>
        </div>
      </div>

      <div className="web-adblock-banner__actions">
        {!sandboxActive && canSwitchToSafeServer && onSwitchToSafeServer && (
          <button
            type="button"
            className="web-adblock-secondary-btn"
            onClick={() => {
              setPopupShieldMode("auto");
              onSwitchToSafeServer();
            }}
            title="Popup хаагч (Sandbox) дэмждэг Vidfast сервер рүү шилжих"
          >
            🛡️ Popup-гүй сервер
          </button>
        )}

        {platform === "android" ? (
          <button
            type="button"
            className="web-adblock-cta"
            onClick={handleCopyDns}
            title="AdGuard Private DNS хаяг хуулах"
          >
            {copiedDns ? "✓ DNS хуулагдлаа" : "📋 AdGuard DNS хуулах"}
          </button>
        ) : platform === "ios" ? (
          <a
            className="web-adblock-cta"
            href={BRAVE_DOWNLOAD_URL}
            target="_blank"
            rel="noopener noreferrer"
          >
            Brave татах ↗
          </a>
        ) : (
          <a
            className="web-adblock-cta"
            href={ADBLOCK_EXTENSION_URL}
            target="_blank"
            rel="noopener noreferrer"
          >
            AdBlock татах ↗
          </a>
        )}

        {onOpenGuide && (
          <button
            type="button"
            className="web-adblock-secondary-btn"
            onClick={onOpenGuide}
            title="Утас болон компьютерын 30 секундын тохиргооны заавар"
          >
            30 сек заавар
          </button>
        )}

        <button
          type="button"
          className="web-adblock-close"
          onClick={() => setAdblockHintDismissed(true)}
          title="Санамжийг хаах"
          aria-label="Санамжийг хаах"
        >
          <CloseIcon />
        </button>
      </div>
    </div>
  );
}
