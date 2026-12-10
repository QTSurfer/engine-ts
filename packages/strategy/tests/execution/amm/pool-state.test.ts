import { describe, expect, it } from "vitest";
import { FeeRates, PoolState, SwapRules } from "../../../src/execution/emulator/amm";
import { refusalOf } from "./assertions";

/**
 * The rounding rules of a swap, on states small enough to work out by hand: what each step rounds, which way, and
 * what a swap is flagged or refused for.
 */

const NO_FEES = new FeeRates(0n, 0n, 0n);
const FEES_120 = new FeeRates(20n, 5n, 95n);

function pool(quote: bigint, base: bigint, realQuote: bigint, fees: FeeRates): PoolState {
  return new PoolState({ rules: SwapRules.POOL, quoteReserve: quote, baseReserve: base, realQuote, realBase: base, fees });
}

function curve(quote: bigint, base: bigint, realQuote: bigint, realBase: bigint, fees: FeeRates): PoolState {
  return new PoolState({ rules: SwapRules.CURVE, quoteReserve: quote, baseReserve: base, realQuote, realBase, fees });
}

describe("what each step rounds", () => {
  it("a buy that fixes the spend swaps one lamport less than it credits", () => {
    const quote = pool(1000n, 1000n, 1000n, NO_FEES).buyExactIn(10n);

    // 9 lamports swap: floor(9 * 1000 / 1009) = 8. The reserve is credited with all 10.
    expect(quote.side).toBe("buy");
    expect(quote.baseAmount).toBe(8n);
    expect(quote.quoteAmount).toBe(10n);
    expect(quote.quoteBeforeFees).toBe(10n);
    expect(quote.fee()).toBe(0n);
  });

  it("a sell rounds down", () => {
    const quote = pool(1000n, 1000n, 1000n, NO_FEES).sell(10n);

    // floor(1000 * 10 / 1010) = 9
    expect(quote.side).toBe("sell");
    expect(quote.quoteAmount).toBe(9n);
    expect(quote.baseAmount).toBe(10n);
  });

  it("a pool rounds the cost of tokens up and a curve rounds it down then adds one", () => {
    // 500 tokens of 1000 cost exactly 1000 * 500 / 500 = 1000.
    expect(pool(1000n, 1000n, 1000n, NO_FEES).buyExactOut(500n).quoteAmount).toBe(1000n);
    expect(curve(1000n, 1000n, 1000n, 1000n, NO_FEES).buyExactOut(500n).quoteAmount).toBe(1001n);
    // 1 token of 1000: 1000 / 999 = 1.001, up to 2 in a pool, down to 1 and plus 1 on a curve.
    expect(pool(1000n, 1000n, 1000n, NO_FEES).buyExactOut(1n).quoteAmount).toBe(2n);
    expect(curve(1000n, 1000n, 1000n, 1000n, NO_FEES).buyExactOut(1n).quoteAmount).toBe(2n);
    // 3 tokens: 3000 / 997 = 3.009, up to 4 in a pool; down to 3 and plus 1 is also 4 on a curve.
    expect(pool(1000n, 1000n, 1000n, NO_FEES).buyExactOut(3n).quoteAmount).toBe(4n);
  });

  it("each share of the fee is rounded up on its own", () => {
    // The sell is worth 2000 * 1000 / 2000 = 1000 lamports. 20, 5 and 95 bps of that are 2, 0.5
    // and 9.5, which round to 2, 1 and 10: 13 in all, where 120 bps in one share would be 12.
    const quote = pool(2000n, 1000n, 2000n, FEES_120).sell(1000n);

    expect(quote.quoteBeforeFees).toBe(1000n);
    expect(quote.lpFee).toBe(2n);
    expect(quote.protocolFee).toBe(1n);
    expect(quote.creatorFee).toBe(10n);
    expect(quote.fee()).toBe(13n);
    expect(quote.quoteAmount).toBe(987n);
  });

  it("a buy that fixes the spend never spends more than the budget with its fees", () => {
    // 1,000,000 at 120 bps: the net amount 988,142 plus its fees is 1,000,002, so 2 come off it.
    const quote = pool(100_000_000n, 100_000_000n, 100_000_000n, FEES_120).buyExactIn(1_000_000n);

    expect(quote.quoteAmount).toBe(1_000_000n);
    expect(quote.quoteBeforeFees).toBe(988_140n);
    expect(quote.quoteBeforeFees + quote.fee()).toBe(1_000_000n);
  });

  it("a curve charges no liquidity providers on a token-fixed buy or a sell", () => {
    const state = curve(2000n, 1000n, 2000n, 1000n, new FeeRates(5n, 95n, 30n));

    expect(state.buyExactOut(100n).lpFee).toBe(0n);
    expect(state.sell(100n).lpFee).toBe(0n);
  });
});

