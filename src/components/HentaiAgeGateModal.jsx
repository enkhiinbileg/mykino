import { useState } from "react";
import { storage } from "../utils/storage";
import { getAgeLimitSetting } from "../utils/ageRating";

export const HENTAI_AGE_CONFIRMED_KEY = "streambert_hentaiAgeConfirmed_v1";
const LEGACY_SESSION_KEY = "streambert_hentaiAgeConfirmed";

export function isHentaiAgeConfirmed() {
  try {
    if (typeof window === "undefined") return true;
    if (localStorage.getItem(HENTAI_AGE_CONFIRMED_KEY) === "1") return true;
    if (sessionStorage.getItem(LEGACY_SESSION_KEY) === "1") {
      localStorage.setItem(HENTAI_AGE_CONFIRMED_KEY, "1");
      return true;
    }
  } catch {}
  return false;
}

export function confirmHentaiAgeGate() {
  try {
    localStorage.setItem(HENTAI_AGE_CONFIRMED_KEY, "1");
    sessionStorage.setItem(LEGACY_SESSION_KEY, "1");
  } catch {}
}

export default function HentaiAgeGateModal({ onConfirm, onOpenSettings }) {
  const [declined, setDeclined] = useState(false);
  const ageLimit = getAgeLimitSetting(storage);
  const blockedByAgeLimit =
    ageLimit !== null && ageLimit !== undefined && ageLimit < 18;

  const handleConfirm = () => {
    confirmHentaiAgeGate();
    onConfirm?.();
  };

  const handleLeave = () => {
    setDeclined(true);
    try {
      if (typeof window !== "undefined" && window.location?.protocol !== "file:") {
        window.location.href = "https://www.google.com";
      }
    } catch {}
  };

  return (
    <div
      className="kat-age-gate-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="kat-age-gate-title"
    >
      <div className="kat-age-gate-card fade-in">
        <div className="kat-age-gate-badge">
          {blockedByAgeLimit ? "🔒" : "18+"}
        </div>

        <h1 id="kat-age-gate-title" className="kat-age-gate-title">
          {blockedByAgeLimit
            ? "Насны хязгаарлалт идэвхтэй байна"
            : declined
              ? "18-аас дээш насны үзэгчдэд зориулсан"
              : "Насанд хүрэгчдийн хэсэг (18+)"}
        </h1>

        <p className="kat-age-gate-desc">
          {blockedByAgeLimit
            ? `Таны тохиргоонд ${ageLimit}+ насны хязгаарлалт идэвхтэй байгаа тул Хентай (18+) контентыг хаасан байна.`
            : declined
              ? "Энэхүү вэбсайт нь зөвхөн 18 ба түүнээс дээш насны үзэгчдэд зориулсан Хентай контент агуулдаг тул хандах боломжгүй."
              : "UZVERSE нь зөвхөн 18 ба түүнээс дээш насны үзэгчдэд зориулсан Хентай (18+) контент агуулна. Үргэлжлүүлэхийн тулд та 18 нас хүрсэн гэдгээ баталгаажуулна уу."}
        </p>

        <div className="kat-age-gate-actions">
          {blockedByAgeLimit ? (
            <button
              type="button"
              className="btn btn-primary kat-age-gate-btn-confirm"
              onClick={() => onOpenSettings?.()}
            >
              Тохиргоо руу орох
            </button>
          ) : declined ? (
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => setDeclined(false)}
            >
              Буцах
            </button>
          ) : (
            <>
              <button
                type="button"
                className="btn btn-primary kat-age-gate-btn-confirm"
                onClick={handleConfirm}
              >
                Тийм, би 18+ хүрсэн — Нэвтрэх
              </button>
              <button
                type="button"
                className="btn btn-secondary kat-age-gate-btn-leave"
                onClick={handleLeave}
              >
                Үгүй, гарах
              </button>
            </>
          )}
        </div>

        <div className="kat-age-gate-note">
          Энэ баталгаажуулалт таны хөтөч дээр 1 удаа хадгалагдана.
        </div>
      </div>
    </div>
  );
}
