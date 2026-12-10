import type { AmmPool } from "./AmmPool";
import { ratio, toNumber, toPlainString } from "./Decimal";
import type { Decimal, DecimalInput } from "./Decimal";
import { FeeRates } from "./FeeRates";
import { longValueExact, max } from "./Int64";
import { PoolState } from "./PoolState";
import { SwapQuote } from "./SwapQuote";
import { SwapRules } from "./SwapRules";
import { baseRaw, quoteRaw, rawPrice, requireDecimals, requirePrice, reservesAt, wholeConstant } from "./Units";

/** The curve's initial virtual token reserve, in whole tokens. */
const INITIAL_VIRTUAL_TOKENS = "1073000000";

/** The curve's initial virtual quote reserve, in SOL. */
const INITIAL_VIRTUAL_QUOTE = "30";

/** The tokens the curve sells before it ends, in whole tokens. */
const INITIAL_REAL_TOKENS = "793100000";

const PROTOCOL_BPS = 95n;
const CREATOR_BPS = 30n;

/**
 * pump.fun's bonding curve, rebuilt from a price.
 *
 * The curve prices on virtual reserves whose product never changes: `virtualQuote * virtualToken = k`, with `k` the
 * program's initial virtual reserves, 1.073 billion tokens and 30 SOL. So a price fixes the state:
 * `virtualQuote = sqrt(k * price)` and `virtualToken = sqrt(k / price)`, with the price in lamports per raw token
 * unit. What the curve really holds follows from them: its quote is the virtual quote less the initial 30 SOL, and
 * the tokens it has left to sell are the virtual tokens less the 279.9 million that were never for sale.
 *
 * The curve ends when the tokens left to sell run out, at {@link PumpCurve.graduationPrice}; a buy that takes more
 * than is left is flagged in its {@link SwapQuote}, and a price beyond it has no tokens left at all. The curve
 * charges one flat fee, 125 bps, as 95 for the protocol and 30 for the creator.
 */
export class PumpCurve implements AmmPool {
  /** The curve's flat fee in basis points: 95 for the protocol and 30 for the creator. */
  static readonly DEFAULT_FEE_BPS = 125n;

  readonly baseDecimals: number;
  readonly constant: number;
  readonly floorPrice: number;

  private readonly fees: FeeRates;
  private readonly k: bigint;
  private readonly initialVirtualQuote: bigint;
  private readonly initialVirtualToken: bigint;
  private readonly virtualTokenAtEnd: bigint;

  /**
   * A curve for a token of the given decimals.
   *
   * @param baseDecimals the token's decimals, from 0 to 9; pump.fun's are 6
   * @param fees the fee rates of every swap, see {@link PumpCurve.feeRates}
   * @throws TypeError if `fees` is missing
   * @throws RangeError if the decimals are outside 0 to 9
   */
  constructor(baseDecimals: number, fees: FeeRates) {
    requireDecimals(baseDecimals);
    if (!(fees instanceof FeeRates)) {
      throw new TypeError("fees: must be a FeeRates");
    }
    this.baseDecimals = baseDecimals;
    this.fees = fees;
    const initialToken = baseRaw(INITIAL_VIRTUAL_TOKENS, baseDecimals);
    const initialRealToken = baseRaw(INITIAL_REAL_TOKENS, baseDecimals);
    this.initialVirtualQuote = longValueExact(quoteRaw(INITIAL_VIRTUAL_QUOTE));
    this.initialVirtualToken = longValueExact(initialToken);
    this.k = initialToken * this.initialVirtualQuote;
    this.constant = wholeConstant(this.k, baseDecimals);
    this.virtualTokenAtEnd = longValueExact(initialToken - initialRealToken);
    this.floorPrice = toNumber(this.initialPriceDecimal());
    Object.freeze(this);
  }

  /**
   * The fee rates of a curve that charges a total in basis points.
   *
   * The program's own 125 bps keeps its split, 95 and 30; any other total goes in one share, which differs from a
   * split of the same total by at most a lamport.
   *
   * @param totalBps the total, in basis points, not negative
   * @returns the rates
   * @throws RangeError if the total is negative
   */
  static feeRates(totalBps: bigint): FeeRates {
    return totalBps === PumpCurve.DEFAULT_FEE_BPS
      ? new FeeRates(0n, PROTOCOL_BPS, CREATOR_BPS)
      : FeeRates.ofTotal(totalBps);
  }

