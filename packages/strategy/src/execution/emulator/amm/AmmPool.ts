import type { DecimalInput } from "./Decimal";
import type { PoolState } from "./PoolState";

/**
 * A pool the emulator can price an order against, when all it knows is a price.
 *
 * A backtest has bars and no pool state, so a pool here is a rule that rebuilds the reserves a pool would have if
 * its price were the given one. The reserves then go through the same integer arithmetic a chain uses
 * ({@link PoolState}). An implementation is immutable and safe to share.
 *
 * A price is quote per whole token, as decimal text (`"1.25e-7"`) or a number, which is read through its shortest
 * decimal form (`String(price)`).
 */
export interface AmmPool {
  /** The decimals of the pool's token. */
  readonly baseDecimals: number;

  /**
   * The constant the pool's reserves multiply to, in whole units: quote (SOL) times whole tokens. At any price the
   * pool's quote reserve times its token reserve is this, which is what lets the quote that moved between two
   * prices be read as a change of price. When every swap went one way, the quote that moved is `sqrt(constant)`
   * times the distance between the square roots of the two prices, however many swaps moved it.
   */
  readonly constant: number;

  /**
   * The lowest price the pool can quote: below it the pool would hold less quote than it has to pay out, which no
   * real pool can. The bonding curve's is its initial price, a PumpSwap pool's is the price at which its real
   * vault is empty, `V^2 / constant`; a pool with no such floor has 0.
   */
  readonly floorPrice: number;

  /**
   * Rebuilds the pool the price implies.
   *
   * @param price the price, in quote per whole token, above 0
   * @returns the pool's state at that price, with the fees that apply there
   * @throws RangeError if the price is not above 0
   * @throws SwapRefusedError if the price implies a reserve that rounds to nothing or does not fit 64 bits
   */
  stateAt(price: DecimalInput): PoolState;

  /**
   * Rebuilds the pool a sale of a given size is priced on. It is the pool the price implies, unless the pool knows
   * a lowest state in which a seller can hold that many tokens: then the sale is priced there. A pool with no such
   * state gives {@link AmmPool.stateAt}.
   *
   * @param price the price, in quote per whole token, above 0
   * @param rawTokens the tokens the seller sells, in raw token units, above 0
   * @returns the pool's state for the sale
   * @throws RangeError if the price is not above 0
   * @throws SwapRefusedError if the price implies a reserve that rounds to nothing or does not fit 64 bits
   */
  stateForSale(price: DecimalInput, rawTokens: bigint): PoolState;

  /**
   * The total fee rate at a price, as the engine's fee model charges it.
   *
   * @param price the price, in quote per whole token; absent or not above 0 is taken as the lowest market cap
   * @returns the rate as a fraction, 0.0125 for 125 basis points
   */
  feeRateAt(price: DecimalInput | null | undefined): number;
}
