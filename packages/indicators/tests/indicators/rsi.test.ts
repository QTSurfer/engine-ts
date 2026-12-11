import { describe, it, expect } from "vitest";
import { RsiRTIndicator } from "$indicators/RsiRTIndicator";
import { ValueRTIndicator } from "$numeric/ValueRTIndicator";
import { CLOSE_PRICES_LIST } from "../fixtures";

describe("RsiRTIndicator", () => {
  it("testThatRsiValueIsAPercentage", () => {
    const rsi = new RsiRTIndicator(14);
    for (const price of CLOSE_PRICES_LIST) {
      const result = rsi.update(price);
      expect(result).toBeGreaterThanOrEqual(0);
      expect(result).toBeLessThanOrEqual(100);
    }
  });

  it("testFromFixturesClosingPricesList2PeriodsSMA", () => {
    const rsi = new RsiRTIndicator();
    for (let i = 0; i < 14; i++) {
      rsi.update(CLOSE_PRICES_LIST[i]);
    }
    expect(rsi.getValue()).toBeCloseTo(76.03, 1);
    expect(rsi.periodCycles).toBe(0);
  });

  it("testFromFixturesClosingPricesList14Periods", () => {
    const rsi = new RsiRTIndicator(14, true);
    for (let i = 0; i < 14; i++) {
      rsi.update(CLOSE_PRICES_LIST[i]);
    }
    expect(rsi.getValue()).toBeCloseTo(70.46, 1);
    expect(rsi.periodCycles).toBe(1);
  });

  it("testFromFixturesClosingPricesListAveragingWithMMA14Periods", () => {
    const rsi = new RsiRTIndicator(14, false);
    for (let i = 0; i < 14; i++) {
      rsi.update(CLOSE_PRICES_LIST[i]);
    }
    expect(rsi.getValue()).toBeCloseTo(71.8, 1);
    expect(rsi.periodCycles).toBe(1);
  });

  it("testFromFixturesClosingPricesList14Periods2Cycles", () => {
    const rsi = new RsiRTIndicator(14, true);
    for (let i = 0; i < 28; i++) {
      rsi.update(CLOSE_PRICES_LIST[i]);
    }
    expect(rsi.getValue()).toBeCloseTo(32.26, 1);
    expect(rsi.periodCycles).toBe(2);
  });

  it("testFromFixturesClosingPricesListAveragingWithMMA14Periods2Cycles", () => {
    const rsi = new RsiRTIndicator(14, false);
    for (let i = 0; i < 28; i++) {
      rsi.update(CLOSE_PRICES_LIST[i]);
    }
    expect(rsi.getValue()).toBeCloseTo(38.17, 1);
    expect(rsi.periodCycles).toBe(2);
  });

  it("testReset", () => {
    const rsi = new RsiRTIndicator(14, true);
    for (let i = 0; i < 14; i++) {
      rsi.update(CLOSE_PRICES_LIST[i]);
    }
    expect(rsi.getValue()).toBeCloseTo(70.46, 1);

    rsi.reset();
    expect(rsi.getValue()).toBe(0);
    expect(rsi.periodCycles).toBe(0);

    for (let i = 0; i < 14; i++) {
      rsi.update(CLOSE_PRICES_LIST[i]);
    }
    expect(rsi.getValue()).toBeCloseTo(70.46, 1);
  });

  // A series that does not move: RS is 0/0 and this indicator returns 0, as TA-Lib, ta4j and the Java engine
  // do (see the class documentation)
  describe("when nothing moves", () => {
    it("no movement at all reads 0 with either averaging", () => {
      for (const sma of [true, false]) {
        const rsi = new RsiRTIndicator(14, sma);
        for (let i = 0; i < 80; i++) {
          expect(rsi.update(100), `sma=${sma}, tick ${i}`).toBe(0);
          expect(rsi.getRelativeStrength(), `sma=${sma}, tick ${i}`).toBe(0);
        }
      }
    });

    it("only gains read 100 and only losses read 0", () => {
      for (const sma of [true, false]) {
        const rising = new RsiRTIndicator(14, sma);
        const falling = new RsiRTIndicator(14, sma);
        for (let i = 0; i < 80; i++) {
          const up = rising.update(100 + i);
          const down = falling.update(200 - i);
          if (i >= 14) {
            expect(up, `sma=${sma}, rising, tick ${i}`).toBe(100);
            expect(down, `sma=${sma}, falling, tick ${i}`).toBe(0);
          }
        }
      }
    });

    it("a plateau after a rise stays at 100 with Wilder's averaging", () => {
      // The average gain decays but is never 0, and there is no loss
      const rsi = new RsiRTIndicator(14, false);
      for (let i = 0; i < 80; i++) {
        const value = rsi.update(i < 30 ? 100 + i : 129);
        if (i >= 1) expect(value, `tick ${i}`).toBe(100);
      }
    });

    it("a plateau after a rise drops to 0 once the window holds no gain with the simple averaging", () => {
      // The averages slide over the last 14 ticks. The last gain is at tick 29, so the window of tick 42
      // still holds it and the window of tick 43 holds none
      const rsi = new RsiRTIndicator(14, true);
      for (let i = 0; i < 80; i++) {
        const value = rsi.update(i < 30 ? 100 + i : 129);
        if (i >= 13 && i < 43) expect(value, `tick ${i}`).toBe(100);
        else if (i >= 43) expect(value, `tick ${i}`).toBe(0);
      }
    });

    it("a plateau reads 0 and never leaves the range with the simple averaging", () => {
      // Changes do not always add up exactly, so a running sum can keep a residue of either sign once its
      // window has emptied: seen with a low-priced asset and with a source around zero
      for (const [level, step] of [[0.00002, 0.0000003], [0, 0.3]]) {
        for (let seed = 1; seed <= 50; seed++) {
          let state = seed;
          const next = () => (state = (state * 48271) % 2147483647) / 2147483647 - 0.5;
          const rsi = new RsiRTIndicator(14, true);
          let value = level;
          for (let i = 0; i < 100; i++) {
            value = level + next() * step;
            const read = rsi.update(value);
            expect(read >= 0 && read <= 100, `seed ${seed}, tick ${i}: ${read}`).toBe(true);
          }
          for (let i = 0; i < 40; i++) {
            const read = rsi.update(value);
            expect(read >= 0 && read <= 100, `seed ${seed}, flat tick ${i}: ${read}`).toBe(true);
            // The 14th flat update pushes the last change out of the window
            if (i >= 13) expect(read, `level ${level}, seed ${seed}, flat tick ${i}`).toBe(0);
          }
        }
      }
    });
  });

  describe("averaging", () => {
    it("is Wilder's by default", () => {
      const byPeriods = new RsiRTIndicator(14);
      const withSource = new RsiRTIndicator(14, null, false);
      const withoutFlag = new RsiRTIndicator(14, new ValueRTIndicator());
      for (const price of CLOSE_PRICES_LIST) {
        const expected = withSource.update(price);
        expect(byPeriods.update(price)).toBe(expected);
        expect(withoutFlag.update(price)).toBe(expected);
      }
    });

    it("takes the last periods gains and losses with sma", () => {
      const rsi = new RsiRTIndicator(14, true);
      CLOSE_PRICES_LIST.forEach((close, i) => {
        const value = rsi.update(close);
        // From the second window on, every gain and loss in the window comes from a real change
        if (i < 14) return;
        let gain = 0;
        let loss = 0;
        for (let j = i - 13; j <= i; j++) {
          const change = CLOSE_PRICES_LIST[j] - CLOSE_PRICES_LIST[j - 1];
          gain += Math.max(change, 0);
          loss += Math.max(-change, 0);
        }
        expect(value, `tick ${i}`).toBeCloseTo((100 * gain) / (gain + loss), 9);
      });
    });

    it("makes no difference without a period", () => {
      const reference = new RsiRTIndicator(0, true);
      const others = [new RsiRTIndicator(), new RsiRTIndicator(0), new RsiRTIndicator(0, false)];
      for (const price of CLOSE_PRICES_LIST) {
        const expected = reference.update(price);
        expect(expected >= 0 && expected <= 100).toBe(true);
        for (const rsi of others) {
          expect(rsi.update(price)).toBe(expected);
        }
      }
    });
  });
});
