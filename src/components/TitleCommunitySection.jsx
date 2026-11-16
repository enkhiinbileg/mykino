import { useState, useEffect, useMemo, useCallback } from "react";
import { getSupabase } from "../utils/supabase";
import { useAuth } from "../utils/auth";

export default function TitleCommunitySection({
  tmdbId,
  mediaType = "movie",
  title = "",
  season = null,
  episode = null,
  onOpenAuth,
}) {
  const { user, profile, isAdmin } = useAuth();
  const itemKey = `${mediaType}_${tmdbId}`;

  const [comments, setComments] = useState([]);
  const [loading, setLoading] = useState(true);
  const [body, setBody] = useState("");
  const [rating, setRating] = useState(5);
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState(null);

  const [reportOpen, setReportOpen] = useState(false);
  const [reportReason, setReportReason] = useState("Видео тоглуулахгүй байна");
  const [reportNote, setReportNote] = useState("");
  const [sendingReport, setSendingReport] = useState(false);

  const loadComments = useCallback(async () => {
    const sb = getSupabase();
    if (!sb || !tmdbId) {
      setLoading(false);
      return;
    }
    try {
      const { data, error } = await sb
        .from("streambert_comments")
        .select("*")
        .eq("item_key", itemKey)
        .order("created_at", { ascending: false })
        .limit(40);
      if (!error && Array.isArray(data)) {
        setComments(data);
      }
    } catch {}
    setLoading(false);
  }, [itemKey, tmdbId]);

  useEffect(() => {
    setLoading(true);
    loadComments();
  }, [loadComments]);

  const stats = useMemo(() => {
    const rated = comments.filter((c) => Number(c.rating) > 0);
    if (rated.length === 0) return { avg: null, count: comments.length };
    const sum = rated.reduce((acc, c) => acc + Number(c.rating), 0);
    return {
      avg: (sum / rated.length).toFixed(1),
      count: comments.length,
    };
  }, [comments]);

  const handleSubmitComment = async (e) => {
    e.preventDefault();
    if (!user) {
      onOpenAuth?.("login");
      return;
    }
    const clean = body.trim();
    if (!clean) return;

    const sb = getSupabase();
    if (!sb) {
      setFeedback({ type: "error", text: "Сервертэй холбогдох боломжгүй байна." });
      return;
    }

    setSubmitting(true);
    setFeedback(null);
    try {
      const authorName =
        profile?.full_name ||
        profile?.username ||
        user.user_metadata?.full_name ||
        user.email?.split("@")[0] ||
        "Үзэгч";
      const { error } = await sb.from("streambert_comments").insert({
        item_key: itemKey,
        tmdb_id: Number(tmdbId),
        media_type: mediaType,
        user_id: user.id,
        author_name: authorName,
        rating,
        body: clean,
      });
      if (error) {
        setFeedback({ type: "error", text: "Сэтгэгдэл хадгалахад алдаа гарлаа." });
      } else {
        setBody("");
        setFeedback({ type: "ok", text: "✓ Таны сэтгэгдэл нэмэгдлээ." });
        await loadComments();
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleDeleteComment = async (commentId) => {
    const sb = getSupabase();
    if (!sb) return;
    await sb.from("streambert_comments").delete().eq("id", commentId);
    setComments((prev) => prev.filter((c) => c.id !== commentId));
  };

  const handleSubmitReport = async (e) => {
    e.preventDefault();
    if (!user) {
      onOpenAuth?.("login");
      return;
    }
    const sb = getSupabase();
    if (!sb) return;
    setSendingReport(true);
    try {
      const { error } = await sb.from("streambert_reports").insert({
        item_key: itemKey,
        tmdb_id: Number(tmdbId),
        media_type: mediaType,
        season: season != null ? Number(season) : null,
        episode: episode != null ? Number(episode) : null,
        user_id: user.id,
        reason: reportReason,
        note: `${title ? `[${title}] ` : ""}${reportNote.trim()}`.slice(0, 500),
      });
      if (error) {
        setFeedback({ type: "error", text: "Мэдэгдэл илгээхэд алдаа гарлаа." });
      } else {
        setReportNote("");
        setReportOpen(false);
        setFeedback({
          type: "ok",
          text: "✓ Алдааны мэдэгдэл админ руу амжилттай илгээгдлээ.",
        });
      }
    } finally {
      setSendingReport(false);
    }
  };

  return (
    <div className="section">
      <div className="community-box">
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            flexWrap: "wrap",
            gap: 10,
            marginBottom: 16,
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
            <h3 style={{ margin: 0, fontSize: 17, fontWeight: 700 }}>
              💬 Үзэгчдийн үнэлгээ & Сэтгэгдэл
            </h3>
            {stats.avg && (
              <span style={{ color: "var(--gold)", fontWeight: 700, fontSize: 14 }}>
                ★ {stats.avg} ({stats.count})
              </span>
            )}
          </div>
          <button
            type="button"
            className="btn btn-secondary"
            style={{ fontSize: 12, padding: "6px 12px" }}
            onClick={() => {
              if (!user) {
                onOpenAuth?.("login");
                return;
              }
              setReportOpen((v) => !v);
            }}
          >
            ⚠️ Линк / Хадмал алдаа мэдэгдэх
          </button>
        </div>

        {reportOpen && (
          <form
            onSubmit={handleSubmitReport}
            style={{
              marginBottom: 16,
              padding: 14,
              borderRadius: 10,
              background: "rgba(255,159,67,0.08)",
              border: "1px solid rgba(255,159,67,0.35)",
              display: "flex",
              flexDirection: "column",
              gap: 10,
            }}
          >
            <div style={{ fontSize: 13, fontWeight: 700, color: "#ff9f43" }}>
              Алдаа мэдэгдэх {season != null && episode != null ? `(Бүлэг ${season} · Анги ${episode})` : ""}
            </div>
            <select
              className="kat-auth-input"
              value={reportReason}
              onChange={(e) => setReportReason(e.target.value)}
            >
              <option value="Видео тоглуулахгүй байна">Видео тоглуулахгүй байна</option>
              <option value="Монгол хадмал зөрүүтэй эсвэл алга">Монгол хадмал зөрүүтэй эсвэл алга</option>
              <option value="Дуу дүрсний чанар муу">Дуу дүрсний чанар муу</option>
              <option value="Бусад">Бусад</option>
            </select>
            <input
              type="text"
              className="kat-auth-input"
              placeholder="Дэлгэрэнгүй тайлбар (заавал биш)…"
              value={reportNote}
              onChange={(e) => setReportNote(e.target.value)}
            />
            <div style={{ display: "flex", gap: 8 }}>
              <button type="submit" className="btn btn-primary" disabled={sendingReport}>
                {sendingReport ? "Илгээж байна…" : "Мэдэгдэл илгээх"}
              </button>
              <button
                type="button"
                className="btn btn-ghost"
                onClick={() => setReportOpen(false)}
              >
                Болих
              </button>
            </div>
          </form>
        )}

        <form onSubmit={handleSubmitComment} style={{ marginBottom: 18 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 6, marginBottom: 10 }}>
            <span style={{ fontSize: 12.5, color: "var(--text2)" }}>Үнэлгээ:</span>
            {[1, 2, 3, 4, 5].map((star) => (
              <button
                key={star}
                type="button"
                onClick={() => setRating(star)}
                style={{
                  background: "none",
                  border: "none",
                  cursor: "pointer",
                  fontSize: 18,
                  color: star <= rating ? "#f5c518" : "rgba(255,255,255,0.2)",
                  padding: "0 2px",
                }}
                aria-label={`${star} од`}
              >
                ★
              </button>
            ))}
          </div>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <input
              type="text"
              className="kat-auth-input"
              style={{ flex: "1 1 240px" }}
              placeholder={
                user
                  ? "Энэ кино/цувралын тухай сэтгэгдлээ бичнэ үү…"
                  : "Сэтгэгдэл бичихийн тулд нэвтэрнэ үү"
              }
              value={body}
              onChange={(e) => setBody(e.target.value)}
              maxLength={1000}
            />
            <button
              type="submit"
              className="btn btn-primary"
              disabled={submitting || (user && !body.trim())}
            >
              {user ? (submitting ? "Илгээж байна…" : "Илгээх") : "Нэвтрэх"}
            </button>
          </div>
          {feedback && (
            <div
              style={{
                marginTop: 8,
                fontSize: 12.5,
                color: feedback.type === "error" ? "#ff6b6b" : "#3ecf8e",
              }}
            >
              {feedback.text}
            </div>
          )}
        </form>

        {loading ? (
          <div style={{ color: "var(--text3)", fontSize: 13 }}>Сэтгэгдэл уншиж байна…</div>
        ) : comments.length === 0 ? (
          <div style={{ color: "var(--text3)", fontSize: 13 }}>
            Одоогоор сэтгэгдэл алга байна. Та анхны сэтгэгдлийг үлдээгээрэй!
          </div>
        ) : (
          <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
            {comments.map((c) => (
              <div
                key={c.id}
                style={{
                  padding: "10px 12px",
                  borderRadius: 10,
                  background: "rgba(255,255,255,0.03)",
                  border: "1px solid rgba(255,255,255,0.06)",
                }}
              >
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: 8,
                    marginBottom: 4,
                  }}
                >
                  <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                    <span style={{ fontWeight: 700, fontSize: 13 }}>
                      {c.author_name || "Үзэгч"}
                    </span>
                    {c.rating && (
                      <span style={{ fontSize: 12, color: "var(--gold)" }}>
                        {"★".repeat(Math.min(5, Number(c.rating)))}
                      </span>
                    )}
                    <span style={{ fontSize: 11, color: "var(--text3)" }}>
                      {c.created_at
                        ? new Date(c.created_at).toLocaleDateString("mn-MN")
                        : ""}
                    </span>
                  </div>
                  {(user?.id === c.user_id || isAdmin) && (
                    <button
                      type="button"
                      className="btn btn-ghost"
                      style={{ padding: "2px 8px", fontSize: 11, color: "#ff6b6b" }}
                      onClick={() => handleDeleteComment(c.id)}
                    >
                      Устгах
                    </button>
                  )}
                </div>
                <div style={{ fontSize: 13.5, color: "var(--text2)", lineHeight: 1.45 }}>
                  {c.body}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
