/* eslint-disable @typescript-eslint/no-explicit-any */
import prisma from "../db.server";
import { unauthenticated } from "../shopify.server";
import { getOrCreateSettings } from "./settings.server";
import { sendEventEmail } from "./email.server";
import { computeReturnFee } from "./return-fee";
import { calculateStoreCreditBonus } from "./proxy-resolutions.server";

export type RefundPreview = {
  currency: string;
  items: { returnItemId: string; title: string | null; quantity: number; unitAmount: number; lineAmount: number }[];
  subtotal: number;
  shipping: number;
  /** Return shipping fee deducted from the refund. */
  returnFee: number;
  storeCreditBonus: number;
  storeCreditBonusPercent: number;
  /** true once the label exists and the fee is locked in; false = estimate. */
  returnFeeFinal: boolean;
  total: number;
};

async function getAdmin(shop: string) {
  return unauthenticated.admin(shop);
}

export async function calculateRefundPreview(shop: string, returnRequestId: string): Promise<RefundPreview | null> {
  const rr = await prisma.returnRequest.findFirst({
    where: { id: returnRequestId, shop },
    include: { items: { include: { inspection: true } } },
  });
  if (!rr || !rr.shopifyOrderId) return null;

  const settings = await getOrCreateSettings(shop);
  const { admin } = await getAdmin(shop);
  const res = await admin.graphql(
    `#graphql
    query OrderForRefund($id: ID!) {
      order(id: $id) {
        currencyCode
        totalPriceSet {
          shopMoney { amount currencyCode }
          presentmentMoney { amount currencyCode }
        }
        totalShippingPriceSet {
          shopMoney { amount currencyCode }
          presentmentMoney { amount currencyCode }
        }
        transactions {
          kind
          status
          amountSet {
            shopMoney { amount currencyCode }
            presentmentMoney { amount currencyCode }
          }
        }
        lineItems(first: 100) {
          edges {
            node {
              id
              quantity
              discountedUnitPriceSet {
                shopMoney { amount currencyCode }
                presentmentMoney { amount currencyCode }
              }
              title
            }
          }
        }
      }
    }`,
    { variables: { id: rr.shopifyOrderId } },
  );
  const json: any = await res.json();
  const order = json?.data?.order;
  if (!order) return null;

  const paymentTransaction = order.transactions?.find((transaction: any) =>
    ["SALE", "CAPTURE"].includes(transaction.kind) && transaction.status === "SUCCESS",
  );
  const previewCurrency = order.totalPriceSet?.presentmentMoney?.currencyCode
    || order.totalPriceSet?.shopMoney?.currencyCode
    || paymentTransaction?.amountSet?.shopMoney?.currencyCode
    || order.currencyCode || "";
  const getPreviewAmount = (moneyBag: any): number => {
    const shop = moneyBag?.shopMoney;
    const presentment = moneyBag?.presentmentMoney;
    return Number(
      (presentment?.currencyCode === previewCurrency ? presentment.amount : undefined)
      ?? (shop?.currencyCode === previewCurrency ? shop.amount : undefined)
      ?? (presentment?.currencyCode ? undefined : shop?.amount)
      ?? presentment?.amount
      ?? 0,
    );
  };
  const orderLines = new Map<string, any>(order.lineItems.edges.map((e: any) => [e.node.id, e.node]));
  const items: RefundPreview["items"] = [];
  let subtotal = 0;

  for (const it of rr.items) {
    const line = it.shopifyLineItemId ? orderLines.get(it.shopifyLineItemId) : null;
    const approvedQty = it.inspection?.approvedQuantity && it.inspection?.condition === "OK"
      ? it.inspection.approvedQuantity
      : (it.returnedQuantity || it.quantity);
    if (!approvedQty || approvedQty <= 0) continue;
    const unitAmount = line ? getPreviewAmount(line.discountedUnitPriceSet) : 0;
    const lineAmount = Math.round(unitAmount * approvedQty * 100) / 100;
    items.push({
      returnItemId: it.id,
      title: it.title || line?.title || null,
      quantity: approvedQty,
      unitAmount,
      lineAmount,
    });
    subtotal += lineAmount;
  }

  const shipping = settings.refundShippingCost ? getPreviewAmount(order.totalShippingPriceSet) : 0;
  // Only include shipping if all original items are being refunded is too strict; use setting as provided.
  const returnFeeFinal = rr.returnFeeAmount !== null && rr.returnFeeAmount !== undefined;
  const returnFee = rr.type !== "return"
    ? 0
    : returnFeeFinal
      ? Math.min(rr.returnFeeAmount!, subtotal + shipping)
      : computeReturnFee(settings, getPreviewAmount(order.totalPriceSet), subtotal);
  const storeCreditBonusPercent = rr.requestedResolution === "store_credit" && settings.storeCreditEnabled
    ? Math.max(0, settings.storeCreditBonusPercent || 0)
    : 0;
  const storeCreditBonus = calculateStoreCreditBonus(subtotal, storeCreditBonusPercent);
  let exchangeDifference = rr.type === "exchange"
    ? rr.items.reduce((sum, item) => sum + (Number(item.priceDifferenceStr) || 0), 0)
    : 0;
  const presentmentTotal = Number(order.totalPriceSet?.presentmentMoney?.amount);
  const shopTotal = Number(order.totalPriceSet?.shopMoney?.amount);
  const presentmentCurrency = order.totalPriceSet?.presentmentMoney?.currencyCode;
  const shopCurrency = order.totalPriceSet?.shopMoney?.currencyCode;
  if (rr.type === "exchange"
    && shopCurrency
    && shopCurrency !== previewCurrency
    && Number.isFinite(shopTotal)
    && Number.isFinite(presentmentTotal)
    && shopTotal > 0) {
    exchangeDifference = Math.round(exchangeDifference * (presentmentTotal / shopTotal) * 100) / 100;
  }
  const total = rr.type === "exchange"
    ? Math.max(0, Math.round(-exchangeDifference * 100) / 100)
    : Math.max(0, Math.round((subtotal + shipping - returnFee + storeCreditBonus) * 100) / 100);

  return {
    currency: previewCurrency,
    items,
    subtotal: Math.round(subtotal * 100) / 100,
    shipping: Math.round(shipping * 100) / 100,
    returnFee: Math.round(returnFee * 100) / 100,
    storeCreditBonus,
    storeCreditBonusPercent,
    returnFeeFinal,
    total,
  };
}

