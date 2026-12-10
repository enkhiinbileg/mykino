import { useState, useEffect, useCallback, useRef } from "react";
import {
  useAuth,
  fetchPricingPlans,
  checkQpayPayment,
  isSecretPlan,
} from "../utils/auth";
import { getSupabase } from "../utils/supabase";
import { isHentaiOnlyMode } from "../utils/adminCatalog";
import { getVipBankConfig } from "./VipModal";
import {
  SUPPORT_CATEGORIES,
  SUPPORT_FAQ_ITEMS,
  getSupportCategoryMeta,
  getSupportStatusMeta,
  formatTicketCode,
  prepareReceiptAttachment,
  getReceiptSignedUrl,
  createSupportTicketWithMessage,
  sendSupportReply,
  fetchUserSupportTickets,
  fetchSupportMessages,
  markSupportTicketRead,
  subscribeSupportRealtime,
} from "../utils/support";

function formatMsgTime(iso) {
  if (!iso) return "";
  try {
    const dt = new Date(iso);
    const now = new Date();
    const sameDay =
      dt.getFullYear() === now.getFullYear() &&
      dt.getMonth() === now.getMonth() &&
      dt.getDate() === now.getDate();
    const hh = String(dt.getHours()).padStart(2, "0");
    const mm = String(dt.getMinutes()).padStart(2, "0");
    if (sameDay) return `${hh}:${mm}`;
    return `${dt.getMonth() + 1}/${dt.getDate()} ${hh}:${mm}`;
  } catch {
    return "";
  }
}

