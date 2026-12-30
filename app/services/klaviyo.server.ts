import type { EmailVars } from "./email-layout";
import { KLAVIYO_TEMPLATE_IDS } from "./klaviyo-template-ids";
import prisma from "../db.server";

const KLAVIYO_EVENTS: Record<string, string> = {
  received: "Grandlem Return Request Received",
  approved: "Grandlem Return Approved",
  approved_with_invoice: "Grandlem Return Label With Commercial Invoice",
  approved_without_invoice: "Grandlem Return Label Without Commercial Invoice",
  rejected: "Grandlem Return Rejected",
  refund_issued: "Grandlem Refund Issued",
  payment_required: "Grandlem Exchange Payment Required",
  exchange_approved: "Grandlem Exchange Approved",
  replacement_order_created: "Grandlem Replacement Order Created",
};

/** Klaviyo saved-template IDs used by this store's return/exchange flows. */
type KlaviyoTemplateList = {
  ok: boolean;
  templates: Array<{ id: string; name: string; editorType?: string }>;
  error?: string;
};

const templateListCache = new Map<string, { expiresAt: number; value: KlaviyoTemplateList }>();
const templateListRequests = new Map<string, Promise<KlaviyoTemplateList>>();
const templateRefreshRequests = new Map<string, Promise<KlaviyoTemplateList>>();

async function fetchKlaviyoTemplates(): Promise<KlaviyoTemplateList> {
  const apiKey = process.env.KLAVIYO_PRIVATE_API_KEY?.trim();
  if (!apiKey) return { ok: false, templates: [], error: "Klaviyo is not configured (set KLAVIYO_PRIVATE_API_KEY)" };

  const headers = { ...klaviyoHeaders(apiKey), "Content-Type": "application/json" };
  const allTemplates: Array<{ id?: string; attributes?: { name?: string; editor_type?: string } }> = [];
  let nextUrl: string | undefined = "https://a.klaviyo.com/api/templates";
  const visited = new Set<string>();

  while (nextUrl && !visited.has(nextUrl)) {
    visited.add(nextUrl);
    const response = await fetch(nextUrl, { method: "GET", headers });
    if (!response.ok) return { ok: false, templates: [], error: `Klaviyo template list failed (HTTP ${response.status})` };

    const payload = await response.json() as {
      data?: Array<{ id?: string; attributes?: { name?: string; editor_type?: string } }>;
      links?: { next?: string | null };
    };
    allTemplates.push(...(payload.data || []));
    nextUrl = payload.links?.next ? new URL(payload.links.next, "https://a.klaviyo.com").toString() : undefined;
  }

  return {
    ok: true,
    templates: allTemplates
      .filter((item) => item.id)
      .map((item) => ({
        id: item.id as string,
        name: item.attributes?.name || item.id as string,
        editorType: item.attributes?.editor_type,
      }))
      .sort((a, b) => a.name.localeCompare(b.name)),
  };
}

export async function refreshKlaviyoTemplates(shop: string): Promise<KlaviyoTemplateList> {
  const apiKey = process.env.KLAVIYO_PRIVATE_API_KEY?.trim();
  if (!apiKey) return { ok: false, templates: [], error: "Klaviyo is not configured (set KLAVIYO_PRIVATE_API_KEY)" };

  const existingRequest = templateRefreshRequests.get(shop);
  if (existingRequest) return existingRequest;

  const request = fetchKlaviyoTemplates()
    .then(async (value) => {
      if (value.ok) {
        templateListCache.set(apiKey, { expiresAt: Date.now() + 5 * 60 * 1000, value });
        await prisma.klaviyoTemplateCache.upsert({
          where: { shop },
          update: { templates: JSON.stringify(value.templates) },
          create: { shop, templates: JSON.stringify(value.templates) },
        });
      }
      return value;
    })
    .finally(() => templateRefreshRequests.delete(shop));
  templateRefreshRequests.set(shop, request);
  return request;
}

