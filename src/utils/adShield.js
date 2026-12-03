import { storage, STORAGE_KEYS } from "./storage";
import { sourceSupportsSandbox } from "./api";

/**
 * Standard W3C iframe sandbox tokens that allow HTML5 video playback, scripts,
 * fullscreen presentation, and forms while blocking popup windows
 * (allow-popups omitted) and top-level redirects (allow-top-navigation omitted).
 */
export const IFRAME_POPUP_SHIELD_SANDBOX =
  "allow-scripts allow-same-origin allow-forms allow-presentation allow-orientation-lock";

export const POPUP_SHIELD_MODES = ["auto", "strict", "off"];
export const POPUP_SHIELD_CHANGED_EVENT = "streambert:popup-shield-changed";

export const ADGUARD_DNS_HOST = "dns.adguard-dns.com";
export const ADGUARD_IOS_GUIDE_URL =
  "https://adguard-dns.io/en/public-dns.html";
export const BRAVE_DOWNLOAD_URL = "https://brave.com/download/";
export const UBLOCK_LITE_EXTENSION_URL =
  "https://chromewebstore.google.com/detail/ublock-origin-lite/ddkjiahejlhfcafbddmgiahcphecmpfh";

export function normalizePopupShieldMode(raw) {
  const val = String(raw || "").trim().toLowerCase();
  if (val === "strict" || val === "off" || val === "auto") return val;
  return "auto";
}

export function getPopupShieldMode() {
  return normalizePopupShieldMode(storage.get(STORAGE_KEYS.POPUP_SHIELD_MODE));
}

export function setPopupShieldMode(mode) {
  const next = normalizePopupShieldMode(mode);
  storage.set(STORAGE_KEYS.POPUP_SHIELD_MODE, next);
  if (typeof window !== "undefined") {
    window.dispatchEvent(
      new CustomEvent(POPUP_SHIELD_CHANGED_EVENT, { detail: { mode: next } }),
    );
  }
  return next;
}

/**
 * Computes the HTML iframe `sandbox` attribute for a web player embed.
 * - Electron and NativeHlsPlayer never use iframe sandbox.
 * - "auto" (default): protects sandbox-friendly sources (Vidfast, VidSrc) and
 *   custom embed iframes automatically without breaking anti-sandbox servers
 *   like Vidrift.
 * - "strict": enforces popup-blocking sandbox on all third-party iframes.
 * - "off": disables sandbox completely.
 */
export function resolveIframeSandbox({
  mode = "auto",
  sourceId = "",
  usingCustomVideo = false,
  isElectron = false,
  usingNativeHls = false,
} = {}) {
  if (isElectron || usingNativeHls) return undefined;
  const resolvedMode = normalizePopupShieldMode(mode);
  if (resolvedMode === "off") return undefined;
  if (resolvedMode === "strict") return IFRAME_POPUP_SHIELD_SANDBOX;
  if (usingCustomVideo || sourceSupportsSandbox(sourceId)) {
    return IFRAME_POPUP_SHIELD_SANDBOX;
  }
  return undefined;
}

export function detectAdShieldPlatform(userAgent) {
  const ua =
    typeof userAgent === "string"
      ? userAgent
      : typeof navigator !== "undefined"
        ? navigator.userAgent || ""
        : "";
  if (/iphone|ipad|ipod/i.test(ua)) return "ios";
  if (/android/i.test(ua)) return "android";
  // iPadOS 13+ desktop Safari reports Macintosh + touch points
  if (
    typeof userAgent !== "string" &&
    typeof navigator !== "undefined" &&
    /macintosh/i.test(ua) &&
    Number(navigator.maxTouchPoints) > 1
  ) {
    return "ios";
  }
  return "desktop";
}
