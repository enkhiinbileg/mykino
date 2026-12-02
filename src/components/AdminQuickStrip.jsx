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
  inCatalog = false,
  isHidden = false,
  onToggleVisibility = null,
  hasMnTitle = false,
  hasMnOverview = false,
  hasMnSub = false,
  subCount = 0,
  epTotal = 0,
  epMetaTranslated = 0,
  epVideoCount = 0,
  hiddenEpCount = 0,
  hasCustomVideo = false,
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

      {inCatalog && onToggleVisibility && (
        <button
          type="button"
          className={`admin-quick-pill ${isHidden ? "admin-quick-pill--warn" : "admin-quick-pill--ok"}`}
          onClick={() => onToggleVisibility(!isHidden)}
          title={
            isHidden
              ? "Энэ бүтээл одоогоор сайтаас нуугдсан байна — дарж сайт дээр шууд харуулах"
              : "Энэ бүтээл сайт дээр харагдаж байна — дарж сайтаас түр нуух"
          }
        >
          {isHidden ? "🙈 Нуусан (Сайтад гаргах)" : "👁 Сайтад ил"}
        </button>
      )}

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
          className={`admin-quick-pill ${epTotal > 0 && epVideoCount >= epTotal ? "admin-quick-pill--ok" : epVideoCount > 0 ? "" : "admin-quick-pill--warn"}`}
          onClick={() => onOpenTab?.("episodes")}
          title="Анги тус бүрийн (S1E1, S1E2…) өөрийн видео линк оруулах / засах"
        >
          🎬 Видео линк{epTotal > 0 ? ` (${epVideoCount}/${epTotal})` : ""}
        </button>
      )}
      {!isTv && (
        <button
          type="button"
          className={`admin-quick-pill ${hasCustomVideo ? "admin-quick-pill--ok" : ""}`}
          onClick={() => onOpenTab?.("general")}
          title="Энэ кинонд өөрийн видео линк (.mp4 / .m3u8 / embed) оруулах"
        >
          🎬 Видео линк{hasCustomVideo ? " ✓" : ""}
        </button>
      )}

      {isTv && (
        <button
          type="button"
          className={`admin-quick-pill ${epOk ? "admin-quick-pill--ok" : "admin-quick-pill--warn"}`}
          onClick={() => onOpenTab?.("episodes")}
          title="Бүлгийн нэр болон анги тус бүрийн Монгол нэр, тайлбар, харагдац засах"
        >
          📺 Бүлэг & анги{epTotal > 0 ? ` (${epMetaTranslated}/${epTotal})` : ""}
        </button>
      )}

      {isTv && hiddenEpCount > 0 && (
        <button
          type="button"
          className="admin-quick-pill admin-quick-pill--warn"
          onClick={() => onOpenTab?.("episodes")}
          title="Энэ бүлэгт нуусан ангиуд байна — дарж анги ангиар нь удирдах"
        >
          🙈 Нуусан анги ({hiddenEpCount})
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
