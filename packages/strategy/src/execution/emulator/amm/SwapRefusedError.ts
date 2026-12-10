/** Why a swap could not be priced. */
export type SwapRefusedReason =
  /** The amount is too small to buy or fetch anything, or fetches no more than its fees. */
  | "AMOUNT_TOO_SMALL"
  /** The pool does not hold what the swap asks for. */
  | "INSUFFICIENT_LIQUIDITY"
  /** A number in the calculation does not fit the chain's 64-bit amounts. */
  | "OUT_OF_RANGE";

/**
 * A swap the pool cannot price at all, and the reason: an amount that rounds to nothing, a pool that does not
 * hold what the swap asks for, or a number that does not fit the chain's 64-bit amounts.
 *
 * It is a statement about the arithmetic, not a decision about an order. A swap that can be priced but would
 * not go through on a chain (a sell larger than the pool's vault, a buy past the end of a bonding curve) is not
 * refused here: the `SwapQuote` flags it.
 */
export class SwapRefusedError extends Error {
  /** Why the swap could not be priced. */
  readonly reason: SwapRefusedReason;

  /**
   * @param reason why
   * @param message what was found, in words
   */
  constructor(reason: SwapRefusedReason, message: string) {
    super(message);
    this.name = "SwapRefusedError";
    this.reason = reason;
  }
}
