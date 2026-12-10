import { ratio, toPlainString } from "./Decimal";
import { addExact } from "./Int64";

/** The side of a swap: a buy spends quote for tokens, a sell gives tokens for quote. */
export type SwapSide = "buy" | "sell";

/** What a {@link SwapQuote} holds; see there for each field. */
export interface SwapQuoteInit {
  readonly side: SwapSide;
  readonly quoteAmount: bigint;
  readonly baseAmount: bigint;
  readonly quoteBeforeFees: bigint;
  readonly lpFee: bigint;
  readonly protocolFee: bigint;
  readonly creatorFee: bigint;
  readonly exceedsVault: boolean;
  readonly vault: bigint;
  readonly crossesCurveEnd: boolean;
}

/**
 * What a swap does against a pool, at the integer units the chain uses: the quote asset in lamports and the
 * token in its raw units.
 *
 * A quote answers what the arithmetic gives and flags what a chain would not let through; it never decides what
 * happens to an order that trips a flag.
 */
export class SwapQuote {
  /** The decimals of the quote asset: lamports. */
  static readonly QUOTE_DECIMALS = 9;

  /** `"buy"` spends quote for tokens, `"sell"` gives tokens for quote. */
  readonly side: SwapSide;

  /**
   * The quote the trader pays for a buy, or receives for a sell after the fees. For a buy that fixes what it
   * spends, the budget it was given, which the net amount and the fees reach or fall a few lamports short of.
   */
  readonly quoteAmount: bigint;

  /** The tokens the trader receives for a buy, or gives for a sell. */
  readonly baseAmount: bigint;

  /** The quote that moves against the reserves, before fees: the swap's notional. */
  readonly quoteBeforeFees: bigint;

  /** The liquidity providers' share of the fee, which stays in a pool. */
  readonly lpFee: bigint;

  /** The protocol's share of the fee. */
  readonly protocolFee: bigint;

  /** The creator's share of the fee. */
  readonly creatorFee: bigint;

  /**
   * `true` for a sell that asks for more quote than the pool really holds (a pool's rule leaves out the
   * liquidity providers' share, which stays in it).
   */
  readonly exceedsVault: boolean;

  /** The quote the pool really holds, for a sell; 0 for a buy. */
  readonly vault: bigint;

  /** `true` for a buy that takes more tokens than the bonding curve has left to sell. */
  readonly crossesCurveEnd: boolean;

  constructor(init: SwapQuoteInit) {
    this.side = init.side;
    this.quoteAmount = init.quoteAmount;
    this.baseAmount = init.baseAmount;
    this.quoteBeforeFees = init.quoteBeforeFees;
    this.lpFee = init.lpFee;
    this.protocolFee = init.protocolFee;
    this.creatorFee = init.creatorFee;
    this.exceedsVault = init.exceedsVault;
    this.vault = init.vault;
    this.crossesCurveEnd = init.crossesCurveEnd;
    Object.freeze(this);
  }

  /**
   * Adds the three shares of the fee.
   *
   * @returns the fee, in lamports
   * @throws RangeError if the fee does not fit 64 bits
   */
  fee(): bigint {
    return addExact(addExact(this.lpFee, this.protocolFee), this.creatorFee);
  }

  /**
   * The average price of the swap before fees, in quote per whole token: the quote that moved against the
   * reserves over the tokens that moved.
   *
   * @param baseDecimals the token's decimals
   * @returns the price as plain decimal text, rounded to 34 significant digits (half to even), without trailing
   *   zeros; `Number(text)` is the price as a float
   * @throws RangeError if the swap moved no tokens
   */
  averagePrice(baseDecimals: number): string {
    if (this.baseAmount === 0n) {
      throw new RangeError("the swap moved no tokens");
    }
    // (quoteBeforeFees / 10^9) / (baseAmount / 10^baseDecimals)
    return toPlainString(
      ratio(this.quoteBeforeFees * 10n ** BigInt(baseDecimals), this.baseAmount * 10n ** BigInt(SwapQuote.QUOTE_DECIMALS)),
    );
  }
}