  stateAt(price: DecimalInput): PoolState {
    const reserves = reservesAt(this.k, rawPrice(requirePrice(price), this.baseDecimals));
    return this.stateOf(reserves.quote, reserves.base);
  }

  /**
   * The curve a sale of `rawTokens` is priced on: the one the price rebuilds, but never one that has sold fewer
   * tokens than the seller holds.
   *
   * A holder's tokens came from this curve, so it has sold at least as many: its virtual tokens are at most the
   * initial ones less the tokens sold, and its price at least `k / (initial virtual tokens - tokens)^2`. A price
   * rebuilt under that, such as the price a bar collapsed to, describes a curve that cannot hold the seller's
   * tokens, with fewer tokens sold than are held and less quote than the sale returns. The sale is then priced on
   * the lowest curve that can hold them, with exactly `rawTokens` sold, and selling them all back returns what that
   * curve really holds, never more: its virtual quote is rounded up, as the program's own arithmetic leaves it, so
   * the sale is within the quote the curve holds without stepping to a neighbouring state. A sale of more tokens
   * than the curve ever sells is left on the rebuilt curve, where it asks for more quote than the curve holds.
   *
   * @param price the price, in quote per whole token, above 0
   * @param rawTokens the tokens sold, in raw token units, above 0
   * @returns the curve's state for the sale
   * @throws RangeError if the price is not above 0
   * @throws SwapRefusedError if the price implies a reserve that rounds to nothing or does not fit 64 bits
   */
  stateForSale(price: DecimalInput, rawTokens: bigint): PoolState {
    const rebuilt = this.stateAt(price);
    if (rawTokens > this.initialVirtualToken - this.virtualTokenAtEnd) {
      return rebuilt;
    }
    const virtualToken = this.initialVirtualToken - rawTokens;
    if (rebuilt.baseReserve <= virtualToken) {
      return rebuilt;
    }
    const virtualQuote = longValueExact((this.k + (virtualToken - 1n)) / virtualToken);
    return this.stateOf(virtualQuote, virtualToken);
  }

  feeRateAt(_price: DecimalInput | null | undefined): number {
    return Number(this.fees.totalBps()) / Number(FeeRates.BASIS_POINTS);
  }

  /**
   * The price of a curve that has sold nothing, in quote per whole token: the initial virtual quote over the
   * initial virtual tokens, about 2.8e-8 SOL.
   *
   * @returns the price as plain decimal text, to 34 significant digits
   */
  initialPrice(): string {
    return toPlainString(this.initialPriceDecimal());
  }

  /**
   * The price at which the curve has sold every token it had for sale, in quote per whole token. At and beyond it
   * the curve is complete and its token trades in a pool.
   *
   * @returns the price as plain decimal text, to 34 significant digits
   */
  graduationPrice(): string {
    const virtualQuoteAtEnd = this.k / this.virtualTokenAtEnd;
    return toPlainString(this.priceOf(virtualQuoteAtEnd, this.virtualTokenAtEnd));
  }

  private initialPriceDecimal(): Decimal {
    return this.priceOf(this.initialVirtualQuote, this.initialVirtualToken);
  }

  /** Virtual quote over virtual tokens, in quote per whole token: `(quote / 10^9) / (token / 10^decimals)`. */
  private priceOf(virtualQuote: bigint, virtualToken: bigint): Decimal {
    return ratio(
      virtualQuote * 10n ** BigInt(this.baseDecimals),
      virtualToken * 10n ** BigInt(SwapQuote.QUOTE_DECIMALS),
    );
  }

  private stateOf(virtualQuote: bigint, virtualToken: bigint): PoolState {
    return new PoolState({
      rules: SwapRules.CURVE,
      quoteReserve: virtualQuote,
      baseReserve: virtualToken,
      realQuote: max(0n, virtualQuote - this.initialVirtualQuote),
      realBase: max(0n, virtualToken - this.virtualTokenAtEnd),
      fees: this.fees,
    });
  }
}
