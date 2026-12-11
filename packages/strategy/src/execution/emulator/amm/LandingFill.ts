/**
 * Where a market order sent to a pool lands: on a later data point, at a price of that point.
 */
import { MarketDataSource, type Ticker } from "@qtsurfer/core";
import { MarketHintKind, type MarketHintSignal } from "$signal/MarketHintSignal";
import type { FillPolicy } from "../../simulation/FillPolicy";

export type Landing = "worstOfNext" | "nextOpen" | "nextClose" | "immediate";

export class LandingFill implements FillPolicy {
  /**
   * @param spotAfter the pool's price after a bar, `NaN` when only the bar's own prices are known
   * @param data what the point being resolved is: a bar and a ticker are read differently, since a
   *   ticker's high and low are not those of a bar
   */
  constructor(
    private readonly landing: Landing,
    private readonly spotAfter: (bar: Ticker) => number,
    private readonly data: () => MarketDataSource,
  ) {}

  isImmediate(): boolean {
    return this.landing === "immediate";
  }

  resolvePending(signal: MarketHintSignal, ticker: Ticker): number | null {
    const buy = signal.kind === MarketHintKind.buy;
    const price = this.data() === MarketDataSource.KLine ? this.onBar(ticker, buy) : onTick(ticker, buy);
    return Number.isFinite(price) && price > 0 ? price : null;
  }

  private onBar(bar: Ticker, buy: boolean): number {
    if (this.landing === "nextOpen") return bar.open ?? NaN;
    const spot = this.spotAfter(bar);
    if (this.landing !== "worstOfNext") return Number.isNaN(spot) ? (bar.last ?? NaN) : spot;
    const own = (buy ? bar.high : bar.low) ?? NaN;
    if (Number.isNaN(spot)) return own;
    return buy ? Math.max(own, spot) : Math.min(own, spot);
  }
}

/** A tick fills a buy at its ask and a sell at its bid, and at its last trade when it has neither. */
function onTick(tick: Ticker, buy: boolean): number {
  const quoted = (buy ? tick.ask : tick.bid) ?? NaN;
  return Number.isFinite(quoted) && quoted > 0 ? quoted : (tick.last ?? NaN);
}
