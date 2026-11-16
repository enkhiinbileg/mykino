import { useState, useEffect } from "react";
import {
  getGeminiKeyPoolStatus,
  subscribeGeminiKeyPool,
} from "../utils/aiSubtitleTranslator";

/**
 * Slim admin-only translation & localization readiness bar shown directly
 * under detail page action buttons. Clicking any pill opens the Admin Studio
 * straight on the corresponding tab.
 */
export default function AdminQuickStrip({
  mediaType = "movie",
  hasMnTitle = false,
  hasMnOverview = false,
  hasMnSub = false,
  subCount = 0,
  epTotal = 0,
  epMetaTranslated = 0,
  castTranslatedCount = 0,
  castTotalCount = 0,
  hasCustomImages = false,
  onOpenTab,
}) {
  const [keyPool, setKeyPool] = useState(() => getGeminiKeyPoolStatus());

  useEffect(() => {
    return subscribeGeminiKeyPool((status) => {
      if (status) setKeyPool(status);
    });
  }, []);

  const metaDone = Boolean(hasMnTitle && hasMnOverview);
  const metaLabel = metaDone
    ? "✓ Нэр & Тайлбар"
    : !hasMnTitle && !hasMnOverview
      ? "! Нэр & Тайлбар"
      : !hasMnTitle
        ? "! Монгол нэр"
        : "! Тайлбар";

  const isTv = mediaType === "tv";
  const subOk = isTv ? epTotal > 0 && subCount >= epTotal : Boolean(hasMnSub);
  const subLabel = isTv
    ? epTotal > 0
      ? `🇲🇳 Хадмал (${subCount}/${epTotal})`
      : hasMnSub
        ? "🇲🇳 Хадмал бэлэн"
        : "🇲🇳 Хадмал"
    : hasMnSub
      ? "🇲🇳 Хадмал: Бэлэн"
      : "🇲🇳 Хадмал: Ороогүй";

  const epOk = epTotal > 0 && epMetaTranslated >= epTotal;
  const castOk = castTotalCount > 0 && castTranslatedCount >= Math.min(castTotalCount, 5);
  const readyKeys = Number(keyPool?.readyCount || 0);
  const totalKeys = Number(keyPool?.total || 0);

  return (
    <div
      className="admin-quick-strip"
      role="region"
      aria-label="Админ орчуулга ба засварын шуурхай хяналт"
    >
      <span className="admin-quick-strip-label">👑 Админ шуурхай:</span>

      <button
        type="button"
        className={`admin-quick-pill ${metaDone ? "admin-quick-pill--ok" : "admin-quick-pill--warn"}`}
        onClick={() => onOpenTab?.("general")}
        title="Монгол нэр, тайлбар, уриа үг, төрөл, ангилал болон видео линк засах"
      >
        📝 {metaLabel}
      </button>

      {isTv && (
        <button
          type="button"
          className={`admin-quick-pill ${epOk ? "admin-quick-pill--ok" : "admin-quick-pill--warn"}`}
          onClick={() => onOpenTab?.("episodes")}
          title="Бүлгийн нэр болон анги тус бүрийн Монгол нэр, тайлбар засах / AI орчуулах"
        >
          📺 Бүлэг & анги{epTotal > 0 ? ` (${epMetaTranslated}/${epTotal})` : ""}
        </button>
      )}

      <button
        type="button"
        className={`admin-quick-pill ${subOk ? "admin-quick-pill--ok" : "admin-quick-pill--warn"}`}
        onClick={() => onOpenTab?.("subtitles")}
        title="Хадмал (.SRT) файл оруулах, AI орчуулах, мөр засах эсвэл цаг тааруулах"
      >
        {subLabel}
      </button>

      <button
        type="button"
        className={`admin-quick-pill ${castOk ? "admin-quick-pill--ok" : "admin-quick-pill--warn"}`}
        onClick={() => onOpenTab?.("cast")}
        title="Жүжигчид, найруулагч болон дүрүүдийн нэрийг Монгол болгох / засах"
      >
        🎭 Жүжигчид
        {castTotalCount > 0 ? ` (${castTranslatedCount}/${castTotalCount})` : ""}
      </button>

      <button
        type="button"
        className={`admin-quick-pill ${hasCustomImages ? "admin-quick-pill--ok" : ""}`}
        onClick={() => onOpenTab?.("images")}
        title="Постер & арын зураг солих эсвэл AI-аар орчуулах"
      >
        🖼️ Постер{hasCustomImages ? " ✓" : ""}
      </button>

      <button
        type="button"
        className={`admin-quick-pill ${readyKeys > 0 ? "admin-quick-pill--ok" : "admin-quick-pill--warn"}`}
        onClick={() => onOpenTab?.("keys")}
        title="Gemini AI, Wyzie болон SubDL түлхүүр удирдах"
      >
        🔑 Түлхүүр ({readyKeys}/{totalKeys})
      </button>
    </div>
  );
}
