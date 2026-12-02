/**
 * Shared fullscreen, mobile landscape orientation lock, and iOS native video
 * fullscreen helpers for video players.
 * Ensures true fullscreen + landscape + Mongolian subtitles across desktop,
 * Android (DOM Fullscreen + orientation lock), and iPhone (native AVPlayer
 * webkitEnterFullscreen with WebVTT track + CSS 90deg landscape fallback).
 */

let cssRotationSyncCleanup = null;

export function getFullscreenElement() {
  if (typeof document === "undefined") return null;
  return document.fullscreenElement || document.webkitFullscreenElement || null;
}

export function isTouchMobileDevice() {
  if (typeof window === "undefined") return false;
  try {
    const coarse = Boolean(window.matchMedia?.("(pointer: coarse)")?.matches);
    const hasTouch =
      "ontouchstart" in window || Number(navigator?.maxTouchPoints || 0) > 0;
    const shortSide = Math.min(
      window.innerWidth || 9999,
      window.innerHeight || 9999,
      window.screen?.width || 9999,
      window.screen?.height || 9999,
    );
    return coarse || (hasTouch && shortSide > 0 && shortSide <= 900);
  } catch {
    return false;
  }
}

export function canUseNativeElementFullscreen(el) {
  return Boolean(
    el &&
      (typeof el.requestFullscreen === "function" ||
        typeof el.webkitRequestFullscreen === "function"),
  );
}

export function canUseIosNativeVideoFullscreen(videoEl) {
  return Boolean(
    videoEl && typeof videoEl.webkitEnterFullscreen === "function",
  );
}

export function isCssRotatedLandscape() {
  if (typeof document === "undefined") return false;
  return document.documentElement.getAttribute("data-player-rotated") === "1";
}

function detachCssRotationSync() {
  if (typeof cssRotationSyncCleanup === "function") {
    try {
      cssRotationSyncCleanup();
    } catch {}
    cssRotationSyncCleanup = null;
  }
}

function attachCssRotationSync() {
  detachCssRotationSync();
  if (typeof window === "undefined" || typeof document === "undefined") return;
  const sync = () => {
    if (document.documentElement.getAttribute("data-player-fullscreen") !== "1") {
      detachCssRotationSync();
      return;
    }
    const isPortrait = (window.innerHeight || 0) > (window.innerWidth || 0);
    if (!isPortrait) {
      // User physically turned device to landscape — stop CSS 90deg transform
      document.documentElement.removeAttribute("data-player-rotated");
    }
  };
  window.addEventListener("resize", sync);
  window.addEventListener("orientationchange", sync);
  cssRotationSyncCleanup = () => {
    window.removeEventListener("resize", sync);
    window.removeEventListener("orientationchange", sync);
  };
}

export function tryLockMobileLandscape() {
  try {
    if (typeof window === "undefined") return;
    if (!isTouchMobileDevice()) return;
    const lock = window.screen?.orientation?.lock;
    if (typeof lock === "function") {
      Promise.resolve(lock.call(window.screen.orientation, "landscape")).catch(
        () => {
          try {
            Promise.resolve(
              lock.call(window.screen.orientation, "landscape-primary"),
            ).catch(() => {});
          } catch {}
        },
      );
    }
  } catch {}
}

function tryUnlockOrientation() {
  try {
    if (typeof window === "undefined") return;
    const unlock = window.screen?.orientation?.unlock;
    if (typeof unlock === "function") {
      unlock.call(window.screen.orientation);
    }
  } catch {}
}

export function exitNativeFullscreenOnly(videoEl = null) {
  const activeFs = getFullscreenElement();
  if (activeFs) {
    try {
      const res = (
        document.exitFullscreen || document.webkitExitFullscreen
      )?.call(document);
      if (res && typeof res.catch === "function") res.catch(() => {});
    } catch {}
  }
  if (
    videoEl &&
    videoEl.webkitDisplayingFullscreen &&
    typeof videoEl.webkitExitFullscreen === "function"
  ) {
    try {
      videoEl.webkitExitFullscreen();
    } catch {}
  }
}

export function enterCssFullscreen(
  setCssFullscreen,
  { autoRotateLandscape = true } = {},
) {
  setCssFullscreen?.(true);
  if (typeof document !== "undefined") {
    document.documentElement.setAttribute("data-player-fullscreen", "1");
    const isPortraitPhone =
      autoRotateLandscape &&
      isTouchMobileDevice() &&
      typeof window !== "undefined" &&
      (window.innerHeight || 0) > (window.innerWidth || 0);
    if (isPortraitPhone) {
      document.documentElement.setAttribute("data-player-rotated", "1");
      attachCssRotationSync();
      tryLockMobileLandscape();
    } else {
      document.documentElement.removeAttribute("data-player-rotated");
      detachCssRotationSync();
    }
  }
}

