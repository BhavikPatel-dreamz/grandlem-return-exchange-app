import prisma from "../db.server";

export const EMAIL_EVENTS = ["received", "approved", "approved_with_invoice", "approved_without_invoice", "exchange_approved", "replacement_order_created", "rejected", "refund_issued", "payment_required"] as const;
export type EmailEvent = (typeof EMAIL_EVENTS)[number];

export async function ensureDefaultTemplates(shop: string) {
  const defaults: { event: EmailEvent; language: string; subject: string; body: string }[] = [
    { event: "received", language: "en", subject: "We received your return request ({{orderNumber}})", body: "Hi {{customerName}},\n\nWe received your return request for order {{orderNumber}}.\n\nItems:\n{{items}}\n\nWe will review and get back to you.\n" },
    { event: "approved", language: "en", subject: "Your return request is approved ({{orderNumber}})", body: "Hi {{customerName}},\n\nYour return request for order {{orderNumber}} is approved.\n\nLabel: {{labelLink}}\nTracking: {{trackingLink}}\n\n{{refundSummary}}\n" },
    { event: "approved_with_invoice", language: "en", subject: "Your return label and commercial invoice are ready ({{orderNumber}})", body: "Hi {{customerName}},\n\nYour return label and commercial invoice for order {{orderNumber}} are ready.\n\nReturned items:\n{{items}}\n\nReturn label: {{labelLink}}\nCommercial invoice: {{invoiceLink}}\nTracking: {{trackingLink}}\n\nRETURN - No import duties shall apply.\n" },
    { event: "approved_without_invoice", language: "en", subject: "Your return label is ready ({{orderNumber}})", body: "Hi {{customerName}},\n\nYour return label for order {{orderNumber}} is ready.\n\nReturned items:\n{{items}}\n\nReturn label: {{labelLink}}\nTracking: {{trackingLink}}\n" },
    { event: "exchange_approved", language: "en", subject: "Your exchange request is approved ({{orderNumber}})", body: "Hi {{customerName}},\n\nYour exchange request for order {{orderNumber}} is approved.\n\nPlease print your return label and send back the item(s) you are exchanging: {{items}}\n\nLabel: {{labelLink}}\nTracking: {{trackingLink}}\n\nWe will send your replacement as described in our exchange policy.\n" },
    { event: "replacement_order_created", language: "en", subject: "Your replacement order has been created ({{orderNumber}})", body: "Hi {{customerName}},\n\nYour replacement order {{orderNumber}} has been created.\n\nYou can view your replacement order here: {{orderLink}}\n\nThank you.\n" },
    { event: "rejected", language: "en", subject: "Your return request was rejected ({{orderNumber}})", body: "Hi {{customerName}},\n\nYour return request for order {{orderNumber}} was rejected.\nReason: {{reason}}\n" },
    { event: "refund_issued", language: "en", subject: "Your refund has been issued ({{orderNumber}})", body: "Hi {{customerName}},\n\nWe have issued a refund of {{amount}} for order {{orderNumber}}.\n\nIt can take a few business days to appear on your statement.\n" },
    { event: "payment_required", language: "en", subject: "Payment required for your exchange ({{orderNumber}})", body: "Hi {{customerName}},\n\nYour exchange for order {{orderNumber}} requires a payment of {{amount}}.\nPay here: {{paymentLink}}\n" },
    { event: "refund_issued", language: "en", subject: "Your refund has been made ({{orderNumber}})", body: "Hi {{customerName}},\n\nYour refund of {{amount}} for order {{orderNumber}} has been made.\n" },
  ];

  // Seed all missing defaults in one idempotent query. This avoids holding a
  // single pooled connection across one query per template when several app
  // loaders arrive at the same time.
  await prisma.emailTemplate.createMany({
    data: defaults.map((d) => ({ shop, ...d })),
    skipDuplicates: true,
  });
}

export async function listEmailTemplates(shop: string) {
  await ensureDefaultTemplates(shop);
  return prisma.emailTemplate.findMany({ where: { shop }, orderBy: [{ event: "asc" }, { language: "asc" }] });
}

export async function getEmailTemplate(shop: string, id: string) {
  return prisma.emailTemplate.findFirst({ where: { shop, id } });
}

export async function upsertEmailTemplate(shop: string, input: { id?: string; event: string; language: string; subject: string; body: string; klaviyoTemplateId?: string | null }) {
  if (input.id) {
    const existing = await prisma.emailTemplate.findFirst({ where: { shop, id: input.id } });
    if (!existing) throw new Error("Template not found");
    return prisma.emailTemplate.update({
      where: { id: input.id },
      data: {
        event: input.event,
        language: input.language,
        subject: input.subject,
        body: input.body,
        ...(input.klaviyoTemplateId !== undefined ? { klaviyoTemplateId: input.klaviyoTemplateId } : {}),
      },
    });
  }
  return prisma.emailTemplate.create({
    data: {
      shop,
      event: input.event,
      language: input.language,
      subject: input.subject,
      body: input.body,
      klaviyoTemplateId: input.klaviyoTemplateId ?? null,
    },
  });
}

export async function deleteEmailTemplate(shop: string, id: string) {
  const existing = await prisma.emailTemplate.findFirst({ where: { shop, id } });
  if (!existing) throw new Error("Template not found");
  return prisma.emailTemplate.delete({ where: { id } });
}
