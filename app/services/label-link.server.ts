import crypto from "node:crypto";
import { RETURNS_PROXY_PATH } from "./storefront-links.server";

// Signed, non-expiring link to a label PDF stored in the database. Used when
// ShippyPro returns the label file itself (base64) instead of a URL. The link
// goes into the admin and into customer emails, so it must work without login.

function secret(): string {
  const s = process.env.SHOPIFY_API_SECRET;
  if (!s) {
    if (process.env.NODE_ENV === "production") throw new Error("SHOPIFY_API_SECRET is required to sign label links");
    return "dev-only-insecure-label-link";
  }
  return s;
}

export function labelLinkSignature(returnRequestId: string): string {
  return crypto.createHmac("sha256", `label-link:${secret()}`).update(returnRequestId).digest("base64url");
}

export function verifyLabelLinkSignature(returnRequestId: string, signature: string | null): boolean {
  if (!signature) return false;
  const expected = Buffer.from(labelLinkSignature(returnRequestId));
  const given = Buffer.from(signature);
  return expected.length === given.length && crypto.timingSafeEqual(expected, given);
}

/**
 * Customer-facing label link on the store's own domain, through the app proxy:
 * https://{shop}/apps/returns/label/{id}?t=… (the myshopify domain redirects
 * to the primary domain, e.g. grandlemar.com).
 */
export function labelDownloadUrl(shop: string, returnRequestId: string): string {
  const url = new URL(`${RETURNS_PROXY_PATH}/label/${encodeURIComponent(returnRequestId)}`, `https://${shop}`);
  url.searchParams.set("t", labelLinkSignature(returnRequestId));
  return url.toString();
}

/** True for an http(s) link; false for an inline label file (base64 / data URI). */
export function isHttpUrl(value: string | null | undefined): boolean {
  return /^https?:\/\//i.test(String(value ?? "").trim());
}

/** Base64 PDF content from a raw value: plain base64 ("JVBER…") or a data: URI. */
export function pdfBase64From(value: string | null | undefined): string | null {
  const v = String(value ?? "").trim();
  if (!v || isHttpUrl(v)) return null;
  const dataUri = v.match(/^data:application\/pdf;base64,(.+)$/is);
  const b64 = (dataUri ? dataUri[1] : v).replace(/\s+/g, "");
  return /^JVBER/.test(b64) ? b64 : null;
}
