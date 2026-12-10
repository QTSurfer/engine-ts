import { describe, expect, it } from "vitest";
import type { Ticker } from "@qtsurfer/core";
import { AbstractTickerStrategy } from "../../src/AbstractTickerStrategy";
import type { MarketHintSignal } from "../../src/event/signal/MarketHintSignal";
import { OrderKind } from "../../src/event/signal/MarketHintSignal";
import type { BacktestConfig } from "../../src/execution/BacktestConfig";
import { BacktestRunner } from "../../src/execution/BacktestRunner";
import { describeLeftOpen, NOTHING_LEFT_OPEN } from "../../src/execution/LeftOpen";
import { FeeLeg } from "../../src/execution/FeeLeg";
import { NextBarOpenFill } from "../../src/execution/simulation/FillPolicy";
import { StrategyContext } from "../../src/StrategyContext";
import { makeTicker } from "../helpers/tickers";

/**
 * A detach ends what the strategy is given, and nothing else: an order that is already at the
 * simulated venue lands whether or not the strategy still listens, and a run that ends with
 * something open says so, with no fill made up for it.
 */

const BTC = "BTC/USDT";
const ETH = "ETH/USDT";
const T0 = 1_700_000_000_000;
const MINUTE = 60_000;
const NO_FEES: BacktestConfig = { initialFunding: 1000, feeRate: 0, currency: "USDT" };

type Step = (strategy: Script, ticker: Ticker) => void;

/** Does what it is told on the n-th data point of BTC. */
class Script extends AbstractTickerStrategy {
  attachment: StrategyContext | undefined;
  onDetachStep: Step | undefined;
  private count = 0;
  private lastTicker: Ticker | undefined;

  constructor(private readonly steps: Record<number, Step>) {
    super("Script");
  }

  override onAttach(context: StrategyContext): void {
    this.attachment = context;
  }

  override update(ticker: Ticker): void {
    super.update(ticker);
    this.lastTicker = ticker;
    if (ticker.instrument !== BTC) return;
    this.count++;
    this.steps[this.count]?.(this, ticker);
  }

  override onDetach(): void {
    if (this.onDetachStep !== undefined && this.lastTicker !== undefined) {
      this.onDetachStep(this, this.lastTicker);
    }
  }

  buy(instrument: string, price: number): MarketHintSignal {
    const signal = this.createBuySignal(instrument, price);
    this.emitSignal(signal);
    return signal;
  }

  sell(instrument: string, price: number): MarketHintSignal {
    const signal = this.createSellSignal(instrument, price);
    this.emitSignal(signal);
    return signal;
  }

  buyWithStop(instrument: string, price: number, stop: number): void {
    this.emitSignal(this.createBuySignal(instrument, price).setStopPrice(stop));
  }

  place(signal: MarketHintSignal): void {
    this.emitSignal(signal);
  }

  signalSell(instrument: string, price: number): MarketHintSignal {
    return this.createSellSignal(instrument, price);
  }

  signalBuy(instrument: string, price: number): MarketHintSignal {
    return this.createBuySignal(instrument, price);
  }

  detachInstrument(instrument: string): void {
    this.detach(instrument);
  }

  detachEverything(): void {
    if (this.attachment !== undefined) this.detach(this.attachment);
  }
}

/** BTC at the given prices, one a minute. */
function btc(...prices: number[]): Ticker[] {
  return prices.map((price, i) => makeTicker(price, T0 + i * MINUTE, BTC));
}

function trade(yields: readonly { input: number; output: number; timestamp: number }[]) {
  return yields.map((y) => [y.input, y.output, y.timestamp]);
}

