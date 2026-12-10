import { describe, expect, it } from "vitest";
import { ConstantProductPool, FeeRates, SwapRules } from "../../../src/execution/emulator/amm";
import { expectClose, expectWithin } from "./assertions";

/**
 * A generic constant-product pool rebuilt from a price: the two reserves given fix the constant, every reserve is
 * real, and one flat fee is charged.
 */

/** 1,000 SOL against a million tokens: a price of 0.001 SOL. */
const POOL = new ConstantProductPool(6, "1000000", "1000", 0n);

const SPOT = "0.001";

describe("a constant-product pool rebuilt from a price", () => {
  it("at the price of its own reserves the pool holds them", () => {
    const state = POOL.stateAt(SPOT);

    expect(state.rules).toBe(SwapRules.POOL);
    expect(state.quoteReserve).toBe(1_000_000_000_000n);
    expect(state.baseReserve).toBe(1_000_000_000_000n);
    expect(state.realQuote).toBe(state.quoteReserve);
  });

  it("only the product of the reserves matters", () => {
    // 10 SOL against a hundred million tokens has the same constant, 1e9.
    const other = new ConstantProductPool(6, "100000000", "10", 0n);

    expect(other.stateAt("0.0002")).toEqual(POOL.stateAt("0.0002"));
  });

  it("the reserves keep the constant at every price", () => {
    const k = 1_000_000_000_000n * 1_000_000_000_000n;

    for (const text of ["1e-6", "0.0005", "0.001", "0.07", "4"]) {
      const state = POOL.stateAt(text);
      const product = state.quoteReserve * state.baseReserve;

      // the product is within 1e-8 of k
      const distance = product > k ? product - k : k - product;
      expect(distance * 100_000_000n <= k, `k at ${text}`).toBe(true);
    }
  });

  it("a buy of ten SOL moves the price as x times y equals k says", () => {
    // 10 of 1,000 SOL in: the tokens out are 1e6 * 10 / 1,010 = 9,900.99.
    const quote = POOL.stateAt(SPOT).buyExactIn(10_000_000_000n);

    expectWithin(quote.baseAmount, 9_900_990_099n, 10n);
    expect(quote.fee()).toBe(0n);
    expectClose(Number(quote.averagePrice(6)), 0.00101, 1e-8);
  });

  it("a sell of ninety-nine percent of the tokens is never limited by the vault", () => {
    const state = POOL.stateAt(SPOT);

    const quote = state.sell((state.baseReserve / 100n) * 99n);

    expect(quote.exceedsVault).toBe(false);
    expect(quote.crossesCurveEnd).toBe(false);
    expect(quote.quoteAmount).toBeLessThan(state.quoteReserve);
  });

  it("the flat fee is one share and the pool says its rate", () => {
    const fee30 = new ConstantProductPool(6, "1000000", "1000", 30n);

    expect(fee30.stateAt(SPOT).fees).toEqual(new FeeRates(0n, 30n, 0n));
    expect(fee30.feeRateAt(SPOT)).toBe(0.003);
    expect(POOL.feeRateAt(SPOT)).toBe(0);
    const quote = fee30.stateAt(SPOT).sell(1_000_000_000n);
    expect(quote.fee()).toBe((quote.quoteBeforeFees * 30n + 9_999n) / 10_000n);
  });

  it("the parameters are checked", () => {
    expect(() => new ConstantProductPool(10, "1", "1", 0n)).toThrow(RangeError);
    expect(() => new ConstantProductPool(6, "1", "1", -1n)).toThrow(RangeError);
    expect(() => new ConstantProductPool(6, "1", "1", 10_001n)).toThrow(RangeError);
    expect(() => new ConstantProductPool(6, "0", "1", 0n)).toThrow(RangeError);
    expect(() => new ConstantProductPool(6, "1", "1e-10", 0n)).toThrow(RangeError);
    expect(() => new ConstantProductPool(6, null as unknown as string, "1", 0n)).toThrow(TypeError);
    expect(new ConstantProductPool(6, "1", "1", 10_000n).feeRateAt(SPOT)).toBe(1);
    expect(POOL.baseDecimals).toBe(6);
  });

  it("a sale is priced on the pool the price rebuilds", () => {
    const pool = new ConstantProductPool(6, "1000000", "1000", 0n);

    expect(pool.stateForSale("1e-3", 1_000_000n)).toEqual(pool.stateAt("1e-3"));
  });

  it("the constant is in whole units and the pool has no floor price", () => {
    // 1,000 SOL times a million tokens.
    expect(POOL.constant).toBe(1_000_000_000);
    expect(POOL.floorPrice).toBe(0);
  });
});
