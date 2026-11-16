const RECENT_ERRORS_KEY = "streambert_recent_errors";
const MAX_ERROR_LOG = 20;
const recentSignatures = new Set();

export function captureClientError(error, context = {}) {
  try {
    const message = String(error?.message || error || "Unknown error").slice(0, 300);
    const sig = `${context.source || "app"}:${message}`;
    if (recentSignatures.has(sig)) return;
    recentSignatures.add(sig);
    setTimeout(() => recentSignatures.delete(sig), 10_000);

    const entry = {
      message,
      source: context.source || "runtime",
      path:
        typeof window !== "undefined" ? window.location.pathname : "/",
      ts: new Date().toISOString(),
    };

    if (typeof sessionStorage !== "undefined") {
      const existing = JSON.parse(
        sessionStorage.getItem(RECENT_ERRORS_KEY) || "[]",
      );
      const next = [entry, ...(Array.isArray(existing) ? existing : [])].slice(
        0,
        MAX_ERROR_LOG,
      );
      sessionStorage.setItem(RECENT_ERRORS_KEY, JSON.stringify(next));
    }
  } catch {
    // telemetry must never throw
  }
}

export function initGlobalErrorTracking() {
  if (typeof window === "undefined") return;
  window.addEventListener("error", (evt) => {
    if (evt?.error || evt?.message) {
      captureClientError(evt.error || evt.message, { source: "window.error" });
    }
  });
  window.addEventListener("unhandledrejection", (evt) => {
    if (evt?.reason) {
      captureClientError(evt.reason, { source: "unhandledrejection" });
    }
  });
}
