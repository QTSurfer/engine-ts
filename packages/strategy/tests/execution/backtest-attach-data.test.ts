import { describe, expect, it } from "vitest";
import type { Kline, Ticker } from "@qtsurfer/core";
import { AbstractKlineStrategy } from "../../src/AbstractKlineStrategy";
import { AbstractTickerStrategy } from "../../src/AbstractTickerStrategy";
import type { BacktestConfig } from "../../src/execution/BacktestConfig";
import { BacktestRunner } from "../../src/execution/BacktestRunner";
import { StrategyContext } from "../../src/StrategyContext";
import { makeTicker } from "../helpers/tickers";

/**
 * A backtest has no notice to attach a strategy with, so a caller that wants the strategy to be
 * told the `data` of one says what it would have carried, in `BacktestConfig.attachData`. A
 * strategy that sizes or refuses on a score it is attached with can then be tested for those
 * branches, and a sweep, which is a loop over runs of one config, gives every run the same entries.
 */

const BTC = "BTC/USDT";
const T0 = 1_700_000_000_000;
const MINUTE = 60_000;
const NO_FEES: BacktestConfig = { initialFunding: 1000, feeRate: 0, currency: "USDT" };
const RISK_SCORE = "risk.score";
const SIGNAL_SCORE = "signal.score";
/** Above this a strategy attached with a risk score refuses to trade. */
const RISK_LIMIT = 0.8;

/** What a strategy was told, in the order it was told. */
interface Told {
  readonly order: string[];
  readonly attached: StrategyContext[];
  readonly detached: StrategyContext[];
}

function told(): Told {
  return { order: [], attached: [], detached: [] };
}

/**
 * Buys on its first update and sells on its fourth, unless it was attached with a risk score above
 * {@link RISK_LIMIT}: then it refuses to trade. With no score it trades, as without the data.
 */
class ScoredTickerStrategy extends AbstractTickerStrategy {
  readonly calls = told();
  private refused = false;
  private seen = 0;

  constructor() {
    super("Scored");
  }

  override onAttach(context: StrategyContext): void {
    this.calls.order.push("attach");
    this.calls.attached.push(context);
    this.refused = context.hasData(RISK_SCORE) && Number(context.getData(RISK_SCORE)) > RISK_LIMIT;
  }

  override update(ticker: Ticker): void {
    super.update(ticker);
    this.seen++;
    if (this.refused) return;
    if (this.seen === 1) {
      this.emitBuy(ticker.instrument, ticker.last ?? 0);
    } else if (this.seen === 4) {
      this.emitSell(ticker.instrument, ticker.last ?? 0);
    }
  }

  override onDetach(context: StrategyContext): void {
    this.calls.order.push("detach");
    this.calls.detached.push(context);
  }
}

/** The same strategy over bars. */
class ScoredKlineStrategy extends AbstractKlineStrategy {
  readonly calls = told();
  private refused = false;
  private seen = 0;

  constructor() {
    super("Scored");
  }

  override onAttach(context: StrategyContext): void {
    this.calls.order.push("attach");
    this.calls.attached.push(context);
    this.refused = context.hasData(RISK_SCORE) && Number(context.getData(RISK_SCORE)) > RISK_LIMIT;
  }

  override update(kline: Kline): void {
    super.update(kline);
    this.seen++;
    if (this.refused) return;
    if (this.seen === 1) {
      this.emitBuy(kline.instrument, kline.close);
    } else if (this.seen === 4) {
      this.emitSell(kline.instrument, kline.close);
    }
  }

  override onDetach(context: StrategyContext): void {
    this.calls.order.push("detach");
    this.calls.detached.push(context);
  }
}

/** Five ticks rising 100 to 140, one minute apart from `T0`. */
function risingTickers(): Ticker[] {
  return Array.from({ length: 5 }, (_, i) => makeTicker(100 + i * 10, T0 + i * MINUTE, BTC));
}

/** Five flat one-minute bars rising 100 to 140, stamped with their close time. */
function risingBars(): Kline[] {
  return Array.from({ length: 5 }, (_, i) => {
    const close = 100 + i * 10;
    return {
      instrument: BTC,
      open: close,
      high: close,
      low: close,
      close,
      volume: 1,
      quoteVolume: close,
      numberOfTrades: 1,
      timestamp: T0 + i * MINUTE + MINUTE - 1,
    };
  });
}

/** Every entry of a context, in the order its keys come. */
function entriesOf(context: StrategyContext): [string, string][] {
  return Array.from({ length: context.getDataCount() }, (_, i) => {
    const key = context.getDataKey(i);
    return [key, context.getData(key)];
  });
}

