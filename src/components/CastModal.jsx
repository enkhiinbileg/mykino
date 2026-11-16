import { useEffect, useMemo } from "react";
import { imgUrl } from "../utils/api";
import {
  pickPreferredMongolianText,
  translateCrewJobToMongolian,
} from "../utils/aiSubtitleTranslator";

const normalizeCastPerson = (person) => {
  if (Array.isArray(person.roles)) {
    return {
      ...person,
      characterList: person.roles.map((r) => r.character).filter(Boolean),
    };
  }

  return {
    ...person,
    characterList: person.character ? [person.character] : [],
  };
};

const normalizeCrewPerson = (person) => {
  if (Array.isArray(person.jobs)) {
    return {
      ...person,
      jobList: person.jobs.map((j) => j.job),
    };
  }

  return {
    ...person,
    jobList: person.job ? [person.job] : [],
  };
};

// Keep the first entry per person id (crew can list one person many times).
const dedupeById = (people) => {
  const seen = new Set();
  return people.filter((p) => {
    if (seen.has(p.id)) return false;
    seen.add(p.id);
    return true;
  });
};

const getDirectors = (crew) =>
  dedupeById(
    crew
      .map(normalizeCrewPerson)
      .filter((person) => person.jobList.includes("Director")),
  );

const getWriters = (crew) => {
  const writerJobs = ["Screenplay", "Writer", "Story", "Novel"];
  return dedupeById(
    crew
      .map(normalizeCrewPerson)
      .filter((person) =>
        person.jobList.some((job) => writerJobs.includes(job)),
      ),
  );
};

function PersonCard({ person, translatedEntry, isCrew = false }) {
  const displayName =
    (translatedEntry?.name || "").trim() || person.name;
  const translatedCrewJobs = person.jobList
    ?.map((j) => translateCrewJobToMongolian(j))
    .filter(Boolean)
    .join(", ");
  const subtitle = isCrew
    ? (translatedEntry?.job || "").trim() || translatedCrewJobs
    : (translatedEntry?.character || "").trim() ||
      pickPreferredMongolianText(
        person.characterList?.join(", "),
        translatedCrewJobs,
      ) ||
      "";

  return (
    <div className="cast-person">
      {person.profile_path ? (
        <img
          src={imgUrl(person.profile_path, "w185")}
          alt={displayName}
          className="cast-person-photo"
          loading="lazy"
        />
      ) : (
        <div className="cast-person-photo cast-person-photo--fallback">
          {displayName?.[0] ?? "?"}
        </div>
      )}
      <div className="cast-person-name">{displayName}</div>
      <div className="cast-person-character">{subtitle}</div>
    </div>
  );
}

function Section({ title, people, limit, translations = {}, isCrew = false }) {
  if (!people.length) return null;
  return (
    <div className="cast-section">
      <div className="cast-section-title">{title}</div>
      <div className="cast-grid">
        {people.slice(0, limit).map((person) => (
          <PersonCard
            key={person.id}
            person={person}
            translatedEntry={translations?.[String(person.id)]}
            isCrew={isCrew}
          />
        ))}
      </div>
    </div>
  );
}

export default function CastModal({
  onClose,
  cast = [],
  crew = [],
  creators = [],
  castTranslations = {},
  crewTranslations = {},
  title,
  isAdmin = false,
  onOpenAdminCast = null,
}) {
  useEffect(() => {
    const handler = (e) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [onClose]);

  // Lock body scroll while the modal is open.
  useEffect(() => {
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prev;
    };
  }, []);

  const directors = useMemo(() => getDirectors(crew), [crew]);
  const writers = useMemo(() => getWriters(crew), [crew]);
  const normalizedCreators = useMemo(
    () =>
      dedupeById(
        (creators || []).map((c) => ({
          ...c,
          jobList: c?.jobList?.length ? c.jobList : ["Creator"],
        })),
      ),
    [creators],
  );
  const normalizedCast = useMemo(
    () => dedupeById(cast.map(normalizeCastPerson)),
    [cast],
  );

  return (
    <div className="cast-overlay" onClick={onClose}>
      <div
        className="cast-modal"
        role="dialog"
        aria-modal="true"
        aria-label={`Жүжигчид ба уран бүтээлчид — ${title}`}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="cast-modal-header">
          <span className="cast-modal-title">
            🎭 Жүжигчид ба уран бүтээлчид — {title}
          </span>
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            {isAdmin && onOpenAdminCast && (
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => {
                  onClose?.();
                  onOpenAdminCast();
                }}
                style={{
                  padding: "4px 10px",
                  fontSize: 11.5,
                  borderColor: "rgba(99,202,183,0.45)",
                  color: "#63cab7",
                }}
              >
                ✏️ Засах & Орчуулах
              </button>
            )}
            <button
              className="cast-close-btn"
              onClick={onClose}
              aria-label="Хаах"
            >
              ✕
            </button>
          </div>
        </div>

        <div className="cast-modal-body">
          <Section
            title="Бүтээгчид"
            people={normalizedCreators}
            limit={4}
            translations={crewTranslations}
            isCrew
          />
          <Section
            title="Найруулагчид"
            people={directors}
            limit={4}
            translations={crewTranslations}
            isCrew
          />
          <Section
            title="Зохиолчид"
            people={writers}
            limit={4}
            translations={crewTranslations}
            isCrew
          />
          {normalizedCast.length > 0 ? (
            <Section
              title="Жүжигчид"
              people={normalizedCast}
              limit={20}
              translations={castTranslations}
            />
          ) : (
            <div className="cast-empty">Жүжигчдийн мэдээлэл олдсонгүй.</div>
          )}
        </div>
      </div>
    </div>
  );
}
