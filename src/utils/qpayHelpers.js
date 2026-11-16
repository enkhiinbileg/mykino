const PAID_STATES = new Set(["PAID", "SUCCESS", "COMPLETED"]);

/**
 * Evaluate QPay `/payment/check` response against expected MNT amount.
 * Rejects partial or zero-amount notifications even if status text says PAID.
 */
export function evaluateQpayPaymentStatus(data, expectedAmount) {
  if (!data || typeof data !== "object") {
    return { isPaid: false, qpayPaymentId: null, paidAmount: 0 };
  }

  const required = Math.max(0, Number(expectedAmount) || 0);
  const rows = Array.isArray(data.rows) ? data.rows : [];
  let paidRow = null;
  let rowsPaidSum = 0;

  for (const row of rows) {
    if (!row || typeof row !== "object") continue;
    const st = String(
      row.payment_status || row.status || row.payment_state || "",
    ).toUpperCase();
    if (PAID_STATES.has(st)) {
      if (!paidRow) paidRow = row;
      const amt = Number(row.payment_amount ?? row.amount ?? 0);
      if (Number.isFinite(amt) && amt > 0) rowsPaidSum += amt;
    }
  }

  const topPaidAmount = Number(data.paid_amount ?? data.amount ?? 0) || 0;
  const effectivePaidAmount = Math.max(topPaidAmount, rowsPaidSum);

  const topStatus = String(
    data.payment_status || data.status || data.payment_state || "",
  ).toUpperCase();

  const hasPaidSignal =
    Boolean(paidRow) ||
    PAID_STATES.has(topStatus) ||
    Number(data.count || 0) > 0;

  // Require paidAmount >= expectedAmount (or positive expected when QPay row explicitly marks PAID without amount field)
  const amountSatisfied =
    required === 0 ||
    effectivePaidAmount >= required ||
    (Boolean(paidRow) &&
      paidRow.payment_amount == null &&
      paidRow.amount == null &&
      data.paid_amount == null &&
      data.amount == null);

  return {
    isPaid: Boolean(hasPaidSignal && amountSatisfied),
    qpayPaymentId: paidRow?.payment_id ? String(paidRow.payment_id) : null,
    paidAmount: effectivePaidAmount,
  };
}

/**
 * Calculate discounted price & bonus days from a promo record.
 */
export function applyPromoToPlan({
  basePrice,
  baseDays,
  promo = null,
  now = Date.now(),
}) {
  const cleanBasePrice = Math.max(1, Math.round(Number(basePrice) || 0));
  const cleanBaseDays = Math.max(1, Math.round(Number(baseDays) || 30));

  const isActive =
    promo &&
    (promo.is_active !== undefined ? Boolean(promo.is_active) : Boolean(promo.active));
  if (!isActive) {
    return {
      finalPrice: cleanBasePrice,
      finalDays: cleanBaseDays,
      appliedPromo: null,
      discountAmount: 0,
    };
  }

  if (promo.expires_at && new Date(promo.expires_at).getTime() <= now) {
    return {
      finalPrice: cleanBasePrice,
      finalDays: cleanBaseDays,
      appliedPromo: null,
      discountAmount: 0,
      expired: true,
    };
  }

  if (
    promo.max_uses != null &&
    Number(promo.used_count || 0) >= Number(promo.max_uses)
  ) {
    return {
      finalPrice: cleanBasePrice,
      finalDays: cleanBaseDays,
      appliedPromo: null,
      discountAmount: 0,
      exhausted: true,
    };
  }

  const discountPct = Math.min(95, Math.max(0, Number(promo.discount_percent) || 0));
  const fixedDiscount = Math.max(0, Math.round(Number(promo.discount_amount) || 0));
  const bonusDays = Math.max(0, Math.round(Number(promo.bonus_days) || 0));
  const rawDiscounted =
    discountPct > 0
      ? Math.round((cleanBasePrice * (100 - discountPct)) / 100)
      : cleanBasePrice - fixedDiscount;
  const finalPrice = Math.max(100, rawDiscounted);

  return {
    finalPrice,
    finalDays: cleanBaseDays + bonusDays,
    appliedPromo: promo.code || null,
    discountPercent: discountPct,
    bonusDays,
    discountAmount: Math.max(0, cleanBasePrice - finalPrice),
  };
}
