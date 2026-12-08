import { describe, expect, it } from "vitest";
import type { Ticker } from "@qtsurfer/core";
import type { InstrumentGroupRTIndicator } from "@qtsurfer/indicators";
import { AbstractTickerStrategy } from "../../src/AbstractTickerStrategy";
import { BuySignal } from "../../src/event/signal/BuySignal";
import { SellSignal } from "../../src/event/signal/SellSignal";
import { OrderKind, type MarketHintSignal } from "../../src/event/signal/MarketHintSignal";
import type { StrategyYield } from "../../src/event/yield/StrategyYield";
import type { BacktestConfig } from "../../src/execution/BacktestConfig";
import { BacktestExecutionPipeline } from "../../src/execution/BacktestExecutionPipeline";
import { BacktestRunner } from "../../src/execution/BacktestRunner";
import { ExecutionStatus } from "../../src/execution/ExecutionStatus";
import { FeeLeg } from "../../src/execution/FeeLeg";
import type { Fill, IgnoredReason } from "../../src/execution/SessionOutput";
import { NextBarOpenFill } from "../../src/execution/simulation/FillPolicy";
import { BarRangeSlippage } from "../../src/execution/simulation/SlippageModel";
import { makeTicker } from "../helpers/tickers";

/**
 * A backtest over several instruments keeps a position for each, over one balance: a signal, a
 * queued order or a stop of an instrument acts on that instrument's position and reads that
 * instrument's prices.
 */

const BTC = "BTC/USDT";
const ETH = "ETH/USDT";

class ScriptedStrategy extends AbstractTickerStrategy {
  private seen = 0;

  constructor(
    private readonly script: Record<number, (strategy: ScriptedStrategy) => void> = {},
    multi = false,
  ) {
    super("Scripted");
    this.setMultiEntryEnabled(multi);
  }

  protected override setupIndicators(_indicators: InstrumentGroupRTIndicator): void {}

  override update(ticker: Ticker): void {
    super.update(ticker);
    this.seen++;
    this.script[this.seen]?.(this);
  }

  send(signal: MarketHintSignal): void {
    this.emitSignal(signal);
  }
}

function config(overrides: Partial<BacktestConfig> = {}): BacktestConfig {
  return { initialFunding: 1000, feeRate: 0, currency: "USDT", ...overrides };
}

function setUp(overrides: Partial<BacktestConfig> = {}, multi = false) {
  const yields: StrategyYield[] = [];
  const fills: Fill[] = [];
  const ignored: { instrument: string; reason: IgnoredReason }[] = [];
  const pipeline = new BacktestExecutionPipeline(new ScriptedStrategy({}, multi), config(overrides), {
    onFilledBuy() {},
    onFilledSell() {},
    onFill(fill) {
      fills.push(fill);
    },
    onIgnored(signal, reason) {
      ignored.push({ instrument: signal.instrument, reason });
    },
    onYield(y) {
      yields.push(y);
    },
  });
  /** What traded, as `side instrument price counter`. */
  const trades = () => fills.map((f) => `${f.side} ${f.instrument} ${f.price} ${f.counterAmount}`);
  return { pipeline, yields, fills, ignored, trades };
}

const buy = (instrument: string, price: number) => new BuySignal("T", instrument, price);
const sell = (instrument: string, price: number) => new SellSignal("T", instrument, price);

