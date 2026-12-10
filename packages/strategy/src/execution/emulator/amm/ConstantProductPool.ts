import type { AmmPool } from "./AmmPool";
import type { DecimalInput } from "./Decimal";
import { FeeRates } from "./FeeRates";
import { PoolState } from "./PoolState";
import { SwapRules } from "./SwapRules";
import { baseRaw, quoteRaw, rawPrice, requireDecimals, requirePrice, reservesAt, wholeConstant } from "./Units";

/**
 * A generic constant-product pool, `quoteReserve * baseReserve = k`, rebuilt from a price.
 *
 * The two reserves given fix `k`, and only their product is used: whatever price the pool is asked about, it has
 * the reserves that price implies, `sqrt(k * price)` of quote and `sqrt(k / price)` of tokens, with the price in
 * lamports per raw token unit. All of the reserves are real, and the pool charges one flat fee, whose share is not
 * a liquidity provider's (so a sell is never limited by the vault, which holds the whole quote reserve).
 */
export class ConstantProductPool implements AmmPool {
  readonly baseDecimals: number;
  readonly constant: number;

  /** A pool of this kind has no lowest price. */
  readonly floorPrice = 0;

  private readonly fees: FeeRates;
  private readonly k: bigint;

  /**
   * A pool whose reserves multiply to the given product.
   *
   * @param baseDecimals the token's decimals, from 0 to 9
   * @param baseReserve the token reserve, in whole tokens, above 0, as decimal text
   * @param quoteReserve the quote reserve, in whole units of the quote asset (SOL), above 0, as decimal text
   * @param feeBps the flat fee in basis points, from 0 to 10,000
   * @throws TypeError if an argument is missing or of the wrong type
   * @throws RangeError if the decimals or the fee are out of range, or a reserve is not above 0 in raw units
   */
  constructor(baseDecimals: number, baseReserve: string, quoteReserve: string, feeBps: bigint) {
    requireDecimals(baseDecimals);
    if (typeof feeBps !== "bigint") {
      throw new TypeError("feeBps: must be a bigint");
    }
    if (feeBps < 0n || feeBps > FeeRates.BASIS_POINTS) {
      throw new RangeError(`feeBps: from 0 to 10000, was ${feeBps}`);
    }
    const base = baseRaw(baseReserve, baseDecimals);
    const quote = quoteRaw(quoteReserve);
    if (base <= 0n || quote <= 0n) {
      throw new RangeError("the reserves must hold at least one raw unit each");
    }
    this.baseDecimals = baseDecimals;
    this.fees = FeeRates.ofTotal(feeBps);
    this.k = base * quote;
    this.constant = wholeConstant(this.k, baseDecimals);
    Object.freeze(this);
  }

  stateAt(price: DecimalInput): PoolState {
    const reserves = reservesAt(this.k, rawPrice(requirePrice(price), this.baseDecimals));
    return new PoolState({
      rules: SwapRules.POOL,
      quoteReserve: reserves.quote,
      baseReserve: reserves.base,
      realQuote: reserves.quote,
      realBase: reserves.base,
      fees: this.fees,
    });
  }

  stateForSale(price: DecimalInput, _rawTokens: bigint): PoolState {
    return this.stateAt(price);
  }

  feeRateAt(_price: DecimalInput | null | undefined): number {
    return Number(this.fees.totalBps()) / Number(FeeRates.BASIS_POINTS);
  }
}