export async function issueRefund(
  shop: string,
  returnRequestId: string,
  amountOverride?: number,
  note?: string,
): Promise<{ ok: boolean; error?: string; refundId?: string; amount?: number }> {
  console.log("[refund-debug] issueRefund called", JSON.stringify({
    shop,
    returnRequestId,
    amountOverride,
    note,
  }));

  const rr = await prisma.returnRequest.findFirst({
    where: { id: returnRequestId, shop },
    include: { items: { include: { inspection: true } }, refunds: true },
  });
  if (!rr) return { ok: false, error: "Request not found" };

  const existing = rr.refunds.find((r) => r.status === "refunded" || r.status === "pending");
  if (existing?.status === "refunded") {
    return { ok: false, error: "This request has already been refunded" };
  }

  const preview = await calculateRefundPreview(shop, returnRequestId);
  if (!preview) return { ok: false, error: "Could not calculate refund" };

  const finalAmount = amountOverride !== undefined && Number.isFinite(amountOverride)
    ? amountOverride
    : preview.total;
  if (finalAmount < 0) return { ok: false, error: "Invalid refund amount" };

  const refundRecord = await prisma.refundRecord.create({
    data: {
      returnRequestId,
      amount: finalAmount,
      currency: preview.currency,
      status: "pending",
      note: note || null,
    },
  });

  try {
    const { admin } = await getAdmin(shop);
    let paymentTransactions: any[] | undefined;
    let refundCurrency = preview.currency;
    let refundAmount = finalAmount;
    let transactionJson: any = null;
    if (rr.requestedResolution !== "store_credit" && finalAmount > 0) {
      const transactionResponse = await admin.graphql(
        `#graphql
        query OrderRefundTransactions($id: ID!) {
          order(id: $id) {
            currencyCode
            shippingAddress { countryCodeV2 }
            totalPriceSet {
              shopMoney { amount currencyCode }
              presentmentMoney { amount currencyCode }
            }
            transactions {
              id
              kind
              status
              gateway
              amountSet { shopMoney { currencyCode } }
            }
          }
        }`,
        { variables: { id: rr.shopifyOrderId } },
      );
      transactionJson = await transactionResponse.json();
      console.log("[refund-debug] Full order payload", JSON.stringify(
        transactionJson?.data?.order,
        null,
        2,
      ));
      const parentTransaction = transactionJson?.data?.order?.transactions?.find(
        (transaction: any) =>
          ["SALE", "CAPTURE"].includes(transaction.kind) && transaction.status === "SUCCESS",
      );
      if (!parentTransaction) throw new Error("No successful payment transaction found for this order");
      const transactionCurrency = transactionJson?.data?.order?.totalPriceSet?.presentmentMoney?.currencyCode
        || transactionJson?.data?.order?.totalPriceSet?.shopMoney?.currencyCode
        || parentTransaction.amountSet?.shopMoney?.currencyCode;
      const shopTotal = Number(transactionJson?.data?.order?.totalPriceSet?.shopMoney?.amount);
      const presentmentTotal = Number(transactionJson?.data?.order?.totalPriceSet?.presentmentMoney?.amount);
      refundAmount = transactionCurrency
        && preview.currency !== transactionCurrency
        && Number.isFinite(shopTotal)
        && Number.isFinite(presentmentTotal)
        && presentmentTotal > 0
        ? Math.round(finalAmount * (shopTotal / presentmentTotal) * 100) / 100
        : finalAmount;
      refundCurrency = transactionCurrency || preview.currency;
      await prisma.refundRecord.update({
        where: { id: refundRecord.id },
        data: { amount: refundAmount, currency: refundCurrency },
      });
      paymentTransactions = [{
        orderId: rr.shopifyOrderId,
        parentId: parentTransaction.id,
        kind: "REFUND",
        gateway: parentTransaction.gateway,
        amount: refundAmount.toFixed(2),
      }];
    }
    const refundInput = {
      orderId: rr.shopifyOrderId,
      currency: refundCurrency,
      note: note || "Return refund",
      ...(rr.requestedResolution === "store_credit" ? { notify: true } : {}),
      refundLineItems: preview.items.map((it) => {
        const rrItem = rr.items.find((i) => i.id === it.returnItemId);
        return {
          lineItemId: rrItem?.shopifyLineItemId,
          quantity: it.quantity,
          restockType: "NO_RESTOCK",
        };
      }).filter((li) => li.lineItemId),
      shipping: { fullRefund: false, amount: preview.shipping > 0 ? String(preview.shipping) : undefined },
      ...(paymentTransactions ? { transactions: paymentTransactions } : {}),
      ...(rr.requestedResolution === "store_credit"
        ? {
            transactions: [],
            refundMethods: [
              {
                storeCreditRefund: {
                  amount: {
                    amount: finalAmount.toFixed(2),
                    currencyCode: preview.currency,
                  },
                },
              },
            ],
          }
        : {}),
    };
    console.log("[refund-debug] RefundCreate payload", JSON.stringify({
      shop,
      returnRequestId,
      orderId: rr.shopifyOrderId,
      orderCurrency: transactionJson?.data?.order?.totalPriceSet?.shopMoney?.currencyCode,
      orderCurrencyCode: transactionJson?.data?.order?.currencyCode,
      orderCountryCode: transactionJson?.data?.order?.shippingAddress?.countryCodeV2,
      previewCurrency: preview.currency,
      finalAmount,
      refundAmount,
      refundCurrency,
      input: refundInput,
    }, null, 2));

    const res = await admin.graphql(
      `#graphql
      mutation RefundCreate($input: RefundInput!) {
        refundCreate(input: $input) @idempotent(key: "${refundRecord.id}") {
          refund { id }
          userErrors { field message }
        }
      }`,
      {
        variables: {
          input: refundInput,
        },
      },
    );
    const json: any = await res.json();
    const errs = json?.data?.refundCreate?.userErrors;
    if (errs && errs.length) throw new Error(errs.map((e: any) => e.message).join(", "));
    const refundId = json?.data?.refundCreate?.refund?.id;
    if (!refundId) throw new Error("Refund id missing");

    await prisma.refundRecord.update({
      where: { id: refundRecord.id },
      data: { status: "refunded", shopifyRefundId: refundId },
    });

    await prisma.returnRequest.update({
      where: { id: returnRequestId },
      data: { status: "Refunded" },
    });

    if (rr.customerEmail) {
      await sendEventEmail(shop, "refund_issued", "en", rr.customerEmail, {
        customerName: rr.customerName || rr.customerEmail,
        orderNumber: rr.orderNumber,
        amount: finalAmount.toFixed(2),
      }).catch(() => null);
    }

    return { ok: true, refundId, amount: finalAmount };
  } catch (e) {
    await prisma.refundRecord.update({
      where: { id: refundRecord.id },
      data: { status: "failed", errorMessage: e instanceof Error ? e.message : "Refund failed" },
    });
    return { ok: false, error: e instanceof Error ? e.message : "Refund failed" };
  }
}