export async function listKlaviyoTemplates(shop?: string): Promise<KlaviyoTemplateList> {
  const apiKey = process.env.KLAVIYO_PRIVATE_API_KEY?.trim();
  if (!apiKey) return { ok: false, templates: [], error: "Klaviyo is not configured (set KLAVIYO_PRIVATE_API_KEY)" };

  if (shop) {
    const cachedRow = await prisma.klaviyoTemplateCache.findUnique({ where: { shop } });
    if (cachedRow) {
      try {
        const templates = JSON.parse(cachedRow.templates) as KlaviyoTemplateList["templates"];
        if (Array.isArray(templates)) {
          if (Date.now() - cachedRow.updatedAt.getTime() > 5 * 60 * 1000) {
            void refreshKlaviyoTemplates(shop).catch(() => undefined);
          }
          return { ok: true, templates };
        }
      } catch {
        // Refresh an invalid cache below.
      }
    }
    void refreshKlaviyoTemplates(shop).catch(() => undefined);
    return { ok: true, templates: [] };
  }

  const cached = templateListCache.get(apiKey);
  if (cached && cached.expiresAt > Date.now()) return cached.value;

  const existingRequest = templateListRequests.get(apiKey);
  if (existingRequest) return existingRequest;

  const request = fetchKlaviyoTemplates()
    .then((value) => {
      if (value.ok) templateListCache.set(apiKey, { expiresAt: Date.now() + 5 * 60 * 1000, value });
      return value;
    })
    .finally(() => templateListRequests.delete(apiKey));
  templateListRequests.set(apiKey, request);
  return request;
}

function stringValue(value: EmailVars[string]): string {
  return value === null || value === undefined ? "" : String(value);
}

function firstName(value: string): string {
  return value.trim().split(/\s+/)[0] || "";
}

function eventProperties(vars: EmailVars): Record<string, string | number> {
  const orderNumber = stringValue(vars.orderNumber ?? vars.order_number);
  const customerName = stringValue(vars.customerName ?? vars.customer_name);
  const items = stringValue(vars.items ?? vars.returned_items ?? vars.return_items);
  const labelUrl = stringValue(vars.labelLink ?? vars.label_link ?? vars.label_url);
  const invoiceUrl = stringValue(vars.invoiceLink ?? vars.invoice_link ?? vars.invoice_url);
  const trackingUrl = stringValue(vars.trackingLink ?? vars.tracking_link ?? vars.tracking_url);
  const paymentUrl = stringValue(vars.paymentLink ?? vars.payment_link ?? vars.payment_url);
  const orderUrl = stringValue(vars.orderLink ?? vars.order_link ?? vars.order_url);
  const amount = vars.amount ?? vars.refundAmount ?? vars.refund_amount;
  const refundAmount = vars.refundAmount ?? vars.refund_amount ?? vars.amount;
  const givenName = stringValue(vars.first_name) || firstName(customerName);

  return {
    order_number: orderNumber,
    orderNumber,
    request_number: stringValue(vars.requestNumber ?? vars.request_number),
    requestNumber: stringValue(vars.requestNumber ?? vars.request_number),
    customer_name: customerName,
    customerName,
    first_name: givenName,
    returned_items: items,
    return_items: items,
    items,
    label_url: labelUrl,
    label_link: labelUrl,
    labelLink: labelUrl,
    invoice_url: invoiceUrl,
    invoice_link: invoiceUrl,
    invoiceLink: invoiceUrl,
    tracking_url: trackingUrl,
    tracking_link: trackingUrl,
    trackingLink: trackingUrl,
    payment_url: paymentUrl,
    payment_link: paymentUrl,
    paymentLink: paymentUrl,
    order_url: orderUrl,
    order_link: orderUrl,
    orderLink: orderUrl,
    reason: stringValue(vars.reason),
    amount: typeof amount === "number" ? amount : stringValue(amount),
    refund_amount: typeof refundAmount === "number" ? refundAmount : stringValue(refundAmount),
    refundAmount: typeof refundAmount === "number" ? refundAmount : stringValue(refundAmount),
    return_fee: stringValue(vars.returnFee ?? vars.return_fee),
    refund_summary: stringValue(vars.refundSummary ?? vars.refund_summary),
    store_name: stringValue(vars.storeName ?? vars.store_name),
    returns_url: stringValue(vars.returnsUrl ?? vars.returns_url),
    include_invoice: invoiceUrl ? "true" : "false",
  };
}

export function isKlaviyoConfigured(): boolean {
  return Boolean(process.env.KLAVIYO_PRIVATE_API_KEY?.trim());
}