/** What a context says about its source, without the data. */
function withoutData(context: StrategyContext) {
  return {
    id: context.getId(),
    venueType: context.getVenueType(),
    exchange: context.getExchange(),
    segment: context.getSegment(),
    type: context.getType(),
    instruments: context.instrumentList().map((instrument) => instrument.symbol()),
    warmingUp: context.isWarmingUp(),
  };
}

function withData(data: BacktestConfig["attachData"]): BacktestConfig {
  return { ...NO_FEES, attachData: data };
}

describe("the data a backtest attaches a strategy with", () => {
  const HIGH_RISK = { [RISK_SCORE]: "0.9", [SIGNAL_SCORE]: "0.4" };

  it("a ticker run hands the entries to onAttach, read in key order", () => {
    const strategy = new ScoredTickerStrategy();

    BacktestRunner.run(strategy, risingTickers(), withData({ [SIGNAL_SCORE]: "0.4", [RISK_SCORE]: "0.9" }));

    const context = strategy.calls.attached[0];
    expect(context.getDataCount()).toBe(2);
    expect(entriesOf(context)).toEqual([
      [RISK_SCORE, "0.9"],
      [SIGNAL_SCORE, "0.4"],
    ]);
    expect(context.hasData(RISK_SCORE)).toBe(true);
    expect(context.hasData("other")).toBe(false);
    expect(context.getData("other")).toBe("");
  });

  it("a bar run hands them over as well", () => {
    const strategy = new ScoredKlineStrategy();

    BacktestRunner.runKlines(strategy, risingBars(), withData(HIGH_RISK));

    expect(entriesOf(strategy.calls.attached[0])).toEqual([
      [RISK_SCORE, "0.9"],
      [SIGNAL_SCORE, "0.4"],
    ]);
  });

  it("takes the entries as a Map too", () => {
    const strategy = new ScoredTickerStrategy();

    BacktestRunner.run(strategy, risingTickers(), withData(new Map([[RISK_SCORE, "0.9"]])));

    expect(entriesOf(strategy.calls.attached[0])).toEqual([[RISK_SCORE, "0.9"]]);
  });

  it("the context the strategy is detached with keeps them", () => {
    const strategy = new ScoredTickerStrategy();

    BacktestRunner.run(strategy, risingTickers(), withData(HIGH_RISK));

    expect(strategy.calls.detached).toHaveLength(1);
    expect(entriesOf(strategy.calls.detached[0])).toEqual(entriesOf(strategy.calls.attached[0]));
  });

  it("a strategy that refuses above a risk score refuses with the data and trades without it", () => {
    const refusing = new ScoredTickerStrategy();
    const trading = new ScoredTickerStrategy();

    const refused = BacktestRunner.run(refusing, risingTickers(), withData(HIGH_RISK));
    const traded = BacktestRunner.run(trading, risingTickers(), NO_FEES);

    expect(refused.yields).toHaveLength(0);
    expect(traded.yields).toHaveLength(1);
  });

  it("a score under the limit leaves the strategy trading", () => {
    const strategy = new ScoredTickerStrategy();

    const result = BacktestRunner.run(strategy, risingTickers(), withData({ [RISK_SCORE]: "0.5" }));

    expect(result.yields).toHaveLength(1);
  });

  it("the same holds over bars", () => {
    const refusing = new ScoredKlineStrategy();
    const trading = new ScoredKlineStrategy();

    const refused = BacktestRunner.runKlines(refusing, risingBars(), withData(HIGH_RISK));
    const traded = BacktestRunner.runKlines(trading, risingBars(), NO_FEES);

    expect(refused.yields).toHaveLength(0);
    expect(traded.yields).toHaveLength(1);
  });

  it("the rest of the context is what it is without the data", () => {
    const without = new ScoredTickerStrategy();
    const given = new ScoredTickerStrategy();

    BacktestRunner.run(without, risingTickers(), NO_FEES);
    BacktestRunner.run(given, risingTickers(), withData(HIGH_RISK));

    expect(withoutData(given.calls.attached[0])).toEqual(withoutData(without.calls.attached[0]));
    expect(withoutData(given.calls.detached[0])).toEqual(withoutData(without.calls.detached[0]));
  });

  it("data a strategy ignores changes nothing in the run", () => {
    const without = BacktestRunner.run(new ScoredTickerStrategy(), risingTickers(), NO_FEES);
    const given = BacktestRunner.run(
      new ScoredTickerStrategy(),
      risingTickers(),
      withData({ [SIGNAL_SCORE]: "0.4" }),
    );

    expect(given.yields).toHaveLength(without.yields.length);
    expect(given.finalEquity).toBe(without.finalEquity);
    expect(given.finalBalance).toBe(without.finalBalance);
    expect(given.totalTicks).toBe(without.totalTicks);
  });
});

