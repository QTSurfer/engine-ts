import { describe, it, expect } from "vitest";
import { SmaRTIndicator } from "$averages/SmaRTIndicator";
import { ValueRTIndicator } from "$numeric/ValueRTIndicator";
import { CLOSE_PRICES_LIST } from "../fixtures";

describe("SmaRTIndicator", () => {
  it("testBasic (2-period default)", () => {
    const sma = new SmaRTIndicator();
    sma.update(1);
    expect(sma.getValue()).toBe(1);
    expect(sma.periodCycles).toBe(0);
    sma.update(3);
    expect(sma.getValue()).toBe(2);
    expect(sma.periodCycles).toBe(0);
    sma.update(5);
    expect(sma.getValue()).toBe((5 + 2) / 2);
    expect(sma.periodCycles).toBe(0);
  });

  it("testBasicWithMoreThan2Periods", () => {
    const sma = new SmaRTIndicator(3).withDiscreteMode(true);
    sma.update(1);
    expect(sma.getValue()).toBe(1);
    expect(sma.periodCycles).toBe(0);
    sma.update(3);
    expect(sma.getValue()).toBe(1);
    expect(sma.periodCycles).toBe(0);
    sma.update(5);
    expect(sma.getValue()).toBe((5 + 3 + 1) / 3);
    expect(sma.periodCycles).toBe(1);
    sma.update(1);
    expect(sma.getValue()).toBe(3);
    expect(sma.periodCycles).toBe(1);
    sma.update(3);
    expect(sma.getValue()).toBe(3);
    expect(sma.periodCycles).toBe(1);
    sma.update(5);
    expect(sma.getValue()).toBe((5 + 3 + 1) / 3);
    expect(sma.periodCycles).toBe(2);
  });

  it("testBasicWithMoreThan2PeriodsInMovingMode", () => {
    const sma = new SmaRTIndicator(3).withDiscreteMode(false);
    sma.update(1);
    expect(sma.getValue()).toBe(1);
    expect(sma.periodCycles).toBe(0);
    sma.update(3);
    expect(sma.getValue()).toBe(1);
    expect(sma.periodCycles).toBe(0);
    sma.update(5);
    expect(sma.getValue()).toBe((5 + 3 + 1) / 3);
    expect(sma.periodCycles).toBe(1);
    sma.update(1);
    expect(sma.getValue()).toBe((1 + 5 + 3) / 3);
    expect(sma.periodCycles).toBe(1);
    sma.update(3);
    expect(sma.getValue()).toBe((3 + 1 + 5) / 3);
    expect(sma.periodCycles).toBe(1);
    sma.update(5);
    expect(sma.getValue()).toBe((5 + 3 + 1) / 3);
    expect(sma.periodCycles).toBe(2);
  });

  it("testDecorated", () => {
    const sma = new SmaRTIndicator(new SmaRTIndicator());
    sma.update(1);
    expect(sma.getValue()).toBe(1);
    sma.update(3);
    expect(sma.getValue()).toBe(1.5);
    sma.update(5);
    expect(sma.getValue()).toBe(2.5);
    sma.update(5);
    expect(sma.getValue()).toBe(3.375);
  });

  it("testDiscreteModeSlidingWindow", () => {
    const sma = new SmaRTIndicator(3).withDiscreteMode(true);
    sma.update(10);
    expect(sma.getValue()).toBe(10);
    expect(sma.periodCycles).toBe(0);

    sma.update(20);
    expect(sma.getValue()).toBe(10);
    expect(sma.periodCycles).toBe(0);

    sma.update(30);
    expect(sma.getValue()).toBe(20); // (10+20+30)/3
    expect(sma.periodCycles).toBe(1);

    sma.update(40);
    expect(sma.getValue()).toBe(20);
    expect(sma.periodCycles).toBe(1);

    sma.update(50);
    expect(sma.getValue()).toBe(20);

    sma.update(60);
    expect(sma.getValue()).toBe(50); // (40+50+60)/3
    expect(sma.periodCycles).toBe(2);

    sma.update(70);
    expect(sma.getValue()).toBe(50);
    sma.update(80);
    expect(sma.getValue()).toBe(50);
    sma.update(90);
    expect(sma.getValue()).toBe(80); // (70+80+90)/3
  });

  it("testDiscreteModeWithReset", () => {
    const sma = new SmaRTIndicator(3).withDiscreteMode(true);
    sma.update(10);
    sma.update(20);
    sma.update(30);
    expect(sma.getValue()).toBe(20);
    expect(sma.periodCycles).toBe(1);

    sma.reset();
    expect(sma.getValue()).toBe(0);
    expect(sma.periodCycles).toBe(0);

    sma.update(100);
    expect(sma.getValue()).toBe(100);
    sma.update(200);
    expect(sma.getValue()).toBe(100);
    sma.update(300);
    expect(sma.getValue()).toBe(200); // (100+200+300)/3
    expect(sma.periodCycles).toBe(1);
  });

  it("testModeComparison", () => {
    const discreteSma = new SmaRTIndicator(3).withDiscreteMode(true);
    const movingSma = new SmaRTIndicator(3).withDiscreteMode(false);

    const values = [10, 20, 30, 40, 50, 60];
    for (const v of values) {
      discreteSma.update(v);
      movingSma.update(v);
    }

    expect(discreteSma.getValue()).toBe(movingSma.getValue());
  });

  const mean = (values: number[]) => values.reduce((sum, value) => sum + value, 0) / values.length;

  it("is the sliding average by default", () => {
    const byDefault = new SmaRTIndicator(5);
    const decoratingByDefault = new SmaRTIndicator(5, new ValueRTIndicator());
    const sliding = new SmaRTIndicator(5).withDiscreteMode(false);

    CLOSE_PRICES_LIST.forEach((close, i) => {
      const value = byDefault.update(close);
      expect(value, `update ${i + 1}`).toBe(sliding.update(close));
      expect(decoratingByDefault.update(close)).toBe(value);
      // The first value is held until the first period is complete
      const expected = i >= 4 ? mean(CLOSE_PRICES_LIST.slice(i - 4, i + 1)) : CLOSE_PRICES_LIST[0];
      expect(value, `update ${i + 1}`).toBeCloseTo(expected, 9);
    });
  });

  it("is the average of each block in the discrete mode", () => {
    const discrete = new SmaRTIndicator(5).withDiscreteMode(true);
    let expected = CLOSE_PRICES_LIST[0];

    CLOSE_PRICES_LIST.forEach((close, i) => {
      if ((i + 1) % 5 === 0) {
        expected = mean(CLOSE_PRICES_LIST.slice(i - 4, i + 1));
      }
      expect(discrete.update(close), `update ${i + 1}`).toBeCloseTo(expected, 9);
    });
  });

  it("makes no difference between the modes without a period", () => {
    const smas = [
      new SmaRTIndicator(),
      new SmaRTIndicator().withDiscreteMode(false),
      new SmaRTIndicator().withDiscreteMode(true),
      new SmaRTIndicator(new ValueRTIndicator()),
    ];
    let expected = CLOSE_PRICES_LIST[0];

    for (const close of CLOSE_PRICES_LIST) {
      expected = (expected + close) / 2;
      for (const sma of smas) {
        expect(sma.update(close)).toBe(expected);
      }
    }
  });
});
