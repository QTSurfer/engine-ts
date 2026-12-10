import { describe, expect, it } from "vitest";
import { FeeRates, PumpCurve, SwapRefusedError, SwapRules } from "../../../src/execution/emulator/amm";
import type { PoolState } from "../../../src/execution/emulator/amm";
import { compare, multiply, parseDecimal, toPlainString } from "../../../src/execution/emulator/amm/Decimal";
import { expectClose } from "./assertions";

/**
 * A pump.fun bonding curve rebuilt from a price: its virtual reserves keep the program's constant, what it really
 * holds follows from them, and it ends at the graduation price.
 */

const K = 1_073_000_000_000_000n * 30_000_000_000n;
const CURVE = new PumpCurve(6, PumpCurve.feeRates(125n));

/** The text of a price times a factor, exactly. */
function times(price: string, factor: string): string {
  return toPlainString(multiply(parseDecimal(price), parseDecimal(factor)));
}

describe("a bonding curve rebuilt from a price", () => {
  it("the initial price is the price of the program's initial reserves", () => {
    // 30 SOL over 1.073 billion tokens.
    expectClose(Number(CURVE.initialPrice()), 2.7958993476e-8, 1e-18);

    const state = CURVE.stateAt(CURVE.initialPrice());

    expect(state.rules).toBe(SwapRules.CURVE);
    expect(state.quoteReserve).toBe(30_000_000_000n);
    expect(state.baseReserve).toBe(1_073_000_000_000_000n);
    expect(state.realQuote).toBe(0n);
    expect(state.realBase).toBe(793_100_000_000_000n);
  });

  it("the virtual reserves keep the program's constant at every price", () => {
    for (const text of ["3e-8", "1e-7", "2.5e-7", "4e-7"]) {
      const state = CURVE.stateAt(text);
      const product = state.quoteReserve * state.baseReserve;

      // the product is within 1e-8 of k
      const distance = product > K ? product - K : K - product;
      expect(distance * 100_000_000n <= K, `k at ${text}`).toBe(true);
    }
  });

  it("the reserves follow the price in their own units", () => {
    // price = virtual quote over virtual tokens, in lamports per raw unit: SOL per token / 1000.
    const state = CURVE.stateAt("1e-7");

    expectClose(Number(state.quoteReserve) / Number(state.baseReserve), 1e-4, 1e-9);
  });

  it("a higher price has raised more and has fewer tokens left", () => {
    const low = CURVE.stateAt("5e-8");
    const high = CURVE.stateAt("2e-7");

    expect(high.realQuote).toBeGreaterThan(low.realQuote);
    expect(high.realBase).toBeLessThan(low.realBase);
    expect(high.quoteReserve).toBeGreaterThan(low.quoteReserve);
  });

  it("what the curve holds is what it raised above the initial virtual quote", () => {
    const state = CURVE.stateAt("2e-7");

    expect(state.realQuote).toBe(state.quoteReserve - 30_000_000_000n);
    expect(state.realBase).toBe(state.baseReserve - 279_900_000_000_000n);
  });

  it("the curve ends at the graduation price", () => {
    // 115.005359056 SOL of virtual quote over the 279.9 million tokens that stay on the curve: a
    // market cap of about 410.9 SOL on a supply of a billion.
    expectClose(Number(CURVE.graduationPrice()), 4.1088017e-7, 1e-14);
    expect(compare(parseDecimal(CURVE.graduationPrice()), parseDecimal(CURVE.initialPrice()))).toBe(1);

    const before = CURVE.stateAt(times(CURVE.graduationPrice(), "0.99"));
    const beyond = CURVE.stateAt(times(CURVE.graduationPrice(), "1.01"));

    expect(before.realBase).toBeGreaterThan(0n);
    expect(beyond.realBase).toBe(0n);
  });

  it("a price beyond the graduation price has no tokens left to buy", () => {
    const beyond = CURVE.stateAt(times(CURVE.graduationPrice(), "1.05"));

    expect(beyond.buyExactIn(1_000_000_000n).crossesCurveEnd).toBe(true);
    expect(beyond.buyExactOut(1_000_000n).crossesCurveEnd).toBe(true);
  });

  it("a price below the initial price holds no quote, so every sell is flagged", () => {
    const below = CURVE.stateAt("1e-8");

    expect(below.realQuote).toBe(0n);
    expect(below.sell(1_000_000_000n).exceedsVault).toBe(true);
  });

  it("the average price of an order matches the curve's own formula", () => {
    const spot = "5e-8";
    const state = CURVE.stateAt(spot);
    const tokens = 1_000_000_000_000n; // one million tokens at 6 decimals
    const virtualTokens = Number(state.baseReserve);

    // Buying t of v virtual tokens costs q * t / (v - t), so it averages p / (1 - t / v);
    // selling t averages p / (1 + t / v).
    const buy = Number(state.buyExactOut(tokens).averagePrice(6)) / Number(spot);
    const sell = Number(state.sell(tokens).averagePrice(6)) / Number(spot);

    expectClose(buy, 1 / (1 - Number(tokens) / virtualTokens), 1e-6);
    expectClose(sell, 1 / (1 + Number(tokens) / virtualTokens), 1e-6);
  });

  it("the curve charges one flat fee and the program's own total keeps its shares", () => {
    expect(CURVE.stateAt("1e-7").fees).toEqual(new FeeRates(0n, 95n, 30n));
    expect(CURVE.feeRateAt("1e-7")).toBe(0.0125);
    expect(CURVE.feeRateAt(null)).toBe(0.0125);
    expect(PumpCurve.feeRates(100n)).toEqual(new FeeRates(0n, 100n, 0n));
    expect(PumpCurve.feeRates(0n)).toEqual(new FeeRates(0n, 0n, 0n));
    expect(new PumpCurve(6, PumpCurve.feeRates(30n)).feeRateAt("1e-7")).toBe(0.003);
  });

  it("more decimals scale the token reserves and leave the price alone", () => {
    const nine = new PumpCurve(9, PumpCurve.feeRates(125n));

    const state = nine.stateAt(nine.initialPrice());

    expect(state.quoteReserve).toBe(30_000_000_000n);
    expect(state.baseReserve).toBe(1_073_000_000_000_000_000n);
    expect(compare(parseDecimal(nine.initialPrice()), parseDecimal(CURVE.initialPrice()))).toBe(0);
    expectClose(Number(nine.graduationPrice()), Number(CURVE.graduationPrice()), 1e-15);
  });

  it("a price that cannot be held is refused and one that is not a price is an error", () => {
    expect(() => CURVE.stateAt("1e-30")).toThrow(SwapRefusedError);
    expect(() => CURVE.stateAt("1e30")).toThrow(SwapRefusedError);
    expect(() => CURVE.stateAt("0")).toThrow(RangeError);
    expect(() => CURVE.stateAt(0)).toThrow(RangeError);
    expect(() => CURVE.stateAt(-1e-7)).toThrow(RangeError);
    expect(() => CURVE.stateAt(null as unknown as string)).toThrow(RangeError);
    expect(() => CURVE.stateAt("abc")).toThrow(RangeError);
    expect(() => CURVE.stateAt(Number.NaN)).toThrow(RangeError);
  });

  it("the decimals are checked", () => {
    expect(() => new PumpCurve(-1, PumpCurve.feeRates(125n))).toThrow(RangeError);
    expect(() => new PumpCurve(10, PumpCurve.feeRates(125n))).toThrow(RangeError);
    expect(() => new PumpCurve(6.5, PumpCurve.feeRates(125n))).toThrow(RangeError);
    expect(() => new PumpCurve(6, null as unknown as FeeRates)).toThrow(TypeError);
    expect(CURVE.baseDecimals).toBe(6);
  });

  it("a price may be a number or its text", () => {
    expect(CURVE.stateAt(1e-7)).toEqual(CURVE.stateAt("1e-7"));
    expect(CURVE.stateAt(1.5e-7)).toEqual(CURVE.stateAt("0.00000015"));
  });

  it("the constant and the floor price are the curve's own", () => {
    // 1.073e9 tokens times 30 SOL.
    expect(CURVE.constant).toBe(32_190_000_000);
    expect(CURVE.floorPrice).toBe(Number(CURVE.initialPrice()));
  });
});