function klaviyoHeaders(apiKey: string): Record<string, string> {
  return {
    Authorization: `Klaviyo-API-Key ${apiKey}`,
    Accept: "application/vnd.api+json",
    "Content-Type": "application/vnd.api+json",
    revision: process.env.KLAVIYO_API_REVISION?.trim() || "2026-10-15",
  };
}

function plainTextFromHtml(value: string): string {
  return value
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/p\s*>/gi, "\n\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .trim();
}

/** Convert the app's {{variable}} syntax to Klaviyo event-property syntax. */
function toKlaviyoHtml(value: string): string {
  return value.replace(/{{\s*(?!event\.)\s*([A-Za-z_][\w]*)\s*}}/g, "{{ event.$1 }}");
}

function toAppTemplate(value: string): string {
  return value.replace(/{{\s*event\.([A-Za-z_][\w]*)\s*}}/g, "{{ $1 }}");
}

function changedText(previous: string, next: string): { from: string; to: string } | null {
  let start = 0;
  while (start < previous.length && start < next.length && previous[start] === next[start]) start += 1;
  let previousEnd = previous.length;
  let nextEnd = next.length;
  while (previousEnd > start && nextEnd > start && previous[previousEnd - 1] === next[nextEnd - 1]) {
    previousEnd -= 1;
    nextEnd -= 1;
  }
  const from = previous.slice(start, previousEnd);
  const to = next.slice(start, nextEnd);
  return from ? { from, to } : null;
}

function updateDefinitionText(value: unknown, from: string, to: string): unknown {
  if (typeof value === "string") return value.replaceAll(from, to);
  if (Array.isArray(value)) return value.map((item) => updateDefinitionText(item, from, to));
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, updateDefinitionText(item, from, to)]));
  }
  return value;
}

async function klaviyoError(response: Response, message: string): Promise<string> {
  let detail = "";
  try {
    const payload = await response.json() as { errors?: Array<{ detail?: string; title?: string }> };
    detail = payload.errors?.[0]?.detail || payload.errors?.[0]?.title || "";
  } catch {
    // Keep the HTTP status when Klaviyo does not return JSON.
  }
  return `${message} (HTTP ${response.status})${detail ? `: ${detail}` : ""}`;
}

export async function importKlaviyoTemplate(event: string, selectedTemplateId?: string): Promise<{
  ok: boolean;
  templateId?: string;
  html?: string;
  editorType?: string;
  name?: string;
  error?: string;
}> {
  const templateId = selectedTemplateId || KLAVIYO_TEMPLATE_IDS[event];
  const apiKey = process.env.KLAVIYO_PRIVATE_API_KEY?.trim();
  if (!templateId) return { ok: false, error: `No Klaviyo template is mapped for ${event}` };
  if (!apiKey) return { ok: false, error: "Klaviyo is not configured (set KLAVIYO_PRIVATE_API_KEY)" };

  const response = await fetch(`https://a.klaviyo.com/api/templates/${templateId}`, {
    method: "GET",
    headers: { ...klaviyoHeaders(apiKey), "Content-Type": "application/json" },
  });
  if (!response.ok) return { ok: false, error: `Klaviyo template import failed (HTTP ${response.status})` };

  const payload = await response.json() as {
    data?: { attributes?: { html?: string; editor_type?: string; name?: string } };
  };
  const html = payload.data?.attributes?.html;
  if (!html) return { ok: false, error: "Klaviyo returned no template HTML" };
  return {
    ok: true,
    templateId,
    html: toAppTemplate(html),
    editorType: payload.data?.attributes?.editor_type,
    name: payload.data?.attributes?.name,
  };
}

/**
 * Updates a mapped Klaviyo HTML/hybrid template after the app template is saved.
 * Native drag-and-drop templates require their structured `definition`; fail safely
 * rather than replacing the design with an incomplete HTML document.
 */
