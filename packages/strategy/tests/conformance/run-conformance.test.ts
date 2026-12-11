import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { Kline } from "@qtsurfer/core";
import type { InstrumentGroupRTIndicator } from "@qtsurfer/indicators";
import { AbstractKlineStrategy } from "../../src/AbstractKlineStrategy";
import { BuySignal } from "../../src/event/signal/BuySignal";
import { OrderKind } from "../../src/event/signal/MarketHintSignal";
import { SellSignal } from "../../src/event/signal/SellSignal";
import type { BacktestConfig } from "../../src/execution/BacktestConfig";
import { BacktestRunner } from "../../src/execution/BacktestRunner";
import type { EmulatorSpec } from "../../src/execution/emulator/EmulatorSpec";

/**
 * Whole runs of the Java engine: bars and scripted signals in, and the fills, refused signals,
 * fees, yields and final equity it produced. See fixtures/README.md.
 */

const FIXTURES = [
  "run-two-instruments-all-in",
  "run-two-instruments-lock-50",
  "run-two-instruments-lock-60",
  "run-classic-maker-taker-slippage",
  "run-amm-lone-swap-average",
  "run-amm-lone-swap-spot",
  "run-amm-refused-slippage",
  "run-amm-refused-vault",
  "run-amm-graduation-refuse",
  "run-amm-graduation-continue",
  "run-amm-curve-floor",
  "run-resting-buy-replaced",
  "run-resting-buy-then-sell-same-bar",
  "run-resting-limit-buy-never-then-sell",
  "run-resting-market-buy-withdraws-limit-buy",
  "run-resting-market-sell-withdraws-limit-sell",
  "run-resting-sell-replaced",
  "run-resting-sell-then-buy-same-bar",
  "run-resting-stop-buy",
  "run-resting-stop-fires-with-limit-sell-resting",
  "run-resting-trailing-sell-replaces-limit-sell",
  "run-resting-two-instruments-resting-all-in",
  "run-resting-two-instruments-resting-lock-60",
  "run-amm-resting-buy-then-sell-same-bar",
  "run-amm-resting-buy-twice-same-bar",
  "run-amm-resting-sell-then-buy-same-bar",
  "run-amm-resting-sell-withdraws-stop",
  "run-amm-resting-two-instruments-lock-60",
  "run-resting-multi-sell-then-buy",
  "run-resting-attached-stop-and-trailing-same-bar",
  "run-resting-attached-stop-and-strategy-stop-same-bar",
  "run-amm-resting-attached-stop-and-sell-same-bar",
];

/** The Java numbers are exact decimals; this engine computes in floating point. */
const RELATIVE_TOLERANCE = 1e-12;

class ScriptedKlineStrategy extends AbstractKlineStrategy {
  private bar = 0;

  constructor(private readonly signals: any[]) {
    super("ScriptedStrategy");
  }

  protected override setupIndicators(_indicators: InstrumentGroupRTIndicator): void {}

  override update(kline: Kline): void {
    super.update(kline);
    for (const signal of this.signals.filter((s) => s.barIndex === this.bar)) {
      const Signal = signal.side === "buy" ? BuySignal : SellSignal;
      const order = new Signal(this.strategyName, signal.instrument, Number(signal.price));
      if (signal.trailPercent !== undefined) order.setTrailPercent(Number(signal.trailPercent));
      if (signal.stopPrice !== undefined) order.setStopPrice(Number(signal.stopPrice));
      if (signal.sellPercent !== undefined) order.setSellPercent(Number(signal.sellPercent));
      this.emitSignal(order.setOrderKind(signal.orderKind ?? OrderKind.market));
    }
    this.bar++;
  }
}

function toKline(bar: any): Kline {
  return {
    instrument: bar.instrument,
    open: Number(bar.open),
    high: Number(bar.high),
    low: Number(bar.low),
    close: Number(bar.close),
    volume: Number(bar.volume),
    quoteVolume: Number(bar.quoteVolume),
    numberOfTrades: 0,
    timestamp: Date.parse(bar.timestamp),
  };
}

/** A spec as a fixture writes it, with its numbers as decimal strings. */
function toSpec(spec: any): EmulatorSpec {
  const params = Object.entries<string>(spec.params).map(([name, value]) => [
    name,
    Number.isNaN(Number(value)) ? value : Number(value),
  ]);
  return { kind: spec.kind, params: Object.fromEntries(params) };
}

function toConfig(config: any): BacktestConfig {
  const out: BacktestConfig = {
    initialFunding: Number(config.funding.amount),
    currency: config.funding.asset,
    feeRate: Number(config.fees.buyRate),
    feeRateSell: Number(config.fees.sellRate),
  };
  if (config.percentAmountToLock !== null) out.buyPercent = Number(config.percentAmountToLock);
  if (config.emulator !== undefined) out.emulator = toSpec(config.emulator);
  out.feeLeg = config.feeLeg;
  return out;
}