describe("what is flagged", () => {
  it("a pool sell is flagged when it asks for more than the vault holds once the liquidity share is left out", () => {
    // The sell is worth 1000 and its liquidity share is 2: it needs a vault of 998.
    expect(pool(2000n, 1000n, 998n, FEES_120).sell(1000n).exceedsVault).toBe(false);
    const underfunded = pool(2000n, 1000n, 997n, FEES_120).sell(1000n);

    expect(underfunded.exceedsVault).toBe(true);
    expect(underfunded.vault).toBe(997n);
    expect(underfunded.quoteAmount).toBe(987n);
  });

  it("a curve sell is flagged when it asks for more than the curve holds", () => {
    expect(curve(2000n, 1000n, 1000n, 1000n, NO_FEES).sell(1000n).exceedsVault).toBe(false);
    expect(curve(2000n, 1000n, 999n, 1000n, NO_FEES).sell(1000n).exceedsVault).toBe(true);
  });

  it("a curve buy is flagged when it takes more tokens than the curve has left", () => {
    expect(curve(1000n, 1000n, 0n, 600n, NO_FEES).buyExactOut(600n).crossesCurveEnd).toBe(false);
    expect(curve(1000n, 1000n, 0n, 599n, NO_FEES).buyExactOut(600n).crossesCurveEnd).toBe(true);
    // 500 lamports into a 1000 / 1000 curve buy 332 tokens.
    expect(curve(1000n, 1000n, 0n, 332n, NO_FEES).buyExactIn(500n).crossesCurveEnd).toBe(false);
    expect(curve(1000n, 1000n, 0n, 331n, NO_FEES).buyExactIn(500n).crossesCurveEnd).toBe(true);
  });

  it("a pool buy is never flagged for the end of a curve", () => {
    expect(pool(1000n, 1000n, 1000n, NO_FEES).buyExactOut(900n).crossesCurveEnd).toBe(false);
  });
});

describe("what is refused", () => {
  it("a budget that buys nothing is refused", () => {
    // A net of 1 lamport swaps nothing, and 2 swap 1, which buys no whole unit of 1000 / 1000.
    expect(refusalOf(() => pool(1000n, 1000n, 1000n, NO_FEES).buyExactIn(1n))).toBe("AMOUNT_TOO_SMALL");
    expect(refusalOf(() => pool(1000n, 1000n, 1000n, NO_FEES).buyExactIn(2n))).toBe("AMOUNT_TOO_SMALL");
  });

  it("a sell that fetches no more than its fees is refused", () => {
    expect(refusalOf(() => pool(1000n, 1_000_000n, 1000n, FEES_120).sell(100n))).toBe("AMOUNT_TOO_SMALL");
  });

  it("tokens the pool does not hold are refused", () => {
    expect(refusalOf(() => pool(1000n, 1000n, 1000n, NO_FEES).buyExactOut(1000n))).toBe("INSUFFICIENT_LIQUIDITY");
    expect(refusalOf(() => curve(1000n, 1000n, 0n, 1000n, NO_FEES).buyExactOut(1001n))).toBe("INSUFFICIENT_LIQUIDITY");
  });

  it("an amount that does not fit 64 bits is refused", () => {
    const state = pool(9_223_372_036_854_775_807n / 2n, 1_000_000n, 1n, NO_FEES);

    expect(refusalOf(() => state.buyExactOut(999_999n))).toBe("OUT_OF_RANGE");
  });

  it("an amount above the largest 64-bit integer is refused, and the largest is not", () => {
    const state = pool(1000n, 1000n, 1000n, NO_FEES);

    expect(refusalOf(() => state.sell(9_223_372_036_854_775_808n))).toBe("OUT_OF_RANGE");
    expect(refusalOf(() => state.buyExactIn(1n << 70n))).toBe("OUT_OF_RANGE");
    expect(state.sell(9_223_372_036_854_775_807n).baseAmount).toBe(9_223_372_036_854_775_807n);
  });

  it("a price and fees that add up past 64 bits are refused", () => {
    // 2^62 of quote for one token, and two shares of 50 %: each amount fits, their sum is 2^63.
    const state = pool(1n << 62n, 2n, 1n, new FeeRates(5000n, 5000n, 0n));

    expect(refusalOf(() => state.buyExactOut(1n))).toBe("OUT_OF_RANGE");
    expect(pool(1n << 62n, 2n, 1n, new FeeRates(5000n, 4999n, 0n)).buyExactOut(1n).quoteAmount).toBe(
      (1n << 62n) + (1n << 61n) + ((1n << 62n) * 4999n + 9999n) / 10_000n,
    );
  });
});

