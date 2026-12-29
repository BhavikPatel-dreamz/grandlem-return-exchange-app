import { useEffect, useState } from "react";
import type { ActionFunctionArgs, HeadersFunction, LoaderFunctionArgs } from "react-router";
import { useFetcher, Form, useActionData, useLoaderData, redirect } from "react-router";
import { useAppBridge } from "@shopify/app-bridge-react";
import { authenticate } from "../shopify.server";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { SettingsLayout } from "../components/admin/SettingsLayout";
import { ReturnReasonsSection } from "../components/admin/ReturnReasonsSection";
import { ReturnImageCommentSection } from "../components/admin/ReturnImageCommentSection";
import {
  getOrCreateSettings,
  updateSettings,
  parseJson,
  getReturnImageCommentConfig,
  updateReturnImageCommentConfig,
  getCommercialInvoiceConfig,
} from "../services/settings.server";
import prisma from "../db.server";
import { toCountryCode } from "../services/country-code";
import {
  listReturnReasons,
  createReturnReason,
  updateReturnReason,
  ensureDefaultReturnReasons,
} from "../services/return-reasons.server";
import {
  listExclusionRules,
  createExclusionRule,
  deleteExclusionRule,
} from "../services/exclusion-rules.server";
import {
  listDeadlineExtensions,
  upsertDeadlineExtension,
  deleteDeadlineExtension,
} from "../services/deadline-extensions.server";
import { syncCarriers, saveShippyproConnection, getShippyproConnection, maskShippyproKey } from "../services/shippypro.server";

const ROUTING_MARKETS = ["DEFAULT"] as const;
const DEADLINE_UNIT_DAYS = { days: 1, weeks: 7, months: 30 } as const;

function deadlineDaysFromForm(formData: FormData, prefix: "returnDeadline" | "exchangeDeadline") {
  const amount = Number(formData.get(`${prefix}Days`));
  const unit = String(formData.get(`${prefix}Unit`) || "days") as keyof typeof DEADLINE_UNIT_DAYS;
  return Math.round(amount * (DEADLINE_UNIT_DAYS[unit] || 1));
}

function deadlineDisplay(days: number) {
  if (days > 0 && days % 30 === 0) return { amount: days / 30, unit: "months" };
  if (days > 0 && days % 7 === 0) return { amount: days / 7, unit: "weeks" };
  return { amount: days, unit: "days" };
}

type ReturnMethod = {
  carrierId?: string;
  service?: string;
  // Fallback parcel when the original outbound shipment cannot be found.
  parcel?: { weight: number; length: number; width: number; height: number };
};

type VariantSearchResult = { id: string; title: string };

function parseParcel(formData: FormData, market: string): ReturnMethod["parcel"] | null {
  const read = (field: string) => Number(String(formData.get(`parcel${field}_${market}`) || "").replace(",", "."));
  const parcel = { weight: read("Weight"), length: read("Length"), width: read("Width"), height: read("Height") };
  return Object.values(parcel).every((v) => Number.isFinite(v) && v > 0) ? parcel : null;
}

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const shop = session.shop;
  const url = new URL(request.url);
  const tab = url.searchParams.get("tab");
  if (tab === "emails") return redirect("/app/email-templates?tab=emails");

  const settings = await getOrCreateSettings(shop);
  await ensureDefaultReturnReasons(shop);
  const reasons = await listReturnReasons(shop);
  const exclusions = await listExclusionRules(shop);
  const deadlineExtensions = await listDeadlineExtensions(shop);
  return {
    shop,
    settings: {
      returnDeadlineDays: settings.returnDeadlineDays,
      exchangeDeadlineDays: settings.exchangeDeadlineDays,
      autoApproveRequests: settings.autoApproveRequests,
      autoRefundOnInspection: settings.autoRefundOnInspection,
      refundShippingCost: settings.refundShippingCost,
      returnFeeType: settings.returnFeeType,
      returnFeeValue: settings.returnFeeValue,
      storeCreditBonusPercent: settings.storeCreditBonusPercent,
      claimRequiresPhoto: settings.claimRequiresPhoto,
      claimMinPhotos: settings.claimMinPhotos,
      claimMinCommentLength: settings.claimMinCommentLength,
      labelTimingPerMarket: parseJson<Record<string, string>>(settings.labelTimingPerMarket, {}),
      defaultReturnMethodPerMarket: parseJson<Record<string, ReturnMethod>>(settings.defaultReturnMethodPerMarket, {}),
      warehouseAddressesPerMarket: parseJson<Record<string, Record<string, string>>>(settings.warehouseAddressesPerMarket, {}),
      commercialInvoiceCountries: getCommercialInvoiceConfig(settings).countries,
      commercialInvoiceExcludedCountries: getCommercialInvoiceConfig(settings).excludedCountries,
    },
    reasons,
    exclusions,
    deadlineExtensions,
    shippypro: await (async () => {
      const connection = await getShippyproConnection(shop);
      // Only the masked hint goes to the browser, never the key itself.
      return { ...connection, maskedKey: connection.hasKey ? maskShippyproKey(connection.hint) : "" };
    })(),
    carriers: await prisma.carrier.findMany({
      where: { shop },
      orderBy: { name: "asc" },
      select: { id: true, shippyproCarrierId: true, name: true, service: true, syncedAt: true },
    }),
    courierServices: await prisma.courierService.findMany({
      where: { shop },
      orderBy: { service: "asc" },
      select: { shippyproCarrierId: true, service: true },
    }),
    returnImageCommentConfig: getReturnImageCommentConfig(settings),
  };
};

