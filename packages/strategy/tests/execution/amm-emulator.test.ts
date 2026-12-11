import { describe, expect, it } from "vitest";
import type { Kline, Ticker } from "@qtsurfer/core";
import type { InstrumentGroupRTIndicator } from "@qtsurfer/indicators";
import { AbstractKlineStrategy } from "../../src/AbstractKlineStrategy";
import { AbstractTickerStrategy } from "../../src/AbstractTickerStrategy";
import { BuySignal } from "../../src/event/signal/BuySignal";
import { OrderKind, type MarketHintSignal } from "../../src/event/signal/MarketHintSignal";
import { SellSignal } from "../../src/event/signal/SellSignal";
import type { BacktestConfig } from "../../src/execution/BacktestConfig";
import { BacktestRunner } from "../../src/execution/BacktestRunner";
import { emulators, EmulatorSpecError } from "../../src/execution/emulator";
import { FeeLeg } from "../../src/execution/FeeLeg";
import { OrderRefusedError } from "../../src/execution/simulation/OrderRefusedError";
import { ORDERS_REFUSED } from "../../src/StrategyNotice";
import { makeTicker } from "../helpers/tickers";

const TOKEN = "TOKEN/SOL";
const NETWORK_FEE = 0.000005;

const resolve = (params: Record<string, unknown>, feeLeg = FeeLeg.QUOTE) =>
  emulators.resolve({ kind: "amm", params }, { buyFeeRate: 0.001, sellFeeRate: 0.001, feeLeg });

const keys = (params: Record<string, unknown>) => Object.keys(resolve(params).resolved.params ?? {});

describe("the amm emulator's parameters", () => {
  it("resolves the curve with its defaults, in one order", () => {
    expect(resolve({ pool: "pumpCurve" }).resolved).toEqual({
      kind: "amm",
      params: {
        pool: "pumpCurve",
        decimals: 6,
        totalSupply: 1_000_000_000,
        curveFeeBps: 125,
        graduation: "refuse",
        networkFee: NETWORK_FEE,
        landing: "worstOfNext",
        barPrice: "average",
        barVolume: "quoteVolume",
      },
    });
    expect(keys({ pool: "pumpCurve", graduation: "continue", maxSlippagePct: 2 })).toEqual([
      "pool", "decimals", "totalSupply", "curveFeeBps", "graduation", "feeTiers", "poolK", "virtualQuote",
      "networkFee", "landing", "barPrice", "barVolume", "maxSlippagePct",
    ]);
  });

  it("resolves the other two pools", () => {
    expect(keys({ pool: "pumpSwap", barPrice: "spot" })).toEqual([
      "pool", "decimals", "totalSupply", "feeTiers", "poolK", "virtualQuote", "networkFee", "landing", "barPrice",
    ]);
    expect(resolve({ pool: "constantProduct", baseReserve: 1000, quoteReserve: 10 }).resolved.params).toMatchObject({
      feeBps: 0,
      baseReserve: 1000,
      quoteReserve: 10,
    });
  });

  it("writes a table of fee tiers in its one spelling", () => {
    const spec = resolve({ pool: "pumpSwap", feeTiers: " 0 : 125, 420.0:120 " }).resolved;

    expect(spec.params?.feeTiers).toBe("0:125,420:120");
    expect(resolve(spec.params as Record<string, unknown>).resolved).toEqual(spec);
  });

  const refusals: [string, Record<string, unknown>, string][] = [
    ["no pool", {}, 'parameter "pool" is required, one of pumpCurve, pumpSwap, constantProduct'],
    ["a parameter of another pool", { pool: "pumpSwap", curveFeeBps: 1 }, '"curveFeeBps" does not apply with pool "pumpSwap"'],
    ["a pool constant on a curve that does not continue", { pool: "pumpCurve", poolK: 1 }, 'unless parameter "graduation" is "continue"'],
    ["a bar volume with the spot price", { pool: "pumpCurve", barPrice: "spot", barVolume: "volume" }, '"barVolume" does not apply with barPrice "spot"'],
    ["a missing reserve", { pool: "constantProduct", baseReserve: 1 }, '"quoteReserve" is required'],
    ["a constant that is not above 0", { pool: "pumpSwap", poolK: 0 }, 'parameter "poolK": 0 must be above 0'],
    ["a slippage limit of 0", { pool: "pumpCurve", maxSlippagePct: 0 }, 'parameter "maxSlippagePct": 0 must be above 0'],
    ["decimals that are not whole", { pool: "pumpCurve", decimals: 6.5 }, 'parameter "decimals": 6.5 is not a whole number'],
    ["decimals out of range", { pool: "pumpCurve", decimals: 10 }, "10 is above the maximum 9"],
    ["tiers that do not start at 0", { pool: "pumpSwap", feeTiers: "5:125" }, "the first tier must start at 0, it starts at 5"],
    ["tiers that do not ascend", { pool: "pumpSwap", feeTiers: "0:125,420:120,420:110" }, "420 follows 420"],
    ["a tier with no fee", { pool: "pumpSwap", feeTiers: "0" }, 'tier "0" is not written fromMarketCap:bps'],
    ["tiers that are not text", { pool: "pumpSwap", feeTiers: 125 }, "expected tiers written"],
    ["reserves of nothing", { pool: "constantProduct", baseReserve: 1e-12, quoteReserve: 1 }, "at least one raw unit"],
  ];

  it.each(refusals)("%s is refused by name", (_what, params, message) => {
    expect(() => resolve(params)).toThrow(EmulatorSpecError);
    expect(() => resolve(params)).toThrow(message);
  });

  it("needs the run's fees on the quote leg", () => {
    expect(() => resolve({ pool: "pumpCurve" }, FeeLeg.RECEIVED)).toThrow(
      "the run's fee leg must be QUOTE, it is RECEIVED",
    );
  });
});