export function ReceiptAttachmentPreview({
  attachment,
  onZoom,
  variant = "default",
}) {
  const [url, setUrl] = useState(() => attachment?.inline_data_url || null);
  const [loading, setLoading] = useState(!attachment?.inline_data_url);
  const isPdf =
    attachment?.mime_type === "application/pdf" ||
    /\.pdf$/i.test(attachment?.file_name || "");

  useEffect(() => {
    let active = true;
    if (attachment?.inline_data_url) {
      setUrl(attachment.inline_data_url);
      setLoading(false);
      return;
    }
    setLoading(true);
    getReceiptSignedUrl(attachment)
      .then((signed) => {
        if (active) {
          setUrl(signed);
          setLoading(false);
        }
      })
      .catch(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [attachment]);

  if (loading) {
    if (variant === "chip") {
      return (
        <div className="asup-receipt-chip asup-receipt-chip--loading">
          <span className="asup-receipt-chip-thumb">⏳</span>
          <span className="asup-receipt-chip-name">Ачааллаж байна…</span>
        </div>
      );
    }
    return (
      <div
        style={{
          padding: "10px 14px",
          borderRadius: 10,
          background: "rgba(255,255,255,0.05)",
          border: "1px solid var(--border)",
          fontSize: 12,
          color: "var(--text3)",
        }}
      >
        📎 Баримт ачааллаж байна…
      </div>
    );
  }

  if (!url) {
    return (
      <div
        style={{
          padding: variant === "chip" ? "6px 10px" : "8px 12px",
          borderRadius: 8,
          background: "rgba(255,255,255,0.04)",
          border: "1px solid var(--border)",
          fontSize: 12,
          color: "var(--text3)",
        }}
      >
        📎 {attachment?.file_name || "Хавсралт баримт"}
      </div>
    );
  }

  if (isPdf) {
    return (
      <a
        href={url}
        target="_blank"
        rel="noopener noreferrer"
        className={variant === "chip" ? "asup-receipt-chip asup-receipt-chip--pdf" : undefined}
        style={
          variant === "chip"
            ? undefined
            : {
                display: "inline-flex",
                alignItems: "center",
                gap: 8,
                padding: "9px 14px",
                borderRadius: 10,
                background: "rgba(245, 197, 24, 0.12)",
                border: "1px solid rgba(245, 197, 24, 0.4)",
                color: "var(--gold)",
                fontSize: 12.5,
                fontWeight: 700,
                textDecoration: "none",
              }
        }
      >
        <span>📄</span>
        <span className={variant === "chip" ? "asup-receipt-chip-name" : undefined}>
          {attachment?.file_name || "PDF Баримт нээх"}
        </span>
      </a>
    );
  }

  if (variant === "chip") {
    return (
      <button
        type="button"
        className="asup-receipt-chip"
        onClick={() =>
          onZoom?.({
            url,
            fileName: attachment?.file_name || "Баримт",
            attachment,
          })
        }
        title="Дарж бүтэн дэлгэцээр томруулж шалгах"
      >
        <img
          src={url}
          alt={attachment?.file_name || "Төлбөрийн баримт"}
          className="asup-receipt-chip-img"
        />
        <span className="asup-receipt-chip-meta">
          <span className="asup-receipt-chip-name">
            {attachment?.file_name || "Төлбөрийн баримт"}
          </span>
          <span className="asup-receipt-chip-cta">🔍 Томруулах</span>
        </span>
      </button>
    );
  }

  if (variant === "card") {
    return (
      <button
        type="button"
        className="asup-receipt-hero-card"
        onClick={() =>
          onZoom?.({
            url,
            fileName: attachment?.file_name || "Баримт",
            attachment,
          })
        }
        title="Дарж томруулж шалгах"
      >
        <img
          src={url}
          alt={attachment?.file_name || "Төлбөрийн баримт"}
          className="asup-receipt-hero-img"
        />
        <span className="asup-receipt-hero-overlay">
          <span>🔍 Бүтэн дэлгэцээр томруулах</span>
        </span>
      </button>
    );
  }

  return (
    <button
      type="button"
      onClick={() =>
        onZoom?.({
          url,
          fileName: attachment?.file_name || "Баримт",
          attachment,
        })
      }
      style={{
        display: "inline-block",
        padding: 0,
        background: "transparent",
        border: "1px solid rgba(255,255,255,0.16)",
        borderRadius: 10,
        overflow: "hidden",
        cursor: "zoom-in",
        maxWidth: 220,
        position: "relative",
      }}
      title="Дарж томруулж харах"
    >
      <img
        src={url}
        alt={attachment?.file_name || "Төлбөрийн баримт"}
        style={{
          display: "block",
          width: "100%",
          maxHeight: 200,
          objectFit: "cover",
        }}
      />
      <span
        style={{
          position: "absolute",
          right: 6,
          bottom: 6,
          background: "rgba(0,0,0,0.72)",
          color: "#fff",
          fontSize: 10.5,
          fontWeight: 600,
          padding: "2px 7px",
          borderRadius: 6,
        }}
      >
        🔍 Томруулах
      </span>
    </button>
  );
}

export default function SupportModal({
  initialContext = null,
  onClose,
  onOpenAuth,
  onToast,
}) {
  const { user, profile, refreshProfile } = useAuth();
  const hentaiOnly = isHentaiOnlyMode();
  const bankCfg = getVipBankConfig();

  const [tab, setTab] = useState(() =>
    initialContext?.mode === "tickets" ? "tickets" : "new",
  ); // "new" | "tickets" | "faq"

  const [plans, setPlans] = useState([]);
  const [tickets, setTickets] = useState([]);
  const [loadingTickets, setLoadingTickets] = useState(false);
  const [migrationMissing, setMigrationMissing] = useState(false);

  // New ticket form states
  const [category, setCategory] = useState(
    () => initialContext?.category || "payment_receipt",
  );
  const [selectedPlanId, setSelectedPlanId] = useState(
    () => initialContext?.plan?.id || "",
  );
  const [expectedAmount, setExpectedAmount] = useState(() =>
    initialContext?.expectedAmount != null
      ? String(initialContext.expectedAmount)
      : initialContext?.plan?.price
        ? String(initialContext.plan.price)
        : "",
  );
  const [messageBody, setMessageBody] = useState("");
  const [preparedFiles, setPreparedFiles] = useState([]);
  const [preparingFile, setPreparingFile] = useState(false);
  const [dragActive, setDragActive] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState(null);

  // Zero-Wait QPay Auto-Reconcile banner states
  const [autoReconciling, setAutoReconciling] = useState(false);
  const [autoReconciledBanner, setAutoReconciledBanner] = useState(null);

  // Active ticket chat states
  const [activeTicketId, setActiveTicketId] = useState(
    () => initialContext?.ticketId || null,
  );
  const [messages, setMessages] = useState([]);
  const [loadingMessages, setLoadingMessages] = useState(false);
  const [replyText, setReplyText] = useState("");
  const [replyFiles, setReplyFiles] = useState([]);
  const [sendingReply, setSendingReply] = useState(false);
  const [zoomImage, setZoomImage] = useState(null);

  const fileInputRef = useRef(null);
  const replyFileInputRef = useRef(null);
  const chatEndRef = useRef(null);
  const initialJumpDoneRef = useRef(false);
  const refreshProfileRef = useRef(refreshProfile);
  refreshProfileRef.current = refreshProfile;

  const activeTicket =
    tickets.find((t) => t.id === activeTicketId) || null;
  const catMeta = getSupportCategoryMeta(category);

  // Load pricing plans
  useEffect(() => {
    let active = true;
    fetchPricingPlans().then((list) => {
      if (!active) return;
      const filtered = hentaiOnly
        ? list.filter((p) => isSecretPlan(p))
        : list;
      setPlans(filtered);
      if (!selectedPlanId && filtered.length > 0) {
        const pref =
          initialContext?.plan ||
          filtered.find((p) => p.is_recommended) ||
          filtered[0];
        if (pref) {
          setSelectedPlanId(String(pref.id));
          if (!expectedAmount && pref.price) {
            setExpectedAmount(String(pref.price));
          }
        }
      }
    });
    return () => {
      active = false;
    };
  }, [hentaiOnly]);

  // Load user's tickets
  const reloadTickets = useCallback(async () => {
    if (!user?.id) {
      setTickets([]);
      return;
    }
    setLoadingTickets(true);
    try {
      const res = await fetchUserSupportTickets(user.id);
      setTickets(res.tickets);
      setMigrationMissing(Boolean(res.migrationMissing));

      if (!initialJumpDoneRef.current) {
        initialJumpDoneRef.current = true;
        // If opened generically (not from a specific VipModal plan checkout) and user has unread or active ticket, jump to conversation
        if (!initialContext?.plan && !initialContext?.forceNew) {
          const unreadOrOpen = res.tickets.find(
            (t) =>
              (Number(t.unread_by_user) || 0) > 0 ||
              t.status === "awaiting_user" ||
              t.status === "open" ||
              t.status === "in_review",
          );
          if (unreadOrOpen) {
            setActiveTicketId(unreadOrOpen.id);
            setTab("tickets");
          }
        }
      }
    } finally {
      setLoadingTickets(false);
    }
  }, [user?.id, initialContext]);

  useEffect(() => {
    reloadTickets();
  }, [reloadTickets]);

  // Smart Zero-Wait QPay Auto-Reconcile when user opens payment inquiry / receipt modal
  useEffect(() => {
    if (!user?.id || !catMeta.isPayment) return;
    let cancelled = false;
    setAutoReconciling(true);
    checkQpayPayment({
      paymentId: initialContext?.relatedPaymentId || undefined,
      qpayInvoiceId: initialContext?.qpayInvoiceId || undefined,
      reconcilePending: true,
    })
      .then(async (res) => {
        if (cancelled) return;
        if (res?.ok && res.paid) {
          await refreshProfile();
          const tierLabel = res.isSecret ? "Secret (18+)" : "VIP";
          const msg = `🎉 Таны хүлээгдэж байсан QPay төлбөр баталгаажиж ${tierLabel} эрх шууд идэвхжлээ! Хүсэлт илгээх шаардлагагүй боллоо.`;
          setAutoReconciledBanner(msg);
          onToast?.(`🎉 ${tierLabel} эрх амжилттай идэвхжлээ!`);
        }
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setAutoReconciling(false);
      });

    return () => {
      cancelled = true;
    };
  }, [user?.id, catMeta.isPayment]);

  // Load messages & subscribe to Realtime for active ticket
  useEffect(() => {
    if (!activeTicketId || !user?.id) {
      setMessages([]);
      return;
    }
    let mounted = true;
    setLoadingMessages(true);
    fetchSupportMessages(activeTicketId)
      .then((rows) => {
        if (mounted) setMessages(rows);
      })
      .finally(() => {
        if (mounted) setLoadingMessages(false);
      });

    markSupportTicketRead(activeTicketId, "user");
    setTickets((prev) =>
      prev.map((t) =>
        t.id === activeTicketId ? { ...t, unread_by_user: 0 } : t,
      ),
    );

    const sb = getSupabase();
    if (!sb) {
      return () => {
        mounted = false;
      };
    }
    const cleanupRealtime = subscribeSupportRealtime(
      sb,
      `support-thread-${activeTicketId}`,
      [
        {
          config: {
            event: "INSERT",
            schema: "public",
            table: "streambert_support_messages",
            filter: `ticket_id=eq.${activeTicketId}`,
          },
          handler: (payload) => {
            const nextMsg = payload.new;
            if (!nextMsg || nextMsg.is_internal_note) return;
            setMessages((prev) =>
              prev.some((m) => m.id === nextMsg.id) ? prev : [...prev, nextMsg],
            );
            if (nextMsg.sender_role !== "user") {
              markSupportTicketRead(activeTicketId, "user");
            }
          },
        },
        {
          config: {
            event: "UPDATE",
            schema: "public",
            table: "streambert_support_tickets",
            filter: `id=eq.${activeTicketId}`,
          },
          handler: async (payload) => {
            const updated = payload.new;
            if (!updated) return;
            setTickets((prev) =>
              prev.map((t) => (t.id === updated.id ? { ...t, ...updated } : t)),
            );
            if (updated.granted_vip) {
              await refreshProfileRef.current?.();
            }
          },
        },
      ],
    );

    return () => {
      mounted = false;
      cleanupRealtime();
    };
  }, [activeTicketId, user?.id]);

  useEffect(() => {
    if (tab === "tickets" && activeTicketId) {
      chatEndRef.current?.scrollIntoView?.({ behavior: "smooth" });
    }
  }, [messages.length, tab, activeTicketId]);

  const handleAddFiles = useCallback(
    async (rawFileList, target = "new") => {
      const list = Array.from(rawFileList || []).filter(Boolean);
      if (list.length === 0) return;
      setFormError(null);
      setPreparingFile(true);
      try {
        const nextPrepared = [];
        for (const f of list.slice(0, 3)) {
          const prep = await prepareReceiptAttachment(f);
          nextPrepared.push(prep);
        }
        if (target === "reply") {
          setReplyFiles((prev) => [...prev, ...nextPrepared].slice(0, 3));
        } else {
          setPreparedFiles((prev) => [...prev, ...nextPrepared].slice(0, 3));
        }
      } catch (err) {
        setFormError(err?.message || "Баримт боловсруулахад алдаа гарлаа.");
      } finally {
        setPreparingFile(false);
      }
    },
    [],
  );

  // Support Ctrl+V screenshot paste anywhere in SupportModal
  useEffect(() => {
    const onPaste = (e) => {
      const items = Array.from(e.clipboardData?.items || []);
      const imgFiles = items
        .filter((it) => it.kind === "file" && it.type.startsWith("image/"))
        .map((it) => it.getAsFile())
        .filter(Boolean);
      if (imgFiles.length === 0) return;
      e.preventDefault();
      if (tab === "tickets" && activeTicketId) {
        handleAddFiles(imgFiles, "reply");
      } else if (tab === "new") {
        handleAddFiles(imgFiles, "new");
      }
    };
    window.addEventListener("paste", onPaste);
    return () => window.removeEventListener("paste", onPaste);
  }, [tab, activeTicketId, handleAddFiles]);

  const selectedPlanObj =
    plans.find((p) => String(p.id) === String(selectedPlanId)) ||
    initialContext?.plan ||
    null;

  const handleCreateTicket = async (e) => {
    e.preventDefault();
    if (!user) {
      onClose?.();
      onOpenAuth?.("login");
      return;
    }
    setFormError(null);
    setSubmitting(true);
    try {
      const res = await createSupportTicketWithMessage({
        user,
        profile,
        category,
        requestedTier:
          hentaiOnly || isSecretPlan(selectedPlanObj) ? "secret" : "vip",
        plan: catMeta.isPayment ? selectedPlanObj : null,
        expectedAmount: catMeta.isPayment ? Number(expectedAmount) || null : null,
        promoCode: initialContext?.promoCode || "",
        paymentMethod:
          initialContext?.paymentMethod ||
          (category === "payment_inquiry" ? "qpay" : "bank_transfer"),
        relatedPaymentId: initialContext?.relatedPaymentId || null,
        qpayInvoiceId: initialContext?.qpayInvoiceId || "",
        messageBody,
        preparedFiles,
        expectedBankAccount: bankCfg.accountNumber,
      });

      if (!res.ok) {
        if (res.migrationMissing) setMigrationMissing(true);
        setFormError(res.error);
        return;
      }

      setPreparedFiles([]);
      setMessageBody("");
      await reloadTickets();
      setActiveTicketId(res.ticket.id);
      setTab("tickets");
      onToast?.(
        `✓ Хүсэлт ${formatTicketCode(res.ticket.ticket_no)} амжилттай илгээгдлээ! Админ удахгүй шалгана.`,
      );
    } catch (err) {
      setFormError(err?.message || "Хүсэлт илгээхэд алдаа гарлаа.");
    } finally {
      setSubmitting(false);
    }
  };

  const handleSendReply = async (e) => {
    e?.preventDefault?.();
    if (!activeTicket || !user || sendingReply) return;
    if (!replyText.trim() && replyFiles.length === 0) return;

    setSendingReply(true);
    setFormError(null);
    try {
      const res = await sendSupportReply({
        ticket: activeTicket,
        senderUser: user,
        senderProfile: profile,
        senderRole: "user",
        body: replyText,
        preparedFiles: replyFiles,
        expectedBankAccount: bankCfg.accountNumber,
      });
      if (!res.ok) {
        setFormError(res.error);
        return;
      }
      setReplyText("");
      setReplyFiles([]);
      setMessages((prev) =>
        prev.some((m) => m.id === res.message.id)
          ? prev
          : [...prev, res.message],
      );
      reloadTickets();
    } finally {
      setSendingReply(false);
    }
  };

  const unreadTotal = tickets.reduce(
    (sum, t) => sum + (Number(t.unread_by_user) || 0),
    0,
  );
  const accentColor = hentaiOnly ? "#fb7185" : "var(--gold)";

  return (
    <div className="kat-modal-backdrop" onClick={onClose}>
      <div
        className="kat-vip-modal"
        style={{ maxWidth: 920, width: "95vw" }}
        onClick={(e) => e.stopPropagation()}
      >
        <button
          className="kat-modal-close"
          onClick={onClose}
          aria-label="Хаах"
        >
          ×
        </button>

        {/* Header */}
        <div style={{ textAlign: "center", marginBottom: 18 }}>
          <div
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: 8,
              background: hentaiOnly
                ? "rgba(244, 63, 94, 0.16)"
                : "rgba(245, 197, 24, 0.14)",
              border: hentaiOnly
                ? "1px solid rgba(244, 63, 94, 0.45)"
                : "1px solid rgba(245, 197, 24, 0.38)",
              color: accentColor,
              padding: "5px 14px",
              borderRadius: 999,
              fontSize: 12,
              fontWeight: 700,
              letterSpacing: 0.6,
              marginBottom: 8,
            }}
          >
            <span>🎧</span> UZVERSE SUPPORT & PAYMENT DESK
          </div>
          <h2
            style={{
              fontFamily: "var(--font-display)",
              fontSize: 32,
              letterSpacing: 1,
              color: "#fff",
              margin: 0,
            }}
          >
            ТУСЛАМЖ & ТӨЛБӨРИЙН БАРИМТ ШАЛГУУЛАХ
          </h2>
          <p
            style={{
              color: "var(--text2)",
              fontSize: 13,
              marginTop: 4,
              maxWidth: 560,
              marginInline: "auto",
            }}
          >
            Дансны шилжүүлгийн баримтаа илгээх эсвэл төлбөр төлөгдсөн ч эрх
            нээгдээгүй бол админтай шууд холбогдож шийдвэрлүүлнэ үү.
          </p>
        </div>

        {/* Auto-reconciled celebratory banner */}
        {autoReconciledBanner && (
          <div
            style={{
              background: "rgba(62, 207, 142, 0.15)",
              border: "1px solid rgba(62, 207, 142, 0.5)",
              borderRadius: 12,
              padding: "12px 16px",
              marginBottom: 16,
              color: "#3ecf8e",
              fontSize: 13.5,
              fontWeight: 700,
              textAlign: "center",
            }}
          >
            {autoReconciledBanner}
          </div>
        )}

        {/* Top Switcher Tabs */}
        <div
          style={{
            display: "flex",
            justifyContent: "center",
            gap: 8,
            marginBottom: 18,
            flexWrap: "wrap",
          }}
        >
          {[
            { id: "new", label: "📤 Баримт / Хүсэлт илгээх" },
            {
              id: "tickets",
              label: `💬 Миний хүсэлтүүд (${tickets.length})`,
              badge: unreadTotal,
            },
            { id: "faq", label: "❓ Түгээмэл асуулт" },
          ].map((t) => {
            const active = tab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => setTab(t.id)}
                style={{
                  padding: "8px 16px",
                  borderRadius: 999,
                  fontSize: 12.5,
                  fontWeight: 700,
                  cursor: "pointer",
                  border: active
                    ? `1px solid ${accentColor}`
                    : "1px solid var(--border)",
                  background: active
                    ? hentaiOnly
                      ? "rgba(244, 63, 94, 0.18)"
                      : "rgba(245, 197, 24, 0.16)"
                    : "var(--surface2)",
                  color: active ? accentColor : "var(--text2)",
                  display: "inline-flex",
                  alignItems: "center",
                  gap: 7,
                }}
              >
                <span>{t.label}</span>
                {t.badge > 0 && (
                  <span
                    style={{
                      background: "#e50914",
                      color: "#fff",
                      borderRadius: 999,
                      padding: "1px 7px",
                      fontSize: 11,
                      fontWeight: 800,
                    }}
                  >
                    {t.badge}
                  </span>
                )}
              </button>
            );
          })}
        </div>

        {/* Logged-out prompt */}
        {!user && tab !== "faq" ? (
          <div
            style={{
              background: "var(--surface2)",
              border: "1px solid var(--border)",
              borderRadius: 14,
              padding: "32px 24px",
              textAlign: "center",
            }}
          >
            <div style={{ fontSize: 38, marginBottom: 10 }}>🔐</div>
            <h3 style={{ fontSize: 18, color: "#fff", marginBottom: 8 }}>
              Төлбөрийн баримт илгээхийн тулд нэвтэрнэ үү
            </h3>
            <p
              style={{
                fontSize: 13.5,
                color: "var(--text2)",
                maxWidth: 440,
                margin: "0 auto 18px",
                lineHeight: 1.5,
              }}
            >
              Таны илгээсэн баримтыг аккаунттай тань шууд холбож VIP / Secret
              эрхийг автоматаар идэвхжүүлэхийн тулд нэвтэрсэн байх шаардлагатай.
            </p>
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => {
                onClose?.();
                onOpenAuth?.("login");
              }}
              style={{ padding: "10px 22px", fontSize: 14, fontWeight: 700 }}
            >
              Нэвтрэх / Бүртгүүлэх
            </button>
          </div>
        ) : tab === "new" ? (
          <form
            onSubmit={handleCreateTicket}
            style={{
              background: "var(--surface2)",
              border: "1px solid var(--border)",
              borderRadius: 14,
              padding: "20px 22px",
              display: "flex",
              flexDirection: "column",
              gap: 16,
            }}
          >
            {autoReconciling && (
              <div
                style={{
                  fontSize: 12,
                  color: "var(--text3)",
                  display: "flex",
                  alignItems: "center",
                  gap: 8,
                }}
              >
                <span>⚡</span> Хүлээгдэж буй QPay төлбөр байгаа эсэхийг автоматаар
                шалгаж байна…
              </div>
            )}

            {/* Category Cards */}
            <div>
              <div
                style={{
                  fontSize: 12.5,
                  fontWeight: 700,
                  color: "var(--text2)",
                  marginBottom: 8,
                }}
              >
                1. Хүсэлтийн төрлөө сонгоно уу:
              </div>
              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: "repeat(auto-fit, minmax(165px, 1fr))",
                  gap: 8,
                }}
              >
                {SUPPORT_CATEGORIES.map((c) => {
                  const active = category === c.id;
                  return (
                    <button
                      key={c.id}
                      type="button"
                      onClick={() => {
                        setCategory(c.id);
                        setFormError(null);
                      }}
                      style={{
                        textAlign: "left",
                        padding: "11px 12px",
                        borderRadius: 10,
                        cursor: "pointer",
                        border: active
                          ? `1px solid ${accentColor}`
                          : "1px solid var(--border)",
                        background: active
                          ? hentaiOnly
                            ? "rgba(244, 63, 94, 0.15)"
                            : "rgba(245, 197, 24, 0.13)"
                          : "var(--surface)",
                        color: "#fff",
                        transition: "all 0.15s",
                      }}
                    >
                      <div
                        style={{
                          fontSize: 13,
                          fontWeight: 700,
                          color: active ? accentColor : "#fff",
                          display: "flex",
                          alignItems: "center",
                          gap: 6,
                        }}
                      >
                        <span>{c.icon}</span>
                        <span>{c.shortLabel}</span>
                      </div>
                      <div
                        style={{
                          fontSize: 11.5,
                          color: "var(--text3)",
                          marginTop: 4,
                          lineHeight: 1.35,
                        }}
                      >
                        {c.desc}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Payment plan & amount row */}
            {catMeta.isPayment && (
              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: "repeat(auto-fit, minmax(210px, 1fr))",
                  gap: 12,
                  background: "var(--surface)",
                  border: "1px solid var(--border)",
                  borderRadius: 10,
                  padding: "14px 16px",
                }}
              >
                <div>
                  <label
                    style={{
                      display: "block",
                      fontSize: 12,
                      color: "var(--text3)",
                      marginBottom: 5,
                    }}
                  >
                    Авахыг хүссэн багц:
                  </label>
                  <select
                    className="kat-auth-input"
                    style={{ width: "100%" }}
                    value={selectedPlanId}
                    onChange={(e) => {
                      const nextId = e.target.value;
                      setSelectedPlanId(nextId);
                      const found = plans.find(
                        (p) => String(p.id) === String(nextId),
                      );
                      if (found?.price) {
                        setExpectedAmount(String(found.price));
                      }
                    }}
                  >
                    {plans.map((p) => (
                      <option key={p.id} value={p.id}>
                        {isSecretPlan(p) ? "🔥 " : "👑 "}
                        {p.title} — {Number(p.price).toLocaleString()}₮
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label
                    style={{
                      display: "block",
                      fontSize: 12,
                      color: "var(--text3)",
                      marginBottom: 5,
                    }}
                  >
                    Шилжүүлсэн мөнгөн дүн (₮):
                  </label>
                  <input
                    type="number"
                    min={0}
                    className="kat-auth-input"
                    style={{ width: "100%" }}
                    placeholder="Ж: 15000"
                    value={expectedAmount}
                    onChange={(e) => setExpectedAmount(e.target.value)}
                  />
                </div>

                <div
                  style={{
                    fontSize: 12,
                    color: "var(--text2)",
                    display: "flex",
                    flexDirection: "column",
                    justifyContent: "center",
                    gap: 3,
                  }}
                >
                  <div>
                    Таны ID:{" "}
                    <strong style={{ color: accentColor }}>
                      {profile?.unique_id || user?.email}
                    </strong>
                  </div>
                  <div style={{ color: "var(--text3)", fontSize: 11.5 }}>
                    Шалгах данс: {bankCfg.bankName} · {bankCfg.accountNumber}
                  </div>
                </div>
              </div>
            )}

            {/* Receipt Dropzone */}
            <div>
              <div
                style={{
                  fontSize: 12.5,
                  fontWeight: 700,
                  color: "var(--text2)",
                  marginBottom: 8,
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  flexWrap: "wrap",
                  gap: 6,
                }}
              >
                <span>
                  2. Төлбөрийн баримт / Зураг хавсаргах{" "}
                  {catMeta.requiresReceipt ? (
                    <span style={{ color: "#fb7185" }}>*</span>
                  ) : (
                    <span style={{ color: "var(--text3)", fontWeight: 400 }}>
                      (заавал биш)
                    </span>
                  )}
                </span>
                <span style={{ fontSize: 11.5, color: "var(--text3)" }}>
                  💡 Скрийншот хийгээд <strong>Ctrl + V</strong> дарж шууд буулгаж
                  болно
                </span>
              </div>

              <input
                ref={fileInputRef}
                type="file"
                accept="image/jpeg,image/png,image/webp,application/pdf"
                multiple
                style={{ display: "none" }}
                onChange={(e) => {
                  handleAddFiles(e.target.files, "new");
                  e.target.value = "";
                }}
              />

              <div
                onClick={() => fileInputRef.current?.click()}
                onDragOver={(e) => {
                  e.preventDefault();
                  setDragActive(true);
                }}
                onDragLeave={() => setDragActive(false)}
                onDrop={(e) => {
                  e.preventDefault();
                  setDragActive(false);
                  handleAddFiles(e.dataTransfer?.files, "new");
                }}
                style={{
                  border: dragActive
                    ? `2px dashed ${accentColor}`
                    : "1.5px dashed rgba(255,255,255,0.22)",
                  background: dragActive
                    ? "rgba(245, 197, 24, 0.08)"
                    : "var(--surface)",
                  borderRadius: 12,
                  padding: "18px 16px",
                  textAlign: "center",
                  cursor: "pointer",
                  transition: "all 0.15s",
                }}
              >
                <div style={{ fontSize: 26, marginBottom: 4 }}>
                  {preparingFile ? "⏳" : "📤"}
                </div>
                <div style={{ fontSize: 13.5, fontWeight: 700, color: "#fff" }}>
                  {preparingFile
                    ? "Баримтыг шахаж бэлтгэж байна…"
                    : "Энд дарж баримтын зураг сонгох эсвэл чирч оруулна уу"}
                </div>
                <div
                  style={{
                    fontSize: 11.5,
                    color: "var(--text3)",
                    marginTop: 4,
                  }}
                >
                  JPG, PNG, WebP эсвэл PDF (Нууцлагдсан хадгалалт · Зөвхөн админ
                  харна)
                </div>
              </div>

              {preparedFiles.length > 0 && (
                <div
                  style={{
                    display: "flex",
                    gap: 10,
                    flexWrap: "wrap",
                    marginTop: 10,
                  }}
                >
                  {preparedFiles.map((pf) => (
                    <div
                      key={pf.id}
                      style={{
                        display: "flex",
                        alignItems: "center",
                        gap: 10,
                        background: "var(--surface)",
                        border: "1px solid rgba(62, 207, 142, 0.45)",
                        borderRadius: 10,
                        padding: "8px 10px",
                      }}
                    >
                      {pf.previewUrl ? (
                        <img
                          src={pf.previewUrl}
                          alt={pf.fileName}
                          style={{
                            width: 46,
                            height: 46,
                            objectFit: "cover",
                            borderRadius: 7,
                          }}
                        />
                      ) : (
                        <span style={{ fontSize: 24 }}>📄</span>
                      )}
                      <div style={{ fontSize: 12 }}>
                        <div
                          style={{
                            fontWeight: 700,
                            color: "#fff",
                            maxWidth: 160,
                            overflow: "hidden",
                            textOverflow: "ellipsis",
                            whiteSpace: "nowrap",
                          }}
                        >
                          {pf.fileName}
                        </div>
                        <div style={{ color: "#3ecf8e", fontSize: 11 }}>
                          ✓ {Math.max(1, Math.round(pf.compressedSize / 1024))} KB
                          · Бэлэн
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() =>
                          setPreparedFiles((prev) =>
                            prev.filter((x) => x.id !== pf.id),
                          )
                        }
                        style={{
                          background: "rgba(255,255,255,0.08)",
                          border: "none",
                          color: "#ff6b6b",
                          borderRadius: 6,
                          width: 24,
                          height: 24,
                          cursor: "pointer",
                          fontWeight: 700,
                        }}
                        title="Устгах"
                      >
                        ×
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Description textarea */}
            <div>
              <label
                style={{
                  display: "block",
                  fontSize: 12.5,
                  fontWeight: 700,
                  color: "var(--text2)",
                  marginBottom: 6,
                }}
              >
                3. Тайлбар / Мессеж:
              </label>
              <textarea
                className="kat-auth-input"
                rows={3}
                style={{ width: "100%", resize: "vertical", fontFamily: "inherit" }}
                placeholder={
                  catMeta.isPayment
                    ? "Нэмэлт мэдээлэл (Жишээ нь: Хаан банкнаас 21:30 цагт шилжүүлсэн, утга дээр ID бичихээ мартсан г.м)…"
                    : "Асуудал эсвэл хүсэлтээ дэлгэрэнгүй бичнэ үү…"
                }
                value={messageBody}
                onChange={(e) => setMessageBody(e.target.value)}
              />
            </div>

            {formError && (
              <div className="kat-auth-error" style={{ margin: 0 }}>
                ⚠️ {formError}
              </div>
            )}

            <div
              style={{
                display: "flex",
                justifyContent: "flex-end",
                gap: 10,
                flexWrap: "wrap",
              }}
            >
              <button
                type="button"
                className="btn btn-secondary"
                onClick={onClose}
              >
                Болих
              </button>
              <button
                type="submit"
                className="btn btn-primary"
                disabled={submitting || preparingFile}
                style={{
                  background: hentaiOnly
                    ? "linear-gradient(135deg, #f43f5e, #be123c)"
                    : "linear-gradient(135deg, #f5c518, #ff8c00)",
                  color: hentaiOnly ? "#fff" : "#111",
                  fontWeight: 800,
                  border: "none",
                  padding: "11px 22px",
                }}
              >
                {submitting
                  ? "Илгээж байна…"
                  : catMeta.isPayment
                    ? "📤 Баримт илгээж админаар шалгуулах"
                    : "📨 Хүсэлт илгээх"}
              </button>
            </div>
          </form>
        ) : tab === "tickets" ? (
          <div
            style={{
              background: "var(--surface2)",
              border: "1px solid var(--border)",
              borderRadius: 14,
              minHeight: 420,
              display: "grid",
              gridTemplateColumns:
                tickets.length > 0 ? "minmax(220px, 270px) 1fr" : "1fr",
              overflow: "hidden",
            }}
            className="kat-support-split"
          >
            {loadingTickets && tickets.length === 0 ? (
              <div
                style={{
                  padding: 40,
                  textAlign: "center",
                  color: "var(--text3)",
                }}
              >
                Хүсэлтүүдийг ачааллаж байна…
              </div>
            ) : migrationMissing ? (
              <div
                style={{
                  padding: 36,
                  textAlign: "center",
                  color: "var(--text2)",
                  fontSize: 13.5,
                }}
              >
                ⚙️ Тусламжийн систем тохируулагдаж байна. Түр хүлээгээд дахин
                оролдоно уу.
              </div>
            ) : tickets.length === 0 ? (
              <div
                style={{
                  padding: "46px 24px",
                  textAlign: "center",
                }}
              >
                <div style={{ fontSize: 38, marginBottom: 8 }}>📭</div>
                <div
                  style={{ fontSize: 16, fontWeight: 700, color: "#fff", marginBottom: 6 }}
                >
                  Одоогоор илгээсэн хүсэлт алга байна
                </div>
                <div
                  style={{ fontSize: 13, color: "var(--text3)", marginBottom: 16 }}
                >
                  Та төлбөрийн баримт эсвэл асуултаа «Баримт / Хүсэлт илгээх»
                  хэсгээр явуулна уу.
                </div>
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={() => setTab("new")}
                >
                  📤 Шинэ баримт илгээх
                </button>
              </div>
            ) : (
              <>
                {/* Left Ticket List */}
                <div
                  style={{
                    borderRight: "1px solid var(--border)",
                    background: "var(--surface)",
                    maxHeight: 500,
                    overflowY: "auto",
                    display: "flex",
                    flexDirection: "column",
                  }}
                >
                  {tickets.map((t) => {
                    const st = getSupportStatusMeta(t.status);
                    const cm = getSupportCategoryMeta(t.category);
                    const selected = t.id === activeTicketId;
                    const unread = Number(t.unread_by_user) || 0;
                    return (
                      <button
                        key={t.id}
                        type="button"
                        onClick={() => setActiveTicketId(t.id)}
                        style={{
                          textAlign: "left",
                          padding: "12px 14px",
                          background: selected
                            ? "rgba(245, 197, 24, 0.1)"
                            : "transparent",
                          border: "none",
                          borderBottom: "1px solid var(--border)",
                          borderLeft: selected
                            ? `3px solid ${accentColor}`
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
                              color: accentColor,
                            }}
                          >
                            {cm.icon} {formatTicketCode(t.ticket_no)}
                          </span>
                          {unread > 0 ? (
                            <span
                              style={{
                                background: "#e50914",
                                color: "#fff",
                                fontSize: 10.5,
                                fontWeight: 800,
                                borderRadius: 999,
                                padding: "1px 7px",
                              }}
                            >
                              +{unread} шинэ
                            </span>
                          ) : (
                            <span
                              style={{
                                fontSize: 11,
                                color: st.color,
                                fontWeight: 700,
                              }}
                            >
                              {st.icon} {st.shortLabel}
                            </span>
                          )}
                        </div>
                        <div
                          style={{
                            fontSize: 12.5,
                            fontWeight: 700,
                            marginTop: 4,
                            overflow: "hidden",
                            textOverflow: "ellipsis",
                            whiteSpace: "nowrap",
                          }}
                        >
                          {t.plan_title || t.subject || cm.label}
                        </div>
                        <div
                          style={{
                            fontSize: 11.5,
                            color: "var(--text3)",
                            marginTop: 3,
                            overflow: "hidden",
                            textOverflow: "ellipsis",
                            whiteSpace: "nowrap",
                          }}
                        >
                          {t.last_message_preview || "Зурвас"}
                        </div>
                      </button>
                    );
                  })}
                </div>

                {/* Right Active Conversation */}
                {activeTicket ? (
                  <div
                    style={{
                      display: "flex",
                      flexDirection: "column",
                      maxHeight: 500,
                    }}
                  >
                    {/* Ticket Header & 3-Step Progress Bar */}
                    <div
                      style={{
                        padding: "12px 16px",
                        borderBottom: "1px solid var(--border)",
                        background: "rgba(255,255,255,0.02)",
                      }}
                    >
                      <div
                        style={{
                          display: "flex",
                          alignItems: "center",
                          justifyContent: "space-between",
                          flexWrap: "wrap",
                          gap: 8,
                        }}
                      >
                        <div>
                          <span
                            style={{
                              fontSize: 13.5,
                              fontWeight: 800,
                              color: "#fff",
                            }}
                          >
                            {formatTicketCode(activeTicket.ticket_no)} ·{" "}
                            {activeTicket.plan_title || activeTicket.subject}
                          </span>
                          {activeTicket.expected_amount > 0 && (
                            <span
                              style={{
                                marginLeft: 8,
                                fontSize: 12.5,
                                fontWeight: 700,
                                color: accentColor,
                              }}
                            >
                              ({Number(activeTicket.expected_amount).toLocaleString()}₮)
                            </span>
                          )}
                        </div>
                        {(() => {
                          const st = getSupportStatusMeta(activeTicket.status);
                          return (
                            <span
                              style={{
                                fontSize: 11.5,
                                fontWeight: 700,
                                color: st.color,
                                background: st.bg,
                                border: `1px solid ${st.border}`,
                                padding: "3px 10px",
                                borderRadius: 999,
                              }}
                            >
                              {st.icon} {st.label}
                            </span>
                          );
                        })()}
                      </div>

                      {/* Visual Progress Stepper */}
                      {(() => {
                        const step = getSupportStatusMeta(activeTicket.status).step;
                        const isRejected = activeTicket.status === "rejected";
                        return (
                          <div
                            style={{
                              display: "grid",
                              gridTemplateColumns: "repeat(3, 1fr)",
                              gap: 6,
                              marginTop: 10,
                            }}
                          >
                            {[
                              { n: 1, t: "1. Илгээгдсэн" },
                              { n: 2, t: "2. Админ шалгаж буй" },
                              {
                                n: 3,
                                t: isRejected
                                  ? "3. Тодруулга шаардлагатай"
                                  : activeTicket.granted_vip
                                    ? "3. Эрх нээгдсэн 🎉"
                                    : "3. Шийдвэрлэгдсэн",
                              },
                            ].map((s) => {
                              const reached = step >= s.n;
                              return (
                                <div
                                  key={s.n}
                                  style={{
                                    fontSize: 11,
                                    fontWeight: reached ? 700 : 500,
                                    color: reached
                                      ? s.n === 3 && isRejected
                                        ? "#fb7185"
                                        : s.n === 3
                                          ? "#3ecf8e"
                                          : accentColor
                                      : "var(--text3)",
                                    borderTop: `3px solid ${
                                      reached
                                        ? s.n === 3 && isRejected
                                          ? "#fb7185"
                                          : s.n === 3
                                            ? "#3ecf8e"
                                            : accentColor
                                        : "var(--border)"
                                    }`,
                                    paddingTop: 4,
                                  }}
                                >
                                  {s.t}
                                </div>
                              );
                            })}
                          </div>
                        );
                      })()}
                    </div>

                    {/* Messages Scroll Area */}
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
                            fontSize: 12.5,
                            color: "var(--text3)",
                            textAlign: "center",
                            padding: 20,
                          }}
                        >
                          Зурвасуудыг уншиж байна…
                        </div>
                      ) : (
                        messages.map((m) => {
                          const isMine = m.sender_role === "user";
                          const isSystem = m.sender_role === "system";
                          const atts = Array.isArray(m.attachments)
                            ? m.attachments
                            : [];

                          if (isSystem) {
                            return (
                              <div
                                key={m.id}
                                style={{
                                  background: "rgba(62, 207, 142, 0.14)",
                                  border: "1px solid rgba(62, 207, 142, 0.45)",
                                  borderRadius: 12,
                                  padding: "11px 14px",
                                  fontSize: 13,
                                  color: "#d1fae5",
                                  whiteSpace: "pre-wrap",
                                  lineHeight: 1.45,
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
                                alignSelf: isMine ? "flex-end" : "flex-start",
                                maxWidth: "82%",
                                display: "flex",
                                flexDirection: "column",
                                alignItems: isMine ? "flex-end" : "flex-start",
                                gap: 5,
                              }}
                            >
                              <div
                                style={{
                                  fontSize: 11,
                                  color: "var(--text3)",
                                  display: "flex",
                                  alignItems: "center",
                                  gap: 6,
                                }}
                              >
                                {!isMine && (
                                  <span
                                    style={{
                                      color: "#3ecf8e",
                                      fontWeight: 700,
                                    }}
                                  >
                                    🛡️ {m.sender_name || "UZVERSE Админ"}
                                  </span>
                                )}
                                <span>{formatMsgTime(m.created_at)}</span>
                              </div>

                              {m.body && (
                                <div
                                  style={{
                                    background: isMine
                                      ? hentaiOnly
                                        ? "rgba(244, 63, 94, 0.22)"
                                        : "rgba(245, 197, 24, 0.18)"
                                      : "var(--surface3)",
                                    border: isMine
                                      ? hentaiOnly
                                        ? "1px solid rgba(244, 63, 94, 0.45)"
                                        : "1px solid rgba(245, 197, 24, 0.4)"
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
                                  onZoom={setZoomImage}
                                />
                              ))}
                            </div>
                          );
                        })
                      )}
                      <div ref={chatEndRef} />
                    </div>

                    {/* Reply Composer */}
                    <form
                      onSubmit={handleSendReply}
                      style={{
                        borderTop: "1px solid var(--border)",
                        padding: "10px 14px",
                        background: "var(--surface)",
                        display: "flex",
                        flexDirection: "column",
                        gap: 8,
                      }}
                    >
                      {replyFiles.length > 0 && (
                        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                          {replyFiles.map((rf) => (
                            <span
                              key={rf.id}
                              style={{
                                display: "inline-flex",
                                alignItems: "center",
                                gap: 6,
                                background: "var(--surface2)",
                                border: "1px solid rgba(62, 207, 142, 0.4)",
                                borderRadius: 8,
                                padding: "4px 9px",
                                fontSize: 11.5,
                                color: "#3ecf8e",
                              }}
                            >
                              📎 {rf.fileName}
                              <button
                                type="button"
                                onClick={() =>
                                  setReplyFiles((prev) =>
                                    prev.filter((x) => x.id !== rf.id),
                                  )
                                }
                                style={{
                                  background: "none",
                                  border: "none",
                                  color: "#ff6b6b",
                                  cursor: "pointer",
                                  fontWeight: 700,
                                }}
                              >
                                ×
                              </button>
                            </span>
                          ))}
                        </div>
                      )}

                      <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
                        <input
                          ref={replyFileInputRef}
                          type="file"
                          accept="image/jpeg,image/png,image/webp,application/pdf"
                          style={{ display: "none" }}
                          onChange={(e) => {
                            handleAddFiles(e.target.files, "reply");
                            e.target.value = "";
                          }}
                        />
                        <button
                          type="button"
                          className="btn btn-secondary"
                          onClick={() => replyFileInputRef.current?.click()}
                          style={{ padding: "8px 11px", fontSize: 13 }}
                          title="Баримт / Зураг хавсаргах"
                        >
                          📎
                        </button>
                        <input
                          type="text"
                          className="kat-auth-input"
                          style={{ flex: 1 }}
                          placeholder="Админд хариу бичих эсвэл Ctrl+V дарж баримт буулгах…"
                          value={replyText}
                          onChange={(e) => setReplyText(e.target.value)}
                        />
                        <button
                          type="submit"
                          className="btn btn-primary"
                          disabled={
                            sendingReply ||
                            (!replyText.trim() && replyFiles.length === 0)
                          }
                          style={{ padding: "8px 16px", fontSize: 13, fontWeight: 700 }}
                        >
                          {sendingReply ? "…" : "Илгээх"}
                        </button>
                      </div>
                    </form>
                  </div>
                ) : (
                  <div
                    style={{
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "center",
                      color: "var(--text3)",
                      fontSize: 13.5,
                      padding: 24,
                    }}
                  >
                    Зүүн талаас хүсэлтээ сонгож харилцааг харна уу.
                  </div>
                )}
              </>
            )}
          </div>
        ) : (
          /* FAQ Tab */
          <div
            style={{
              display: "flex",
              flexDirection: "column",
              gap: 10,
            }}
          >
            {SUPPORT_FAQ_ITEMS.map((item, idx) => (
              <div
                key={idx}
                style={{
                  background: "var(--surface2)",
                  border: "1px solid var(--border)",
                  borderRadius: 12,
                  padding: "14px 18px",
                }}
              >
                <div
                  style={{
                    fontSize: 14,
                    fontWeight: 700,
                    color: "#fff",
                    marginBottom: 6,
                  }}
                >
                  ❓ {item.q}
                </div>
                <div
                  style={{
                    fontSize: 13,
                    color: "var(--text2)",
                    lineHeight: 1.5,
                  }}
                >
                  {item.a}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Fullscreen Receipt Lightbox */}
      {zoomImage && (
        <div
          onClick={() => setZoomImage(null)}
          style={{
            position: "fixed",
            inset: 0,
            zIndex: 12000,
            background: "rgba(0,0,0,0.9)",
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            justifyContent: "center",
            padding: 20,
          }}
        >
          <img
            src={zoomImage.url}
            alt={zoomImage.fileName}
            onClick={(e) => e.stopPropagation()}
            style={{
              maxWidth: "92vw",
              maxHeight: "84vh",
              borderRadius: 12,
              boxShadow: "0 18px 50px rgba(0,0,0,0.7)",
              objectFit: "contain",
            }}
          />
          <button
            type="button"
            className="btn btn-secondary"
            onClick={() => setZoomImage(null)}
            style={{ marginTop: 14 }}
          >
            ✕ Хаах
          </button>
        </div>
      )}
    </div>
  );
}
