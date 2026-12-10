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
  getReceiptSignedUrl,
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
  if (!iso) return { text: "—", color: "var(--text3)", urgent: false };
  const ms = Date.now() - new Date(iso).getTime();
  if (!Number.isFinite(ms) || ms < 0) {
    return { text: "Саяхан", color: "#3ecf8e", urgent: false };
  }
  const mins = Math.floor(ms / 60000);
  if (mins < 1) return { text: "Дөнгөж сая", color: "#3ecf8e", urgent: false };
  if (mins < 15) return { text: `${mins} мин`, color: "#3ecf8e", urgent: false };
  if (mins < 60) return { text: `${mins} мин`, color: "#f5c518", urgent: false };
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return { text: `${hrs} цаг`, color: "#fb7185", urgent: true };
  const days = Math.floor(hrs / 24);
  return { text: `${days} өдөр`, color: "#fb7185", urgent: true };
}

function formatDayDivider(iso) {
  if (!iso) return "";
  try {
    const dt = new Date(iso);
    const now = new Date();
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    const target = new Date(dt.getFullYear(), dt.getMonth(), dt.getDate()).getTime();
    const diffDays = Math.round((today - target) / 86400000);
    if (diffDays === 0) return "Өнөөдөр";
    if (diffDays === 1) return "Өчигдөр";
    return dt.toLocaleDateString("mn-MN", {
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    });
  } catch {
    return "";
  }
}

function getUserInitials(name, email) {
  const src = String(name || email || "U").trim();
  const parts = src.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) {
    return (parts[0][0] + parts[1][0]).toUpperCase();
  }
  return src.slice(0, 2).toUpperCase();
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
        level: "good",
      };
    case "likely_match":
      return {
        label: "🟢 Дүн болон данс таарсан",
        short: "🤖 Дүн✓",
        color: "#3ecf8e",
        bg: "rgba(62, 207, 142, 0.12)",
        border: "rgba(62, 207, 142, 0.35)",
        level: "good",
      };
    case "partial_match":
      return {
        label: "🟡 Зарим мэдээлэл дутуу (Гараар нягтална уу)",
        short: "🤖 Шалгах",
        color: "#f5c518",
        bg: "rgba(245, 197, 24, 0.14)",
        border: "rgba(245, 197, 24, 0.42)",
        level: "warn",
      };
    case "mismatch":
      return {
        label: "🔴 Данс эсвэл мөнгөн дүн зөрүүтэй!",
        short: "🤖 Зөрүүтэй",
        color: "#fb7185",
        bg: "rgba(251, 113, 133, 0.15)",
        border: "rgba(251, 113, 133, 0.45)",
        level: "danger",
      };
    case "not_a_receipt":
      return {
        label: "⚠️ Төлбөрийн баримтын зураг биш байна",
        short: "🤖 Баримт биш",
        color: "#fb923c",
        bg: "rgba(251, 146, 60, 0.15)",
        border: "rgba(251, 146, 60, 0.45)",
        level: "danger",
      };
    default:
      return null;
  }
}

const DAY_PRESETS = [7, 14, 30, 90, 365];

