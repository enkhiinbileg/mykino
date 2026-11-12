import { useState, useEffect, useRef } from "react";
import { StreambertLogo, PlayIcon } from "./Icons";

const TMDB_BASE = "https://api.themoviedb.org/3";

async function validateToken(token) {
  const isJwt = typeof token === "string" && token.startsWith("eyJ");
  const makeUrl = (path) =>
    isJwt
      ? `${TMDB_BASE}${path}`
      : `${TMDB_BASE}${path}?api_key=${encodeURIComponent(token || "")}`;
  const headers = isJwt ? { Authorization: `Bearer ${token}` } : {};

  // Step 1: Can we reach TMDB at all?
  try {
    const pingRes = await fetch(makeUrl("/configuration"), {
      headers,
      signal: AbortSignal.timeout(7000),
    });

    // TMDB is reachable — now check the response
    if (pingRes.status === 401) {
      return { ok: false, reason: "invalid_token" };
    }
    if (pingRes.status === 403) {
      return { ok: false, reason: "forbidden" };
    }
    if (!pingRes.ok) {
      return { ok: false, reason: "tmdb_error", status: pingRes.status };
    }

    // Step 2: Run a real content request to confirm full API access
    const testRes = await fetch(makeUrl("/trending/movie/week"), {
      headers,
      signal: AbortSignal.timeout(7000),
    });
    if (!testRes.ok) {
      return { ok: false, reason: "api_error", status: testRes.status };
    }

    return { ok: true };
  } catch (err) {
    if (err.name === "TimeoutError" || err.name === "AbortError") {
      return { ok: false, reason: "timeout" };
    }
    // Network failure — TMDB not reachable
    return { ok: false, reason: "unreachable" };
  }
}

function errorMessage(reason, status) {
  switch (reason) {
    case "invalid_token":
      return {
        title: "Токен буруу байна",
        body: "TMDB токен хүчингүй байна (401 Unauthorized). Та TMDB API түлхүүр эсвэл Read Access Token-оо зөв хуулсан эсэхээ шалгана уу.",
      };
    case "forbidden":
      return {
        title: "Хандалт хориглогдсон",
        body: "TMDB 403 Forbidden хариу өглөө. Таны бүртгэл эсвэл токен цуцлагдсан байж болзошгүй.",
      };
    case "timeout":
      return {
        title: "Холболтын хугацаа дууссан",
        body: "TMDB сервер хариу өгөхөд хэт удаж байна. Интернет холболтоо шалгаад дахин оролдоно уу.",
      };
    case "unreachable":
      return {
        title: "TMDB серверт холбогдож чадсангүй",
        body: "api.themoviedb.org руу холбогдох боломжгүй байна. Интернет холболтоо шалгана уу.",
      };
    default:
      return {
        title: "Алдаа гарлаа",
        body: `TMDB серверээс алдаа гарлаа${status ? ` (HTTP ${status})` : ""}. Түр хүлээгээд дахин оролдоно уу.`,
      };
  }
}

function ExternalLink({ href, className, children }) {
  return (
    <a
      className={className}
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      onClick={(e) => {
        if (window.electron?.openExternal) {
          e.preventDefault();
          window.electron.openExternal(href);
        }
      }}
    >
      {children}
    </a>
  );
}

export default function SetupScreen({ onSave, onSkip }) {
  const [key, setKey] = useState("");
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState(null); // { title, body }
  const inputRef = useRef(null);
  const [focused, setFocused] = useState(false);

  useEffect(() => {
    const t = setTimeout(() => {
      window.focus();
      inputRef.current?.focus();
    }, 50);
    return () => clearTimeout(t);
  }, []);

  const handleSubmit = async () => {
    const token = key.trim();
    if (!token) return;
    setChecking(true);
    setError(null);
    const result = await validateToken(token);
    setChecking(false);
    if (result.ok) {
      onSave(token);
    } else {
      setError(errorMessage(result.reason, result.status));
    }
  };

  return (
    <div className="apikey-modal">
      <div className="apikey-box">
        <div className="apikey-logo">
          <StreambertLogo />
        </div>
        <div className="apikey-title">KATDRAMA</div>
        <p className="apikey-sub">
          Эхлэхийн тулд өөрийн <strong>үнэгүй</strong> TMDB{" "}
          <strong>API түлхүүр</strong> эсвэл токеноо оруулна уу.
          <br />
          <ExternalLink
            className="apikey-link"
            href="https://www.themoviedb.org/settings/api"
          >
            themoviedb.org → Тохиргоо → API
          </ExternalLink>{" "}
          хэсэг рүү орж <em>API Read Access Token</em> эсвэл <em>API Key</em>-ээ хуулж тавина уу.
          <br />
          <ExternalLink
            className="apikey-link"
            href="https://github.com/truelockmc/streambert/blob/main/tmdb-tutorial.md"
          >
            Токен авах дэлгэрэнгүй заавар харах
          </ExternalLink>
        </p>
        <input
          className={`apikey-input${error ? " apikey-input-error" : ""}`}
          placeholder="TMDB API түлхүүр эсвэл токеноо оруулна уу..."
          value={key}
          onChange={(e) => {
            setKey(e.target.value);
            setError(null);
          }}
          onKeyDown={(e) => e.key === "Enter" && !checking && handleSubmit()}
          ref={inputRef}
          disabled={checking}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          style={{
            borderColor: error ? "#f44336" : focused ? "var(--red)" : undefined,
          }}
        />

        {error && (
          <div className="apikey-error-box">
            <div className="apikey-error-title">⚠ {error.title}</div>
            <div className="apikey-error-body">{error.body}</div>
          </div>
        )}

        <button
          className="btn btn-primary"
          style={{
            width: "100%",
            justifyContent: "center",
            padding: "13px",
            marginTop: error ? 0 : undefined,
          }}
          onClick={handleSubmit}
          disabled={!key.trim() || checking}
        >
          {checking ? (
            <>
              <span className="apikey-spinner" /> Шалгаж байна…
            </>
          ) : (
            <>
              <PlayIcon /> Эхлэх
            </>
          )}
        </button>

        {onSkip && (
          <button
            onClick={onSkip}
            style={{
              marginTop: 14,
              background: "none",
              border: "none",
              color: "var(--text3)",
              fontSize: 13,
              cursor: "pointer",
              padding: "6px 0",
              width: "100%",
              textAlign: "center",
              transition: "color 0.2s",
            }}
            onMouseEnter={(e) => (e.currentTarget.style.color = "var(--text2)")}
            onMouseLeave={(e) => (e.currentTarget.style.color = "var(--text3)")}
          >
            Одоохондоо алгасах
          </button>
        )}
      </div>
    </div>
  );
}
