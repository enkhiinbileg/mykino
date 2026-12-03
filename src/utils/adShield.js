import { storage, STORAGE_KEYS } from "./storage";

/**
 * Standard W3C iframe sandbox tokens that allow HTML5 video playback, scripts,
 * fullscreen presentation, and forms while blocking popup windows
 * (allow-popups omitted) and top-level redirects (allow-top-navigation omitted).
 */
export const IFRAME_POPUP_SHIELD_SANDBOX =
  "allow-scripts allow-same-origin allow-forms allow-presentation allow-orientation-lock";

export const POPUP_SHIELD_MODES = ["off", "custom", "strict"];
export const POPUP_SHIELD_CHANGED_EVENT = "streambert:popup-shield-changed";

export const ADGUARD_DNS_HOST = "dns.adguard-dns.com";
export const ADGUARD_IOS_GUIDE_URL =
  "https://adguard-dns.io/en/public-dns.html";
export const BRAVE_DOWNLOAD_URL = "https://brave.com/download/";
export const UBLOCK_LITE_EXTENSION_URL =
  "https://chromewebstore.google.com/detail/ublock-origin-lite/ddkjiahejlhfcafbddmgiahcphecmpfh";

export function normalizePopupShieldMode(raw) {
  const val = String(raw || "").trim().toLowerCase();
  if (val === "strict" || val === "custom" || val === "off") return val;
  // Default (and any legacy "auto" value) is "off" so embed servers that enforce
  // "Please Disable Sandbox" (Vidfast, VidSrc, Vidrift) always play cleanly.
  return "off";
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
 * - "off" (default): never sets sandbox so third-party embeds don't show "Please Disable Sandbox".
 * - "custom": only sandboxes custom third-party embed iframes.
 * - "strict": opt-in experimental popup-blocking sandbox for all embed iframes.
 */
export function resolveIframeSandbox({
  mode = "off",
  usingCustomVideo = false,
  isElectron = false,
  usingNativeHls = false,
} = {}) {
  if (isElectron || usingNativeHls) return undefined;
  const resolvedMode = normalizePopupShieldMode(mode);
  if (resolvedMode === "off") return undefined;
  if (resolvedMode === "strict") return IFRAME_POPUP_SHIELD_SANDBOX;
  if (resolvedMode === "custom" && usingCustomVideo) {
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
