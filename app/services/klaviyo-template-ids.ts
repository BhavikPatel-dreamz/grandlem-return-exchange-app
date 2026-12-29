/** Default saved-template IDs used to preselect the existing Klaviyo designs. */
export const KLAVIYO_TEMPLATE_IDS: Record<string, string> = {
  approved: "VeyjE4",
  approved_without_invoice: "We7DLf",
  approved_with_invoice: "UEghdL",
  payment_required: "VVnCte",
  exchange_approved: "UeTfnj",
  refund_issued: "V89P6y",
  rejected: "UspLhA",
  received: "UAzM2F",
};

export function defaultKlaviyoTemplateId(event: string): string | undefined {
  return KLAVIYO_TEMPLATE_IDS[event];
}
