import type { Notice } from "@qtsurfer/core";

/**
 * A notice about the strategy as a whole, rather than about one of its indicators, so it names
 * neither an indicator nor an instrument. A strategy keeps one per code: the first one raised.
 * Port of com.wualabs.qtsurfer.engine.strategy.StrategyNotice
 *
 * Only the codes a replay can raise are here; the Java engine has more, for live runs.
 */
export interface StrategyNotice extends Notice {}

/**
 * Raised once, when a replay ends with a position still open or an order still resting at the
 * simulated venue. `WARN` when an order was left resting, since a strategy that asked for an exit or
 * a stop that never executed would otherwise read a run with no trade as one that chose not to
 * trade; `NOTICE` when only positions are open.
 */
export const LEFT_OPEN_AT_END = "strategy.left-open-at-end";

/**
 * Builds the {@link LEFT_OPEN_AT_END} notice.
 *
 * @param leftOpen what the run left open, as a sentence (see `describeLeftOpen`)
 * @param ordersResting whether any order was left resting, which raises the level to `WARN`
 */
export function leftOpenAtEnd(leftOpen: string, ordersResting: boolean): StrategyNotice {
  return {
    level: ordersResting ? "WARN" : "NOTICE",
    code: LEFT_OPEN_AT_END,
    message:
      `the replay ended with positions still open or orders still resting: ${leftOpen}. No fill was made` +
      " up for them and no trade is counted for them, so the result does not include" +
      " what they would have made or cost",
  };
}
