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

    const result = BacktestRunner.runKlines(
      new ScriptedKlineStrategy(fixture.signals),
      fixture.bars.map(toKline),
      toConfig(fixture.config),
    );

    const { fills, markers } = result.session;
    expect(fills.map((f) => [f.timestamp, f.instrument, f.side, f.feeAsset])).toEqual(
      expected.fills.map((f: any) => [Date.parse(f.timestamp), f.instrument, f.side, f.feeAsset]),
    );
    expected.fills.forEach((f: any, i: number) => {
      expectAmount(fills[i]?.price, f.price, `fill ${i} price`);
      expectAmount(fills[i]?.baseAmount, f.base, `fill ${i} base`);
      expectAmount(fills[i]?.counterAmount, f.quote, `fill ${i} quote`);
      expectAmount(fills[i]?.fee, f.fee, `fill ${i} fee`);
    });

    expect(markers.filter((m) => m.ignored).map((m) => [m.timestamp, m.instrument, m.kind])).toEqual(
      expected.refusals.map((r: any) => [Date.parse(r.timestamp), r.instrument, r.side]),
    );

    expect(Object.keys(result.feesByAsset).sort()).toEqual(Object.keys(expected.feesByAsset).sort());
    for (const [asset, fee] of Object.entries(expected.feesByAsset)) {
      expectAmount(result.feesByAsset[asset], fee as string, `fees in ${asset}`);
    }

    expect(result.yields.map((y) => [y.timestamp, y.instrument])).toEqual(
      expected.yields.map((y: any) => [Date.parse(y.timestamp), y.instrument]),
    );
    expected.yields.forEach((y: any, i: number) => {
      expectAmount(result.yields[i]?.input, y.input, `yield ${i} input`);
      expectAmount(result.yields[i]?.output, y.output, `yield ${i} output`);
    });
    expectAmount(result.finalEquity, expected.finalEquity, "final equity");
    expect(result.emulator).toEqual(expected.emulator && toSpec(expected.emulator));
  });
});
