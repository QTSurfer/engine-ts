import { describe, expect, it } from "vitest";
import type { Ticker } from "@qtsurfer/core";
import { AbstractTickerStrategy } from "../../src/AbstractTickerStrategy";
import { BuySignal } from "../../src/event/signal/BuySignal";
import { OrderKind, type MarketHintSignal } from "../../src/event/signal/MarketHintSignal";
import { SellSignal } from "../../src/event/signal/SellSignal";
import type { BacktestConfig } from "../../src/execution/BacktestConfig";
import { BacktestExecutionPipeline } from "../../src/execution/BacktestExecutionPipeline";
import type { Fill, IgnoredReason } from "../../src/execution/SessionOutput";
import type { StrategyYield } from "../../src/yield/StrategyYield";

const BTC = "BTC/USDT";
const ETH = "ETH/USDT";

class Idle extends AbstractTickerStrategy {
  constructor() {
    super("Idle");
  }
  protected override setupIndicators(): void {}
}

function setUp(overrides: Partial<BacktestConfig> = {}, multi = false) {
  const strategy = new Idle();
  if (multi) strategy.setMultiEntryEnabled(true);
  const fills: Fill[] = [];
  const yields: StrategyYield[] = [];
  const ignored: { signal: MarketHintSignal; reason: IgnoredReason }[] = [];
  const pipeline = new BacktestExecutionPipeline(
    strategy,
    { initialFunding: 1000, currency: "USDT", feeRate: 0, ...overrides },
    {
      onFilledBuy() {},
      onFilledSell() {},
      onFill: (fill) => void fills.push(fill),
      onYield: (y) => void yields.push(y),
      onIgnored: (signal, reason) => void ignored.push({ signal, reason }),
    },
  );
  const at = (instrument: string, last: number) => pipeline.onTicker({ instrument, last, timestamp: 0 } as Ticker);
  return { pipeline, fills, yields, ignored, at };
}

const buy = (price: number, instrument = BTC) => new BuySignal("S", instrument, price);
const sell = (price: number, instrument = BTC) => new SellSignal("S", instrument, price);
const limit = <T extends MarketHintSignal>(signal: T): T => signal.setOrderKind(OrderKind.limit);

describe("queued orders take their funds when they are sent", () => {
  it("keeps a second instrument from spending what a queued entry took", () => {
    const { pipeline, fills, ignored, at } = setUp();
    pipeline.handle(limit(buy(90)));
    const other = buy(10, ETH);
    pipeline.handle(other);

    expect(ignored).toEqual([{ signal: other, reason: "no-funds" }]);
    at(BTC, 90);
    expect(fills.map((f) => [f.instrument, f.counterAmount])).toEqual([[BTC, 1000]]);
  });

  it("gives the funds of a withdrawn entry to the one that takes its place", () => {
    const { pipeline, fills, ignored, at } = setUp();
    const first = limit(buy(95));
    pipeline.handle(first);
    pipeline.handle(limit(buy(90)));

    expect(ignored).toEqual([{ signal: first, reason: "cancelled" }]);
    at(BTC, 90);
    expect(fills.map((f) => [f.price, f.counterAmount])).toEqual([[90, 1000]]);
  });

  it("spends the cash it took at the price a trailing buy fills at", () => {
    const { pipeline, fills, at } = setUp({ buyPercent: 50 });
    pipeline.handle(buy(100).setOrderKind(OrderKind.stopTrailing).setTrailPercent(5));
    at(BTC, 70);
    at(BTC, 74);

    expect(fills.map((f) => [f.price, f.counterAmount, f.baseAmount])).toEqual([[73.5, 500, 500 / 73.5]]);
    expect(pipeline.getBalance()).toBe(500);
  });

  it("keeps every entry of a position that scales in queued, each with its own funds", () => {
    const { pipeline, fills, yields, ignored, at } = setUp({ buyPercent: 30 }, true);
    pipeline.handle(limit(buy(95)));
    pipeline.handle(limit(buy(90)));
    at(BTC, 90);
    pipeline.handle(limit(sell(120)));
    at(BTC, 120);

    expect(ignored).toEqual([]);
    expect(fills.map((f) => [f.side, f.price, Math.round(f.counterAmount)])).toEqual([
      ["buy", 95, 300],
      ["buy", 90, 300],
      ["sell", 120, 779],
    ]);
    expect(yields.map((y) => [y.input, Math.round(y.output)])).toEqual([[600, 779]]);
  });

  it("withdraws every entry still queued when the position closes", () => {
    const { pipeline, fills, ignored, at } = setUp({ buyPercent: 30 }, true);
    pipeline.handle(buy(100));
    const ladder = limit(buy(80));
    pipeline.handle(ladder);
    pipeline.handle(sell(100));

    expect(ignored).toEqual([{ signal: ladder, reason: "cancelled" }]);
    expect(pipeline.hasPending()).toBe(false);
    at(BTC, 70);
    expect(fills.map((f) => f.side)).toEqual(["buy", "sell"]);
  });

  it("does not fill an exit fired on the same data point as the one that closed the position", () => {
    const { pipeline, fills, ignored, at } = setUp({}, true);
    pipeline.handle(buy(100).setStopPrice(90));
    const trailing = sell(100).setOrderKind(OrderKind.stopTrailing).setTrailPercent(5);
    pipeline.handle(trailing);
    at(BTC, 80);

    expect(fills.map((f) => f.orderKind)).toEqual(["market", "stop"]);
    expect(ignored).toEqual([{ signal: trailing, reason: "cancelled" }]);
  });
});
