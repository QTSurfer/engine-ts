import { describe, expect, it } from "vitest";
import { FeeRates, FeeTable, PoolState, PumpCurve, PumpSwapPool, SwapRules } from "../../../src/execution/emulator/amm";
import type { SwapQuote } from "../../../src/execution/emulator/amm";
import { ratio, scaleByPowerOfTen, parseDecimal, toBigIntExact, toPlainString, compare } from "../../../src/execution/emulator/amm/Decimal";
import { big, rows } from "./csv-resource";
import { expectClose, expectWithin } from "./assertions";
import { DEFAULT_NETWORK_FEE, DEFAULT_POOL_K, DEFAULT_TOTAL_SUPPLY, DEFAULT_VIRTUAL_QUOTE } from "./pump-swap-defaults";

/**
 * The model against 111 swaps read from mainnet (60 on a pump.fun bonding curve, 51 in a PumpSwap pool), in two
 * ways: given the pool's real reserves, the integer math gives the chain's answer to the lamport; given only the
 * swap's average price, the reserves rebuilt from it stay as close to the real ones as the measurements said they
 * would. The files are in `fixtures/real-swaps/`; they hold no wallet and no transaction signature.
 */

const SWAPS = rows("real-swaps/swaps.csv");
const CONSTANTS = new Map(rows("real-swaps/constants.csv").map((row) => [row.name, row.value]));
const INSTRUCTION = "instruction";
const SELL = "sell";
const BUY_EXACT_IN = "buyExactIn";
const BUY_EXACT_OUT = "buyExactOut";

function constant(name: string): bigint {
  const value = CONSTANTS.get(name);
  if (value === undefined) {
    throw new Error(`no constant ${name}`);
  }
  return BigInt(value);
}

function of(model: string): Record<string, string>[] {
  return SWAPS.filter((row) => row.model === model);
}

function count(swaps: Record<string, string>[], instruction: string): number {
  return swaps.filter((swap) => swap[INSTRUCTION] === instruction).length;
}

function paidFees(swap: Record<string, string>): FeeRates {
  return new FeeRates(big(swap, "lpBps"), big(swap, "protocolBps"), big(swap, "creatorBps"));
}

function stateBefore(swap: Record<string, string>): PoolState {
  return new PoolState({
    rules: swap.model === "curve" ? SwapRules.CURVE : SwapRules.POOL,
    quoteReserve: big(swap, "quoteReserve"),
    baseReserve: big(swap, "baseReserve"),
    realQuote: big(swap, "realQuote"),
    realBase: big(swap, "realBase"),
    fees: paidFees(swap),
  });
}

/** The swap as the instruction that made it asks the pool: what it fixes, tokens or spend. */
function replay(swap: Record<string, string>): SwapQuote {
  const state = stateBefore(swap);
  switch (swap[INSTRUCTION]) {
    case SELL:
      return state.sell(big(swap, "tokenRaw"));
    case BUY_EXACT_OUT:
      return state.buyExactOut(big(swap, "tokenRaw"));
    default:
      return state.buyExactIn(big(swap, "userLeg"));
  }
}

/** Price of a swap in SOL per whole token: the reserve leg over the tokens, at 6 decimals, to 34 digits. */
function averagePrice(swap: Record<string, string>): string {
  return toPlainString(ratio(big(swap, "reserveLeg"), big(swap, "tokenRaw") * 1000n));
}

function ceilFee(amount: bigint, bps: bigint): bigint {
  return (amount * bps + (FeeRates.BASIS_POINTS - 1n)) / FeeRates.BASIS_POINTS;
}

/** The element at the middle of the sorted values, the upper one when there are two. */
function median(values: number[]): number {
  return [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];
}

describe("the fixture", () => {
  it("holds the sixty curve swaps and the fifty-one pool swaps", () => {
    expect(SWAPS).toHaveLength(111);
    expect(of("curve")).toHaveLength(60);
    expect(of("pool")).toHaveLength(51);
    expect(Object.keys(SWAPS[0])).not.toContain("signature");
    expect(Object.keys(SWAPS[0])).not.toContain("wallet");
    expect(Object.keys(SWAPS[0])).not.toContain("user");
  });

  it("the curve swaps are forty-nine buys of tokens, three buys of spend and eight sells", () => {
    const curve = of("curve");
    const pool = of("pool");

    expect(count(curve, BUY_EXACT_OUT)).toBe(49);
    expect(count(curve, BUY_EXACT_IN)).toBe(3);
    expect(count(curve, SELL)).toBe(8);
    expect(count(pool, BUY_EXACT_IN)).toBe(29);
    expect(count(pool, SELL)).toBe(22);
  });
});

