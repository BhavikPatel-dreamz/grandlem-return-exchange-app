import type { ActionFunctionArgs, LoaderFunctionArgs } from "react-router";
import { authenticate } from "../shopify.server";
import {
  card,
  errorBox,
  esc,
  field,
  form,
  page,
  radioGroup,
  readProxyContext,
  type ProxyContext,
  type ProxyLang,
} from "./proxy-returns-html";
import {
  checkRateLimit,
  listCustomerOrders,
  lookupAndValidateOrder,
  lookupOrderForCustomer,
  lookupAndValidateOrderBasic,
  lookupOrderForCustomerBasic,
  portalErrorCodeToMessage,
  revalidateOrderById,
  loadReplacementOptions,
  type CustomerOrderSummary,
  type PortalOrderResult,
} from "./portal.server";
import {
  issueOrderToken,
  verifyOrderToken,
  type ProxyOrderTokenPayload,
  type ProxyRequestType,
} from "./proxy-order-token.server";
import {
  calculateStoreCreditBonus,
  pickResolution,
  resolutionChoices,
  type Resolution,
  type ResolutionChoices,
} from "./proxy-resolutions.server";
import {
  getLabelTimingForMarket,
  getOrCreateSettings,
  getReturnFormCustomization,
  getReturnImageCommentConfig,
  getCommercialInvoiceConfig,
  shouldIncludeCommercialInvoice,
} from "./settings.server";
import { computeReturnFee } from "./return-fee";
import { getEffectiveDeadline, isExpired } from "./validation.server";
import { createReturnRequest } from "./returns.server";
import { createReturnLabel } from "./shippypro.server";
import { refundEmailVars } from "./refunds.server";
import { sendEventEmail } from "./email.server";
import prisma from "../db.server";
import { commercialInvoiceUrl } from "./commercial-invoice.server";

// Storefront return page served through the Shopify app proxy:
//   https://{shop}/apps/returns  ->  {appUrl}/proxy
//   (the withdraw pages live under the same proxy: /apps/returns/withdraw -> /proxy/withdraw)
// See docs/storefront-return-proxy.md.
//
// Resource route: no React component. Every response is Liquid so Shopify
// renders it inside the shop's theme. Both loader and action verify the
// proxy signature; the shop always comes from the signed query string.

const NO_STORE = { headers: { "Cache-Control": "no-store" } };

const REQUEST_TYPES: ProxyRequestType[] = ["return", "exchange", "complaint"];
const MAX_PHOTO_SIZE = 5 * 1024 * 1024;
const MAX_COMMENT_LENGTH = 2000;

const COPY = {
  en: {
    eyebrow: "RETURNS & EXCHANGES",
    title: "Returns & exchanges",
    lead: "Start a return, exchange, or complaint for an order.",
    guestHeading: "Let's find your order",
    guestIntro: "Enter your order number and the email or phone number used at checkout, we'll pull up the rest.",
    loggedIn: "Choose the order you want to return or exchange.",
    yourOrders: "Your Orders",
    noOrders: "We couldn’t find any orders on your account. You can still look up an order below.",
    ordersUnavailable: "We couldn’t load your orders right now. You can look up an order below.",
    otherOrder: "Order not listed?",
    status: {
      FULFILLED: "Fulfilled",
      PARTIALLY_FULFILLED: "Partially fulfilled",
      IN_PROGRESS: "In progress",
      UNFULFILLED: "Unfulfilled",
      ON_HOLD: "On hold",
      SCHEDULED: "Scheduled",
    } as Record<string, string>,
    requestType: "What would you like to do with this order?",
    types: { return: "Return", exchange: "Exchange", complaint: "Complaint" },
    typeDescriptions: {
      return: "Send items back for a refund.",
      exchange: "Replace with a different size, color, or item.",
      complaint: "Report an issue with this order.",
    },
    orderNumber: "Order number",
    email: "Email/Phone number",
    orderNumberPlaceholder: "# 000001",
    emailPlaceholder: "example@mail.com",
     findOrder: "FIND MY ORDER",
    returnPolicy: "Return policy",
    help: "Help?",
    next: "Next",
    submitRequest: "Submit request",
    dragAndDrop: "Choose files or drag and drop",
    chooseFilesBtn: "Choose files",
    backToDetails: "Back to details",
    returnSummaryTitle: "Your return summary",
    exchangeSummaryTitle: "Your exchange summary",
    complaintSummaryTitle: "Your complaint summary",
    itemsReturning: "Items you're returning",
    itemsExchanging: "Items you're exchanging",
    itemsReporting: "Items you're reporting",
    itemsCount: (n: number) => `${n} item(s)`,
    requestDetailsHeading: "Request details",
    requestTypeLabel: "Request type",
    reasonLabel: "Reason",
    commentLabel: "Comment",
    uploadedPhotosLabel: "Uploaded photos",
    estimatedRefund: "Estimated refund",
    refundDisclaimer: "* The final refund amount is subject to applied deductions, shipping costs and store policy.",
    itemsValue: "Items value",
    returnShippingFee: "Return shipping fee",
    refundFeeDisclaimer: "* This is an estimate. The return shipping fee is confirmed and your final refund amount is shown once your return label is created.",
    confirmReturnRequest: "Confirm return request",
    confirmExchangeRequest: "Confirm exchange request",
    confirmComplaintRequest: "Confirm complaint request",
    agreePolicy: (shop: string) => `By confirming you agree to ${shop}'s `,
    notFound: "It seems like the order number and/or email you have entered did not match our records. Please double-check and try again.",
    unknownStage: "Something went wrong. Please start again.",
    verifiedHeading: "Order found",
    order: "Order",
    request: "Request",
    deadline: "Deadline",
    purchaseDate: "Purchase date",
    deadlineDependsOnType: "Depends on request type",
    items: "Items",
    notEligible: "not eligible",
    noEligibleItems: "No eligible items.",
changeType: "Change request type",
    resolutionLegend: "How would you like this settled?",
    refundMethodLegend: "Choose your refund method",
    refundMethodLabel: "Refund method",
     resolutionFixed: "This request will be settled as:",
     edit: "Edit",
    resolutions: {
      refund: "Refund to the original payment method",
      store_credit: "Store credit",
      exchange: "Exchange for another size or item",
      replacement: "Replacement item",
    } as Record<Resolution, string>,
    bonus: (n: number) => `+${n}% bonus`,
    refundDeflected: "Refunds for this request are issued as store credit.",
    chooseItems: "Which items?",
    quantity: "Quantity",
    reason: "Reason",
    chooseReason: "Choose a reason",
    comment: "Comment",
    commentMin: (n: number) => `Describe the problem (at least ${n} characters).`,
    photos: "Photos",
    photosHint: "Images only, up to 5 MB each.",
    photosMin: (n: number) => `Add at least ${n} photo(s).`,
    submit: "Submit request",
    // Validation
    sessionExpired: "Your session has expired. Please find your order again.",
    pickResolution: "Choose how you’d like this settled.",
    pickItem: "Select at least one item.",
    badQuantity: (title: string) => `Choose a valid quantity for ${title}.`,
    pickReason: (title: string) => `Choose a reason for ${title}.`,
    commentTooLong: `Comments can be at most ${MAX_COMMENT_LENGTH} characters.`,
    imagesOnly: "Only image files are allowed.",
    photoTooBig: "Each photo must be 5 MB or smaller.",
    needPhotos: (n: number, title: string) => `Add at least ${n} photo(s) for ${title}.`,
    needComment: (n: number, title: string) => `The comment for ${title} must be at least ${n} characters.`,
    submitFailed: "We couldn’t submit your request. Please try again.",
    // Confirmation
    confirmedHeading: "Request received",
    requestNumber: "Request number",
    confirmedEmail: "We’ve sent a confirmation to the email on the order.",
    nextReturn: "We’ll review your request and email you the return instructions.",
    nextExchange: "We’ll review your request and email you the next steps for your exchange.",
    complaintReturnItem: "Please keep the item: you’ll need to send it back. We’ll email you instructions.",
    complaintKeepItem: "You don’t need to send the item back. We’ll email you once we’ve reviewed it.",
    startAnother: "Start another request",
  },
} as const;

function parseRequestType(value: FormDataEntryValue | null): ProxyRequestType | null {
  const v = String(value ?? "");
  return (REQUEST_TYPES as string[]).includes(v) ? (v as ProxyRequestType) : null;
}

function clientIp(request: Request): string {
  return request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
}

// ---------------------------------------------------------------------------
// Screens
// ---------------------------------------------------------------------------

type LookupValues = { requestType?: ProxyRequestType; orderNumber?: string; email?: string };

function guestLookupCard(ctx: ProxyContext, values: LookupValues = {}, error?: string): string {
  const t = COPY[ctx.lang];
  const isFilled = Boolean(values.orderNumber?.trim() && values.email?.trim());
  const inner = `<div class="glr-field-wrap">
  <label class="glr-field-label" for="glr-orderNumber">${esc(t.orderNumber)}</label>
  <input class="glr-field-input" id="glr-orderNumber" name="orderNumber" type="text"
    value="${esc(values.orderNumber ?? "")}" placeholder="${esc(t.orderNumberPlaceholder)}" required>
</div>
<div class="glr-field-wrap">
  <label class="glr-field-label" for="glr-email">${esc(t.email)}</label>
  <input class="glr-field-input" id="glr-email" name="email" type="text"
    value="${esc(values.email ?? "")}" placeholder="${esc(t.emailPlaceholder)}" required autocomplete="email">
</div>
${errorBox(error)}
<div class="glr-button-wrap">
  <button type="submit" class="glr-submit-button ${isFilled ? "glr-btn-active" : ""}">${esc(t.findOrder)}</button>
</div>
<script>
(function() {
  function initBtnSync() {
    var form = document.querySelector('.glr-order-card form');
    if (!form) return;
    var orderInput = form.querySelector('#glr-orderNumber');
    var emailInput = form.querySelector('#glr-email');
    var btn = form.querySelector('.glr-submit-button');
    if (!orderInput || !emailInput || !btn) return;
    function updateBtn() {
      var oVal = (orderInput.value || '').trim();
      var eVal = (emailInput.value || '').trim();
      if (oVal.length > 0 && eVal.length > 0) {
        btn.classList.add('glr-btn-active');
      } else {
        btn.classList.remove('glr-btn-active');
      }
    }
    ['input', 'change', 'keyup', 'paste'].forEach(function(evt) {
      orderInput.addEventListener(evt, updateBtn);
      emailInput.addEventListener(evt, updateBtn);
    });
    updateBtn();
  }
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initBtnSync);
  } else {
    initBtnSync();
  }
})();
</script>`;
  return `<div class="glr-order-card">${form(ctx, "lookup", inner)}</div>`;
}

function requestTypeRadios(ctx: ProxyContext, selected?: ProxyRequestType): string {
  const t = COPY[ctx.lang];
  return radioGroup({
    name: "requestType",
    legend: t.requestType,
    options: REQUEST_TYPES.map((v) => ({ value: v, label: t.types[v] })),
    selected,
  });
}

function statusLabel(ctx: ProxyContext, status: string | null): string {
  if (!status) return "";
  return COPY[ctx.lang].status[status] ?? status.replace(/_/g, " ").toLowerCase();
}