export const action = async ({ request }: ActionFunctionArgs) => {
  const { session, admin } = await authenticate.admin(request);
  const shop = session.shop;
  const formData = await request.formData();
  const intent = String(formData.get("_action") || "save_settings");

  try {
    if (intent === "save_settings") {
      await updateSettings(shop, {
        returnDeadlineDays: deadlineDaysFromForm(formData, "returnDeadline"),
        exchangeDeadlineDays: deadlineDaysFromForm(formData, "exchangeDeadline"),
        ...(formData.has("autoRefundOnInspection") && {
          autoRefundOnInspection: formData.get("autoRefundOnInspection") === "on",
        }),
        refundShippingCost: formData.get("refundShippingCost") === "on",
        claimRequiresPhoto: formData.get("claimRequiresPhoto") === "on",
        claimMinPhotos: Number(formData.get("claimMinPhotos")),
        claimMinCommentLength: Number(formData.get("claimMinCommentLength")),
      });
      return { ok: true, message: "Settings saved" };
    }

    if (intent === "save_return_fee") {
      await updateSettings(shop, {
        returnFeeType: String(formData.get("returnFeeType") || "none"),
        returnFeeValue: Number(formData.get("returnFeeValue") || 0),
      });
      return { ok: true, message: "Return shipping fee saved" };
    }

    if (intent === "save_commercial_invoice_settings") {
      const parseCountries = (field: string) => [...new Set(String(formData.get(field) || "")
        .split(/[\s,;]+/)
        .map((value) => toCountryCode(value))
        .filter((value) => /^[A-Z]{2}$/.test(value)))];
      const countries = parseCountries("commercialInvoiceCountries");
      const excludedCountries = parseCountries("commercialInvoiceExcludedCountries");
      const overlap = countries.filter((country) => excludedCountries.includes(country));
      if (overlap.length > 0) {
        return { ok: false, message: `A country cannot be in both lists: ${overlap.join(", ")}` };
      }
      await updateSettings(shop, { commercialInvoiceCountries: countries, commercialInvoiceExcludedCountries: excludedCountries });
      return { ok: true, message: "Commercial invoice country settings saved" };
    }

    if (intent === "save_store_credit_bonus") {
      await updateSettings(shop, {
        storeCreditBonusPercent: Math.max(0, Number(formData.get("storeCreditBonusPercent") || 0)),
      });
      return { ok: true, message: "Store credit bonus saved" };
    }

    if (intent === "save_approval_settings") {
      await updateSettings(shop, {
        autoApproveRequests: formData.get("autoApproveRequests") === "true",
      });
      return { ok: true, message: "Approval settings saved" };
    }

    if (intent === "save_routing_settings") {
      const current = await getOrCreateSettings(shop);
      const timings = parseJson<Record<string, string>>(current.labelTimingPerMarket, {});
      const methods = parseJson<Record<string, ReturnMethod>>(current.defaultReturnMethodPerMarket, {});
      const warehouses = parseJson<Record<string, Record<string, string>>>(current.warehouseAddressesPerMarket, {});

      for (const market of ROUTING_MARKETS) {
        timings[market] = String(formData.get(`labelTiming_${market}`) || "after_approval") === "immediate"
          ? "immediate"
          : "after_approval";

        const parcel = parseParcel(formData, market);
        const method: ReturnMethod = {
          carrierId: String(formData.get(`carrierId_${market}`) || "").trim(),
          service: String(formData.get(`service_${market}`) || "").trim(),
          ...(parcel ? { parcel } : {}),
        };
        if (method.carrierId || method.service || method.parcel) methods[market] = method;
        else delete methods[market];

        const address = Object.fromEntries(
          ["name", "company", "address1", "address2", "city", "state", "zip", "country", "phone"].map((field) => [
            field,
            String(formData.get(`${field}_${market}`) || "").trim(),
          ]),
        );
        // ShippyPro only accepts 2-letter country codes.
        if (address.country) address.country = toCountryCode(address.country);
        if (Object.values(address).some(Boolean)) warehouses[market] = address;
        else delete warehouses[market];
      }

      await updateSettings(shop, {
        labelTimingPerMarket: timings as Record<string, "immediate" | "after_approval">,
        defaultReturnMethodPerMarket: methods,
        warehouseAddressesPerMarket: warehouses,
      });
      return { ok: true, message: "Return routing settings saved" };
    }

    if (intent === "save_return_reasons") {
      const allReasons = await listReturnReasons(shop);
      for (const r of allReasons) {
        const activeVal = formData.get(`reason_active_${r.id}`);
        if (activeVal !== null) {
          await updateReturnReason(shop, r.id, { active: activeVal === "on" });
        }
      }
      return { ok: true, message: "Return reasons updated successfully" };
    }

    if (intent === "create_custom_reason") {
      const labelEn = String(formData.get("labelEn") || "").trim();
      const appliesTo = String(formData.get("appliesTo") || "return,exchange");
      if (labelEn) {
        const reason = await createReturnReason(shop, {
          labelEn,
          appliesTo,
          active: true,
          autoRestock: false,
        });
        return { ok: true, message: "Custom reason added", reason };
      }
      return { ok: false, message: "Please enter a reason name" };
    }

    if (intent === "create_sub_reason") {
      const labelEn = String(formData.get("labelEn") || "").trim();
      const parentLabel = String(formData.get("parentLabel") || "").trim();
      const appliesTo = String(formData.get("appliesTo") || "return,exchange");
      if (labelEn) {
        await createReturnReason(shop, {
          labelEn,
          parentLabel,
          appliesTo,
          active: true,
          autoRestock: false,
        });
        return { ok: true, message: `Sub-reason "${labelEn}" added` };
      }
      return { ok: false, message: "Please enter a sub-reason name" };
    }

    if (intent === "update_reason_code") {
      const reasonId = String(formData.get("reasonId"));
      const code = String(formData.get("code") || "").trim();
      // labelSv removed - Swedish support removed
      return { ok: true, message: "Reason code updated" };
    }

    if (intent === "archive_reason") {
      const reasonId = String(formData.get("reasonId"));
      await updateReturnReason(shop, reasonId, { active: false });
      return { ok: true, message: "Reason archived" };
    }

    if (intent === "unarchive_reason") {
      const reasonId = String(formData.get("reasonId"));
      await updateReturnReason(shop, reasonId, { active: true });
      return { ok: true, message: "Reason restored from archive" };
    }

    if (intent === "toggle_reason") {
      const id = String(formData.get("id"));
      const active = formData.get("active") === "true";
      await updateReturnReason(shop, id, { active: !active });
      return { ok: true, message: "Return reason updated" };
    }

    if (intent === "create_exclusion") {
      const targetType = String(formData.get("targetType")) as "collection" | "product" | "variant";
      const applyVariantTitleToAllProducts = formData.get("applyVariantTitleToAllProducts") === "on";
      const variantTitle = String(formData.get("variantTitle") || "").trim();
      const targetId = targetType === "variant" && applyVariantTitleToAllProducts && variantTitle
        ? `title:${variantTitle}`
        : String(formData.get("targetId") || "").trim();
      const normalizeId = (id: string) => id.startsWith("gid://") ? id.slice(id.lastIndexOf("/") + 1) : id;
      const normalizeTarget = (id: string) => id.startsWith("title:")
        ? `title:${id.slice(6).trim().toLowerCase()}`
        : normalizeId(id);
      const alreadyExists = (await listExclusionRules(shop)).some(
        (rule) => rule.targetType === targetType && normalizeTarget(rule.targetId) === normalizeTarget(targetId),
      );
      if (alreadyExists) return { ok: false, message: "This exclusion has already been added" };

      await createExclusionRule(shop, {
        targetType,
        targetId,
        appliesToReturns: formData.get("appliesToReturns") === "on",
        appliesToExchanges: formData.get("appliesToExchanges") === "on",
      });
      return { ok: true, message: "Exclusion rule created" };
    }

    if (intent === "search_variant_titles") {
      const query = String(formData.get("query") || "").trim();
      if (!query) return { ok: true, variants: [] as VariantSearchResult[] };
      const searchQuery = `title:"${query.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
      const response = await admin.graphql(
        `#graphql
        query SearchVariants($query: String!) {
          productVariants(first: 100, query: $query) {
            edges { node { id title } }
          }
        }`,
        { variables: { query: searchQuery } },
      );
      const json = await response.json();
      const variants: VariantSearchResult[] = [];
      const seenTitles = new Set<string>();
      for (const edge of json?.data?.productVariants?.edges || []) {
        const node = edge?.node;
        if (!node?.id || !node?.title) continue;
        const title = String(node.title).trim();
        const titleKey = title.toLowerCase();
        if (seenTitles.has(titleKey)) continue;
        seenTitles.add(titleKey);
        variants.push({ id: String(node.id), title });
      }
      return { ok: true, variants };
    }

    if (intent === "delete_exclusion") {
      await deleteExclusionRule(shop, String(formData.get("id")));
      return { ok: true, message: "Exclusion rule deleted" };
    }

    if (intent === "create_deadline_extension") {
      await upsertDeadlineExtension(shop, {
        shopifyOrderId: String(formData.get("shopifyOrderId") || ""),
        type: String(formData.get("deadlineType")) as "return" | "exchange" | "complaint",
        newDeadline: new Date(`${String(formData.get("newDeadline") || "")}T23:59:59.999Z`),
        note: String(formData.get("note") || "") || undefined,
      });
      return { ok: true, message: "Deadline extension saved" };
    }

    if (intent === "delete_deadline_extension") {
      await deleteDeadlineExtension(shop, String(formData.get("id")));
      return { ok: true, message: "Deadline extension deleted" };
    }

    if (intent === "sync_carriers") {
      const result = await syncCarriers(shop);
      if (!result.ok) {
        return { ok: false, message: `Carrier sync failed: ${result.error}` };
      }
      const count = Array.isArray(result.data) ? result.data.length : 0;
      return { ok: true, message: `Carriers synced (${count}).` };
    }

    if (intent === "save_return_image_comment_config") {
      const enabled = formData.get("enabled") === "true";
      const imageUploadMode = String(formData.get("imageUploadMode") || "optional") as "optional" | "mandatory" | "disabled";
      const maxPhotos = Number(formData.get("maxPhotos") || 1);
      const includeInstructions = formData.get("includeInstructions") === "on";
      const instructions = String(formData.get("instructions") || "").slice(0, 60);
      const commentMode = String(formData.get("commentMode") || "optional") as "optional" | "mandatory" | "disabled";

      await updateReturnImageCommentConfig(shop, {
        enabled,
        imageUploadMode,
        maxPhotos,
        includeInstructions,
        instructions,
        commentMode,
      });
      return { ok: true, message: "Return image and comment options saved" };
    }

    if (intent === "save_shippypro_key") {
      await saveShippyproConnection(
        shop,
        String(formData.get("shippyproApiKey") || ""),
        String(formData.get("shippyproApiUrl") || "").trim() || null,
      );
      return { ok: true, message: "ShippyPro connection saved" };
    }

    return { ok: false, message: "Unknown action" };
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : "Error" };
  }
};


const MARKET_INFO: Record<string, { label: string; flag: string; badge: string; description: string }> = {
  DEFAULT: {
    label: "Default",
    flag: "🌐",
    badge: "Global",
    description: "Destination and carrier rules for all customer return requests not covered by a specific country rule.",
  },
  US: {
    label: "United States",
    flag: "🇺🇸",
    badge: "US",
    description: "Destination warehouse and carrier configuration for return orders shipped from the United States.",
  },
  SE: {
    label: "Sweden",
    flag: "🇸🇪",
    badge: "SE",
    description: "Destination warehouse and carrier configuration for return orders shipped from Sweden.",
  },
  GB: {
    label: "United Kingdom",
    flag: "🇬🇧",
    badge: "GB",
    description: "Destination warehouse and carrier configuration for return orders shipped from the United Kingdom.",
  },
};

export function SettingsView() {
  const data = useLoaderData<typeof loader>();
  const returnDeadline = deadlineDisplay(data.settings.returnDeadlineDays ?? 14);
  const exchangeDeadline = deadlineDisplay(data.settings.exchangeDeadlineDays ?? 14);
  const [activeTab, setActiveTab] = useState<"general" | "compliance" | "integrations">("general");
  const [showExtendForm, setShowExtendForm] = useState(false);
  const [selectedRoutingMarket, setSelectedRoutingMarket] = useState<string>("DEFAULT");
  const [exclusionTargetType, setExclusionTargetType] = useState<"collection" | "product" | "variant">("collection");
  const [exclusionTargetId, setExclusionTargetId] = useState("");
  const [selectedExclusionResource, setSelectedExclusionResource] = useState<{ title: string; id: string; image?: string; variantTitle?: string } | null>(null);
  const [showVariantPicker, setShowVariantPicker] = useState(false);
  const [variantSearch, setVariantSearch] = useState("");
  const fetcher = useFetcher<typeof action>();
  const exclusionFetcher = useFetcher<typeof action>();
  const variantPickerFetcher = useFetcher<typeof action>();
  const isAddingExclusion = exclusionFetcher.state === "submitting"
    || (exclusionFetcher.state === "loading" && exclusionFetcher.data?.ok !== false);
  const shopify = useAppBridge();

  async function chooseExclusionResource() {
    if (exclusionTargetType === "variant") {
      setVariantSearch("");
      setShowVariantPicker(true);
      return;
    }
    const selected = await shopify.resourcePicker({ type: exclusionTargetType, action: "select" });
    const resource = selected?.[0];
    if (!resource) return;

    const resourceDetails = resource as {
      id: string;
      title: string;
      displayName?: string;
      image?: { originalSrc?: string } | null;
      images?: { originalSrc?: string }[];
      product?: { title?: string; images?: { originalSrc?: string }[] };
    };
    const image = resourceDetails.image?.originalSrc
      ?? resourceDetails.images?.[0]?.originalSrc
      ?? resourceDetails.product?.images?.[0]?.originalSrc;
    const title = resourceDetails.displayName
      ? `${resourceDetails.product?.title || "Product"} / ${resourceDetails.title}`
      : resourceDetails.title;
    const variantTitle = exclusionTargetType === "variant" ? resourceDetails.title : undefined;

    setExclusionTargetId(resourceDetails.id);
    setSelectedExclusionResource({ id: resourceDetails.id, title, image, variantTitle });
  }

  useEffect(() => {
    if (fetcher.data?.message) shopify.toast.show(fetcher.data.message, { isError: fetcher.data.ok === false });
  }, [fetcher.data, shopify]);

  // Plain <Form> saves (deadlines, return fee, approval, extensions) get the same confirmation.
  const actionData = useActionData<typeof action>();
  useEffect(() => {
    if (actionData?.message) shopify.toast.show(actionData.message, { isError: actionData.ok === false });
  }, [actionData, shopify]);

  return (
    <SettingsLayout activeTab="settings">
      <div className="returbo-pills-bar">
        <button
          type="button"
          className={`returbo-pill-btn ${activeTab === "general" ? "active" : ""}`}
          onClick={() => setActiveTab("general")}
        >
          General settings
        </button>
        <button
          type="button"
          className={`returbo-pill-btn ${activeTab === "compliance" ? "active" : ""}`}
          onClick={() => setActiveTab("compliance")}
        >
          Special settings
        </button>
        <button
          type="button"
          className={`returbo-pill-btn ${activeTab === "integrations" ? "active" : ""}`}
          onClick={() => setActiveTab("integrations")}
        >
          Integrations
        </button>
      </div>

      <div style={{ display: activeTab === "general" ? "block" : "none" }}>
        <ReturnReasonsSection
          reasons={data.reasons}
          claimRequiresPhoto={data.settings.claimRequiresPhoto}
        />

        <div className="returbo-card" style={{ marginBottom: 24 }}>
          <div className="returbo-card-header">
            <h2 className="returbo-card-title">Reviewing and pre-approving return requests</h2>
            <p className="returbo-card-subtitle">
              Choose whether requests are approved automatically or held for manual review before labels are sent. Automatic approval does not issue refunds; refunds still follow your normal review process.
            </p>
          </div>
          <Form method="post">
            <input type="hidden" name="_action" value="save_approval_settings" />
            <div style={{ display: "flex", flexDirection: "column", gap: 12, marginBottom: 18 }}>
              <div style={{ display: "flex", alignItems: "center", gap: 10, fontSize: 13 }}>
                <input
                  type="radio"
                  id="auto-approve-requests-yes"
                  aria-labelledby="auto-approve-requests-yes-label"
                  name="autoApproveRequests"
                  value="true"
                  defaultChecked={data.settings.autoApproveRequests}
                  style={{ accentColor: "var(--returbo-pink)" }}
                />
                <span id="auto-approve-requests-yes-label"><strong>Automatically pre-approve all your return requests</strong></span>
              </div>
              <div style={{ display: "flex", alignItems: "center", gap: 10, fontSize: 13 }}>
                <input
                  type="radio"
                  id="auto-approve-requests-no"
                  aria-labelledby="auto-approve-requests-no-label"
                  name="autoApproveRequests"
                  value="false"
                  defaultChecked={!data.settings.autoApproveRequests}
                  style={{ accentColor: "var(--returbo-pink)" }}
                />
                <span id="auto-approve-requests-no-label"><strong>Manually pre-approve all your return requests</strong></span>
              </div>
            </div>
            <button type="submit" className="returbo-btn-primary">Save approval settings</button>
          </Form>
        </div>

        <ReturnImageCommentSection config={data.returnImageCommentConfig} />

        {/* Request deadline card */}
        <div className="returbo-card" style={{ marginBottom: 22 }}>
          <div className="returbo-card-header" style={{ marginBottom: 18, paddingBottom: 0, borderBottom: "none" }}>
            <h2 className="returbo-card-title" style={{ fontFamily: 'Georgia, "Times New Roman", serif', fontSize: 18, fontWeight: 700, color: "#111827", margin: "0 0 6px 0" }}>
              Request deadline
            </h2>
            <p className="returbo-card-subtitle" style={{ fontSize: 12.5, color: "#6b7280", margin: 0, lineHeight: 1.5 }}>
              You can limit the time that a customer has to send in any request from the time the order was fulfilled.
            </p>
          </div>

          <Form method="post" id="save-settings-form">
            <input type="hidden" name="_action" value="save_settings" />

            <div style={{ display: "flex", flexDirection: "column", gap: 18 }}>
              {/* Returns */}
              <div>
                <div style={{ fontWeight: 700, fontSize: 13, color: "#111827", marginBottom: 6 }}>
                  Returns
                </div>
                <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap", fontSize: 12.5, color: "#374151" }}>
                  <input
                    type="number"
                    name="returnDeadlineDays"
                    defaultValue={String(returnDeadline.amount)}
                    style={{
                      width: 58,
                      height: 34,
                      textAlign: "center",
                      border: "1px solid #d1d5db",
                      borderRadius: 4,
                      fontSize: 12.5,
                      color: "#111827",
                      background: "#ffffff",
                      boxSizing: "border-box",
                    }}
                  />
                  <select
                    name="returnDeadlineUnit"
                    defaultValue={returnDeadline.unit}
                    style={{
                      height: 34,
                      padding: "0 8px",
                      border: "1px solid #d1d5db",
                      borderRadius: 4,
                      fontSize: 12.5,
                      color: "#111827",
                      background: "#ffffff",
                      cursor: "pointer",
                      boxSizing: "border-box",
                    }}
                  >
                    <option value="days">Days</option>
                    <option value="weeks">Weeks</option>
                    <option value="months">Months</option>
                  </select>
                  <span>
                    is the general allowed period to submit a <strong>return request</strong> after the item has been shipped.
                  </span>
                  <span title="Allowed period after shipment" style={{ color: "#9ca3af", cursor: "help", display: "inline-flex", alignItems: "center" }}>
                    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                      <circle cx="12" cy="12" r="10" />
                      <path d="M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3" />
                      <line x1="12" y1="17" x2="12.01" y2="17" />
                    </svg>
                  </span>
                </div>
              </div>

              {/* Exchanges */}
              <div>
                <div style={{ fontWeight: 700, fontSize: 13, color: "#111827", marginBottom: 6 }}>
                  Exchanges
                </div>
                <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap", fontSize: 12.5, color: "#374151" }}>
                  <input
                    type="number"
                    name="exchangeDeadlineDays"
                    defaultValue={String(exchangeDeadline.amount)}
                    style={{
                      width: 58,
                      height: 34,
                      textAlign: "center",
                      border: "1px solid #d1d5db",
                      borderRadius: 4,
                      fontSize: 12.5,
                      color: "#111827",
                      background: "#ffffff",
                      boxSizing: "border-box",
                    }}
                  />
                  <select
                    name="exchangeDeadlineUnit"
                    defaultValue={exchangeDeadline.unit}
                    style={{
                      height: 34,
                      padding: "0 8px",
                      border: "1px solid #d1d5db",
                      borderRadius: 4,
                      fontSize: 12.5,
                      color: "#111827",
                      background: "#ffffff",
                      cursor: "pointer",
                      boxSizing: "border-box",
                    }}
                  >
                    <option value="days">Days</option>
                    <option value="weeks">Weeks</option>
                    <option value="months">Months</option>
                  </select>
                  <span>
                    is the general allowed period to submit an <strong>exchange request</strong> after the item has been shipped.
                  </span>
                </div>
              </div>

              {/* Inspection and Claim Requirements */}
              <div style={{ marginTop: 14, paddingTop: 16, borderTop: "1px solid #f1f5f9", display: "flex", flexDirection: "column", gap: 10 }}>
                <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 13, color: "#374151", cursor: "pointer" }}>
                  <input
                    type="checkbox"
                    name="refundShippingCost"
                    defaultChecked={data.settings.refundShippingCost}
                    style={{ width: 15, height: 15, accentColor: "#181818", cursor: "pointer" }}
                  />
                  <span>Include shipping in refunds</span>
                </label>
                <div style={{ display: "flex", gap: 18, flexWrap: "wrap", marginTop: 4 }}>
                  <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 12.5, color: "#374151" }}>
                    <span>Minimum photos per complaint:</span>
                    <input
                      type="number"
                      name="claimMinPhotos"
                      defaultValue={String(data.settings.claimMinPhotos)}
                      style={{ width: 50, height: 30, textAlign: "center", border: "1px solid #d1d5db", borderRadius: 4, fontSize: 12.5 }}
                    />
                  </label>
                  <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 12.5, color: "#374151" }}>
                    <span>Minimum comment length for complaints:</span>
                    <input
                      type="number"
                      name="claimMinCommentLength"
                      defaultValue={String(data.settings.claimMinCommentLength)}
                      style={{ width: 50, height: 30, textAlign: "center", border: "1px solid #d1d5db", borderRadius: 4, fontSize: 12.5 }}
                    />
                  </label>
                </div>
              </div>

              {/* Submit Button */}
              <div style={{ display: "flex", justifyContent: "flex-end", marginTop: 12 }}>
                <button
                  type="submit"
                  style={{
                    backgroundColor: "#181818",
                    color: "#ffffff",
                    border: "none",
                    borderRadius: 6,
                    padding: "8px 20px",
                    fontSize: 12.5,
                    fontWeight: 600,
                    cursor: "pointer",
                    boxShadow: "0 1px 2px rgba(222, 64, 102, 0.2)",
                  }}
                >
                  Save changes
                </button>
              </div>
            </div>
          </Form>
        </div>

        {/* Return shipping fee card */}
        <div className="returbo-card" style={{ marginBottom: 22 }}>
          <div className="returbo-card-header" style={{ marginBottom: 14, paddingBottom: 0, borderBottom: "none" }}>
            <h2 className="returbo-card-title" style={{ fontFamily: 'Georgia, "Times New Roman", serif', fontSize: 18, fontWeight: 700, color: "#111827", margin: "0 0 6px 0" }}>
              Return shipping fee
            </h2>
            <p className="returbo-card-subtitle" style={{ fontSize: 12.5, color: "#6b7280", margin: 0, lineHeight: 1.5 }}>
              Deducted from the refund on returns. Customers see an estimated refund when they request a return; the amount is final once the return label is created.
              Example: $200 item with a $10 fixed fee (or 5% of a $200 order) refunds $190.
            </p>
          </div>

          <Form method="post">
            <input type="hidden" name="_action" value="save_return_fee" />
            <div style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "center", fontSize: 12.5, color: "#374151" }}>
              <select
                name="returnFeeType"
                defaultValue={data.settings.returnFeeType}
                style={{ height: 30, border: "1px solid #d1d5db", borderRadius: 4, fontSize: 12.5, padding: "0 6px", background: "#ffffff" }}
              >
                <option value="none">No fee</option>
                <option value="fixed">Fixed amount (order currency)</option>
                <option value="percent">% of total order value</option>
              </select>
              <input
                type="number"
                name="returnFeeValue"
                min="0"
                step="0.01"
                defaultValue={String(data.settings.returnFeeValue)}
                style={{ width: 90, height: 30, textAlign: "center", border: "1px solid #d1d5db", borderRadius: 4, fontSize: 12.5 }}
              />
              <span style={{ color: "#6b7280" }}>Amount, or percentage when "% of total order value" is chosen.</span>
            </div>
            <div style={{ display: "flex", justifyContent: "flex-end", marginTop: 12 }}>
              <button
                type="submit"
                style={{
                  backgroundColor: "#de4066",
                  color: "#ffffff",
                  border: "none",
                  borderRadius: 6,
                  padding: "8px 20px",
                  fontSize: 12.5,
                  fontWeight: 600,
                  cursor: "pointer",
                  boxShadow: "0 1px 2px rgba(222, 64, 102, 0.2)",
                }}
              >
                Save changes
              </button>
            </div>
          </Form>
        </div>

        <div className="returbo-card" style={{ marginBottom: 22 }}>
          <div className="returbo-card-header" style={{ marginBottom: 14, paddingBottom: 0, borderBottom: "none" }}>
            <h2 className="returbo-card-title" style={{ fontFamily: 'Georgia, "Times New Roman", serif', fontSize: 18, fontWeight: 700, color: "#111827", margin: "0 0 6px 0" }}>
              Store credit bonus
            </h2>
            <p className="returbo-card-subtitle" style={{ fontSize: 12.5, color: "#6b7280", margin: 0, lineHeight: 1.5 }}>
              Add this percentage to the eligible item value when a customer chooses store credit.
            </p>
          </div>

          <Form method="post">
            <input type="hidden" name="_action" value="save_store_credit_bonus" />
            <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 12.5, color: "#374151" }}>
              <span>Bonus percentage</span>
              <input
                type="number"
                name="storeCreditBonusPercent"
                min="0"
                step="1"
                defaultValue={String(data.settings.storeCreditBonusPercent)}
                style={{ width: 72, height: 30, textAlign: "center", border: "1px solid #d1d5db", borderRadius: 4, fontSize: 12.5 }}
              />
              <span>%</span>
            </label>
            <div style={{ display: "flex", justifyContent: "flex-end", marginTop: 12 }}>
              <button
                type="submit"
                style={{
                  backgroundColor: "#de4066",
                  color: "#ffffff",
                  border: "none",
                  borderRadius: 6,
                  padding: "8px 20px",
                  fontSize: 12.5,
                  fontWeight: 600,
                  cursor: "pointer",
                  boxShadow: "0 1px 2px rgba(222, 64, 102, 0.2)",
                }}
              >
                Save changes
              </button>
            </div>
          </Form>
        </div>

        {/* Extending deadline on a specific order card */}
        <div className="returbo-card" style={{ marginBottom: 22 }}>
          <div className="returbo-card-header" style={{ marginBottom: 14, paddingBottom: 0, borderBottom: "none" }}>
            <h2 className="returbo-card-title" style={{ fontFamily: 'Georgia, "Times New Roman", serif', fontSize: 18, fontWeight: 700, color: "#111827", margin: "0 0 6px 0" }}>
              Extending deadline on a specific order
            </h2>
            <p className="returbo-card-subtitle" style={{ fontSize: 12.5, color: "#6b7280", margin: 0, lineHeight: 1.5 }}>
              Extend the deadline on a specific order, so that the customer can still submit a request even after the general deadline has passed.
            </p>
          </div>

          {!showExtendForm ? (
            <button
              type="button"
              onClick={() => setShowExtendForm(true)}
              style={{
                background: "none",
                border: "none",
                padding: 0,
                color: "#181818",
                fontSize: 13,
                fontWeight: 600,
                cursor: "pointer",
                display: "inline-flex",
                alignItems: "center",
                gap: 6,
              }}
            >
              <span>+ Extend deadline on specific order</span>
            </button>
          ) : (
            <div style={{ background: "#f9fafb", border: "1px solid #e5e7eb", borderRadius: 8, padding: "16px 18px", marginTop: 10 }}>
              <Form method="post">
                <input type="hidden" name="_action" value="create_deadline_extension" />
                <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))", gap: 12, marginBottom: 14 }}>
                  <div>
                    <label style={{ display: "block", fontSize: 12, fontWeight: 600, color: "#374151", marginBottom: 4 }}>Shopify Order ID</label>
                    <input
                      type="text"
                      name="shopifyOrderId"
                      placeholder="e.g. 1021"
                      required
                      style={{ width: "100%", height: 34, border: "1px solid #d1d5db", borderRadius: 6, padding: "0 10px", fontSize: 13, boxSizing: "border-box" }}
                    />
                  </div>
                  <div>
                    <label style={{ display: "block", fontSize: 12, fontWeight: 600, color: "#374151", marginBottom: 4 }}>Type</label>
                    <select
                      name="deadlineType"
                      style={{ width: "100%", height: 34, border: "1px solid #d1d5db", borderRadius: 6, padding: "0 10px", fontSize: 13, boxSizing: "border-box", background: "#ffffff" }}
                    >
                      <option value="return">Return</option>
                      <option value="exchange">Exchange</option>
                    </select>
                  </div>
                  <div>
                    <label style={{ display: "block", fontSize: 12, fontWeight: 600, color: "#374151", marginBottom: 4 }}>New deadline</label>
                    <input
                      type="date"
                      name="newDeadline"
                      required
                      style={{ width: "100%", height: 34, border: "1px solid #d1d5db", borderRadius: 6, padding: "0 10px", fontSize: 13, boxSizing: "border-box", background: "#ffffff" }}
                    />
                  </div>
                  <div>
                    <label style={{ display: "block", fontSize: 12, fontWeight: 600, color: "#374151", marginBottom: 4 }}>Note (optional)</label>
                    <input
                      type="text"
                      name="note"
                      placeholder="Reason for extension"
                      style={{ width: "100%", height: 34, border: "1px solid #d1d5db", borderRadius: 6, padding: "0 10px", fontSize: 13, boxSizing: "border-box" }}
                    />
                  </div>
                </div>
                <div style={{ display: "flex", gap: 10, justifyContent: "flex-end" }}>
                  <button
                    type="button"
                    onClick={() => setShowExtendForm(false)}
                    style={{ background: "#ffffff", border: "1px solid #d1d5db", borderRadius: 6, padding: "6px 14px", fontSize: 12.5, fontWeight: 500, color: "#374151", cursor: "pointer" }}
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    style={{ backgroundColor: "#181818", color: "#ffffff", border: "none", borderRadius: 6, padding: "6px 16px", fontSize: 12.5, fontWeight: 600, cursor: "pointer" }}
                  >
                    Save extension
                  </button>
                </div>
              </Form>
            </div>
          )}

          {/* Active Extensions List */}
          {data.deadlineExtensions.length > 0 && (
            <div style={{ marginTop: 16, paddingTop: 14, borderTop: "1px solid #f1f5f9" }}>
              <div style={{ fontSize: 13, fontWeight: 700, color: "#111827", marginBottom: 8 }}>
                Active Extensions ({data.deadlineExtensions.length})
              </div>
              <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                {data.deadlineExtensions.map((d: any) => (
                  <div key={d.id} style={{ display: "flex", alignItems: "center", justifyContent: "space-between", padding: "8px 12px", border: "1px solid #e5e7eb", borderRadius: 6, background: "#fafafa" }}>
                    <div style={{ fontSize: 12.5, color: "#1f2937" }}>
                      <strong>Order {d.shopifyOrderId}</strong> – {d.type}: {new Date(d.newDeadline).toLocaleDateString()}{" "}
                      {d.note && <span style={{ color: "#6b7280" }}>({d.note})</span>}
                    </div>
                    <Form method="post" style={{ display: "inline" }}>
                      <input type="hidden" name="_action" value="delete_deadline_extension" />
                      <input type="hidden" name="id" value={d.id} />
                      <button
                        type="submit"
                        style={{ background: "none", border: "none", color: "#ef4444", fontSize: 12, cursor: "pointer", fontWeight: 500 }}
                      >
                        Delete
                      </button>
                    </Form>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

      </div>

      <div style={{ display: activeTab === "compliance" ? "block" : "none" }}>
        <div className="returbo-card" style={{ marginBottom: 24 }}>
          <div className="returbo-card-header">
            <h2 className="returbo-card-title">Commercial invoice countries</h2>
            <p className="returbo-card-subtitle">
              Choose which customer countries receive a commercial invoice with their return label. Use ISO 2-letter country codes, separated by commas. Countries not in the required list receive the label-only email.
            </p>
          </div>
          <Form method="post">
            <input type="hidden" name="_action" value="save_commercial_invoice_settings" />
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(260px, 1fr))", gap: 16 }}>
              <div>
                <label htmlFor="commercial-invoice-countries" style={{ display: "block", fontSize: 12.5, fontWeight: 600, color: "#374151", marginBottom: 6 }}>
                  Countries requiring invoice
                </label>
                <input
                  id="commercial-invoice-countries"
                  name="commercialInvoiceCountries"
                  defaultValue={data.settings.commercialInvoiceCountries.join(", ")}
                  placeholder="e.g. US, GB"
                  className="returbo-detail-input"
                  style={{ width: "100%", height: 38, boxSizing: "border-box" }}
                />
              </div>
              <div>
                <label htmlFor="commercial-invoice-excluded-countries" style={{ display: "block", fontSize: 12.5, fontWeight: 600, color: "#374151", marginBottom: 6 }}>
                  Countries not requiring invoice
                </label>
                <input
                  id="commercial-invoice-excluded-countries"
                  name="commercialInvoiceExcludedCountries"
                  defaultValue={data.settings.commercialInvoiceExcludedCountries.join(", ")}
                  placeholder="e.g. SE, DK"
                  className="returbo-detail-input"
                  style={{ width: "100%", height: 38, boxSizing: "border-box" }}
                />
              </div>
            </div>
            <p style={{ margin: "8px 0 14px", fontSize: 11.5, color: "#64748b" }}>
              If a country appears in both fields, the settings will not be saved. An empty required-country list means no customers receive the invoice version.
            </p>
            <button type="submit" className="returbo-btn-primary">Save commercial invoice settings</button>
          </Form>
        </div>
        <div className="returbo-card">
          <div className="returbo-card-header">
            <h2 className="returbo-card-title">Exclusion rules</h2>
            <p className="returbo-card-subtitle">Specify products, collections, or variants excluded from returns or exchanges.</p>
          </div>
          <exclusionFetcher.Form method="post" style={{ marginBottom: 20 }}>
            <input type="hidden" name="_action" value="create_exclusion" />
            <s-stack direction="block" gap="base">
              <s-select
                name="targetType"
                label="Target type"
                value={exclusionTargetType}
                onChange={(event) => {
                  setExclusionTargetType(event.currentTarget.value as "collection" | "product" | "variant");
                  setExclusionTargetId("");
                  setSelectedExclusionResource(null);
                }}
              >
                <s-option value="collection">Collection</s-option>
                <s-option value="product">Product</s-option>
                <s-option value="variant">Variant</s-option>
              </s-select>
              <p style={{ color: "var(--returbo-text-muted)", fontSize: 12, margin: 0 }}>
                Product excludes all variants of the selected product. Variant normally excludes only the selected variant.
              </p>
              <s-button type="button" variant="secondary" onClick={chooseExclusionResource}>
                Choose from store
              </s-button>
              {showVariantPicker && (
                <div role="dialog" aria-modal="true" style={{ position: "fixed", inset: 0, zIndex: 1000, background: "rgba(0,0,0,.45)", display: "flex", alignItems: "center", justifyContent: "center", padding: 20 }}>
                  <div style={{ background: "#fff", borderRadius: 12, width: "min(720px, 100%)", maxHeight: "80vh", overflow: "hidden", boxShadow: "0 10px 30px rgba(0,0,0,.2)" }}>
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "18px 20px", borderBottom: "1px solid #e5e7eb" }}>
                      <strong>Select variant (please note: applies to every product in Shopify with this variant)</strong>
                      <button type="button" onClick={() => setShowVariantPicker(false)} aria-label="Close" style={{ border: 0, background: "transparent", fontSize: 22, cursor: "pointer" }}>×</button>
                    </div>
                    <div style={{ padding: 16, borderBottom: "1px solid #e5e7eb", display: "flex", gap: 8 }}>
                      <input
                        value={variantSearch}
                        onChange={(event) => setVariantSearch(event.currentTarget.value)}
                        placeholder="Search variant title"
                        style={{ flex: 1, minWidth: 0, height: 38, padding: "0 12px", border: "1px solid #9ca3af", borderRadius: 6 }}
                      />
                      <button
                        type="button"
                        onClick={() => variantPickerFetcher.submit({ _action: "search_variant_titles", query: variantSearch }, { method: "post" })}
                        disabled={!variantSearch.trim() || variantPickerFetcher.state !== "idle"}
                        style={{ padding: "0 16px", border: 0, borderRadius: 6, background: "#181818", color: "#fff", cursor: "pointer" }}
                      >Search</button>
                    </div>
                    <div style={{ maxHeight: "55vh", overflowY: "auto" }}>
                      {variantPickerFetcher.data?.ok && "variants" in variantPickerFetcher.data && variantPickerFetcher.data.variants.length === 0 && (
                        <p style={{ padding: 20, color: "#6b7280" }}>No matching variants found.</p>
                      )}
                      {variantPickerFetcher.data?.ok && "variants" in variantPickerFetcher.data && variantPickerFetcher.data.variants.map((variant) => (
                        <button
                          type="button"
                          key={variant.title.toLowerCase()}
                          onClick={() => {
                            setExclusionTargetId(variant.id);
                            setSelectedExclusionResource({ id: variant.id, title: variant.title, variantTitle: variant.title });
                            setShowVariantPicker(false);
                          }}
                          style={{ width: "100%", display: "flex", alignItems: "center", padding: "12px 16px", border: 0, borderBottom: "1px solid #f1f5f9", background: "#fff", textAlign: "left", cursor: "pointer" }}
                        >
                          <span>{variant.title}</span>
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              )}
              <s-text-field
                name="targetId"
                label="Target ID (GID/numeric)"
                value={exclusionTargetId}
                onChange={(event) => {
                  const targetId = event.currentTarget.value;
                  setExclusionTargetId(targetId);
                  if (targetId !== selectedExclusionResource?.id) setSelectedExclusionResource(null);
                }}
              />
              <input type="hidden" name="variantTitle" value={selectedExclusionResource?.variantTitle ?? ""} />
              {exclusionTargetType === "variant" && selectedExclusionResource?.variantTitle && (
                <s-checkbox
                  name="applyVariantTitleToAllProducts"
                  label="Apply this variant title across all products"
                />
              )}
              {selectedExclusionResource && (
                <div style={{ display: "flex", alignItems: "center", gap: 10, fontSize: 13 }}>
                  {selectedExclusionResource.image && (
                    <img
                      src={selectedExclusionResource.image}
                      alt=""
                      style={{ width: 40, height: 40, objectFit: "cover", borderRadius: 4 }}
                    />
                  )}
                  <div>
                    <div style={{ fontWeight: 600 }}>{selectedExclusionResource.title}</div>
                    <code style={{ fontSize: 11 }}>{selectedExclusionResource.id}</code>
                  </div>
                </div>
              )}
              <s-checkbox name="appliesToReturns" label="Applies to returns" defaultChecked />
              <s-checkbox name="appliesToExchanges" label="Applies to exchanges" defaultChecked />
              {exclusionFetcher.data?.ok === false && (
                <p role="alert" style={{ color: "#b42318", fontSize: 13, margin: 0 }}>
                  {exclusionFetcher.data.message}
                </p>
              )}
              <div>
                <button
                  type="submit"
                  className="returbo-btn-primary"
                  data-own-pending
                  disabled={isAddingExclusion}
                >
                  {isAddingExclusion ? (
                    <>
                      <s-spinner size="base" accessibilityLabel="Adding exclusion" />
                      Adding...
                    </>
                  ) : "Add exclusion"}
                </button>
              </div>
            </s-stack>
          </exclusionFetcher.Form>
          <div className="returbo-card-header" style={{ marginTop: 24, marginBottom: 12 }}>
            <h3 style={{ margin: 0, fontSize: 14, fontWeight: 600 }}>Active Exclusion Rules ({data.exclusions.length})</h3>
          </div>
          <div>
            {data.exclusions.length === 0 && (
              <p style={{ color: "var(--returbo-text-muted)", fontSize: 13, margin: "12px 0" }}>No exclusion rules configured yet.</p>
            )}
            {data.exclusions.map((e) => (
              <div key={e.id} className="returbo-list-item">
                <div>
                  <strong>{e.targetType === "variant" && e.targetId.startsWith("title:") ? "Variant title (all products)" : e.targetType}</strong>: <code>{e.targetType === "variant" && e.targetId.startsWith("title:") ? e.targetId.slice(6) : e.targetId}</code>{" "}
                  <span className="returbo-badge returbo-badge-gray" style={{ marginLeft: 6 }}>
                    returns: {String(e.appliesToReturns)} | exchanges: {String(e.appliesToExchanges)}
                  </span>
                </div>
                <Form method="post" style={{ display: "inline" }}>
                  <input type="hidden" name="_action" value="delete_exclusion" />
                  <input type="hidden" name="id" value={e.id} />
                  <s-button type="submit" variant="tertiary">Delete</s-button>
                </Form>
              </div>
            ))}
          </div>
        </div>
      </div>

      <div style={{ display: activeTab === "integrations" ? "block" : "none" }}>
        {/* ShippyPro connection */}
        <div className="returbo-card" style={{ marginBottom: 22 }}>
          <div className="returbo-card-header" style={{ marginBottom: 18, paddingBottom: 0, borderBottom: "none" }}>
            <h2 className="returbo-card-title" style={{ fontFamily: 'Georgia, "Times New Roman", serif', fontSize: 18, fontWeight: 700, color: "#111827", margin: "0 0 6px 0" }}>
              ShippyPro connection
            </h2>
            <p className="returbo-card-subtitle" style={{ fontSize: 12.5, color: "#6b7280", margin: 0, lineHeight: 1.5 }}>
              Connect your ShippyPro account for automated carrier label generation.
            </p>
          </div>

          {data.shippypro.hasKey ? (
            <div
              style={{
                display: "flex",
                alignItems: "center",
                gap: 12,
                background: data.carriers.length > 0 ? "#f0fdf4" : "#fffbeb",
                border: `1px solid ${data.carriers.length > 0 ? "#bbf7d0" : "#fef3c7"}`,
                borderRadius: 8,
                padding: "12px 16px",
                marginBottom: 20,
              }}
            >
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke={data.carriers.length > 0 ? "#16a34a" : "#d97706"} strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" style={{ flexShrink: 0 }}>
                {data.carriers.length > 0 ? (
                  <>
                    <path d="M22 11.08V12a10 10 0 1 1-5.93-9.14" />
                    <polyline points="22 4 12 14.01 9 11.01" />
                  </>
                ) : (
                  <>
                    <circle cx="12" cy="12" r="10" />
                    <line x1="12" y1="8" x2="12" y2="12" />
                    <line x1="12" y1="16" x2="12.01" y2="16" />
                  </>
                )}
              </svg>
              <div>
                <div style={{ fontSize: 13, fontWeight: 700, color: data.carriers.length > 0 ? "#166534" : "#92400e" }}>
                  {data.carriers.length > 0 ? "ShippyPro Ready" : "API key saved; no carriers synced"}
                </div>
                <p style={{ margin: "2px 0 0", fontSize: 12, color: data.carriers.length > 0 ? "#15803d" : "#b45309" }}>
                  {data.carriers.length > 0
                    ? `API key is saved (${data.shippypro.hint || "****"}). ${data.carriers.length} carrier(s) synced; label generation is ready.`
                    : `API key is saved (${data.shippypro.hint || "****"}), but no carrier is synced. Connect a carrier in ShippyPro, then re-sync.`}
                </p>
              </div>
            </div>
          ) : (
            <div
              style={{
                display: "flex",
                alignItems: "center",
                gap: 12,
                background: "#fffbeb",
                border: "1px solid #fef3c7",
                borderRadius: 8,
                padding: "12px 16px",
                marginBottom: 20,
              }}
            >
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#d97706" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{ flexShrink: 0 }}>
                <circle cx="12" cy="12" r="10" />
                <line x1="12" y1="8" x2="12" y2="12" />
                <line x1="12" y1="16" x2="12.01" y2="16" />
              </svg>
              <div>
                <div style={{ fontSize: 13, fontWeight: 700, color: "#92400e" }}>
                  No per-shop key saved
                </div>
                <p style={{ margin: "2px 0 0", fontSize: 12, color: "#b45309" }}>
                  Using <code>SHIPPYPRO_API_KEY</code> env fallback. Enter a custom key below to configure a dedicated connection.
                </p>
              </div>
            </div>
          )}

          <fetcher.Form method="post">
            <input type="hidden" name="_action" value="save_shippypro_key" />
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(280px, 1fr))", gap: 16, marginBottom: 20 }}>
              <div>
                <label htmlFor="shippyproApiKey" style={{ display: "block", fontSize: 12.5, fontWeight: 600, color: "#374151", marginBottom: 6 }}>
                  ShippyPro API key <span style={{ color: "#181818" }}>*</span>
                </label>
                <input
                  key={data.shippypro.maskedKey}
                  id="shippyproApiKey"
                  type="text"
                  name="shippyproApiKey"
                  autoComplete="off"
                  spellCheck={false}
                  defaultValue={data.shippypro.maskedKey}
                  onFocus={(e) => e.currentTarget.select()}
                  placeholder="Enter your ShippyPro API key"
                  className="returbo-detail-input"
                  style={{ width: "100%", height: 38, fontFamily: data.shippypro.hasKey ? "monospace" : undefined }}
                />
                <p style={{ margin: "4px 0 0", fontSize: 11.5, color: "#64748b" }}>
                  {data.shippypro.hasKey
                    ? "A key is saved (only the last 4 characters are shown). Type a new key to replace it; leave it as is to keep it."
                    : "Generate your API key in ShippyPro > Integrations > API."}
                </p>
              </div>

              <div>
                <label htmlFor="shippyproApiUrl" style={{ display: "block", fontSize: 12.5, fontWeight: 600, color: "#374151", marginBottom: 6 }}>
                  ShippyPro API URL <span style={{ color: "#64748b", fontWeight: 400 }}>(optional)</span>
                </label>
                <input
                  id="shippyproApiUrl"
                  type="text"
                  name="shippyproApiUrl"
                  key={data.shippypro.apiUrl || "default"}
                  defaultValue={data.shippypro.apiUrl || "https://api.shippypro.com/v1"}
                  placeholder="https://api.shippypro.com/v1"
                  className="returbo-detail-input"
                  style={{ width: "100%", height: 38 }}
                />
                <p style={{ margin: "4px 0 0", fontSize: 11.5, color: "#64748b" }}>
                  Leave empty to use the ShippyPro v1 production endpoint.
                </p>
              </div>
            </div>

            <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
              <button
                type="submit"
                className="returbo-btn-primary"
                disabled={fetcher.state === "submitting"}
                style={{
                  backgroundColor: "#181818",
                  borderColor: "#181818",
                  borderRadius: 6,
                  padding: "9px 20px",
                  fontSize: 13,
                  fontWeight: 600,
                  cursor: "pointer",
                }}
              >
                {fetcher.state === "submitting" ? "Saving..." : "Save connection"}
              </button>
              {fetcher.data?.message === "ShippyPro connection saved" && (
                <span style={{ display: "inline-flex", alignItems: "center", gap: 5, color: "#16a34a", fontSize: 13, fontWeight: 600 }}>
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                    <polyline points="20 6 9 17 4 12" />
                  </svg>
                  ShippyPro connection saved
                </span>
              )}
            </div>
          </fetcher.Form>
        </div>

        {/* ShippyPro carriers */}
        <div className="returbo-card" style={{ marginBottom: 22 }}>
          <div
            className="returbo-card-header"
            style={{
              marginBottom: 18,
              paddingBottom: 14,
              borderBottom: "1px solid #f1f5f9",
              display: "flex",
              alignItems: "flex-start",
              justifyContent: "space-between",
              gap: 16,
              flexWrap: "wrap",
            }}
          >
            <div>
              <h2 className="returbo-card-title" style={{ fontFamily: 'Georgia, "Times New Roman", serif', fontSize: 18, fontWeight: 700, color: "#111827", margin: "0 0 6px 0" }}>
                ShippyPro carriers
              </h2>
              <p className="returbo-card-subtitle" style={{ fontSize: 12.5, color: "#6b7280", margin: 0, lineHeight: 1.5 }}>
                Synchronize available shipping carriers configured in your ShippyPro account.
              </p>
            </div>
            {data.carriers && data.carriers.length > 0 && (
              <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                <span
                  style={{
                    display: "inline-flex",
                    alignItems: "center",
                    gap: 6,
                    background: "#f3f4f6",
                    color: "#181818",
                    border: "1px solid #e5e7eb",
                    borderRadius: 9999,
                    padding: "4px 12px",
                    fontSize: 12,
                    fontWeight: 600,
                  }}
                >
                  {data.carriers.length} {data.carriers.length === 1 ? "carrier" : "carriers"}
                </span>
                {data.carriers[0]?.syncedAt && (
                  <span style={{ fontSize: 12, color: "#64748b" }}>
                    Last synced: {new Date(data.carriers[0].syncedAt).toLocaleDateString("en-US", { timeZone: "UTC" })}
                  </span>
                )}
              </div>
            )}
          </div>

          {data.carriers && data.carriers.length > 0 ? (
            <div
              style={{
                border: "1px solid #e5e7eb",
                borderRadius: 10,
                overflowX: "auto",
                marginBottom: 18,
                background: "#ffffff",
              }}
            >
              <table style={{ width: "100%", borderCollapse: "collapse", textAlign: "left" }}>
                <thead>
                  <tr style={{ background: "#f9fafb", borderBottom: "1px solid #e5e7eb" }}>
                    <th style={{ padding: "10px 16px", fontSize: 11, fontWeight: 700, color: "#6b7280", textTransform: "uppercase", letterSpacing: "0.05em" }}>
                      Carrier
                    </th>
                    <th style={{ padding: "10px 16px", fontSize: 11, fontWeight: 700, color: "#6b7280", textTransform: "uppercase", letterSpacing: "0.05em" }}>
                      Service
                    </th>
                    <th style={{ padding: "10px 16px", fontSize: 11, fontWeight: 700, color: "#6b7280", textTransform: "uppercase", letterSpacing: "0.05em" }}>
                      Carrier ID
                    </th>
                    <th style={{ padding: "10px 16px", fontSize: 11, fontWeight: 700, color: "#6b7280", textTransform: "uppercase", letterSpacing: "0.05em", textAlign: "right" }}>
                      Status
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {data.carriers.map((c: any, idx: number) => (
                    <tr
                      key={c.id}
                      style={{
                        borderBottom: idx === data.carriers.length - 1 ? "none" : "1px solid #f1f5f9",
                      }}
                    >
                      <td style={{ padding: "12px 16px", verticalAlign: "middle" }}>
                        <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
                          <div
                            style={{
                              width: 34,
                              height: 34,
                              borderRadius: 8,
                              background: "#f3f4f6",
                              color: "#181818",
                              display: "flex",
                              alignItems: "center",
                              justifyContent: "center",
                              flexShrink: 0,
                            }}
                          >
                            <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                              <rect x="1" y="3" width="15" height="13" />
                              <polygon points="16 8 20 8 23 11 23 16 16 16 8" />
                              <circle cx="5.5" cy="18.5" r="2.5" />
                              <circle cx="18.5" cy="18.5" r="2.5" />
                            </svg>
                          </div>
                          <span style={{ fontSize: 13.5, fontWeight: 600, color: "#111827" }}>
                            {c.name}
                          </span>
                        </div>
                      </td>
                      <td style={{ padding: "12px 16px", fontSize: 13, color: "#4b5563", verticalAlign: "middle" }}>
                        {c.service || "All Services"}
                      </td>
                      <td style={{ padding: "12px 16px", verticalAlign: "middle" }}>
                        <code
                          style={{
                            background: "#f3f4f6",
                            color: "#374151",
                            padding: "3px 8px",
                            borderRadius: 6,
                            fontSize: 12,
                            fontWeight: 600,
                          }}
                        >
                          {c.shippyproCarrierId}
                        </code>
                      </td>
                      <td style={{ padding: "12px 16px", textAlign: "right", verticalAlign: "middle" }}>
                        <span
                          style={{
                            display: "inline-flex",
                            alignItems: "center",
                            gap: 4,
                            background: "#ecfdf5",
                            color: "#059669",
                            padding: "3px 10px",
                            borderRadius: 9999,
                            fontSize: 12,
                            fontWeight: 600,
                            whiteSpace: "nowrap",
                          }}
                        >
                          ✓ Synced
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <div
              style={{
                display: "flex",
                alignItems: "center",
                gap: 12,
                background: "#f8fafc",
                border: "1px solid #e2e8f0",
                borderRadius: 8,
                padding: "14px 16px",
                marginBottom: 18,
              }}
            >
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#64748b" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{ flexShrink: 0 }}>
                <rect x="1" y="3" width="15" height="13" />
                <polygon points="16 8 20 8 23 11 23 16 16 16 8" />
                <circle cx="5.5" cy="18.5" r="2.5" />
                <circle cx="18.5" cy="18.5" r="2.5" />
              </svg>
              <p style={{ margin: 0, fontSize: 12.5, color: "#475569", lineHeight: 1.5 }}>
                No carriers synchronized yet. Click <strong>Re-sync carriers</strong> below to fetch your active carriers from ShippyPro.
              </p>
            </div>
          )}

          <fetcher.Form method="post">
            <input type="hidden" name="_action" value="sync_carriers" />
            <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
              <button
                type="submit"
                className="returbo-btn-primary"
                disabled={fetcher.state === "submitting"}
                style={{
                  backgroundColor: "#181818",
                  borderColor: "#181818",
                  borderRadius: 6,
                  padding: "9px 20px",
                  fontSize: 13,
                  fontWeight: 600,
                  cursor: "pointer",
                  display: "inline-flex",
                  alignItems: "center",
                  gap: 7,
                }}
              >
                <svg
                  width="15"
                  height="15"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2.2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <polyline points="23 4 23 10 17 10" />
                  <polyline points="1 20 1 14 7 14" />
                  <path d="M3.51 9a9 9 0 0 1 14.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0 0 20.49 15" />
                </svg>
                <span>{fetcher.state === "submitting" ? "Syncing..." : "Re-sync carriers"}</span>
              </button>

              {fetcher.data?.message?.startsWith("Carriers synced") && (
                <span style={{ display: "inline-flex", alignItems: "center", gap: 5, color: "#16a34a", fontSize: 13, fontWeight: 600 }}>
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                    <polyline points="20 6 9 17 4 12" />
                  </svg>
                  {fetcher.data.message}
                </span>
              )}
            </div>
          </fetcher.Form>
        </div>

        <div className="returbo-card">
          <div className="returbo-card-header" style={{ marginBottom: 18, paddingBottom: 0, borderBottom: "none" }}>
            <h2 className="returbo-card-title" style={{ fontFamily: 'Georgia, "Times New Roman", serif', fontSize: 18, fontWeight: 700, color: "#111827", margin: "0 0 6px 0" }}>
              Return labels and routing
            </h2>
            <p className="returbo-card-subtitle" style={{ fontSize: 12.5, color: "#6b7280", margin: 0, lineHeight: 1.5 }}>
              Choose when labels are created and configure each destination and carrier by shipping country.
            </p>
          </div>

          <fetcher.Form method="post">
            <input type="hidden" name="_action" value="save_routing_settings" />

            {/* Market Selection Tabs */}
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 20, paddingBottom: 16, borderBottom: "1px solid #f1f5f9" }}>
              {ROUTING_MARKETS.map((market) => {
                const isSelected = selectedRoutingMarket === market;
                const info = MARKET_INFO[market];
                return (
                  <button
                    key={market}
                    type="button"
                    onClick={() => setSelectedRoutingMarket(market)}
                    style={{
                      display: "inline-flex",
                      alignItems: "center",
                      gap: 8,
                      padding: "8px 14px",
                      borderRadius: 6,
                      fontSize: 13,
                      fontWeight: isSelected ? 600 : 500,
                      border: isSelected ? "1.5px solid #181818" : "1px solid #e2e8f0",
                      background: isSelected ? "#f3f4f6" : "#ffffff",
                      color: isSelected ? "#181818" : "#475569",
                      cursor: "pointer",
                      transition: "all 0.15s ease",
                    }}
                  >
                    <span style={{ fontSize: 16, lineHeight: 1 }}>{info.flag}</span>
                    <span>{info.label}</span>
                    <span
                      style={{
                        fontSize: 11,
                        padding: "1px 6px",
                        borderRadius: 4,
                        background: isSelected ? "rgba(222, 64, 102, 0.12)" : "#f1f5f9",
                        color: isSelected ? "#181818" : "#64748b",
                        fontWeight: 600,
                      }}
                    >
                      {info.badge}
                    </span>
                  </button>
                );
              })}
            </div>

            {/* Markets Panels (All kept in DOM for form submission) */}
            {ROUTING_MARKETS.map((market) => {
              const address = data.settings.warehouseAddressesPerMarket[market] || {};
              const method = data.settings.defaultReturnMethodPerMarket[market] || {};
              const info = MARKET_INFO[market];
              const isVisible = selectedRoutingMarket === market;

              return (
                <div key={market} style={{ display: isVisible ? "block" : "none" }}>
                  {/* Market info banner */}
                  <div
                    style={{
                      display: "flex",
                      alignItems: "center",
                      gap: 12,
                      background: "#f8fafc",
                      border: "1px solid #e2e8f0",
                      borderRadius: 8,
                      padding: "12px 16px",
                      marginBottom: 18,
                    }}
                  >
                    <span style={{ fontSize: 24, lineHeight: 1 }}>{info.flag}</span>
                    <div>
                      <div style={{ fontSize: 13.5, fontWeight: 700, color: "#0f172a", display: "flex", alignItems: "center", gap: 8 }}>
                        <span>{info.label}</span>
                        <span className="returbo-badge returbo-badge-pink" style={{ fontSize: 11 }}>{info.badge}</span>
                      </div>
                      <p style={{ margin: "2px 0 0", fontSize: 12, color: "#64748b", lineHeight: 1.4 }}>{info.description}</p>
                    </div>
                  </div>

                  {/* Section 1: Label Timing & Carrier */}
                  <div
                    style={{
                      border: "1px solid #e2e8f0",
                      borderRadius: 8,
                      padding: "18px 20px",
                      marginBottom: 18,
                      background: "#ffffff",
                    }}
                  >
                    <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 16 }}>
                      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#181818" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                        <rect x="1" y="3" width="15" height="13" />
                        <polygon points="16 8 20 8 23 11 23 16 16 16 16 8" />
                        <circle cx="5.5" cy="18.5" r="2.5" />
                        <circle cx="18.5" cy="18.5" r="2.5" />
                      </svg>
                      <div>
                        <h3 style={{ margin: 0, fontSize: 13.5, fontWeight: 700, color: "#1e293b" }}>
                          Label generation & carrier
                        </h3>
                        <p style={{ margin: "2px 0 0", fontSize: 12, color: "#64748b" }}>
                          Configure when labels are triggered and which carrier settings to apply.
                        </p>
                      </div>
                    </div>

                    <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(240px, 1fr))", gap: 16 }}>
                      <div>
                        <label htmlFor={`labelTiming_${market}`} style={{ display: "block", fontSize: 12.5, fontWeight: 600, color: "#374151", marginBottom: 6 }}>
                          Label generation timing
                        </label>
                        <select
                          id={`labelTiming_${market}`}
                          name={`labelTiming_${market}`}
                          defaultValue={data.settings.labelTimingPerMarket[market] || "after_approval"}
                          className="returbo-detail-input"
                          style={{ width: "100%", height: 38 }}
                        >
                          <option value="after_approval">After admin approval (Recommended)</option>
                          <option value="immediate">Immediately after request</option>
                        </select>
                        <p style={{ margin: "4px 0 0", fontSize: 11.5, color: "#64748b" }}>
                          Choose whether labels are auto-generated or hold for review.
                        </p>
                      </div>

                      <CarrierServicePicker
                        key={`${market}-${method.carrierId || ""}-${method.service || ""}`}
                        market={market}
                        carriers={data.carriers}
                        courierServices={data.courierServices}
                        defaultCarrierId={method.carrierId || ""}
                        defaultService={method.service || ""}
                      />
                    </div>
                  </div>

                  {/* Section 2: Destination Warehouse Address */}
                  <div
                    style={{
                      border: "1px solid #e2e8f0",
                      borderRadius: 8,
                      padding: "18px 20px",
                      background: "#ffffff",
                    }}
                  >
                    <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 16 }}>
                      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#181818" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                        <path d="M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0Z" />
                        <circle cx="12" cy="10" r="3" />
                      </svg>
                      <div>
                        <h3 style={{ margin: 0, fontSize: 13.5, fontWeight: 700, color: "#1e293b" }}>
                          Return destination warehouse address
                        </h3>
                        <p style={{ margin: "2px 0 0", fontSize: 12, color: "#64748b" }}>
                          The shipping address printed on return labels for orders in this country.
                        </p>
                      </div>
                    </div>

                    <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
                      {/* Row 1: Contact Name and Company */}
                      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: 14 }}>
                        <div>
                          <label htmlFor={`name_${market}`} style={{ display: "block", fontSize: 12.5, fontWeight: 600, color: "#374151", marginBottom: 6 }}>
                            Warehouse / Contact name
                          </label>
                          <input
                            id={`name_${market}`}
                            type="text"
                            name={`name_${market}`}
                            defaultValue={address.name || ""}
                            placeholder="e.g. Return Warehouse Manager"
                            className="returbo-detail-input"
                            style={{ width: "100%", height: 38 }}
                          />
                        </div>

                        <div>
                          <label htmlFor={`company_${market}`} style={{ display: "block", fontSize: 12.5, fontWeight: 600, color: "#374151", marginBottom: 6 }}>
                            Company
                          </label>
                          <input
                            id={`company_${market}`}
                            type="text"
                            name={`company_${market}`}
                            defaultValue={address.company || ""}
                            placeholder="e.g. Grand Le Mar"
                            className="returbo-detail-input"
                            style={{ width: "100%", height: 38 }}
                          />
                        </div>
                      </div>

                      {/* Row 2: Street Address */}
                      <div>
                        <label htmlFor={`address1_${market}`} style={{ display: "block", fontSize: 12.5, fontWeight: 600, color: "#374151", marginBottom: 6 }}>
                          Street address
                        </label>
                        <input
                          id={`address1_${market}`}
                          type="text"
                          name={`address1_${market}`}
                          defaultValue={address.address1 || address.address || ""}
                          placeholder="e.g. Kungsgatan 12"
                          className="returbo-detail-input"
                          style={{ width: "100%", height: 38 }}
                        />
                      </div>

                      {/* Row 3: Address line 2 */}
                      <div>
                        <label htmlFor={`address2_${market}`} style={{ display: "block", fontSize: 12.5, fontWeight: 600, color: "#374151", marginBottom: 6 }}>
                          Address line 2 (optional)
                        </label>
                        <input
                          id={`address2_${market}`}
                          type="text"
                          name={`address2_${market}`}
                          defaultValue={address.address2 || ""}
                          placeholder="e.g. Building B, Dock 4"
                          className="returbo-detail-input"
                          style={{ width: "100%", height: 38 }}
                        />
                      </div>

                      {/* Row 4: City, State, Postal code, Country */}
                      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(160px, 1fr))", gap: 14 }}>
                        <div>
                          <label htmlFor={`city_${market}`} style={{ display: "block", fontSize: 12.5, fontWeight: 600, color: "#374151", marginBottom: 6 }}>
                            City
                          </label>
                          <input
                            id={`city_${market}`}
                            type="text"
                            name={`city_${market}`}
                            defaultValue={address.city || ""}
                            placeholder="e.g. Stockholm"
                            className="returbo-detail-input"
                            style={{ width: "100%", height: 38 }}
                          />
                        </div>

                        <div>
                          <label htmlFor={`state_${market}`} style={{ display: "block", fontSize: 12.5, fontWeight: 600, color: "#374151", marginBottom: 6 }}>
                            State / province
                          </label>
                          <input
                            id={`state_${market}`}
                            type="text"
                            name={`state_${market}`}
                            defaultValue={address.state || ""}
                            placeholder="e.g. NY (US)"
                            className="returbo-detail-input"
                            style={{ width: "100%", height: 38 }}
                          />
                        </div>

                        <div>
                          <label htmlFor={`zip_${market}`} style={{ display: "block", fontSize: 12.5, fontWeight: 600, color: "#374151", marginBottom: 6 }}>
                            Postal code
                          </label>
                          <input
                            id={`zip_${market}`}
                            type="text"
                            name={`zip_${market}`}
                            defaultValue={address.zip || ""}
                            placeholder="e.g. 111 43"
                            className="returbo-detail-input"
                            style={{ width: "100%", height: 38 }}
                          />
                        </div>

                        <div>
                          <label htmlFor={`country_${market}`} style={{ display: "block", fontSize: 12.5, fontWeight: 600, color: "#374151", marginBottom: 6 }}>
                            Country
                          </label>
                          <input
                            id={`country_${market}`}
                            type="text"
                            name={`country_${market}`}
                            defaultValue={address.country || (market === "DEFAULT" ? "" : market)}
                            placeholder="2-letter code, e.g. SE, US, GB"
                            className="returbo-detail-input"
                            style={{ width: "100%", height: 38 }}
                          />
                        </div>
                        <div>
                          <label htmlFor={`phone_${market}`} style={{ display: "block", fontSize: 12.5, fontWeight: 600, color: "#374151", marginBottom: 6 }}>
                            Phone
                          </label>
                          <input
                            id={`phone_${market}`}
                            type="tel"
                            name={`phone_${market}`}
                            defaultValue={address.phone || ""}
                            placeholder="Required by ShippyPro, e.g. +46 8 123 456"
                            className="returbo-detail-input"
                            style={{ width: "100%", height: 38 }}
                          />
                        </div>
                      </div>
                      <p style={{ margin: "16px 0 6px", fontSize: 12.5, fontWeight: 600, color: "#374151" }}>
                        Fallback parcel
                      </p>
                      <p style={{ margin: "0 0 10px", fontSize: 11.5, color: "#64748b" }}>
                        Return labels reuse the parcel size of the original shipment. These values are used only when that shipment cannot be found in ShippyPro.
                      </p>
                      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(120px, 1fr))", gap: 14 }}>
                        {([
                          ["Weight", "Weight (kg)", method.parcel?.weight],
                          ["Length", "Length (cm)", method.parcel?.length],
                          ["Width", "Width (cm)", method.parcel?.width],
                          ["Height", "Height (cm)", method.parcel?.height],
                        ] as const).map(([field, label, value]) => (
                          <div key={field}>
                            <label htmlFor={`parcel${field}_${market}`} style={{ display: "block", fontSize: 12.5, fontWeight: 600, color: "#374151", marginBottom: 6 }}>
                              {label}
                            </label>
                            <input
                              id={`parcel${field}_${market}`}
                              type="number"
                              min="0"
                              step="0.1"
                              name={`parcel${field}_${market}`}
                              defaultValue={value ?? ""}
                              className="returbo-detail-input"
                              style={{ width: "100%", height: 38 }}
                            />
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>
                </div>
              );
            })}

            {/* Bottom Save Action Bar */}
            <div style={{ display: "flex", alignItems: "center", gap: 14, marginTop: 22, paddingTop: 18, borderTop: "1px solid #f1f5f9" }}>
              <button
                type="submit"
                className="returbo-btn-primary"
                disabled={fetcher.state === "submitting"}
                style={{
                  backgroundColor: "#181818",
                  borderColor: "#181818",
                  borderRadius: 6,
                  padding: "9px 22px",
                  fontSize: 13,
                  fontWeight: 600,
                  cursor: "pointer",
                }}
              >
                {fetcher.state === "submitting" ? "Saving..." : "Save return routing"}
              </button>
              {fetcher.data?.message === "Return routing settings saved" && (
                <span style={{ display: "inline-flex", alignItems: "center", gap: 5, color: "#16a34a", fontSize: 13, fontWeight: 600 }}>
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                    <polyline points="20 6 9 17 4 12" />
                  </svg>
                  Return routing settings saved
                </span>
              )}
            </div>
          </fetcher.Form>
        </div>
      </div>
    </SettingsLayout>
  );
}

const PICKER_LABEL_STYLE = { display: "block", fontSize: 12.5, fontWeight: 600, color: "#374151", marginBottom: 6 } as const;
const PICKER_HINT_STYLE = { margin: "4px 0 0", fontSize: 11.5, color: "#64748b" } as const;

/** Carrier + service dropdowns filled from the carriers synced from ShippyPro. */
function CarrierServicePicker({
  market,
  carriers,
  courierServices,
  defaultCarrierId,
  defaultService,
}: {
  market: string;
  carriers: { shippyproCarrierId: string; name: string; service: string | null }[];
  courierServices: { shippyproCarrierId: string; service: string | null }[];
  defaultCarrierId: string;
  defaultService: string;
}) {
  const [carrierId, setCarrierId] = useState(defaultCarrierId);
  const [service, setService] = useState(defaultService);

  const services = Array.from(new Set([
    ...courierServices.filter((s) => s.shippyproCarrierId === carrierId).map((s) => s.service),
    carriers.find((c) => c.shippyproCarrierId === carrierId)?.service,
  ].filter((s): s is string => Boolean(s))));
  // Keep a previously saved value visible even if it is no longer synced.
  const unknownCarrier = carrierId && !carriers.some((c) => c.shippyproCarrierId === carrierId);
  const unknownService = service && !services.includes(service);
  const isMarketRule = market !== "DEFAULT";

  return (
    <>
      <div>
        <label htmlFor={`carrierId_${market}`} style={PICKER_LABEL_STYLE}>
          Return carrier
        </label>
        <select
          id={`carrierId_${market}`}
          name={`carrierId_${market}`}
          value={carrierId}
          onChange={(e) => {
            setCarrierId(e.target.value);
            setService("");
          }}
          className="returbo-detail-input"
          style={{ width: "100%", height: 38 }}
          disabled={carriers.length === 0 && !carrierId}
        >
          <option value="">{isMarketRule ? "Use the Default rule's carrier" : "Select a carrier"}</option>
          {carriers.map((c) => (
            <option key={c.shippyproCarrierId} value={c.shippyproCarrierId}>
              {c.name} (ID {c.shippyproCarrierId})
            </option>
          ))}
          {unknownCarrier && <option value={carrierId}>ID {carrierId} (not in synced carriers)</option>}
        </select>
        <p style={PICKER_HINT_STYLE}>
          {carriers.length === 0
            ? "No carriers synced yet. Use “Re-sync carriers” in the ShippyPro carriers section above."
            : "Used when the original shipment cannot be found in ShippyPro."}
        </p>
      </div>

      <div>
        <label htmlFor={`service_${market}`} style={PICKER_LABEL_STYLE}>
          Carrier service
        </label>
        <select
          id={`service_${market}`}
          name={`service_${market}`}
          value={service}
          onChange={(e) => setService(e.target.value)}
          className="returbo-detail-input"
          style={{ width: "100%", height: 38 }}
          disabled={!carrierId}
        >
          <option value="">{services.length > 0 ? "Carrier's default service" : "No services synced for this carrier"}</option>
          {services.map((s) => (
            <option key={s} value={s}>{s}</option>
          ))}
          {unknownService && <option value={service}>{service} (not synced)</option>}
        </select>
        <p style={PICKER_HINT_STYLE}>Services come from the carrier&apos;s ShippyPro connection.</p>
      </div>
    </>
  );
}

export default SettingsView;
export const headers: HeadersFunction = (a) => boundary.headers(a);