async function updateKlaviyoTemplate(
  apiKey: string,
  templateId: string,
  body: string,
  previousBody?: string,
  retryOnConflict = true,
): Promise<{ ok: boolean; error?: string }> {
  const headers = klaviyoHeaders(apiKey);
  const getResponse = await fetch(`https://a.klaviyo.com/api/templates/${templateId}`, {
    method: "GET",
    headers: { ...headers, "Content-Type": "application/json" },
  });
  if (!getResponse.ok) {
    return { ok: false, error: `Klaviyo template lookup failed (HTTP ${getResponse.status})` };
  }

  const template = await getResponse.json() as {
    data?: { id?: string; attributes?: { editor_type?: string; definition?: unknown; text?: string } };
  };
  const editorType = template.data?.attributes?.editor_type;
  if (editorType === "SYSTEM_DRAGGABLE") {
    const previousHtml = previousBody ? toKlaviyoHtml(previousBody) : "";
    const nextHtml = toKlaviyoHtml(body);
    const previousText = plainTextFromHtml(previousHtml);
    const nextText = plainTextFromHtml(nextHtml);
    const change = previousText === nextText ? null : changedText(previousText, nextText);
    if (!template.data?.attributes?.definition || (change && !change.from)) {
      return { ok: false, error: "Klaviyo template definition is unavailable for text sync" };
    }

    const updateResponse = await fetch(`https://a.klaviyo.com/api/templates/${templateId}`, {
      method: "PATCH",
      headers,
      body: JSON.stringify({
        data: {
          type: "template",
          id: templateId,
          attributes: {
            ...(change ? { definition: updateDefinitionText(template.data.attributes.definition, change.from, change.to) } : {}),
            text: nextText,
          },
        },
      }),
    });
    if (!updateResponse.ok) {
      if (updateResponse.status === 409 && retryOnConflict) {
        return updateKlaviyoTemplate(apiKey, templateId, body, previousBody, false);
      }
      return { ok: false, error: await klaviyoError(updateResponse, "Klaviyo template update failed") };
    }
    return { ok: true };
  }

  const html = toKlaviyoHtml(body);
  const updateResponse = await fetch(`https://a.klaviyo.com/api/templates/${templateId}`, {
    method: "PATCH",
    headers,
    body: JSON.stringify({
      data: {
        type: "template",
        id: templateId,
        attributes: {
          html,
          text: plainTextFromHtml(html),
        },
      },
    }),
  });
  if (!updateResponse.ok) {
    if (updateResponse.status === 409 && retryOnConflict) {
      return updateKlaviyoTemplate(apiKey, templateId, body, previousBody, false);
    }
    return { ok: false, error: await klaviyoError(updateResponse, "Klaviyo template update failed") };
  }
  return { ok: true };
}

async function syncKlaviyoFlowTemplate(
  apiKey: string,
  event: string,
  body: string,
  previousBody?: string,
): Promise<{ ok: boolean; error?: string }> {
  const flowName = KLAVIYO_EVENTS[event];
  if (!flowName) return { ok: true };
  const headers = klaviyoHeaders(apiKey);
  const flowsResponse = await fetch("https://a.klaviyo.com/api/flows", {
    method: "GET",
    headers: { ...headers, "Content-Type": "application/json" },
  });
  if (!flowsResponse.ok) return { ok: false, error: `Klaviyo flow lookup failed (HTTP ${flowsResponse.status})` };

  const flows = await flowsResponse.json() as {
    data?: Array<{ id?: string; attributes?: { name?: string } }>;
  };
  const matchingFlows = (flows.data || []).filter((flow) => flow.attributes?.name === flowName && flow.id);
  for (const flow of matchingFlows) {
    const actionsResponse = await fetch(
      `https://a.klaviyo.com/api/flows/${flow.id}/flow-actions?filter=equals(action_type,"SEND_EMAIL")`,
      { method: "GET", headers: { ...headers, "Content-Type": "application/json" } },
    );
    if (!actionsResponse.ok) return { ok: false, error: `Klaviyo flow actions lookup failed (HTTP ${actionsResponse.status})` };
    const actions = await actionsResponse.json() as { data?: Array<{ id?: string }> };
    for (const action of actions.data || []) {
      if (!action.id) continue;
      const messagesResponse = await fetch(`https://a.klaviyo.com/api/flow-actions/${action.id}/flow-messages`, {
        method: "GET",
        headers: { ...headers, "Content-Type": "application/json" },
      });
      if (!messagesResponse.ok) return { ok: false, error: `Klaviyo flow message lookup failed (HTTP ${messagesResponse.status})` };
      const messages = await messagesResponse.json() as { data?: Array<{ relationships?: { template?: { data?: { id?: string } } } }> };
      for (const message of messages.data || []) {
        const templateId = message.relationships?.template?.data?.id;
        if (!templateId) continue;
        const result = await updateKlaviyoTemplate(apiKey, templateId, body, previousBody);
        if (!result.ok) return result;
      }
    }
  }
  return { ok: true };
}