export default function AdminSupportTab({ onToast }) {
  const { user, profile } = useAuth();
  const bankCfg = getVipBankConfig();

  const [statusFilter, setStatusFilter] = useState("active");
  const [categoryFilter, setCategoryFilter] = useState("all");
  const [quickLens, setQuickLens] = useState("all"); // "all" | "ai_ready" | "duplicate" | "unread"
  const [searchQuery, setSearchQuery] = useState("");
  const [tickets, setTickets] = useState([]);
  const [loadingTickets, setLoadingTickets] = useState(true);
  const [migrationMissing, setMigrationMissing] = useState(false);

  const [selectedTicketId, setSelectedTicketId] = useState(null);
  const [messages, setMessages] = useState([]);
  const [loadingMessages, setLoadingMessages] = useState(false);

  // Mobile native master-detail & segmented detail tab states (CSS-gated <= 960px)
  const [mobileView, setMobileView] = useState("list"); // "list" | "detail"
  const [mobileDetailTab, setMobileDetailTab] = useState("verify"); // "verify" | "chat"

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
  const [copiedKey, setCopiedKey] = useState("");

  // Pro Lightbox inspector states
  const [inspectorImg, setInspectorImg] = useState(null);
  const [inspectorIndex, setInspectorIndex] = useState(0);
  const [zoomScale, setZoomScale] = useState(1);
  const [rotationDeg, setRotationDeg] = useState(0);

  const rootRef = useRef(null);
  const fileInputRef = useRef(null);
  const chatEndRef = useRef(null);
  const autoScannedTicketsRef = useRef(new Set());

  // Queue KPI insights computed from current fetched tickets
  const queueMetrics = useMemo(() => {
    let unreadCount = 0;
    let aiReadyCount = 0;
    let duplicateCount = 0;
    for (const t of tickets) {
      if ((Number(t.unread_by_admin) || 0) > 0) unreadCount += 1;
      const v = t.ai_verification?.verdict;
      if ((v === "verified_match" || v === "likely_match") && !t.granted_vip) {
        aiReadyCount += 1;
      }
      if (t.duplicate_warning?.isDuplicate) duplicateCount += 1;
    }
    return {
      total: tickets.length,
      unreadCount,
      aiReadyCount,
      duplicateCount,
    };
  }, [tickets]);

  const visibleTickets = useMemo(() => {
    if (quickLens === "ai_ready") {
      return tickets.filter((t) => {
        const v = t.ai_verification?.verdict;
        return (v === "verified_match" || v === "likely_match") && !t.granted_vip;
      });
    }
    if (quickLens === "duplicate") {
      return tickets.filter((t) => Boolean(t.duplicate_warning?.isDuplicate));
    }
    if (quickLens === "unread") {
      return tickets.filter((t) => (Number(t.unread_by_admin) || 0) > 0);
    }
    return tickets;
  }, [tickets, quickLens]);

  const selectedTicket = useMemo(
    () =>
      visibleTickets.find((t) => t.id === selectedTicketId) ||
      tickets.find((t) => t.id === selectedTicketId) ||
      null,
    [visibleTickets, tickets, selectedTicketId],
  );

  const selectedTicketIdx = useMemo(
    () => visibleTickets.findIndex((t) => t.id === selectedTicket?.id),
    [visibleTickets, selectedTicket?.id],
  );

  const handleCopyText = useCallback(
    async (text, key, label) => {
      if (!text) return;
      try {
        if (navigator?.clipboard?.writeText) {
          await navigator.clipboard.writeText(String(text));
        }
        setCopiedKey(key);
        onToast?.(`📋 ${label || "Хуулсан"}: ${text}`);
        setTimeout(() => {
          setCopiedKey((prev) => (prev === key ? "" : prev));
        }, 1600);
      } catch {
        onToast?.(`📋 ${text}`);
      }
    },
    [onToast],
  );

  const selectTicket = useCallback((ticket, { openMobileDetail = false } = {}) => {
    if (!ticket) return;
    setSelectedTicketId(ticket.id);
    if (openMobileDetail) {
      const catMeta = getSupportCategoryMeta(ticket.category);
      const isPay =
        catMeta.isPayment ||
        Boolean(ticket.expected_amount) ||
        Boolean(ticket.plan_title);
      setMobileDetailTab(isPay ? "verify" : "chat");
      setMobileView("detail");
      if (rootRef.current?.scrollIntoView) {
        try {
          rootRef.current.scrollIntoView({ behavior: "smooth", block: "start" });
        } catch {}
      }
    }
  }, []);

  const navigateRelativeTicket = useCallback(
    (delta) => {
      if (visibleTickets.length <= 1) return;
      const baseIdx = selectedTicketIdx >= 0 ? selectedTicketIdx : 0;
      const nextIdx = Math.max(
        0,
        Math.min(visibleTickets.length - 1, baseIdx + delta),
      );
      if (nextIdx !== baseIdx && visibleTickets[nextIdx]) {
        selectTicket(visibleTickets[nextIdx]);
      }
    },
    [visibleTickets, selectedTicketIdx, selectTicket],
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

  // Realtime ticket queue listener for Admin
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

  // Keyboard shortcuts (Esc closes Lightbox; J/K navigates queue when not typing)
  useEffect(() => {
    const onKeyDown = (e) => {
      if (e.key === "Escape" && inspectorImg) {
        e.preventDefault();
        setInspectorImg(null);
        return;
      }
      const tag = String(e.target?.tagName || "").toLowerCase();
      if (tag === "input" || tag === "textarea" || tag === "select") return;
      if (inspectorImg) return;
      if (e.key === "j" || e.key === "ArrowDown") {
        if (visibleTickets.length > 1) {
          e.preventDefault();
          navigateRelativeTicket(1);
        }
      } else if (e.key === "k" || e.key === "ArrowUp") {
        if (visibleTickets.length > 1) {
          e.preventDefault();
          navigateRelativeTicket(-1);
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [inspectorImg, visibleTickets.length, navigateRelativeTicket]);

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

  const openReceiptInLightbox = useCallback(
    async (attOrImg, idx = 0) => {
      setZoomScale(1);
      setRotationDeg(0);
      setInspectorIndex(idx);
      if (attOrImg?.url) {
        setInspectorImg({
          url: attOrImg.url,
          fileName: attOrImg.fileName || "Баримт",
        });
        return;
      }
      const target = attOrImg || allReceiptAttachments[idx];
      if (!target) return;
      const resolvedUrl =
        target.inline_data_url || (await getReceiptSignedUrl(target).catch(() => null));
      if (resolvedUrl) {
        setInspectorImg({
          url: resolvedUrl,
          fileName: target.file_name || "Баримт",
        });
      }
    },
    [allReceiptAttachments],
  );

  const stepLightboxAttachment = useCallback(
    async (delta) => {
      if (allReceiptAttachments.length <= 1) return;
      const nextIdx =
        (inspectorIndex + delta + allReceiptAttachments.length) %
        allReceiptAttachments.length;
      await openReceiptInLightbox(allReceiptAttachments[nextIdx], nextIdx);
    },
    [allReceiptAttachments, inspectorIndex, openReceiptInLightbox],
  );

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

  const handleAttachFile = useCallback(
    async (file) => {
      if (!file) return;
      try {
        const prep = await prepareReceiptAttachment(file);
        setReplyFiles((prev) => [...prev, prep].slice(0, 3));
      } catch (err) {
        onToast?.(`⚠️ ${err.message}`);
      }
    },
    [onToast],
  );

  const handleComposerPaste = useCallback(
    async (e) => {
      const items = Array.from(e.clipboardData?.items || []);
      const imgItem = items.find((i) => i.type?.startsWith("image/"));
      if (!imgItem) return;
      const file = imgItem.getAsFile();
      if (file) {
        e.preventDefault();
        await handleAttachFile(file);
        onToast?.("📎 Зураг хавсаргалаа");
      }
    },
    [handleAttachFile, onToast],
  );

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
      setInspectorImg(null);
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

  const handleQuickMacroToChat = useCallback((macro) => {
    setReplyBody(macro.text);
    setNextStatusAfterReply(macro.nextStatus || "");
    setIsInternalNote(false);
    setMobileDetailTab("chat");
  }, []);

  const tierFilteredPlans = plans.filter((p) =>
    grantTier === "secret" ? isSecretPlan(p) : !isSecretPlan(p),
  );

  const selectedAi = selectedTicket?.ai_verification || {};
  const selectedAiDet = selectedAi.detected || {};
  const selectedAiChecks = selectedAi.checks || {};
  const selectedAiBadge = getAiVerdictBadge(selectedAi.verdict);
  const selectedStatusMeta = selectedTicket
    ? getSupportStatusMeta(selectedTicket.status)
    : null;
  const selectedCatMeta = selectedTicket
    ? getSupportCategoryMeta(selectedTicket.category)
    : null;

  if (migrationMissing) {
    return (
      <div className="asup-migration-card">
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
    <div ref={rootRef} className="asup-shell">
      {/* ── TOP COMMAND & TRIAGE BAR ── */}
      <div className="asup-topbar">
        <div className="asup-status-scroll">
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
                className={`asup-filter-pill${active ? " active" : ""}`}
                onClick={() => {
                  setStatusFilter(f.id);
                  setQuickLens("all");
                  setMobileView("list");
                }}
              >
                <span>{f.label}</span>
                {active && (
                  <span className="asup-pill-count">{tickets.length}</span>
                )}
              </button>
            );
          })}
        </div>

        <div className="asup-controls-row">
          {/* Quick Smart Lens Badges */}
          <div className="asup-lens-strip">
            {queueMetrics.aiReadyCount > 0 && (
              <button
                type="button"
                className={`asup-lens-chip asup-lens-chip--good${quickLens === "ai_ready" ? " active" : ""}`}
                onClick={() =>
                  setQuickLens((prev) => (prev === "ai_ready" ? "all" : "ai_ready"))
                }
                title="AI баримт таарсан, шууд эрх нээхэд бэлэн хүсэлтүүд"
              >
                🤖 Бэлэн ({queueMetrics.aiReadyCount})
              </button>
            )}
            {queueMetrics.duplicateCount > 0 && (
              <button
                type="button"
                className={`asup-lens-chip asup-lens-chip--danger${quickLens === "duplicate" ? " active" : ""}`}
                onClick={() =>
                  setQuickLens((prev) =>
                    prev === "duplicate" ? "all" : "duplicate",
                  )
                }
                title="Давхардсан баримтын сэрэмжлүүлэгтэй хүсэлтүүд"
              >
                🚨 Давхардсан ({queueMetrics.duplicateCount})
              </button>
            )}
            {queueMetrics.unreadCount > 0 && (
              <button
                type="button"
                className={`asup-lens-chip asup-lens-chip--unread${quickLens === "unread" ? " active" : ""}`}
                onClick={() =>
                  setQuickLens((prev) => (prev === "unread" ? "all" : "unread"))
                }
                title="Шинэ уншаагүй мессежтэй хүсэлтүүд"
              >
                📩 Уншаагүй ({queueMetrics.unreadCount})
              </button>
            )}
          </div>

          <div className="asup-search-cluster">
            <select
              className="kat-auth-input asup-cat-select"
              value={categoryFilter}
              onChange={(e) => setCategoryFilter(e.target.value)}
              aria-label="Хүсэлтийн төрөл шүүх"
            >
              <option value="all">Бүх төрөл</option>
              <option value="payments">🧾 Төлбөр & Баримт</option>
              <option value="vip_issue">👑 Эрхийн асуудал</option>
              <option value="technical">🎬 Техникийн алдаа</option>
              <option value="other">💬 Бусад</option>
            </select>

            <div className="asup-search-wrap">
              <span className="asup-search-ico" aria-hidden="true">
                🔎
              </span>
              <input
                type="text"
                className="kat-auth-input asup-search-input"
                placeholder="Хайх: #UZ-1001, ID, И-мэйл…"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
              />
              {searchQuery && (
                <button
                  type="button"
                  className="asup-search-clear"
                  onClick={() => setSearchQuery("")}
                  aria-label="Хайлт цэвэрлэх"
                >
                  ✕
                </button>
              )}
            </div>

            <button
              type="button"
              className="btn btn-secondary asup-refresh-btn"
              onClick={loadTickets}
              disabled={loadingTickets}
              title="Жагсаалт шинэчлэх"
              aria-label="Жагсаалт шинэчлэх"
            >
              <span className={loadingTickets ? "asup-spin" : ""}>🔄</span>
            </button>
          </div>
        </div>
      </div>

      {/* ── MOBILE STICKY DETAIL NAVIGATION BAR (visible <= 960px when in detail) ── */}
      {selectedTicket && (
        <div
          className={`asup-mobile-detail-header${mobileView === "detail" ? " is-open" : ""}`}
        >
          <div className="asup-mobile-detail-top">
            <button
              type="button"
              className="asup-mobile-back-btn"
              onClick={() => setMobileView("list")}
            >
              <span>←</span>
              <span>Жагсаалт</span>
              {queueMetrics.unreadCount > 0 && (
                <span className="asup-mobile-unread-dot">
                  {queueMetrics.unreadCount}
                </span>
              )}
            </button>

            <div className="asup-mobile-detail-title">
              <div className="asup-mobile-code-row">
                <span className="asup-mobile-code">
                  {formatTicketCode(selectedTicket.ticket_no)}
                </span>
                {selectedTicket.expected_amount ? (
                  <span className="asup-mobile-amt">
                    {Number(selectedTicket.expected_amount).toLocaleString()}₮
                  </span>
                ) : null}
              </div>
              <div className="asup-mobile-sub">
                {selectedTicket.user_name || selectedTicket.user_email}
              </div>
            </div>

            <div className="asup-mobile-step-btns">
              <button
                type="button"
                className="asup-step-btn"
                disabled={selectedTicketIdx <= 0}
                onClick={() => navigateRelativeTicket(-1)}
                aria-label="Өмнөх хүсэлт"
              >
                ‹
              </button>
              <button
                type="button"
                className="asup-step-btn"
                disabled={
                  selectedTicketIdx < 0 ||
                  selectedTicketIdx >= visibleTickets.length - 1
                }
                onClick={() => navigateRelativeTicket(1)}
                aria-label="Дараагийн хүсэлт"
              >
                ›
              </button>
            </div>
          </div>

          <div className="asup-mobile-seg-tabs" role="tablist">
            <button
              type="button"
              role="tab"
              aria-selected={mobileDetailTab === "verify"}
              className={`asup-mobile-seg-btn${mobileDetailTab === "verify" ? " active" : ""}`}
              onClick={() => setMobileDetailTab("verify")}
            >
              <span>⚡ Шалгах & Эрх</span>
              {selectedTicket.duplicate_warning?.isDuplicate ? (
                <span className="asup-seg-dot asup-seg-dot--danger">!</span>
              ) : selectedAiBadge ? (
                <span
                  className="asup-seg-dot"
                  style={{ background: selectedAiBadge.color }}
                />
              ) : null}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mobileDetailTab === "chat"}
              className={`asup-mobile-seg-btn${mobileDetailTab === "chat" ? " active" : ""}`}
              onClick={() => setMobileDetailTab("chat")}
            >
              <span>💬 Чат</span>
              <span className="asup-seg-count">{messages.length}</span>
            </button>
          </div>
        </div>
      )}

      {/* ── 3-PANE COMMAND CENTER (Desktop) / MASTER-DETAIL (Mobile <= 960px) ── */}
      <div
        className="admin-support-3pane"
        data-mobile-view={mobileView}
        data-mobile-tab={mobileDetailTab}
      >
        {/* ── PANE 1: SMART QUEUE ── */}
        <aside className="asup-pane asup-pane-queue">
          <div className="asup-pane-header">
            <div className="asup-pane-header-title">
              <span>Хүсэлтийн дараалал</span>
              <span className="asup-queue-count-pill">
                {visibleTickets.length}
              </span>
            </div>
            <span className="asup-kbd-hint" title="J / K товчоор шилжих">
              J / K
            </span>
          </div>

          <div className="asup-queue-list">
            {loadingTickets && tickets.length === 0 ? (
              <div className="asup-empty-state">
                <div className="asup-empty-ico">⏳</div>
                <div>Хүсэлтүүдийг ачааллаж байна…</div>
              </div>
            ) : visibleTickets.length === 0 ? (
              <div className="asup-empty-state">
                <div className="asup-empty-ico">🎉</div>
                <div style={{ fontWeight: 700, color: "#fff" }}>
                  Энэ шүүлтүүрт хүсэлт алга байна
                </div>
                {quickLens !== "all" && (
                  <button
                    type="button"
                    className="btn btn-secondary"
                    style={{ marginTop: 10, fontSize: 12, padding: "6px 12px" }}
                    onClick={() => setQuickLens("all")}
                  >
                    Бүх хүсэлт харах
                  </button>
                )}
              </div>
            ) : (
              visibleTickets.map((t) => {
                const active = t.id === selectedTicket?.id;
                const cm = getSupportCategoryMeta(t.category);
                const st = getSupportStatusMeta(t.status);
                const unread = Number(t.unread_by_admin) || 0;
                const wait = formatWaitDuration(t.last_message_at || t.created_at);
                const aiBadge = getAiVerdictBadge(t.ai_verification?.verdict);
                const isDup = Boolean(t.duplicate_warning?.isDuplicate);
                const isSecret = t.requested_tier === "secret";

                return (
                  <button
                    key={t.id}
                    type="button"
                    className={`asup-ticket-card${active ? " active" : ""}${unread > 0 ? " unread" : ""}${isDup ? " is-dup" : ""}`}
                    onClick={() => selectTicket(t, { openMobileDetail: true })}
                  >
                    <div className="asup-ticket-top">
                      <div className="asup-ticket-avatar" data-secret={isSecret ? "1" : "0"}>
                        {getUserInitials(t.user_name, t.user_email)}
                        {unread > 0 && <span className="asup-avatar-unread-dot" />}
                      </div>

                      <div className="asup-ticket-main">
                        <div className="asup-ticket-code-line">
                          <span className="asup-ticket-code">
                            {cm.icon} {formatTicketCode(t.ticket_no)}
                          </span>
                          <span
                            className="asup-ticket-wait"
                            style={{
                              color:
                                t.status === "open" || t.status === "in_review"
                                  ? wait.color
                                  : "var(--text3)",
                            }}
                          >
                            {wait.text}
                          </span>
                        </div>

                        <div className="asup-ticket-user">
                          <span className="asup-ticket-username">
                            {t.user_name || t.user_email || "Хэрэглэгч"}
                          </span>
                          {t.user_unique_id && (
                            <span className="asup-ticket-uid">
                              #{t.user_unique_id}
                            </span>
                          )}
                        </div>
                      </div>

                      <span className="asup-ticket-chevron" aria-hidden="true">
                        ›
                      </span>
                    </div>

                    {(t.plan_title || t.expected_amount) && (
                      <div
                        className={`asup-ticket-plan-pill${isSecret ? " is-secret" : ""}`}
                      >
                        <span>
                          {isSecret ? "🔥" : "👑"} {t.plan_title || "Багц"}
                        </span>
                        {t.expected_amount ? (
                          <strong>
                            {Number(t.expected_amount).toLocaleString()}₮
                          </strong>
                        ) : null}
                      </div>
                    )}

                    <div className="asup-ticket-badges">
                      <span
                        className="asup-mini-badge"
                        style={{ color: st.color, background: st.bg }}
                      >
                        {st.adminLabel}
                      </span>
                      {unread > 0 && (
                        <span className="asup-mini-badge asup-mini-badge--unread">
                          +{unread}
                        </span>
                      )}
                      {isDup && (
                        <span className="asup-mini-badge asup-mini-badge--dup">
                          🚨 Давхардсан
                        </span>
                      )}
                      {aiBadge && (
                        <span
                          className="asup-mini-badge"
                          style={{
                            color: aiBadge.color,
                            background: aiBadge.bg,
                          }}
                        >
                          {aiBadge.short}
                        </span>
                      )}
                      {t.granted_vip && (
                        <span className="asup-mini-badge asup-mini-badge--granted">
                          ✓ Эрх нээсэн
                        </span>
                      )}
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </aside>

        {/* ── PANE 2: LIVE CONVERSATION & COMPACT EVIDENCE BAR ── */}
        <section className="asup-pane asup-pane-chat">
          {!selectedTicket ? (
            <div className="asup-empty-state asup-empty-state--full">
              <div className="asup-empty-ico">🎧</div>
              <div style={{ fontWeight: 700, color: "#fff", marginBottom: 4 }}>
                Хүсэлт сонгогдоогүй байна
              </div>
              <div>Зүүн талын жагсаалтаас шалгах хүсэлтээ сонгоно уу.</div>
            </div>
          ) : (
            <>
              {/* Thread Header */}
              <div className="asup-thread-header">
                <div className="asup-thread-identity">
                  <div className="asup-thread-title-row">
                    <span className="asup-thread-title">
                      {formatTicketCode(selectedTicket.ticket_no)} —{" "}
                      {selectedTicket.subject || selectedCatMeta?.label}
                    </span>
                    {selectedTicket.granted_vip && (
                      <span className="asup-granted-pill">✓ Эрх нээгдсэн</span>
                    )}
                  </div>

                  <div className="asup-thread-meta-chips">
                    {selectedTicket.user_unique_id && (
                      <button
                        type="button"
                        className="asup-copy-chip asup-copy-chip--gold"
                        onClick={() =>
                          handleCopyText(
                            selectedTicket.user_unique_id,
                            "uid",
                            "Unique ID",
                          )
                        }
                        title="Unique ID хуулах"
                      >
                        <span>ID: {selectedTicket.user_unique_id}</span>
                        <span>{copiedKey === "uid" ? "✓" : "📋"}</span>
                      </button>
                    )}
                    {selectedTicket.user_email && (
                      <button
                        type="button"
                        className="asup-copy-chip"
                        onClick={() =>
                          handleCopyText(
                            selectedTicket.user_email,
                            "email",
                            "И-мэйл",
                          )
                        }
                        title="И-мэйл хуулах"
                      >
                        <span>{selectedTicket.user_email}</span>
                        <span>{copiedKey === "email" ? "✓" : "📋"}</span>
                      </button>
                    )}
                  </div>
                </div>

                <div className="asup-thread-header-actions">
                  <div className="asup-desktop-step-group">
                    <button
                      type="button"
                      className="asup-step-btn"
                      disabled={selectedTicketIdx <= 0}
                      onClick={() => navigateRelativeTicket(-1)}
                      title="Өмнөх хүсэлт (K)"
                    >
                      ↑
                    </button>
                    <button
                      type="button"
                      className="asup-step-btn"
                      disabled={
                        selectedTicketIdx < 0 ||
                        selectedTicketIdx >= visibleTickets.length - 1
                      }
                      onClick={() => navigateRelativeTicket(1)}
                      title="Дараагийн хүсэлт (J)"
                    >
                      ↓
                    </button>
                  </div>

                  <select
                    className="kat-auth-input asup-status-select"
                    value={selectedTicket.status}
                    onChange={(e) => handleStatusChange(e.target.value)}
                    style={{
                      borderColor: selectedStatusMeta?.border,
                      color: "#fff",
                    }}
                    aria-label="Хүсэлтийн төлөв солих"
                  >
                    <option value="open">🟡 Шинэ хүсэлт</option>
                    <option value="in_review">🔵 Шалгаж буй</option>
                    <option value="awaiting_user">🟠 Хэрэглэгчээс хүлээж буй</option>
                    <option value="resolved">🟢 Шийдсэн</option>
                    <option value="rejected">🔴 Татгалзсан</option>
                    <option value="closed">⚪ Хаагдсан</option>
                  </select>
                </div>
              </div>

              {/* Compact Sleek Evidence Bar (replaces the giant empty yellow strip!) */}
              {allReceiptAttachments.length > 0 && (
                <div className="asup-evidence-bar">
                  <div className="asup-evidence-thumbs">
                    <span className="asup-evidence-label">
                      📎 Баримт ({allReceiptAttachments.length})
                    </span>
                    {allReceiptAttachments.map((att, idx) => (
                      <ReceiptAttachmentPreview
                        key={att.storage_path || idx}
                        attachment={att}
                        variant="chip"
                        onZoom={(img) => openReceiptInLightbox(img, idx)}
                      />
                    ))}
                  </div>

                  <div className="asup-evidence-actions">
                    {selectedAiBadge && (
                      <span
                        className="asup-evidence-verdict"
                        style={{
                          color: selectedAiBadge.color,
                          background: selectedAiBadge.bg,
                          borderColor: selectedAiBadge.border,
                        }}
                      >
                        {selectedAiBadge.short}
                      </span>
                    )}
                    <button
                      type="button"
                      className="asup-evidence-inspect-btn"
                      onClick={() =>
                        openReceiptInLightbox(allReceiptAttachments[0], 0)
                      }
                    >
                      🔍 Шалгах
                    </button>
                  </div>
                </div>
              )}

              {/* Mobile Shortcut Banner on Chat Tab to Jump Back to Quick Approve */}
              {!selectedTicket.granted_vip &&
                (selectedCatMeta?.isPayment || selectedTicket.expected_amount) && (
                  <button
                    type="button"
                    className="asup-mobile-chat-cta"
                    onClick={() => setMobileDetailTab("verify")}
                  >
                    <span>
                      ⚡{" "}
                      {selectedTicket.plan_title || "Төлбөрийн хүсэлт"}{" "}
                      {selectedTicket.expected_amount
                        ? `· ${Number(selectedTicket.expected_amount).toLocaleString()}₮`
                        : ""}
                    </span>
                    <strong>Шалгах & Эрх нээх →</strong>
                  </button>
                )}

              {/* Messages Thread */}
              <div className="asup-messages-scroll">
                {loadingMessages ? (
                  <div className="asup-empty-state">
                    Харилцааг ачааллаж байна…
                  </div>
                ) : messages.length === 0 ? (
                  <div className="asup-empty-state">
                    Мессеж байхгүй байна.
                  </div>
                ) : (
                  messages.map((m, idx) => {
                    const prevDay =
                      idx > 0
                        ? formatDayDivider(messages[idx - 1].created_at)
                        : "";
                    const curDay = formatDayDivider(m.created_at);
                    const showDayDivider = curDay && curDay !== prevDay;

                    const isAdminMsg = m.sender_role === "admin";
                    const isSystem = m.sender_role === "system";
                    const atts = Array.isArray(m.attachments) ? m.attachments : [];

                    return (
                      <div key={m.id} className="asup-msg-group">
                        {showDayDivider && (
                          <div className="asup-day-divider">
                            <span>{curDay}</span>
                          </div>
                        )}

                        {isSystem ? (
                          <div className="asup-system-card">{m.body}</div>
                        ) : (
                          <div
                            className={`asup-msg-row${isAdminMsg ? " is-admin" : " is-user"}`}
                          >
                            <div className="asup-msg-meta">
                              <strong>
                                {m.is_internal_note
                                  ? `🔒 Дотоод тэмдэглэл (${m.sender_name || "Админ"})`
                                  : isAdminMsg
                                    ? `🛡️ ${m.sender_name || "Админ"}`
                                    : `👤 ${m.sender_name || "Хэрэглэгч"}`}
                              </strong>
                              <span>·</span>
                              <span>
                                {new Date(m.created_at).toLocaleTimeString(
                                  "mn-MN",
                                  {
                                    hour: "2-digit",
                                    minute: "2-digit",
                                  },
                                )}
                              </span>
                            </div>

                            {m.body && (
                              <div
                                className={`asup-msg-bubble${
                                  m.is_internal_note
                                    ? " is-note"
                                    : isAdminMsg
                                      ? " is-admin"
                                      : " is-user"
                                }`}
                              >
                                {m.body}
                              </div>
                            )}

                            {atts.length > 0 && (
                              <div className="asup-msg-atts">
                                {atts.map((att, attIdx) => (
                                  <ReceiptAttachmentPreview
                                    key={att.storage_path || attIdx}
                                    attachment={att}
                                    onZoom={(img) => {
                                      const globalIdx =
                                        allReceiptAttachments.findIndex(
                                          (x) =>
                                            x === att ||
                                            (x.storage_path &&
                                              x.storage_path ===
                                                att.storage_path),
                                        );
                                      openReceiptInLightbox(
                                        img,
                                        globalIdx >= 0 ? globalIdx : 0,
                                      );
                                    }}
                                  />
                                ))}
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })
                )}
                <div ref={chatEndRef} />
              </div>

              {/* Canned Replies Macro Strip */}
              <div className="asup-macro-strip">
                {ADMIN_CANNED_REPLIES.map((macro) => (
                  <button
                    key={macro.id}
                    type="button"
                    className="asup-macro-chip"
                    onClick={() => {
                      setReplyBody(macro.text);
                      setNextStatusAfterReply(macro.nextStatus || "");
                      setIsInternalNote(false);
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
                className={`asup-composer${isInternalNote ? " is-note-mode" : ""}`}
              >
                <div className="asup-composer-top">
                  <div className="asup-composer-mode-seg">
                    <button
                      type="button"
                      className={`asup-mode-pill${!isInternalNote ? " active" : ""}`}
                      onClick={() => setIsInternalNote(false)}
                    >
                      💬 Хэрэглэгчид
                    </button>
                    <button
                      type="button"
                      className={`asup-mode-pill is-note${isInternalNote ? " active" : ""}`}
                      onClick={() => setIsInternalNote(true)}
                    >
                      🔒 Дотоод тэмдэглэл
                    </button>
                  </div>

                  {nextStatusAfterReply && !isInternalNote && (
                    <span className="asup-next-status-chip">
                      Төлөв →{" "}
                      <strong>
                        {getSupportStatusMeta(nextStatusAfterReply).adminLabel}
                      </strong>
                      <button
                        type="button"
                        onClick={() => setNextStatusAfterReply("")}
                        aria-label="Төлөв солихыг цуцлах"
                      >
                        ✕
                      </button>
                    </span>
                  )}
                </div>

                {/* Staged Attachment Previews (was previously invisible!) */}
                {replyFiles.length > 0 && (
                  <div className="asup-staged-files">
                    {replyFiles.map((rf, idx) => (
                      <div key={idx} className="asup-staged-chip">
                        {rf.previewUrl ? (
                          <img
                            src={rf.previewUrl}
                            alt={rf.fileName}
                            className="asup-staged-thumb"
                          />
                        ) : (
                          <span>📄</span>
                        )}
                        <span className="asup-staged-name">{rf.fileName}</span>
                        <button
                          type="button"
                          className="asup-staged-rm"
                          onClick={() =>
                            setReplyFiles((prev) =>
                              prev.filter((_, i) => i !== idx),
                            )
                          }
                          aria-label="Хавсралт устгах"
                        >
                          ✕
                        </button>
                      </div>
                    ))}
                  </div>
                )}

                <div className="asup-composer-row">
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept="image/jpeg,image/png,image/webp,application/pdf"
                    style={{ display: "none" }}
                    onChange={async (e) => {
                      const f = e.target.files?.[0];
                      e.target.value = "";
                      await handleAttachFile(f);
                    }}
                  />
                  <button
                    type="button"
                    className="btn btn-secondary asup-attach-btn"
                    onClick={() => fileInputRef.current?.click()}
                    title="Зураг эсвэл PDF хавсаргах (Ctrl+V дэмжинэ)"
                    aria-label="Зураг хавсаргах"
                  >
                    📎
                  </button>
                  <textarea
                    rows={2}
                    className="kat-auth-input asup-composer-input"
                    placeholder={
                      isInternalNote
                        ? "Зөвхөн админуудад харагдах тэмдэглэл бичих…"
                        : "Хариу бичих… (Зураг Ctrl+V хийж болно)"
                    }
                    value={replyBody}
                    onChange={(e) => setReplyBody(e.target.value)}
                    onPaste={handleComposerPaste}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && !e.shiftKey) {
                        e.preventDefault();
                        handleSendAdminMessage(e);
                      }
                    }}
                  />
                  <button
                    type="submit"
                    className={`btn btn-primary asup-send-btn${isInternalNote ? " is-note" : ""}`}
                    disabled={
                      sendingReply ||
                      (!replyBody.trim() && replyFiles.length === 0)
                    }
                  >
                    {sendingReply ? "…" : isInternalNote ? "Хадгалах" : "Илгээх"}
                  </button>
                </div>
              </form>
            </>
          )}
        </section>

        {/* ── PANE 3: AI VERIFICATION, VISUAL RECEIPT, 1-CLICK GRANT & USER 360 ── */}
        <aside className="asup-pane-rail admin-support-right-rail">
          {selectedTicket ? (
            <>
              {/* Fraud / Duplicate Warning Banner */}
              {selectedTicket.duplicate_warning?.isDuplicate && (
                <div className="asup-fraud-card">
                  <div className="asup-fraud-title">
                    🚨 АНХААР: ДАВХАРДСАН БАРИМТ!
                  </div>
                  <div className="asup-fraud-body">
                    Энэ баримтын зураг эсвэл гүйлгээний дугаар өмнө нь дараах
                    хүсэлт дээр ашиглагдсан байна:
                    <ul>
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

              {/* Card A: Visual Receipt + AI Verification Copilot */}
              <div className="asup-rail-card">
                <div className="asup-rail-card-head">
                  <span className="asup-rail-card-title">
                    🤖 AI Баримт Шалгагч
                  </span>
                  {allReceiptAttachments.length > 0 && (
                    <button
                      type="button"
                      className="btn btn-secondary asup-rescan-btn"
                      disabled={scanningAi}
                      onClick={() =>
                        handleRunAiScan(selectedTicket, allReceiptAttachments[0])
                      }
                    >
                      <span className={scanningAi ? "asup-spin" : ""}>🔄</span>
                      <span>{scanningAi ? "Шалгаж байна…" : "Дахин уншуулах"}</span>
                    </button>
                  )}
                </div>

                {allReceiptAttachments.length === 0 ? (
                  <div className="asup-muted-note">
                    Энэ хүсэлтэд баримтын зураг хавсаргаагүй байна.
                  </div>
                ) : (
                  <div className="asup-ai-body">
                    {/* Interactive Hero Receipt Preview right inside Verification Card */}
                    <ReceiptAttachmentPreview
                      attachment={allReceiptAttachments[0]}
                      variant="card"
                      onZoom={(img) => openReceiptInLightbox(img, 0)}
                    />
                    {allReceiptAttachments.length > 1 && (
                      <div className="asup-more-receipts-row">
                        {allReceiptAttachments.slice(1).map((att, idx) => (
                          <ReceiptAttachmentPreview
                            key={att.storage_path || idx}
                            attachment={att}
                            variant="chip"
                            onZoom={(img) => openReceiptInLightbox(img, idx + 1)}
                          />
                        ))}
                      </div>
                    )}

                    {/* Verdict Banner */}
                    {selectedAiBadge ? (
                      <div
                        className="asup-verdict-banner"
                        style={{
                          background: selectedAiBadge.bg,
                          borderColor: selectedAiBadge.border,
                          color: selectedAiBadge.color,
                        }}
                      >
                        <span>{selectedAiBadge.label}</span>
                        {typeof selectedAiDet.confidence === "number" && (
                          <span className="asup-confidence-pill">
                            {Math.round(selectedAiDet.confidence * 100)}%
                          </span>
                        )}
                      </div>
                    ) : scanningAi ? (
                      <div className="asup-verdict-banner asup-verdict-banner--scan">
                        ⏳ Gemini AI баримтыг шинжилж байна…
                      </div>
                    ) : null}

                    {/* 3-Point Smart Verification Matrix */}
                    <div className="asup-checks-matrix">
                      <div
                        className={`asup-check-tile ${
                          selectedAiChecks.accountMatch === true
                            ? "is-ok"
                            : selectedAiChecks.accountMatch === "masked_partial"
                              ? "is-warn"
                              : selectedAiChecks.accountMatch === false &&
                                  selectedAiDet.recipientAccount
                                ? "is-bad"
                                : ""
                        }`}
                      >
                        <span className="asup-check-k">🏦 Данс</span>
                        <strong className="asup-check-v">
                          {selectedAiChecks.accountMatch === true
                            ? "✓ Таарсан"
                            : selectedAiChecks.accountMatch === "masked_partial"
                              ? "◐ Хэсэгчлэн"
                              : selectedAiChecks.accountMatch === false &&
                                  selectedAiDet.recipientAccount
                                ? "✕ Зөрүүтэй"
                                : "—"}
                        </strong>
                      </div>

                      <div
                        className={`asup-check-tile ${
                          selectedAiChecks.amountMatch === "exact" ||
                          selectedAiChecks.amountMatch === "overpaid"
                            ? "is-ok"
                            : selectedAiChecks.amountMatch === "underpaid"
                              ? "is-bad"
                              : ""
                        }`}
                      >
                        <span className="asup-check-k">💰 Дүн</span>
                        <strong className="asup-check-v">
                          {selectedAiChecks.amountMatch === "exact"
                            ? "✓ Яг таарсан"
                            : selectedAiChecks.amountMatch === "overpaid"
                              ? "↑ Илүү"
                              : selectedAiChecks.amountMatch === "underpaid"
                                ? "✕ Дутуу"
                                : "—"}
                        </strong>
                      </div>

                      <div
                        className={`asup-check-tile ${
                          selectedAiChecks.memoMatch ? "is-ok" : ""
                        }`}
                      >
                        <span className="asup-check-k">🔖 Утга/ID</span>
                        <strong className="asup-check-v">
                          {selectedAiChecks.memoMatch === "unique_id"
                            ? "✓ ID таарсан"
                            : selectedAiChecks.memoMatch === "email"
                              ? "✓ И-мэйл"
                              : "— Байхгүй"}
                        </strong>
                      </div>
                    </div>

                    {/* Extracted Fields Grid */}
                    <div className="asup-kv-grid">
                      <span className="asup-kv-label">Банк:</span>
                      <strong className="asup-kv-val">
                        {selectedAiDet.bankName || "—"}
                      </strong>

                      <span className="asup-kv-label">Дүн:</span>
                      <div className="asup-kv-val-inline">
                        <strong
                          style={{
                            color:
                              selectedAiChecks.amountMatch === "exact" ||
                              selectedAiChecks.amountMatch === "overpaid"
                                ? "#3ecf8e"
                                : selectedAiChecks.amountMatch === "underpaid"
                                  ? "#fb7185"
                                  : "#fff",
                          }}
                        >
                          {selectedAiDet.amount != null
                            ? `${Number(selectedAiDet.amount).toLocaleString()}₮`
                            : "—"}{" "}
                          {selectedAiChecks.amountMatch === "exact"
                            ? "✓"
                            : selectedAiChecks.amountMatch === "underpaid"
                              ? "(Дутуу!)"
                              : ""}
                        </strong>
                        {selectedAiDet.amount != null &&
                          Number(selectedAiDet.amount) > 0 &&
                          Number(selectedAiDet.amount) !== Number(grantAmount) &&
                          !selectedTicket.granted_vip && (
                            <button
                              type="button"
                              className="asup-inline-use-btn"
                              onClick={() =>
                                setGrantAmount(Number(selectedAiDet.amount))
                              }
                              title="AI илрүүлсэн дүнг бүртгэх дүн рүү хуулах"
                            >
                              Ашиглах
                            </button>
                          )}
                      </div>

                      <span className="asup-kv-label">Хүлээн авагч:</span>
                      <div className="asup-kv-val-inline">
                        <strong
                          style={{
                            color:
                              selectedAiChecks.accountMatch === true
                                ? "#3ecf8e"
                                : selectedAiChecks.accountMatch === false &&
                                    selectedAiDet.recipientAccount
                                  ? "#fb7185"
                                  : "#fff",
                            wordBreak: "break-all",
                          }}
                        >
                          {selectedAiDet.recipientAccount || "—"}{" "}
                          {selectedAiChecks.accountMatch === true
                            ? "✓"
                            : selectedAiChecks.accountMatch === false &&
                                selectedAiDet.recipientAccount
                              ? "(Зөрүүтэй!)"
                              : ""}
                        </strong>
                        {selectedAiDet.recipientAccount && (
                          <button
                            type="button"
                            className="asup-mini-copy-ico"
                            onClick={() =>
                              handleCopyText(
                                selectedAiDet.recipientAccount,
                                "acct",
                                "Данс",
                              )
                            }
                            aria-label="Данс хуулах"
                          >
                            {copiedKey === "acct" ? "✓" : "📋"}
                          </button>
                        )}
                      </div>

                      <span className="asup-kv-label">Утга:</span>
                      <span
                        className="asup-kv-val"
                        style={{
                          color: selectedAiChecks.memoMatch
                            ? "#3ecf8e"
                            : "var(--text2)",
                          wordBreak: "break-word",
                        }}
                      >
                        {selectedAiDet.memo || "—"}{" "}
                        {selectedAiChecks.memoMatch ? "✓" : ""}
                      </span>

                      <span className="asup-kv-label">Огноо/Код:</span>
                      <div className="asup-kv-val-inline">
                        <span style={{ color: "var(--text2)", fontSize: 11.5 }}>
                          {[selectedAiDet.transactionDate, selectedAiDet.transactionRef]
                            .filter(Boolean)
                            .join(" · ") || "—"}
                        </span>
                        {selectedAiDet.transactionRef && (
                          <button
                            type="button"
                            className="asup-mini-copy-ico"
                            onClick={() =>
                              handleCopyText(
                                selectedAiDet.transactionRef,
                                "txref",
                                "Гүйлгээний код",
                              )
                            }
                            aria-label="Гүйлгээний код хуулах"
                          >
                            {copiedKey === "txref" ? "✓" : "📋"}
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                )}
              </div>

              {/* Card B: Atomic 1-Click Approve & Grant */}
              <div
                className={`asup-rail-card asup-grant-card${
                  selectedTicket.granted_vip ? " is-granted" : ""
                }`}
              >
                <div className="asup-rail-card-head">
                  <span className="asup-rail-card-title">
                    ⚡ 1-Click Төлбөр Баталж Эрх Нээх
                  </span>
                </div>

                {selectedTicket.granted_vip ? (
                  <div className="asup-granted-box">
                    ✓ Энэ хүсэлтээр{" "}
                    {selectedTicket.granted_tier === "secret"
                      ? "Secret (18+)"
                      : "VIP"}{" "}
                    эрх аль хэдийн олгогдсон байна.
                  </div>
                ) : (
                  <div className="asup-grant-form">
                    <div className="asup-tier-grid">
                      <button
                        type="button"
                        className={`asup-tier-btn${grantTier === "vip" ? " active-vip" : ""}`}
                        onClick={() => {
                          setGrantTier("vip");
                          const first = plans.find((p) => !isSecretPlan(p));
                          if (first) {
                            setGrantPlanId(String(first.id));
                            setGrantAmount(Number(first.price) || 0);
                          }
                        }}
                      >
                        👑 Энгийн VIP
                      </button>
                      <button
                        type="button"
                        className={`asup-tier-btn${grantTier === "secret" ? " active-secret" : ""}`}
                        onClick={() => {
                          setGrantTier("secret");
                          const first = plans.find((p) => isSecretPlan(p));
                          if (first) {
                            setGrantPlanId(String(first.id));
                            setGrantAmount(Number(first.price) || 0);
                          }
                        }}
                      >
                        🔥 Secret (18+)
                      </button>
                    </div>

                    <div className="asup-grant-mode-row">
                      {[
                        { id: "plan", label: "Багцаар" },
                        { id: "days", label: "Хоногоор" },
                        { id: "lifetime", label: "♾️ Хугацаагүй" },
                      ].map((m) => (
                        <button
                          key={m.id}
                          type="button"
                          className={`asup-grant-mode-btn${grantMode === m.id ? " active" : ""}`}
                          onClick={() => setGrantMode(m.id)}
                        >
                          {m.label}
                        </button>
                      ))}
                    </div>

                    {grantMode === "plan" && (
                      <select
                        className="kat-auth-input asup-full-input"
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
                      <div className="asup-days-wrap">
                        <div className="asup-day-presets">
                          {DAY_PRESETS.map((d) => (
                            <button
                              key={d}
                              type="button"
                              className={`asup-day-chip${Number(grantCustomDays) === d ? " active" : ""}`}
                              onClick={() => setGrantCustomDays(d)}
                            >
                              {d}х
                            </button>
                          ))}
                        </div>
                        <input
                          type="number"
                          min={1}
                          className="kat-auth-input asup-full-input"
                          value={grantCustomDays}
                          onChange={(e) => setGrantCustomDays(e.target.value)}
                          placeholder="Олгох хоногийн тоо"
                        />
                      </div>
                    )}

                    <div className="asup-amount-row">
                      <label className="asup-amount-label" htmlFor="asup-grant-amount">
                        Бүртгэх дүн (₮):
                      </label>
                      <input
                        id="asup-grant-amount"
                        type="number"
                        min={0}
                        className="kat-auth-input asup-amount-input"
                        value={grantAmount}
                        onChange={(e) => setGrantAmount(e.target.value)}
                      />
                    </div>

                    <input
                      type="text"
                      className="kat-auth-input asup-full-input"
                      placeholder="Нэмэлт тэмдэглэл (заавал биш)…"
                      value={grantNote}
                      onChange={(e) => setGrantNote(e.target.value)}
                    />

                    <div className="asup-action-pair">
                      <button
                        type="button"
                        className="btn btn-primary asup-approve-btn"
                        disabled={approving}
                        onClick={handleApproveAndGrant}
                      >
                        {approving ? "Нээж байна…" : "✅ Баталж Эрх Нээх"}
                      </button>

                      <button
                        type="button"
                        className="btn btn-secondary asup-reject-btn"
                        onClick={() => handleStatusChange("rejected")}
                      >
                        ❌ Татгалзах
                      </button>
                    </div>

                    {/* Quick Issue Reply Chips right inside Verify panel for 1-tap mobile triage */}
                    <div className="asup-quick-issue-row">
                      {ADMIN_CANNED_REPLIES.filter((m) =>
                        ["need_full_receipt", "not_received_yet", "amount_mismatch"].includes(
                          m.id,
                        ),
                      ).map((macro) => (
                        <button
                          key={macro.id}
                          type="button"
                          className="asup-quick-issue-chip"
                          onClick={() => handleQuickMacroToChat(macro)}
                          title="Чат руу бэлэн хариу оруулах"
                        >
                          {macro.label}
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </div>

              {/* Card C: User 360 Context & QPay Reconcile */}
              <div className="asup-rail-card">
                <div className="asup-rail-card-head">
                  <span className="asup-rail-card-title">
                    👤 Хэрэглэгчийн Төлөв & QPay Түүх
                  </span>
                </div>

                {(selectedTicket.user_unique_id || selectedTicket.user_email) && (
                  <div className="asup-thread-meta-chips" style={{ marginTop: 0 }}>
                    {selectedTicket.user_unique_id && (
                      <button
                        type="button"
                        className="asup-copy-chip asup-copy-chip--gold"
                        onClick={() =>
                          handleCopyText(
                            selectedTicket.user_unique_id,
                            "uid-rail",
                            "Unique ID",
                          )
                        }
                      >
                        <span>ID: {selectedTicket.user_unique_id}</span>
                        <span>{copiedKey === "uid-rail" ? "✓" : "📋"}</span>
                      </button>
                    )}
                    {selectedTicket.user_email && (
                      <button
                        type="button"
                        className="asup-copy-chip"
                        onClick={() =>
                          handleCopyText(
                            selectedTicket.user_email,
                            "email-rail",
                            "И-мэйл",
                          )
                        }
                      >
                        <span>{selectedTicket.user_email}</span>
                        <span>{copiedKey === "email-rail" ? "✓" : "📋"}</span>
                      </button>
                    )}
                  </div>
                )}

                {targetUserProfile ? (
                  <div className="asup-user360-tiles">
                    <div
                      className={`asup-status-tile${
                        hasActiveStandardVip(targetUserProfile) ? " is-vip" : ""
                      }`}
                    >
                      <span className="asup-status-tile-k">👑 Энгийн VIP</span>
                      <strong className="asup-status-tile-v">
                        {hasActiveStandardVip(targetUserProfile)
                          ? targetUserProfile.vip_expiration
                            ? `${new Date(targetUserProfile.vip_expiration).toLocaleDateString("mn-MN")} хүртэл`
                            : "Хугацаагүй"
                          : "Идэвхгүй"}
                      </strong>
                    </div>

                    <div
                      className={`asup-status-tile${
                        hasActiveSecretVip(targetUserProfile) ? " is-secret" : ""
                      }`}
                    >
                      <span className="asup-status-tile-k">🔥 Secret (18+)</span>
                      <strong className="asup-status-tile-v">
                        {hasActiveSecretVip(targetUserProfile)
                          ? targetUserProfile.secret_vip_expiration
                            ? `${new Date(targetUserProfile.secret_vip_expiration).toLocaleDateString("mn-MN")} хүртэл`
                            : "Хугацаагүй"
                          : "Идэвхгүй"}
                      </strong>
                    </div>
                  </div>
                ) : (
                  <div className="asup-muted-note">Профайл ачааллаж байна…</div>
                )}

                {targetUserPayments.length > 0 && (
                  <div className="asup-pay-history">
                    <div className="asup-pay-history-head">
                      Сүүлийн төлбөрийн оролдлогууд:
                    </div>
                    {targetUserPayments.map((pmt) => (
                      <div key={pmt.id} className="asup-pay-row">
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
          ) : (
            <div className="asup-rail-card asup-muted-note">
              Хүсэлт сонгогдмогц AI баримт шалгагч болон 1-Click эрх нээгч энд
              харагдана.
            </div>
          )}
        </aside>
      </div>

      {/* ── PRO INTERACTIVE RECEIPT INSPECTOR LIGHTBOX ── */}
      {inspectorImg && (
        <div
          className="asup-lightbox-backdrop"
          onClick={() => setInspectorImg(null)}
        >
          {/* Top Toolbar */}
          <div
            className="asup-lightbox-toolbar"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="asup-lightbox-tools-group">
              {allReceiptAttachments.length > 1 && (
                <>
                  <button
                    type="button"
                    className="btn btn-secondary asup-lb-btn"
                    onClick={() => stepLightboxAttachment(-1)}
                    aria-label="Өмнөх баримт"
                  >
                    ‹
                  </button>
                  <span className="asup-lb-counter">
                    {inspectorIndex + 1} / {allReceiptAttachments.length}
                  </span>
                  <button
                    type="button"
                    className="btn btn-secondary asup-lb-btn"
                    onClick={() => stepLightboxAttachment(1)}
                    aria-label="Дараагийн баримт"
                  >
                    ›
                  </button>
                </>
              )}

              {[1, 1.75, 2.5].map((z) => (
                <button
                  key={z}
                  type="button"
                  className={`btn btn-secondary asup-lb-btn${zoomScale === z ? " active" : ""}`}
                  onClick={() => setZoomScale(z)}
                >
                  🔍 {Math.round(z * 100)}%
                </button>
              ))}

              <button
                type="button"
                className="btn btn-secondary asup-lb-btn"
                onClick={() => setRotationDeg((d) => (d + 90) % 360)}
              >
                ↻ 90°
              </button>

              <a
                href={inspectorImg.url}
                target="_blank"
                rel="noopener noreferrer"
                className="btn btn-secondary asup-lb-btn"
                style={{ textDecoration: "none" }}
              >
                ↗ Эх зураг
              </a>
            </div>

            <button
              type="button"
              className="btn btn-primary asup-lb-btn"
              onClick={() => setInspectorImg(null)}
            >
              ✕ Хаах
            </button>
          </div>

          {/* Zoomable Image Stage */}
          <div
            className="asup-lightbox-stage"
            onClick={(e) => e.stopPropagation()}
            onWheel={(e) => {
              if (Math.abs(e.deltaY) > 0) {
                setZoomScale((prev) => {
                  const next = prev + (e.deltaY < 0 ? 0.25 : -0.25);
                  return Math.max(0.75, Math.min(3.5, Number(next.toFixed(2))));
                });
              }
            }}
          >
            <img
              src={inspectorImg.url}
              alt={inspectorImg.fileName}
              className="asup-lightbox-img"
              onDoubleClick={() =>
                setZoomScale((prev) => (prev > 1.2 ? 1 : 2))
              }
              style={{
                transform: `scale(${zoomScale}) rotate(${rotationDeg}deg)`,
              }}
            />
          </div>

          {/* Embedded AI Verification & Quick Approve HUD */}
          {selectedTicket && (
            <div
              className="asup-lightbox-hud"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="asup-lightbox-hud-info">
                <span className="asup-lb-code">
                  {formatTicketCode(selectedTicket.ticket_no)}
                </span>
                {selectedAiDet.amount != null && (
                  <span>
                    AI Дүн:{" "}
                    <strong style={{ color: "#3ecf8e" }}>
                      {Number(selectedAiDet.amount).toLocaleString()}₮
                    </strong>
                  </span>
                )}
                {selectedTicket.expected_amount != null && (
                  <span>
                    Хүлээгдэж буй:{" "}
                    <strong>
                      {Number(selectedTicket.expected_amount).toLocaleString()}₮
                    </strong>
                  </span>
                )}
                {selectedAiDet.recipientAccount && (
                  <span>
                    Данс: <strong>{selectedAiDet.recipientAccount}</strong>
                  </span>
                )}
                {selectedAiBadge && (
                  <span
                    className="asup-mini-badge"
                    style={{
                      color: selectedAiBadge.color,
                      background: selectedAiBadge.bg,
                    }}
                  >
                    {selectedAiBadge.short}
                  </span>
                )}
              </div>

              {!selectedTicket.granted_vip && (
                <button
                  type="button"
                  className="btn btn-primary asup-approve-btn asup-lb-approve"
                  disabled={approving}
                  onClick={handleApproveAndGrant}
                >
                  {approving ? "Нээж байна…" : "✅ Баталж Эрх Нээх"}
                </button>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
