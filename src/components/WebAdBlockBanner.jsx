import { useEffect, useState } from "react";
import { CloseIcon, ShieldBlockIcon } from "./Icons";
import { STORAGE_KEYS, storage } from "../utils/storage";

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
 * Dismissible notice above the web player recommending AdBlock to prevent
 * third-party iframe popups and redirects while watching.
 */
export default function WebAdBlockBanner({
  isElectron = false,
  usingNativeHls = false,
}) {
  const [dismissed, setDismissed] = useState(() => isAdblockHintDismissed());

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

  return (
    <div className="web-adblock-banner" role="region" aria-label="AdBlock зөвлөмж">
      <div className="web-adblock-banner__left">
        <span className="web-adblock-banner__icon" aria-hidden="true">
          <ShieldBlockIcon size={16} />
        </span>
        <div className="web-adblock-banner__text">
          <div className="web-adblock-banner__title">
            Сурталчилгаа болон өөр хуудас руу үсрэхээс хамгаалах
          </div>
          <div className="web-adblock-banner__desc">
            Кино үзэхэд сурталчилгаа гаргахгүйн тулд{" "}
            <strong>AdBlock</strong> өргөтгөлийг суулгаарай (Chrome / Edge).
          </div>
        </div>
      </div>

      <div className="web-adblock-banner__actions">
        <a
          className="web-adblock-cta"
          href={ADBLOCK_EXTENSION_URL}
          target="_blank"
          rel="noopener noreferrer"
        >
          AdBlock татах ↗
        </a>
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