describe("a detach lets what rests at the venue resolve", () => {
  it("a stop armed before the detach fills on a later point of the instrument", () => {
    const steps = (detach: boolean): Record<number, Step> => ({
      1: (s, t) => s.buyWithStop(BTC, t.last ?? 0, 90),
      2: (s) => {
        if (detach) s.detachInstrument(BTC);
      },
    });
    const prices = btc(100, 95, 89, 88);

    const kept = BacktestRunner.run(new Script(steps(false)), prices, NO_FEES);
    const detached = BacktestRunner.run(new Script(steps(true)), prices, NO_FEES);

    expect(kept.yields).toHaveLength(1);
    expect(trade(detached.yields)).toEqual(trade(kept.yields));
    expect(detached.totalTicks).toBe(2); // the strategy was given two points; the venue saw a third
    expect(detached.leftOpen).toEqual(NOTHING_LEFT_OPEN);
  });

  it("an exit the venue lands on a later point is not lost when the strategy detaches everything", () => {
    const config: BacktestConfig = { ...NO_FEES, fillPolicy: new NextBarOpenFill() };
    const steps = (detach: boolean): Record<number, Step> => ({
      1: (s, t) => void s.buy(BTC, t.last ?? 0),
      3: (s, t) => {
        s.sell(BTC, t.last ?? 0);
        if (detach) s.detachEverything();
      },
    });
    const prices = btc(100, 101, 110, 120, 130, 140);

    const kept = BacktestRunner.run(new Script(steps(false)), prices, config);
    const detached = BacktestRunner.run(new Script(steps(true)), prices, config);

    expect(kept.yields).toHaveLength(1);
    expect(trade(detached.yields)).toEqual(trade(kept.yields));
    expect(detached.totalTicks).toBe(3);
    expect(detached.leftOpen).toEqual(NOTHING_LEFT_OPEN);
  });

  it("a detach with nothing pending ends the run at the next point and reports the position", () => {
    const strategy = new Script({
      1: (s, t) => void s.buy(BTC, t.last ?? 0),
      2: (s) => s.detachEverything(),
    });

    const result = BacktestRunner.run(strategy, btc(100, 105, 110, 115), NO_FEES);

    expect(result.totalTicks).toBe(2);
    expect(result.yields).toHaveLength(0);
    expect(result.leftOpen.instruments).toEqual([
      { instrument: BTC, position: { side: "buy", amount: 10, averageEntryPrice: 100, entries: 1 }, restingOrders: [] },
    ]);
  });

  it("a stop that never fires keeps the run going to the end of the data, and the position is reported", () => {
    const strategy = new Script({
      1: (s, t) => s.buyWithStop(BTC, t.last ?? 0, 50),
      2: (s) => s.detachEverything(),
    });
    const prices = btc(100, 105, 110, 115, 120);

    const result = BacktestRunner.run(strategy, prices, NO_FEES);

    expect(result.totalTicks).toBe(2);
    expect(result.yields).toHaveLength(0);
    // The clock followed the points the venue was shown, to the last one
    expect(strategy.lastEventTimestamp).toBe(prices[4]?.timestamp);
    // The position and the stop the entry attached, which rests at the venue like any other order
    expect(result.leftOpen.instruments).toHaveLength(1);
    expect(result.leftOpen.instruments[0]?.position?.amount).toBe(10);
    expect(result.leftOpen.instruments[0]?.restingOrders).toEqual([
      { side: "sell", kind: "stop", amount: 10, price: 50 },
    ]);
  });

  it("once the stop has filled the run ends, and the venue is shown no more", () => {
    const strategy = new Script({
      1: (s, t) => s.buyWithStop(BTC, t.last ?? 0, 90),
      2: (s) => s.detachEverything(),
    });
    const prices = btc(100, 95, 89, 88, 87);

    const result = BacktestRunner.run(strategy, prices, NO_FEES);

    expect(result.yields).toHaveLength(1);
    expect(result.totalTicks).toBe(2);
    // The stop filled on the third point; the clock stays where that fill left it
    expect(strategy.lastEventTimestamp).toBe(prices[2]?.timestamp);
  });

  it("another instrument goes on being given to the strategy while the detached one is watched", () => {
    const steps: Record<number, Step> = {
      1: (s, t) => s.buyWithStop(BTC, t.last ?? 0, 90),
      2: (s) => s.detachInstrument(BTC),
    };
    const strategy = new Script(steps);
    const data = [
      makeTicker(100, T0, BTC),
      makeTicker(500, T0, ETH),
      makeTicker(95, T0 + MINUTE, BTC),
      makeTicker(500, T0 + MINUTE, ETH),
      makeTicker(89, T0 + 2 * MINUTE, BTC),
      makeTicker(500, T0 + 2 * MINUTE, ETH),
      makeTicker(88, T0 + 3 * MINUTE, BTC),
      makeTicker(500, T0 + 3 * MINUTE, ETH),
    ];

    const result = BacktestRunner.run(strategy, data, NO_FEES);

    expect(result.yields).toHaveLength(1); // the stop of BTC fired on a point of BTC
    expect(result.totalTicks).toBe(2 + 4); // two of BTC, every one of ETH
  });
});