export function toggleCssLandscapeRotation() {
  if (typeof document === "undefined") return false;
  const currently = isCssRotatedLandscape();
  if (currently) {
    document.documentElement.removeAttribute("data-player-rotated");
    detachCssRotationSync();
    return false;
  }
  document.documentElement.setAttribute("data-player-rotated", "1");
  attachCssRotationSync();
  return true;
}

export function exitAnyFullscreen(setCssFullscreen, videoEl = null) {
  exitNativeFullscreenOnly(videoEl);
  tryUnlockOrientation();
  detachCssRotationSync();
  setCssFullscreen?.(false);
  if (typeof document !== "undefined") {
    document.documentElement.removeAttribute("data-player-fullscreen");
    document.documentElement.removeAttribute("data-player-rotated");
  }
}

function callRequestFullscreen(el) {
  if (!el) return null;
  if (typeof el.requestFullscreen === "function") {
    try {
      return el.requestFullscreen({ navigationUI: "hide" });
    } catch {
      return el.requestFullscreen();
    }
  }
  if (typeof el.webkitRequestFullscreen === "function") {
    return el.webkitRequestFullscreen();
  }
  return null;
}

function tryEnterIosNativeVideoFullscreen(
  videoEl,
  onBeforeNativeVideoFullscreen = null,
) {
  if (!canUseIosNativeVideoFullscreen(videoEl)) return false;
  try {
    onBeforeNativeVideoFullscreen?.(videoEl);
    // Ensure playback starts cleanly when entering native iOS AVPlayer fullscreen
    if (videoEl.readyState === 0 && typeof videoEl.play === "function") {
      try {
        videoEl.play()?.catch?.(() => {});
      } catch {}
    }
    videoEl.webkitEnterFullscreen();
    return true;
  } catch {
    return false;
  }
}

/**
 * When a child <iframe> enters native fullscreen directly (e.g. clicking the
 * player's own `[ ]` icon), the browser puts ONLY the <iframe> into the top layer,
 * hiding sibling overlays like Mongolian subtitles.
 * Promote fullscreen to the parent .player-wrap container (or fall back cleanly
 * to viewport CSS fullscreen if the browser blocks async requestFullscreen).
 */
export function promoteIframeFullscreenToContainer({
  fsElement,
  prevFsElement = null,
  iframeEl,
  wrapEl,
  hasOverlayContent = false,
  isCssFullscreen = false,
  setCssFullscreen,
  suppressNextNullExitRef = null,
}) {
  if (!fsElement) {
    if (suppressNextNullExitRef?.current) {
      suppressNextNullExitRef.current = false;
      return "suppressed";
    }
    tryUnlockOrientation();
    if (isCssFullscreen) {
      exitAnyFullscreen(setCssFullscreen);
      return "exited-css";
    }
    return "noop";
  }

  if (fsElement === wrapEl) {
    tryLockMobileLandscape();
    return "container-active";
  }

  // User clicked the iframe's own [ ] button while container was ALREADY in native
  // fullscreen (because the cross-origin iframe thinks it wasn't fullscreen) -> exit!
  if (wrapEl && prevFsElement === wrapEl && fsElement === iframeEl) {
    exitAnyFullscreen(setCssFullscreen);
    return "toggled-off";
  }

  if (!iframeEl || fsElement !== iframeEl || !hasOverlayContent || !wrapEl) {
    return "ignored";
  }

  if (isCssFullscreen) {
    exitAnyFullscreen(setCssFullscreen);
    return "toggled-off";
  }

  const fallbackToCss = () => {
    if (getFullscreenElement() !== iframeEl) return;
    if (suppressNextNullExitRef) {
      suppressNextNullExitRef.current = true;
      setTimeout(() => {
        if (suppressNextNullExitRef) suppressNextNullExitRef.current = false;
      }, 400);
    }
    exitNativeFullscreenOnly();
    enterCssFullscreen(setCssFullscreen);
  };

  if (canUseNativeElementFullscreen(wrapEl)) {
    try {
      Promise.resolve(callRequestFullscreen(wrapEl))
        .then(() => {
          tryLockMobileLandscape();
        })
        .catch(fallbackToCss);
      return "promoting-native";
    } catch {
      fallbackToCss();
      return "entered-css";
    }
  }

  fallbackToCss();
  return "entered-css";
}