describe("a run given no data", () => {
  it.each([
    ["no attachData", undefined],
    ["null", null],
    ["an empty object", {}],
    ["an empty Map", new Map<string, string>()],
  ])("%s leaves the context without data", (_, data) => {
    const strategy = new ScoredTickerStrategy();

    BacktestRunner.run(strategy, risingTickers(), withData(data));

    for (const context of [...strategy.calls.attached, ...strategy.calls.detached]) {
      expect(context.getDataCount()).toBe(0);
      expect(context.hasData(RISK_SCORE)).toBe(false);
    }
  });
});

describe("a sweep of runs given the same config", () => {
  it("gives every run the same entries", () => {
    const config = withData({ [RISK_SCORE]: "0.9", [SIGNAL_SCORE]: "0.4" });
    const created = Array.from({ length: 3 }, () => new ScoredTickerStrategy());

    created.forEach((strategy) => BacktestRunner.run(strategy, risingTickers(), config));

    for (const strategy of created) {
      expect(entriesOf(strategy.calls.attached[0])).toEqual([
        [RISK_SCORE, "0.9"],
        [SIGNAL_SCORE, "0.4"],
      ]);
    }
  });

  it("a single run and a run of a sweep agree on the same vector", () => {
    const config = withData({ [RISK_SCORE]: "0.9" });
    const single = BacktestRunner.run(new ScoredTickerStrategy(), risingTickers(), config);

    const sweep = [config, config].map((c) => BacktestRunner.run(new ScoredTickerStrategy(), risingTickers(), c));

    for (const result of sweep) {
      expect(result.yields).toHaveLength(single.yields.length);
      expect(result.finalEquity).toBe(single.finalEquity);
    }
  });

  it("a strategy run again is attached again with the data", () => {
    const strategy = new ScoredTickerStrategy();
    const config = withData({ [RISK_SCORE]: "0.9" });

    BacktestRunner.run(strategy, risingTickers(), config);
    BacktestRunner.run(strategy, risingTickers(), config);

    expect(strategy.calls.attached).toHaveLength(2);
    for (const context of strategy.calls.attached) {
      expect(entriesOf(context)).toEqual([[RISK_SCORE, "0.9"]]);
    }
  });

  it("the entries are copied when the run starts: a later change to the object does not reach the context", () => {
    const data: Record<string, string> = { [RISK_SCORE]: "0.9" };
    const strategy = new ScoredTickerStrategy();

    BacktestRunner.run(strategy, risingTickers(), withData(data));
    data[RISK_SCORE] = "0.1";
    data[SIGNAL_SCORE] = "0.4";

    expect(entriesOf(strategy.calls.attached[0])).toEqual([[RISK_SCORE, "0.9"]]);
    expect(entriesOf(strategy.calls.detached[0])).toEqual([[RISK_SCORE, "0.9"]]);
  });
});

describe("data that is not text", () => {
  it("fails the run with a TypeError before any hook runs", () => {
    const strategy = new ScoredTickerStrategy();
    const config = withData({ [RISK_SCORE]: 0.9 as unknown as string });

    expect(() => BacktestRunner.run(strategy, risingTickers(), config)).toThrow(TypeError);
    expect(() => BacktestRunner.run(strategy, risingTickers(), config)).toThrow(RISK_SCORE);
    expect(strategy.calls.order).toEqual([]);
  });

  it("fails a bar run the same way", () => {
    const strategy = new ScoredKlineStrategy();
    const config = withData(new Map([[RISK_SCORE, null as unknown as string]]));

    expect(() => BacktestRunner.runKlines(strategy, risingBars(), config)).toThrow(TypeError);
    expect(strategy.calls.order).toEqual([]);
  });

  it("a failed run leaves the next one alone", () => {
    const failing = new ScoredTickerStrategy();
    const healthy = new ScoredTickerStrategy();

    expect(() =>
      BacktestRunner.run(failing, risingTickers(), withData({ [RISK_SCORE]: 1 as unknown as string })),
    ).toThrow(TypeError);
    BacktestRunner.run(healthy, risingTickers(), NO_FEES);

    expect(healthy.calls.order).toEqual(["attach", "detach"]);
  });
});
