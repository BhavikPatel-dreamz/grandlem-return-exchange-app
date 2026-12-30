import type { ActionFunctionArgs } from "react-router";
import { authenticate } from "../shopify.server";
import prisma from "../db.server";
import { sendEventEmail } from "../services/email.server";

export const action = async ({ request }: ActionFunctionArgs) => {
  const { shop, payload } = await authenticate.webhook(request);
  const tags = String(payload.tags || "").split(",").map((tag: string) => tag.trim());
  const exchangeTag = tags.find((tag: string) => tag.startsWith("return-exchange:"));
  const returnRequestId = exchangeTag?.slice("return-exchange:".length);
  if (!returnRequestId || String(payload.financial_status || "").toLowerCase() !== "paid") {
    return new Response(null, { status: 200 });
  }

  const orderId = payload.admin_graphql_api_id
    || (payload.id ? `gid://shopify/Order/${payload.id}` : null);
  if (!orderId) {
    console.error("[Exchange payment webhook] Paid order is missing its Shopify ID.");
    return new Response(null, { status: 500 });
  }

  const updated = await prisma.returnRequest.updateMany({
    where: {
      id: returnRequestId,
      shop,
      type: "exchange",
      status: "Awaiting Payment",
      draftOrderId: { not: null },
    },
    data: {
      status: "Paid",
      replacementOrderId: orderId,
      finalResolution: "EXCHANGE",
    },
  });

  if (updated.count > 0 && payload.email) {
    const customerName = [payload.customer?.first_name, payload.customer?.last_name]
      .filter(Boolean)
      .join(" ") || payload.shipping_address?.name || "customer";
    await sendEventEmail(shop, "replacement_order_created", "en", String(payload.email), {
      customerName,
      orderNumber: payload.name || (payload.order_number ? `#${payload.order_number}` : "replacement order"),
      orderLink: payload.order_status_url || "",
    }).catch((error) => console.error("[Exchange replacement email] Failed", error));
  }

  return new Response(null, { status: 200 });
};
