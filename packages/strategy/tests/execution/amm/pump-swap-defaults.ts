/**
 * What a pump.fun curve hands over to a PumpSwap pool, and the pool parameters built on it, as decimal text in
 * whole units. `real-swaps.test.ts` checks them against the figures read from the chain.
 */

/** The supply of a pump.fun token, in whole tokens. */
export const DEFAULT_TOTAL_SUPPLY = "1000000000";

/** The constant of a PumpSwap pool as a pump.fun curve hands over, in SOL times whole tokens. */
export const DEFAULT_POOL_K = "17584505288.4795";

/** The virtual quote reserve of a PumpSwap pool as a pump.fun curve hands over, in SOL. */
export const DEFAULT_VIRTUAL_QUOTE = "17.584505288";

/** The network fee, in SOL: 5,000 lamports, the median a swap paid on a PumpSwap pool. */
export const DEFAULT_NETWORK_FEE = "0.000005";
