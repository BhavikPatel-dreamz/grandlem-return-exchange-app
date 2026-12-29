import prisma from "../db.server";
import { DEFAULT_RETURN_POLICY_EN } from "./return-policy";
import { normalizeReturnFeeType } from "./return-fee";
import { DEFAULT_EMAIL_LAYOUT, normalizeEmailLayout, type EmailLayout } from "./email-layout";

export { DEFAULT_RETURN_POLICY_EN } from "./return-policy";

export type SettingsInput = {
  returnDeadlineDays?: number;
  exchangeDeadlineDays?: number;
  autoApproveRequests?: boolean;
  emailFrom?: string;
  autoRefundOnInspection?: boolean;
  deflectionEnabled?: boolean;
  storeCreditEnabled?: boolean;
  storeCreditMethod?: string;
  storeCreditBonusPercent?: number;
  storeCreditIssueTiming?: string;
  complaintResolutionMode?: string;
  complaintRequireItemReturn?: boolean;
  exchangeShipTiming?: string;
  exchangeReserveDays?: number;
  offerCreditWhenUnavailable?: boolean;
  clawBackFreeItems?: boolean;
  refundShippingCost?: boolean;
  returnFeeType?: string;
  returnFeeValue?: number;
  claimRequiresPhoto?: boolean;
  claimMinPhotos?: number;
  claimMinCommentLength?: number;
  labelTimingPerMarket?: Record<string, "immediate" | "after_approval">;
  defaultReturnMethodPerMarket?: Record<string, { carrierId?: string; service?: string; parcel?: { weight: number; length: number; width: number; height: number } }>;
  warehouseAddressesPerMarket?: Record<string, Record<string, string>>;
  commercialInvoiceCountries?: string[];
  commercialInvoiceExcludedCountries?: string[];
};

export async function getOrCreateSettings(shop: string) {
  return prisma.settings.upsert({
    where: { shop },
    update: {},
    create: { shop },
  });
}

export async function updateSettings(shop: string, input: SettingsInput) {
  const data: Record<string, unknown> = {};
  if (input.returnDeadlineDays !== undefined) data.returnDeadlineDays = input.returnDeadlineDays;
  if (input.exchangeDeadlineDays !== undefined) data.exchangeDeadlineDays = input.exchangeDeadlineDays;
  if (input.autoApproveRequests !== undefined) data.autoApproveRequests = input.autoApproveRequests;
  if (input.emailFrom !== undefined) data.emailFrom = input.emailFrom;
  if (input.autoRefundOnInspection !== undefined) data.autoRefundOnInspection = input.autoRefundOnInspection;
  if (input.deflectionEnabled !== undefined) data.deflectionEnabled = input.deflectionEnabled;
  if (input.storeCreditEnabled !== undefined) data.storeCreditEnabled = input.storeCreditEnabled;
  if (input.storeCreditMethod !== undefined) data.storeCreditMethod = input.storeCreditMethod;
  if (input.storeCreditBonusPercent !== undefined) data.storeCreditBonusPercent = input.storeCreditBonusPercent;
  if (input.storeCreditIssueTiming !== undefined) data.storeCreditIssueTiming = input.storeCreditIssueTiming;
  if (input.complaintResolutionMode !== undefined) data.complaintResolutionMode = input.complaintResolutionMode;
  if (input.complaintRequireItemReturn !== undefined) data.complaintRequireItemReturn = input.complaintRequireItemReturn;
  if (input.exchangeShipTiming !== undefined) data.exchangeShipTiming = input.exchangeShipTiming;
  if (input.exchangeReserveDays !== undefined) data.exchangeReserveDays = input.exchangeReserveDays;
  if (input.offerCreditWhenUnavailable !== undefined) data.offerCreditWhenUnavailable = input.offerCreditWhenUnavailable;
  if (input.clawBackFreeItems !== undefined) data.clawBackFreeItems = input.clawBackFreeItems;
  if (input.refundShippingCost !== undefined) data.refundShippingCost = input.refundShippingCost;
  if (input.returnFeeType !== undefined) data.returnFeeType = normalizeReturnFeeType(input.returnFeeType);
  if (input.returnFeeValue !== undefined) {
    data.returnFeeValue = Number.isFinite(input.returnFeeValue) && input.returnFeeValue > 0 ? input.returnFeeValue : 0;
  }
  if (input.claimRequiresPhoto !== undefined) data.claimRequiresPhoto = input.claimRequiresPhoto;
  if (input.claimMinPhotos !== undefined) data.claimMinPhotos = input.claimMinPhotos;
  if (input.claimMinCommentLength !== undefined) data.claimMinCommentLength = input.claimMinCommentLength;
  if (input.labelTimingPerMarket !== undefined)
    data.labelTimingPerMarket = JSON.stringify(input.labelTimingPerMarket);
  if (input.defaultReturnMethodPerMarket !== undefined)
    data.defaultReturnMethodPerMarket = JSON.stringify(input.defaultReturnMethodPerMarket);
  if (input.warehouseAddressesPerMarket !== undefined)
    data.warehouseAddressesPerMarket = JSON.stringify(input.warehouseAddressesPerMarket);
  if (input.commercialInvoiceCountries !== undefined)
    data.commercialInvoiceCountries = JSON.stringify(input.commercialInvoiceCountries);
  if (input.commercialInvoiceExcludedCountries !== undefined)
    data.commercialInvoiceExcludedCountries = JSON.stringify(input.commercialInvoiceExcludedCountries);

  return prisma.settings.upsert({
    where: { shop },
    create: { shop, ...data },
    update: data,
  });
}

