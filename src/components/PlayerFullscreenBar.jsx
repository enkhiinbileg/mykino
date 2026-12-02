import { useEffect, useState } from "react";
import {
  getFullscreenElement,
  toggleContainerFullscreen,
} from "../utils/playerFullscreen";

function FullscreenToggleGlyph({ active }) {
  if (active) {
    return (
      <svg
        width="18"
        height="18"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2.1"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <path d="M8 3v3a2 2 0 0 1-2 2H3" />
        <path d="M21 8h-3a2 2 0 0 1-2-2V3" />
        <path d="M3 16h3a2 2 0 0 1 2 2v3" />
        <path d="M16 21v-3a2 2 0 0 1 2-2h3" />
      </svg>
    );
  }
  return (
    <svg
      width="18"
      height="18"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.1"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M15 3h6v6" />
      <path d="M9 21H3v-6" />
      <path d="M21 3l-7 7" />
      <path d="M3 21l7-7" />
    </svg>
  );
}

function useContainerFullscreenActive(playerFullscreen, playerWrapRef) {
  const [fsEl, setFsEl] = useState(() => getFullscreenElement());

  useEffect(() => {
    const sync = () => setFsEl(getFullscreenElement());
    sync();
    document.addEventListener("fullscreenchange", sync);
    document.addEventListener("webkitfullscreenchange", sync);
    return () => {
      document.removeEventListener("fullscreenchange", sync);
      document.removeEventListener("webkitfullscreenchange", sync);
    };
  }, [playerFullscreen]);

  const isWrapNativeFs = Boolean(
    playerWrapRef?.current && fsEl === playerWrapRef.current,
  );
  return Boolean(playerFullscreen || isWrapNativeFs);
}

/**
 * Single-click bottom-right fullscreen toggle button overlaid cleanly at the
 * player's corner so clicking [ ] enlarges straight to OS fullscreen with
 * Mongolian subtitles, and clicking again shrinks back.
 */
export function PlayerFullscreenCornerControls({
  playerFullscreen = false,
  setPlayerFullscreen,
  playerWrapRef,
  hidden = false,
}) {
  const isActive = useContainerFullscreenActive(playerFullscreen, playerWrapRef);
  if (hidden) return null;

  return (
    <button
      type="button"
      className={`player-fs-corner-btn${isActive ? " player-fs-corner-btn--active" : ""}`}
      onClick={(e) => {
        e.stopPropagation();
        toggleContainerFullscreen({
          wrapEl: playerWrapRef?.current,
          isCssFullscreen: playerFullscreen,
          setCssFullscreen: setPlayerFullscreen,
        });
      }}
      title={isActive ? "Жижгэрүүлэх (Esc)" : "Бүтэн дэлгэц (Монгол хадмалтай)"}
      aria-label={isActive ? "Бүтэн дэлгэцээс гарах" : "Бүтэн дэлгэц"}
    >
      <FullscreenToggleGlyph active={isActive} />
    </button>
  );
}

/**
 * Clean single-click fullscreen toggle button directly below the player.
 */
export function PlayerFullscreenDock({
  playerFullscreen = false,
  setPlayerFullscreen,
  playerWrapRef,
  className = "",
}) {
  const isActive = useContainerFullscreenActive(playerFullscreen, playerWrapRef);

  return (
    <div className={`player-fs-dock${className ? ` ${className}` : ""}`}>
      <button
        type="button"
        className="player-fs-dock__btn"
        onClick={() =>
          toggleContainerFullscreen({
            wrapEl: playerWrapRef?.current,
            isCssFullscreen: playerFullscreen,
            setCssFullscreen: setPlayerFullscreen,
          })
        }
        title={isActive ? "Жижгэрүүлэх" : "Монгол хадмалтай бүтэн дэлгэц"}
      >
        {isActive ? "⊡ Жижгэрүүлэх" : "⛶ Бүтэн дэлгэц"}
      </button>
    </div>
  );
}
