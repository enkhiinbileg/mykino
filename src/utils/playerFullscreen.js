/**
 * Shared fullscreen and fixed-popover positioning helpers for video players.
 * Ensures fullscreen + HTML Mongolian subtitles work on desktop and iOS Safari.
 */

export function getFullscreenElement() {
  if (typeof document === "undefined") return null;
  return document.fullscreenElement || document.webkitFullscreenElement || null;
}

export function exitNativeFullscreenOnly() {
  const activeFs = getFullscreenElement();
  if (!activeFs) return;
  try {
    const res = (document.exitFullscreen || document.webkitExitFullscreen)?.call(
      document,
    );
    if (res && typeof res.catch === "function") res.catch(() => {});
  } catch {}
}

export function enterCssFullscreen(setCssFullscreen) {
  setCssFullscreen?.(true);
  if (typeof document !== "undefined") {
    document.documentElement.setAttribute("data-player-fullscreen", "1");
  }
}

function tryLockMobileLandscape() {
  try {
    if (typeof window === "undefined") return;
    const isCoarseTouch =
      window.matchMedia?.("(pointer: coarse)")?.matches ||
      (window.innerWidth <= 900 && "ontouchstart" in window);
    if (!isCoarseTouch) return;
    const lock = window.screen?.orientation?.lock;
    if (typeof lock === "function") {
      Promise.resolve(lock.call(window.screen.orientation, "landscape")).catch(
        () => {},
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

export function exitAnyFullscreen(setCssFullscreen) {
  exitNativeFullscreenOnly();
  tryUnlockOrientation();
  setCssFullscreen?.(false);
  if (typeof document !== "undefined") {
    document.documentElement.removeAttribute("data-player-fullscreen");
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
    if (isCssFullscreen) {
      exitAnyFullscreen(setCssFullscreen);
      return "exited-css";
    }
    return "noop";
  }

  if (fsElement === wrapEl) {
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

  const reqFs = wrapEl.requestFullscreen || wrapEl.webkitRequestFullscreen;
  if (typeof reqFs === "function") {
    try {
      Promise.resolve(reqFs.call(wrapEl)).catch(fallbackToCss);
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
  isCssFullscreen,
  setCssFullscreen,
}) {
  if (
    document.fullscreenElement ||
    document.webkitFullscreenElement ||
    isCssFullscreen
  ) {
    exitAnyFullscreen(setCssFullscreen);
    return false;
  }

  const reqFs = wrapEl?.requestFullscreen || wrapEl?.webkitRequestFullscreen;
  if (typeof reqFs === "function") {
    Promise.resolve(reqFs.call(wrapEl))
      .then(() => {
        tryLockMobileLandscape();
      })
      .catch(() => {
        // Fallback for mobile Safari / blocked gesture where native div fullscreen is rejected
        enterCssFullscreen(setCssFullscreen);
      });
    return true;
  }

  // iPhone Safari does not expose div.requestFullscreen — use CSS fullscreen wrapper
  enterCssFullscreen(setCssFullscreen);
  return true;
}

/**
 * Synchronously promotes the player wrapper element into native OS monitor
 * fullscreen from a direct user click (including from CSS viewport fullscreen).
 */
export function requestNativeContainerFullscreen({ wrapEl, setCssFullscreen }) {
  const reqFs = wrapEl?.requestFullscreen || wrapEl?.webkitRequestFullscreen;
  if (typeof reqFs !== "function") {
    enterCssFullscreen(setCssFullscreen);
    return false;
  }
  try {
    Promise.resolve(reqFs.call(wrapEl))
      .then(() => {
        setCssFullscreen?.(false);
        if (typeof document !== "undefined") {
          document.documentElement.removeAttribute("data-player-fullscreen");
        }
      })
      .catch(() => {
        enterCssFullscreen(setCssFullscreen);
      });
    return true;
  } catch {
    enterCssFullscreen(setCssFullscreen);
    return false;
  }
}

export function applyExplicitFullscreen({
  wantsFs,
  wrapEl,
  setCssFullscreen,
}) {
  if (!wantsFs) {
    exitAnyFullscreen(setCssFullscreen);
    return;
  }
  const reqFs = wrapEl?.requestFullscreen || wrapEl?.webkitRequestFullscreen;
  if (typeof reqFs === "function" && !document.fullscreenElement) {
    Promise.resolve(reqFs.call(wrapEl)).catch(() => {
      enterCssFullscreen(setCssFullscreen);
    });
    return;
  }
  enterCssFullscreen(setCssFullscreen);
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