/** Logged-in list: one form, each order row is a submit button carrying its id. */
function customerOrdersCard(
  ctx: ProxyContext,
  orders: CustomerOrderSummary[],
): string {
  const pageSize = 5;
  const totalPages = Math.ceil(orders.length / pageSize) || 1;

  const rows = orders
    .map((o, idx) => {
      const isHidden = idx >= pageSize;
      const isFulfilled = (o.fulfillmentStatus ?? "").toUpperCase() === "FULFILLED";
      const isPartially = (o.fulfillmentStatus ?? "").toUpperCase() === "PARTIALLY_FULFILLED";
      const statusClass = isFulfilled ? "fulfilled" : isPartially ? "partially" : "other";
      const displayStatus = o.fulfillmentStatus ? statusLabel(ctx, o.fulfillmentStatus) : "Fulfilled";

      return `<li class="glr-order-item-wrap"${isHidden ? ' style="display:none;"' : ""} data-order-name="${esc(o.name.toLowerCase())}">
  <button type="submit" name="orderId" value="${esc(o.id)}" class="glr-order-row-btn">
    <div class="glr-order-pkg-box">
      <svg class="glr-box-icon" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
        <path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z"></path>
        <polyline points="3.27 6.96 12 12.01 20.73 6.96"></polyline>
        <line x1="12" y1="22.08" x2="12" y2="12"></line>
      </svg>
    </div>
    <span class="glr-order-row-name">${esc(o.name)}</span>
    <span class="glr-order-row-date">
      <svg class="glr-cal-icon" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
        <rect x="3" y="4" width="18" height="18" rx="2" ry="2"></rect>
        <line x1="16" y1="2" x2="16" y2="6"></line>
        <line x1="8" y1="2" x2="8" y2="6"></line>
        <line x1="3" y1="10" x2="21" y2="10"></line>
      </svg>
      <span>${esc(formatDate(o.createdAt))}</span>
    </span>
    <span class="glr-order-status-wrap">
      <span class="glr-status-badge glr-status-badge--${statusClass}">
        ${isFulfilled ? '<span class="glr-status-check">✓</span> ' : ""}${esc(displayStatus)}
      </span>
    </span>
    <span class="glr-order-row-chevron">
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
        <polyline points="9 18 15 12 9 6"></polyline>
      </svg>
    </span>
  </button>
</li>`;
    })
    .join("");

  let pageButtons = "";
  for (let p = 1; p <= totalPages; p++) {
    pageButtons += `<button type="button" class="glr-pag-num${p === 1 ? " glr-pag-num--active" : ""}" data-page="${p}">${p}</button>`;
  }

  const paginationHtml = `<div class="glr-orders-pagination" id="glr-orders-pagination"${totalPages <= 1 ? ' style="display:none;"' : ""}>
    <button type="button" class="glr-pag-arrow glr-pag-disabled" id="glr-prev-btn" aria-label="Previous page" disabled>
      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="15 18 9 12 15 6"></polyline></svg>
    </button>
    <div class="glr-pag-pages" id="glr-pag-pages">
      ${pageButtons}
    </div>
    <button type="button" class="glr-pag-arrow${totalPages <= 1 ? " glr-pag-disabled" : ""}" id="glr-next-btn" aria-label="Next page"${totalPages <= 1 ? " disabled" : ""}>
      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="9 18 15 12 9 6"></polyline></svg>
    </button>
  </div>`;

  const searchBox = `<div class="glr-orders-search-wrap">
    <svg class="glr-orders-search-icon" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
      <circle cx="11" cy="11" r="8"></circle>
      <line x1="21" y1="21" x2="16.65" y2="16.65"></line>
    </svg>
    <input type="text" id="glr-orders-search" class="glr-orders-search-input" placeholder="Search by order number (e.g. #1028)" autocomplete="off" style="border:none!important;outline:none!important;box-shadow:none!important;background:transparent!important;padding:0!important;height:100%!important;min-height:0!important;width:100%!important;-webkit-appearance:none!important;appearance:none!important;">
  </div>`;

  const script = `<script>
(function() {
  var pageSize = 5;
  var currentPage = 1;
  var list = document.getElementById('glr-orders-list');
  if (!list) return;
  var items = Array.prototype.slice.call(list.querySelectorAll('.glr-order-item-wrap'));
  var searchInput = document.getElementById('glr-orders-search');
  var pagContainer = document.getElementById('glr-orders-pagination');
  var pagPages = document.getElementById('glr-pag-pages');
  var prevBtn = document.getElementById('glr-prev-btn');
  var nextBtn = document.getElementById('glr-next-btn');
  var noResults = document.getElementById('glr-no-search-results');

  function getMatchingItems() {
    var q = searchInput ? (searchInput.value || '').trim().toLowerCase() : '';
    if (!q) return items;
    var cleanQ = q.replace(/^#/, '');
    return items.filter(function(el) {
      var name = (el.getAttribute('data-order-name') || '').toLowerCase();
      var cleanName = name.replace(/^#/, '');
      return name.indexOf(q) !== -1 || cleanName.indexOf(cleanQ) !== -1;
    });
  }

  function render() {
    var matched = getMatchingItems();
    var total = matched.length;
    var totalPages = Math.ceil(total / pageSize) || 1;
    if (currentPage > totalPages) currentPage = totalPages;
    if (currentPage < 1) currentPage = 1;

    if (noResults) {
      noResults.style.display = total === 0 ? 'block' : 'none';
    }

    items.forEach(function(el) { el.style.display = 'none'; });

    var start = (currentPage - 1) * pageSize;
    var end = start + pageSize;
    for (var i = start; i < end && i < total; i++) {
      matched[i].style.display = 'block';
    }

    if (pagContainer) {
      pagContainer.style.display = totalPages <= 1 ? 'none' : 'flex';
    }

    if (prevBtn) {
      prevBtn.disabled = currentPage <= 1;
      prevBtn.classList.toggle('glr-pag-disabled', currentPage <= 1);
    }
    if (nextBtn) {
      nextBtn.disabled = currentPage >= totalPages;
      nextBtn.classList.toggle('glr-pag-disabled', currentPage >= totalPages);
    }

    if (pagPages) {
      pagPages.innerHTML = '';
      for (var p = 1; p <= totalPages; p++) {
        var btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'glr-pag-num' + (p === currentPage ? ' glr-pag-num--active' : '');
        btn.textContent = p;
        btn.setAttribute('data-page', p);
        (function(pageIndex) {
          btn.addEventListener('click', function(e) {
            e.preventDefault();
            currentPage = pageIndex;
            render();
          });
        })(p);
        pagPages.appendChild(btn);
      }
    }
  }

  if (searchInput) {
    searchInput.addEventListener('input', function() {
      currentPage = 1;
      render();
    });
  }
  if (prevBtn) {
    prevBtn.addEventListener('click', function(e) {
      e.preventDefault();
      if (currentPage > 1) {
        currentPage--;
        render();
      }
    });
  }
  if (nextBtn) {
    nextBtn.addEventListener('click', function(e) {
      e.preventDefault();
      var matched = getMatchingItems();
      var totalPages = Math.ceil(matched.length / pageSize) || 1;
      if (currentPage < totalPages) {
        currentPage++;
        render();
      }
    });
  }
  render();
})();
</script>`;

  const formInner = `${searchBox}<ul class="glr-orders-list" id="glr-orders-list">${rows}<li id="glr-no-search-results" class="glr-no-search-results" style="display:none;">No orders found matching your search.</li></ul>${paginationHtml}${script}`;

  return `<div class="glr-orders-card">${form(ctx, "select_order", formInner)}</div>`;
}

async function startScreen(
  ctx: ProxyContext,
  opts: { error?: string; values?: LookupValues } = {},
): Promise<string> {
  const t = COPY[ctx.lang];
  const settings = await getOrCreateSettings(ctx.shop);
  const customization = getReturnFormCustomization(settings);
  let body: string;

  if (ctx.loggedInCustomerId) {
    let orders: CustomerOrderSummary[] | null;
    try {
      orders = await listCustomerOrders(ctx.shop, ctx.loggedInCustomerId);
    } catch (e) {
      console.error("[proxy returns] listCustomerOrders failed", e);
      orders = null;
    }
    if (orders && orders.length > 0) {
      const headerIcon = `<div class="glr-header-icon-box">
  <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
    <path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z"></path>
    <polyline points="3.27 6.96 12 12.01 20.73 6.96"></polyline>
    <line x1="12" y1="22.08" x2="12" y2="12"></line>
  </svg>
</div>`;

      const unlistedCard = `<div class="glr-unlisted-card">
  <div class="glr-unlisted-left">
    <div class="glr-unlisted-icon">
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
        <circle cx="12" cy="12" r="10"></circle>
        <path d="M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3"></path>
        <line x1="12" y1="17" x2="12.01" y2="17"></line>
      </svg>
    </div>
    <div class="glr-unlisted-content">
      <div class="glr-unlisted-title">${esc(t.otherOrder)}</div>
      <div class="glr-unlisted-subtitle">You can still request a return or exchange manually.</div>
    </div>
  </div>
  <button type="button" class="glr-unlisted-btn" id="glr-unlisted-toggle-btn">Find Order</button>
</div>
<div class="glr-unlisted-guest-wrap${opts.error ? "" : " glr-hidden"}" id="glr-unlisted-guest-wrap"${opts.error ? "" : ' style="display:none;"'}>
  ${guestLookupCard(ctx, opts.values, opts.error)}
</div>
<script>
(function() {
  var toggleBtn = document.getElementById('glr-unlisted-toggle-btn');
  var formWrap = document.getElementById('glr-unlisted-guest-wrap');
  if (toggleBtn && formWrap) {
    toggleBtn.addEventListener('click', function(e) {
      e.preventDefault();
      var isHidden = formWrap.style.display === 'none' || formWrap.classList.contains('glr-hidden');
      if (isHidden) {
        formWrap.style.display = 'block';
        formWrap.classList.remove('glr-hidden');
        formWrap.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      } else {
        formWrap.style.display = 'none';
        formWrap.classList.add('glr-hidden');
      }
    });
  }
})();
</script>`;

      body =
        (opts.error ? errorBox(opts.error) : "") +
        customerOrdersCard(ctx, orders) +
        unlistedCard;

      return page({
        headerIcon,
        eyebrow: t.eyebrow,
        title: t.yourOrders,
        lead: t.loggedIn,
        body,
        showTopbar: true,
        showFooter: true,
        lang: ctx.lang,
        isOrderPage: true,
        customization,
      });
    } else {
      body =
        `<p class="glr-notice" style="max-width:450px;margin:0 auto 1.5rem;">${esc(orders ? t.noOrders : t.ordersUnavailable)}</p>` +
        guestLookupCard(ctx, opts.values, opts.error);
    }
  } else {
    body = guestLookupCard(ctx, opts.values, opts.error);
  }

  return page({
    eyebrow: t.eyebrow,
    title: "",
    lead: t.guestIntro,
    body,
    showTopbar: true,
    showFooter: true,
    lang: ctx.lang,
    isOrderPage: true,
    customization,
  });
}

function formatDate(iso: string): string {
  try {
    return new Date(iso).toLocaleDateString("en-GB", {
      year: "numeric",
      month: "short",
      day: "numeric",
    });
  } catch {
    return iso;
  }
}

// ---------------------------------------------------------------------------
// Step 5: request details (resolution, items, reasons, photos)
// ---------------------------------------------------------------------------

type ReasonOption = { id: string; label: string; parentLabel?: string };

type DetailsModel = {
  settings: Awaited<ReturnType<typeof getOrCreateSettings>>;
  choices: ResolutionChoices;
  reasons: ReasonOption[];
};

/** Previously posted values, used to refill the form after a validation error. */
type PhotoAttachment = { url: string; fileName?: string; mimeType?: string; size?: number };

type DetailsValues = {
  resolution?: string;
  selected: Set<string>;
  qty: Record<string, string>;
  replacementVariant: Record<string, string>;
  replacementProductTitle: Record<string, string>;
  replacementPrice: Record<string, string>;
  reason: Record<string, string>;
  comment: Record<string, string>;
  photos: Record<string, PhotoAttachment[]>;
};

function reasonApplies(appliesTo: string, requestType: ProxyRequestType): boolean {
  const list = appliesTo.split(",").map((x) => x.trim().toLowerCase());
  return list.includes(requestType) || list.includes("any");
}

/** Everything the form may offer, built on the server from this shop's settings. */
async function loadDetailsModel(ctx: ProxyContext, result: PortalOrderResult): Promise<DetailsModel> {
  const settings = await getOrCreateSettings(ctx.shop);

  // "Exchange" as a settlement for a return is only offered while the
  // exchange deadline for this order is still open.
  let exchangeOpen = false;
  if (result.requestType === "return") {
    const numericId = String(result.order.id).split("/").pop() || result.order.id;
    const exchangeDeadline = await getEffectiveDeadline(
      ctx.shop,
      numericId,
      "exchange",
      new Date(result.order.createdAt),
    );
    exchangeOpen = !isExpired(exchangeDeadline);
  }

  const choices = resolutionChoices(settings, result.requestType, exchangeOpen);
  const reasons = (result.reasons || [])
    .filter((r) => reasonApplies(r.appliesTo, result.requestType))
    .map((r) => ({ id: r.id, label: r.labelEn, parentLabel: r.parentLabel }));
  return { settings, choices, reasons };
}

async function readDetailsValues(formData: FormData): Promise<DetailsValues> {
  const values: DetailsValues = {
    resolution: String(formData.get("resolution") || "") || undefined,
    selected: new Set(formData.getAll("selected").map(String)),
    qty: {},
    replacementVariant: {},
    replacementProductTitle: {},
    replacementPrice: {},
    reason: {},
    comment: {},
    photos: {},
  };
  for (const [key, val] of formData.entries()) {
    if (typeof val !== "string") continue;
    if (key.startsWith("qty_")) values.qty[key.slice(4)] = val;
    else if (key.startsWith("replacementVariant_")) values.replacementVariant[key.slice(19)] = val;
    else if (key.startsWith("replacementProductTitle_")) values.replacementProductTitle[key.slice(24)] = val;
    else if (key.startsWith("replacementPrice_")) values.replacementPrice[key.slice(17)] = val;
    else if (key.startsWith("reason_")) values.reason[key.slice(7)] = val;
    else if (key.startsWith("comment_")) values.comment[key.slice(8)] = val;
  }

  const sharedPhotos: PhotoAttachment[] = [];
  for (const entry of formData.getAll("photo")) {
    if (!entry || typeof entry === "string") continue;
    const file = entry as File;
    if (file.size <= 0 || !file.type.startsWith("image/") || file.size > MAX_PHOTO_SIZE) continue;
    sharedPhotos.push({
      url: await fileToDataUrl(file),
      fileName: file.name,
      mimeType: file.type,
      size: file.size,
    });
  }
  for (const id of values.selected) {
    values.photos[id] = sharedPhotos;
  }

  for (const [key, val] of formData.entries()) {
    if (!key.startsWith("photo_") || typeof val !== "string") continue;
    try {
      values.photos[key.slice(6)] = JSON.parse(val) as PhotoAttachment[];
    } catch {}
  }

  for (const id of values.selected) {
    const itemPhotos: PhotoAttachment[] = values.photos[id] ? [...values.photos[id]] : [];
    for (const entry of formData.getAll(`photo_${id}`)) {
      if (!entry || typeof entry === "string") continue;
      const file = entry as File;
      if (file.size <= 0 || !file.type.startsWith("image/") || file.size > MAX_PHOTO_SIZE) continue;
      itemPhotos.push({
        url: await fileToDataUrl(file),
        fileName: file.name,
        mimeType: file.type,
        size: file.size,
      });
    }
    if (itemPhotos.length > 0) {
      values.photos[id] = itemPhotos;
    }
  }
  return values;
}

function exchangePriceDifference(result: PortalOrderResult, values: DetailsValues): number {
  if (result.requestType !== "exchange") return 0;
  return Array.from(values.selected).reduce((difference, id) => {
    const item = result.order.lineItems.find((lineItem) => lineItem.id === id);
    const option = result.replacementOptions.find((replacement) => replacement.id === values.replacementVariant[id]);
    if (!item || !option) return difference;
    const originalPrice = typeof item.paidUnitPrice === "number"
      ? item.paidUnitPrice
      : Number(item.variantPrice?.replace(/[^0-9.]/g, "")) || 0;
    return difference + (option.price - originalPrice) * (Number(values.qty[id]) || item.quantity || 1);
  }, 0);
}

function resolutionLabel(ctx: ProxyContext, r: Resolution, choices: ResolutionChoices, showBonus = true): string {
  const t = COPY[ctx.lang];
  const base = t.resolutions[r];
  return showBonus && r === "store_credit" && choices.storeCreditBonusPercent > 0
    ? `${base} (${t.bonus(choices.storeCreditBonusPercent)})`
    : base;
}

