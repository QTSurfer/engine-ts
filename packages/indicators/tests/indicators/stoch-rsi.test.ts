import { describe, it, expect } from "vitest";
import { StochasticRsiRTIndicator } from "$indicators/StochasticRsiRTIndicator";
import { CLOSE_PRICES_LIST } from "../fixtures";

describe("StochasticRsiRTIndicator", () => {
  it("testThatRsiValueIsAPercentage", () => {
    const stochRsi = new StochasticRsiRTIndicator(14);
    for (const price of CLOSE_PRICES_LIST) {
      const result = stochRsi.update(price);
      expect(result).toBeGreaterThanOrEqual(0);
      expect(result).toBeLessThanOrEqual(100);
    }
  });

  it("testBasicCalculation", () => {
    const stochRsi = new StochasticRsiRTIndicator(3);
    const values = [10, 12, 11, 13, 14, 12, 15, 16, 14, 17];
    for (const v of values) {
      const result = stochRsi.update(v);
      expect(result).toBeGreaterThanOrEqual(0);
      expect(result).toBeLessThanOrEqual(100);
    }
  });

  it("testFromFixturesFirst14Periods", () => {
    const stochRsi = new StochasticRsiRTIndicator(14);
    for (let i = 0; i < 14; i++) {
      stochRsi.update(CLOSE_PRICES_LIST[i]);
    }
    expect(stochRsi.getValue()).toBeGreaterThanOrEqual(0);
    expect(stochRsi.getValue()).toBeLessThanOrEqual(100);

    for (let i = 14; i < 28; i++) {
      stochRsi.update(CLOSE_PRICES_LIST[i]);
    }
    expect(stochRsi.getValue()).toBeGreaterThanOrEqual(0);
    expect(stochRsi.getValue()).toBeLessThanOrEqual(100);
    expect(stochRsi.periodCycles).toBe(2);
  });

  it("testWithSMASmoothing", () => {
    const stochRsi = new StochasticRsiRTIndicator(14, null, true);
    for (let i = 0; i < 14; i++) {
      stochRsi.update(CLOSE_PRICES_LIST[i]);
    }
    expect(stochRsi.getValue()).toBeGreaterThanOrEqual(0);
    expect(stochRsi.getValue()).toBeLessThanOrEqual(100);
  });

  it("testWithMMASmoothing", () => {
    const stochRsi = new StochasticRsiRTIndicator(14, null, false);
    for (let i = 0; i < 14; i++) {
      stochRsi.update(CLOSE_PRICES_LIST[i]);
    }
    expect(stochRsi.getValue()).toBeGreaterThanOrEqual(0);
    expect(stochRsi.getValue()).toBeLessThanOrEqual(100);
  });

  it("testReset", () => {
    const stochRsi = new StochasticRsiRTIndicator(14);
    const results: number[] = [];
    for (let i = 0; i < 14; i++) {
      results.push(stochRsi.update(CLOSE_PRICES_LIST[i]));
    }
    const valueBefore = stochRsi.getValue();

    stochRsi.reset();
    expect(stochRsi.getValue()).toBe(0.0);
    expect(stochRsi.periodCycles).toBe(0);

    for (let i = 0; i < 14; i++) {
      expect(stochRsi.update(CLOSE_PRICES_LIST[i])).toBe(results[i]);
    }
    expect(stochRsi.getValue()).toBe(valueBefore);
  });

  it("computes values that vary and are not stuck at zero", () => {
    // Only the readings the indicator says are valid count: the first ones, made while the RSI warms
    // up (it says 0) and the window of RSI values fills, were what once passed for a high reading.
    // A wandering series of 200 bars gives the indicator many windows to rank the RSI in.
    const stochRsi = new StochasticRsiRTIndicator(14);
    const values: number[] = [];
    for (let i = 0; i < 200; i++) {
      const value = stochRsi.update(100 + 12 * Math.sin(i / 5) + 3 * Math.cos(i / 1.7));
      if (stochRsi.isReady()) {
        values.push(value);
      }
    }
    expect(Math.max(...values)).toBeGreaterThan(50);
    expect(Math.max(...values) - Math.min(...values)).toBeGreaterThan(10);
  });

  it("is the position of the RSI inside the RSI range of the last periods", () => {
    // Cutler RSI(3) over 10, 12, 11, 13, 14, 13: the averages slide over the last 3 gains and losses,
    // and hold their first value until the first period is complete.
    //   tick 3: gains 0 2 0, losses 0 0 1 -> RS 2, RSI 66.67
    //   tick 4: gains 2 0 2, losses 0 1 0 -> RS 4, RSI 80
    //   tick 5: gains 0 2 1, losses 1 0 0 -> RS 3, RSI 75
    //   tick 6: gains 2 1 0, losses 0 0 1 -> RS 3, RSI 75
    // The RSI is ready from tick 3, and only its valid values go into the window. StochRSI is
    // 100 * (rsi - min) / (max - min) over that window:
    //   tick 1, 2: the RSI is warming up (it says 0)           0
    //   tick 3: [66.67]              num 0                  -> 0
    //   tick 4: [66.67, 80]          100 * 13.33 / 13.33    -> 100
    //   tick 5: [66.67, 80, 75]      100 * 8.33 / 13.33     -> 62.5 (the window is full: ready from here)
    //   tick 6: [80, 75, 75]         num 0                  -> 0
    const stochRsi = new StochasticRsiRTIndicator(3, null, true);
    const values = [10, 12, 11, 13, 14, 13].map((price) => stochRsi.update(price));
    [0, 0, 0, 100, 62.5, 0].forEach((expected, i) => expect(values[i], `tick ${i + 1}`).toBeCloseTo(expected, 9));
  });
});
