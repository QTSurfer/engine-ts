import { describe, expect, it } from "vitest";
import { FeeRates, PoolState, SwapRefusedError, SwapRules } from "../../../src/execution/emulator/amm";
import { big, rows } from "./csv-resource";

/**
 * The swap arithmetic against golden vectors: states and amounts, and what the arithmetic of the pump.fun and
 * PumpSwap programs gives for each. `PoolState` must give the same numbers at the last unit, refuse the same
 * swaps, and set the same flags. The columns are described in `fixtures/golden/README.md`.
 */

const RESOURCE = "golden/swap-math.csv";
const NONE = "none";
const LIMIT_VAULT = "INSUFFICIENT_LIQUIDITY";
const LIMIT_CURVE_END = "CURVE_END_CROSSED";

/** Runs one vector and returns what is wrong with the answer, or `null`. */
function check(row: Record<string, string>): string | null {
  const state = new PoolState({
    rules: row.model === "curve" ? SwapRules.CURVE : SwapRules.POOL,
    quoteReserve: big(row, "quoteReserve"),
    baseReserve: big(row, "baseReserve"),
    realQuote: big(row, "realQuote"),
    realBase: big(row, "realBase"),
    fees: new FeeRates(big(row, "lpBps"), big(row, "protocolBps"), big(row, "creatorBps")),
  });
  const input = big(row, "input");
  const op = row.op;
  const hard = row.hard;
  let quote;
  try {
    quote = op === "buyExactIn" ? state.buyExactIn(input) : op === "buyExactOut" ? state.buyExactOut(input) : state.sell(input);
  } catch (error) {
    if (!(error instanceof SwapRefusedError)) {
      throw error;
    }
    return error.reason === hard ? null : `refused as ${error.reason}`;
  }
  if (hard !== NONE) {
    return `priced, the vector is refused as ${hard}`;
  }
  const sell = op === "sell";
  const amountIn = sell ? quote.baseAmount : quote.quoteAmount;
  const amountOut = sell ? quote.quoteAmount : quote.baseAmount;
  const limit = row.limit;
  if (
    amountIn !== big(row, "amountIn") ||
    amountOut !== big(row, "amountOut") ||
    quote.quoteBeforeFees !== big(row, "quoteBeforeFees") ||
    quote.lpFee !== big(row, "lpFee") ||
    quote.protocolFee !== big(row, "protocolFee") ||
    quote.creatorFee !== big(row, "creatorFee")
  ) {
    return `numbers differ: ${JSON.stringify(quote, (_key, value) => (typeof value === "bigint" ? value.toString() : value))}`;
  }
  if (quote.side !== (sell ? "sell" : "buy")) {
    return `wrong side ${quote.side}`;
  }
  if (quote.exceedsVault !== (sell && limit === LIMIT_VAULT)) {
    return `vault flag ${quote.exceedsVault} against limit ${limit}`;
  }
  if (quote.crossesCurveEnd !== (limit === LIMIT_CURVE_END)) {
    return `curve end flag ${quote.crossesCurveEnd} against limit ${limit}`;
  }
  if (sell && quote.vault !== big(row, "realQuote")) {
    return `vault ${quote.vault}`;
  }
  return null;
}

describe("golden vectors of the swap arithmetic", () => {
  it("reproduces every vector exactly at raw units", () => {
    const vectors = rows(RESOURCE);
    const wrong: string[] = [];
    for (const vector of vectors) {
      const problem = check(vector);
      if (problem !== null) {
        wrong.push(`${problem} <- ${JSON.stringify(vector)}`);
      }
    }

    expect(vectors).toHaveLength(2850);
    expect(wrong, "vectors the arithmetic does not reproduce").toEqual([]);
  });

  it("covers every outcome of every operation on both pools", () => {
    const seen = new Map<string, number>();
    for (const vector of rows(RESOURCE)) {
      const outcome = vector.hard === NONE ? vector.limit : vector.hard;
      const key = `${vector.model} ${vector.op} ${outcome}`;
      seen.set(key, (seen.get(key) ?? 0) + 1);
    }

    expect([...seen.keys()]).toEqual(
      expect.arrayContaining([
        "curve buyExactIn none",
        "curve buyExactIn CURVE_END_CROSSED",
        "curve buyExactIn AMOUNT_TOO_SMALL",
        "curve buyExactOut none",
        "curve buyExactOut CURVE_END_CROSSED",
        "curve buyExactOut INSUFFICIENT_LIQUIDITY",
        "curve sell none",
        "curve sell INSUFFICIENT_LIQUIDITY",
        "curve sell AMOUNT_TOO_SMALL",
        "pool buyExactIn none",
        "pool buyExactIn AMOUNT_TOO_SMALL",
        "pool buyExactOut none",
        "pool buyExactOut INSUFFICIENT_LIQUIDITY",
        "pool buyExactOut OUT_OF_RANGE",
        "pool sell none",
        "pool sell INSUFFICIENT_LIQUIDITY",
        "pool sell AMOUNT_TOO_SMALL",
      ]),
    );
    for (const count of seen.values()) {
      expect(count).toBeGreaterThanOrEqual(1);
    }
  });
});