function resolutionSection(ctx: ProxyContext, model: DetailsModel, selected?: string): string {
  const t = COPY[ctx.lang];
  const { choices } = model;
  const note = choices.refundDeflected ? `<p class="glr-muted">${esc(t.refundDeflected)}</p>` : "";
  if (choices.fixed) {
    return `<div class="glr-section"><p><strong>${esc(t.resolutionFixed)}</strong> ${esc(
      resolutionLabel(ctx, choices.fixed, choices),
    )}</p>${note}</div>`;
  }
  return (
    `<div class="glr-section">` +
    radioGroup({
      name: "resolution",
      legend: t.resolutionLegend,
      options: choices.options.map((r) => ({ value: r, label: resolutionLabel(ctx, r, choices) })),
      selected,
    }) +
    note +
    `</div>`
  );
}

function formatShopDisplayName(shop: string): string {
  const base = shop.replace(/\.myshopify\.com$/, "");
  return (
    base
      .split(/[-_.]/)
      .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
      .join(" ") || shop
  );
}

function detailsScreen(
  ctx: ProxyContext,
  result: PortalOrderResult,
  model: DetailsModel,
  token: string,
  back: LookupValues,
  opts: { error?: string; values?: DetailsValues } = {},
): string {
  const t = COPY[ctx.lang];
  const values = opts.values ?? null;

  // 1. Identify selected line items
  const selectedIds = new Set<string>();
  if (values) {
    for (const id of values.selected) selectedIds.add(id);
  } else {
    for (const li of result.order.lineItems) {
      if (!li.excluded) selectedIds.add(li.id);
    }
  }

  // 2. Titles based on requestType
  let pageTitle: string = t.returnSummaryTitle;
  let itemsCardTitle: string = t.itemsReturning;
  let confirmBtnText: string = t.confirmReturnRequest;
  let badgeText = t.types.return.toUpperCase();
  if (result.requestType === "exchange") {
    pageTitle = t.exchangeSummaryTitle;
    itemsCardTitle = t.itemsExchanging;
    confirmBtnText = t.confirmExchangeRequest;
    badgeText = t.types.exchange.toUpperCase();
  } else if (result.requestType === "complaint") {
    pageTitle = t.complaintSummaryTitle;
    itemsCardTitle = t.itemsReporting;
    confirmBtnText = t.confirmComplaintRequest;
    badgeText = t.types.complaint.toUpperCase();
  }

  // 3. Line items in Card 1 & Price calculation
  const exchangeDifference = values ? exchangePriceDifference(result, values) : 0;
  let totalEstimated = 0;
  let hasValidPrice = false;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let orderCurrency = (result.order as any).currencyCode || "";

  const itemsHtml = result.order.lineItems
    .filter((li) => selectedIds.has(li.id))
    .map((li) => {
      const qty = values?.qty[li.id] || String(li.quantity);
      // Prefer what the customer actually paid (after discounts); that is what gets refunded.
      const numPrice = typeof li.paidUnitPrice === "number"
        ? li.paidUnitPrice
        : li.variantPrice ? parseFloat(li.variantPrice.replace(/[^0-9.]/g, "")) : NaN;
      if (!isNaN(numPrice)) {
        totalEstimated += numPrice * (parseInt(qty, 10) || 1);
        hasValidPrice = true;
      }
      if (!orderCurrency && li.variantPrice) {
        const m = li.variantPrice.match(/[A-Z]{3}/);
        if (m) orderCurrency = m[0];
      }

      const img = li.variantImage
        ? `<img src="${esc(li.variantImage.url)}" alt="${esc(li.variantImage.altText ?? li.title)}" class="glr-summary-item-img">`
        : `<div class="glr-summary-item-img glr-product-img--placeholder">📦</div>`;

      const reasonVal = values?.reason[li.id] || "";
      const reasonObj = model.reasons.find((r) => r.id === reasonVal);
      const reasonLabel = reasonObj ? reasonObj.label : "";
      const replacement = result.requestType === "exchange" && values?.replacementVariant[li.id]
        ? result.replacementOptions.find((option) => option.id === values.replacementVariant[li.id])
        : undefined;
      const replacementHtml = replacement
        ? `<div class="glr-summary-item-meta" style="display:flex;align-items:center;gap:8px;">
            ${replacement.imageUrl
              ? `<img src="${esc(replacement.imageUrl)}" alt="${esc(replacement.title)}" style="width:32px;height:32px;object-fit:cover;border-radius:6px;">`
              : `<span class="glr-product-img--placeholder" style="width:32px;height:32px;display:inline-flex;align-items:center;justify-content:center;border-radius:6px;">📦</span>`}
            <span>Replacement: ${esc(replacement.productTitle)} — ${esc(replacement.title)}</span>
            <strong style="margin-left:auto;">${esc(replacement.price.toFixed(2))}${orderCurrency ? ` ${esc(orderCurrency)}` : ""}</strong>
          </div>`
        : (result.requestType === "exchange" && values?.replacementVariant[li.id]
          ? `<div class="glr-summary-item-meta">Replacement: Selected variant</div>`
          : "");

      const priceFormatted = li.variantPrice
        ? li.variantPrice.includes(" ") || li.variantPrice.startsWith("$")
          ? li.variantPrice
          : `${li.variantPrice}${orderCurrency ? ` ${orderCurrency}` : ""}`
        : "";

      return `
        <div class="glr-summary-item">
          <div class="glr-summary-item-img-wrap">${img}</div>
          <div class="glr-summary-item-info">
            <div class="glr-summary-item-title-row">
              <strong class="glr-summary-item-title">${esc(li.title)}</strong>
              <span class="glr-type-badge">${esc(badgeText)}</span>
            </div>
            ${reasonLabel ? `<div class="glr-summary-item-meta">${esc(reasonLabel)}</div>` : ""}
            <div class="glr-summary-item-qty">Qty: ${esc(qty)}</div>
            ${replacementHtml}
          </div>
          ${priceFormatted ? `<div class="glr-summary-item-price">${esc(priceFormatted)}</div>` : ""}
        </div>
      `;
    })
    .join("");

  if (!orderCurrency) orderCurrency = "INR";
  // Return shipping fee: only refunds pay it, and only an estimate until the label exists.
  const returnFee = result.requestType === "return" && hasValidPrice
    ? computeReturnFee(model.settings, result.order.totalPrice ?? totalEstimated, totalEstimated)
    : 0;
  const originalShipping = result.requestType === "return" && model.settings.refundShippingCost
    ? result.order.shippingPrice ?? 0
    : 0;
  const itemsTotalText = `${totalEstimated.toFixed(2)} ${orderCurrency}`;
  const displayTotal = hasValidPrice
    ? `${Math.max(0, totalEstimated + originalShipping - returnFee).toFixed(2)} ${orderCurrency}`
    : result.order.lineItems[0]?.variantPrice
      ? `${result.order.lineItems[0].variantPrice}${orderCurrency ? ` ${orderCurrency}` : ""}`
      : `0.00 ${orderCurrency}`;

  // 4. Request details rows for Card 2
  const primaryReasonId = Object.values(values?.reason ?? {})[0] || (model.reasons[0]?.id ?? "");
  const reasonDetailsRows = Array.from(selectedIds)
    .map((id) => {
      const li = result.order.lineItems.find((item) => item.id === id);
      const reasonId = values?.reason[id] || primaryReasonId;
      const reason = model.reasons.find((item) => item.id === reasonId);
      const label = selectedIds.size > 1 ? `${li?.title ?? t.reasonLabel}: ${t.reasonLabel}` : t.reasonLabel;
      return `
        <div class="glr-details-row">
          <div class="glr-details-label-col">
            <span class="glr-details-icon">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#64748b" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                <path d="M20.59 13.41l-7.17 7.17a2 2 0 0 1-2.83 0L2 12V2h10l8.59 8.59a2 2 0 0 1 0 2.82z"/>
                <line x1="7" y1="7" x2="7.01" y2="7"/>
              </svg>
            </span>
            <span>${esc(label)}</span>
          </div>
          <div class="glr-details-value-col">${esc(reason?.label || "—")}</div>
        </div>
      `;
    })
    .join("");

  const primaryComment = Object.values(values?.comment ?? {}).find((c) => Boolean(c)) || "";

  const allPhotos = Array.from(new Set(Object.values(values?.photos ?? {}).flat().map((p) => p.url)))
    .map((u) => Object.values(values?.photos ?? {}).flat().find((p) => p.url === u))
    .filter(Boolean);

  const photosHtml =
    allPhotos.length > 0
      ? `<div class="glr-summary-photos">${allPhotos
          .map((p) => `<img src="${esc(p!.url)}" alt="${esc(p!.fileName || "Uploaded photo")}" class="glr-summary-photo-thumb">`)
          .join("")}</div>`
      : "";

  // 5. Hidden fields for submission
  const selectedInputs = Array.from(selectedIds)
    .map((id) => `<input type="hidden" name="selected" value="${esc(id)}">`)
    .join("\n");

  const qtyInputs = Array.from(selectedIds)
    .map((id) => {
      const li = result.order.lineItems.find((x) => x.id === id);
      const qty = values?.qty[id] || (li ? String(li.quantity) : "1");
      return `<input type="hidden" name="qty_${esc(id)}" value="${esc(qty)}">`;
    })
    .join("\n");

  const reasonInputs = Array.from(selectedIds)
    .map((id) => {
      const rId = values?.reason[id] || primaryReasonId;
      return `<input type="hidden" name="reason_${esc(id)}" value="${esc(rId)}">`;
    })
    .join("\n");

  const commentInputs = Array.from(selectedIds)
    .map((id) => {
      const c = values?.comment[id] || primaryComment;
      return `<input type="hidden" name="comment_${esc(id)}" value="${esc(c)}">`;
    })
    .join("\n");

  const photoInputs = Array.from(selectedIds)
    .map((id) => {
      const p = values?.photos[id] || allPhotos;
      return `<input type="hidden" name="photo_${esc(id)}" value="${esc(JSON.stringify(p))}">`;
    })
    .join("\n");

  const replacementInputs = result.requestType === "exchange"
    ? Array.from(selectedIds)
        .map((id) => `${
          `<input type="hidden" name="replacementVariant_${esc(id)}" value="${esc(values?.replacementVariant[id] || "")}">` +
          (values?.replacementProductTitle[id]
            ? `<input type="hidden" name="replacementProductTitle_${esc(id)}" value="${esc(values.replacementProductTitle[id])}">`
            : "") +
          (values?.replacementPrice[id]
            ? `<input type="hidden" name="replacementPrice_${esc(id)}" value="${esc(values.replacementPrice[id])}">`
            : "")
        }`)
        .join("\n")
    : "";

  // 6. Carry the chosen resolution into the final submission.
  let resolutionHtml = "";
  const resolutionPrompt = result.requestType === "return" ? t.refundMethodLegend : t.resolutionLegend;
  const chosenResolution = result.requestType === "exchange"
    ? ((values?.resolution === "refund" || values?.resolution === "store_credit") ? values.resolution : undefined)
    : values?.resolution
      ? pickResolution(model.choices, values.resolution)
      : model.choices.fixed;
  const creditBonus = chosenResolution === "store_credit"
    ? calculateStoreCreditBonus(totalEstimated, model.choices.storeCreditBonusPercent)
    : 0;
  const summaryDisplayTotal = chosenResolution === "store_credit" && hasValidPrice
    ? `${Math.max(0, Math.round((totalEstimated + originalShipping - returnFee + creditBonus) * 100) / 100).toFixed(2)} ${orderCurrency}`
    : displayTotal;
  if (result.requestType === "complaint") {
    const complaintResolution = chosenResolution ?? model.choices.options[0];
    if (complaintResolution) resolutionHtml = `<input type="hidden" name="resolution" value="${esc(complaintResolution)}">`;
  } else if ((result.requestType === "return" || result.requestType === "exchange") && chosenResolution) {
    resolutionHtml = `<input type="hidden" name="resolution" value="${esc(chosenResolution)}">`;
  } else if (result.requestType !== "exchange" && model.choices.fixed) {
    resolutionHtml = `<input type="hidden" name="resolution" value="${esc(model.choices.fixed)}">`;
  } else if (result.requestType !== "exchange" && model.choices.options.length > 1) {
    resolutionHtml = `
      <div class="glr-summary-card" style="margin-top:20px;">
        <h2 class="glr-summary-card-title">${esc(resolutionPrompt)}</h2>
        <div style="margin-top:12px;">
          ${radioGroup({
            name: "resolution",
            legend: "",
            options: model.choices.options.map((r) => ({ value: r, label: resolutionLabel(ctx, r, model.choices) })),
            selected: values?.resolution ?? model.choices.options[0],
          })}
        </div>
        ${model.choices.refundDeflected ? `<p class="glr-muted" style="margin-top:8px;font-size:13px;">${esc(t.refundDeflected)}</p>` : ""}
      </div>
    `;
  } else if (result.requestType !== "exchange" && model.choices.options.length === 1) {
    resolutionHtml = `<input type="hidden" name="resolution" value="${esc(values?.resolution || model.choices.options[0])}">`;
  }

  // 7. Navigation back form
  const changeFields = ctx.loggedInCustomerId
    ? `<input type="hidden" name="orderId" value="${esc(result.order.id)}">`
    : `<input type="hidden" name="orderNumber" value="${esc(back.orderNumber)}">
<input type="hidden" name="email" value="${esc(back.email)}">`;

  const backForm = `
    <form id="glr-back-form" method="post" action="?" style="display:none;">
      <input type="hidden" name="_stage" value="select_request_type">
      ${changeFields}
      <input type="hidden" name="requestType" value="${esc(result.requestType)}">
    </form>
  `;

  // 8. Submit form markup
  const shopDisplayName = formatShopDisplayName(ctx.shop);

  const submitFormInner = `
    <input type="hidden" name="orderToken" value="${esc(token)}">
    <input type="hidden" name="orderNumber" value="${esc(back.orderNumber)}">
    <input type="hidden" name="email" value="${esc(back.email)}">
    ${selectedInputs}
    ${qtyInputs}
    ${reasonInputs}
    ${commentInputs}
    ${photoInputs}
    ${replacementInputs}
    ${resolutionHtml}

    ${result.requestType !== "complaint" ? `<div class="glr-refund-banner">
      <div class="glr-refund-banner-left">
        <div class="glr-refund-banner-icon">
          <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="#181818" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
            <rect x="2" y="5" width="20" height="14" rx="3"/>
            <line x1="2" y1="10" x2="22" y2="10"/>
          </svg>
        </div>
        <span>${esc(result.requestType === "exchange"
          ? exchangeDifference < 0 ? (chosenResolution === "store_credit" ? "Estimated store credit" : "Refund due") : "Exchange price difference"
          : chosenResolution === "store_credit" ? "Estimated store credit" : t.estimatedRefund)}</span>
      </div>
      <div class="glr-refund-banner-amount">${esc(result.requestType === "exchange"
        ? `${Math.abs(exchangeDifference).toFixed(2)} ${orderCurrency}`
        : summaryDisplayTotal)}</div>
    </div>
    ${returnFee > 0 || originalShipping > 0 || creditBonus > 0
      ? `<div class="glr-refund-breakdown">
      <div class="glr-refund-breakdown-row"><span>${esc(t.itemsValue)}</span><span>${esc(itemsTotalText)}</span></div>
      ${originalShipping > 0 ? `<div class="glr-refund-breakdown-row"><span>Original shipping</span><span>+ ${esc(`${originalShipping.toFixed(2)} ${orderCurrency}`)}</span></div>` : ""}
      ${creditBonus > 0 ? `<div class="glr-refund-breakdown-row"><span>Store credit bonus (${model.choices.storeCreditBonusPercent}%)</span><span>+ ${esc(`${creditBonus.toFixed(2)} ${orderCurrency}`)}</span></div>` : ""}
      ${returnFee > 0 ? `<div class="glr-refund-breakdown-row"><span>${esc(t.returnShippingFee)}</span><span>− ${esc(`${returnFee.toFixed(2)} ${orderCurrency}`)}</span></div>` : ""}
    </div>`
      : ""}
    <div class="glr-refund-disclaimer">${esc(returnFee > 0 ? t.refundFeeDisclaimer : t.refundDisclaimer)}</div>` : ""}

    <button type="submit" class="glr-confirm-btn">${esc(confirmBtnText)}</button>

    <div class="glr-summary-policy-footer">
      ${esc(t.agreePolicy(shopDisplayName))}<a href="?policy=return" class="glr-summary-policy-link">${esc(t.returnPolicy).toLowerCase()}.</a>
    </div>
  `;

  const submitForm = form(ctx, "submit", submitFormInner, { multipart: true });

  const body = `
    ${errorBox(opts.error)}
    ${backForm}

    <div>
      <button type="button" class="glr-back-btn" onclick="if (window.history.length > 1) { window.history.back(); } else { document.getElementById('glr-back-form').submit(); }">
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
          <polyline points="15 18 9 12 15 6"></polyline>
        </svg>
        <span>${esc(t.backToDetails)}</span>
      </button>

      <h1 class="glr-summary-title">${esc(pageTitle)}</h1>
      <div class="glr-summary-order">
        <span>${esc(t.order)}</span>
        <span class="glr-order-pill">${esc(result.order.name)}</span>
      </div>
    </div>

    <div class="glr-summary-card">
      <div class="glr-summary-card-header">
        <div>
          <h2 class="glr-summary-card-title">${esc(itemsCardTitle)}</h2>
          <div class="glr-summary-card-count">${esc(t.itemsCount(selectedIds.size))}</div>
        </div>
        <button type="button" class="glr-summary-edit-btn" onclick="if (window.history.length > 1) { window.history.back(); } else { document.getElementById('glr-back-form').submit(); }">
          ${esc(t.edit)}
        </button>
      </div>
      <div class="glr-summary-items-list">
        ${itemsHtml}
      </div>
    </div>

    <div class="glr-summary-card">
      <h2 class="glr-summary-card-title" style="margin-bottom:16px;">${esc(t.requestDetailsHeading)}</h2>
      <div class="glr-details-list">
        <div class="glr-details-row">
          <div class="glr-details-label-col">
            <span class="glr-details-icon">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#64748b" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                <path d="M7 10h14l-4-4"/>
                <path d="M17 14H3l4 4"/>
              </svg>
            </span>
            <span>${esc(t.requestTypeLabel)}</span>
          </div>
          <div class="glr-details-value-col">${esc(t.types[result.requestType])}</div>
        </div>

        ${result.requestType === "return" && chosenResolution ? `
        <div class="glr-details-row">
          <div class="glr-details-label-col"><span>${esc(t.refundMethodLabel)}</span></div>
          <div class="glr-details-value-col">${esc(resolutionLabel(ctx, chosenResolution, model.choices, false))}</div>
        </div>` : ""}

        ${reasonDetailsRows}

        <div class="glr-details-row">
          <div class="glr-details-label-col">
            <span class="glr-details-icon">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#64748b" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/>
              </svg>
            </span>
            <span>${esc(t.commentLabel)}</span>
          </div>
          <div class="glr-details-value-col">${esc(primaryComment || "—")}</div>
        </div>

        ${
          photosHtml
            ? `
          <div class="glr-details-row">
            <div class="glr-details-label-col">
              <span class="glr-details-icon">
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#64748b" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                  <rect x="3" y="3" width="18" height="18" rx="2" ry="2"/>
                  <circle cx="8.5" cy="8.5" r="1.5"/>
                  <polyline points="21 15 16 10 5 21"/>
                </svg>
              </span>
              <span>${esc(t.uploadedPhotosLabel)}</span>
            </div>
            <div class="glr-details-value-col">${photosHtml}</div>
          </div>
        `
            : ""
        }
      </div>
    </div>

    ${submitForm}
  `;

  return page({
    title: pageTitle,
    body,
    isSummaryPage: true,
    lang: ctx.lang,
    customization: getReturnFormCustomization(model.settings),
  });
}

