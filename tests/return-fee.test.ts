import { describe, expect, it } from "vitest";
import { computeReturnFee } from "../app/services/return-fee";

describe("computeReturnFee", () => {
  it("is zero when no fee is configured", () => {
    expect(computeReturnFee({ returnFeeType: "none", returnFeeValue: 10 }, 200, 200)).toBe(0);
  });

  it("deducts a fixed fee ($200 item, $10 fee → $190 refund)", () => {
    const fee = computeReturnFee({ returnFeeType: "fixed", returnFeeValue: 10 }, 200, 200);
    expect(fee).toBe(10);
    expect(200 - fee).toBe(190);
  });

  it("takes a percentage of the total order value, not the returned items", () => {
    // 5% of a $200 order, returning one $100 item → $10 fee
    expect(computeReturnFee({ returnFeeType: "percent", returnFeeValue: 5 }, 200, 100)).toBe(10);
  });

  it("never exceeds the value being refunded", () => {
    expect(computeReturnFee({ returnFeeType: "fixed", returnFeeValue: 25 }, 200, 15)).toBe(15);
  });

  it("ignores negative or invalid values and unknown types", () => {
    expect(computeReturnFee({ returnFeeType: "fixed", returnFeeValue: -5 }, 200, 200)).toBe(0);
    expect(computeReturnFee({ returnFeeType: "bogus", returnFeeValue: 5 }, 200, 200)).toBe(0);
  });
});
