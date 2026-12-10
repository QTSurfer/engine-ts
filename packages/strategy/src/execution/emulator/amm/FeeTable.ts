import { compare, parseDecimal, signum, toPlainString } from "./Decimal";
import type { Decimal, DecimalInput } from "./Decimal";
import { FeeRates } from "./FeeRates";
import { SwapQuote } from "./SwapQuote";

/**
 * A tier of a client's fee table: from which market cap it applies and the total fee, in basis points.
 */
export interface FeeTier {
  /** The market cap, in whole units of the quote asset, from which the tier applies; 0 or more, as decimal text. */
  readonly from: string;
  /** The fee of the tier in basis points, from 0 to 10,000. */
  readonly bps: bigint;
}

/** The highest fee a tier may carry, in basis points: the whole amount. */
const MAX_TIER_BPS = 10_000n;

/** A tier of a table: from where it applies and the rates. */
interface Rung {
  readonly from: Decimal;
  readonly rates: FeeRates;
}

/** A row of the program's table: the market cap in SOL and the three shares in basis points. */
type Row = readonly [fromSol: bigint, lp: bigint, protocol: bigint, creator: bigint];

/** The program's table, read from its fee schedule on mainnet. */
const PUMP_SWAP_ROWS: readonly Row[] = [
  [0n, 2n, 93n, 30n],
  [420n, 20n, 5n, 95n],
  [1_470n, 20n, 5n, 90n],
  [2_460n, 20n, 5n, 85n],
  [3_440n, 20n, 5n, 80n],
  [4_420n, 20n, 5n, 75n],
  [9_820n, 20n, 5n, 70n],
  [14_740n, 20n, 5n, 65n],
  [19_650n, 20n, 5n, 60n],
  [24_560n, 20n, 5n, 55n],
  [29_470n, 20n, 5n, 50n],
  [34_380n, 20n, 5n, 45n],
  [39_300n, 20n, 5n, 40n],
  [44_210n, 20n, 5n, 35n],
  [49_120n, 20n, 5n, 30n],
  [54_030n, 20n, 5n, 28n],
  [58_940n, 20n, 5n, 25n],
  [63_860n, 20n, 5n, 23n],
  [68_770n, 20n, 5n, 20n],
  [73_681n, 20n, 5n, 18n],
  [78_590n, 20n, 5n, 15n],
  [83_500n, 20n, 5n, 13n],
  [88_400n, 20n, 5n, 10n],
  [93_330n, 20n, 5n, 8n],
  [98_240n, 20n, 5n, 5n],
];

/**
 * A table of fees by market cap, as PumpSwap's fee program keeps it: from each threshold upwards a set of
 * {@link FeeRates} applies, and the fee falls as the token grows.
 *
 * {@link FeeTable.pumpSwapDefault} is the program's table for a SOL-quoted pool made by the curve: 125 bps below
 * 420 SOL of market cap, 120 from 420, 115 from 1,470, down to 30 from 98,240, in 25 tiers. A client's own table
 * (see {@link FeeTable.fromTiers}) gives only a total in basis points per tier; a tier that is the program's own
 * keeps the program's split into shares, and any other puts its total in one share, which differs from the same
 * total split by at most a couple of lamports.
 *
 * The market cap is the price times the total supply, in whole units of the quote asset. A table is immutable.
 */
export class FeeTable {
  private static readonly PUMP_SWAP_DEFAULT = new FeeTable(
    PUMP_SWAP_ROWS.map(([fromSol, lp, protocol, creator]) => ({
      from: { unscaled: fromSol, scale: 0 },
      rates: new FeeRates(lp, protocol, creator),
    })),
  );

  private readonly rungs: readonly Rung[];

  private constructor(rungs: readonly Rung[]) {
    this.rungs = Object.freeze([...rungs]);
    Object.freeze(this);
  }

  /** The program's table for a SOL-quoted PumpSwap pool made by the curve: 25 tiers. */
  static pumpSwapDefault(): FeeTable {
    return FeeTable.PUMP_SWAP_DEFAULT;
  }

  /**
   * A table from a client's tiers, which give a total in basis points each.
   *
   * A tier that starts where one of the program's starts and has its total keeps the program's shares; any other
   * has its whole total as the protocol's share. The tiers are taken as given: ascending, the first from 0.
   *
   * @param tiers the tiers
   * @throws TypeError if the tiers are missing
   * @throws RangeError if there are no tiers, a tier starts below 0, or a fee is outside 0 to 10,000 bps
   */
  static fromTiers(tiers: readonly FeeTier[]): FeeTable {
    if (tiers === null || tiers === undefined) {
      throw new TypeError("tiers: must not be null");
    }
    if (tiers.length === 0) {
      throw new RangeError("A fee table needs at least one tier");
    }
    return new FeeTable(tiers.map((tier) => FeeTable.readTier(tier)));
  }

  /** Checks a client's tier and turns it into a rung. */
  private static readTier(tier: FeeTier): Rung {
    const from = parseDecimal(tier.from);
    if (signum(from) < 0) {
      throw new RangeError(`A tier starts at a market cap of 0 or more, was ${tier.from}`);
    }
    if (typeof tier.bps !== "bigint") {
      throw new TypeError("A tier's fee must be a bigint");
    }
    if (tier.bps < 0n || tier.bps > MAX_TIER_BPS) {
      throw new RangeError(`A tier's fee is from 0 to ${MAX_TIER_BPS} bps, was ${tier.bps}`);
    }
    return { from, rates: FeeTable.sharesOf(from, tier.bps) };
  }

  /** The program's shares for a tier that is the program's own, else the total in one share. */
  private static sharesOf(from: Decimal, bps: bigint): FeeRates {
    for (const known of FeeTable.PUMP_SWAP_DEFAULT.rungs) {
      if (compare(known.from, from) === 0 && known.rates.totalBps() === bps) {
        return known.rates;
      }
    }
    return FeeRates.ofTotal(bps);
  }

  /**
   * The rates that apply at a market cap: the first tier below its own start, and above it the last tier whose
   * start the market cap has reached.
   *
   * @param marketCap the market cap, in whole units of the quote asset, as decimal text or a number
   * @returns the rates
   * @throws TypeError if the market cap is missing
   * @throws RangeError if it is not a decimal number
   */
  ratesAt(marketCap: DecimalInput): FeeRates {
    return this.ratesAtDecimal(parseDecimal(marketCap));
  }

  /**
   * The rates that apply at a market cap given in lamports, as a pool's reserves give it.
   *
   * @param marketCapLamports the market cap in lamports
   * @returns the rates
   * @throws TypeError if the market cap is not a `bigint`
   */
  ratesAtLamports(marketCapLamports: bigint): FeeRates {
    if (typeof marketCapLamports !== "bigint") {
      throw new TypeError("marketCapLamports: must be a bigint");
    }
    return this.ratesAtDecimal({ unscaled: marketCapLamports, scale: SwapQuote.QUOTE_DECIMALS });
  }

  /**
   * The table in the spelling an emulator spec holds it.
   *
   * @returns the tiers as `fromMarketCap:bps,...`, with each tier's total, the starts as plain digits with no
   *   trailing zeros
   */
  format(): string {
    return this.rungs.map((rung) => `${toPlainString(rung.from)}:${rung.rates.totalBps()}`).join(",");
  }

  private ratesAtDecimal(marketCap: Decimal): FeeRates {
    for (let i = this.rungs.length - 1; i > 0; i--) {
      if (compare(marketCap, this.rungs[i].from) >= 0) {
        return this.rungs[i].rates;
      }
    }
    return this.rungs[0].rates;
  }
}
