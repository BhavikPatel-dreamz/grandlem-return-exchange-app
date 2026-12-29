// HTML helpers for the storefront return page served through the app proxy.
// See docs/storefront-return-proxy.md.
//
// The response is Liquid, so Shopify renders it inside the shop's theme.
// Every dynamic value MUST go through `esc` — it escapes HTML and also the
// Liquid delimiters `{` / `}`, so customer input can never be evaluated as
// Liquid by Shopify.

import type { ReturnFormCustomization } from "./settings.server";

export type ProxyLang = "en";

export type ProxyContext = {
  /** Shop domain from the signed proxy query string. The only trusted shop value. */
  shop: string;
  /** Shopify customer id when a customer is logged in, otherwise null. */
  loggedInCustomerId: string | null;
  lang: ProxyLang;
};

export function esc(value: unknown): string {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;")
    .replace(/\{/g, "&#123;")
    .replace(/\}/g, "&#125;");
}

/** Read the signed proxy context. Call only after `authenticate.public.appProxy` succeeded. */
export function readProxyContext(request: Request): ProxyContext {
  const params = new URL(request.url).searchParams;
  return {
    shop: params.get("shop") ?? "",
    loggedInCustomerId: params.get("logged_in_customer_id") || null,
    lang: "en",
  };
}

/**
 * A POST form back to the current proxy URL (no `action` attribute, so it keeps
 * the shop's own prefix/subpath). `shop` is included only as a display hint;
 * the server always uses the signed shop from the query string.
 */
export function form(
  ctx: ProxyContext,
  stage: string,
  inner: string,
  opts: { multipart?: boolean; className?: string } = {},
): string {
  const enctype = opts.multipart ? ` enctype="multipart/form-data"` : "";
  const cls = opts.className ? ` class="${esc(opts.className)}"` : "";
  return `<form method="post"${enctype}${cls}>
  <input type="hidden" name="shop" value="${esc(ctx.shop)}">
  <input type="hidden" name="lang" value="${esc(ctx.lang)}">
  <input type="hidden" name="_stage" value="${esc(stage)}">
  ${inner}
</form>`;
}

export function field(opts: {
  name: string;
  label: string;
  type?: string;
  value?: string;
  required?: boolean;
  autocomplete?: string;
}): string {
  const id = `glr-${opts.name}`;
  return `<div class="field glr-field">
  <input class="field__input" id="${esc(id)}" name="${esc(opts.name)}" type="${esc(opts.type ?? "text")}"
    value="${esc(opts.value ?? "")}" placeholder="${esc(opts.label)}"${opts.required ? " required" : ""}${
      opts.autocomplete ? ` autocomplete="${esc(opts.autocomplete)}"` : ""
    }>
  <label class="field__label" for="${esc(id)}">${esc(opts.label)}</label>
</div>`;
}

export function radioGroup(opts: {
  name: string;
  legend: string;
  options: { value: string; label: string; labelHtml?: string }[];
  selected?: string;
}): string {
  const items = opts.options
    .map((o, i) => {
      const checked = opts.selected ? o.value === opts.selected : i === 0;
      return `<label class="glr-choice"><input type="radio" name="${esc(opts.name)}" value="${esc(o.value)}"${
        checked ? " checked" : ""
      } required> <span>${o.labelHtml ?? esc(o.label)}</span></label>`;
    })
    .join("");
  return `<fieldset class="glr-choices"><legend>${esc(opts.legend)}</legend>${items}</fieldset>`;
}

export function errorBox(message: string | null | undefined): string {
  if (!message) return "";
  return `<div class="glr-error" role="alert"><span class="glr-error-icon" aria-hidden="true">!</span><span>${esc(message)}</span></div>`;
}

export function card(inner: string, heading?: string): string {
  return `<section class="glr-card">${heading ? `<h2 class="h4">${esc(heading)}</h2>` : ""}${inner}</section>`;
}

export function topBar(): string {
  return "";
}

export function orderFooter(): string {
  return `<div class="glr-footer">
  <a href="#" class="glr-footer-link" onclick="return false;">Return policy</a>
  <span class="glr-dot">•</span>
  <a href="#" class="glr-footer-link" onclick="return false;">Help?</a>
</div>`;
}