export type CommercialInvoiceConfig = {
  countries: string[];
  excludedCountries: string[];
};

export function getCommercialInvoiceConfig(settings?: {
  commercialInvoiceCountries?: string | null;
  commercialInvoiceExcludedCountries?: string | null;
} | null): CommercialInvoiceConfig {
  const normalize = (value: string | null | undefined) =>
    [...new Set(parseJson<unknown[]>(value, [])
      .filter((code): code is string => typeof code === "string")
      .map((code) => code.trim().toUpperCase())
      .filter((code) => /^[A-Z]{2}$/.test(code)))];
  return {
    countries: normalize(settings?.commercialInvoiceCountries),
    excludedCountries: normalize(settings?.commercialInvoiceExcludedCountries),
  };
}

export function shouldIncludeCommercialInvoice(
  countryCode: string | null | undefined,
  settings?: { commercialInvoiceCountries?: string | null; commercialInvoiceExcludedCountries?: string | null } | null,
): boolean {
  const country = String(countryCode || "").trim().toUpperCase();
  const config = getCommercialInvoiceConfig(settings);
  return Boolean(country && config.countries.includes(country) && !config.excludedCountries.includes(country));
}

export function parseJson<T>(value: string | null | undefined, fallback: T): T {
  if (!value) return fallback;
  try {
    return JSON.parse(value) as T;
  } catch {
    return fallback;
  }
}

export type ReturnImageCommentConfig = {
  enabled: boolean;
  imageUploadMode: "optional" | "mandatory" | "disabled";
  maxPhotos: number;
  includeInstructions: boolean;
  instructions: string;
  commentMode: "optional" | "mandatory" | "disabled";
};

export function getReturnImageCommentConfig(settings?: { labelTimingPerMarket?: string | null } | null): ReturnImageCommentConfig {
  const timings = parseJson<Record<string, string>>(settings?.labelTimingPerMarket, {});
  const raw = timings["__return_image_comment"];
  if (raw) {
    try {
      const parsed = JSON.parse(raw);
      return {
        enabled: Boolean(parsed.enabled),
        imageUploadMode: parsed.imageUploadMode || "optional",
        maxPhotos: Number(parsed.maxPhotos) || 1,
        includeInstructions: Boolean(parsed.includeInstructions),
        instructions: String(parsed.instructions || ""),
        commentMode: parsed.commentMode || "optional",
      };
    } catch {}
  }
  return {
    enabled: false,
    imageUploadMode: "optional",
    maxPhotos: 1,
    includeInstructions: false,
    instructions: "",
    commentMode: "optional",
  };
}

export async function updateReturnImageCommentConfig(shop: string, config: ReturnImageCommentConfig) {
  const current = await getOrCreateSettings(shop);
  const timings = parseJson<Record<string, string>>(current.labelTimingPerMarket, {});
  timings["__return_image_comment"] = JSON.stringify(config);
  return updateSettings(shop, {
    labelTimingPerMarket: timings as Record<string, "immediate" | "after_approval">,
  });
}

export type ReturnFormCustomization = {
  primaryColor: string;
  primaryTextColor: string;
  textColor: string;
  secondaryBgColor: string;
  showLogo: boolean;
  showStoreName: boolean;
  logoUrl?: string;
  storeName?: string;
};