export function toggleContainerFullscreen({
  wrapEl,
  videoEl = null,
  isCssFullscreen,
  setCssFullscreen,
  preferCssLandscape = false,
  onBeforeNativeVideoFullscreen = null,
}) {
  const targetVideo =
    videoEl ||
    (typeof wrapEl?.querySelector === "function"
      ? wrapEl.querySelector("video")
      : null);

  if (
    getFullscreenElement() ||
    targetVideo?.webkitDisplayingFullscreen ||
    isCssFullscreen
  ) {
    exitAnyFullscreen(setCssFullscreen, targetVideo);
    return false;
  }

  // Explicit CSS landscape mode (useful on iPhone when Portrait Lock is enabled)
  if (preferCssLandscape) {
    enterCssFullscreen(setCssFullscreen, { autoRotateLandscape: true });
    return true;
  }

  // Priority 1: Native DOM Fullscreen (Desktop + Android Chrome/Edge/Samsung + iPad)
  if (canUseNativeElementFullscreen(wrapEl)) {
    try {
      Promise.resolve(callRequestFullscreen(wrapEl))
        .then(() => {
          tryLockMobileLandscape();
          setTimeout(() => {
            if (getFullscreenElement()) tryLockMobileLandscape();
          }, 120);
        })
        .catch(() => {
          if (
            !tryEnterIosNativeVideoFullscreen(
              targetVideo,
              onBeforeNativeVideoFullscreen,
            )
          ) {
            enterCssFullscreen(setCssFullscreen, { autoRotateLandscape: true });
          }
        });
      return true;
    } catch {
      // fall through
    }
  }

  // Priority 2: iPhone True OS-Level Native Fullscreen (hides URL bar & bottom toolbar completely!)
  if (
    tryEnterIosNativeVideoFullscreen(targetVideo, onBeforeNativeVideoFullscreen)
  ) {
    return true;
  }

  // Priority 3: Auto-Rotated CSS Landscape Fullscreen (e.g. iframe embeds on iPhone)
  enterCssFullscreen(setCssFullscreen, { autoRotateLandscape: true });
  return true;
}

/**
 * Synchronously promotes the player wrapper element into native OS monitor
 * fullscreen from a direct user click (including from CSS viewport fullscreen).
 */
export function requestNativeContainerFullscreen({
  wrapEl,
  videoEl = null,
  setCssFullscreen,
  onBeforeNativeVideoFullscreen = null,
}) {
  const targetVideo =
    videoEl ||
    (typeof wrapEl?.querySelector === "function"
      ? wrapEl.querySelector("video")
      : null);

  if (canUseNativeElementFullscreen(wrapEl)) {
    try {
      Promise.resolve(callRequestFullscreen(wrapEl))
        .then(() => {
          setCssFullscreen?.(false);
          detachCssRotationSync();
          if (typeof document !== "undefined") {
            document.documentElement.removeAttribute("data-player-fullscreen");
            document.documentElement.removeAttribute("data-player-rotated");
          }
          tryLockMobileLandscape();
        })
        .catch(() => {
          if (
            !tryEnterIosNativeVideoFullscreen(
              targetVideo,
              onBeforeNativeVideoFullscreen,
            )
          ) {
            enterCssFullscreen(setCssFullscreen, { autoRotateLandscape: true });
          }
        });
      return true;
    } catch {
      enterCssFullscreen(setCssFullscreen, { autoRotateLandscape: true });
      return false;
    }
  }

  if (
    tryEnterIosNativeVideoFullscreen(targetVideo, onBeforeNativeVideoFullscreen)
  ) {
    return true;
  }

  enterCssFullscreen(setCssFullscreen, { autoRotateLandscape: true });
  return false;
}

export function applyExplicitFullscreen({
  wantsFs,
  wrapEl,
  videoEl = null,
  setCssFullscreen,
  onBeforeNativeVideoFullscreen = null,
}) {
  const targetVideo =
    videoEl ||
    (typeof wrapEl?.querySelector === "function"
      ? wrapEl.querySelector("video")
      : null);

  if (!wantsFs) {
    exitAnyFullscreen(setCssFullscreen, targetVideo);
    return;
  }
  if (canUseNativeElementFullscreen(wrapEl) && !getFullscreenElement()) {
    try {
      Promise.resolve(callRequestFullscreen(wrapEl))
        .then(() => tryLockMobileLandscape())
        .catch(() => {
          enterCssFullscreen(setCssFullscreen, { autoRotateLandscape: true });
        });
      return;
    } catch {}
  }
  if (
    tryEnterIosNativeVideoFullscreen(targetVideo, onBeforeNativeVideoFullscreen)
  ) {
    return;
  }
  enterCssFullscreen(setCssFullscreen, { autoRotateLandscape: true });
}

export function computeFixedDropdownPos(
  rect,
  menuWidth = 220,
  menuHeight = 280,
) {
  if (!rect || typeof window === "undefined") return null;
  const vw = window.innerWidth || 360;
  const vh = window.innerHeight || 640;
  const pad = 10;
  const left = Math.max(pad, Math.min(rect.left, vw - menuWidth - pad));
  const fitsBelow = rect.bottom + 6 + menuHeight <= vh - pad;
  const top = fitsBelow
    ? rect.bottom + 6
    : Math.max(pad, rect.top - menuHeight - 6);
  return { top, left };
}
