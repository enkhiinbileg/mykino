import { useEffect } from "react";
import { CloseIcon, ShieldBlockIcon } from "./Icons";
import {
  ADBLOCK_EXTENSION_URL,
  isAdblockHintDismissed,
  setAdblockHintDismissed,
} from "./WebAdBlockBanner";

/**
 * Modal showing blocked ad/tracker stats in Electron, or the AdBlock extension
 * installation guide when running in a regular web browser.
 */
export default function BlockedStatsModal({
  sessionDomains,
  sessionTotal,
  alltimeTotal,
  isElectron = false,
  onClose,
}) {
  // Close on Escape
  useEffect(() => {
    const handler = (e) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [onClose]);

  const showWebGuide = !isElectron && sessionTotal === 0;
  const hintDismissed = showWebGuide && isAdblockHintDismissed();

  return (
    <div className="blocked-modal-overlay" onClick={onClose}>
      <div className="blocked-modal" onClick={(e) => e.stopPropagation()}>
        <div className="blocked-modal-header">
          <div className="blocked-modal-title">
            <ShieldBlockIcon size={15} />
            {showWebGuide ? "Сурталчилгаа хаах (AdBlock)" : "Ads & Trackers Blocked"}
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
              <p className="web-adblock-modal-copy">
                Веб хөтөч дээр кино, цуврал үзэх үед тоглуулагчийн сурталчилгаа
                болон өөр хуудас руу үсэрдэг цонх гаргахгүйн тулд{" "}
                <strong>AdBlock</strong> өргөтгөлийг суулгаарай.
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
                {hintDismissed && (
                  <button
                    type="button"
                    className="btn btn-ghost web-adblock-restore-btn"
                    onClick={() => {
                      setAdblockHintDismissed(false);
                      onClose();
                    }}
                  >
                    Тоглуулагч дээр санамж дахин харуулах
                  </button>
                )}
              </div>
            </div>
            <div className="blocked-modal-footer">
              <ShieldBlockIcon size={13} />
              <span>
                Chrome / Edge дээр <strong>Add to Chrome</strong> дарж суулгаад
                хуудсаа шинэчилнэ үү.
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