describe("positions of several instruments", () => {
  it("a sell of an instrument with no position leaves the position of another open", () => {
    const { pipeline, ignored, trades } = setUp();

    pipeline.handle(buy(BTC, 100));
    pipeline.handle(sell(ETH, 5));

    expect(trades()).toEqual(["buy BTC/USDT 100 1000"]);
    expect(ignored).toEqual([{ instrument: ETH, reason: "no-position" }]);
    expect(pipeline.getStatus()).toBe(ExecutionStatus.EXECUTING);
    expect(pipeline.getStatus(BTC)).toBe(ExecutionStatus.EXECUTING);
    expect(pipeline.getStatus(ETH)).toBe(ExecutionStatus.IDLE);
  });

  it("an all-in position leaves no funds for another instrument", () => {
    const { pipeline, ignored, trades } = setUp();

    pipeline.handle(buy(BTC, 100));
    pipeline.handle(buy(ETH, 10));

    expect(trades()).toEqual(["buy BTC/USDT 100 1000"]);
    expect(ignored).toEqual([{ instrument: ETH, reason: "no-funds" }]);
  });

  it("each entry takes its share of the funds, not of the cash that is left", () => {
    const { pipeline, trades } = setUp({ buyPercent: 25 });

    pipeline.handle(buy(BTC, 100));
    pipeline.handle(buy(ETH, 10));

    expect(trades()).toEqual(["buy BTC/USDT 100 250", "buy ETH/USDT 10 250"]);
    expect(pipeline.getBalance()).toBe(500);
  });

  it("a share is capped at what the open positions have not locked", () => {
    const { pipeline, trades } = setUp({ buyPercent: 60 });

    pipeline.handle(buy(BTC, 100));
    pipeline.handle(buy(ETH, 10));

    expect(trades()).toEqual(["buy BTC/USDT 100 600", "buy ETH/USDT 10 400"]);
    expect(pipeline.getBalance()).toBe(0);
  });

  it("each position closes on its own, with its own yield", () => {
    const { pipeline, yields } = setUp({ buyPercent: 50 });

    pipeline.handle(buy(BTC, 100));
    pipeline.handle(buy(ETH, 10));
    pipeline.handle(sell(BTC, 110));
    expect(pipeline.getStatus()).toBe(ExecutionStatus.EXECUTING);
    pipeline.handle(sell(ETH, 9));

    expect(yields.map((y) => [y.instrument, y.input, y.output])).toEqual([
      [BTC, 500, 550],
      [ETH, 500, 450],
    ]);
    expect(pipeline.getStatus()).toBe(ExecutionStatus.IDLE);
    expect(pipeline.getBalance()).toBe(1000);
  });

  it("an entry after a close takes its share of the funds with the profit, less the other position", () => {
    const { pipeline, trades } = setUp({ buyPercent: 50 });

    pipeline.handle(buy(BTC, 100)); // 500
    pipeline.handle(buy(ETH, 10)); // 500
    pipeline.handle(sell(BTC, 140)); // +200: the funds are 1200, 500 of them locked by ETH
    pipeline.handle(buy(BTC, 100)); // half of 1200

    expect(trades().at(-1)).toBe("buy BTC/USDT 100 600");
    expect(pipeline.getBalance()).toBe(100);
  });

  it("with the fee on the quote leg two all-in shares never leave the balance negative", () => {
    const { pipeline, yields } = setUp({ buyPercent: 50, feeRate: 0.01, feeLeg: FeeLeg.QUOTE });

    pipeline.handle(buy(BTC, 100));
    pipeline.handle(buy(ETH, 10));
    expect(pipeline.getBalance()).toBeCloseTo(0, 9);
    pipeline.handle(sell(BTC, 100));
    pipeline.handle(sell(ETH, 10));

    // Each round trip pays its own two fees: what the cash lost is what the yields say
    const lost = yields.reduce((sum, y) => sum + (y.output - y.input), 0);
    expect(pipeline.getBalance()).toBeCloseTo(1000 + lost, 9);
    expect(yields.map((y) => y.instrument)).toEqual([BTC, ETH]);
  });

  it("a partial sell of one scaled position leaves the proceeds out of the funds of another", () => {
    const { pipeline, trades } = setUp({ buyPercent: 40 }, true);

    pipeline.handle(buy(BTC, 100)); // 400
    pipeline.handle(sell(BTC, 100).setSellPercent(50)); // 200 back, the position stays open
    pipeline.handle(buy(ETH, 10)); // 40% of 1000
    pipeline.handle(buy(ETH, 10)); // the 200 left of the funds: BTC still has 400 locked

    expect(trades().slice(2)).toEqual(["buy ETH/USDT 10 400", "buy ETH/USDT 10 200"]);
    pipeline.handle(sell(ETH, 10));
    expect(pipeline.getStatus(ETH)).toBe(ExecutionStatus.IDLE);
    expect(pipeline.getStatus(BTC)).toBe(ExecutionStatus.EXECUTING);
  });
});

