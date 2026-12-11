import { describe, expect, it } from "vitest";
import type { Ticker } from "@qtsurfer/core";
import type { InstrumentGroupRTIndicator } from "@qtsurfer/indicators";
import { AbstractTickerStrategy } from "../../src/AbstractTickerStrategy";
import { BuySignal } from "../../src/event/signal/BuySignal";
import { SellSignal } from "../../src/event/signal/SellSignal";
import { OrderKind, type MarketHintSignal } from "../../src/event/signal/MarketHintSignal";
import type { BacktestConfig } from "../../src/execution/BacktestConfig";
import { BacktestRunner, type BacktestResult } from "../../src/execution/BacktestRunner";
import {
  emulators,
  EmulatorRegistry,
  EmulatorSpecError,
  type EmulatorFactory,
  type EmulatorParameter,
  type EmulatorSpec,
} from "../../src/execution/emulator";
import { FeeLeg } from "../../src/execution/FeeLeg";
import { MakerTakerFeeModel } from "../../src/execution/simulation/FeeModel";
import { NextBarOpenFill } from "../../src/execution/simulation/FillPolicy";
import { makeTicker } from "../helpers/tickers";

const BTC = "BTC/USDT";

class ScriptedStrategy extends AbstractTickerStrategy {
  attached = 0;
  private seen = 0;

  constructor(private readonly script: (seen: number, price: number) => MarketHintSignal | undefined) {
    super("Scripted");
  }

  protected override setupIndicators(_indicators: InstrumentGroupRTIndicator): void {}

  override onAttach(): void {
    this.attached++;
  }

  override update(ticker: Ticker): void {
    super.update(ticker);
    const signal = this.script(++this.seen, ticker.last ?? 0);
    if (signal !== undefined) this.emitSignal(signal);
  }
}

const buy = (price: number) => new BuySignal("T", BTC, price);
const sell = (price: number) => new SellSignal("T", BTC, price);

/** Buys and sells with market and limit orders over prices that go up and down. */
function trading(): ScriptedStrategy {
  return new ScriptedStrategy((seen, price) => {
    if (seen % 7 === 1) return buy(price);
    if (seen % 7 === 4) return seen % 2 === 0 ? sell(price) : sell(price * 1.01).setOrderKind(OrderKind.limit);
    return undefined;
  });
}

const TICKS = Array.from({ length: 200 }, (_, i) => makeTicker(100 + 10 * Math.sin(i / 5) + i / 20, i + 1, BTC));

function run(emulator: EmulatorSpec | undefined, overrides: Partial<BacktestConfig> = {}): BacktestResult {
  const config: BacktestConfig = { initialFunding: 1000, feeRate: 0.001, currency: "USDT", ...overrides };
  if (emulator !== undefined) config.emulator = emulator;
  return BacktestRunner.run(trading(), TICKS, config);
}

/** What a run did, without the spec it did it with. */
function outcome({ emulator: _spec, ...rest }: BacktestResult) {
  return rest;
}

const resolve = (spec: EmulatorSpec) =>
  emulators.resolve(spec, { buyFeeRate: 0.001, sellFeeRate: 0.002, feeLeg: FeeLeg.RECEIVED }).resolved;

describe("a backtest with the classic emulator", () => {
  it("with no parameters does what a run without a spec does", () => {
    const without = run(undefined, { feeRateSell: 0.002 });
    const classic = run({ kind: "classic" }, { feeRateSell: 0.002 });

    expect(without.session.fills.length).toBeGreaterThan(40);
    expect(outcome(classic)).toEqual(outcome(without));
    expect(without).not.toHaveProperty("emulator");
    expect(classic.emulator).toEqual({
      kind: "classic",
      params: { feeModel: "fixed", buyFeeRate: 0.001, sellFeeRate: 0.002, slippageBps: 0 },
    });
  });

  it("does with its parameters what the run's own settings do", () => {
    const spec = { kind: "classic", params: { feeModel: "makerTaker", makerRate: 0.0005, takerRate: 0.002, slippageBps: 25 } };
    const bySettings = run(undefined, { feeModel: new MakerTakerFeeModel(0.0005, 0.002), slippageBps: 25 });

    const bySpec = run(spec);

    expect(outcome(bySpec)).toEqual(outcome(bySettings));
    expect(new Set(bySpec.session.fills.map((f) => f.liquidity))).toEqual(new Set(["maker", "taker"]));
    expect(bySpec.emulator).toEqual(spec);
  });

  it("replaces the fee and the slippage the run sets", () => {
    const plain = run({ kind: "classic" });

    const over = run({ kind: "classic" }, { feeModel: new MakerTakerFeeModel(0.5, 0.5), slippageBps: 300 });

    expect(outcome(over)).toEqual(outcome(plain));
  });

  it("keeps the fill policy of the run, which classic does not set", () => {
    const spec = run({ kind: "classic" }, { fillPolicy: new NextBarOpenFill() });

    expect(outcome(spec)).toEqual(outcome(run(undefined, { fillPolicy: new NextBarOpenFill() })));
    expect(outcome(spec)).not.toEqual(outcome(run({ kind: "classic" })));
  });

  it("is repeated by the spec of its result", () => {
    const first = run({ kind: "classic", params: { slippageBps: 10 } });

    const again = run(first.emulator);

    expect(again).toEqual(first);
  });
});