async function verifiedScreen(
  ctx: ProxyContext,
  result: PortalOrderResult,
  token: string,
  back: LookupValues,
  formData?: FormData,
): Promise<string> {
  const model = await loadDetailsModel(ctx, result);
  const values = formData ? await readDetailsValues(formData) : undefined;
  if (values && formData) {
    const sharedComment = String(formData.get("comment") || "").trim();
    if (sharedComment) {
      for (const id of values.selected) values.comment[id] = sharedComment;
    }
  }
  if (values && result.requestType === "exchange") {
    for (const id of values.selected) {
      const replacementId = values.replacementVariant[id];
      if (result.replacementOptions.some((option) => option.id === replacementId)) continue;
      const productTitle = values.replacementProductTitle[id];
      if (!replacementId || !productTitle) continue;
      const searchedOptions = await loadReplacementOptions(ctx.shop, productTitle);
      const replacement = searchedOptions.find((option) => option.id === replacementId);
      if (replacement) result.replacementOptions.push(replacement);
      else if (Number.isFinite(Number(values.replacementPrice[id]))) {
        result.replacementOptions.push({
          id: replacementId,
          productId: "",
          title: "",
          productTitle,
          price: Number(values.replacementPrice[id]),
        });
      }
    }
  }
  if (values && (result.requestType === "return" || (result.requestType === "exchange" && exchangePriceDifference(result, values) < 0))) {
    return refundMethodScreen(ctx, result, model, token, back, values);
  }
  return detailsScreen(ctx, result, model, token, back, { values });
}

function refundMethodScreen(
  ctx: ProxyContext,
  result: PortalOrderResult,
  model: DetailsModel,
  token: string,
  back: LookupValues,
  values: DetailsValues,
  error?: string,
): string {
  const t = COPY[ctx.lang];
  const selectedIds = Array.from(values.selected);
  const preservedInputs = selectedIds.map((id) => {
    const item = result.order.lineItems.find((lineItem) => lineItem.id === id);
    return `
      <input type="hidden" name="selected" value="${esc(id)}">
      <input type="hidden" name="qty_${esc(id)}" value="${esc(values.qty[id] || item?.quantity || 1)}">
      <input type="hidden" name="reason_${esc(id)}" value="${esc(values.reason[id] || "")}">
      <input type="hidden" name="comment_${esc(id)}" value="${esc(values.comment[id] || "")}">
      <input type="hidden" name="photo_${esc(id)}" value="${esc(JSON.stringify(values.photos[id] || []))}">
      ${result.requestType === "exchange" ? `<input type="hidden" name="replacementVariant_${esc(id)}" value="${esc(values.replacementVariant[id] || "")}">` : ""}
      ${result.requestType === "exchange" && values.replacementProductTitle[id] ? `<input type="hidden" name="replacementProductTitle_${esc(id)}" value="${esc(values.replacementProductTitle[id])}">` : ""}
      ${result.requestType === "exchange" && values.replacementPrice[id] ? `<input type="hidden" name="replacementPrice_${esc(id)}" value="${esc(values.replacementPrice[id])}">` : ""}
    `;
  }).join("");
  const resolutionOptions = result.requestType === "exchange" ? ["refund", "store_credit"] as Resolution[] : model.choices.options;
  const selectedResolution = values.resolution || (result.requestType === "exchange" ? "refund" : model.choices.fixed || resolutionOptions[0] || "");
  const selectedItemsSubtotal = selectedIds.reduce((total, id) => {
    const item = result.order.lineItems.find((lineItem) => lineItem.id === id);
    if (!item) return total;
    const unitPrice = typeof item.paidUnitPrice === "number"
      ? item.paidUnitPrice
      : item.variantPrice ? parseFloat(item.variantPrice.replace(/[^0-9.]/g, "")) : NaN;
    if (!Number.isFinite(unitPrice)) return total;
    return total + unitPrice * (Number(values.qty[id]) || item.quantity || 1);
  }, 0);
  const exchangeRefundAmount = Math.max(0, -exchangePriceDifference(result, values));
  const creditBonus = calculateStoreCreditBonus(selectedItemsSubtotal, model.choices.storeCreditBonusPercent);
  const originalShipping = model.settings.refundShippingCost ? result.order.shippingPrice ?? 0 : 0;
  const returnFee = computeReturnFee(
    model.settings,
    result.order.totalPrice ?? selectedItemsSubtotal,
    selectedItemsSubtotal,
  );
  const creditAmount = result.requestType === "exchange"
    ? Math.max(0, Math.round((exchangeRefundAmount + creditBonus) * 100) / 100)
    : Math.max(0, Math.round((selectedItemsSubtotal + originalShipping - returnFee + creditBonus) * 100) / 100);
  const formattedCreditAmount = result.order.currencyCode
    ? new Intl.NumberFormat("en", {
        style: "currency",
        currency: result.order.currencyCode,
        minimumFractionDigits: 0,
        maximumFractionDigits: 2,
      }).format(creditAmount)
    : creditAmount.toFixed(2);
  const methodControl = resolutionOptions.length > 1
    ? radioGroup({
        name: "resolution",
        legend: "",
        options: resolutionOptions.map((resolution) => ({
          value: resolution,
          label: resolutionLabel(ctx, resolution, model.choices),
          labelHtml: resolution === "refund"
            ? `Refund to the original payment method<br><small class="glr-choice-note">Please note: The return fee will be deducted from your refund</small>`
            : resolution === "store_credit"
              ? `Store Credit: ${esc(formattedCreditAmount)}<br><small class="glr-choice-note">Includes an additional 10% of your return value.</small>`
              : undefined,
        })),
        selected: selectedResolution,
      })
    : `<input type="hidden" name="resolution" value="${esc(selectedResolution)}">
      <p>${esc(resolutionLabel(ctx, (model.choices.fixed || resolutionOptions[0]) as Resolution, model.choices, false))}</p>`;
  const creditPreview = resolutionOptions.includes("store_credit")
    ? `<div id="glr-store-credit-preview" role="status" style="${selectedResolution === "store_credit" ? "" : "display:none;"}margin-top:12px;">
        Estimated store credit amount: <strong>${creditAmount.toFixed(2)} ${esc(result.order.currencyCode || "")}</strong>
        ${creditBonus > 0 ? `(includes ${creditBonus.toFixed(2)} ${esc(result.order.currencyCode || "")} bonus)` : ""}
      </div>
      <script>
        (function() {
          var preview = document.getElementById('glr-store-credit-preview');
          if (!preview) return;
          function updateCreditPreview() {
            var selected = document.querySelector('input[name="resolution"]:checked');
            preview.style.display = selected && selected.value === 'store_credit' ? 'block' : 'none';
          }
          document.querySelectorAll('input[name="resolution"]').forEach(function(input) {
            input.addEventListener('change', updateCreditPreview);
          });
          updateCreditPreview();
        })();
      </script>`
    : "";
  const contextInputs = `
    <input type="hidden" name="orderToken" value="${esc(token)}">
    <input type="hidden" name="orderNumber" value="${esc(back.orderNumber || "")}">
    <input type="hidden" name="email" value="${esc(back.email || "")}">
    ${preservedInputs}
  `;
  const selectionForm = form(ctx, "select_refund_method", `${contextInputs}
    ${methodControl}
    ${creditPreview}
    <button type="submit" class="glr-confirm-btn">${esc(t.next)}</button>
  `);
  const changeFields = ctx.loggedInCustomerId
    ? `<input type="hidden" name="orderId" value="${esc(result.order.id)}">`
    : `<input type="hidden" name="orderNumber" value="${esc(back.orderNumber || "")}">
       <input type="hidden" name="email" value="${esc(back.email || "")}">`;
  const backForm = form(ctx, "select_request_type", `${changeFields}
    <input type="hidden" name="requestType" value="${esc(result.requestType)}">
    ${preservedInputs}
  `, { className: "glr-hidden", });

  return page({
    title: result.requestType === "exchange" ? "Choose your refund method" : t.refundMethodLegend,
    body: `${errorBox(error)}
      <button type="button" class="glr-back-btn" onclick="this.nextElementSibling.submit()">${esc(t.backToDetails)}</button>
      ${backForm}
      <div class="glr-summary-card"><h2 class="glr-summary-card-title">${esc(result.requestType === "exchange" ? "Choose your refund method" : t.refundMethodLegend)}</h2>${selectionForm}</div>`,
    isSummaryPage: true,
    lang: ctx.lang,
    customization: getReturnFormCustomization(model.settings),
  });
}

