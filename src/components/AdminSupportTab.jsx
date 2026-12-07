import { useState, useEffect, useCallback, useRef, useMemo } from "react";
import {
  useAuth,
  fetchPricingPlans,
  isSecretPlan,
  hasActiveStandardVip,
  hasActiveSecretVip,
} from "../utils/auth";
import { getSupabase, getSupabaseAuthHeaders } from "../utils/supabase";
import { getGeminiSubtitleConfig } from "../utils/aiSubtitleTranslator";
import { getVipBankConfig } from "./VipModal";
import { ReceiptAttachmentPreview } from "./SupportModal";
import {
  ADMIN_CANNED_REPLIES,
  getSupportCategoryMeta,
  getSupportStatusMeta,
  formatTicketCode,
  prepareReceiptAttachment,
  adminFetchSupportTickets,
  fetchSupportMessages,
  markSupportTicketRead,
  sendSupportReply,
  adminUpdateSupportTicketStatus,
  adminApprovePaymentTicket,
  adminRescanTicketReceipt,
  subscribeSupportRealtime,
} from "../utils/support";

function formatWaitDuration(iso) {
  if (!iso) return { text: "—", color: "var(--text3)" };
  const ms = Date.now() - new Date(iso).getTime();
  if (!Number.isFinite(ms) || ms < 0) return { text: "Саяхан", color: "#3ecf8e" };
  const mins = Math.floor(ms / 60000);
  if (mins < 1) return { text: "Дөнгөж сая", color: "#3ecf8e" };
  if (mins < 15) return { text: `${mins} мин`, color: "#3ecf8e" };
  if (mins < 60) return { text: `${mins} мин`, color: "#f5c518" };
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return { text: `${hrs} цаг`, color: "#fb7185" };
  const days = Math.floor(hrs / 24);
  return { text: `${days} өдөр`, color: "#fb7185" };
}

function getAiVerdictBadge(verdict) {
  switch (verdict) {
    case "verified_match":
      return {
        label: "✅ Бүх мэдээлэл 100% таарсан",
        short: "🤖 ✓ Таарсан",
        color: "#3ecf8e",
        bg: "rgba(62, 207, 142, 0.14)",
        border: "rgba(62, 207, 142, 0.45)",
      };
    case "likely_match":
      return {
        label: "🟢 Дүн болон данс таарсан",
        short: "🤖 Дүн✓",
        color: "#3ecf8e",
        bg: "rgba(62, 207, 142, 0.12)",
        border: "rgba(62, 207, 142, 0.35)",
      };
    case "partial_match":
      return {
        label: "🟡 Зарим мэдээлэл дутуу (Гараар нягтална уу)",
        short: "🤖 Шалгах",
        color: "#f5c518",
        bg: "rgba(245, 197, 24, 0.14)",
        border: "rgba(245, 197, 24, 0.42)",
      };
    case "mismatch":
      return {
        label: "🔴 Данс эсвэл мөнгөн дүн зөрүүтэй!",
        short: "🤖 Зөрүүтэй",
        color: "#fb7185",
        bg: "rgba(251, 113, 133, 0.15)",
        border: "rgba(251, 113, 133, 0.45)",
      };
    case "not_a_receipt":
      return {
        label: "⚠️ Төлбөрийн баримтын зураг биш байна",
        short: "🤖 Баримт биш",
        color: "#fb923c",
        bg: "rgba(251, 146, 60, 0.15)",
        border: "rgba(251, 146, 60, 0.45)",
      };
    default:
      return null;
  }
}