const STYLES = `<style>
.glr { max-width: 680px; width: 100%; margin: 0 auto; padding: 3rem 1.5rem 4rem; font-family: inherit; font-size: inherit; font-weight: inherit; line-height: inherit; letter-spacing: inherit; box-sizing: border-box; }
.glr input, .glr button, .glr select, .glr textarea { font-family: inherit; font-size: inherit; font-weight: inherit; letter-spacing: inherit; }
.glr h1, .glr h2, .glr h3 { font-family: inherit; }
.glr-order-page { max-width: 680px; width: 100%; padding: 2rem 1rem 4rem; margin: 0 auto; box-sizing: border-box; }
.glr-order-page .glr-stack { width: 100%; max-width: 100%; display: flex; flex-direction: column; gap: 1.25rem; align-items: stretch; }
.glr h1 { margin: 0 0 .5rem; }
.glr-lead { margin: 0 0 2rem; opacity: .75; }
.glr-stack { display: flex; flex-direction: column; gap: 1.25rem; }
.glr-card { border: 1px solid rgba(var(--color-foreground, 0,0,0), .15); border-radius: var(--inputs-radius, 12px); padding: 1.5rem; }
.glr-card > h2 { margin: 0 0 1rem; }
.glr-field { margin: 0 0 1rem; }
.glr-error { display: flex; align-items: flex-start; gap: .6rem; border: 1px solid #e5e7eb; background: #f9fafb; color: #b91c1c; border-radius: 12px; padding: .75rem 1rem; text-align: left; margin-bottom: 1.25rem; line-height: 1.4; }
.glr-error-icon { flex: 0 0 auto; font-weight: 700; }
.glr-notice { border: 1px solid rgba(var(--color-foreground, 0,0,0), .2); border-radius: 8px; padding: .75rem 1rem; }
.glr-actions { display: flex; gap: .75rem; flex-wrap: wrap; margin-top: 1rem; }
.glr-list { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: .75rem; }
.glr-muted { opacity: .7; font-size: .9em; }
.glr button[disabled] { opacity: .5; cursor: not-allowed; }
.glr-choices { border: 0; padding: 0; margin: 0 0 1.25rem; }
.glr-choices legend { padding: 0; margin-bottom: .5rem; font-weight: 600; }
.glr-choice { display: flex; align-items: center; gap: .5rem; padding: .35rem 0; cursor: pointer; }
.glr-choice input { margin: .65rem 0 0; width: 1.1rem; height: 1.1rem; align-self: flex-start; }
.glr-choice-note { display: block; opacity: .7; font-size: .85em; margin-top: .15rem; }
.glr-meta { display: grid; grid-template-columns: max-content 1fr; gap: .25rem 1rem; margin: 0 0 1rem; }
.glr-meta dt { opacity: .7; }
.glr-meta dd { margin: 0; }
.glr-order { width: 100%; display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: .25rem 1rem; text-align: left; }
.glr-order__name { font-weight: 600; }
details.glr-card > summary { cursor: pointer; font-weight: 600; }
details.glr-card[open] > summary { margin-bottom: 1rem; }
details.glr-card > .glr-card { border: 0; padding: 0; }
.glr-section { margin: 1.5rem 0; }
.glr-item { border: 1px solid rgba(var(--color-foreground, 0,0,0), .12); border-radius: 8px; padding: .75rem 1rem; }
.glr-item--disabled { opacity: .6; }
.glr-item__fields { display: flex; flex-direction: column; gap: .75rem; margin: .75rem 0 0 1.6rem; }
.glr-item:has(input[name="selected"]):not(:has(input[name="selected"]:checked)) .glr-item__fields { display: none; }
.glr-row { display: flex; flex-direction: column; gap: .3rem; }
.glr-row label { font-weight: 600; font-size: .95em; }
.glr-row select, .glr-row textarea { width: 100%; max-width: 100%; box-sizing: border-box; padding: .5rem .75rem; }
.glr-row .glr-muted { margin: 0; }
.glr-textarea { min-height: 5rem; resize: vertical; }
.glr-link { background: none; border: 0; padding: 0; text-decoration: underline; cursor: pointer; font: inherit; color: inherit; }

/* Topbar & Language switcher */
.glr-topbar { display: flex; justify-content: flex-end; width: 100%; margin-bottom: 1.75rem; }
.glr-locale-dropdown { position: relative; display: inline-block; }
.glr-locale-btn { display: inline-flex; align-items: center; gap: 7px; background: transparent; border: 1px solid transparent; border-radius: 6px; padding: 4px 6px; cursor: pointer; transition: background-color 0.15s ease; -webkit-appearance: none; appearance: none; }
.glr-locale-btn:hover { background-color: rgba(0, 0, 0, 0.04); }
.glr-locale-menu { display: none; position: absolute; right: 0; top: 100%; margin-top: 4px; background: #ffffff; border: 1px solid #e5e7eb; border-radius: 8px; box-shadow: 0 4px 12px rgba(0, 0, 0, 0.08); min-width: 130px; z-index: 100; padding: 4px 0; }
.glr-locale-dropdown:hover .glr-locale-menu, .glr-locale-dropdown:focus-within .glr-locale-menu, .glr-locale-menu.glr-show { display: block; }
.glr-locale-item { display: flex; align-items: center; gap: 8px; padding: 8px 12px; font-size: 13px; color: #374151; text-decoration: none; transition: background-color 0.1s ease; }
.glr-locale-item:hover { background-color: #f3f4f6; color: #111827; }
.glr-locale-item.glr-active { font-weight: 600; background-color: #f9fafb; }
.glr-flag-svg { display: block; border-radius: 2px; box-shadow: 0 1px 2px rgba(0,0,0,0.1); flex-shrink: 0; }
.glr-caret-svg { display: block; flex-shrink: 0; }

/* Header & Typography */
.glr-header-center { text-align: center; margin-bottom: 2rem; }
.glr-eyebrow { color: #181818; text-transform: uppercase; margin: 0 0 12px 0; text-align: center; display: block; }
.glr-title { color: #0f172a; margin: 0 0 10px 0; text-align: center; }
.glr-subtitle { color: #64748b; max-width: 560px; margin: 0 auto; text-align: center; opacity: 1; }

/* Order card */
.glr-order-card { background: #ffffff; border: 1px solid #e5e7eb; border-radius: 24px; padding: 32px 32px 28px 32px; max-width: 450px; width: 100%; margin: 0 auto; box-sizing: border-box; box-shadow: 0 1px 2px rgba(0, 0, 0, 0.02); }
@media (max-width: 480px) { .glr-order-card { padding: 24px 20px; border-radius: 20px; } }

/* Form fields */
.glr-field-wrap { margin-bottom: 20px; text-align: left; display: block; }
.glr-field-label { display: block; color: #111827; margin-bottom: 8px; text-align: left; line-height: 1.3; }
.glr-field-input { width: 100%; height: 48px; padding: 0 16px; background: #ffffff; border: 1px solid #e2e8f0; border-radius: 12px; color: #111827; box-sizing: border-box; outline: none; transition: border-color 0.15s ease, box-shadow 0.15s ease, background-color 0.15s ease; font-family: inherit; font-size: inherit; font-weight: inherit; -webkit-appearance: none; appearance: none; box-shadow: none; }
.glr-field-input::placeholder { color: #9ca3af; opacity: 1; }
.glr-field-input:not(:placeholder-shown), .glr-field-input:-webkit-autofill { background-color: #eef4fc; }
.glr-field-input:focus { border-color: #181818; box-shadow: 0 0 0 1px #181818; background-color: #eef4fc; }

/* Submit button */
.glr-button-wrap { margin-top: 24px; }
.glr-submit-button { width: 100%; height: 48px; background: #181818; color: #ffffff; border: none; border-radius: 0; cursor: pointer; transition: background-color 0.2s ease, color 0.2s ease, box-shadow 0.2s ease, transform 0.1s ease; display: flex; align-items: center; justify-content: center; font-family: inherit; font-size: inherit; font-weight: inherit; letter-spacing: inherit; -webkit-appearance: none; appearance: none; box-shadow: none; }
.glr-submit-button:hover { background: #303030; color: #ffffff; }
.glr-submit-button:active { background: #101010; color: #ffffff; }

/* Active state when all fields are filled */
.glr-submit-button.glr-btn-active,
.glr-order-card form:has(#glr-orderNumber:not(:placeholder-shown)):has(#glr-email:not(:placeholder-shown)) .glr-submit-button {
  background: #181818;
  color: var(--glr-btn-text, #ffffff);
  box-shadow: 0 4px 14px 0 rgba(0, 0, 0, 0.15);
}
.glr-submit-button.glr-btn-active:hover,
.glr-order-card form:has(#glr-orderNumber:not(:placeholder-shown)):has(#glr-email:not(:placeholder-shown)) .glr-submit-button:hover {
  background: #303030;
  color: #ffffff;
}
.glr-submit-button.glr-btn-active:active,
.glr-order-card form:has(#glr-orderNumber:not(:placeholder-shown)):has(#glr-email:not(:placeholder-shown)) .glr-submit-button:active {
  background: #101010;
  color: #ffffff;
  transform: scale(0.99);
}

/* Footer links */
.glr-footer { margin-top: 28px; text-align: center; color: #9ca3af; display: flex; align-items: center; justify-content: center; gap: 8px; }
.glr-footer-link { color: #9ca3af; text-decoration: none; cursor: pointer; transition: color 0.15s ease; }
.glr-footer-link:hover { color: #4b5563; text-decoration: underline; }
.glr-dot { color: #9ca3af; user-select: none; }

/* Product list on order found screen */
.glr-product-list { list-style: none; margin: 1rem 0 0; padding: 0; display: flex; flex-direction: column; gap: .75rem; }
.glr-product-item { display: flex; gap: 1rem; align-items: center; padding: .75rem; border: 1px solid rgba(var(--color-foreground, 0,0,0), .12); border-radius: 8px; }
.glr-product-img-wrap { flex-shrink: 0; width: 60px; height: 60px; border-radius: 6px; overflow: hidden; background: rgba(var(--color-foreground, 0,0,0), .05); }
.glr-product-img { width: 100%; height: 100%; object-fit: cover; }
.glr-product-img--placeholder { width: 100%; height: 100%; display: flex; align-items: center; justify-content: center; color: rgba(var(--color-foreground, 0,0,0), .4); font-size: 1.5rem; }
.glr-product-info { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: .25rem; }
.glr-product-title { font-size: .95rem; word-break: break-word; }
.glr-product-qty { font-size: .85rem; opacity: .7; }
.glr-product-price { font-size: .95rem; font-weight: 600; color: inherit; }

/* Reason selection screen */
.glr-reason-list { display: flex; flex-direction: column; gap: 1rem; }
.glr-reason-item { display: flex; flex-direction: column; gap: .5rem; }
.glr-reason-item strong { font-size: .95rem; }
.glr-reason-item select { width: 100%; max-width: 100%; box-sizing: border-box; padding: .5rem .75rem; }

/* Type Select Screen (Order Found) */
.glr-type-select-page { max-width: 580px; margin: 0 auto; padding: 2rem 1rem 4rem; }
.glr-brand-header { display: flex; align-items: center; gap: 12px; margin-bottom: 1.25rem; }
.glr-brand-logo { max-height: 48px; max-width: 160px; object-fit: contain; }
.glr-brand-name { color: var(--glr-primary-text, #0f172a); }
.glr-header-left { margin-bottom: 1.25rem; text-align: left; }
.glr-title-left { color: var(--glr-primary-text, #0f172a); margin: 0 0 6px 0; text-align: left; }
.glr-lead-left { color: #64748b; margin: 0; text-align: left; opacity: 1; }
.glr-order-found-card { background: #ffffff; border: 1px solid #e5e7eb; border-radius: 12px; padding: 20px 22px 24px 22px; box-shadow: 0 1px 3px rgba(0,0,0,0.02); }
.glr-card-heading { color: var(--glr-primary-text, #0f172a); margin: 0 0 14px 0; }
.glr-order-meta-strip { display: flex; align-items: center; flex-wrap: wrap; gap: 24px; margin-bottom: 16px; line-height: 1.4; }
.glr-meta-item { display: flex; align-items: center; gap: 8px; }
.glr-meta-label { color: #64748b; }
.glr-meta-value { color: var(--glr-primary-text, #0f172a); }
.glr-product-card { display: flex; align-items: center; gap: 14px; border: 1px solid #e5e7eb; border-radius: 8px; padding: 10px 14px; margin-bottom: 16px; background: #ffffff; }
.glr-product-select { width: 18px; height: 18px; margin: 0; accent-color: #181818; flex-shrink: 0; cursor: pointer; }
.glr-product-thumb-wrap { width: 52px; height: 52px; border-radius: 6px; overflow: hidden; background: #f1f5f9; flex-shrink: 0; display: flex; align-items: center; justify-content: center; }
.glr-product-details { display: flex; flex-direction: column; gap: 2px; flex: 1; }
.glr-product-name { color: var(--glr-primary-text, #0f172a); }
.glr-product-quantity { color: #64748b; }
.glr-product-cost { color: var(--glr-primary-text, #0f172a); }
.glr-deadline-banner { background: #f9fafb; border: 1px solid #e5e7eb; border-radius: 8px; padding: 8px 12px; margin-bottom: 20px; display: flex; align-items: center; gap: 10px; color: #181818; }
.glr-type-select-heading { color: var(--glr-primary-text, #0f172a); margin-bottom: 10px; }
.glr-type-cards { display: grid; grid-template-columns: repeat(3, 1fr); gap: 12px; margin-bottom: 18px; }
@media (max-width: 580px) {
  .glr-type-cards { grid-template-columns: 1fr; }
}
.glr-type-card { display: flex; flex-direction: column; align-items: flex-start; gap: 8px; padding: 12px 14px; border: 1px solid #e5e7eb; border-radius: 10px; background: #ffffff; cursor: pointer; transition: all 0.15s ease; user-select: none; position: relative; text-align: left; box-sizing: border-box; }
.glr-type-card:hover { border-color: #cbd5e1; background: #fbfcfd; }
.glr-type-card.glr-type-card--selected, .glr-type-card:has(input[type="radio"]:checked) { border-color: #181818; background: #f3f4f6; }
.glr-type-card input[type="radio"] { position: absolute; opacity: 0; pointer-events: none; width: 0; height: 0; margin: 0; }
.glr-type-card-header { display: flex; align-items: center; justify-content: space-between; width: 100%; }
.glr-radio-circle { width: 18px; height: 18px; border-radius: 50%; border: 2px solid #d1d5db; display: flex; align-items: center; justify-content: center; flex-shrink: 0; transition: border-color 0.15s ease; box-sizing: border-box; }
.glr-radio-circle::after { content: ""; width: 8px; height: 8px; border-radius: 50%; background: #181818; opacity: 0; transition: opacity 0.15s ease; }
.glr-type-card.glr-type-card--selected .glr-radio-circle, .glr-type-card:has(input[type="radio"]:checked) .glr-radio-circle { border-color: #181818; }
.glr-type-card.glr-type-card--selected .glr-radio-circle::after, .glr-type-card:has(input[type="radio"]:checked) .glr-radio-circle::after { opacity: 1; }
.glr-type-icon { display: flex; align-items: center; justify-content: center; width: 28px; height: 28px; flex-shrink: 0; }
.glr-type-content { display: flex; flex-direction: column; gap: 2px; flex: 1; text-align: left; width: 100%; }
.glr-type-name { color: var(--glr-primary-text, #0f172a); }
.glr-type-desc { color: #64748b; line-height: 1.4; }
.glr-field-block { margin-bottom: 16px; text-align: left; }
.glr-form-label { display: block; color: var(--glr-primary-text, #0f172a); margin-bottom: 6px; text-align: left; }
.glr-required { color: #e11d48; margin-left: 2px; }
.glr-select-wrap { position: relative; width: 100%; }
.glr-custom-select { width: 100%; height: 40px; border: 1px solid #e5e7eb; border-radius: 8px; padding: 0 32px 0 12px; color: #0f172a; background: #ffffff; cursor: pointer; box-sizing: border-box; outline: none; -webkit-appearance: none; appearance: none; transition: border-color 0.15s ease; font-family: inherit; font-size: inherit; font-weight: inherit; }
.glr-custom-select:focus { border-color: #0f172a; }
.glr-custom-input { width: 100%; height: 40px; border: 1px solid #e5e7eb; border-radius: 8px; padding: 0 12px; color: #0f172a; background: #ffffff; box-sizing: border-box; outline: none; font-family: inherit; font-size: inherit; }
.glr-custom-input:focus { border-color: #0f172a; box-shadow: 0 0 0 2px rgba(15, 23, 42, 0.08); }
.glr-replacement-picker { position: relative; }
.glr-replacement-dropdown { display: none; position: absolute; z-index: 20; top: calc(100% - 10px); left: 0; right: 0; max-height: 230px; overflow-y: auto; padding: 5px; border: 1px solid #dbe1e8; border-radius: 8px; background: #ffffff; box-shadow: 0 8px 20px rgba(15, 23, 42, .14); }
.glr-replacement-dropdown.is-open { display: block; }
.glr-replacement-dropdown.is-empty::after { content: 'No products or variants found'; display: block; padding: 10px; color: #64748b; font-size: 13px; }
.glr-replacement-dropdown-option { display: flex !important; flex-direction: row; align-items: center; gap: 9px; width: 100%; box-sizing: border-box; padding: 7px 8px; border: 0; border-radius: 6px; background: transparent; color: #0f172a; cursor: pointer; font: inherit; text-align: left; }
.glr-replacement-dropdown-option:hover { background: #f1f5f9; }
.glr-replacement-dropdown-image { width: 40px; height: 40px; border-radius: 6px; object-fit: cover; background: #f1f5f9; display: flex; align-items: center; justify-content: center; }
.glr-replacement-dropdown-label { display: flex; flex: 1 1 auto; flex-direction: column; min-width: 0; gap: 2px; }
.glr-replacement-dropdown-label strong, .glr-replacement-dropdown-label span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.glr-replacement-dropdown-label strong { font-size: 13px; }
.glr-replacement-dropdown-label span { color: #64748b; font-size: 12px; }
.glr-replacement-dropdown-price { flex: 0 0 auto; margin-left: auto; white-space: nowrap; font-size: 13px; }
.glr-replacement-row { display: grid !important; grid-template-columns: minmax(120px, 0.7fr) minmax(0, 1.8fr); align-items: center; gap: 12px !important; padding: 10px 12px; border: 1px solid #e5e7eb; border-radius: 8px; background: #ffffff; }
.glr-replacement-row > span { color: #475569; font-weight: 600; }
.glr-replacement-select:disabled { color: #64748b; background: #f8fafc; cursor: not-allowed; }
.glr-replacement-groups { display: flex; flex-direction: column; gap: 14px; }
.glr-replacement-group { padding: 12px; border: 1px solid #e5e7eb; border-radius: 10px; background: #f8fafc; }
.glr-replacement-for { margin-bottom: 10px; color: #475569; font-size: 13px; }
.glr-replacement-options { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px; max-height: 360px; overflow-y: auto; padding: 2px 6px 2px 2px; scrollbar-width: thin; scrollbar-color: #94a3b8 #f1f5f9; }
.glr-replacement-options::-webkit-scrollbar { width: 7px; }
.glr-replacement-options::-webkit-scrollbar-track { background: #f1f5f9; border-radius: 8px; }
.glr-replacement-options::-webkit-scrollbar-thumb { background: #94a3b8; border-radius: 8px; }
.glr-replacement-option { display: grid; grid-template-columns: 18px 48px minmax(0, 1fr) auto; align-items: center; gap: 9px; min-width: 0; padding: 9px; border: 1px solid #e5e7eb; border-radius: 8px; background: #ffffff; cursor: pointer; transition: border-color .15s ease, box-shadow .15s ease; }
.glr-replacement-option:hover { border-color: #94a3b8; }
.glr-replacement-option:has(input:checked) { border-color: #181818; box-shadow: 0 0 0 1px #181818; }
.glr-replacement-option input { accent-color: #181818; margin: 0; }
.glr-replacement-image { width: 48px; height: 48px; border-radius: 6px; object-fit: cover; background: #f1f5f9; display: flex; align-items: center; justify-content: center; }
.glr-replacement-image--empty { font-size: 20px; }
.glr-replacement-option-info { display: flex; flex-direction: column; min-width: 0; gap: 2px; }
.glr-replacement-option-info strong, .glr-replacement-option-info span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.glr-replacement-option-info strong { color: #0f172a; font-size: 13px; }
.glr-replacement-option-info span { color: #64748b; font-size: 12px; }
.glr-replacement-price { color: #0f172a; font-weight: 600; font-size: 13px; white-space: nowrap; }
@media (max-width: 580px) { .glr-replacement-options { grid-template-columns: 1fr; } }
@media (max-width: 580px) { .glr-replacement-row { grid-template-columns: 1fr; gap: 6px !important; } }
.glr-select-chevron { position: absolute; right: 12px; top: 50%; transform: translateY(-50%); pointer-events: none; }
.glr-textarea-wrap { position: relative; width: 100%; }
.glr-custom-textarea { width: 100%; min-height: 70px; border: 1px solid #e5e7eb; border-radius: 8px; padding: 10px 12px; color: #0f172a; background: #ffffff; box-sizing: border-box; outline: none; resize: vertical; font-family: inherit; font-size: inherit; font-weight: inherit; transition: border-color 0.15s ease; }
.glr-custom-textarea:focus { border-color: #0f172a; }
.glr-char-counter { text-align: right; color: #9ca3af; margin-top: 4px; }
.glr-dropzone { border: 1px dashed #d1d5db; border-radius: 8px; padding: 12px 14px; display: flex; align-items: center; gap: 12px; background: #ffffff; cursor: pointer; transition: all 0.15s ease; user-select: none; }
.glr-dropzone:hover, .glr-dropzone--dragover { border-color: #9ca3af; background: #fafafa; }
.glr-dropzone-icon { display: flex; align-items: center; justify-content: center; flex-shrink: 0; }
.glr-dropzone-text { display: flex; flex-direction: column; gap: 2px; flex: 1; text-align: left; }
.glr-dropzone-title { color: #0f172a; }
.glr-dropzone-subtitle { color: #64748b; }
.glr-dropzone-btn { background: #ffffff; border: 1px solid #d1d5db; border-radius: 6px; padding: 6px 12px; color: #0f172a; cursor: pointer; pointer-events: none; flex-shrink: 0; }
.glr-submit-row { margin-top: 20px; text-align: left; }
.glr-submit-request-btn { background: #181818; color: #ffffff; border: none; border-radius: 8px; height: 40px; padding: 0 20px; cursor: pointer; display: inline-flex; align-items: center; gap: 8px; transition: opacity 0.15s ease; font-family: inherit; font-size: inherit; font-weight: inherit; letter-spacing: inherit; -webkit-appearance: none; appearance: none; }
.glr-submit-request-btn:hover { background: #303030; }
.glr-submit-request-btn:active { background: #101010; }

/* Order Summary Page */
.glr-summary-page { max-width: 680px; margin: 0 auto; padding: 2rem 1rem 4rem; }
.glr-back-btn { display: inline-flex; align-items: center; align-self: flex-start; width: fit-content !important; max-width: 100%; gap: 6px; background: #ffffff; border: 1px solid #e5e7eb; border-radius: 9999px; padding: 6px 14px; color: #0f172a; text-decoration: none; cursor: pointer; transition: all 0.15s ease; margin-bottom: 16px; outline: none; }
.glr-back-btn:hover { border-color: #cbd5e1; background: #f8fafc; }
.glr-summary-title { color: #0f172a; margin: 0 0 10px 0; text-align: left; }
.glr-summary-order { display: flex; align-items: center; gap: 8px; color: #64748b; margin-bottom: 24px; text-align: left; }
.glr-order-pill { background: #f1f5f9; color: #0f172a; padding: 3px 10px; border-radius: 6px; }

.glr-summary-card { background: #ffffff; border: 1px solid #e5e7eb; border-radius: 16px; padding: 22px 24px; margin-bottom: 20px; box-shadow: 0 1px 3px rgba(0,0,0,0.02); text-align: left; }
.glr-summary-card-header { display: flex; justify-content: space-between; align-items: flex-start; margin-bottom: 18px; }
.glr-summary-card-title { color: #0f172a; margin: 0; }
.glr-summary-card-count { color: #64748b; margin-top: 3px; }
.glr-summary-edit-btn { background: none; border: none; padding: 0; color: #181818; cursor: pointer; text-decoration: none; font-family: inherit; font-size: inherit; font-weight: inherit; }
.glr-summary-edit-btn:hover { text-decoration: underline; color: #303030; }

.glr-summary-items-list { display: flex; flex-direction: column; gap: 16px; }
.glr-summary-item { display: flex; align-items: center; gap: 16px; }
.glr-summary-item-img-wrap { width: 64px; height: 64px; border-radius: 10px; overflow: hidden; background: #f8fafc; border: 1px solid #f1f5f9; flex-shrink: 0; display: flex; align-items: center; justify-content: center; }
.glr-summary-item-img { width: 100%; height: 100%; object-fit: cover; }
.glr-summary-item-info { display: flex; flex-direction: column; gap: 3px; flex: 1; min-width: 0; }
.glr-summary-item-title-row { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.glr-summary-item-title { color: #0f172a; }
.glr-type-badge { background: #dcfce7; color: #15803d; padding: 2px 7px; border-radius: 4px; text-transform: uppercase; display: inline-flex; align-items: center; }
.glr-summary-item-meta { color: #64748b; }
.glr-summary-item-qty { color: #64748b; }
.glr-summary-item-price { color: #0f172a; flex-shrink: 0; margin-left: 12px; }

.glr-details-list { display: flex; flex-direction: column; gap: 16px; margin-top: 14px; }
.glr-details-row { display: flex; align-items: flex-start; gap: 16px; line-height: 1.5; }
.glr-details-label-col { display: flex; align-items: center; gap: 10px; width: 170px; flex-shrink: 0; color: #64748b; }
.glr-details-icon { display: flex; align-items: center; justify-content: center; width: 18px; height: 18px; flex-shrink: 0; color: #64748b; }
.glr-details-value-col { color: #0f172a; flex: 1; word-break: break-word; }
.glr-summary-photos { display: flex; gap: 10px; flex-wrap: wrap; margin-top: 2px; }
.glr-summary-photo-thumb { width: 58px; height: 58px; border-radius: 8px; border: 1px solid #e5e7eb; object-fit: cover; }

.glr-refund-banner { background: #f3f4f6; border-radius: 14px; padding: 18px 24px; display: flex; align-items: center; justify-content: space-between; margin-bottom: 8px; }
.glr-refund-banner-left { display: flex; align-items: center; gap: 12px; color: #0f172a; }
.glr-refund-banner-icon { display: flex; align-items: center; justify-content: center; color: #de4066; flex-shrink: 0; }
.glr-refund-banner-amount { color: #de4066; }
.glr-refund-breakdown { padding: 4px 24px 0 24px; color: #475569; }
.glr-refund-breakdown-row { display: flex; justify-content: space-between; padding: 3px 0; }
.glr-refund-disclaimer { color: #64748b; margin: 8px 0 24px 0; text-align: left; line-height: 1.4; }

.glr-confirm-btn { width: 100%; height: 48px; background: #181818; color: #ffffff; border: none; border-radius: 12px; cursor: pointer; transition: background 0.15s ease, transform 0.15s ease; box-shadow: 0 4px 12px rgba(0, 0, 0, 0.15); font-family: inherit; font-size: inherit; font-weight: inherit; letter-spacing: inherit; -webkit-appearance: none; appearance: none; display: flex; align-items: center; justify-content: center; }
.glr-confirm-btn:hover { background: #303030; }
.glr-confirm-btn:active { background: #101010; transform: scale(0.99); }

.glr-summary-policy-footer { color: #64748b; text-align: center; margin-top: 14px; line-height: 1.4; }
.glr-summary-policy-link { color: #181818; text-decoration: underline; cursor: pointer; }
.glr-summary-policy-link:hover { color: #303030; }

/* Confirmation Screen */
.glr-conf-card { background: #ffffff; border: 1px solid #e5e7eb; border-radius: 16px; padding: 36px 28px; box-shadow: 0 1px 3px rgba(0,0,0,0.02); text-align: center; box-sizing: border-box; }
.glr-conf-icon-wrap { display: flex; justify-content: center; align-items: center; margin-bottom: 20px; }
.glr-conf-title { color: #0f172a; margin: 0 0 20px 0; text-align: center; }
.glr-conf-number-strip { background: #f3f4f6; border: 1px solid #e5e7eb; border-radius: 10px; padding: 12px 20px; max-width: 420px; margin: 0 auto 20px auto; display: flex; align-items: center; justify-content: space-between; }
.glr-conf-number-left { display: flex; align-items: center; gap: 10px; color: #0f172a; }
.glr-conf-divider { width: 1px; height: 20px; background: #e2e8f0; margin: 0 12px; }
.glr-conf-number-value { color: #181818; }
.glr-conf-next-text { line-height: 1.5; color: #0f172a; max-width: 380px; margin: 0 auto 20px auto; text-align: center; }
.glr-conf-email-banner { background: #f3f4f6; border: 1px solid #e5e7eb; border-radius: 8px; padding: 12px 18px; max-width: 480px; margin: 0 auto 24px auto; display: flex; align-items: center; justify-content: center; gap: 10px; color: #0f172a; text-align: center; }
.glr-conf-email-icon { display: flex; align-items: center; justify-content: center; color: #181818; flex-shrink: 0; }
.glr-conf-btn { display: inline-flex; align-items: center; justify-content: center; gap: 8px; width: 100%; max-width: 380px; height: 48px; background: #181818; color: #ffffff; border-radius: 12px; text-decoration: none; transition: background 0.15s ease, transform 0.15s ease; box-shadow: 0 4px 12px rgba(0, 0, 0, 0.15); font-family: inherit; font-size: inherit; font-weight: inherit; letter-spacing: inherit; margin: 0 auto; }
.glr-conf-btn:hover { background: #303030; color: #ffffff; text-decoration: none; }
.glr-conf-btn:active { background: #101010; transform: scale(0.99); }

/* Logged-in Customer Orders Card & Styles */
.glr-header-icon-box { width: 52px; height: 52px; border-radius: 14px; background: #f3f4f6; color: #181818; display: flex; align-items: center; justify-content: center; margin: 0 auto 16px auto; }
.glr-orders-card { background: #ffffff; border: 1px solid #e5e7eb; border-radius: 24px; padding: 26px 32px; width: 100% !important; max-width: 680px !important; margin: 0 auto; box-sizing: border-box !important; box-shadow: 0 1px 3px rgba(0, 0, 0, 0.02); }
.glr-orders-card form { width: 100% !important; box-sizing: border-box !important; }
.glr-orders-search-wrap { display: flex; align-items: center; gap: 12px; height: 48px; padding: 0 16px; background: #ffffff; border: 1px solid #e2e8f0; border-radius: 12px; margin-bottom: 14px; width: 100% !important; box-sizing: border-box !important; transition: border-color 0.15s ease, box-shadow 0.15s ease; }
.glr-orders-search-wrap:focus-within { border-color: #181818; box-shadow: 0 0 0 1px #181818; }
.glr-orders-search-icon { flex-shrink: 0; color: #9ca3af; }
.glr-orders-search-input,
.glr-orders-search-wrap input.glr-orders-search-input,
input#glr-orders-search {
  width: 100% !important;
  border: none !important;
  border-width: 0 !important;
  outline: none !important;
  box-shadow: none !important;
  background: transparent !important;
  background-color: transparent !important;
  padding: 0 !important;
  margin: 0 !important;
  height: 100% !important;
  min-height: 0 !important;
  font-size: inherit !important;
  color: #0f172a !important;
  font-family: inherit !important;
  font-weight: inherit !important;
  -webkit-appearance: none !important;
  -moz-appearance: none !important;
  appearance: none !important;
}
.glr-orders-search-input:focus,
.glr-orders-search-wrap input.glr-orders-search-input:focus,
input#glr-orders-search:focus {
  border: none !important;
  border-width: 0 !important;
  outline: none !important;
  box-shadow: none !important;
  background: transparent !important;
}
.glr-orders-search-input::placeholder { color: #9ca3af; opacity: 1; }
.glr-orders-list { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; width: 100% !important; box-sizing: border-box !important; }
.glr-order-item-wrap { border-bottom: 1px solid #f1f5f9; width: 100% !important; box-sizing: border-box !important; }
.glr-order-item-wrap:last-child { border-bottom: none; }
.glr-order-row-btn { width: 100% !important; display: flex !important; align-items: center !important; justify-content: space-between !important; padding: 14px 10px; background: transparent; border: none; border-radius: 10px; cursor: pointer; text-align: left; transition: background-color 0.15s ease; font-family: inherit; -webkit-appearance: none; appearance: none; box-sizing: border-box !important; text-decoration: none; }
.glr-order-row-btn:hover { background-color: #f8fafc; }
.glr-order-pkg-box { width: 38px; height: 38px; border-radius: 10px; background: #f3f4f6; color: #181818; display: flex; align-items: center; justify-content: center; flex-shrink: 0; }
.glr-order-row-name { color: #0f172a; margin-left: 14px; min-width: 70px; flex-shrink: 0; white-space: nowrap; }
.glr-order-row-date { display: inline-flex; align-items: center; gap: 8px; color: #64748b; margin-left: 16px; flex: 1 1 auto; white-space: nowrap; min-width: 0; }
.glr-order-row-date span { white-space: nowrap; word-break: keep-all; }
.glr-cal-icon { flex-shrink: 0; color: #9ca3af; }
.glr-order-status-wrap { flex-shrink: 0; margin-left: 16px; }
.glr-status-badge { display: inline-flex; align-items: center; gap: 5px; padding: 5px 14px; border-radius: 9999px; white-space: nowrap; }
.glr-status-badge--fulfilled { background: #dcfce7; color: #15803d; }
.glr-status-badge--partially { background: #fef3c7; color: #b45309; }
.glr-status-badge--other { background: #f3f4f6; color: #4b5563; }
.glr-status-check { font-weight: inherit; }
.glr-order-row-chevron { color: #9ca3af; display: flex; align-items: center; margin-left: 14px; flex-shrink: 0; }
.glr-no-search-results { padding: 28px 16px; text-align: center; color: #64748b; }
.glr-orders-pagination { display: flex; align-items: center; justify-content: center; gap: 8px; margin-top: 22px; padding-top: 8px; }
.glr-pag-arrow { width: 34px; height: 34px; border-radius: 8px; border: 1px solid #e5e7eb; background: #ffffff; color: #4b5563; display: inline-flex; align-items: center; justify-content: center; cursor: pointer; transition: all 0.15s ease; font-family: inherit; padding: 0; }
.glr-pag-arrow:hover:not(:disabled) { border-color: #cbd5e1; background: #f8fafc; }
.glr-pag-arrow:disabled, .glr-pag-arrow.glr-pag-disabled { opacity: 0.35; cursor: not-allowed; pointer-events: none; }
.glr-pag-pages { display: flex; align-items: center; gap: 6px; }
.glr-pag-num { width: 34px; height: 34px; border-radius: 50%; border: none; background: transparent; color: #4b5563; display: inline-flex; align-items: center; justify-content: center; cursor: pointer; transition: all 0.15s ease; font-family: inherit; padding: 0; }
.glr-pag-num:hover:not(.glr-pag-num--active) { background: #f1f5f9; color: #0f172a; }
.glr-pag-num--active { background: #181818; color: var(--glr-btn-text, #ffffff); box-shadow: 0 2px 8px rgba(0, 0, 0, 0.12); cursor: default; }

/* "Order not listed?" card */
.glr-unlisted-card { background: #ffffff; border: 1px solid #e5e7eb; border-radius: 20px; padding: 20px 28px; width: 100% !important; max-width: 680px !important; margin: 18px auto 0 auto; box-sizing: border-box !important; display: flex !important; align-items: center !important; justify-content: space-between !important; gap: 16px !important; box-shadow: 0 1px 3px rgba(0, 0, 0, 0.02); }
.glr-unlisted-left { display: flex !important; align-items: center !important; gap: 16px !important; flex: 1 1 auto !important; min-width: 0 !important; }
.glr-unlisted-icon { width: 38px; height: 38px; border-radius: 50%; background: #f3f4f6; color: #181818; display: flex; align-items: center; justify-content: center; flex-shrink: 0; }
.glr-unlisted-content { display: flex !important; flex-direction: column !important; gap: 3px !important; text-align: left !important; flex: 1 1 auto !important; min-width: 0 !important; }
.glr-unlisted-title { color: #0f172a; white-space: nowrap; }
.glr-unlisted-subtitle { color: #64748b; line-height: 1.4; }
.glr-unlisted-btn { background: #ffffff; border: 1.5px solid #181818; color: #181818; border-radius: 10px; padding: 10px 22px; cursor: pointer; white-space: nowrap; transition: all 0.15s ease; font-family: inherit; font-size: inherit; font-weight: inherit; flex-shrink: 0 !important; }
.glr-unlisted-btn:hover { background: #f3f4f6; }
.glr-unlisted-guest-wrap { margin-top: 18px; width: 100% !important; max-width: 680px !important; margin-left: auto; margin-right: auto; box-sizing: border-box !important; }
.glr-unlisted-guest-wrap .glr-order-card { max-width: 100% !important; width: 100% !important; box-sizing: border-box !important; }
.glr-hidden { display: none !important; }

@media (max-width: 680px) {
  .glr-order-page { padding: 1.5rem 14px 3rem; }
  .glr-orders-card { padding: 20px 16px; border-radius: 18px; }
  .glr-order-row-btn { padding: 12px 6px; }
  .glr-order-row-name { margin-left: 10px; font-size: 14px; min-width: 55px; }
  .glr-order-row-date { margin-left: 10px; font-size: 12.5px; }
  .glr-status-badge { padding: 4px 10px; font-size: 11.5px; margin-left: 8px; }
  .glr-order-row-chevron { margin-left: 8px; }
}
@media (max-width: 540px) {
  .glr-unlisted-card { flex-direction: column !important; align-items: stretch !important; text-align: left; padding: 18px; gap: 14px !important; }
  .glr-unlisted-left { align-items: flex-start !important; }
  .glr-unlisted-btn { width: 100%; text-align: center; }
}
</style>`;

