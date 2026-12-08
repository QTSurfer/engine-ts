import { describe, expect, it } from "vitest";
import { IndicatorMeta } from "$core/IndicatorMeta";
import { InstrumentGroupRTIndicator } from "$group/InstrumentGroupRTIndicator";
import { BollingerBandsRTIndicator } from "$bollinger/BollingerBandsRTIndicator";
import { StandardDeviationRTIndicator } from "$statistics/StandardDeviationRTIndicator";
import { VarianceRTIndicator, type VariancePrecision } from "$statistics/VarianceRTIndicator";
import { quietPrices } from "../exact-variance";

const NAMED = ["sd", "sdOfPrice", "var", "varOfPrice", "bb", "bbUpper", "bbLower", "pb"];

const group = () => new InstrumentGroupRTIndicator("BTC/USDT").addPrice();

const everyBuilder = (precision: VariancePrecision) =>
  group()
    .stdDev("sd", 20, precision)
    .stdDev("sdOfPrice", "price", 20, precision)
    .variance("var", 20, precision)
    .variance("varOfPrice", "price", 20, precision)
    .bollinger("bb", 20, 2, precision)
    .bollingerPercentB("pb", 20, 2, precision);

const precisionOf = (built: InstrumentGroupRTIndicator, name: string) =>
  built.indicators.getExisting(name).getMeta?.().get(IndicatorMeta.PRECISION);

function names(built: InstrumentGroupRTIndicator): string[] {
  const found: string[] = [];
  built.indicators.forEachPublicable((name) => found.push(name));
  return found;
}

function tick(built: InstrumentGroupRTIndicator, price: number): void {
  built.indicators.forEachPublicable((_, indicator) => indicator.update(price));
}

describe("variance precision through the group builders", () => {
  it("what is built fast says so", () => {
    const built = everyBuilder("fast");
    for (const name of NAMED) expect(precisionOf(built, name), name).toBe(IndicatorMeta.FAST_PRECISION);
  });

  it("the exact default writes nothing, asked for or not", () => {
    const asked = everyBuilder("exact");
    const unasked = group()
      .stdDev("sd", 20)
      .stdDev("sdOfPrice", "price", 20)
      .variance("var", 20)
      .variance("varOfPrice", "price", 20)
      .bollinger("bb", 20, 2)
      .bollingerPercentB("pb", 20, 2);
    for (const name of NAMED) {
      expect(precisionOf(asked, name), name).toBeUndefined();
      expect(precisionOf(unasked, name), name).toBeUndefined();
      expect([...asked.indicators.getExisting(name).getMeta!().asMap()], name).toEqual([
        ...unasked.indicators.getExisting(name).getMeta!().asMap(),
      ]);
    }
  });

  it("going back to exact removes the entry from all three bands", () => {
    const bands = new BollingerBandsRTIndicator(20, 2).withPrecision("fast");
    bands.withPrecision("exact");
    for (const band of [bands, bands.getUpper(), bands.getLower()]) {
      expect(band.getMeta?.().get(IndicatorMeta.PRECISION)).toBeUndefined();
    }
  });

  it("the default names do not change with the precision", () => {
    const fast = group()
      .stdDev(20, "fast")
      .variance(20, "fast")
      .bollinger(20, 2, "fast")
      .bollingerPercentB(20, 2, "fast");
    const exact = group().stdDev(20).variance(20).bollinger(20, 2).bollingerPercentB(20, 2);

    expect(names(fast)).toEqual(names(exact));
    for (const name of names(fast).filter((entry) => entry !== "price")) {
      expect(precisionOf(fast, name), name).toBe(IndicatorMeta.FAST_PRECISION);
    }
  });

  it("a band width reads the bands it is derived from", () => {
    const built = group().bollinger("bb", 20, 2, "fast").bollingerBandwidth("bb");
    const alone = new BollingerBandsRTIndicator(20, 2).withPrecision("fast");
    for (const price of quietPrices(500)) {
      tick(built, price);
      alone.update(price);
    }

    expect((built.indicators.getExisting("bb") as BollingerBandsRTIndicator).precision).toBe("fast");
    expect(built.indicators.getExisting("bbUpper").getValue()).toBe(alone.getUpper().getValue());
    expect(built.indicators.getExisting("bbBW").getMeta?.().get(IndicatorMeta.SOURCE)).toBe("bb");
  });

  it("a group gives the same digits as the Java engine", () => {
    const built = group().variance("var", 20, "fast").bollinger("bb", 20, 2, "fast");
    for (const price of quietPrices(100_000)) tick(built, price);

    expect(built.indicators.getExisting("var").getValue()).toBe(3.5026315792602e-4);
    expect(built.indicators.getExisting("bbUpper").getValue()).toBe(68706.25893063736);
    expect(built.indicators.getExisting("bbLower").getValue()).toBe(68706.18406936215);
  });

  it("a precision that is neither is refused", () => {
    const other = "FAST" as VariancePrecision;

    expect(() => new VarianceRTIndicator(20).withPrecision(other)).toThrow(RangeError);
    expect(() => new StandardDeviationRTIndicator(20).withPrecision(other)).toThrow(RangeError);
    expect(() => new BollingerBandsRTIndicator(20, 2).withPrecision(other)).toThrow(RangeError);
    expect(() => group().stdDev(20, other)).toThrow(RangeError);
    expect(() => group().bollinger("bb", 20, 2, other)).toThrow(RangeError);
  });
});