describe("what cannot be built", () => {
  it("a state needs reserves and non-negative holdings", () => {
    expect(() => pool(0n, 1n, 0n, NO_FEES)).toThrow(RangeError);
    expect(() => pool(1n, 0n, 0n, NO_FEES)).toThrow(RangeError);
    expect(() => pool(1n, 1n, -1n, NO_FEES)).toThrow(RangeError);
    expect(() => curve(1n, 1n, 0n, -1n, NO_FEES)).toThrow(RangeError);
    expect(
      () => new PoolState({ rules: null as unknown as SwapRules, quoteReserve: 1n, baseReserve: 1n, realQuote: 0n, realBase: 0n, fees: NO_FEES }),
    ).toThrow(TypeError);
    expect(
      () => new PoolState({ rules: SwapRules.POOL, quoteReserve: 1n, baseReserve: 1n, realQuote: 0n, realBase: 0n, fees: null as unknown as FeeRates }),
    ).toThrow(TypeError);
  });

  it("a state holds integers that fit 64 bits", () => {
    expect(() => pool(1n << 63n, 1n, 0n, NO_FEES)).toThrow(RangeError);
    expect(() => pool(1n, 1n, 1n << 63n, NO_FEES)).toThrow(RangeError);
    expect(() => pool(1 as unknown as bigint, 1n, 0n, NO_FEES)).toThrow(TypeError);
    expect(pool((1n << 63n) - 1n, 1n, 0n, NO_FEES).quoteReserve).toBe((1n << 63n) - 1n);
  });

  it("a state does not change, and withFees gives another", () => {
    const state = pool(1000n, 1000n, 1000n, NO_FEES);
    const other = state.withFees(FEES_120);

    expect(Object.isFrozen(state)).toBe(true);
    expect(other.fees).toEqual(FEES_120);
    expect(other).toEqual(pool(1000n, 1000n, 1000n, FEES_120));
    expect(state.fees).toEqual(NO_FEES);
    expect(() => state.withFees(null as unknown as FeeRates)).toThrow(TypeError);
  });

  it("an amount must be above zero", () => {
    const state = pool(1000n, 1000n, 1000n, NO_FEES);

    expect(() => state.buyExactIn(0n)).toThrow(RangeError);
    expect(() => state.buyExactOut(-1n)).toThrow(RangeError);
    expect(() => state.sell(0n)).toThrow(RangeError);
    expect(() => state.sell(1 as unknown as bigint)).toThrow(TypeError);
  });

  it("fee shares cannot be negative", () => {
    expect(() => new FeeRates(-1n, 0n, 0n)).toThrow(RangeError);
    expect(() => new FeeRates(1 as unknown as bigint, 0n, 0n)).toThrow(TypeError);
    expect(new FeeRates(2n, 93n, 30n).totalBps()).toBe(125n);
    expect(FeeRates.ofTotal(125n)).toEqual(new FeeRates(0n, 125n, 0n));
    expect(() => FeeRates.ofTotal(-1n)).toThrow(RangeError);
  });

  it("the total of the shares must fit 64 bits", () => {
    const half = 1n << 62n;

    expect(() => new FeeRates(half, half, 0n).totalBps()).toThrow(RangeError);
    expect(new FeeRates(half, half - 1n, 0n).totalBps()).toBe((1n << 63n) - 1n);
  });

  it("the average price is the quote that moved over the tokens that moved", () => {
    // 10 lamports for 8 raw units, at 6 decimals: 10e-9 SOL over 8e-6 tokens = 1.25e-3 SOL.
    const quote = pool(1000n, 1000n, 1000n, NO_FEES).buyExactIn(10n);

    expect(quote.averagePrice(6)).toBe("0.00125");
  });
});