describe("given the real reserves, the chain's own answer", () => {
  it("every swap is reproduced exactly at raw units", () => {
    const wrong: string[] = [];
    for (const swap of SWAPS) {
      const quote = replay(swap);
      const leg = big(swap, "reserveLeg");
      const exact =
        quote.quoteBeforeFees === leg &&
        quote.quoteAmount === big(swap, "userLeg") &&
        quote.baseAmount === big(swap, "tokenRaw") &&
        quote.lpFee === ceilFee(leg, big(swap, "lpBps")) &&
        quote.protocolFee === ceilFee(leg, big(swap, "protocolBps")) &&
        quote.creatorFee === ceilFee(leg, big(swap, "creatorBps")) &&
        !quote.exceedsVault &&
        !quote.crossesCurveEnd;
      if (!exact) {
        wrong.push(`${swap.token} slot ${swap.slot} ${JSON.stringify(quote, (_key, value) => (typeof value === "bigint" ? value.toString() : value))}`);
      }
    }

    expect(SWAPS).toHaveLength(111);
    expect(wrong, "swaps the integer math does not reproduce to the lamport").toEqual([]);
  });

  it("the fee table gives the tier every pool swap paid", () => {
    const table = FeeTable.pumpSwapDefault();

    for (const swap of of("pool")) {
      expect(table.ratesAtLamports(big(swap, "marketCapLamports")), `slot ${swap.slot}`).toEqual(paidFees(swap));
    }
  });

  it("the curve charges the flat fee every curve swap paid", () => {
    const curve = PumpCurve.feeRates(PumpCurve.DEFAULT_FEE_BPS);

    for (const swap of of("curve")) {
      expect(curve).toEqual(paidFees(swap));
    }
  });

  it("the constants of the curve are the ones the model uses", () => {
    const curve = new PumpCurve(6, PumpCurve.feeRates(PumpCurve.DEFAULT_FEE_BPS));
    const initialQuote = constant("curveInitialVirtualQuoteLamports");
    const initialToken = constant("curveInitialVirtualTokenRaw");
    const realToken = constant("curveInitialRealTokenRaw");
    const virtualQuoteAtEnd = constant("curveVirtualQuoteAtCompletionLamports");

    // At the initial price the curve has sold nothing: its state is the program's initial state.
    const state = curve.stateAt(curve.initialPrice());
    expectWithin(state.quoteReserve, initialQuote, 1n);
    expectWithin(state.baseReserve, initialToken, 40_000n);
    expectWithin(state.realBase, realToken, 40_000n);

    // At the graduation price the tokens for sale are gone and the curve holds the quote it raised.
    const atEnd = curve.stateAt(curve.graduationPrice());
    expectWithin(atEnd.quoteReserve, virtualQuoteAtEnd, 1n);
    // The lamport the program drops when it floors the quote at the end is about a thousand raw units.
    expect(atEnd.realBase).toBeLessThan(2_000n);
    expectWithin(atEnd.realQuote, virtualQuoteAtEnd - initialQuote, 1n);
    // (virtual quote at the end / 10^9) / ((initial tokens - tokens for sale) / 10^6), to 34 digits
    const expected = ratio(virtualQuoteAtEnd * 1_000_000n, (initialToken - realToken) * 1_000_000_000n);
    expect(compare(parseDecimal(curve.graduationPrice()), expected)).toBe(0);
  });

  it("the handover constants are the defaults of the PumpSwap parameters", () => {
    const base = constant("handoverBaseRaw");
    const quote = constant("handoverEffectiveQuoteLamports");
    const k = constant("handoverKRaw");

    expect(base * quote).toBe(k);
    // The default constant, in whole tokens times SOL, is the handover constant in raw units.
    expect(toBigIntExact(scaleByPowerOfTen(parseDecimal(DEFAULT_POOL_K), 6 + 9))).toBe(k);
    // V is the constant over the supply, to the lamport.
    expect(toBigIntExact(scaleByPowerOfTen(parseDecimal(DEFAULT_VIRTUAL_QUOTE), 9))).toBe(k / constant("tokenTotalSupplyRaw"));
    expect(constant("networkFeeMedianPoolLamports")).toBe(toBigIntExact(scaleByPowerOfTen(parseDecimal(DEFAULT_NETWORK_FEE), 9)));
    expect(toBigIntExact(scaleByPowerOfTen(parseDecimal(DEFAULT_TOTAL_SUPPLY), 6))).toBe(constant("tokenTotalSupplyRaw"));
  });
});

describe("given only the price, the reserves measured on the chain", () => {
  it("the curve rebuilt from an average price misses the real reserve as measured", () => {
    const curve = new PumpCurve(6, PumpCurve.feeRates(PumpCurve.DEFAULT_FEE_BPS));
    const errors: number[] = [];
    for (const swap of of("curve")) {
      const rebuilt = curve.stateAt(averagePrice(swap));
      errors.push(Math.abs(Number(rebuilt.quoteReserve) / Number(big(swap, "quoteReserveAfter")) - 1));
    }

    // Measured on the chain: 0.1042 % median, 2.0719 % at most, over these 60 swaps.
    expect(errors).toHaveLength(60);
    expectClose(median(errors), 0.001042, 0.00002);
    expectClose(Math.max(...errors), 0.020719, 0.00002);
    expect(Math.max(...errors)).toBeLessThan(0.021);
  });

  it("the pool rebuilt from an average price misses the real reserve as measured", () => {
    const pool = new PumpSwapPool(6, DEFAULT_POOL_K, DEFAULT_VIRTUAL_QUOTE, DEFAULT_TOTAL_SUPPLY, FeeTable.pumpSwapDefault());
    const errors: number[] = [];
    for (const swap of of("pool")) {
      const rebuilt = pool.stateAt(averagePrice(swap));
      errors.push(Math.abs(Number(rebuilt.quoteReserve) / Number(big(swap, "quoteReserve")) - 1));
    }

    // Measured with the constant the curve hands over: 1.30 % on average and 20.6 % at most, the largest misses
    // being the two sells of 30 and 50 SOL, whose own impact is in their price.
    expect(errors).toHaveLength(51);
    expectClose(errors.reduce((sum, error) => sum + error, 0) / errors.length, 0.01304, 0.0005);
    expect(Math.max(...errors)).toBeLessThan(0.21);
  });
});
