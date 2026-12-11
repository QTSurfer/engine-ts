import { describe, expect, it } from "vitest";
import { EmaRTIndicator } from "$averages/EmaRTIndicator";
import { MmaRTIndicator } from "$averages/MmaRTIndicator";
import { SmaRTIndicator } from "$averages/SmaRTIndicator";
import { AbstractDecorableIncrementalRTIndicator } from "$core/AbstractDecorableIncrementalRTIndicator";
import type { RTIndicator } from "$core/RTIndicator";
import { GainRTIndicator } from "$helpers/GainRTIndicator";
import { LossRTIndicator } from "$helpers/LossRTIndicator";
import { RsiRTIndicator } from "$indicators/RsiRTIndicator";
import { CLOSE_PRICES_LIST } from "../fixtures";

/**
 * The RSI works its averages out inline (Wilder's, and the sliding simple ones). This is the RSI as it
 * was built before that: a `MmaRTIndicator` or an `SmaRTIndicator` over a gain and one over a loss. The
 * two must agree to the last bit.
 */
class ChainedRsi extends AbstractDecorableIncrementalRTIndicator {
  private readonly averageGain: RTIndicator;
  private readonly averageLoss: RTIndicator;
  private readonly sliding: boolean;
  private updatesSinceGain = 0;
  private updatesSinceLoss = 0;
  relativeStrength = 0;

  constructor(periods: number, sma: boolean, source: RTIndicator | null = null) {
    super(periods, source);
    this.sliding = sma && periods > 0;
    // Without a period there is no smoothing factor, so the averages are the simple ones either way
    if (sma || !(periods > 0)) {
      this.averageGain = new SmaRTIndicator(periods, new GainRTIndicator());
      this.averageLoss = new SmaRTIndicator(periods, new LossRTIndicator());
    } else {
      this.averageGain = new MmaRTIndicator(periods, new GainRTIndicator());
      this.averageLoss = new MmaRTIndicator(periods, new LossRTIndicator());
    }
  }

  override reset(): void {
    super.reset();
    this.relativeStrength = 0;
    this.updatesSinceGain = 0;
    this.updatesSinceLoss = 0;
    this.averageGain.reset();
    this.averageLoss.reset();
  }

  protected override initValue(initValue: number): number {
    this.averageGain.update(initValue);
    this.averageLoss.update(initValue);
    return 0;
  }

  protected override getPrevValue(): number {
    return this.lastUpdateValue;
  }

  protected override nextValue(prevValue: number, newValue: number): number {
    let averageGain = this.averageGain.update(newValue);
    let averageLoss = this.averageLoss.update(newValue);
    if (this.sliding) {
      this.updatesSinceGain = newValue > prevValue ? 0 : Math.min(this.updatesSinceGain + 1, this.periods);
      this.updatesSinceLoss = newValue < prevValue ? 0 : Math.min(this.updatesSinceLoss + 1, this.periods);
      averageGain = this.updatesSinceGain === this.periods ? 0 : Math.max(0, averageGain);
      averageLoss = this.updatesSinceLoss === this.periods ? 0 : Math.max(0, averageLoss);
    }
    if (averageLoss === 0) {
      return (this.relativeStrength = averageGain === 0 ? 0 : 100);
    }
    if (averageGain === 0) {
      return (this.relativeStrength = 0);
    }
    this.relativeStrength = averageGain / averageLoss;
    return 100 - 100 / (1 + this.relativeStrength);
  }
}

let seed = 7;
const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647;

/** A random walk with plateaus, around `level` with steps of about `step`. */
function walk(level: number, step: number, blocks = 12): number[] {
  const values: number[] = [];
  let value = level;
  for (let block = 0; block < blocks; block++) {
    for (let i = 5 + Math.floor(random() * 60); i > 0; i--) values.push((value += (random() - 0.5) * step));
    for (let i = Math.floor(random() * 40); i > 0; i--) values.push(value);
  }
  return values;
}

const SERIES: Array<[string, number[]]> = [
  ["the fixture", CLOSE_PRICES_LIST],
  ["a walk around 67000", walk(67000, 35)],
  ["a walk around 0.00002", walk(0.00002, 0.0000003)],
  ["a walk around 0", walk(0, 0.3)],
  ["a constant", Array<number>(60).fill(100)],
  ["a rise", Array.from({ length: 60 }, (_, i) => 100 + i)],
  ["a fall", Array.from({ length: 60 }, (_, i) => 200 - i)],
  [
    "values that are not numbers",
    [100, 101, NaN, 102, Infinity, 101, -Infinity, 103, 102, NaN, NaN, 104, 103, 105, 104, 106],
  ],
  ["changes too large for a double", [1.7e308, -1.7e308, 1.7e308, 5, 6, -1.7e308, 1.7e308, 7, 8, 9, 10, 11]],
];

function expectSameAsChain(periods: number, sma: boolean, values: number[], source: () => RTIndicator | null) {
  const inline = new RsiRTIndicator(periods, source(), sma);
  const chained = new ChainedRsi(periods, sma, source());
  values.forEach((value, i) => {
    const where = `periods ${periods}, sma ${sma}, update ${i + 1}`;
    expect(inline.update(value), where).toBe(chained.update(value));
    expect(inline.getRelativeStrength(), where).toBe(chained.relativeStrength);
    expect(inline.isReady(), where).toBe(chained.isReady());
    expect(inline.periodCycles, where).toBe(chained.periodCycles);
  });
}

describe("RsiRTIndicator with its averages worked out inline", () => {
  describe.each(SERIES)("over %s", (_name, values) => {
    describe.each([false, true])("with sma %s", (sma) => {
      it.each([0, 1, 2, 3, 14, 50, 2.5])("is the chained RSI to the last bit with %s periods", (periods) => {
        expectSameAsChain(periods, sma, values, () => null);
      });

      it("is the chained RSI to the last bit over another indicator", () => {
        expectSameAsChain(14, sma, values, () => new EmaRTIndicator(3));
      });
    });
  });

  it.each([false, true])("starts over after a reset, with sma %s", (sma) => {
    const [, values] = SERIES[1];
    const inline = new RsiRTIndicator(14, sma);
    const first = values.map((value) => inline.update(value));
    inline.reset();

    expect(values.map((value) => inline.update(value))).toEqual(first);
  });
});