function confirmationScreen(
  ctx: ProxyContext,
  requestNumber: string,
  requestType: ProxyRequestType,
  requireItemReturn: boolean,
  labelUrl?: string | null,
  settings?: { labelTimingPerMarket?: string | null },
): string {
  const t = COPY[ctx.lang];
  const next =
    requestType === "complaint"
      ? requireItemReturn
        ? t.complaintReturnItem
        : t.complaintKeepItem
      : requestType === "exchange"
        ? t.nextExchange
        : t.nextReturn;

  const cardHtml = `
    <div class="glr-conf-card">
      <div class="glr-conf-icon-wrap">
        <svg width="76" height="76" viewBox="0 0 76 76" fill="none">
          <circle cx="38" cy="42" r="28" fill="#F3F4F6" fill-opacity="0.7"/>
          <circle cx="38" cy="42" r="16" stroke="#181818" stroke-width="2.2" fill="#FFFFFF"/>
          <path d="M31 42L36 47L45 37" stroke="#181818" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>
          <line x1="58" y1="18" x2="64" y2="12" stroke="#181818" stroke-width="2.2" stroke-linecap="round"/>
          <line x1="50" y1="17" x2="53" y2="10" stroke="#181818" stroke-width="2.2" stroke-linecap="round"/>
          <line x1="62" y1="26" x2="69" y2="26" stroke="#181818" stroke-width="2.2" stroke-linecap="round"/>
        </svg>
      </div>

      <h2 class="glr-conf-title">${esc(t.confirmedHeading)}</h2>

      <div class="glr-conf-number-strip">
        <div class="glr-conf-number-left">
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#181818" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
            <path d="M2 9a3 3 0 0 1 0 6v2a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-2a3 3 0 0 1 0-6V7a2 2 0 0 0-2-2H4a2 2 0 0 0-2 2z"/>
          </svg>
          <span>${esc(t.requestNumber)}</span>
        </div>
        <div class="glr-conf-divider"></div>
        <strong class="glr-conf-number-value">${esc(requestNumber)}</strong>
      </div>

      <p class="glr-conf-next-text">${esc(next)}</p>

      ${labelUrl ? `<div style="margin: 0 auto 20px auto;"><a href="${esc(labelUrl)}" target="_blank" rel="noreferrer" class="button button--secondary">Download return label</a></div>` : ""}

      <div class="glr-conf-email-banner">
        <div class="glr-conf-email-icon">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#181818" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
            <path d="M4 4h16c1.1 0 2 .9 2 2v12c0 1.1-.9 2-2 2H4c-1.1 0-2-.9-2-2V6c0-1.1.9-2 2-2z"/>
            <polyline points="22,6 12,13 2,6"/>
          </svg>
        </div>
        <span>${esc(t.confirmedEmail)}</span>
      </div>

      <div style="text-align:center;">
        <a class="glr-conf-btn" href="?">
          <span>${esc(t.startAnother)}</span>
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
            <line x1="5" y1="12" x2="19" y2="12"/>
            <polyline points="12 5 19 12 12 19"/>
          </svg>
        </a>
      </div>
    </div>
  `;

  return page({
    title: t.title,
    lead: t.lead,
    body: cardHtml,
    isTypeSelectPage: true,
    lang: ctx.lang,
    customization: getReturnFormCustomization(settings),
  });
}

// ---------------------------------------------------------------------------
// Handlers
// ---------------------------------------------------------------------------

