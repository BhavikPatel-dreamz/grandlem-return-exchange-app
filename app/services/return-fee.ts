// Return shipping fee deducted from a refund. Pure: used by the storefront
// estimate, the admin refund preview and the label step that locks it in.

export type ReturnFeeType = "none" | "fixed" | "percent";

export type ReturnFeeSetting = { returnFeeType: string; returnFeeValue: number };

const round2 = (n: number) => Math.round(n * 100) / 100;

export function normalizeReturnFeeType(value: unknown): ReturnFeeType {
  return value === "fixed" || value === "percent" ? value : "none";
}

/**
 * Fee for one return request.
 * - fixed:   the configured amount (order currency)
 * - percent: that percentage of the total order value
 * Never more than the value of the items being refunded, never negative.
 */
export function computeReturnFee(setting: ReturnFeeSetting, orderTotal: number, itemsSubtotal: number): number {
  const type = normalizeReturnFeeType(setting.returnFeeType);
  const value = Number(setting.returnFeeValue);
  if (type === "none" || !Number.isFinite(value) || value <= 0) return 0;
  const raw = type === "fixed" ? value : (Math.max(0, orderTotal || 0) * value) / 100;
  return round2(Math.max(0, Math.min(raw, Math.max(0, itemsSubtotal || 0))));
}

/** Short label for the fee, e.g. "5% of order value" or "10.00". */
export function describeReturnFee(setting: ReturnFeeSetting): string {
  const type = normalizeReturnFeeType(setting.returnFeeType);
  if (type === "percent") return `${setting.returnFeeValue}% of order value`;
  if (type === "fixed") return Number(setting.returnFeeValue).toFixed(2);
  return "";
}