/** Assigns a selected saved template to the matching event flow's Send Email action. */
export async function assignKlaviyoTemplateToFlow(
  event: string,
  templateId: string,
): Promise<{ ok: boolean; error?: string }> {
  const flowName = KLAVIYO_EVENTS[event];
  const apiKey = process.env.KLAVIYO_PRIVATE_API_KEY?.trim();
  if (!flowName) return { ok: true };
  if (!apiKey) return { ok: false, error: "Klaviyo is not configured (set KLAVIYO_PRIVATE_API_KEY)" };

  const headers = klaviyoHeaders(apiKey);
  const flowsResponse = await fetch("https://a.klaviyo.com/api/flows", {
    method: "GET",
    headers: { ...headers, "Content-Type": "application/json" },
  });
  if (!flowsResponse.ok) return { ok: false, error: `Klaviyo flow lookup failed (HTTP ${flowsResponse.status})` };

  const flows = await flowsResponse.json() as {
    data?: Array<{ id?: string; attributes?: { name?: string } }>;
  };
  const matchingFlows = (flows.data || []).filter((flow) => flow.id && flow.attributes?.name === flowName);
  if (!matchingFlows.length) return { ok: false, error: `Klaviyo flow not found: ${flowName}` };

  let updated = false;
  for (const flow of matchingFlows) {
    const actionsResponse = await fetch(
      `https://a.klaviyo.com/api/flows/${flow.id}/flow-actions?filter=equals(action_type,"SEND_EMAIL")`,
      { method: "GET", headers: { ...headers, "Content-Type": "application/json" } },
    );
    if (!actionsResponse.ok) return { ok: false, error: `Klaviyo flow actions lookup failed (HTTP ${actionsResponse.status})` };
    const actions = await actionsResponse.json() as { data?: Array<{ id?: string }> };

    for (const action of actions.data || []) {
      if (!action.id) continue;
      const actionResponse = await fetch(`https://a.klaviyo.com/api/flow-actions/${action.id}`, {
        method: "GET",
        headers: { ...headers, "Content-Type": "application/json" },
      });
      if (!actionResponse.ok) return { ok: false, error: `Klaviyo flow action lookup failed (HTTP ${actionResponse.status})` };
      const actionPayload = await actionResponse.json() as {
        data?: { id?: string; attributes?: { definition?: { type?: string; data?: { message?: Record<string, unknown> } } } };
      };
      let definition = actionPayload.data?.attributes?.definition;
      let message = definition?.data?.message;
      if (!message) {
        const messagesResponse = await fetch(`https://a.klaviyo.com/api/flow-actions/${action.id}/flow-messages`, {
          method: "GET",
          headers: { ...headers, "Content-Type": "application/json" },
        });
        if (!messagesResponse.ok) return { ok: false, error: `Klaviyo flow message lookup failed (HTTP ${messagesResponse.status})` };
        const messages = await messagesResponse.json() as {
          data?: Array<{ attributes?: { definition?: Record<string, unknown> } }>;
        };
        const messageDefinition = messages.data?.[0]?.attributes?.definition;
        if (messageDefinition) {
          definition = { type: "send-email", data: { message: messageDefinition } };
          message = messageDefinition;
        }
      }
      if (!definition || !message) continue;

      const updateResponse = await fetch(`https://a.klaviyo.com/api/flow-actions/${action.id}`, {
        method: "PATCH",
        headers,
        body: JSON.stringify({
          data: {
            type: "flow-action",
            id: action.id,
            attributes: {
              definition: {
                ...definition,
                data: {
                  ...definition.data,
                  message: { ...message, template_id: templateId, transactional: true },
                },
              },
            },
          },
        }),
      });
      if (!updateResponse.ok) return { ok: false, error: await klaviyoError(updateResponse, "Klaviyo flow template update failed") };

      const verifyResponse = await fetch(`https://a.klaviyo.com/api/flow-actions/${action.id}/flow-messages`, {
        method: "GET",
        headers: { ...headers, "Content-Type": "application/json" },
      });
      if (!verifyResponse.ok) return { ok: false, error: `Klaviyo flow update verification failed (HTTP ${verifyResponse.status})` };
      const verifiedMessages = await verifyResponse.json() as {
        data?: Array<{ attributes?: { definition?: { template_id?: string; transactional?: boolean } } }>;
      };
      const verifiedDefinition = verifiedMessages.data?.[0]?.attributes?.definition;
      if (verifiedDefinition?.template_id !== templateId) {
        return { ok: false, error: "Klaviyo accepted the flow update request" };
      }
      if (verifiedDefinition.transactional !== true) {
        return { ok: false, error: "Klaviyo requires transactional status to be applied and reviewed in Klaviyo" };
      }
      updated = true;
    }
  }

  return updated ? { ok: true } : { ok: false, error: `No Send Email action found in ${flowName}` };
}