describe("what a run leaves open", () => {
  it("a run that ends flat leaves nothing", () => {
    const strategy = new Script({
      1: (s, t) => void s.buy(BTC, t.last ?? 0),
      2: (s, t) => void s.sell(BTC, t.last ?? 0),
    });

    const result = BacktestRunner.run(strategy, btc(100, 110, 120), NO_FEES);

    expect(result.yields).toHaveLength(1);
    expect(result.leftOpen).toEqual(NOTHING_LEFT_OPEN);
    expect(describeLeftOpen(result.leftOpen)).toBe("");
  });

  it("a run without any data leaves nothing", () => {
    const result = BacktestRunner.run(new Script({}), [], NO_FEES);

    expect(result.leftOpen).toEqual(NOTHING_LEFT_OPEN);
  });

  it("the position is reported net of the fee in base, and gross when the fee is in quote", () => {
    const received = BacktestRunner.run(
      new Script({ 1: (s, t) => void s.buy(BTC, t.last ?? 0) }),
      btc(100, 100),
      { ...NO_FEES, feeRate: 0.01 },
    );
    const quote = BacktestRunner.run(
      new Script({ 1: (s, t) => void s.buy(BTC, t.last ?? 0) }),
      btc(100, 100),
      { ...NO_FEES, feeRate: 0.01, feeLeg: FeeLeg.QUOTE },
    );

    // All-in 1000 at 100 is 10 base, 0.1 of it paid as the fee
    expect(received.leftOpen.instruments[0]?.position?.amount).toBeCloseTo(9.9, 12);
    expect(quote.leftOpen.instruments[0]?.position?.amount).toBeCloseTo(1000 / 1.01 / 100, 12);
  });

  it("a position of two entries is one position with two entries at their average price", () => {
    const strategy = new Script({
      1: (s, t) => void s.buy(BTC, t.last ?? 0),
      2: (s, t) => void s.buy(BTC, t.last ?? 0),
    });
    strategy.setMultiEntryEnabled(true);

    const result = BacktestRunner.run(strategy, btc(100, 200, 200), { ...NO_FEES, buyPercent: 50 });

    const position = result.leftOpen.instruments[0]?.position;
    expect(position?.entries).toBe(2);
    // 500 at 100 buys 5, and 500 at 200 buys 2.5: 1000 for 7.5
    expect(position?.amount).toBeCloseTo(7.5, 12);
    expect(position?.averageEntryPrice).toBeCloseTo(1000 / 7.5, 12);
  });

  it("the resting orders are listed with their kind, level and size", () => {
    const strategy = new Script({
      1: (s, t) => void s.buy(BTC, t.last ?? 0),
      2: (s, t) => {
        s.place(s.signalSell(BTC, 1000).setOrderKind(OrderKind.limit));
        s.place(s.signalSell(BTC, t.last ?? 0).setOrderKind(OrderKind.stopTrailing).setTrailPercent(5));
        s.place(s.signalSell(BTC, 50).setOrderKind(OrderKind.stop));
      },
    });

    const result = BacktestRunner.run(strategy, btc(100, 110, 111), NO_FEES);

    expect(result.yields).toHaveLength(0);
    const entry = result.leftOpen.instruments[0];
    expect(entry?.position?.amount).toBe(10);
    expect(entry?.restingOrders).toEqual([
      { side: "sell", kind: "limit", amount: 10, price: 1000 },
      { side: "sell", kind: "stopTrailing", amount: 10, trailPercent: 5 },
      { side: "sell", kind: "stop", amount: 10, price: 50 },
    ]);
    expect(describeLeftOpen(result.leftOpen)).toBe(
      "BTC/USDT long position of 10 BTC (average entry price 100, 1 entry), resting orders: " +
        "sell limit 10 BTC at 1000, sell stopTrailing 10 BTC trailing 5%, sell stop 10 BTC at 50",
    );
  });

  it("a buy that rests has no size yet, and a trail by distance says so", () => {
    const strategy = new Script({
      1: (s) => {
        s.place(s.signalBuy(BTC, 10).setOrderKind(OrderKind.limit));
        s.place(s.signalBuy(BTC, 200).setOrderKind(OrderKind.stopTrailing).setTrailDistance(3));
      },
    });

    const result = BacktestRunner.run(strategy, btc(100, 101), NO_FEES);

    expect(result.leftOpen.instruments).toEqual([
      {
        instrument: BTC,
        restingOrders: [
          { side: "buy", kind: "limit", price: 10 },
          { side: "buy", kind: "stopTrailing", trailDistance: 3 },
        ],
      },
    ]);
    expect(describeLeftOpen(result.leftOpen)).toBe(
      "BTC/USDT resting orders: buy limit at 10, buy stopTrailing trailing by 3",
    );
  });

  it("an order the fill policy lands on a later point rests when the data ends", () => {
    const strategy = new Script({ 1: (s, t) => void s.buy(BTC, t.last ?? 0) });

    const result = BacktestRunner.run(strategy, btc(100), { ...NO_FEES, fillPolicy: new NextBarOpenFill() });

    expect(result.yields).toHaveLength(0);
    expect(result.leftOpen.instruments[0]?.restingOrders).toEqual([{ side: "buy", kind: "market" }]);
  });

  it("the instruments come in symbol order", () => {
    const strategy = new Script({
      1: (s, t) => {
        s.buy(ETH, 50);
        s.buy(BTC, t.last ?? 0);
      },
    });
    const data = [makeTicker(50, T0, ETH), makeTicker(100, T0, BTC), makeTicker(50, T0 + MINUTE, ETH)];

    const result = BacktestRunner.run(strategy, data, { ...NO_FEES, buyPercent: 40 });

    expect(result.leftOpen.instruments.map((entry) => entry.instrument)).toEqual([BTC, ETH]);
  });

  it("an exit placed in onDetach is a trade, and what is left is read after it", () => {
    const strategy = new Script({ 1: (s, t) => void s.buy(BTC, t.last ?? 0) });
    strategy.onDetachStep = (s, t) => void s.sell(BTC, t.last ?? 0);

    const result = BacktestRunner.run(strategy, btc(100, 120), NO_FEES);

    expect(result.yields).toHaveLength(1);
    expect(result.leftOpen).toEqual(NOTHING_LEFT_OPEN);
  });

  it("an exit that onDetach places on a venue that lands it later is listed as resting", () => {
    const strategy = new Script({ 1: (s, t) => void s.buy(BTC, t.last ?? 0) });
    strategy.onDetachStep = (s, t) => void s.sell(BTC, t.last ?? 0);

    const result = BacktestRunner.run(strategy, btc(100, 100, 120), { ...NO_FEES, fillPolicy: new NextBarOpenFill() });

    expect(result.yields).toHaveLength(0);
    expect(result.leftOpen.instruments[0]?.restingOrders).toEqual([{ side: "sell", kind: "market", amount: 10 }]);
  });
});
