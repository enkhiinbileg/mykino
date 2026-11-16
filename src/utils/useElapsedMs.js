import { useState, useEffect } from "react";

/**
 * Tracks live elapsed milliseconds from `startedAt` while `running` is true,
 * and freezes at `finishedAt` once completed or stopped.
 */
export function useElapsedMs(running, startedAt, finishedAt = null) {
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (!running || !startedAt) return;
    setNow(Date.now());
    const id = setInterval(() => {
      setNow(Date.now());
    }, 1000);
    return () => clearInterval(id);
  }, [running, startedAt]);

  if (!startedAt) return 0;
  const end = !running && finishedAt ? finishedAt : now;
  return Math.max(0, end - startedAt);
}
