import { FeeRates } from "./FeeRates";
import { INT64_MAX, requireInt64 } from "./Int64";
import type { SwapQuote } from "./SwapQuote";
import { SwapRefusedError } from "./SwapRefusedError";
import { SwapRules } from "./SwapRules";
import {
  curveBuyExactIn,
  curveBuyExactOut,
  curveSell,
  poolBuyExactIn,
  poolBuyExactOut,
  poolSell,
} from "./SwapMath";

/** What a {@link PoolState} holds; see there for each field. */
export interface PoolStateInit {
  readonly rules: SwapRules;
  readonly quoteReserve: bigint;
  readonly baseReserve: bigint;
  readonly realQuote: bigint;
  readonly realBase: bigint;
  readonly fees: FeeRates;
}

/**
 * A pool as a swap sees it, at the integer units the chain uses: the reserves the price follows, what the pool
 * really holds, and the fees of the swap. It is a plain value, so the same state and the same amount always give
 * the same {@link SwapQuote}.
 *
 * The reserves the price follows need not be what the pool holds. A bonding curve prices on virtual reserves, and
 * a PumpSwap pool prices on its quote vault plus a virtual amount; a sell is limited by what is really held, and a
 * buy on a curve by the tokens the curve has left.
 */
export class PoolState {
  /** Whose arithmetic prices a swap. */
  readonly rules: SwapRules;

  /** The quote reserve the price follows, in lamports; above 0. */
  readonly quoteReserve: bigint;

  /** The token reserve the price follows, in raw token units; above 0. */
  readonly baseReserve: bigint;

  /** The quote the pool really holds, in lamports; the most a sell can take. */
  readonly realQuote: bigint;

  /** The tokens a {@link SwapRules.CURVE} has left to sell; not used by {@link SwapRules.POOL}. */
  readonly realBase: bigint;

  /** The fee rates of the swap. */
  readonly fees: FeeRates;

  /**
   * Checks the state.
   *
   * @throws TypeError if the rules or the fees are missing, or an amount is not a `bigint`
   * @throws RangeError if a reserve is not above 0, a real amount is negative, or an amount does not fit 64 bits
   */
  constructor(init: PoolStateInit) {
    if (init.rules !== SwapRules.CURVE && init.rules !== SwapRules.POOL) {
      throw new TypeError("rules: must be SwapRules.CURVE or SwapRules.POOL");
    }
    if (!(init.fees instanceof FeeRates)) {
      throw new TypeError("fees: must be a FeeRates");
    }
    requireInt64(init.quoteReserve, "quoteReserve");
    requireInt64(init.baseReserve, "baseReserve");
    requireInt64(init.realQuote, "realQuote");
    requireInt64(init.realBase, "realBase");
    if (init.quoteReserve <= 0n || init.baseReserve <= 0n) {
      throw new RangeError("the reserves must be above 0");
    }
    if (init.realQuote < 0n || init.realBase < 0n) {
      throw new RangeError("what the pool holds cannot be negative");
    }
    this.rules = init.rules;
    this.quoteReserve = init.quoteReserve;
    this.baseReserve = init.baseReserve;
    this.realQuote = init.realQuote;
    this.realBase = init.realBase;
    this.fees = init.fees;
    Object.freeze(this);
  }

  /**
   * The same pool with other fees: for a swap whose fees are charged outside the pool's arithmetic, as the engine
   * charges them on top of what moves against the reserves.
   *
   * @param other the fee rates of the swap
   * @returns a state that differs only in its fees
   * @throws TypeError if the fees are missing
   */
  withFees(other: FeeRates): PoolState {
    return new PoolState({
      rules: this.rules,
      quoteReserve: this.quoteReserve,
      baseReserve: this.baseReserve,
      realQuote: this.realQuote,
      realBase: this.realBase,
      fees: other,
    });
  }

  /**
   * A buy that spends a given amount of quote, fees included.
   *
   * @param quoteBudget the lamports to spend, above 0
   * @returns the quote, with the tokens the budget buys
   * @throws RangeError if the budget is not above 0
   * @throws SwapRefusedError if the budget buys nothing, or a number does not fit 64 bits
   */
  buyExactIn(quoteBudget: bigint): SwapQuote {
    requireAmount(quoteBudget, "quoteBudget");
    return this.rules === SwapRules.CURVE
      ? curveBuyExactIn(this.quoteReserve, this.baseReserve, this.realBase, this.fees, quoteBudget)
      : poolBuyExactIn(this.quoteReserve, this.baseReserve, this.fees, quoteBudget);
  }

  /**
   * A buy of an exact number of tokens, as pump.fun's `buy` instruction does.
   *
   * @param baseAmount the raw token units to receive, above 0
   * @returns the quote, with the lamports the tokens cost
   * @throws RangeError if the amount is not above 0
   * @throws SwapRefusedError if the pool does not hold that many tokens, or a number does not fit 64 bits
   */
  buyExactOut(baseAmount: bigint): SwapQuote {
    requireAmount(baseAmount, "baseAmount");
    return this.rules === SwapRules.CURVE
      ? curveBuyExactOut(this.quoteReserve, this.baseReserve, this.realBase, this.fees, baseAmount)
      : poolBuyExactOut(this.quoteReserve, this.baseReserve, this.fees, baseAmount);
  }

  /**
   * A sell of an exact number of tokens.
   *
   * @param baseAmount the raw token units to sell, above 0
   * @returns the quote, with the lamports the tokens fetch, flagged if the pool does not hold them
   * @throws RangeError if the amount is not above 0
   * @throws SwapRefusedError if the tokens fetch no more than the fees, or a number does not fit 64 bits
   */
  sell(baseAmount: bigint): SwapQuote {
    requireAmount(baseAmount, "baseAmount");
    return this.rules === SwapRules.CURVE
      ? curveSell(this.quoteReserve, this.baseReserve, this.realQuote, this.fees, baseAmount)
      : poolSell(this.quoteReserve, this.baseReserve, this.realQuote, this.fees, baseAmount);
  }
}

/**
 * An amount of a swap must be a `bigint` above 0. One that is above the largest 64-bit amount is a swap no chain
 * could take, and is refused like any other number that does not fit.
 */
function requireAmount(amount: bigint, name: string): void {
  if (typeof amount !== "bigint") {
    throw new TypeError(`${name}: must be a bigint`);
  }
  if (amount <= 0n) {
    throw new RangeError(`${name}: must be above 0`);
  }
  if (amount > INT64_MAX) {
    throw new SwapRefusedError("OUT_OF_RANGE", `${name}: does not fit 64 bits`);
  }
}