export async function autoRefundIfEligible(shop: string, returnRequestId: string): Promise<void> {
  const settings = await getOrCreateSettings(shop);
  if (!settings.autoRefundOnInspection) return;
  const rr = await prisma.returnRequest.findFirst({
    where: { id: returnRequestId, shop },
    include: { items: { include: { inspection: true } } },
  });
  if (!rr) return;
  const allApproved = rr.items.every((it) => it.inspection?.condition === "OK");
  if (!allApproved) return;
  await issueRefund(shop, returnRequestId).catch(() => null);
}

/**
 * Lock in the return shipping fee once the return label exists. Until then the
 * customer and the admin only see an estimate; after this the fee is final.
 * Idempotent: a fee already locked is kept.
 */
export async function lockReturnFee(shop: string, returnRequestId: string): Promise<number | null> {
  const rr = await prisma.returnRequest.findFirst({
    where: { id: returnRequestId, shop },
    select: { type: true, returnFeeAmount: true },
  });
  if (!rr || rr.type !== "return") return null;
  if (rr.returnFeeAmount !== null) return rr.returnFeeAmount;
  const preview = await calculateRefundPreview(shop, returnRequestId);
  if (!preview) return null;
  await prisma.returnRequest.update({
    where: { id: returnRequestId },
    data: { returnFeeAmount: preview.returnFee },
  });
  return preview.returnFee;
}

/**
 * Refund variables for the approval email (sent with the label, so the fee is
 * final by then). Empty strings when nothing is deducted or it is not a refund.
 */
export async function refundEmailVars(
  shop: string,
  returnRequestId: string,
): Promise<{ refundAmount: string; returnFee: string; refundSummary: string }> {
  const empty = { refundAmount: "", returnFee: "", refundSummary: "" };
  const preview = await calculateRefundPreview(shop, returnRequestId).catch(() => null);
  if (!preview) return empty;
  const money = (n: number) => `${n.toFixed(2)} ${preview.currency}`;
  const refundAmount = money(preview.total);
  if (preview.returnFee <= 0) return { ...empty, refundAmount };
  const returnFee = money(preview.returnFee);
  return {
    refundAmount,
    returnFee,
    refundSummary: `Refund amount: ${refundAmount} (items ${money(preview.subtotal + preview.shipping)} minus return shipping fee ${returnFee})`,
  };
}
