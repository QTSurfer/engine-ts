/**
 * The pool's price after a bar, estimated. A DEX candle's close is the average price of the bar's
 * last swap, not the price it left the pool at: a lone swap that moved the price from `p0` to `p1`
 * averaged `sqrt(p0 * p1)`.
 */
import type { Ticker } from "@qtsurfer/core";
import type { Routing } from "./Routing";

/** Which column of a bar is the quote that moved in it. */
export type BarVolume = "quoteVolume" | "volume" | "none";

/** A column that explains less than this share of the move of the close counts as none. */
const MINIMUM_SHARE = 0.99;

interface Closes {
  previous: number;
  latest: number;
}

export class BarSpotEstimator {
  private readonly closes = new Map<string, Closes>();

  constructor(private readonly volume: BarVolume) {}

  /** Takes in a bar, whose `last` is its close. */
  observe(bar: Ticker): void {
    let seen = this.closes.get(bar.instrument);
    if (seen === undefined) {
      seen = { previous: NaN, latest: NaN };
      this.closes.set(bar.instrument, seen);
    }
    seen.previous = seen.latest;
    seen.latest = bar.last ?? NaN;
  }

  /** The price after the latest bar taken in, `NaN` when it says nothing the close does not. */
  spotAfter(bar: Ticker, routing: Routing): number {
    const previous = this.closes.get(bar.instrument)?.previous ?? NaN;
    const close = bar.last ?? NaN;
    if (!usable(previous) || !usable(close) || close === previous) return NaN;
    const pool = routing.poolToRead(bar.instrument, close);
    const moved = this.volume === "none" ? null : bar[this.volume];
    const estimate = estimateSpot(previous, close, moved ?? NaN, pool.constant);
    return close < previous ? Math.max(estimate, pool.floorPrice) : estimate;
  }
}

/**
 * Where a pool of `constant` stands after `quote` moved it from `previous` and it closed at
 * `close`. With no quote to go by, the move is one swap: `close^2 / previous`.
 */
export function estimateSpot(previous: number, close: number, quote: number, constant: number): number {
  const lone = (close * close) / previous;
  if (!usable(quote) || !usable(constant)) return lone;
  const moved = quote / Math.sqrt(constant);
  const root = Math.sqrt(previous);
  if (moved < Math.abs(root - Math.sqrt(close)) * MINIMUM_SHARE) return lone;
  if (close < previous) {
    const left = root - moved;
    const estimate = left > 0 ? left * left : lone;
    return Math.min(Math.max(estimate, lone), close);
  }
  const reached = root + moved;
  return Math.min(Math.max(reached * reached, close), lone);
}

function usable(value: number): boolean {
  return Number.isFinite(value) && value > 0;
}
