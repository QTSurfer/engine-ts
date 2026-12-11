/**
 * The orders the simulated venue of a run refused: a swap past the slippage accepted, a sale the
 * pool cannot pay, a token that has graduated. A refused order trades nothing and pays only its
 * network fee, so a run with no trade, or with a position it did not close, may be the venue's
 * doing. An order that never reached the venue (no funds, nothing to sell) is not here.
 *
 * Read it from {@link BacktestResult.refusedOrders}.
 */
export interface RefusedOrders {
  /** One entry per reason that refused an order; empty when none was. */
  readonly byReason: readonly RefusedOrdersByReason[];
}

/** The orders refused for one reason. */
export interface RefusedOrdersByReason {
  /** The reason code, as the Java engine names it. */
  readonly reason: "VENUE_REJECTED";
  /** How many orders it refused, at least one. */
  readonly count: number;
  /** What the first of them was refused for. */
  readonly firstDetail: string;
}

export const NOTHING_REFUSED: RefusedOrders = Object.freeze({ byReason: Object.freeze([]) });

/** One line saying what was refused, `1 VENUE_REJECTED (first: ...)`. */
export function describeRefusedOrders(refused: RefusedOrders): string {
  return refused.byReason
    .map((entry) => `${entry.count} ${entry.reason} (first: ${entry.firstDetail})`)
    .join("; ");
}
