/* eslint-disable @typescript-eslint/no-explicit-any */
import { storefrontReturnsUrl } from "./storefront-links.server";
import { getEmailLayout, getOrCreateSettings } from "./settings.server";
import {
  htmlToText,
  isHtmlBody,
  renderEmailDocument,
  renderTemplate,
  renderTemplateHtml,
  type EmailLayout,
  type EmailVars,
} from "./email-layout";
import { emailRecipientFor } from "./test-mode.server";
import { isKlaviyoConfigured, sendKlaviyoEvent } from "./klaviyo.server";

export { renderTemplate, isHtmlBody } from "./email-layout";
export type { EmailVars } from "./email-layout";

/**
 * Public URL for the shop's email logo. Uploaded logos are stored as data URLs,
 * which Gmail and Outlook block, so they are served by the /email-logo route.
 */
export function emailLogoSrc(shop: string, layout: EmailLayout): string {
  const logo = layout.logoUrl.trim();
  if (!logo) return "";
  if (!logo.startsWith("data:")) return logo;
  const appUrl = (process.env.SHOPIFY_APP_URL || "").replace(/\/$/, "");
  if (!appUrl) return "";
  // Version the URL so email clients pick up a changed logo.
  let hash = 0;
  for (let i = 0; i < logo.length; i += 97) hash = (hash * 31 + logo.charCodeAt(i)) | 0;
  return `${appUrl}/email-logo/${encodeURIComponent(shop)}?v=${(hash >>> 0).toString(36)}`;
}

/** Renders a template body inside the shop's shared header and footer. */
export async function buildShopEmail(shop: string, templateBody: string, vars: EmailVars) {
  const settings = await getOrCreateSettings(shop);
  const layout = getEmailLayout(settings);
  const allVars: EmailVars = {
    storeName: layout.storeName,
    returnsUrl: storefrontReturnsUrl(shop),
    supportEmail: settings.emailFrom || "",
    ...vars,
  };
  const bodyHtml = renderTemplateHtml(templateBody, allVars);
  const html = renderEmailDocument({ layout, bodyHtml, vars: allVars, logoSrc: emailLogoSrc(shop, layout) });
  return { settings, html, text: htmlToText(bodyHtml), vars: allVars };
}

/** Neutral layout for internal emails (e.g. admin notifications). */
const PLAIN_LAYOUT: EmailLayout = {
  showLogo: false,
  logoUrl: "",
  logoHeight: 48,
  showStoreName: false,
  storeName: "",
  headerBgColor: "#ffffff",
  headerTextColor: "#111827",
  accentColor: "#111827",
  footerText: "",
  footerBgColor: "#ffffff",
  footerTextColor: "#6b7280",
};

export type SendEmailResult = { ok: boolean; provider: string; error?: string };

/**
 * Sends an email. Pass `content` with prebuilt HTML/text (see buildShopEmail);
 * otherwise `body` is sent with a plain layout.
 */
export async function sendEmail(
  to: string,
  subject: string,
  body: string,
  sender?: string,
  content?: { html: string; text: string },
): Promise<SendEmailResult> {
  const isHtml = isHtmlBody(body);
  const html = content?.html ?? renderEmailDocument({
    layout: { ...PLAIN_LAYOUT },
    bodyHtml: isHtml ? body : renderTemplateHtml(body, {}),
    vars: {},
  });
  const text = content?.text ?? (isHtml ? htmlToText(body) : body.trim());

  if (!to.trim()) return { ok: false, provider: "none", error: "No recipient email address" };

  // Klaviyo is the only supported delivery provider. Event emails go through
  // sendEventEmail below; this function remains for non-event callers and for
  // rendering compatibility, but never sends through a legacy provider.
  void sender;
  void subject;
  void html;
  void text;
  console.warn(`[Email] Not sent: use a Klaviyo event flow for ${to}.`);
  return { ok: false, provider: "klaviyo", error: "Email delivery requires a Klaviyo event flow" };
}

export async function sendEventEmail(
  shop: string,
  event: string,
  language: string,
  to: string,
  vars: EmailVars,
): Promise<{ ok: boolean; error?: string }> {
  if (!isKlaviyoConfigured()) {
    return { ok: false, error: "Klaviyo is not configured (set KLAVIYO_PRIVATE_API_KEY)" };
  }
  const result = await sendKlaviyoEvent(shop, event, emailRecipientFor(shop, to), vars);
  return { ok: result.ok, error: result.error };
}
