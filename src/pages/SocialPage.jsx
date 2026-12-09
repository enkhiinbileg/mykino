import { useState } from "react";
import { SOCIAL_LINKS, openSocialLink } from "../utils/socialLinks";
import { FacebookIcon, ExternalLinkIcon, SocialIcon } from "../components/Icons";

function renderSocialPlatformIcon(id, size = 24) {
  if (id === "facebook") return <FacebookIcon size={size} />;
  return <SocialIcon size={size} />;
}

export default function SocialPage({ onBack, onOpenSupport }) {
  const [copiedId, setCopiedId] = useState(null);

  const handleCopy = async (item) => {
    try {
      await navigator.clipboard?.writeText?.(item.url);
      setCopiedId(item.id);
      setTimeout(() => {
        setCopiedId((cur) => (cur === item.id ? null : cur));
      }, 2200);
    } catch {}
  };

  return (
    <div className="kat-social-page">
      <div className="kat-social-page-head">
        {onBack && (
          <button
            type="button"
            className="kat-cats-page-back"
            onClick={onBack}
          >
            ← Нүүр
          </button>
        )}
        <div className="kat-social-page-eyebrow">
          <SocialIcon size={14} />
          <span>АЛБАН ЁСНЫ СУВГУУД</span>
        </div>
        <h1 className="kat-social-page-title">Сошиал</h1>
        <p className="kat-social-page-sub">
          UZVERSE-ийн албан ёсны сошиал хуудсуудад нэгдэж шинэ анги, мэдээ
          мэдээлэл болон урамшууллыг цаг алдалгүй аваарай.
        </p>
      </div>

      <div className="kat-social-grid">
        {SOCIAL_LINKS.map((item) => (
          <article
            key={item.id}
            className={`kat-social-card kat-social-card--${item.id}`}
            style={{ "--social-accent": item.accent }}
          >
            <div className="kat-social-card-top">
              <div className="kat-social-card-icon">
                {renderSocialPlatformIcon(item.id, 26)}
              </div>
              <div className="kat-social-card-meta">
                <div className="kat-social-card-title-row">
                  <h2 className="kat-social-card-name">{item.name}</h2>
                  {item.badge && (
                    <span className="kat-social-card-badge">{item.badge}</span>
                  )}
                </div>
                <div className="kat-social-card-handle">{item.handle}</div>
              </div>
            </div>

            <p className="kat-social-card-desc">{item.description}</p>

            <div className="kat-social-card-url" title={item.url}>
              {item.url}
            </div>

            <div className="kat-social-card-actions">
              <a
                href={item.url}
                target="_blank"
                rel="noopener noreferrer"
                className="kat-social-primary-btn"
                onClick={(e) => openSocialLink(item.url, e)}
              >
                {renderSocialPlatformIcon(item.id, 16)}
                <span>{item.cta}</span>
                <ExternalLinkIcon size={14} />
              </a>

              <button
                type="button"
                className="kat-social-copy-btn"
                onClick={() => handleCopy(item)}
              >
                {copiedId === item.id ? "✓ Хуулагдлаа" : "Линк хуулах"}
              </button>
            </div>
          </article>
        ))}
      </div>

      {onOpenSupport && (
        <div className="kat-social-support-strip">
          <div>
            <div className="kat-social-support-title">
              Төлбөр эсвэл техникийн тусламж хэрэгтэй юу?
            </div>
            <div className="kat-social-support-sub">
              Сайт доторх тусламжийн хэсгээр шууд админтай холбогдох боломжтой.
            </div>
          </div>
          <button
            type="button"
            className="btn btn-secondary"
            onClick={() => onOpenSupport({ mode: "new" })}
          >
            🎧 Тусламж &amp; Лавлагаа
          </button>
        </div>
      )}
    </div>
  );
}