export default function AdminSupportTab({ onToast }) {
  const { user, profile } = useAuth();
  const bankCfg = getVipBankConfig();

  const [statusFilter, setStatusFilter] = useState("active");
  const [categoryFilter, setCategoryFilter] = useState("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [tickets, setTickets] = useState([]);
  const [loadingTickets, setLoadingTickets] = useState(true);
  const [migrationMissing, setMigrationMissing] = useState(false);

  const [selectedTicketId, setSelectedTicketId] = useState(null);
  const [messages, setMessages] = useState([]);
  const [loadingMessages, setLoadingMessages] = useState(false);

  // Composer states
  const [replyBody, setReplyBody] = useState("");
  const [isInternalNote, setIsInternalNote] = useState(false);
  const [replyFiles, setReplyFiles] = useState([]);
  const [sendingReply, setSendingReply] = useState(false);
  const [nextStatusAfterReply, setNextStatusAfterReply] = useState("");

  // Right rail User 360 & Grant states
  const [plans, setPlans] = useState([]);
  const [targetUserProfile, setTargetUserProfile] = useState(null);
  const [targetUserPayments, setTargetUserPayments] = useState([]);
  const [grantTier, setGrantTier] = useState("vip");
  const [grantMode, setGrantMode] = useState("plan"); // "plan" | "days" | "lifetime"
  const [grantPlanId, setGrantPlanId] = useState("");
  const [grantCustomDays, setGrantCustomDays] = useState(30);
  const [grantAmount, setGrantAmount] = useState(0);
  const [grantNote, setGrantNote] = useState("");
  const [approving, setApproving] = useState(false);
  const [scanningAi, setScanningAi] = useState(false);
  const [reconcilingPaymentId, setReconcilingPaymentId] = useState(null);

  // Lightbox inspector states
  const [inspectorImg, setInspectorImg] = useState(null);
  const [zoomScale, setZoomScale] = useState(1);
  const [rotationDeg, setRotationDeg] = useState(0);

  const fileInputRef = useRef(null);
  const chatEndRef = useRef(null);
  const autoScannedTicketsRef = useRef(new Set());

  const selectedTicket = useMemo(
    () => tickets.find((t) => t.id === selectedTicketId) || null,
    [tickets, selectedTicketId],
  );

  useEffect(() => {
    fetchPricingPlans().then(setPlans);
  }, []);

  const loadTickets = useCallback(async () => {
    setLoadingTickets(true);
    try {
      const res = await adminFetchSupportTickets({
        statusFilter,
        categoryFilter,
        searchQuery,
        limit: 100,
      });
      setTickets(res.tickets);
      setMigrationMissing(Boolean(res.migrationMissing));
      setSelectedTicketId((prev) => {
        if (prev && res.tickets.some((t) => t.id === prev)) return prev;
        return res.tickets[0]?.id || null;
      });
    } finally {
      setLoadingTickets(false);
    }
  }, [statusFilter, categoryFilter, searchQuery]);

  useEffect(() => {
    const t = setTimeout(loadTickets, 160);
    return () => clearTimeout(t);
  }, [loadTickets]);

  const loadTicketsRef = useRef(loadTickets);
  loadTicketsRef.current = loadTickets;

  // Realtime ticket queue listener for Admin (stable subscription; does not re-subscribe while searching/filtering)
  useEffect(() => {
    const sb = getSupabase();
    if (!sb) return;
    return subscribeSupportRealtime(sb, "admin-support-queue", [
      {
        config: {
          event: "*",
          schema: "public",
          table: "streambert_support_tickets",
        },
        handler: () => {
          loadTicketsRef.current?.();
        },
      },
    ]);
  }, []);

  // Sync right-rail grant controls & User 360 whenever selectedTicket changes
  useEffect(() => {
    if (!selectedTicket) {
      setTargetUserProfile(null);
      setTargetUserPayments([]);
      return;
    }

    const nextTier = selectedTicket.requested_tier === "secret" ? "secret" : "vip";
    setGrantTier(nextTier);
    setGrantNote("");

    const tierPlans = plans.filter((p) =>
      nextTier === "secret" ? isSecretPlan(p) : !isSecretPlan(p),
    );
    const matchedPlan =
      plans.find((p) => String(p.id) === String(selectedTicket.plan_id || "")) ||
      tierPlans[0] ||
      plans[0];

    if (matchedPlan) {
      setGrantMode("plan");
      setGrantPlanId(String(matchedPlan.id));
      setGrantAmount(
        selectedTicket.expected_amount != null
          ? Number(selectedTicket.expected_amount)
          : Number(matchedPlan.price) || 0,
      );
    } else {
      setGrantMode("days");
      setGrantCustomDays(30);
      setGrantAmount(Number(selectedTicket.expected_amount) || 0);
    }

    const sb = getSupabase();
    if (!sb || !selectedTicket.user_id) return;

    let active = true;
    Promise.all([
      sb
        .from("streambert_profiles")
        .select("*")
        .eq("id", selectedTicket.user_id)
        .maybeSingle(),
      sb
        .from("payments")
        .select("*")
        .eq("user_id", selectedTicket.user_id)
        .order("created_at", { ascending: false })
        .limit(6),
    ]).then(([profRes, payRes]) => {
      if (!active) return;
      setTargetUserProfile(profRes?.data || null);
      setTargetUserPayments(
        Array.isArray(payRes?.data) ? payRes.data : [],
      );
    });

    return () => {
      active = false;
    };
  }, [selectedTicket?.id, plans]);

  // Load messages + Realtime subscription for selected ticket
  useEffect(() => {
    if (!selectedTicketId) {
      setMessages([]);
      return;
    }
    let active = true;
    setLoadingMessages(true);
    fetchSupportMessages(selectedTicketId)
      .then((rows) => {
        if (active) setMessages(rows);
      })
      .finally(() => {
        if (active) setLoadingMessages(false);
      });

    markSupportTicketRead(selectedTicketId, "admin");
    setTickets((prev) =>
      prev.map((t) =>
        t.id === selectedTicketId ? { ...t, unread_by_admin: 0 } : t,
      ),
    );

    const sb = getSupabase();
    if (!sb) {
      return () => {
        active = false;
      };
    }
    const cleanupRealtime = subscribeSupportRealtime(
      sb,
      `admin-thread-${selectedTicketId}`,
      [
        {
          config: {
            event: "INSERT",
            schema: "public",
            table: "streambert_support_messages",
            filter: `ticket_id=eq.${selectedTicketId}`,
          },
          handler: (payload) => {
            const m = payload.new;
            if (!m) return;
            setMessages((prev) =>
              prev.some((x) => x.id === m.id) ? prev : [...prev, m],
            );
            if (m.sender_role === "user") {
              markSupportTicketRead(selectedTicketId, "admin");
            }
          },
        },
      ],
    );

    return () => {
      active = false;
      cleanupRealtime();
    };
  }, [selectedTicketId]);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView?.({ behavior: "smooth" });
  }, [messages.length, selectedTicketId]);

  const allReceiptAttachments = useMemo(() => {
    const out = [];
    for (const m of messages) {
      if (Array.isArray(m.attachments)) {
        for (const att of m.attachments) {
          if (att) out.push(att);
        }
      }
    }
    return out;
  }, [messages]);

  const handleRunAiScan = useCallback(
    async (ticketArg, attArg) => {
      const targetTicket = ticketArg || selectedTicket;
      const targetAtt = attArg || allReceiptAttachments[0];
      if (!targetTicket || !targetAtt) return;
      setScanningAi(true);
      try {
        const geminiCfg = getGeminiSubtitleConfig();
        const clientKeys = Array.isArray(geminiCfg?.apiKeys)
          ? geminiCfg.apiKeys.join(",")
          : "";
        const res = await adminRescanTicketReceipt({
          ticket: targetTicket,
          attachment: targetAtt,
          expectedAccount: bankCfg.accountNumber,
          clientApiKey: clientKeys,
        });
        if (res.ok) {
          setTickets((prev) =>
            prev.map((t) =>
              t.id === targetTicket.id
                ? {
                    ...t,
                    ai_verification: res.aiVerification,
                    ...(res.duplicateWarning
                      ? { duplicate_warning: res.duplicateWarning }
                      : {}),
                  }
                : t,
            ),
          );
          onToast?.("🤖 AI баримтын шинжилгээ шинэчлэгдлээ!");
        } else {
          onToast?.(`⚠️ ${res.error}`);
        }
      } finally {
        setScanningAi(false);
      }
    },
    [selectedTicket, allReceiptAttachments, bankCfg.accountNumber, onToast],
  );

  // Auto-run AI receipt scan once if ticket has a receipt but no AI result yet
  useEffect(() => {
    if (!selectedTicket || allReceiptAttachments.length === 0 || scanningAi) return;
    const verdict = selectedTicket.ai_verification?.verdict;
    if (verdict && verdict !== "unavailable") return;
    if (autoScannedTicketsRef.current.has(selectedTicket.id)) return;
    autoScannedTicketsRef.current.add(selectedTicket.id);
    handleRunAiScan(selectedTicket, allReceiptAttachments[0]);
  }, [selectedTicket, allReceiptAttachments, scanningAi, handleRunAiScan]);

  const handleSendAdminMessage = async (e) => {
    e?.preventDefault?.();
    if (!selectedTicket || !user || sendingReply) return;
    if (!replyBody.trim() && replyFiles.length === 0) return;

    setSendingReply(true);
    try {
      const res = await sendSupportReply({
        ticket: selectedTicket,
        senderUser: user,
        senderProfile: profile,
        senderRole: "admin",
        body: replyBody,
        preparedFiles: replyFiles,
        isInternalNote,
      });
      if (!res.ok) {
        onToast?.(`⚠️ ${res.error}`);
        return;
      }

      if (!isInternalNote && nextStatusAfterReply) {
        await adminUpdateSupportTicketStatus(
          selectedTicket.id,
          nextStatusAfterReply,
        );
      }

      setReplyBody("");
      setReplyFiles([]);
      setNextStatusAfterReply("");
      setIsInternalNote(false);
      setMessages((prev) =>
        prev.some((m) => m.id === res.message.id)
          ? prev
          : [...prev, res.message],
      );
      loadTickets();
    } finally {
      setSendingReply(false);
    }
  };

  const handleStatusChange = async (newStatus) => {
    if (!selectedTicket) return;
    const res = await adminUpdateSupportTicketStatus(
      selectedTicket.id,
      newStatus,
    );
    if (res.ok) {
      setTickets((prev) =>
        prev.map((t) =>
          t.id === selectedTicket.id ? { ...t, status: newStatus } : t,
        ),
      );
      onToast?.(`✓ Төлөв «${getSupportStatusMeta(newStatus).adminLabel}» боллоо.`);
    } else {
      onToast?.(`⚠️ ${res.error}`);
    }
  };

  const handleApproveAndGrant = async () => {
    if (!selectedTicket || approving) return;
    setApproving(true);
    try {
      const chosenPlan =
        grantMode === "plan"
          ? plans.find((p) => String(p.id) === String(grantPlanId)) || null
          : null;

      const res = await adminApprovePaymentTicket({
        ticket: selectedTicket,
        tier: grantTier,
        durationDays: grantMode === "days" ? Number(grantCustomDays) || 30 : 30,
        plan: chosenPlan,
        amount: Number(grantAmount) || 0,
        isLifetime: grantMode === "lifetime",
        adminNote: grantNote,
        adminUserId: user?.id,
      });

      if (!res.ok) {
        onToast?.(`⚠️ Алдаа: ${res.error}`);
        return;
      }

      onToast?.(
        `🎉 ${formatTicketCode(selectedTicket.ticket_no)} батлагдаж «${res.planTitle || "VIP"}» эрх амжилттай нээгдлээ!`,
      );
      setGrantNote("");
      await loadTickets();
      const updatedMsgs = await fetchSupportMessages(selectedTicket.id);
      setMessages(updatedMsgs);
    } finally {
      setApproving(false);
    }
  };

  const handleReconcileSingleQpay = async (pmt) => {
    if (!pmt?.id) return;
    setReconcilingPaymentId(pmt.id);
    try {
      const headers = await getSupabaseAuthHeaders({
        "Content-Type": "application/json",
      });
      const resp = await fetch("/api/qpay/reconcile", {
        method: "POST",
        headers,
        body: JSON.stringify({ paymentId: pmt.id }),
      });
      const data = await resp.json().catch(() => ({}));
      if (data?.ok && Array.isArray(data.fulfilled) && data.fulfilled.length > 0) {
        onToast?.("🎉 QPay төлбөр сервер дээр төлөгдсөн байсныг илрүүлж эрх нээлээ!");
        await adminUpdateSupportTicketStatus(selectedTicket.id, "resolved");
        loadTickets();
      } else {
        onToast?.(
          data?.error || "ℹ️ Энэ QPay нэхэмжлэх QPay сервер дээр төлөгдөөгүй байна.",
        );
      }
    } catch {
      onToast?.("⚠️ QPay сервертэй холбогдоход алдаа гарлаа.");
    } finally {
      setReconcilingPaymentId(null);
    }
  };

  const tierFilteredPlans = plans.filter((p) =>
    grantTier === "secret" ? isSecretPlan(p) : !isSecretPlan(p),
  );

  if (migrationMissing) {
    return (
      <div
        style={{
          background: "var(--surface)",
          border: "1px solid rgba(245, 197, 24, 0.45)",
          borderRadius: 16,
          padding: "28px 26px",
        }}
      >
        <h3 style={{ fontSize: 18, color: "var(--gold)", marginBottom: 8 }}>
          ⚙️ Support & Төлбөрийн баримтын хүснэгт идэвхжүүлэх шаардлагатай
        </h3>
        <p style={{ fontSize: 13.5, color: "var(--text2)", lineHeight: 1.6 }}>
          Төслийн <code>supabase/migrations/005_world_class_support_and_receipts.sql</code>{" "}
          файлын бүх кодыг хуулж аваад <strong>Supabase Dashboard → SQL Editor</strong>{" "}
          дээр <strong>Run</strong> дарж ажиллуулмагц 2 талт шууд чат, баримт
          хадгалагч болон 1-Click эрх нээгч шууд ажиллаж эхэлнэ.
        </p>
        <button
          type="button"
          className="btn btn-primary"
          onClick={loadTickets}
          style={{ marginTop: 14 }}
        >
          🔄 Ажиллуулсны дараа шалгах
        </button>
      </div>
    );
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
      {/* Top Filter & Search Bar */}
      <div
        style={{
          background: "var(--surface)",
          border: "1px solid var(--border)",
          borderRadius: 14,
          padding: "14px 18px",
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          flexWrap: "wrap",
          gap: 10,
        }}
      >
        <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
          {[
            { id: "active", label: "🔥 Шийдвэрлэх" },
            { id: "awaiting_user", label: "🟠 Хэрэглэгчээс хүлээж буй" },
            { id: "resolved", label: "🟢 Шийдсэн" },
            { id: "rejected", label: "🔴 Татгалзсан" },
            { id: "all", label: "Бүгд" },
          ].map((f) => {
            const active = statusFilter === f.id;
            return (
              <button
                key={f.id}
                type="button"
                onClick={() => setStatusFilter(f.id)}
                style={{
                  padding: "7px 13px",
                  borderRadius: 999,
                  fontSize: 12.5,
                  fontWeight: 700,
                  cursor: "pointer",
                  border: active
                    ? "1px solid var(--gold)"
                    : "1px solid var(--border)",
                  background: active
                    ? "rgba(245, 197, 24, 0.16)"
                    : "var(--surface2)",
                  color: active ? "var(--gold)" : "var(--text2)",
                }}
              >
                {f.label}
              </button>
            );
          })}

          <select
            className="kat-auth-input"
            style={{ width: 170, padding: "6px 10px", fontSize: 12.5 }}
            value={categoryFilter}
            onChange={(e) => setCategoryFilter(e.target.value)}
          >
            <option value="all">Бүх төрөл</option>
            <option value="payments">🧾 Төлбөр & Баримт</option>
            <option value="vip_issue">👑 Эрхийн асуудал</option>
            <option value="technical">🎬 Техникийн алдаа</option>
            <option value="other">💬 Бусад</option>
          </select>
        </div>

        <div style={{ display: "flex", gap: 8, alignItems: "center", flex: "1 1 240px", maxWidth: 380 }}>
          <input
            type="text"
            className="kat-auth-input"
            style={{ flex: 1, padding: "7px 12px", fontSize: 12.5 }}
            placeholder="Хайх: #UZ-1001, Unique ID, И-мэйл…"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
          />
          <button
            type="button"
            className="btn btn-secondary"
            onClick={loadTickets}
            style={{ padding: "7px 12px", fontSize: 12.5 }}
          >
            🔄
          </button>
        </div>
      </div>

      {/* 3-Pane Command Center */}
      <div className="admin-support-3pane">
        {/* ── PANE 1: SMART QUEUE ── */}
        <div
          style={{
            background: "var(--surface)",
            border: "1px solid var(--border)",
            borderRadius: 14,
            overflow: "hidden",
            maxHeight: 690,
            display: "flex",
            flexDirection: "column",
          }}
        >
          <div
            style={{
              padding: "11px 14px",
              borderBottom: "1px solid var(--border)",
              fontSize: 12.5,
              fontWeight: 700,
              color: "var(--text2)",
              display: "flex",
              justifyContent: "space-between",
            }}
          >
            <span>Хүсэлтийн дараалал</span>
            <span>{tickets.length}</span>
          </div>

          <div style={{ overflowY: "auto", flex: 1 }}>
            {loadingTickets && tickets.length === 0 ? (
              <div
                style={{
                  padding: 28,
                  textAlign: "center",
                  color: "var(--text3)",
                  fontSize: 12.5,
                }}
              >
                Уншиж байна…
              </div>
            ) : tickets.length === 0 ? (
              <div
                style={{
                  padding: "40px 18px",
                  textAlign: "center",
                  color: "var(--text3)",
                  fontSize: 13,
                }}
              >
                🎉 Энэ шүүлтүүрт хүсэлт алга байна.
              </div>
            ) : (
              tickets.map((t) => {
                const active = t.id === selectedTicketId;
                const cm = getSupportCategoryMeta(t.category);
                const st = getSupportStatusMeta(t.status);
                const unread = Number(t.unread_by_admin) || 0;
                const wait = formatWaitDuration(t.last_message_at || t.created_at);
                const aiBadge = getAiVerdictBadge(t.ai_verification?.verdict);
                const isDup = Boolean(t.duplicate_warning?.isDuplicate);

                return (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => setSelectedTicketId(t.id)}
                    style={{
                      width: "100%",
                      textAlign: "left",
                      padding: "12px 14px",
                      background: active
                        ? "rgba(245, 197, 24, 0.1)"
                        : "transparent",
                      border: "none",
                      borderBottom: "1px solid var(--border)",
                      borderLeft: active
                        ? "3px solid var(--gold)"
                        : unread > 0
                          ? "3px solid #e50914"
                          : "3px solid transparent",
                      cursor: "pointer",
                      color: "#fff",
                    }}
                  >
                    <div
                      style={{
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "space-between",
                        gap: 6,
                      }}
                    >
                      <span
                        style={{
                          fontSize: 12,
                          fontWeight: 800,
                          color: "var(--gold)",
                        }}
                      >
                        {cm.icon} {formatTicketCode(t.ticket_no)}
                      </span>
                      <span
                        style={{
                          fontSize: 11,
                          color:
                            t.status === "open" || t.status === "in_review"
                              ? wait.color
                              : "var(--text3)",
                          fontWeight: 600,
                        }}
                      >
                        {wait.text}
                      </span>
                    </div>

                    <div
                      style={{
                        fontSize: 13,
                        fontWeight: 700,
                        marginTop: 4,
                        overflow: "hidden",
                        textOverflow: "ellipsis",
                        whiteSpace: "nowrap",
                      }}
                    >
                      {t.user_name || t.user_email || "Хэрэглэгч"}
                      {t.user_unique_id && (
                        <span
                          style={{
                            color: "var(--text3)",
                            fontSize: 11.5,
                            fontWeight: 600,
                            marginLeft: 6,
                          }}
                        >
                          #{t.user_unique_id}
                        </span>
                      )}
                    </div>

                    {(t.plan_title || t.expected_amount) && (
                      <div
                        style={{
                          fontSize: 12,
                          color:
                            t.requested_tier === "secret"
                              ? "#fb7185"
                              : "#3ecf8e",
                          fontWeight: 700,
                          marginTop: 3,
                        }}
                      >
                        {t.requested_tier === "secret" ? "🔥 " : "👑 "}
                        {t.plan_title || "Багц"}{" "}
                        {t.expected_amount
                          ? `· ${Number(t.expected_amount).toLocaleString()}₮`
                          : ""}
                      </div>
                    )}

                    <div
                      style={{
                        display: "flex",
                        alignItems: "center",
                        gap: 5,
                        flexWrap: "wrap",
                        marginTop: 6,
                      }}
                    >
                      <span
                        style={{
                          fontSize: 10.5,
                          fontWeight: 700,
                          color: st.color,
                          background: st.bg,
                          padding: "1px 7px",
                          borderRadius: 999,
                        }}
                      >
                        {st.adminLabel}
                      </span>
                      {unread > 0 && (
                        <span
                          style={{
                            fontSize: 10.5,
                            fontWeight: 800,
                            background: "#e50914",
                            color: "#fff",
                            padding: "1px 6px",
                            borderRadius: 999,
                          }}
                        >
                          +{unread}
                        </span>
                      )}
                      {isDup && (
                        <span
                          style={{
                            fontSize: 10.5,
                            fontWeight: 800,
                            background: "rgba(229, 9, 20, 0.25)",
                            color: "#ff6b6b",
                            border: "1px solid rgba(229, 9, 20, 0.6)",
                            padding: "1px 6px",
                            borderRadius: 999,
                          }}
                        >
                          🚨 Давхардсан
                        </span>
                      )}
                      {aiBadge && (
                        <span
                          style={{
                            fontSize: 10.5,
                            fontWeight: 700,
                            color: aiBadge.color,
                            background: aiBadge.bg,
                            padding: "1px 6px",
                            borderRadius: 999,
                          }}
                        >
                          {aiBadge.short}
                        </span>
                      )}
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </div>

        {/* ── PANE 2: LIVE CONVERSATION & PINNED RECEIPTS ── */}
        <div
          style={{
            background: "var(--surface)",
            border: "1px solid var(--border)",
            borderRadius: 14,
            minHeight: 580,
            maxHeight: 690,
            display: "flex",
            flexDirection: "column",
            overflow: "hidden",
          }}
        >
          {!selectedTicket ? (
            <div
              style={{
                flex: 1,
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                color: "var(--text3)",
                fontSize: 14,
                padding: 32,
              }}
            >
              Зүүн талын жагсаалтаас шалгах хүсэлтээ сонгоно уу.
            </div>
          ) : (
            <>
              {/* Thread Header */}
              <div
                style={{
                  padding: "12px 16px",
                  borderBottom: "1px solid var(--border)",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  flexWrap: "wrap",
                  gap: 10,
                }}
              >
                <div>
                  <div style={{ fontSize: 14.5, fontWeight: 800, color: "#fff" }}>
                    {formatTicketCode(selectedTicket.ticket_no)} —{" "}
                    {selectedTicket.subject ||
                      getSupportCategoryMeta(selectedTicket.category).label}
                  </div>
                  <div style={{ fontSize: 12, color: "var(--text3)", marginTop: 2 }}>
                    {selectedTicket.user_email} · ID:{" "}
                    <strong style={{ color: "var(--gold)" }}>
                      {selectedTicket.user_unique_id || "—"}
                    </strong>
                  </div>
                </div>

                <select
                  className="kat-auth-input"
                  style={{ width: 190, padding: "6px 10px", fontSize: 12.5 }}
                  value={selectedTicket.status}
                  onChange={(e) => handleStatusChange(e.target.value)}
                >
                  <option value="open">🟡 Шинэ хүсэлт</option>
                  <option value="in_review">🔵 Шалгаж буй</option>
                  <option value="awaiting_user">🟠 Хэрэглэгчээс хүлээж буй</option>
                  <option value="resolved">🟢 Шийдсэн</option>
                  <option value="rejected">🔴 Татгалзсан</option>
                  <option value="closed">⚪ Хаагдсан</option>
                </select>
              </div>

              {/* Pinned Receipt Strip */}
              {allReceiptAttachments.length > 0 && (
                <div
                  style={{
                    padding: "8px 16px",
                    background: "rgba(245, 197, 24, 0.06)",
                    borderBottom: "1px solid var(--border)",
                    display: "flex",
                    alignItems: "center",
                    gap: 10,
                    overflowX: "auto",
                  }}
                >
                  <span
                    style={{
                      fontSize: 11.5,
                      fontWeight: 700,
                      color: "var(--gold)",
                      whiteSpace: "nowrap",
                    }}
                  >
                    📎 Баримтууд ({allReceiptAttachments.length}):
                  </span>
                  {allReceiptAttachments.map((att, idx) => (
                    <ReceiptAttachmentPreview
                      key={att.storage_path || idx}
                      attachment={att}
                      onZoom={(img) => {
                        setZoomScale(1);
                        setRotationDeg(0);
                        setInspectorImg(img);
                      }}
                    />
                  ))}
                </div>
              )}

              {/* Messages Thread */}
              <div
                style={{
                  flex: 1,
                  overflowY: "auto",
                  padding: "14px 16px",
                  display: "flex",
                  flexDirection: "column",
                  gap: 10,
                }}
              >
                {loadingMessages ? (
                  <div
                    style={{
                      textAlign: "center",
                      color: "var(--text3)",
                      padding: 24,
                      fontSize: 13,
                    }}
                  >
                    Харилцааг ачааллаж байна…
                  </div>
                ) : (
                  messages.map((m) => {
                    const isAdminMsg = m.sender_role === "admin";
                    const isSystem = m.sender_role === "system";
                    const atts = Array.isArray(m.attachments) ? m.attachments : [];

                    if (isSystem) {
                      return (
                        <div
                          key={m.id}
                          style={{
                            background: "rgba(62, 207, 142, 0.14)",
                            border: "1px solid rgba(62, 207, 142, 0.45)",
                            borderRadius: 10,
                            padding: "10px 14px",
                            fontSize: 12.5,
                            color: "#d1fae5",
                            whiteSpace: "pre-wrap",
                          }}
                        >
                          {m.body}
                        </div>
                      );
                    }

                    return (
                      <div
                        key={m.id}
                        style={{
                          alignSelf: isAdminMsg ? "flex-end" : "flex-start",
                          maxWidth: "85%",
                          display: "flex",
                          flexDirection: "column",
                          alignItems: isAdminMsg ? "flex-end" : "flex-start",
                          gap: 4,
                        }}
                      >
                        <div style={{ fontSize: 11, color: "var(--text3)" }}>
                          <strong>
                            {m.is_internal_note
                              ? `🔒 Дотоод тэмдэглэл (${m.sender_name || "Админ"})`
                              : isAdminMsg
                                ? `🛡️ ${m.sender_name || "Админ"}`
                                : `👤 ${m.sender_name || "Хэрэглэгч"}`}
                          </strong>{" "}
                          ·{" "}
                          {new Date(m.created_at).toLocaleTimeString("mn-MN", {
                            hour: "2-digit",
                            minute: "2-digit",
                          })}
                        </div>

                        {m.body && (
                          <div
                            style={{
                              background: m.is_internal_note
                                ? "rgba(245, 197, 24, 0.16)"
                                : isAdminMsg
                                  ? "rgba(56, 189, 248, 0.18)"
                                  : "var(--surface2)",
                              border: m.is_internal_note
                                ? "1px dashed rgba(245, 197, 24, 0.55)"
                                : isAdminMsg
                                  ? "1px solid rgba(56, 189, 248, 0.45)"
                                  : "1px solid var(--border)",
                              color: "#fff",
                              padding: "9px 13px",
                              borderRadius: 12,
                              fontSize: 13,
                              lineHeight: 1.45,
                              whiteSpace: "pre-wrap",
                            }}
                          >
                            {m.body}
                          </div>
                        )}

                        {atts.map((att, idx) => (
                          <ReceiptAttachmentPreview
                            key={att.storage_path || idx}
                            attachment={att}
                            onZoom={(img) => {
                              setZoomScale(1);
                              setRotationDeg(0);
                              setInspectorImg(img);
                            }}
                          />
                        ))}
                      </div>
                    );
                  })
                )}
                <div ref={chatEndRef} />
              </div>

              {/* Canned Replies Macro Strip */}
              <div
                style={{
                  padding: "8px 12px",
                  borderTop: "1px solid var(--border)",
                  background: "var(--surface2)",
                  display: "flex",
                  gap: 6,
                  overflowX: "auto",
                }}
              >
                {ADMIN_CANNED_REPLIES.map((macro) => (
                  <button
                    key={macro.id}
                    type="button"
                    onClick={() => {
                      setReplyBody(macro.text);
                      setNextStatusAfterReply(macro.nextStatus || "");
                      setIsInternalNote(false);
                    }}
                    style={{
                      whiteSpace: "nowrap",
                      fontSize: 11.5,
                      fontWeight: 600,
                      padding: "4px 10px",
                      borderRadius: 999,
                      background: "var(--surface)",
                      border: "1px solid var(--border)",
                      color: "var(--text2)",
                      cursor: "pointer",
                    }}
                    title={macro.text}
                  >
                    {macro.label}
                  </button>
                ))}
              </div>

              {/* Admin Reply Composer */}
              <form
                onSubmit={handleSendAdminMessage}
                style={{
                  padding: "10px 12px",
                  borderTop: "1px solid var(--border)",
                  display: "flex",
                  flexDirection: "column",
                  gap: 8,
                }}
              >
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    fontSize: 11.5,
                  }}
                >
                  <label
                    style={{
                      display: "inline-flex",
                      alignItems: "center",
                      gap: 6,
                      color: isInternalNote ? "var(--gold)" : "var(--text3)",
                      cursor: "pointer",
                    }}
                  >
                    <input
                      type="checkbox"
                      checked={isInternalNote}
                      onChange={(e) => setIsInternalNote(e.target.checked)}
                    />
                    🔒 Зөвхөн админуудад харагдах дотоод тэмдэглэл
                  </label>
                  {nextStatusAfterReply && !isInternalNote && (
                    <span style={{ color: "#38bdf8" }}>
                      Илгээсний дараах төлөв:{" "}
                      <strong>
                        {getSupportStatusMeta(nextStatusAfterReply).adminLabel}
                      </strong>
                    </span>
                  )}
                </div>

                <div style={{ display: "flex", gap: 8 }}>
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept="image/jpeg,image/png,image/webp,application/pdf"
                    style={{ display: "none" }}
                    onChange={async (e) => {
                      const f = e.target.files?.[0];
                      e.target.value = "";
                      if (!f) return;
                      try {
                        const prep = await prepareReceiptAttachment(f);
                        setReplyFiles((prev) => [...prev, prep].slice(0, 3));
                      } catch (err) {
                        onToast?.(`⚠️ ${err.message}`);
                      }
                    }}
                  />
                  <button
                    type="button"
                    className="btn btn-secondary"
                    onClick={() => fileInputRef.current?.click()}
                    style={{ padding: "8px 10px" }}
                    title="Зураг хавсаргах"
                  >
                    📎
                  </button>
                  <textarea
                    rows={2}
                    className="kat-auth-input"
                    style={{ flex: 1, resize: "none", fontFamily: "inherit" }}
                    placeholder={
                      isInternalNote
                        ? "Админы дотоод тэмдэглэл бичих…"
                        : "Хэрэглэгчид хариу бичих…"
                    }
                    value={replyBody}
                    onChange={(e) => setReplyBody(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && !e.shiftKey) {
                        e.preventDefault();
                        handleSendAdminMessage(e);
                      }
                    }}
                  />
                  <button
                    type="submit"
                    className="btn btn-primary"
                    disabled={
                      sendingReply ||
                      (!replyBody.trim() && replyFiles.length === 0)
                    }
                    style={{ padding: "8px 16px", fontWeight: 700 }}
                  >
                    {sendingReply ? "…" : "Илгээх"}
                  </button>
                </div>
              </form>
            </>
          )}
        </div>

        {/* ── PANE 3: AI COPILOT, 1-CLICK GRANT & USER 360 ── */}
        <div
          className="admin-support-right-rail"
          style={{ display: "flex", flexDirection: "column", gap: 12 }}
        >
          {selectedTicket && (
            <>
              {/* Fraud / Duplicate Warning Banner */}
              {selectedTicket.duplicate_warning?.isDuplicate && (
                <div
                  style={{
                    background: "rgba(229, 9, 20, 0.18)",
                    border: "1.5px solid rgba(229, 9, 20, 0.75)",
                    borderRadius: 12,
                    padding: "12px 14px",
                  }}
                >
                  <div
                    style={{
                      fontSize: 13,
                      fontWeight: 800,
                      color: "#ff6b6b",
                      marginBottom: 4,
                    }}
                  >
                    🚨 АНХААР: ДАВХАРДСАН БАРИМТ!
                  </div>
                  <div
                    style={{
                      fontSize: 12,
                      color: "#fecdd3",
                      lineHeight: 1.45,
                    }}
                  >
                    Энэ баримтын зураг эсвэл гүйлгээний дугаар өмнө нь дараах
                    хүсэлт дээр ашиглагдсан байна:
                    <ul style={{ margin: "6px 0 0 16px", padding: 0 }}>
                      {(selectedTicket.duplicate_warning.matches || []).map(
                        (m, i) => (
                          <li key={i}>
                            <strong>{formatTicketCode(m.ticketNo)}</strong> ·{" "}
                            {m.userEmail || m.userUniqueId}{" "}
                            {m.grantedVip ? "(Эрх олгогдсон!)" : ""}
                          </li>
                        ),
                      )}
                    </ul>
                  </div>
                </div>
              )}

              {/* Card A: Gemini AI Receipt Copilot */}
              <div
                style={{
                  background: "var(--surface)",
                  border: "1px solid var(--border)",
                  borderRadius: 14,
                  padding: "14px 16px",
                }}
              >
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    marginBottom: 10,
                  }}
                >
                  <span style={{ fontSize: 13, fontWeight: 800, color: "#fff" }}>
                    🤖 AI Баримт Шалгагч
                  </span>
                  {allReceiptAttachments.length > 0 && (
                    <button
                      type="button"
                      className="btn btn-secondary"
                      disabled={scanningAi}
                      onClick={() =>
                        handleRunAiScan(selectedTicket, allReceiptAttachments[0])
                      }
                      style={{ fontSize: 11, padding: "4px 9px" }}
                    >
                      {scanningAi ? "Шалгаж байна…" : "🔄 Дахин уншуулах"}
                    </button>
                  )}
                </div>

                {allReceiptAttachments.length === 0 ? (
                  <div style={{ fontSize: 12, color: "var(--text3)" }}>
                    Энэ хүсэлтэд баримтын зураг хавсаргаагүй байна.
                  </div>
                ) : (() => {
                  const ai = selectedTicket.ai_verification || {};
                  const det = ai.detected || {};
                  const checks = ai.checks || {};
                  const badge = getAiVerdictBadge(ai.verdict);
                  return (
                    <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                      {badge && (
                        <div
                          style={{
                            padding: "7px 10px",
                            borderRadius: 8,
                            background: badge.bg,
                            border: `1px solid ${badge.border}`,
                            color: badge.color,
                            fontSize: 12,
                            fontWeight: 700,
                          }}
                        >
                          {badge.label}
                        </div>
                      )}

                      <div
                        style={{
                          fontSize: 12,
                          display: "grid",
                          gridTemplateColumns: "95px 1fr",
                          rowGap: 5,
                          columnGap: 8,
                        }}
                      >
                        <span style={{ color: "var(--text3)" }}>Банк:</span>
                        <strong style={{ color: "#fff" }}>
                          {det.bankName || "—"}
                        </strong>

                        <span style={{ color: "var(--text3)" }}>Дүн:</span>
                        <strong
                          style={{
                            color:
                              checks.amountMatch === "exact" ||
                              checks.amountMatch === "overpaid"
                                ? "#3ecf8e"
                                : checks.amountMatch === "underpaid"
                                  ? "#fb7185"
                                  : "#fff",
                          }}
                        >
                          {det.amount != null
                            ? `${Number(det.amount).toLocaleString()}₮`
                            : "—"}{" "}
                          {checks.amountMatch === "exact"
                            ? "✓"
                            : checks.amountMatch === "underpaid"
                              ? "(Дутуу!)"
                              : ""}
                        </strong>

                        <span style={{ color: "var(--text3)" }}>Хүлээн авагч:</span>
                        <strong
                          style={{
                            color:
                              checks.accountMatch === true
                                ? "#3ecf8e"
                                : checks.accountMatch === false &&
                                    det.recipientAccount
                                  ? "#fb7185"
                                  : "#fff",
                            wordBreak: "break-all",
                          }}
                        >
                          {det.recipientAccount || "—"}{" "}
                          {checks.accountMatch === true
                            ? "✓"
                            : checks.accountMatch === false &&
                                det.recipientAccount
                              ? "(Зөрүүтэй!)"
                              : ""}
                        </strong>

                        <span style={{ color: "var(--text3)" }}>Утга:</span>
                        <span
                          style={{
                            color: checks.memoMatch ? "#3ecf8e" : "var(--text2)",
                            wordBreak: "break-word",
                          }}
                        >
                          {det.memo || "—"} {checks.memoMatch ? "✓" : ""}
                        </span>

                        <span style={{ color: "var(--text3)" }}>Огноо/Код:</span>
                        <span style={{ color: "var(--text2)", fontSize: 11.5 }}>
                          {[det.transactionDate, det.transactionRef]
                            .filter(Boolean)
                            .join(" · ") || "—"}
                        </span>
                      </div>
                    </div>
                  );
                })()}
              </div>

              {/* Card B: Atomic 1-Click Approve & Grant */}
              <div
                style={{
                  background: "var(--surface)",
                  border: selectedTicket.granted_vip
                    ? "1px solid rgba(62, 207, 142, 0.5)"
                    : "1px solid rgba(245, 197, 24, 0.45)",
                  borderRadius: 14,
                  padding: "14px 16px",
                  display: "flex",
                  flexDirection: "column",
                  gap: 10,
                }}
              >
                <div style={{ fontSize: 13.5, fontWeight: 800, color: "#fff" }}>
                  ⚡ 1-Click Төлбөр Баталж Эрх Нээх
                </div>

                {selectedTicket.granted_vip ? (
                  <div
                    style={{
                      padding: "10px 12px",
                      borderRadius: 10,
                      background: "rgba(62, 207, 142, 0.14)",
                      color: "#3ecf8e",
                      fontSize: 12.5,
                      fontWeight: 700,
                    }}
                  >
                    ✓ Энэ хүсэлтээр{" "}
                    {selectedTicket.granted_tier === "secret"
                      ? "Secret (18+)"
                      : "VIP"}{" "}
                    эрх аль хэдийн олгогдсон байна.
                  </div>
                ) : (
                  <>
                    <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 6 }}>
                      <button
                        type="button"
                        onClick={() => {
                          setGrantTier("vip");
                          const first = plans.find((p) => !isSecretPlan(p));
                          if (first) {
                            setGrantPlanId(String(first.id));
                            setGrantAmount(Number(first.price) || 0);
                          }
                        }}
                        style={{
                          padding: "7px 10px",
                          borderRadius: 8,
                          fontSize: 12,
                          fontWeight: 700,
                          cursor: "pointer",
                          border:
                            grantTier === "vip"
                              ? "1px solid var(--gold)"
                              : "1px solid var(--border)",
                          background:
                            grantTier === "vip"
                              ? "rgba(245, 197, 24, 0.16)"
                              : "var(--surface2)",
                          color: grantTier === "vip" ? "var(--gold)" : "var(--text2)",
                        }}
                      >
                        👑 Энгийн VIP
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setGrantTier("secret");
                          const first = plans.find((p) => isSecretPlan(p));
                          if (first) {
                            setGrantPlanId(String(first.id));
                            setGrantAmount(Number(first.price) || 0);
                          }
                        }}
                        style={{
                          padding: "7px 10px",
                          borderRadius: 8,
                          fontSize: 12,
                          fontWeight: 700,
                          cursor: "pointer",
                          border:
                            grantTier === "secret"
                              ? "1px solid #fb7185"
                              : "1px solid var(--border)",
                          background:
                            grantTier === "secret"
                              ? "rgba(244, 63, 94, 0.18)"
                              : "var(--surface2)",
                          color: grantTier === "secret" ? "#fb7185" : "var(--text2)",
                        }}
                      >
                        🔥 Secret (18+)
                      </button>
                    </div>

                    <div style={{ display: "flex", gap: 6 }}>
                      {[
                        { id: "plan", label: "Багцаар" },
                        { id: "days", label: "Хоногоор" },
                        { id: "lifetime", label: "♾️ Хугацаагүй" },
                      ].map((m) => (
                        <button
                          key={m.id}
                          type="button"
                          onClick={() => setGrantMode(m.id)}
                          style={{
                            flex: 1,
                            padding: "5px 8px",
                            borderRadius: 7,
                            fontSize: 11.5,
                            fontWeight: 700,
                            cursor: "pointer",
                            border:
                              grantMode === m.id
                                ? "1px solid rgba(255,255,255,0.45)"
                                : "1px solid var(--border)",
                            background:
                              grantMode === m.id
                                ? "rgba(255,255,255,0.12)"
                                : "var(--surface2)",
                            color: "#fff",
                          }}
                        >
                          {m.label}
                        </button>
                      ))}
                    </div>

                    {grantMode === "plan" && (
                      <select
                        className="kat-auth-input"
                        style={{ width: "100%", fontSize: 12.5 }}
                        value={grantPlanId}
                        onChange={(e) => {
                          setGrantPlanId(e.target.value);
                          const p = plans.find(
                            (x) => String(x.id) === String(e.target.value),
                          );
                          if (p?.price) setGrantAmount(Number(p.price));
                        }}
                      >
                        {tierFilteredPlans.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.title} — {Number(p.price).toLocaleString()}₮
                          </option>
                        ))}
                      </select>
                    )}

                    {grantMode === "days" && (
                      <input
                        type="number"
                        min={1}
                        className="kat-auth-input"
                        style={{ width: "100%", fontSize: 12.5 }}
                        value={grantCustomDays}
                        onChange={(e) => setGrantCustomDays(e.target.value)}
                        placeholder="Олгох хоногийн тоо"
                      />
                    )}

                    <div style={{ display: "grid", gridTemplateColumns: "110px 1fr", gap: 8, alignItems: "center" }}>
                      <span style={{ fontSize: 12, color: "var(--text3)" }}>
                        Бүртгэх дүн (₮):
                      </span>
                      <input
                        type="number"
                        min={0}
                        className="kat-auth-input"
                        style={{ width: "100%", fontSize: 12.5, padding: "6px 10px" }}
                        value={grantAmount}
                        onChange={(e) => setGrantAmount(e.target.value)}
                      />
                    </div>

                    <input
                      type="text"
                      className="kat-auth-input"
                      style={{ width: "100%", fontSize: 12, padding: "7px 10px" }}
                      placeholder="Нэмэлт тэмдэглэл (заавал биш)…"
                      value={grantNote}
                      onChange={(e) => setGrantNote(e.target.value)}
                    />

                    <div style={{ display: "flex", gap: 8 }}>
                      <button
                        type="button"
                        className="btn btn-primary"
                        disabled={approving}
                        onClick={handleApproveAndGrant}
                        style={{
                          flex: 1,
                          background: "#3ecf8e",
                          color: "#0b1310",
                          fontWeight: 800,
                          border: "none",
                          padding: "10px 12px",
                          fontSize: 12.5,
                          justifyContent: "center",
                        }}
                      >
                        {approving
                          ? "Нээж байна…"
                          : "✅ Баталж Эрх Нээх"}
                      </button>

                      <button
                        type="button"
                        className="btn btn-secondary"
                        onClick={() => handleStatusChange("rejected")}
                        style={{
                          borderColor: "rgba(251, 113, 133, 0.5)",
                          color: "#fb7185",
                          padding: "10px 12px",
                          fontSize: 12,
                        }}
                      >
                        ❌ Татгалзах
                      </button>
                    </div>
                  </>
                )}
              </div>

              {/* Card C: User 360 Context & QPay Reconcile */}
              <div
                style={{
                  background: "var(--surface)",
                  border: "1px solid var(--border)",
                  borderRadius: 14,
                  padding: "14px 16px",
                  display: "flex",
                  flexDirection: "column",
                  gap: 8,
                }}
              >
                <div style={{ fontSize: 13, fontWeight: 800, color: "#fff" }}>
                  👤 Хэрэглэгчийн Төлөв & QPay Түүх
                </div>
                {targetUserProfile ? (
                  <div style={{ fontSize: 12, color: "var(--text2)", lineHeight: 1.5 }}>
                    <div>
                      Энгийн VIP:{" "}
                      <strong
                        style={{
                          color: hasActiveStandardVip(targetUserProfile)
                            ? "#3ecf8e"
                            : "var(--text3)",
                        }}
                      >
                        {hasActiveStandardVip(targetUserProfile)
                          ? targetUserProfile.vip_expiration
                            ? `${new Date(targetUserProfile.vip_expiration).toLocaleDateString("mn-MN")} хүртэл`
                            : "Хугацаагүй"
                          : "Идэвхгүй"}
                      </strong>
                    </div>
                    <div>
                      Secret (18+):{" "}
                      <strong
                        style={{
                          color: hasActiveSecretVip(targetUserProfile)
                            ? "#fb7185"
                            : "var(--text3)",
                        }}
                      >
                        {hasActiveSecretVip(targetUserProfile)
                          ? targetUserProfile.secret_vip_expiration
                            ? `${new Date(targetUserProfile.secret_vip_expiration).toLocaleDateString("mn-MN")} хүртэл`
                            : "Хугацаагүй"
                          : "Идэвхгүй"}
                      </strong>
                    </div>
                  </div>
                ) : (
                  <div style={{ fontSize: 12, color: "var(--text3)" }}>
                    Профайл ачааллаж байна…
                  </div>
                )}

                {targetUserPayments.length > 0 && (
                  <div
                    style={{
                      display: "flex",
                      flexDirection: "column",
                      gap: 5,
                      marginTop: 4,
                    }}
                  >
                    <div style={{ fontSize: 11.5, color: "var(--text3)", fontWeight: 700 }}>
                      Сүүлийн төлбөрийн оролдлогууд:
                    </div>
                    {targetUserPayments.map((pmt) => (
                      <div
                        key={pmt.id}
                        style={{
                          display: "flex",
                          alignItems: "center",
                          justifyContent: "space-between",
                          gap: 6,
                          padding: "6px 8px",
                          borderRadius: 7,
                          background: "var(--surface2)",
                          fontSize: 11.5,
                        }}
                      >
                        <div>
                          <strong>
                            {Number(pmt.amount || 0).toLocaleString()}₮
                          </strong>{" "}
                          <span style={{ color: "var(--text3)" }}>
                            · {new Date(pmt.created_at).toLocaleDateString("mn-MN")}
                          </span>
                        </div>
                        {pmt.status === "completed" ? (
                          <span style={{ color: "#3ecf8e", fontWeight: 700 }}>
                            ✓ Төлсөн
                          </span>
                        ) : pmt.status === "pending" && pmt.qpay_invoice_id ? (
                          <button
                            type="button"
                            className="kat-copy-mini"
                            disabled={reconcilingPaymentId === pmt.id}
                            onClick={() => handleReconcileSingleQpay(pmt)}
                          >
                            {reconcilingPaymentId === pmt.id
                              ? "…"
                              : "⚡ QPay тулгах"}
                          </button>
                        ) : (
                          <span style={{ color: "var(--text3)" }}>{pmt.status}</span>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </>
          )}
        </div>
      </div>

      {/* Interactive Zoom & Rotate Receipt Lightbox */}
      {inspectorImg && (
        <div
          onClick={() => setInspectorImg(null)}
          style={{
            position: "fixed",
            inset: 0,
            zIndex: 12000,
            background: "rgba(0, 0, 0, 0.92)",
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            justifyContent: "center",
            padding: 20,
          }}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            style={{
              display: "flex",
              gap: 8,
              marginBottom: 14,
              flexWrap: "wrap",
              justifyContent: "center",
            }}
          >
            {[1, 1.75, 2.5].map((z) => (
              <button
                key={z}
                type="button"
                className="btn btn-secondary"
                onClick={() => setZoomScale(z)}
                style={{
                  borderColor: zoomScale === z ? "var(--gold)" : undefined,
                  color: zoomScale === z ? "var(--gold)" : undefined,
                }}
              >
                🔍 {Math.round(z * 100)}%
              </button>
            ))}
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => setRotationDeg((d) => (d + 90) % 360)}
            >
              ↻ 90° эргүүлэх
            </button>
            <a
              href={inspectorImg.url}
              target="_blank"
              rel="noopener noreferrer"
              className="btn btn-secondary"
              style={{ textDecoration: "none" }}
            >
              ↗ Эх зураг нээх
            </a>
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => setInspectorImg(null)}
            >
              ✕ Хаах
            </button>
          </div>

          <div
            onClick={(e) => e.stopPropagation()}
            style={{
              maxWidth: "94vw",
              maxHeight: "82vh",
              overflow: "auto",
              padding: 12,
            }}
          >
            <img
              src={inspectorImg.url}
              alt={inspectorImg.fileName}
              style={{
                maxWidth: "88vw",
                maxHeight: "78vh",
                objectFit: "contain",
                borderRadius: 10,
                transform: `scale(${zoomScale}) rotate(${rotationDeg}deg)`,
                transformOrigin: "center center",
                transition: "transform 0.18s ease",
              }}
            />
          </div>
        </div>
      )}
    </div>
  );
}