type Script = (point: number, price: number) => MarketHintSignal[];

class ScriptedKlines extends AbstractKlineStrategy {
  private point = 0;
  constructor(private readonly script: Script) {
    super("Scripted");
  }
  protected override setupIndicators(_indicators: InstrumentGroupRTIndicator): void {}
  override update(kline: Kline): void {
    super.update(kline);
    for (const signal of this.script(this.point++, kline.close)) this.emitSignal(signal);
  }
}

class ScriptedTicks extends AbstractTickerStrategy {
  private point = 0;
  constructor(private readonly script: Script) {
    super("Scripted");
  }
  protected override setupIndicators(_indicators: InstrumentGroupRTIndicator): void {}
  override update(ticker: Ticker): void {
    super.update(ticker);
    for (const signal of this.script(this.point++, ticker.last ?? 0)) this.emitSignal(signal);
  }
}

const buy = (price: number) => new BuySignal("T", TOKEN, price);
const sell = (price: number) => new SellSignal("T", TOKEN, price);

/** One-minute bars that close at each price, with a range of 1 % around it. */
const bars = (...closes: number[]): Kline[] =>
  closes.map((close, i) => ({
    instrument: TOKEN,
    open: close,
    high: close * 1.01,
    low: close * 0.99,
    close,
    volume: 1,
    quoteVolume: 1,
    numberOfTrades: 1,
    timestamp: (i + 1) * 60_000,
  }));

const config = (params: Record<string, unknown>, overrides: Partial<BacktestConfig> = {}): BacktestConfig => ({
  initialFunding: 1,
  currency: "SOL",
  feeRate: 0.001,
  feeLeg: FeeLeg.QUOTE,
  emulator: { kind: "amm", params: { pool: "pumpCurve", barPrice: "spot", ...params } },
  ...overrides,
});

