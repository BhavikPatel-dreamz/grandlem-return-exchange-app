/* eslint-disable @typescript-eslint/no-explicit-any */
import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ rules: [] as any[] }));

vi.mock("../app/db.server", () => ({
  default: {
    exclusionRule: {
      findMany: async ({ where }: any) => state.rules.filter((rule) => rule.shop === where.shop),
    },
  },
}));

import { isItemExcluded } from "../app/services/validation.server";

const SHOP = "example.myshopify.com";

beforeEach(() => {
  state.rules = [];
});

describe("variant exclusions", () => {
  it("matches a variant title across products without changing its case", async () => {
    state.rules.push({
      shop: SHOP,
      targetType: "variant",
      targetId: "title:Custom Made: Your specific measurements",
      appliesToReturns: true,
      appliesToExchanges: true,
    });

    await expect(isItemExcluded(SHOP, {
      productId: "gid://shopify/Product/200",
      variantId: "gid://shopify/ProductVariant/202",
      variantTitle: "custom made: your specific measurements",
    }, "return")).resolves.toBe(true);
  });

  it("does not match a different title or a rule in another shop", async () => {
    state.rules.push({
      shop: "other.myshopify.com",
      targetType: "variant",
      targetId: "title:Custom Made: Your specific measurements",
      appliesToReturns: true,
      appliesToExchanges: true,
    });

    await expect(isItemExcluded(SHOP, { variantTitle: "Custom Made" }, "return")).resolves.toBe(false);
  });

  it("keeps product rules scoped to the selected product", async () => {
    state.rules.push({
      shop: SHOP,
      targetType: "product",
      targetId: "gid://shopify/Product/100",
      appliesToReturns: true,
      appliesToExchanges: true,
    });

    await expect(isItemExcluded(SHOP, {
      productId: "gid://shopify/Product/200",
      variantTitle: "Custom Made: Your specific measurements",
    }, "return")).resolves.toBe(false);
  });
});