async function handleGuestLookup(request: Request, ctx: ProxyContext, formData: FormData) {
  const orderNumber = String(formData.get("orderNumber") || "").trim();
  const email = String(formData.get("email") || "").trim();
  const values: LookupValues = { orderNumber, email };

  if (!orderNumber || !email) {
    return await startScreen(ctx, { error: portalErrorCodeToMessage("INVALID_INPUT"), values });
  }

  // Two buckets: per client IP + shop, and per shop + order number so a single
  // order can't be brute-forced from many IPs.
  const normalizedOrder = orderNumber.replace(/^#/, "").toLowerCase();
  if (
    !checkRateLimit(`proxy:${clientIp(request)}:${ctx.shop}`) ||
    !checkRateLimit(`proxy-order:${ctx.shop}:${normalizedOrder}`)
  ) {
    return await startScreen(ctx, { error: portalErrorCodeToMessage("RATE_LIMITED"), values });
  }

  // Basic validation: check order exists, email matches, order is fulfilled
  // (exclusions and deadline will be checked after request type is selected)
  const basicResult = await lookupAndValidateOrderBasic(ctx.shop, orderNumber, email);
  if (!basicResult.ok) {
    return await startScreen(ctx, { error: lookupErrorMessage(ctx, basicResult.code), values });
  }

  const settings = await getOrCreateSettings(ctx.shop);
  return orderFoundScreen(ctx, basicResult, values, {}, settings);
}

function lookupErrorMessage(ctx: ProxyContext, code: string): string {
  return code === "ORDER_NOT_FOUND" || code === "EMAIL_MISMATCH" || code === "SHOP_REQUIRED"
    ? COPY[ctx.lang].notFound
    : portalErrorCodeToMessage(code as Parameters<typeof portalErrorCodeToMessage>[0]);
}

function orderFoundScreen(
  ctx: ProxyContext,
  result: PortalOrderResult,
  back: LookupValues,
  opts: { error?: string } = {},
  settings?: { labelTimingPerMarket?: string | null; claimRequiresPhoto?: boolean; claimMinPhotos?: number; claimMinCommentLength?: number },
): string {
  const order = result.order;
  const t = COPY[ctx.lang];

  // 1. Order meta strip
  const deadlineDate = formatDate(result.deadline);
  const summary = `<div class="glr-order-meta-strip">
  <div class="glr-meta-item">
    <span class="glr-meta-label">${esc(t.order)}</span>
    <strong class="glr-meta-value">${esc(order.name)}</strong>
  </div>
  <div class="glr-meta-item">
    <span class="glr-meta-label">${esc(t.purchaseDate ?? "Purchase date")}</span>
    <strong class="glr-meta-value">${esc(formatDate(order.createdAt))}</strong>
  </div>
  <div class="glr-meta-item">
    <span class="glr-meta-label">${esc(t.deadline)}</span>
    <strong class="glr-meta-value">${esc(deadlineDate)}</strong>
  </div>
</div>`;

  // 2. Product item cards
  const eligibleItems = order.lineItems.filter((li) => !li.excluded);
  const productList = eligibleItems
    .map((li, index) => {
      const img = li.variantImage
        ? `<img src="${esc(li.variantImage.url)}" alt="${esc(li.variantImage.altText ?? li.title)}" class="glr-product-img">`
        : `<div class="glr-product-img glr-product-img--placeholder">📦</div>`;
      const price = li.variantPrice
        ? `<div class="glr-product-cost">${esc(li.variantPrice)}</div>`
        : "";
      return `
        <div class="glr-product-card">
          <input type="checkbox" name="selected" value="${esc(li.id)}" class="glr-product-select" aria-label="Select ${esc(li.title)}" ${eligibleItems.length === 1 ? "checked" : ""} ${index === 0 ? "required" : ""}>
          <div class="glr-product-thumb-wrap">${img}</div>
          <div class="glr-product-details">
            <strong class="glr-product-name">${esc(li.title)}</strong>
            <span class="glr-product-quantity">Qty: ${esc(String(li.quantity))}</span>
            ${price}
            <label style="display:flex;align-items:center;gap:8px;font-size:12px;color:#475569;">
              Return quantity
              <input type="number" name="qty_${esc(li.id)}" value="${esc(String(li.quantity))}" min="1" max="${esc(String(li.quantity))}" step="1" disabled style="width:72px;height:34px;padding:4px 8px;border:1px solid #cbd5e1;border-radius:6px;">
            </label>
          </div>
        </div>
      `;
    })
    .join("");
  const productsHtml = productList || `<p class="glr-muted">${esc(t.noEligibleItems ?? "No eligible items.")}</p>`;

  const deadlineTime = new Date(result.deadline).getTime();
  const deadlineFormatted = deadlineDate;
  const daysLeft = Math.max(0, Math.ceil((deadlineTime - Date.now()) / (24 * 60 * 60 * 1000)));
  const deadlineNoticeText = `You have until <strong>${esc(deadlineFormatted)}</strong> to request a return or exchange (${daysLeft} days).`;

  const deadlineBanner = `<div class="glr-deadline-banner">
  <svg class="glr-clock-icon" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#181818" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="flex-shrink:0;">
    <circle cx="12" cy="12" r="10"/>
    <polyline points="12 6 12 12 16 14"/>
  </svg>
  <span>${deadlineNoticeText}</span>
</div>`;

  // 4. Request type interactive cards
  const typeCards = `
<div class="glr-type-select-heading">${esc(t.requestType)}</div>
<div class="glr-type-cards">
  <label class="glr-type-card glr-type-card--selected" data-type="return">
    <input type="radio" name="requestType" value="return" checked required>
    <div class="glr-type-card-header">
      <div class="glr-radio-circle"></div>
      <div class="glr-type-icon">
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#111827" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
          <path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z"/>
          <polyline points="3.27 6.96 12 12.01 20.73 6.96"/>
          <line x1="12" y1="22.08" x2="12" y2="12"/>
        </svg>
      </div>
    </div>
    <div class="glr-type-content">
      <div class="glr-type-name">${esc(t.types.return)}</div>
      <div class="glr-type-desc">${esc(t.typeDescriptions.return)}</div>
    </div>
  </label>
  <label class="glr-type-card" data-type="exchange">
    <input type="radio" name="requestType" value="exchange" required>
    <div class="glr-type-card-header">
      <div class="glr-radio-circle"></div>
      <div class="glr-type-icon">
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#111827" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
          <path d="M4 8h14M14 4l4 4-4 4M20 16H6M10 12l-4 4 4 4"/>
        </svg>
      </div>
    </div>
    <div class="glr-type-content">
      <div class="glr-type-name">${esc(t.types.exchange)}</div>
      <div class="glr-type-desc">${esc(t.typeDescriptions.exchange)}</div>
    </div>
  </label>
  <input type="radio" name="requestType" value="complaint" style="display:none;">
</div>`;

  const replacementSection = eligibleItems.length > 0 ? `
    <div id="glr-replacement-section" class="glr-field-block" style="display:none; margin-top:20px;">
      <label class="glr-form-label">Choose your replacement</label>
      <div class="glr-replacement-picker">
        <input type="search" id="glr-replacement-search" class="glr-custom-input" placeholder="Search products or variants" autocomplete="off" aria-controls="glr-replacement-product-list" aria-expanded="false" style="margin-bottom:10px;">
        <div id="glr-replacement-product-list" class="glr-replacement-dropdown" role="listbox"></div>
      </div>
      <div class="glr-replacement-groups">
        ${eligibleItems.map((li) => `
          <div class="glr-replacement-group" data-replacement-item="${esc(li.id)}" data-replacement-product="${esc(li.productId)}">
            <div class="glr-replacement-for">Choose a replacement for <strong>${esc(li.title)}</strong></div>
            <div class="glr-replacement-options">
              ${(result.replacementOptions.filter((option) => option.productId === li.productId)).map((option) => `
                <label class="glr-replacement-option" data-search="${esc(`${option.productTitle} ${option.title}`.toLowerCase())}">
                  <input type="radio" name="replacementVariant_${esc(li.id)}" value="${esc(option.id)}" class="glr-replacement-option-input" data-item-id="${esc(li.id)}" disabled required>
                  ${option.imageUrl ? `<img src="${esc(option.imageUrl)}" alt="${esc(option.title)}" class="glr-replacement-image">` : `<span class="glr-replacement-image glr-replacement-image--empty">📦</span>`}
                  <span class="glr-replacement-option-info">
                    <strong>${esc(option.productTitle)}</strong>
                    <span>${esc(option.title)}</span>
                  </span>
                  <span class="glr-replacement-price">${esc(option.price.toFixed(2))}</span>
                </label>
              `).join("")}
            </div>
          </div>
        `).join("")}
      </div>
    </div>
  ` : "";

  // 5. Reasons for each request type. Complaint reasons are chosen from the return reason list.
  const requestTypes: ProxyRequestType[] = ["return", "exchange"];
  const reasonSections = requestTypes.map((rt) => {
    const reasons = (result.reasons || []).filter((r) => {
      const applies = r.appliesTo.split(",").map((x) => x.trim().toLowerCase());
      const complaintOnly = applies.includes("complaint")
        && !applies.includes("return")
        && !applies.includes("exchange")
        && !applies.includes("any");
      return applies.includes(rt) || applies.includes("any") || (rt === "return" && complaintOnly);
    });
    if (reasons.length === 0) return "";
    const orderWithSubReasons = (list: typeof reasons) => {
      const topLevel = list.filter((r) => !r.parentLabel);
      const children = list.filter((r) => Boolean(r.parentLabel));
      const placed = new Set<string>();
      const ordered: typeof reasons = [];
      for (const parent of topLevel) {
        ordered.push(parent);
        for (const child of children) {
          if (child.parentLabel!.toLowerCase() === parent.labelEn.toLowerCase()) {
            ordered.push(child);
            placed.add(child.id);
          }
        }
      }
      for (const child of children) {
        if (!placed.has(child.id)) ordered.push(child);
      }
      return ordered;
    };
    const toOptionHtml = (r: (typeof reasons)[number]) => {
      const applies = r.appliesTo.split(",").map((x) => x.trim().toLowerCase());
      const complaintOnly = applies.includes("complaint")
        && !applies.includes("return")
        && !applies.includes("exchange")
        && !applies.includes("any");
      const optionType = complaintOnly ? "complaint" : applies.includes("any") || applies.includes("complaint") ? "both" : rt;
      const labelHtml = r.parentLabel ? `&nbsp;&nbsp;&nbsp;&#8627; ${esc(r.labelEn)}` : esc(r.labelEn);
      const subAttr = r.parentLabel ? ` data-sub-label="${esc(r.labelEn)}"` : "";
      return `<option value="${esc(r.id)}" data-request-type="${optionType}"${subAttr}>${labelHtml}</option>`;
    };
    let reasonOptions: string;
    if (rt === "return") {
      const returnGroup = orderWithSubReasons(reasons.filter((r) => {
        const applies = r.appliesTo.split(",").map((x) => x.trim().toLowerCase());
        return applies.includes("return") || applies.includes("any") || !applies.includes("complaint");
      }));
      const complaintGroup = orderWithSubReasons(reasons.filter((r) => {
        const applies = r.appliesTo.split(",").map((x) => x.trim().toLowerCase());
        return applies.includes("complaint") && !applies.includes("return") && !applies.includes("exchange") && !applies.includes("any");
      }));
      reasonOptions = [
        returnGroup.length ? `<optgroup label="${esc(t.types.return)}">${returnGroup.map(toOptionHtml).join("")}</optgroup>` : "",
        complaintGroup.length ? `<optgroup label="${esc(t.types.complaint)}">${complaintGroup.map(toOptionHtml).join("")}</optgroup>` : "",
      ].join("");
    } else {
      reasonOptions = orderWithSubReasons(reasons).map(toOptionHtml).join("");
    }
    const reasonItems = order.lineItems
      .filter((li) => !li.excluded)
      .map((li) => `
        <div class="glr-field-block glr-reason-item" data-item-id="${esc(li.id)}" style="display: none;">
          <label class="glr-form-label">${esc(t.reason)} <span class="glr-required">*</span></label>
          <div class="glr-select-wrap">
            <select name="reason_${esc(li.id)}" class="glr-custom-select" required>
              <option value="">${esc(t.chooseReason)}</option>
              ${reasonOptions}
            </select>
            <svg class="glr-select-chevron" width="12" height="7" viewBox="0 0 12 7" fill="none">
              <path d="M1 1L6 6L11 1" stroke="#6B7280" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/>
            </svg>
          </div>
        </div>
      `)
      .join("");
    return `
      <div class="glr-reason-section glr-reason-section--${rt}" data-request-type="${rt}" style="${rt === "return" ? "display: block;" : "display: none;"}">
        ${reasonItems}
      </div>
    `;
  }).join("");

  // 7. Hidden fields
  const hiddenFields = ctx.loggedInCustomerId
    ? `<input type="hidden" name="orderId" value="${esc(order.id)}">`
    : `<input type="hidden" name="orderNumber" value="${esc(back.orderNumber)}">
<input type="hidden" name="email" value="${esc(back.email)}">`;

  // 8. Comment & photo blocks
  const returnAttachConfig = getReturnImageCommentConfig(settings);
  const photoInstructionsText = returnAttachConfig.includeInstructions && returnAttachConfig.instructions
    ? `<div style="font-size:12px;color:#6b7280;margin-bottom:8px;">${esc(returnAttachConfig.instructions)}</div>`
    : "";

  const commentSection = `
    <div class="glr-field-block return-comment-row">
      <label class="glr-form-label">${esc(COPY[ctx.lang].comment)}</label>
      <div class="glr-textarea-wrap">
        <textarea
          id="glr-comment-field"
          name="comment"
          rows="3"
          maxlength="500"
          class="glr-custom-textarea"
          placeholder="${esc(COPY[ctx.lang].commentMin(3))}"
        ></textarea>
      </div>
      <div class="glr-char-counter" id="glr-char-count">0 / 500</div>
      <div id="glr-complaint-comment-error" role="alert" style="display:none; margin-top:8px; color:#b42318; font-size:13px;"></div>
    </div>
  `;

  const photoSection = `
    <div class="glr-field-block return-photo-row">
      <label class="glr-form-label">${esc(COPY[ctx.lang].photos)}</label>
      ${photoInstructionsText}
      <div class="glr-dropzone" id="glr-dropzone">
        <div class="glr-dropzone-icon">
          <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="#6B7280" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">
            <rect x="3" y="3" width="18" height="18" rx="2" ry="2"/>
            <circle cx="8.5" cy="8.5" r="1.5"/>
            <polyline points="21 15 16 10 5 21"/>
          </svg>
        </div>
        <div class="glr-dropzone-text">
          <strong class="glr-dropzone-title">${esc(t.dragAndDrop)}</strong>
          <span class="glr-dropzone-subtitle">${esc(COPY[ctx.lang].photosHint)} ${esc(COPY[ctx.lang].photosMin(1))}</span>
        </div>
        <button type="button" class="glr-dropzone-btn">${esc(t.chooseFilesBtn)}</button>
        <input type="file" id="glr-photo-input" name="photo" accept="image/*" multiple style="display:none;">
      </div>
      <div id="glr-files-selected-text" style="display:none; margin-top:6px; font-size:12px; color:#111827; font-weight:500;"></div>
      <div id="glr-complaint-photo-error" role="alert" style="display:none; margin-top:8px; color:#b42318; font-size:13px;"></div>
    </div>
  `;

  // 9. Submit button
  const submitButton = `
    <div class="glr-submit-row">
      <button type="submit" class="glr-submit-request-btn">
        <span>${esc(t.submitRequest ?? "Submit request")}</span>
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
          <line x1="5" y1="12" x2="19" y2="12"/>
          <polyline points="12 5 19 12 12 19"/>
        </svg>
      </button>
    </div>
  `;

  // 10. Client script
  const clientScript = `
<script>
  (function() {
    function initTypeSelect() {
      var returnAttachConfig = ${JSON.stringify(returnAttachConfig)};
      var complaintPhotoConfig = { required: ${settings?.claimRequiresPhoto === true}, minPhotos: ${Math.max(1, settings?.claimMinPhotos ?? 1)} };
      var complaintCommentMinLength = ${Math.max(0, settings?.claimMinCommentLength ?? 20)};
      var cards = document.querySelectorAll('.glr-type-card');
      var sections = document.querySelectorAll('.glr-reason-section');
      var commentRows = document.querySelectorAll('.return-comment-row');
      var photoRows = document.querySelectorAll('.return-photo-row');
      var commentField = document.getElementById('glr-comment-field');
      var charCount = document.getElementById('glr-char-count');
      var complaintCommentError = document.getElementById('glr-complaint-comment-error');
      var fileInput = document.getElementById('glr-photo-input');
      var fileInfo = document.getElementById('glr-files-selected-text');
      var complaintPhotoError = document.getElementById('glr-complaint-photo-error');
      var dropzone = document.getElementById('glr-dropzone');
      var itemCheckboxes = document.querySelectorAll('input[name="selected"]');
      var reasonFields = document.querySelectorAll('.glr-reason-item');
      var replacementSection = document.getElementById('glr-replacement-section');
      var replacementSearch = document.getElementById('glr-replacement-search');
      var replacementDropdown = document.getElementById('glr-replacement-product-list');
      var replacementInputs = document.querySelectorAll('.glr-replacement-option-input');

      function updateItemSelection() {
        var hasSelection = Array.from(itemCheckboxes).some(function(input) { return input.checked; });
        var checkedType = document.querySelector('input[name="requestType"]:checked');
        var selectedType = checkedType ? checkedType.value : 'return';
        if (itemCheckboxes.length) itemCheckboxes[0].required = !hasSelection;
        itemCheckboxes.forEach(function(checkbox) {
          var quantityInput = document.querySelector('input[name="qty_' + checkbox.value + '"]');
          if (quantityInput) {
            quantityInput.disabled = !checkbox.checked;
            quantityInput.required = checkbox.checked;
          }
        });
        reasonFields.forEach(function(field) {
          var checkbox = Array.from(itemCheckboxes).find(function(input) {
            return input.value === field.dataset.itemId;
          });
          var selected = checkbox && checkbox.checked;
          var reasonSectionType = selectedType === 'complaint' ? 'return' : selectedType;
          var typeMatches = field.parentElement && field.parentElement.dataset.requestType === reasonSectionType;
          var visible = Boolean(selected && typeMatches);
          field.style.display = visible ? 'block' : 'none';
          var reasonSelect = field.querySelector('select');
          if (reasonSelect) reasonSelect.required = visible;
        });
        if (replacementSection) {
          var showReplacement = selectedType === 'exchange';
          replacementSection.style.display = showReplacement ? 'block' : 'none';
          replacementInputs.forEach(function(input) {
            var checkbox = Array.from(itemCheckboxes).find(function(item) { return item.value === input.dataset.itemId; });
            input.disabled = !showReplacement || !checkbox || !checkbox.checked;
            input.required = showReplacement && Boolean(checkbox && checkbox.checked);
          });
        }
      }

      itemCheckboxes.forEach(function(input) {
        input.addEventListener('change', updateItemSelection);
      });
      if (replacementSearch && replacementDropdown) {
        var replacementOptions = replacementDropdown.querySelectorAll('.glr-replacement-dropdown-option');
        var replacementSearchTimer;
        function renderReplacementResults(options) {
          replacementDropdown.innerHTML = '';
          options.forEach(function(option) {
            var label = (option.productTitle || '') + ' — ' + (option.title || '');
            var button = document.createElement('button');
            button.type = 'button';
            button.className = 'glr-replacement-dropdown-option';
            button.setAttribute('data-search', label.toLowerCase());
            button.setAttribute('data-label', label);
            button.setAttribute('data-option-id', option.id || '');
            button.setAttribute('data-product-title', option.productTitle || '');
            button.setAttribute('data-variant-title', option.title || '');
            button.setAttribute('data-price', String(option.price || 0));
            button.setAttribute('data-image-url', option.imageUrl || '');
            button.setAttribute('role', 'option');
            var image = document.createElement('img');
            image.className = 'glr-replacement-dropdown-image';
            image.alt = option.title || '';
            image.src = option.imageUrl || '';
            if (!option.imageUrl) image.style.visibility = 'hidden';
            var info = document.createElement('span');
            info.className = 'glr-replacement-dropdown-label';
            info.innerHTML = '<strong></strong><span></span>';
            info.querySelector('strong').textContent = option.productTitle || '';
            info.querySelector('span').textContent = option.title || '';
            var price = document.createElement('strong');
            price.className = 'glr-replacement-dropdown-price';
            price.textContent = Number(option.price || 0).toFixed(2);
            button.appendChild(image);
            button.appendChild(info);
            button.appendChild(price);
            replacementDropdown.appendChild(button);
          });
          replacementOptions = replacementDropdown.querySelectorAll('.glr-replacement-dropdown-option');
          replacementOptions.forEach(function(option) {
            option.addEventListener('click', function() {
              replacementSearch.value = option.dataset.label || '';
              var matchingInput = Array.from(document.querySelectorAll('.glr-replacement-option-input')).find(function(input) {
                return input.value === option.dataset.optionId;
              });
              var selectedItem = Array.from(itemCheckboxes).find(function(input) { return input.checked; });
              var selectedItemId = selectedItem ? selectedItem.value : '';
              var group = selectedItemId ? document.querySelector('[data-replacement-item="' + selectedItemId + '"]') : null;
              if (!matchingInput && group) {
                var optionsContainer = group.querySelector('.glr-replacement-options');
                if (optionsContainer) {
                  var label = document.createElement('label');
                  label.className = 'glr-replacement-option';
                  label.setAttribute('data-search', (option.dataset.label || '').toLowerCase());
                  var input = document.createElement('input');
                  input.type = 'radio';
                  input.name = 'replacementVariant_' + selectedItemId;
                  input.value = option.dataset.optionId || '';
                  input.className = 'glr-replacement-option-input';
                  input.setAttribute('data-item-id', selectedItemId);
                  input.required = true;
                  var image = document.createElement('span');
                  image.className = 'glr-replacement-image glr-replacement-image--empty';
                  image.textContent = '📦';
                  if (option.dataset.imageUrl) {
                    image = document.createElement('img');
                    image.className = 'glr-replacement-image';
                    image.src = option.dataset.imageUrl;
                    image.alt = option.dataset.variantTitle || '';
                  }
                  var info = document.createElement('span');
                  info.className = 'glr-replacement-option-info';
                  var productTitle = document.createElement('strong');
                  productTitle.textContent = option.dataset.productTitle || '';
                  var variantTitle = document.createElement('span');
                  variantTitle.textContent = option.dataset.variantTitle || '';
                  info.appendChild(productTitle);
                  info.appendChild(variantTitle);
                  var price = document.createElement('span');
                  price.className = 'glr-replacement-price';
                  price.textContent = Number(option.dataset.price || 0).toFixed(2);
                  label.appendChild(input);
                  label.appendChild(image);
                  label.appendChild(info);
                  label.appendChild(price);
                  optionsContainer.appendChild(label);
                  matchingInput = input;
                }
              }
            if (matchingInput) {
                matchingInput.checked = true;
                matchingInput.disabled = false;
                var form = replacementSearch.closest('form');
                if (form && selectedItemId) {
                  var titleField = form.querySelector('[name="replacementProductTitle_' + selectedItemId + '"]');
                  if (!titleField) {
                    titleField = document.createElement('input');
                    titleField.type = 'hidden';
                    titleField.name = 'replacementProductTitle_' + selectedItemId;
                    form.appendChild(titleField);
                  }
                  titleField.value = option.dataset.productTitle || '';
                  var priceField = form.querySelector('[name="replacementPrice_' + selectedItemId + '"]');
                  if (!priceField) {
                    priceField = document.createElement('input');
                    priceField.type = 'hidden';
                    priceField.name = 'replacementPrice_' + selectedItemId;
                    form.appendChild(priceField);
                  }
                  priceField.value = option.dataset.price || '0';
                }
                matchingInput.dispatchEvent(new Event('change', { bubbles: true }));
              }
              closeReplacementDropdown();
            });
          });
          updateItemSelection();
        }
        function fetchReplacementResults(query) {
          var data = new FormData();
          data.append('_stage', 'replacement_search');
          data.append('search', query);
          fetch(window.location.href, { method: 'POST', body: data, headers: { 'Accept': 'application/json' } })
            .then(function(response) { return response.ok ? response.json() : []; })
            .then(function(options) {
              renderReplacementResults(options);
              replacementDropdown.classList.add('is-open');
              replacementSearch.setAttribute('aria-expanded', 'true');
            })
            .catch(function() { renderReplacementResults([]); });
        }
        function closeReplacementDropdown() {
          replacementDropdown.classList.remove('is-open');
          replacementSearch.setAttribute('aria-expanded', 'false');
        }
        function filterReplacementDropdown() {
          var query = replacementSearch.value.toLowerCase().trim();
          var visible = 0;
          replacementOptions.forEach(function(option) {
            var searchText = option.getAttribute('data-search') || '';
            var matches = !query || searchText.indexOf(query) !== -1;
            option.style.setProperty('display', matches ? 'flex' : 'none', 'important');
            if (matches) visible += 1;
          });
          replacementDropdown.classList.toggle('is-empty', visible === 0);
        }
        replacementSearch.addEventListener('focus', function() {
          closeReplacementDropdown();
        });
        replacementSearch.addEventListener('input', filterReplacementDropdown);
        replacementSearch.addEventListener('input', function() {
          var query = replacementSearch.value.trim();
          clearTimeout(replacementSearchTimer);
          if (query.length < 2) return;
          replacementSearchTimer = setTimeout(function() { fetchReplacementResults(query); }, 250);
        });
        replacementOptions.forEach(function(option) {
          option.addEventListener('click', function() {
            replacementSearch.value = option.dataset.label || '';
            closeReplacementDropdown();
          });
        });
        document.addEventListener('click', function(event) {
          if (!replacementDropdown.parentElement.contains(event.target)) closeReplacementDropdown();
        });
      }
      updateItemSelection();

      function updateType() {
        var checkedRadio = document.querySelector('input[name="requestType"]:checked');
        var selectedVal = checkedRadio ? checkedRadio.value : 'return';
        var cardType = selectedVal === 'complaint' ? 'return' : selectedVal;
        cards.forEach(function(card) {
          if (card.dataset.type === cardType) {
            card.classList.add('glr-type-card--selected');
          } else {
            card.classList.remove('glr-type-card--selected');
          }
        });
        var reasonSectionType = selectedVal === 'complaint' ? 'return' : selectedVal;
        sections.forEach(function(sec) {
          sec.style.display = sec.dataset.requestType === reasonSectionType ? 'block' : 'none';
        });
        var showCommentForReturn = Boolean(returnAttachConfig.enabled && returnAttachConfig.commentMode !== 'disabled');
        var showPhotoForReturn = Boolean(returnAttachConfig.enabled && returnAttachConfig.imageUploadMode !== 'disabled');

        commentRows.forEach(function(row) {
          if (selectedVal === 'complaint') {
            row.style.display = 'block';
          } else if (selectedVal === 'return') {
            row.style.display = showCommentForReturn ? 'block' : 'none';
          } else {
            row.style.display = 'none';
          }
        });

        photoRows.forEach(function(row) {
          if (selectedVal === 'complaint') {
            row.style.display = 'block';
          } else if (selectedVal === 'return') {
            row.style.display = showPhotoForReturn ? 'block' : 'none';
          } else {
            row.style.display = 'none';
          }
        });

        updateItemSelection();
      }

      cards.forEach(function(card) {
        card.addEventListener('click', function(e) {
          var radio = card.querySelector('input[type="radio"]');
          if (radio) {
            if (radio.value === 'return') {
              document.querySelectorAll('.glr-reason-section--return select option[data-request-type="complaint"]:checked').forEach(function(option) {
                var sel = option.closest('select');
                if (sel) sel.value = '';
              });
            }
            radio.checked = true;
            updateType();
          }
        });
      });

      function syncSubReasonLabels(select, showArrowOnSelected) {
        Array.prototype.forEach.call(select.options, function(opt) {
          if (opt.dataset && opt.dataset.subLabel) {
            opt.textContent = (!showArrowOnSelected && opt.selected)
              ? opt.dataset.subLabel
              : '\u00A0\u00A0\u00A0\u21B3 ' + opt.dataset.subLabel;
          }
        });
      }

      document.querySelectorAll('.glr-reason-item select').forEach(function(select) {
        syncSubReasonLabels(select, false);
        select.addEventListener('mousedown', function() { syncSubReasonLabels(select, true); });
        select.addEventListener('focus', function() { syncSubReasonLabels(select, true); });
        select.addEventListener('blur', function() { syncSubReasonLabels(select, false); });
        select.addEventListener('change', function() {
          syncSubReasonLabels(select, false);
          var selectedOption = select.options[select.selectedIndex];
          if (selectedOption && selectedOption.dataset.requestType === 'complaint') {
            document.querySelectorAll('.glr-reason-section--return select option[data-request-type="return"]:checked').forEach(function(option) {
              var sel = option.closest('select');
              if (sel) sel.value = '';
            });
            var complaintRadio = document.querySelector('input[name="requestType"][value="complaint"]');
            complaintRadio.checked = true;
          } else if (selectedOption && selectedOption.dataset.requestType === 'return') {
            document.querySelectorAll('.glr-reason-section--return select option[data-request-type="complaint"]:checked').forEach(function(option) {
              var sel = option.closest('select');
              if (sel) sel.value = '';
            });
            var returnRadio = document.querySelector('input[name="requestType"][value="return"]');
            returnRadio.checked = true;
          }
          updateType();
        });
      });

      if (commentField && charCount) {
        commentField.addEventListener('input', function() {
          charCount.textContent = commentField.value.length + ' / 500';
          if (complaintCommentError && commentField.value.trim().length >= complaintCommentMinLength) {
            complaintCommentError.style.display = 'none';
            complaintCommentError.textContent = '';
          }
        });
      }

      if (fileInput && fileInfo) {
        fileInput.addEventListener('change', function() {
          if (fileInput.files && fileInput.files.length > 0) {
            fileInfo.style.display = 'block';
            fileInfo.textContent = fileInput.files.length + ' file(s) selected: ' + Array.from(fileInput.files).map(function(f) { return f.name; }).join(', ');
          } else {
            fileInfo.style.display = 'none';
          }
          var validPhotoCount = Array.from(fileInput.files || []).filter(function(file) {
            return file.size > 0 && file.type.startsWith('image/') && file.size <= ${MAX_PHOTO_SIZE};
          }).length;
          if (complaintPhotoError && validPhotoCount >= complaintPhotoConfig.minPhotos) {
            complaintPhotoError.style.display = 'none';
            complaintPhotoError.textContent = '';
          }
        });
      }

      var requestForm = fileInput && fileInput.closest('form');
      if (requestForm) {
        requestForm.addEventListener('submit', function(event) {
          var checkedType = document.querySelector('input[name="requestType"]:checked');
          var requestType = checkedType ? checkedType.value : 'return';
          var commentTooShort = requestType === 'complaint'
            && commentField
            && commentField.value.trim().length < complaintCommentMinLength;
          if (commentTooShort) {
            event.preventDefault();
            var selectedItemForComment = document.querySelector('input[name="selected"]:checked');
            var commentItemCard = selectedItemForComment && selectedItemForComment.closest('.glr-product-card');
            var commentItemTitle = commentItemCard && commentItemCard.querySelector('.glr-product-name');
            complaintCommentError.textContent = 'The comment for ' + (commentItemTitle ? commentItemTitle.textContent.trim() : 'the selected item') + ' must be at least ' + complaintCommentMinLength + ' characters.';
            complaintCommentError.style.display = 'block';
            complaintCommentError.scrollIntoView({ behavior: 'smooth', block: 'center' });
          }
          var validPhotoCount = Array.from(fileInput.files || []).filter(function(file) {
            return file.size > 0 && file.type.startsWith('image/') && file.size <= ${MAX_PHOTO_SIZE};
          }).length;
          if (requestType === 'complaint' && complaintPhotoConfig.required && validPhotoCount < complaintPhotoConfig.minPhotos) {
            event.preventDefault();
            var selectedItem = document.querySelector('input[name="selected"]:checked');
            var itemCard = selectedItem && selectedItem.closest('.glr-product-card');
            var itemTitle = itemCard && itemCard.querySelector('.glr-product-name');
            complaintPhotoError.textContent = 'Add at least ' + complaintPhotoConfig.minPhotos + ' photo(s) for ' + (itemTitle ? itemTitle.textContent.trim() : 'the selected item') + '.';
            complaintPhotoError.style.display = 'block';
            complaintPhotoError.scrollIntoView({ behavior: 'smooth', block: 'center' });
          }
        });
      }

      if (dropzone && fileInput) {
        dropzone.addEventListener('click', function(e) {
          fileInput.click();
        });
        ['dragenter', 'dragover'].forEach(function(eventName) {
          dropzone.addEventListener(eventName, function(e) {
            e.preventDefault();
            e.stopPropagation();
            dropzone.classList.add('glr-dropzone--dragover');
          });
        });
        ['dragleave', 'drop'].forEach(function(eventName) {
          dropzone.addEventListener(eventName, function(e) {
            e.preventDefault();
            e.stopPropagation();
            dropzone.classList.remove('glr-dropzone--dragover');
          });
        });
        dropzone.addEventListener('drop', function(e) {
          if (e.dataTransfer && e.dataTransfer.files) {
            fileInput.files = e.dataTransfer.files;
            fileInput.dispatchEvent(new Event('change'));
          }
        });
      }

      updateType();
    }

    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', initTypeSelect);
    } else {
      initTypeSelect();
    }
  })();
</script>`;

  const inner = form(
    ctx,
    "select_request_type",
    `${hiddenFields}
${summary}
${productsHtml}
${deadlineBanner}
${typeCards}
${replacementSection}
${reasonSections}
${commentSection}
${photoSection}
${submitButton}
${clientScript}`,
    { multipart: true },
  );

  return page({
    title: t.title,
    lead: t.lead,
    body: errorBox(opts.error) + `<section class="glr-order-found-card"><h2 class="glr-card-heading">${esc(t.verifiedHeading ?? "Order found")}</h2>${inner}</section>`,
    isTypeSelectPage: true,
    lang: ctx.lang,
    customization: getReturnFormCustomization(settings),
  });
}

async function handleSelectOrder(request: Request, ctx: ProxyContext, formData: FormData) {
  const customerId = ctx.loggedInCustomerId;
  const values: LookupValues = {};
  if (!customerId) {
    // Session ended between page load and submit.
    return await startScreen(ctx, { error: COPY[ctx.lang].unknownStage });
  }
  // Untrusted: only used as a lookup key. Ownership is checked against the signed customer id.
  const orderId = String(formData.get("orderId") || "").trim();
  if (!orderId) {
    return await startScreen(ctx, { error: portalErrorCodeToMessage("INVALID_INPUT"), values });
  }

  if (!checkRateLimit(`proxy-customer:${ctx.shop}:${customerId}`)) {
    return await startScreen(ctx, { error: portalErrorCodeToMessage("RATE_LIMITED"), values });
  }

  // Basic validation for logged-in customer (checks ownership, fulfillment)
  const basicResult = await lookupOrderForCustomerBasic(ctx.shop, orderId, customerId);
  if (!basicResult.ok) {
    return await startScreen(ctx, { error: lookupErrorMessage(ctx, basicResult.code), values });
  }

  // For logged-in, we don't have orderNumber/email in the same way, but we need them for the form
  const back: LookupValues = {
    orderNumber: basicResult.order.name,
    email: basicResult.order.email || "",
  };
  const settings = await getOrCreateSettings(ctx.shop);
  return orderFoundScreen(ctx, basicResult, back, {}, settings);
}

async function fileToDataUrl(file: File): Promise<string> {
  const buf = Buffer.from(await file.arrayBuffer());
  return `data:${file.type};base64,${buf.toString("base64")}`;
}

async function handleSubmit(ctx: ProxyContext, formData: FormData) {
  const t = COPY[ctx.lang];
  const back: LookupValues = {
    orderNumber: String(formData.get("orderNumber") || ""),
    email: String(formData.get("email") || ""),
  };

  // 1. The order comes only from the signed token, issued for this shop.
  const rawToken = String(formData.get("orderToken") || "");
  const token = verifyOrderToken(rawToken, ctx.shop);
  if (!token || (token.customerId && token.customerId !== ctx.loggedInCustomerId)) {
    return await startScreen(ctx, { error: t.sessionExpired, values: back });
  }
  back.requestType = token.requestType;

  // 2. Re-check fulfillment, exclusions, already-returned and deadline now.
  const result = await revalidateOrderById(ctx.shop, token.orderId, token.requestType);
  if (!result.ok) {
    return await startScreen(ctx, { error: lookupErrorMessage(ctx, result.code), values: back });
  }
  const model = await loadDetailsModel(ctx, result);
  const values = await readDetailsValues(formData);
  const fail = (error: string) => detailsScreen(ctx, result, model, rawToken, back, { error, values });

  if (token.requestType === "exchange") {
    for (const id of values.selected) {
      const replacementId = values.replacementVariant[id];
      if (result.replacementOptions.some((option) => option.id === replacementId)) continue;
      const productTitle = values.replacementProductTitle[id];
      if (!replacementId || !productTitle) continue;
      const searchedOptions = await loadReplacementOptions(ctx.shop, productTitle);
      const replacement = searchedOptions.find((option) => option.id === replacementId);
      if (replacement) result.replacementOptions.push(replacement);
      else if (Number.isFinite(Number(values.replacementPrice[id]))) {
        result.replacementOptions.push({
          id: replacementId,
          productId: "",
          title: "",
          productTitle,
          price: Number(values.replacementPrice[id]),
        });
      }
    }
  }

  // 3. Resolution must be one this shop allows for this request type.
  const exchangeDifference = token.requestType === "exchange" ? exchangePriceDifference(result, values) : 0;
  const resolution = token.requestType === "exchange" && exchangeDifference < 0
    ? (["refund", "store_credit"] as string[]).includes(values.resolution || "") ? values.resolution : null
    : pickResolution(model.choices, values.resolution ?? null);
  if (!resolution) {
    return token.requestType === "return" || token.requestType === "exchange"
      ? refundMethodScreen(ctx, result, model, rawToken, back, values, t.pickResolution)
      : fail(t.pickResolution);
  }

  // 4. Items (same rules as portal.tsx, with reasons filtered by appliesTo).
  const { settings } = model;
  const isComplaint = token.requestType === "complaint";
  const items: Parameters<typeof createReturnRequest>[0]["items"] = [];

  for (const id of values.selected) {
    const li = result.order.lineItems.find((x) => x.id === id);
    if (!li || li.excluded) continue;

    const qty = Number(values.qty[id]);
    if (!Number.isInteger(qty) || qty < 1 || qty > li.quantity) return fail(t.badQuantity(li.title));

    if (token.requestType === "exchange" && !result.replacementOptions.some((option) => option.id === values.replacementVariant[id])) {
      return fail(`Choose a replacement for ${li.title}.`);
    }

    const reasonId = (values.reason[id] || "").trim() || null;
    if (model.reasons.length > 0 && !reasonId) return fail(t.pickReason(li.title));
    if (reasonId && !model.reasons.some((r) => r.id === reasonId)) return fail(t.pickReason(li.title));

    const comment = (values.comment[id] || "").trim() || null;
    if (comment && comment.length > MAX_COMMENT_LENGTH) return fail(t.commentTooLong);

    const photos: { url: string; fileName?: string; mimeType?: string; size?: number }[] = values.photos[id] ?? [];

    if (isComplaint && settings.claimRequiresPhoto && photos.length < settings.claimMinPhotos) {
      return fail(t.needPhotos(settings.claimMinPhotos, li.title));
    }
    if (isComplaint && (comment?.length ?? 0) < settings.claimMinCommentLength) {
      return fail(t.needComment(settings.claimMinCommentLength, li.title));
    }

    const returnAttachConfig = getReturnImageCommentConfig(settings);
    if (!isComplaint && returnAttachConfig.enabled) {
      if (returnAttachConfig.imageUploadMode === "mandatory" && photos.length === 0) {
        return fail(t.needPhotos(1, li.title));
      }
      if (returnAttachConfig.commentMode === "mandatory" && !comment) {
        return fail(t.needComment(3, li.title));
      }
    }

    items.push({
      shopifyLineItemId: li.id,
      productId: li.productId,
      variantId: li.variantId,
      title: li.title,
      quantity: qty,
      reasonId,
      comment,
      photos,
    });
  }
  if (items.length === 0) return fail(t.pickItem);

  // 5. Create, then set requestedResolution (same pattern as createWithdrawal).
  let created;
  try {
    created = await createReturnRequest({
      shop: ctx.shop,
      shopifyOrderId: result.order.id,
      orderNumber: result.order.name,
      market: result.order.market ?? null,
      customerEmail: result.order.email,
      customerName: result.order.customerName,
      type: token.requestType,
      autoApprove: settings.autoApproveRequests,
      items,
      fulfillmentLocationId: result.order.fulfillmentLocationId ?? null,
    });
    await prisma.returnRequest.update({
      where: { id: created.id },
      data: { requestedResolution: resolution },
    });
    if (token.requestType === "exchange") {
      const createdItems = await prisma.returnItem.findMany({ where: { returnRequestId: created.id } });
      for (const createdItem of createdItems) {
        const replacementId = values.replacementVariant[createdItem.shopifyLineItemId || ""];
        const replacement = result.replacementOptions.find((option) => option.id === replacementId);
        if (!replacement) continue;
        const original = items.find((item) => item.shopifyLineItemId === createdItem.shopifyLineItemId);
        const originalLine = original?.shopifyLineItemId
          ? result.order.lineItems.find((lineItem) => lineItem.id === original.shopifyLineItemId)
          : undefined;
        const originalUnit = typeof originalLine?.paidUnitPrice === "number"
          ? originalLine.paidUnitPrice
          : Number(originalLine?.variantPrice?.replace(/[^0-9.]/g, "")) || 0;
        await prisma.returnItem.update({
          where: { id: createdItem.id },
          data: {
            replacementVariantId: replacement.id,
            replacementTitle: `${replacement.productTitle} — ${replacement.title}`,
            priceDifferenceStr: ((replacement.price - originalUnit) * (createdItem.quantity || 1)).toFixed(2),
          },
        });
      }
    }
  } catch (e) {
    console.error("[proxy returns] submit failed", e);
    return fail(t.submitFailed);
  }

  let labelUrl: string | null = null;
  let trackingUrl: string | null = null;
  if (settings.autoApproveRequests || getLabelTimingForMarket(settings.labelTimingPerMarket, result.order.market) === "immediate") {
    // Do not make a customer submission wait on a slow carrier API.
    // The label request continues in the background after the short timeout.
    const labelGeneration = createReturnLabel(created.id);
    const generated = await Promise.race([
      labelGeneration,
      new Promise<{ ok: false; error: string }>((resolve) => {
        setTimeout(() => resolve({ ok: false, error: "Label generation timed out" }), 8000);
      }),
    ]);
    if (!generated.ok && generated.error === "Label generation timed out") {
      console.warn(`[Return Portal] Label generation is still running for request ${created.id}`);
    }
    if (generated.ok) {
      const label = await prisma.returnLabel.findUnique({ where: { returnRequestId: created.id } });
      labelUrl = label?.labelUrl ?? null;
      trackingUrl = label?.trackingUrl ?? null;
    }
  }

  const customerEmail = result.order.email || "";
  if (!customerEmail) {
    console.warn("[Return Portal] No customer email found on order, skipping confirmation email");
  } else {
    const invoiceConfig = getCommercialInvoiceConfig(settings);
    const invoiceSettingsConfigured = invoiceConfig.countries.length > 0 || invoiceConfig.excludedCountries.length > 0;
    const includeInvoice = token.requestType === "return" && shouldIncludeCommercialInvoice(result.order.market, settings);
    const approvedEvent = token.requestType === "exchange"
      ? "exchange_approved"
      : invoiceSettingsConfigured
        ? (includeInvoice ? "approved_with_invoice" : "approved_without_invoice")
        : "approved";
    const sent = await sendEventEmail(ctx.shop, settings.autoApproveRequests ? approvedEvent : "received", ctx.lang, customerEmail, {
      customerName: result.order.customerName || customerEmail || "customer",
      orderNumber: result.order.name,
      requestNumber: created.requestNumber,
      items: items.map((it) => it.title).join(", "),
      labelLink: labelUrl || "",
      trackingLink: trackingUrl || "",
      invoiceLink: includeInvoice && labelUrl ? commercialInvoiceUrl(ctx.shop, created.id) : "",
      ...(token.requestType === "return" && labelUrl ? await refundEmailVars(ctx.shop, created.id) : {}),
    }).catch((e) => {
      console.error("[Return Portal] Failed to send confirmation email:", e);
      return { ok: false };
    });
    // Auto-approved with its label delivered: same state as an admin approval email.
    if (settings.autoApproveRequests && labelUrl && sent.ok) {
      await prisma.returnRequest.update({ where: { id: created.id }, data: { approvalEmailSentAt: new Date() } }).catch(() => null);
    }
  }

  return confirmationScreen(ctx, created.requestNumber ?? "", token.requestType, settings.complaintRequireItemReturn, labelUrl, settings);
}

async function handleSelectRefundMethod(ctx: ProxyContext, formData: FormData) {
  const back: LookupValues = {
    orderNumber: String(formData.get("orderNumber") || ""),
    email: String(formData.get("email") || ""),
    requestType: String(formData.get("requestType") || "return") as ProxyRequestType,
  };
  const rawToken = String(formData.get("orderToken") || "");
  const token = verifyOrderToken(rawToken, ctx.shop);
  if (!token || (token.requestType !== "return" && token.requestType !== "exchange") || (token.customerId && token.customerId !== ctx.loggedInCustomerId)) {
    return await startScreen(ctx, { error: COPY[ctx.lang].sessionExpired, values: back });
  }

  const result = await revalidateOrderById(ctx.shop, token.orderId, token.requestType);
  if (!result.ok) {
    return await startScreen(ctx, { error: lookupErrorMessage(ctx, result.code), values: back });
  }

  const model = await loadDetailsModel(ctx, result);
  const values = await readDetailsValues(formData);
  if (token.requestType === "exchange") {
    for (const id of values.selected) {
      const replacementId = values.replacementVariant[id];
      if (result.replacementOptions.some((option) => option.id === replacementId)) continue;
      const productTitle = values.replacementProductTitle[id];
      if (!replacementId || !productTitle) continue;
      const searchedOptions = await loadReplacementOptions(ctx.shop, productTitle);
      const replacement = searchedOptions.find((option) => option.id === replacementId);
      if (replacement) result.replacementOptions.push(replacement);
      else if (Number.isFinite(Number(values.replacementPrice[id]))) {
        result.replacementOptions.push({
          id: replacementId,
          productId: "",
          title: "",
          productTitle,
          price: Number(values.replacementPrice[id]),
        });
      }
    }
  }
  const resolution = token.requestType === "exchange"
    ? (["refund", "store_credit"] as string[]).includes(values.resolution || "") ? values.resolution : null
    : pickResolution(model.choices, values.resolution ?? null);
  if (!resolution) {
    return refundMethodScreen(ctx, result, model, rawToken, back, values, COPY[ctx.lang].pickResolution);
  }
  values.resolution = resolution;
  return detailsScreen(ctx, result, model, rawToken, back, { values });
}

export async function handleProxyLoader({ request }: LoaderFunctionArgs) {
  // Throws 400 if the proxy signature is missing or invalid.
  const { liquid } = await authenticate.public.appProxy(request);
  const ctx = readProxyContext(request);
  return liquid(await startScreen(ctx), NO_STORE);
};

async function handleReplacementSearch(ctx: ProxyContext, formData: FormData) {
  const search = String(formData.get("search") || "").trim();
  if (search.length < 2) {
    return new Response(JSON.stringify([]), { headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } });
  }
  const options = await loadReplacementOptions(ctx.shop, search);
  return new Response(JSON.stringify(options), { headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } });
}