describe("a backtest with the amm emulator", () => {
  const at = (script: Record<number, MarketHintSignal[]>) => (point: number) => script[point] ?? [];

  it("fills an order on the next bar, at its worse side", () => {
    const run = BacktestRunner.runKlines(new ScriptedKlines(at({ 0: [buy(1e-7)], 1: [sell(1e-7)] })), bars(1e-7, 2e-7, 3e-7), config({}));

    expect(run.session.fills.map((f) => f.timestamp)).toEqual([120_000, 180_000]);
    // The buy's high and the sell's low, each moved by the swap itself
    expect(run.session.fills[0]!.price).toBeGreaterThan(2e-7 * 1.01);
    expect(run.session.fills[1]!.price).toBeLessThan(3e-7 * 0.99);
  });

  it("fills a ticker at its ask and bid", () => {
    const ticks = [1e-7, 1e-7, 1e-7].map((price, i) => ({
      ...makeTicker(price, (i + 1) * 1000, TOKEN),
      ask: 2e-7,
      bid: 5e-8,
      high: 9e-7,
      low: 1e-9,
    }));

    const run = BacktestRunner.run(new ScriptedTicks(at({ 0: [buy(1e-7)], 1: [sell(1e-7)] })), ticks, config({}));

    expect(run.session.fills.map((f) => f.price > 1e-7)).toEqual([true, false]);
    expect(run.session.fills[0]!.price).toBeLessThan(3e-7);
    expect(run.session.fills[1]!.price).toBeGreaterThan(4e-8);
  });

  it("fills at once with landing immediate, spending what the entry locked", () => {
    const run = BacktestRunner.runKlines(
      new ScriptedKlines(at({ 0: [buy(1e-7)] })),
      bars(1e-7),
      config({ landing: "immediate" }),
    );

    const [fill] = run.session.fills;
    expect(fill!.timestamp).toBe(60_000);
    expect(fill!.counterAmount + fill!.fee).toBeCloseTo(1, 14);
    expect(fill!.fee).toBeCloseTo(fill!.counterAmount * 0.0125 + NETWORK_FEE, 14);
    expect(run.finalBalance).toBeCloseTo(0, 14);
  });

  it("refuses an entry, spends nothing of it and charges only the network fee", () => {
    const strategy = new ScriptedKlines(at({ 0: [buy(3e-8)] }));

    const run = BacktestRunner.runKlines(strategy, bars(3e-8, 3e-8), config({ maxSlippagePct: 0.5 }));

    expect(run.session.fills).toEqual([]);
    expect(run.finalBalance).toBe(1);
    expect(run.finalEquity).toBe(1);
    expect(run.feesByAsset).toEqual({ SOL: NETWORK_FEE });
    expect(run.session.markers.map((m) => m.ignored?.reason)).toEqual(["venue-refused"]);
    expect(run.refusedOrders.byReason).toMatchObject([{ reason: "VENUE_REJECTED", count: 1 }]);
    expect(strategy.getNotices().map((n) => [n.level, n.code])).toContainEqual(["WARN", ORDERS_REFUSED]);
  });

  it("drops an entry whose funds do not cover the network fee before it reaches the venue", () => {
    const run = BacktestRunner.runKlines(
      new ScriptedKlines(at({ 0: [buy(1e-7)] })),
      bars(1e-7, 1e-7),
      config({}, { initialFunding: NETWORK_FEE }),
    );

    expect(run.session.markers.map((m) => m.ignored?.reason)).toEqual(["no-funds"]);
    expect(run.feesByAsset).toEqual({});
    expect(run.refusedOrders.byReason).toEqual([]);
  });

  it.each([
    ["with no network fee and funds under a lamport", { networkFee: 0 }, 5e-10],
    ["with funds that leave under a lamport after the network fee", {}, NETWORK_FEE + 5e-10],
  ])("refuses a buy %s", (_what, params, initialFunding) => {
    const run = BacktestRunner.runKlines(
      new ScriptedKlines(at({ 0: [buy(1e-7)] })),
      bars(1e-7),
      config({ landing: "immediate", ...params }, { initialFunding }),
    );

    expect(run.session.fills).toEqual([]);
    expect(run.refusedOrders.byReason[0]!.firstDetail).toMatch(
      /^the pool cannot price the swap: 0\.0000000004\d+ is less than one lamport$/,
    );
  });

  /** A buy with a stop, then a bar past the curve's end, which graduates the token. */
  const graduated = (script: Record<number, MarketHintSignal[]>, params: Record<string, unknown> = {}) =>
    BacktestRunner.runKlines(
      new ScriptedKlines(at({ 0: [buy(3e-7).setStopPrice(1e-7)], ...script })),
      bars(3e-7, 3e-7, 5e-7, 5e-7, 9e-8),
      config(params),
    );

  it("a refused exit leaves the position open, and the stop that rested with it", () => {
    const run = graduated({ 2: [sell(5e-7)] });

    expect(run.yields).toEqual([]);
    expect(run.refusedOrders.byReason[0]!.firstDetail).toContain("the bonding curve is complete");
    expect(run.leftOpen.instruments[0]!.position).toBeDefined();
    // The stop fires on the last bar and is refused too: it is gone with that
    expect(run.refusedOrders.byReason[0]!.count).toBe(2);
    expect(run.leftOpen.instruments[0]!.restingOrders).toEqual([]);
    expect(run.feesByAsset.SOL).toBeCloseTo(run.session.fills[0]!.fee + 2 * NETWORK_FEE, 14);
  });

  it("a refused sell that executes at once has already withdrawn the attached stop", () => {
    const run = graduated({ 2: [sell(5e-7)] }, { landing: "immediate" });

    expect(run.refusedOrders.byReason[0]!.count).toBe(1);
    expect(run.leftOpen.instruments[0]!.position).toBeDefined();
    expect(run.leftOpen.instruments[0]!.restingOrders).toEqual([]);
  });

  it("withdraws the strategy's own stop for a later sell, even one that is then refused", () => {
    const run = BacktestRunner.runKlines(
      new ScriptedKlines(
        at({ 0: [buy(3e-7)], 1: [sell(1e-8).setOrderKind(OrderKind.stop)], 2: [sell(5e-7)] }),
      ),
      bars(3e-7, 3e-7, 5e-7, 5e-7),
      config({ landing: "immediate" }),
    );

    expect(run.refusedOrders.byReason[0]!.count).toBe(1);
    expect(run.leftOpen.instruments[0]!.restingOrders).toEqual([]);
  });

  it("counts a refusal that a slippage model of the run throws", () => {
    const run = BacktestRunner.runKlines(
      new ScriptedKlines(at({ 0: [buy(1)] })),
      bars(1),
      {
        initialFunding: 1,
        currency: "SOL",
        feeRate: 0,
        slippageModel: {
          adjust: () => {
            throw new OrderRefusedError("closed");
          },
        },
      },
    );

    expect(run.refusedOrders.byReason).toEqual([{ reason: "VENUE_REJECTED", count: 1, firstDetail: "closed" }]);
    expect(run.feesByAsset).toEqual({});
  });

  it("is repeated by the spec of its result", () => {
    const script = () => new ScriptedKlines(at({ 0: [buy(1e-7)], 2: [sell(1e-7)] }));
    const data = bars(1e-7, 1.2e-7, 1.1e-7, 1.3e-7);
    const first = BacktestRunner.runKlines(script(), data, config({ barPrice: "average" }));

    const again = BacktestRunner.runKlines(script(), data, { ...config({}), emulator: first.emulator! });

    expect(again).toEqual(first);
  });
});
