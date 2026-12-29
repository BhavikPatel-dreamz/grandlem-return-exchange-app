import crypto from "node:crypto";
import prisma from "../db.server";
import { RETURNS_PROXY_PATH } from "./storefront-links.server";

function secret(): string {
  const value = process.env.SHOPIFY_API_SECRET;
  if (!value) {
    if (process.env.NODE_ENV === "production") throw new Error("SHOPIFY_API_SECRET is required to sign invoice links");
    return "dev-only-insecure-invoice-link";
  }
  return value;
}

function signature(returnRequestId: string): string {
  return crypto.createHmac("sha256", `commercial-invoice:${secret()}`).update(returnRequestId).digest("base64url");
}

function validSignature(returnRequestId: string, value: string | null): boolean {
  if (!value) return false;
  const expected = Buffer.from(signature(returnRequestId));
  const given = Buffer.from(value);
  return expected.length === given.length && crypto.timingSafeEqual(expected, given);
}

export function commercialInvoiceUrl(shop: string, returnRequestId: string): string {
  const url = new URL(`${RETURNS_PROXY_PATH}/invoice/${encodeURIComponent(returnRequestId)}`, `https://${shop}`);
  url.searchParams.set("t", signature(returnRequestId));
  return url.toString();
}

function escapeHtml(value: unknown): string {
  return String(value ?? "").replace(/[&<>"']/g, (character) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
  })[character] || character);
}

type CustomsLine = {
  Description?: string;
  Quantity?: number;
  Value?: string | number;
  TotalValue?: string | number;
  OriginCountry?: string;
  HSCode?: string;
  Currency?: string;
};

export async function commercialInvoiceResponse(
  returnRequestId: string,
  token: string | null,
  shop?: string,
): Promise<Response> {
  if (!returnRequestId || !validSignature(returnRequestId, token)) return new Response("Not found", { status: 404 });
  const request = await prisma.returnRequest.findUnique({
    where: { id: returnRequestId },
    select: {
      shop: true,
      orderNumber: true,
      customerName: true,
      customerEmail: true,
      countryCode: true,
      label: { select: { customsData: true, status: true } },
    },
  });
  if (!request || (shop && request.shop !== shop) || !request.label || request.label.status === "voided") {
    return new Response("Not found", { status: 404 });
  }

  let lines: CustomsLine[] = [];
  try {
    const parsed: unknown = JSON.parse(request.label.customsData || "[]");
    if (Array.isArray(parsed)) lines = parsed.filter((line): line is CustomsLine => Boolean(line && typeof line === "object"));
  } catch {
    lines = [];
  }
  if (lines.length === 0) return new Response("Commercial invoice data unavailable", { status: 404 });

  const currency = lines.find((line) => line.Currency)?.Currency || "";
  const total = lines.reduce((sum, line) => {
    const explicit = Number(line.TotalValue);
    const unit = Number(line.Value);
    const quantity = Number(line.Quantity) || 0;
    return sum + (Number.isFinite(explicit) ? explicit : (Number.isFinite(unit) ? unit * quantity : 0));
  }, 0);
  const rows = lines.map((line) => {
    const quantity = Number(line.Quantity) || 0;
    const unit = Number(line.Value);
    const lineTotal = Number.isFinite(Number(line.TotalValue))
      ? Number(line.TotalValue)
      : (Number.isFinite(unit) ? unit * quantity : 0);
    return `<tr><td>${escapeHtml(line.Description || "Returned item")}</td><td>${quantity}</td><td>${escapeHtml(line.HSCode || "")}</td><td>${escapeHtml(line.OriginCountry || "")}</td><td>${Number.isFinite(unit) ? unit.toFixed(2) : ""}</td><td>${lineTotal.toFixed(2)}</td></tr>`;
  }).join("");

  const html = `<!doctype html><html><head><meta charset="utf-8"><title>Return commercial invoice</title><style>body{font-family:Arial,sans-serif;color:#111;max-width:900px;margin:40px auto;padding:0 20px}h1{font-size:24px}table{width:100%;border-collapse:collapse;margin-top:24px}th,td{border:1px solid #bbb;padding:8px;text-align:left;font-size:13px}th{background:#f3f4f6}.notice{font-weight:700;border:2px solid #111;padding:12px;margin:18px 0}.total{text-align:right;font-weight:700;margin-top:18px}@media print{body{margin:0}}</style></head><body><h1>Commercial Invoice</h1><div class="notice">RETURN — No import duties shall apply.</div><p><strong>Order:</strong> ${escapeHtml(request.orderNumber || "")}</p><p><strong>Customer:</strong> ${escapeHtml(request.customerName || request.customerEmail || "")}<br><strong>Country:</strong> ${escapeHtml(request.countryCode || "")}</p><table><thead><tr><th>Returned product</th><th>Quantity</th><th>HS code</th><th>Origin</th><th>Unit value</th><th>Returned value</th></tr></thead><tbody>${rows}</tbody></table><p class="total">Total returned value: ${total.toFixed(2)} ${escapeHtml(currency)}</p></body></html>`;
  return new Response(html, {
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Content-Disposition": `inline; filename="return-commercial-invoice-${(request.orderNumber || returnRequestId).replace(/[^a-z0-9_-]/gi, "-")}.html"`,
      "Cache-Control": "private, max-age=300",
      "X-Robots-Tag": "noindex",
    },
  });
}