describe("queued orders of several instruments", () => {
  it("a limit order waits for a price of its own instrument", () => {
    const { pipeline, trades } = setUp();

    pipeline.handle(buy(BTC, 90).setOrderKind(OrderKind.limit));
    pipeline.onTicker(makeTicker(5, 1, ETH));
    expect(trades()).toEqual([]);
    pipeline.onTicker(makeTicker(89, 2, BTC));

    expect(trades()).toEqual(["buy BTC/USDT 90 1000"]);
  });

  it("a stop of one position is not fired by the prices of another", () => {
    const { pipeline, trades } = setUp();

    pipeline.handle(buy(BTC, 100));
    pipeline.handle(sell(BTC, 95).setOrderKind(OrderKind.stop));
    pipeline.onTicker(makeTicker(5, 1, ETH));
    expect(trades()).toHaveLength(1);
    pipeline.onTicker(makeTicker(94, 2, BTC));

    expect(trades()[1]).toBe("sell BTC/USDT 95 950");
  });

  it("a trailing stop follows only its own instrument", () => {
    const { pipeline, trades } = setUp();

    pipeline.handle(buy(BTC, 100));
    pipeline.handle(sell(BTC, 100).setOrderKind(OrderKind.stopTrailing).setTrailPercent(10));
    pipeline.onTicker(makeTicker(500, 1, ETH)); // would lift the peak to 500 and fire
    pipeline.onTicker(makeTicker(95, 2, BTC));
    expect(trades()).toHaveLength(1);
    pipeline.onTicker(makeTicker(90, 3, BTC));

    expect(trades()[1]).toBe("sell BTC/USDT 90 900");
  });

  it("an order deferred to the next bar fills on the next bar of its instrument", () => {
    const { pipeline, trades } = setUp({ fillPolicy: new NextBarOpenFill() });

    pipeline.handle(buy(BTC, 100));
    pipeline.onTicker(makeTicker(5, 1, ETH));
    expect(trades()).toEqual([]);
    pipeline.onTicker(makeTicker(101, 2, BTC));

    expect(trades()).toEqual(["buy BTC/USDT 101 1000"]);
  });

  it("each position keeps its own protective stop", () => {
    const { pipeline, trades } = setUp({ buyPercent: 50 });

    pipeline.handle(buy(BTC, 100).setStopPrice(90));
    pipeline.handle(buy(ETH, 10).setStopPrice(9));
    pipeline.onTicker(makeTicker(8, 1, ETH));
    pipeline.onTicker(makeTicker(80, 2, BTC));

    expect(trades().slice(2)).toEqual(["sell ETH/USDT 9 450", "sell BTC/USDT 90 450"]);
  });

  it("a slippage model reads the ticker of the instrument that trades", () => {
    const { pipeline, fills } = setUp({ slippageModel: new BarRangeSlippage(1) });

    pipeline.onTicker(makeTicker(100, 1, BTC)); // high 101
    pipeline.onTicker(makeTicker(10, 2, ETH)); // high 10.1
    pipeline.handle(buy(BTC, 100));

    expect(fills[0]?.price).toBe(101);
    // The fill still happened at the data time of the run, which is the latest point's
    expect(fills[0]?.timestamp).toBe(2);
  });
});

describe("the session of a run over several instruments", () => {
  it("makes each trade from the fills of its own instrument", () => {
    const strategy = new ScriptedStrategy({
      1: (s) => s.send(buy(BTC, 100)),
      2: (s) => s.send(buy(ETH, 10)),
      3: (s) => s.send(sell(BTC, 120)),
      4: (s) => s.send(sell(ETH, 8)),
    });
    const tickers = [
      makeTicker(100, 1, BTC),
      makeTicker(10, 2, ETH),
      makeTicker(120, 3, BTC),
      makeTicker(8, 4, ETH),
    ];

    const result = BacktestRunner.run(strategy, tickers, config({ buyPercent: 50 }));

    expect(result.session.trades.map((t) => [t.instrument, t.entryPrice, t.exitPrice, t.baseAmount])).toEqual([
      [BTC, 100, 120, 5],
      [ETH, 10, 8, 50],
    ]);
    expect(result.session.trades.map((t) => [t.entryTime, t.exitTime])).toEqual([
      [1, 3],
      [2, 4],
    ]);
    expect(result.finalEquity).toBe(1000);
  });
});