/** Wraps a screen in the page container. Shopify adds the theme header/footer. */
export function page(opts: {
  title: string;
  lead?: string;
  body: string;
  eyebrow?: string;
  headerIcon?: string;
  showTopbar?: boolean;
  showFooter?: boolean;
  lang?: ProxyLang;
  isOrderPage?: boolean;
  isTypeSelectPage?: boolean;
  isSummaryPage?: boolean;
  customization?: ReturnFormCustomization;
}): string {
  const topbar = false ? topBar() : "";
  const footer = opts.showFooter ? orderFooter() : "";
  const eyebrow = opts.eyebrow ? `<div class="glr-eyebrow">${esc(opts.eyebrow)}</div>` : "";
  const headerIcon = opts.headerIcon ? opts.headerIcon : "";
  const customStyles = opts.customization
    ? `<style>
:root {
  --glr-primary: ${esc(opts.customization.primaryColor)};
  --glr-primary-text: ${esc(opts.customization.primaryTextColor)};
  --glr-btn-text: ${esc(opts.customization.textColor)};
  --glr-secondary-bg: ${esc(opts.customization.secondaryBgColor)};
}
</style>`
    : "";

  if (opts.isSummaryPage) {
    return `${STYLES}${customStyles}
<div class="page-width glr glr-summary-page">
  <div class="glr-stack">
    ${opts.body}
  </div>
</div>`;
  }

  if (opts.isOrderPage) {
    return `${STYLES}${customStyles}
<div class="page-width glr glr-order-page">
  ${topbar}
  <div class="glr-header-center">
    ${headerIcon}
    ${eyebrow}
    ${opts.title ? `<h1 class="glr-title">${esc(opts.title)}</h1>` : ""}
    ${opts.lead ? `<p class="glr-subtitle">${esc(opts.lead)}</p>` : ""}
  </div>
  <div class="glr-stack">
    ${opts.body}
  </div>
  ${footer}
</div>`;
  }

  if (opts.isTypeSelectPage) {
    const brandHeader = opts.customization && (opts.customization.showLogo || opts.customization.showStoreName)
      ? `<div class="glr-brand-header">
          ${opts.customization.showLogo && opts.customization.logoUrl ? `<img src="${esc(opts.customization.logoUrl)}" alt="Store Logo" class="glr-brand-logo">` : ""}
          ${opts.customization.showStoreName ? `<span class="glr-brand-name">${esc(opts.customization.storeName || "Grand Le Mar")}</span>` : ""}
        </div>`
      : "";

    return `${STYLES}${customStyles}
<div class="page-width glr glr-type-select-page">
  ${brandHeader}
  <div class="glr-header-left">
    <h1 class="glr-title-left">${esc(opts.title)}</h1>
    ${opts.lead ? `<p class="glr-lead-left">${esc(opts.lead)}</p>` : ""}
  </div>
  <div class="glr-stack">
    ${opts.body}
  </div>
</div>`;
  }

  return `${STYLES}${customStyles}
<div class="page-width glr">
  ${topbar}
  ${eyebrow}
  <h1 class="glr-title" style="text-align:left;">${esc(opts.title)}</h1>
  ${opts.lead ? `<p class="glr-lead">${esc(opts.lead)}</p>` : ""}
  <div class="glr-stack">
    ${opts.body}
  </div>
  ${footer}
</div>`;
}
