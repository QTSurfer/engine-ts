import { describe, expect, it } from "vitest";
import type { Ticker } from "@qtsurfer/core";
import type { InstrumentGroupRTIndicator } from "@qtsurfer/indicators";
import { AbstractTickerStrategy } from "../../src/AbstractTickerStrategy";
import { OrderKind } from "../../src/event/signal/MarketHintSignal";
import type { BacktestConfig } from "../../src/execution/BacktestConfig";
import { BacktestRunner } from "../../src/execution/BacktestRunner";
import { ExecutionMode } from "../../src/execution/ExecutionMode";
import { LEFT_OPEN_AT_END, leftOpenAtEnd } from "../../src/StrategyNotice";
import { makeTicker } from "../helpers/tickers";

const BTC = "BTC/USDT";
const ETH = "ETH/USDT";
const T0 = 1_700_000_000_000;
const MINUTE = 60_000;
const NO_FEES: BacktestConfig = { initialFunding: 1000, feeRate: 0, currency: "USDT" };

type Step = (strategy: Script, ticker: Ticker) => void;

/** Does what it is told on the n-th data point of BTC. */
class Script extends AbstractTickerStrategy {
  onDetachStep: (() => void) | undefined;
  private count = 0;

  constructor(private readonly steps: Record<number, Step> = {}) {
    super("Script");
  }

  override update(ticker: Ticker): void {
    super.update(ticker);
    if (ticker.instrument !== BTC) return;
    this.count++;
    this.steps[this.count]?.(this, ticker);
  }

  override onDetach(): void {
    this.onDetachStep?.();
  }

  buy(price: number, stop?: number): void {
    const signal = this.createBuySignal(BTC, price);
    this.emitSignal(stop === undefined ? signal : signal.setStopPrice(stop));
  }

  sell(price: number): void {
    this.emitSell(BTC, price);
  }

  limitBuy(price: number): void {
    this.emitSignal(this.createBuySignal(BTC, price).setOrderKind(OrderKind.limit));
  }

  warn(message: string): void {
    this.raiseNotice({ level: "WARN", code: "strategy.own", message });
  }
}

/** Reads an indicator that needs bars from a ticker stream, which the group reports. */
class BarReader extends Script {
  protected override setupIndicators(indicators: InstrumentGroupRTIndicator): void {
    indicators.addPrice().atr(3);
  }
}

function prices(instrument: string, ...values: number[]): Ticker[] {
  return values.map((value, i) => makeTicker(value, T0 + i * MINUTE, instrument));
}

describe("strategy.left-open-at-end", () => {
  it("is a warning when the stop of an entry is still resting, and says what was left", () => {
    const strategy = new Script({ 1: (s, t) => s.buy(t.last ?? 0, 50) });

    const result = BacktestRunner.run(strategy, prices(BTC, 100, 105, 110), NO_FEES);

    expect(result.leftOpen.instruments[0]?.restingOrders).toEqual([
      { side: "sell", kind: "stop", amount: 10, price: 50 },
    ]);
    expect(strategy.getNotices()).toEqual([
      {
        level: "WARN",
        code: LEFT_OPEN_AT_END,
        message:
          "the replay ended with positions still open or orders still resting: BTC/USDT long position of 10 BTC " +
          "(average entry price 100, 1 entry), resting orders: sell stop 10 BTC at 50. No fill was made up for " +
          "them and no trade is counted for them, so the result does not include what they would have made or cost",
      },
    ]);
  });

  it("is a notice when only a position is left open", () => {
    const strategy = new Script({ 1: (s, t) => s.buy(t.last ?? 0) });

    BacktestRunner.run(strategy, prices(BTC, 100, 105), NO_FEES);

    expect(strategy.getNotices().map((n) => [n.code, n.level])).toEqual([[LEFT_OPEN_AT_END, "NOTICE"]]);
  });

  it("is a warning for an order of the strategy that never filled", () => {
    const strategy = new Script({ 1: (s) => s.limitBuy(10) });

    BacktestRunner.run(strategy, prices(BTC, 100, 105), NO_FEES);

    expect(strategy.getNotices().map((n) => [n.code, n.level])).toEqual([[LEFT_OPEN_AT_END, "WARN"]]);
  });

  it("lists one stop for the whole position when entries add to it", () => {
    const strategy = new Script({
      1: (s, t) => s.buy(t.last ?? 0, 40),
      2: (s, t) => s.buy(t.last ?? 0, 50),
    });
    strategy.setExecutionMode(ExecutionMode.LONG_MULTI);

    const result = BacktestRunner.run(strategy, prices(BTC, 100, 100, 100), { ...NO_FEES, buyPercent: 50 });

    expect(result.leftOpen.instruments[0]?.restingOrders).toEqual([
      { side: "sell", kind: "stop", amount: 10, price: 50 },
    ]);
  });

  it("is not raised for a run that ends flat", () => {
    const strategy = new Script({
      1: (s, t) => s.buy(t.last ?? 0, 50),
      2: (s, t) => s.sell(t.last ?? 0),
    });

    BacktestRunner.run(strategy, prices(BTC, 100, 105, 110), NO_FEES);

    expect(strategy.getNotices()).toEqual([]);
  });

  it("is read after onDetach, so an exit placed there leaves nothing open", () => {
    const strategy = new Script({ 1: (s, t) => s.buy(t.last ?? 0) });
    strategy.onDetachStep = () => strategy.sell(105);

    BacktestRunner.run(strategy, prices(BTC, 100, 105), NO_FEES);

    expect(strategy.getNotices()).toEqual([]);
  });
});

describe("strategy notices", () => {
  it("keeps the first notice of each code", () => {
    const strategy = new Script();

    strategy.reportNotice(leftOpenAtEnd("first", true));
    strategy.reportNotice(leftOpenAtEnd("second", false));
    strategy.warn("mine");
    strategy.warn("mine again");

    const notices = strategy.getNotices();
    expect(notices.map((n) => n.code)).toEqual([LEFT_OPEN_AT_END, "strategy.own"]);
    expect(notices[0]?.message).toContain("first");
    expect(notices[1]?.message).toBe("mine");
  });

  it("puts the strategy's own before the indicators', which go by instrument symbol", () => {
    const strategy = new BarReader({ 1: (s, t) => s.buy(t.last ?? 0) });
    const data = [...prices(ETH, 10, 11), ...prices(BTC, 100, 105)];

    BacktestRunner.run(strategy, data, NO_FEES);

    expect(strategy.getNotices().map((n) => [n.code, "instrument" in n ? n.instrument : undefined])).toEqual([
      [LEFT_OPEN_AT_END, undefined],
      ["indicator.bar-data-on-ticker-path", BTC],
      ["indicator.bar-data-on-ticker-path", ETH],
    ]);
  });
});