describe("the auto emulator", () => {
  it("on a cex is classic, and says so in the result", () => {
    const result = run({ kind: "auto", params: { venue: "cex", slippageBps: 10 } });

    expect(result.emulator).toEqual({
      kind: "classic",
      params: { feeModel: "fixed", buyFeeRate: 0.001, sellFeeRate: 0.001, slippageBps: 10 },
    });
    expect(outcome(result)).toEqual(outcome(run({ kind: "classic", params: { slippageBps: 10 } })));
  });

  it("on a dex is amm on the pool of its protocol, and says so in the result", () => {
    const spec = emulators.resolve(
      { kind: "auto", params: { venue: "dex", protocol: "pumpSwap", barPrice: "spot" } },
      { buyFeeRate: 0.001, sellFeeRate: 0.002, feeLeg: FeeLeg.QUOTE },
    ).resolved;

    expect(spec.kind).toBe("amm");
    expect(spec.params).toMatchObject({ pool: "pumpSwap", barPrice: "spot" });
  });
});

describe("a spec that does not resolve", () => {
  const refusals: [string, EmulatorSpec, string][] = [
    ["an unknown kind", { kind: "magic" }, 'Unknown emulator kind "magic"; the known kinds are amm, auto, classic'],
    ["an unknown parameter", { kind: "classic", params: { slipage: 1 } }, 'has no parameter "slipage"'],
    ["a rate of the other fee model", { kind: "classic", params: { makerRate: 0.1 } }, '"makerRate" does not apply with feeModel "fixed"'],
    ["a fixed rate with maker and taker", { kind: "classic", params: { feeModel: "makerTaker", buyFeeRate: 0.1 } }, '"buyFeeRate" does not apply'],
    ["a missing rate", { kind: "classic", params: { feeModel: "makerTaker", makerRate: 0.1 } }, '"takerRate" is required'],
    ["a value below the range", { kind: "classic", params: { slippageBps: -1 } }, 'parameter "slippageBps": -1 is below the minimum 0'],
    ["a number written as text", { kind: "classic", params: { slippageBps: "5" } }, 'parameter "slippageBps": expected a number, got "5"'],
    ["a number that is not finite", { kind: "classic", params: { buyFeeRate: Number.NaN } }, 'parameter "buyFeeRate": expected a number'],
    ["a null value", { kind: "classic", params: { sellFeeRate: null } }, 'parameter "sellFeeRate": expected a number, got null'],
    ["a value that is no choice", { kind: "classic", params: { feeModel: "flat" } }, 'parameter "feeModel": "flat" is not one of fixed, makerTaker'],
    ["auto with no venue", { kind: "auto" }, '"venue" is required'],
    ["a protocol on a cex", { kind: "auto", params: { venue: "cex", protocol: "pumpSwap" } }, '"protocol" does not apply with venue "cex"'],
    ["a dex with no protocol", { kind: "auto", params: { venue: "dex" } }, '"protocol" is required'],
    ["a pool on a dex", { kind: "auto", params: { venue: "dex", protocol: "pumpSwap", pool: "pumpCurve" } }, '"pool" does not apply'],
    ["a parameter the picked kind does not have", { kind: "auto", params: { venue: "cex", nope: 1 } }, 'Emulator "classic" has no parameter "nope"'],
  ];

  it.each(refusals)("%s is refused by name", (_what, spec, message) => {
    expect(() => resolve(spec)).toThrow(EmulatorSpecError);
    expect(() => resolve(spec)).toThrow(message);
  });

  it("stops the run before the strategy is told about any data", () => {
    const strategy = trading();

    expect(() =>
      BacktestRunner.run(strategy, TICKS, {
        initialFunding: 1000,
        feeRate: 0,
        currency: "USDT",
        emulator: { kind: "magic" },
      }),
    ).toThrow(EmulatorSpecError);
    expect(strategy.attached).toBe(0);
  });

  it("is not what a parameter left undefined makes", () => {
    expect(resolve({ kind: "classic", params: { slippageBps: undefined } })).toEqual(resolve({ kind: "classic" }));
  });
});

describe("the registry", () => {
  it("lists what each kind can be given", () => {
    expect(emulators.kinds()).toEqual(["amm", "auto", "classic"]);
    expect(emulators.parameters("classic").map((p) => [p.name, p.default])).toEqual([
      ["feeModel", "fixed"],
      ["buyFeeRate", undefined],
      ["sellFeeRate", undefined],
      ["makerRate", undefined],
      ["takerRate", undefined],
      ["slippageBps", 0],
    ]);
    expect(emulators.parameters("auto").map((p) => p.name)).toEqual(["venue", "protocol"]);
  });

  const factory = (...parameters: EmulatorParameter[]): EmulatorFactory => ({
    kind: "own",
    parameters,
    create: () => ({ resolved: { kind: "own" } }),
  });
  const decimal = (name: string, fallback?: number): EmulatorParameter => ({
    name,
    type: "decimal",
    min: 0,
    description: name,
    ...(fallback === undefined ? {} : { default: fallback }),
  });

  it("refuses a kind that declares a parameter twice", () => {
    expect(() => new EmulatorRegistry([factory(decimal("a"), decimal("a"))])).toThrow('declares the parameter "a" twice');
  });

  it("refuses a kind whose default its own parameter does not take", () => {
    expect(() => new EmulatorRegistry([factory(decimal("a", -1))])).toThrow("-1 is below the minimum 0");
  });
});