describe("a sale is priced on a curve that has sold the tokens held", () => {
  it("a sale below what the curve has sold is lifted to the lowest curve that holds the tokens", () => {
    const held = 250_000_000_000n;

    const lowest = CURVE.stateForSale("1e-12", held);

    const virtualToken = 1_073_000_000_000_000n - held;
    const virtualQuote = (K + virtualToken - 1n) / virtualToken;
    expect(lowest.rules).toBe(SwapRules.CURVE);
    // Exactly the tokens held have been sold, and the quote is rounded up as the program leaves it.
    expect(lowest.baseReserve).toBe(virtualToken);
    expect(lowest.quoteReserve).toBe(virtualQuote);
    expect(lowest.realBase).toBe(793_100_000_000_000n - held);
    expect(lowest.realQuote).toBe(virtualQuote - 30_000_000_000n);
    expect(lowest.quoteReserve * lowest.baseReserve).toBeGreaterThanOrEqual(K);
    // The sale fills, and pays all but at most a lamport of what the curve really holds.
    const sale = lowest.sell(held);
    expect(sale.exceedsVault).toBe(false);
    expect(sale.quoteBeforeFees).toBeGreaterThanOrEqual(lowest.realQuote - 1n);
    expect(sale.quoteBeforeFees).toBeLessThanOrEqual(lowest.realQuote);
  });

  it("a sale of the tokens the rebuilt curve has sold is not moved", () => {
    // At 2e-7 the curve has sold about 670 million tokens: 1000 are held, so nothing is lifted.
    expect(CURVE.stateForSale("2e-7", 1_000_000_000n)).toEqual(CURVE.stateAt("2e-7"));
    // At exactly as many as are held, the rebuilt curve already holds them.
    const rebuilt: PoolState = CURVE.stateAt("2e-7");
    const sold = 1_073_000_000_000_000n - rebuilt.baseReserve;
    expect(CURVE.stateForSale("2e-7", sold)).toEqual(rebuilt);
  });

  it("a sale of more tokens than the curve ever sells stays on the rebuilt curve and asks for more than it holds", () => {
    const tooMany = 800_000_000_000_000n;

    const state = CURVE.stateForSale("3e-7", tooMany);

    expect(state).toEqual(CURVE.stateAt("3e-7"));
    expect(state.sell(tooMany).exceedsVault).toBe(true);
  });

  it("every price under the lowest curve that holds the tokens gives that same curve for a sale", () => {
    const sale = CURVE.stateForSale("1e-12", 5_000_000_000n);

    expect(CURVE.stateForSale("1e-9", 5_000_000_000n)).toEqual(sale);
    expect(CURVE.stateForSale(CURVE.initialPrice(), 5_000_000_000n)).toEqual(sale);
  });
});