export async function syncKlaviyoTemplate(
  event: string,
  subject: string,
  body: string,
  previousBody?: string,
): Promise<{ ok: boolean; synced: boolean; error?: string }> {
  const templateId = KLAVIYO_TEMPLATE_IDS[event];
  if (!templateId) return { ok: true, synced: false };

  const apiKey = process.env.KLAVIYO_PRIVATE_API_KEY?.trim();
  if (!apiKey) return { ok: false, synced: false, error: "Klaviyo is not configured (set KLAVIYO_PRIVATE_API_KEY)" };

  const savedTemplate = await updateKlaviyoTemplate(apiKey, templateId, body, previousBody);
  if (!savedTemplate.ok) return { ok: false, synced: false, error: savedTemplate.error };

  const flowTemplate = await syncKlaviyoFlowTemplate(apiKey, event, body, previousBody);
  if (!flowTemplate.ok) return { ok: false, synced: false, error: flowTemplate.error };

  // Klaviyo flow message subjects are not template attributes; the app subject remains local.
  void subject;
  return { ok: true, synced: true };
}

/** Sends a server-side event that can trigger a Klaviyo flow. */
export async function sendKlaviyoEvent(
  shop: string,
  event: string,
  to: string,
  vars: EmailVars,
): Promise<{ ok: boolean; error?: string }> {
  const apiKey = process.env.KLAVIYO_PRIVATE_API_KEY?.trim();
  const metricName = KLAVIYO_EVENTS[event];
  if (!apiKey || !metricName) {
    return { ok: false, error: metricName ? "Klaviyo is not configured" : `Unsupported Klaviyo event: ${event}` };
  }

  const recipient = to.trim();
  if (!recipient) return { ok: false, error: "No recipient email address" };
  const customerName = stringValue(vars.customerName ?? vars.customer_name);
  const profileFirstName = stringValue(vars.first_name) || firstName(customerName);

  const response = await fetch("https://a.klaviyo.com/api/events", {
    method: "POST",
    headers: {
      Authorization: `Klaviyo-API-Key ${apiKey}`,
      Accept: "application/vnd.api+json",
      "Content-Type": "application/vnd.api+json",
      revision: process.env.KLAVIYO_API_REVISION?.trim() || "2026-10-15",
    },
    body: JSON.stringify({
      data: {
        type: "event",
        attributes: {
          unique_id: `${shop}:${event}:${stringValue(vars.requestNumber ?? vars.request_number ?? vars.orderNumber ?? vars.order_number)}:${recipient}`,
          properties: {
            ...eventProperties(vars),
            shop,
          },
          metric: { data: { type: "metric", attributes: { name: metricName } } },
          profile: {
            data: {
              type: "profile",
              attributes: {
                email: recipient,
                first_name: profileFirstName,
                properties: { shopify_shop: shop },
              },
            },
          },
        },
      },
    }),
  });

  if (response.ok) return { ok: true };

  let detail = `HTTP ${response.status}`;
  try {
    const payload = await response.json() as { errors?: Array<{ detail?: string }> };
    if (payload.errors?.[0]?.detail) detail = payload.errors[0].detail;
  } catch {
    // Keep the HTTP status when Klaviyo does not return JSON.
  }
  console.error(`[Email] Klaviyo event failed: ${detail}`);
  return { ok: false, error: detail };
}