async function handleSelectRequestType(request: Request, ctx: ProxyContext, formData: FormData) {
  const requestType = parseRequestType(formData.get("requestType"));

  if (ctx.loggedInCustomerId) {
    // Logged-in customer: use orderId from form
    const orderId = String(formData.get("orderId") || "").trim();
    const back: LookupValues = {};
    if (!orderId || !requestType) {
      return await startScreen(ctx, { error: portalErrorCodeToMessage("INVALID_INPUT"), values: back });
    }

    if (!checkRateLimit(`proxy-customer:${ctx.shop}:${ctx.loggedInCustomerId}`)) {
      return await startScreen(ctx, { error: portalErrorCodeToMessage("RATE_LIMITED"), values: back });
    }

    const result = await lookupOrderForCustomer(ctx.shop, orderId, ctx.loggedInCustomerId, requestType);
    if (!result.ok) {
      return await startScreen(ctx, { error: lookupErrorMessage(ctx, result.code), values: back });
    }

    const token = issueOrderToken({
      shop: ctx.shop,
      orderId: result.order.id,
      orderName: result.order.name,
      requestType,
      customerId: ctx.loggedInCustomerId,
    });
    return await verifiedScreen(ctx, result, token, back, formData);
  } else {
    // Guest: use orderNumber and email
    const orderNumber = String(formData.get("orderNumber") || "").trim();
    const email = String(formData.get("email") || "").trim();
    const back: LookupValues = { orderNumber, email };

    if (!orderNumber || !email || !requestType) {
      return await startScreen(ctx, { error: portalErrorCodeToMessage("INVALID_INPUT"), values: back });
    }

    // Rate limiting
    const normalizedOrder = orderNumber.replace(/^#/, "").toLowerCase();
    if (
      !checkRateLimit(`proxy:${clientIp(request)}:${ctx.shop}`) ||
      !checkRateLimit(`proxy-order:${ctx.shop}:${normalizedOrder}`)
    ) {
      return await startScreen(ctx, { error: portalErrorCodeToMessage("RATE_LIMITED"), values: back });
    }

    // Full validation with the selected requestType
    const result = await lookupAndValidateOrder(ctx.shop, orderNumber, email, requestType);
    if (!result.ok) {
      return await startScreen(ctx, { error: lookupErrorMessage(ctx, result.code), values: back });
    }

    const payload: Omit<ProxyOrderTokenPayload, "v" | "exp"> = {
      shop: ctx.shop,
      orderId: result.order.id,
      orderName: result.order.name,
      requestType,
      customerId: null,
    };
    return await verifiedScreen(ctx, result, issueOrderToken(payload), back, formData);
  }
}

export async function handleProxyAction({ request }: ActionFunctionArgs) {
  const { liquid } = await authenticate.public.appProxy(request);
  const signed = readProxyContext(request);
  const formData = await request.formData();
  // Posted `shop` is a display hint only and is deliberately ignored.
  const lang: ProxyLang = "en";
  const ctx: ProxyContext = { ...signed, lang };
  const stage = String(formData.get("_stage") || "");

  // Error screens return 200 on purpose so they still render inside the theme.
  switch (stage) {
    case "replacement_search":
      return await handleReplacementSearch(ctx, formData);

    case "lookup":
      // Guest form; also the fallback for logged-in customers (order not on their account).
      return liquid(await handleGuestLookup(request, ctx, formData), NO_STORE);

    case "select_order":
      return liquid(await handleSelectOrder(request, ctx, formData), NO_STORE);

    case "select_request_type":
      return liquid(await handleSelectRequestType(request, ctx, formData), NO_STORE);

    case "select_refund_method":
      return liquid(await handleSelectRefundMethod(ctx, formData), NO_STORE);

    case "restart":
      return liquid(
        await startScreen(ctx, {
          values: {
            orderNumber: String(formData.get("orderNumber") || ""),
            email: String(formData.get("email") || ""),
          },
        }),
        NO_STORE,
      );

    case "submit":
      return liquid(await handleSubmit(ctx, formData), NO_STORE);
  }

  return liquid(await startScreen(ctx, { error: COPY[lang].unknownStage }), NO_STORE);
};