function expectAmount(actual: number | undefined, canonical: string, label: string): void {
  const expected = Number(canonical);
  expect(actual, label).toBeDefined();
  expect(Math.abs((actual as number) - expected), `${label}: ${actual} for ${canonical}`).toBeLessThanOrEqual(
    Math.abs(expected) * RELATIVE_TOLERANCE,
  );
}

describe("conformance with whole runs of the Java engine", () => {
  it.each(FIXTURES)("%s", (name) => {
    const fixture = JSON.parse(readFileSync(new URL(`./fixtures/${name}.json`, import.meta.url), "utf-8"));
    const expected = fixture.expected.canonical;

    const strategy = new ScriptedKlineStrategy(fixture.signals);
    if (fixture.config.multiEntry) strategy.setMultiEntryEnabled(true);
    const result = BacktestRunner.runKlines(
      strategy,
      fixture.bars.map(toKline),
      toConfig(fixture.config),
    );

    const { markers } = result.session;
    // The Java runs list no fill for the stop an entry attached: its numbers are in the yields. A
    // fixture names the bars on which one fills
    const stopTimes: number[] = (fixture.attachedStopFills ?? []).map((i: number) => Date.parse(fixture.bars[i].timestamp));
    const attached = result.session.fills.filter(
      (f) => f.side === "sell" && f.orderKind === OrderKind.stop && stopTimes.includes(f.timestamp),
    );
    expect(attached).toHaveLength(stopTimes.length);
    const fills = result.session.fills.filter((f) => !attached.includes(f));
    expect(fills.map((f) => [f.timestamp, f.instrument, f.side, f.feeAsset])).toEqual(
      expected.fills.map((f: any) => [Date.parse(f.timestamp), f.instrument, f.side, f.feeAsset]),
    );
    expected.fills.forEach((f: any, i: number) => {
      expectAmount(fills[i]?.price, f.price, `fill ${i} price`);
      expectAmount(fills[i]?.baseAmount, f.base, `fill ${i} base`);
      // A swap gives whole raw units of the token, so what a pool trades is the same to the last one
      if (fixture.config.emulator?.kind === "amm") expect(fills[i]?.baseAmount, `fill ${i} base`).toBe(Number(f.base));
      expectAmount(fills[i]?.counterAmount, f.quote, `fill ${i} quote`);
      expectAmount(fills[i]?.fee, f.fee, `fill ${i} fee`);
    });

    // A marker sits where the signal was emitted; the order of a pool is refused where it lands
    // The Java runs say nothing of an order that was withdrawn, so a `cancelled` one is no refusal here
    const refused = markers.filter((m) => m.ignored && m.ignored.reason !== "cancelled");
    expect(refused.map((m) => [m.timestamp, m.instrument, m.kind])).toEqual(
      expected.refusals.map((r: any) => [
        Date.parse(fixture.bars[r.signalBarIndex]?.timestamp ?? r.timestamp),
        r.instrument,
        r.side,
      ]),
    );
    const venue = expected.refusals.filter((r: any) => r.reasonCode === "VENUE_REJECTED");
    expect(result.refusedOrders.byReason).toEqual(
      venue.length === 0 ? [] : [{ reason: "VENUE_REJECTED", count: venue.length, firstDetail: venue[0].reason }],
    );

    // This engine lists an asset it charged nothing, which the Java runs leave out
    const charged = Object.keys(result.feesByAsset).filter((asset) => result.feesByAsset[asset] !== 0);
    expect(charged.sort()).toEqual(Object.keys(expected.feesByAsset).sort());
    for (const [asset, fee] of Object.entries(expected.feesByAsset)) {
      expectAmount(result.feesByAsset[asset], fee as string, `fees in ${asset}`);
    }

    expect(result.yields.map((y) => [y.timestamp, y.instrument])).toEqual(
      expected.yields.map((y: any) => [Date.parse(y.timestamp), y.instrument]),
    );
    expected.yields.forEach((y: any, i: number) => {
      // Of a position with several entries the Java yield states the first one's cost as its input,
      // this engine all of them: what they agree on is what was gained
      if (fixture.config.multiEntry) {
        expectAmount((result.yields[i]?.output ?? NaN) - (result.yields[i]?.input ?? NaN), y.yield, `yield ${i}`);
        return;
      }
      expectAmount(result.yields[i]?.input, y.input, `yield ${i} input`);
      expectAmount(result.yields[i]?.output, y.output, `yield ${i} output`);
    });
    expectAmount(result.finalEquity, expected.finalEquity, "final equity");
    expect(result.emulator).toEqual(expected.emulator && toSpec(expected.emulator));
  });
});
