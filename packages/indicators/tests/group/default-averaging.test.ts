import { describe, expect, it } from "vitest";
import { SmaRTIndicator } from "$averages/SmaRTIndicator";
import type { RTIndicator } from "$core/RTIndicator";
import { InstrumentGroupRTIndicator } from "$group/InstrumentGroupRTIndicator";
import { PercentVolatilityRTIndicator } from "$helpers/PercentVolatilityRTIndicator";
import { VolatilityRTIndicator } from "$helpers/VolatilityRTIndicator";
import { RsiRTIndicator } from "$indicators/RsiRTIndicator";
import { CLOSE_PRICES_LIST } from "../fixtures";

// What the group builders average with when the caller does not say: sliding sma, Wilder's rsi

const PERIODS = 5;
// Some prices repeat, so the two volatilities have something to tell apart
const PRICES = CLOSE_PRICES_LIST.flatMap((price, i) => Array<number>(1 + (i % 3)).fill(price));

const group = () => new InstrumentGroupRTIndicator("BTC/USDT").addPrice();
const sliding = () => new SmaRTIndicator(PERIODS);
const block = () => new SmaRTIndicator(PERIODS).withDiscreteMode(true);
const run = (indicator: RTIndicator) => PRICES.map((price) => indicator.update(price));

describe("InstrumentGroupRTIndicator default averaging", () => {
  it("slides the sma unless the discrete mode is asked for", () => {
    const g = group().sma(PERIODS).sma("named", PERIODS).sma("sliding", PERIODS, false).sma("discrete", PERIODS, true);

    expect(run(sliding())).not.toEqual(run(block()));
    for (const name of [`sma${PERIODS}`, "named", "sliding"]) {
      expect(run(g.getExisting(name)), name).toEqual(run(sliding()));
    }
    expect(run(g.getExisting("discrete"))).toEqual(run(block()));
  });

  it("slides the sma of another indicator", () => {
    const g = group().sma("ofPrice", "price", PERIODS);
    const price = g.getExisting("price");
    const average = g.getExisting("ofPrice");
    const expected = sliding();

    for (const close of PRICES) {
      price.update(close);
      expect(average.update(close)).toBe(expected.update(close));
    }
  });

  it("takes Wilder's rsi unless the simple averages are asked for", () => {
    const g = group().rsi(PERIODS).rsi("simple", PERIODS, true).rsi("wilder", PERIODS, false);
    const wilder = () => new RsiRTIndicator(PERIODS, false);
    const simple = () => new RsiRTIndicator(PERIODS, true);

    expect(run(wilder())).not.toEqual(run(simple()));
    expect(run(g.getExisting(`rsi${PERIODS}`))).toEqual(run(wilder()));
    expect(run(g.getExisting("wilder"))).toEqual(run(wilder()));
    expect(run(g.getExisting("simple"))).toEqual(run(simple()));
  });

  it("averages both volatilities over a sliding window", () => {
    const g = group().volatility(PERIODS).percentVolatility(PERIODS);

    expect(run(new VolatilityRTIndicator(sliding()))).not.toEqual(run(new VolatilityRTIndicator(block())));
    expect(run(g.getExisting(`vol${PERIODS}`))).toEqual(run(new VolatilityRTIndicator(sliding())));
    expect(run(g.getExisting(`pvol${PERIODS}`))).toEqual(run(new PercentVolatilityRTIndicator(sliding())));
  });
});
