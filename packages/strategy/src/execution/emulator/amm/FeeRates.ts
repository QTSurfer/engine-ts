import { addExact, requireInt64 } from "./Int64";

/**
 * The fees of one swap, as basis points of the amount traded, split the way the programs split them.
 *
 * A basis point is one hundredth of one percent. Each share is rounded up on its own, so the three shares are
 * kept apart: a total of 120 bps worked out as one share can differ by a unit or two from the same 120 bps worked
 * out as 20, 5 and 95. The liquidity providers' share stays in a pool; the protocol's and the creator's leave the
 * trade.
 *
 * The shares are `bigint`, like every integer the programs multiply an amount by.
 */
export class FeeRates {
  /** The number of basis points in one whole. */
  static readonly BASIS_POINTS = 10_000n;

  /** The liquidity providers' share. */
  readonly lpBps: bigint;

  /** The protocol's share. */
  readonly protocolBps: bigint;

  /** The creator's share. */
  readonly creatorBps: bigint;

  /**
   * @param lpBps the liquidity providers' share
   * @param protocolBps the protocol's share
   * @param creatorBps the creator's share
   * @throws TypeError if a share is not a `bigint`
   * @throws RangeError if a share is negative or does not fit 64 bits
   */
  constructor(lpBps: bigint, protocolBps: bigint, creatorBps: bigint) {
    requireInt64(lpBps, "lpBps");
    requireInt64(protocolBps, "protocolBps");
    requireInt64(creatorBps, "creatorBps");
    if (lpBps < 0n || protocolBps < 0n || creatorBps < 0n) {
      throw new RangeError("fees: no share may be negative");
    }
    this.lpBps = lpBps;
    this.protocolBps = protocolBps;
    this.creatorBps = creatorBps;
    Object.freeze(this);
  }

  /**
   * A fee known only as a total: all of it in one share, the protocol's.
   *
   * @param totalBps the total, in basis points, not negative
   * @throws RangeError if the total is negative
   */
  static ofTotal(totalBps: bigint): FeeRates {
    return new FeeRates(0n, totalBps, 0n);
  }

  /**
   * Adds the three shares.
   *
   * @returns the total, in basis points
   * @throws RangeError if the total does not fit 64 bits
   */
  totalBps(): bigint {
    return addExact(addExact(this.lpBps, this.protocolBps), this.creatorBps);
  }
}