export const DEFAULT_RETURN_FORM_CUSTOMIZATION: ReturnFormCustomization = {
  primaryColor: "#181818",
  primaryTextColor: "#121212",
  textColor: "#ffffff",
  secondaryBgColor: "#f3f4f6",
  showLogo: true,
  showStoreName: true,
  logoUrl: "",
  storeName: "Grand Le Mar",
};

export function getReturnFormCustomization(settings?: { labelTimingPerMarket?: string | null } | null): ReturnFormCustomization {
  const timings = parseJson<Record<string, string>>(settings?.labelTimingPerMarket, {});
  const raw = timings["__form_customization"];
  if (raw) {
    try {
      const parsed = JSON.parse(raw);
      return {
        primaryColor: typeof parsed.primaryColor === "string" && parsed.primaryColor ? parsed.primaryColor : DEFAULT_RETURN_FORM_CUSTOMIZATION.primaryColor,
        primaryTextColor: typeof parsed.primaryTextColor === "string" && parsed.primaryTextColor ? parsed.primaryTextColor : DEFAULT_RETURN_FORM_CUSTOMIZATION.primaryTextColor,
        textColor: typeof parsed.textColor === "string" && parsed.textColor ? parsed.textColor : DEFAULT_RETURN_FORM_CUSTOMIZATION.textColor,
        secondaryBgColor: typeof parsed.secondaryBgColor === "string" && parsed.secondaryBgColor ? parsed.secondaryBgColor : DEFAULT_RETURN_FORM_CUSTOMIZATION.secondaryBgColor,
        showLogo: Boolean(parsed.showLogo),
        showStoreName: Boolean(parsed.showStoreName),
        logoUrl: typeof parsed.logoUrl === "string" ? parsed.logoUrl : "",
        storeName: typeof parsed.storeName === "string" ? parsed.storeName : "",
      };
    } catch {}
  }
  return { ...DEFAULT_RETURN_FORM_CUSTOMIZATION };
}

export async function updateReturnFormCustomization(shop: string, config: Partial<ReturnFormCustomization>) {
  const current = await getOrCreateSettings(shop);
  const timings = parseJson<Record<string, string>>(current.labelTimingPerMarket, {});
  const existing = getReturnFormCustomization(current);
  const updated: ReturnFormCustomization = {
    ...existing,
    ...config,
  };
  timings["__form_customization"] = JSON.stringify(updated);
  return updateSettings(shop, {
    labelTimingPerMarket: timings as Record<string, "immediate" | "after_approval">,
  });
}

export function getLabelTimingForMarket(value: string | null | undefined, market: string | null | undefined) {
  const timings = parseJson<Record<string, string>>(value, {});
  void market;
  return timings.DEFAULT === "immediate" ? "immediate" : "after_approval";
}

export function getReturnPolicy(settings?: { labelTimingPerMarket?: string | null } | null): string {
  const timings = parseJson<Record<string, string>>(settings?.labelTimingPerMarket, {});
  return timings["__return_policy_en"] || DEFAULT_RETURN_POLICY_EN;
}

export async function updateReturnPolicy(shop: string, policyText: string) {
  const current = await getOrCreateSettings(shop);
  const timings = parseJson<Record<string, string>>(current.labelTimingPerMarket, {});
  timings["__return_policy_en"] = policyText;
  return updateSettings(shop, {
    labelTimingPerMarket: timings as Record<string, "immediate" | "after_approval">,
  });
}


/**
 * Shared email header/footer. Until a shop saves one, it is derived from the
 * return form branding (logo, store name, primary color).
 */
export function getEmailLayout(settings?: { labelTimingPerMarket?: string | null } | null): EmailLayout {
  const timings = parseJson<Record<string, string>>(settings?.labelTimingPerMarket, {});
  const form = getReturnFormCustomization(settings);
  const base = normalizeEmailLayout(
    {
      logoUrl: form.logoUrl || "",
      storeName: form.storeName || DEFAULT_EMAIL_LAYOUT.storeName,
      accentColor: form.primaryColor,
    },
    DEFAULT_EMAIL_LAYOUT,
  );
  const raw = timings["__email_layout"];
  if (!raw) return base;
  return normalizeEmailLayout(parseJson<unknown>(raw, {}), base);
}

export async function updateEmailLayout(shop: string, layout: EmailLayout) {
  const current = await getOrCreateSettings(shop);
  const timings = parseJson<Record<string, string>>(current.labelTimingPerMarket, {});
  timings["__email_layout"] = JSON.stringify(normalizeEmailLayout(layout, getEmailLayout(current)));
  return updateSettings(shop, {
    labelTimingPerMarket: timings as Record<string, "immediate" | "after_approval">,
  });
}
