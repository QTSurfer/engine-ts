/**
 * Which program's arithmetic prices a swap. A bonding curve and a liquidity pool round a few steps differently
 * and limit a swap differently, and `SwapMath` follows each.
 */
export enum SwapRules {
  /**
   * A bonding curve: it has no liquidity providers, a buy that fixes the tokens pays
   * `floor(quote * tokens / (base - tokens)) + 1`, a buy cannot take more tokens than the curve has left, and a
   * sell cannot take more quote than the curve really holds.
   */
  CURVE = "CURVE",

  /**
   * A liquidity pool: a buy that fixes the tokens pays `ceil(quote * tokens / (base - tokens))`, and a sell
   * cannot take more than the pool really holds once the liquidity providers' share, which stays in it, is left
   * out.
   */
  POOL = "POOL",
}
