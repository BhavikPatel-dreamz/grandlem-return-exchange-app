import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  prisma: {
    returnRequest: { findFirst: vi.fn(), update: vi.fn() },
    refundRecord: { create: vi.fn(), update: vi.fn() },
  },
  graphql: vi.fn(),
}));

vi.mock("../app/db.server", () => ({ default: mocks.prisma }));
vi.mock("../app/shopify.server", () => ({
  unauthenticated: { admin: async () => ({ admin: { graphql: mocks.graphql } }) },
}));
vi.mock("../app/services/settings.server", () => ({
  getOrCreateSettings: async () => ({
    refundShippingCost: false,
    storeCreditEnabled: true,
    storeCreditBonusPercent: 10,
  }),
}));
vi.mock("../app/services/email.server", () => ({ sendEventEmail: vi.fn(async () => ({ ok: true })) }));

import { issueRefund } from "../app/services/refunds.server";

describe("issueRefund", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    const request = {
      id: "return-request-1",
      shop: "example.myshopify.com",
      shopifyOrderId: "gid://shopify/Order/1001",
      orderNumber: "1001",
      customerEmail: "customer@example.com",
      type: "return",
      requestedResolution: "store_credit",
      returnFeeAmount: 0,
      items: [{
        id: "return-item-1",
        shopifyLineItemId: "gid://shopify/LineItem/2001",
        title: "Test item",
        quantity: 1,
        returnedQuantity: 1,
        inspection: null,
      }],
      refunds: [],
    };
    mocks.prisma.returnRequest.findFirst.mockResolvedValue(request);
    mocks.prisma.returnRequest.update.mockResolvedValue({});
    mocks.prisma.refundRecord.create.mockResolvedValue({ id: "refund-record-1" });
    mocks.prisma.refundRecord.update.mockResolvedValue({});
    mocks.graphql
      .mockResolvedValueOnce({
        json: async () => ({
          data: {
            order: {
              currencyCode: "USD",
              totalPriceSet: { shopMoney: { amount: "600.00" } },
              totalShippingPriceSet: { shopMoney: { amount: "0.00" } },
              lineItems: {
                edges: [{ node: {
                  id: "gid://shopify/LineItem/2001",
                  quantity: 1,
                  discountedUnitPriceSet: { shopMoney: { amount: "500.00" } },
                  title: "Test item",
                } }],
              },
            },
          },
        }),
      })
      .mockResolvedValueOnce({
        json: async () => ({
          data: { refundCreate: { refund: { id: "gid://shopify/Refund/3001" }, userErrors: [] } },
        }),
      });
  });

  it("creates a store-credit refund with an idempotency key", async () => {
    const result = await issueRefund("example.myshopify.com", "return-request-1", 590);

    expect(result).toMatchObject({ ok: true, amount: 590 });
    const [mutation, options] = mocks.graphql.mock.calls[1] as [string, { variables: { input: Record<string, any> } }];
    expect(mutation).toContain('@idempotent(key: "refund-record-1")');
    expect(options.variables.input.notify).toBe(true);
    expect(options.variables.input.transactions).toEqual([]);
    expect(options.variables.input.refundMethods).toEqual([
      { storeCreditRefund: { amount: { amount: "590.00", currencyCode: "USD" } } },
    ]);
  });

  it("includes the configured bonus when issuing the full store-credit amount", async () => {
    const result = await issueRefund("example.myshopify.com", "return-request-1");

    expect(result).toMatchObject({ ok: true, amount: 550 });
    const [, options] = mocks.graphql.mock.calls[1] as [string, { variables: { input: Record<string, any> } }];
    expect(options.variables.input.refundMethods).toEqual([
      { storeCreditRefund: { amount: { amount: "550.00", currencyCode: "USD" } } },
    ]);
  });
    it("uses the shop-currency amount for a return refund", async () => {
      const request = {
        id: "return-request-1",
        shop: "example.myshopify.com",
        shopifyOrderId: "gid://shopify/Order/1001",
        orderNumber: "1001",
        customerEmail: null,
        type: "return",
        requestedResolution: "refund",
        returnFeeAmount: 0,
        items: [{
          id: "return-item-1",
          shopifyLineItemId: "gid://shopify/LineItem/2001",
          title: "Test item",
          quantity: 1,
          returnedQuantity: 1,
          inspection: null,
        }],
        refunds: [],
      };
      mocks.prisma.returnRequest.findFirst.mockResolvedValue(request);
      mocks.graphql.mockReset();
      mocks.graphql
        .mockResolvedValueOnce({
          json: async () => ({
            data: {
              order: {
                currencyCode: "EUR",
                totalPriceSet: {
                  shopMoney: { amount: "1484.00", currencyCode: "SEK" },
                  presentmentMoney: { amount: "89.08", currencyCode: "EUR" },
                },
                totalShippingPriceSet: {
                  shopMoney: { amount: "0.00", currencyCode: "SEK" },
                  presentmentMoney: { amount: "0.00", currencyCode: "EUR" },
                },
                lineItems: {
                  edges: [{ node: {
                    id: "gid://shopify/LineItem/2001",
                    quantity: 1,
                    discountedUnitPriceSet: {
                      shopMoney: { amount: "1484.00", currencyCode: "SEK" },
                      presentmentMoney: { amount: "89.08", currencyCode: "EUR" },
                    },
                    title: "Test item",
                  } }],
                },
              },
            },
          }),
        })
        .mockResolvedValueOnce({
          json: async () => ({
            data: {
              order: {
                currencyCode: "EUR",
                totalPriceSet: {
                  shopMoney: { amount: "1484.00", currencyCode: "SEK" },
                  presentmentMoney: { amount: "89.08", currencyCode: "EUR" },
                },
                transactions: [{
                  id: "gid://shopify/OrderTransaction/1",
                  kind: "SALE",
                  status: "SUCCESS",
                  gateway: "shopify_payments",
                  amountSet: { shopMoney: { currencyCode: "SEK" } },
                }],
              },
            },
          }),
        })
        .mockResolvedValueOnce({
          json: async () => ({
            data: { refundCreate: { refund: { id: "gid://shopify/Refund/3002" }, userErrors: [] } },
          }),
        });

      const result = await issueRefund("example.myshopify.com", "return-request-1", 60.08);

      expect(result).toMatchObject({ ok: true, amount: 60.08 });
      const [, options] = mocks.graphql.mock.calls[2] as [string, { variables: { input: Record<string, any> } }];
      expect(options.variables.input.currency).toBe("SEK");
      expect(options.variables.input.transactions[0].amount).toBe("60.08");
      expect(mocks.prisma.refundRecord.update).toHaveBeenCalledWith(expect.objectContaining({
        data: { amount: 60.08, currency: "SEK" },
      }));
    });

  it("converts an exchange refund from presentment currency into shop currency", async () => {
    const request = {
      id: "return-request-1",
      shop: "example.myshopify.com",
      shopifyOrderId: "gid://shopify/Order/1001",
      orderNumber: "1001",
      customerEmail: null,
      type: "exchange",
      requestedResolution: "refund",
      returnFeeAmount: 0,
      items: [{
        id: "return-item-1",
        shopifyLineItemId: "gid://shopify/LineItem/2001",
        title: "Test item",
        quantity: 1,
        returnedQuantity: 1,
        priceDifferenceStr: "-60.08",
        inspection: null,
      }],
      refunds: [],
    };
    mocks.prisma.returnRequest.findFirst.mockResolvedValue(request);
    mocks.graphql.mockReset();
    mocks.graphql
      .mockResolvedValueOnce({
        json: async () => ({
          data: {
            order: {
              currencyCode: "EUR",
              totalPriceSet: {
                shopMoney: { amount: "999.00", currencyCode: "SEK" },
                presentmentMoney: { amount: "89.08", currencyCode: "EUR" },
              },
              totalShippingPriceSet: {
                shopMoney: { amount: "0.00", currencyCode: "SEK" },
                presentmentMoney: { amount: "0.00", currencyCode: "EUR" },
              },
              lineItems: {
                edges: [{ node: {
                  id: "gid://shopify/LineItem/2001",
                  quantity: 1,
                  discountedUnitPriceSet: {
                    shopMoney: { amount: "999.00", currencyCode: "SEK" },
                    presentmentMoney: { amount: "89.08", currencyCode: "EUR" },
                  },
                  title: "Test item",
                } }],
              },
            },
          },
        }),
      })
      .mockResolvedValueOnce({
        json: async () => ({
          data: {
            order: {
              totalPriceSet: {
                shopMoney: { amount: "999.00", currencyCode: "SEK" },
                presentmentMoney: { amount: "89.08", currencyCode: "EUR" },
              },
              transactions: [{
                id: "gid://shopify/OrderTransaction/1",
                kind: "SALE",
                status: "SUCCESS",
                gateway: "shopify_payments",
                amountSet: { shopMoney: { currencyCode: "SEK" } },
              }],
            },
          },
        }),
      })
      .mockResolvedValueOnce({
        json: async () => ({
          data: { refundCreate: { refund: { id: "gid://shopify/Refund/3003" }, userErrors: [] } },
        }),
      });

    const result = await issueRefund("example.myshopify.com", "return-request-1");

    expect(result).toMatchObject({ ok: true, amount: 673.78 });
    const [, options] = mocks.graphql.mock.calls[2] as [string, { variables: { input: Record<string, any> } }];
    expect(options.variables.input.currency).toBe("SEK");
    expect(options.variables.input.transactions[0].amount).toBe("673.78");
    expect(mocks.prisma.refundRecord.update).toHaveBeenCalledWith(expect.objectContaining({
      data: { amount: 673.78, currency: "SEK" },
    }));
  });
});
