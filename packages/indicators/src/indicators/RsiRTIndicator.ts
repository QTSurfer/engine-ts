import { AbstractDecorableIncrementalRTIndicator } from "$core/AbstractDecorableIncrementalRTIndicator";
import type { RTIndicator } from "$core/RTIndicator";
import { SmaRTIndicator } from "$averages/SmaRTIndicator";
import { GainRTIndicator } from "$helpers/GainRTIndicator";
import { LossRTIndicator } from "$helpers/LossRTIndicator";

/**
 * The last `periods` values and their running sum, as a `MovingAverage` keeps them: the value that leaves
 * is taken off the sum first and the new one is added after, so the sums agree to the last bit. What it
 * reads is the sliding average of an `SmaRTIndicator`: 0 until the window is full, then sum / periods.
 */
class SlidingWindow {
  private readonly values: Float64Array;
  private head = 0;
  private count = 0;
  private sum = 0;

  constructor(private readonly periods: number) {
    this.values = new Float64Array(periods);
  }

  add(value: number): void {
    const first = this.values[this.head];
    this.values[this.head] = value;
    this.head = this.head + 1 === this.periods ? 0 : this.head + 1;
    if (this.count === this.periods) {
      this.sum -= first;
    } else {
      this.count++;
    }
    this.sum += value;
  }

  get average(): number {
    return this.count === this.periods ? this.sum / this.periods : 0;
  }

  reset(): void {
    this.values.fill(0);
    this.head = 0;
    this.count = 0;
    this.sum = 0;
  }
}

/**
 * RSI RTIndicator.
 * RSI = 100 - 100/(1+RS) where RS = avgGain/avgLoss. The averages are Wilder's smoothing by default
 * (`sma = false`, what TA-Lib and ta4j compute). With `sma = true` they are simple moving averages
 * (Cutler's RSI) in the default mode of `SmaRTIndicator`: the sliding average of the last `periods` gains
 * and losses, refreshed at every update.
 *
 * Without a period there is nothing to smooth over (Wilder's factor is `1 / periods`), so whatever `sma`
 * says each average is the mean of the previous average and the new gain or loss.
 *
 * When there is nothing to divide. The formula is undefined when the averages are both 0 (no gain and no
 * loss in the window: the price did not move) and Wilder does not say what to return. This indicator
 * follows TA-Lib and ta4j, as the Java engine does:
 *
 * - no gain and no loss: 0;
 * - gains and no loss: 100;
 * - losses and no gain: 0.
 *
 * Other libraries choose differently for the first case (the Python `ta`, `technicalindicators` and
 * `trading-signals` return 100, `finta` returns NaN), so a value read as "oversold" or "overbought" says
 * nothing on a series that does not move: a rule such as `rsi < 30` fires on a flat market. What follows
 * from it:
 *
 * - a series that has never moved reads 0;
 * - with `sma = false`, the average gain only decays, never reaching 0 in practice, so a rise followed by
 *   a plateau stays at 100;
 * - with `sma = true`, the same plateau reads 100 while the window still holds a gain, and 0 once the
 *   last one has left it, `periods` updates after it.
 *
 * In the cases above `getRelativeStrength()` holds the value that was returned (0 or 100), not a ratio.
 * The tests "no movement" pin all of this.
 * Port of com.wualabs.qtsurfer.engine.indicators.RsiRTIndicator
 */
export class RsiRTIndicator extends AbstractDecorableIncrementalRTIndicator {
  // The averages are worked out here, inline, in the two cases that have a period: the same arithmetic as
  // a `MmaRTIndicator` (Wilder) or a sliding `SmaRTIndicator` over a gain and one over a loss, without the
  // layers of calls between them, which cost several times as much once other indicators run in the same
  // process. Indicators of their own are left for the average without a period, which needs no window,
  // and for a period that is not a whole number.
  private readonly averageGainIndicator: RTIndicator | null;
  private readonly averageLossIndicator: RTIndicator | null;
  /** Whether the averages are simple ones over a window of `periods` updates. */
  private readonly slidingAverages: boolean;
  private readonly wilder: boolean;
  private readonly gainWindow: SlidingWindow | null;
  private readonly lossWindow: SlidingWindow | null;
  private readonly alpha: number;
  private wilderGain = 0;
  private wilderLoss = 0;
  private relativeStrength = 0;
  /** Updates since the last gain and since the last loss, counted up to `periods`. */
  private updatesSinceGain = 0;
  private updatesSinceLoss = 0;

  constructor();
  constructor(periods: number);
  constructor(periods: number, sma: boolean);
  constructor(periods: number, indicator: RTIndicator);
  constructor(periods: number, indicator: RTIndicator | null, sma: boolean);
  constructor(
    periods?: number,
    indicatorOrSma?: RTIndicator | boolean | null,
    sma?: boolean,
  ) {
    const p = periods ?? 0;
    let ind: RTIndicator | null = null;
    let useSma = false;

    if (typeof indicatorOrSma === "boolean") {
      useSma = indicatorOrSma;
    } else if (indicatorOrSma != null) {
      ind = indicatorOrSma;
      useSma = sma ?? false;
    } else {
      useSma = sma ?? false;
    }

    super(p, ind);

    this.slidingAverages = useSma && this.isPeriodic;
    this.wilder = !useSma && this.isPeriodic;
    this.alpha = 1 / p;

    if (this.slidingAverages && Number.isInteger(p)) {
      this.gainWindow = new SlidingWindow(p);
      this.lossWindow = new SlidingWindow(p);
    } else {
      this.gainWindow = null;
      this.lossWindow = null;
    }

    if (this.wilder || this.gainWindow !== null) {
      this.averageGainIndicator = null;
      this.averageLossIndicator = null;
    } else {
      // The one place that decides which simple average Cutler's RSI uses: SmaRTIndicator's default
      // mode, the sliding window.
      this.averageGainIndicator = new SmaRTIndicator(p, new GainRTIndicator());
      this.averageLossIndicator = new SmaRTIndicator(p, new LossRTIndicator());
    }
  }

  override reset(): void {
    super.reset();
    this.relativeStrength = 0;
    this.updatesSinceGain = 0;
    this.updatesSinceLoss = 0;
    this.wilderGain = 0;
    this.wilderLoss = 0;
    this.gainWindow?.reset();
    this.lossWindow?.reset();
    this.averageGainIndicator?.reset();
    this.averageLossIndicator?.reset();
  }

  getRelativeStrength(): number {
    return this.relativeStrength;
  }

  protected override initValue(initValue: number): number {
    // The averages start at the gain and the loss of the first value, which are 0
    this.gainWindow?.add(0);
    this.lossWindow?.add(0);
    this.averageGainIndicator?.update(initValue);
    this.averageLossIndicator?.update(initValue);
    return 0;
  }

  protected override getPrevValue(): number {
    return this.lastUpdateValue;
  }

  protected override nextValue(prevValue: number, newValue: number): number {
    let averageGain: number;
    let averageLoss: number;
    if (this.wilder) {
      // A change too large to be a number (the difference of two values near the limits of a double) is
      // left out of the average, as the averages of a gain or a loss leave out any value that is not finite
      const gain = newValue > prevValue ? newValue - prevValue : 0;
      const loss = newValue < prevValue ? prevValue - newValue : 0;
      if (Number.isFinite(gain)) this.wilderGain += this.alpha * (gain - this.wilderGain);
      if (Number.isFinite(loss)) this.wilderLoss += this.alpha * (loss - this.wilderLoss);
      averageGain = this.wilderGain;
      averageLoss = this.wilderLoss;
    } else if (this.gainWindow !== null) {
      const gain = newValue > prevValue ? newValue - prevValue : 0;
      const loss = newValue < prevValue ? prevValue - newValue : 0;
      if (Number.isFinite(gain)) this.gainWindow.add(gain);
      if (Number.isFinite(loss)) this.lossWindow!.add(loss);
      averageGain = this.gainWindow.average;
      averageLoss = this.lossWindow!.average;
    } else {
      averageGain = this.averageGainIndicator!.update(newValue);
      averageLoss = this.averageLossIndicator!.update(newValue);
    }
    if (this.slidingAverages) {
      // A sliding average is a running sum, which can keep a rounding residue of either sign after the
      // values behind it have left the window. An average over a window with no gain (or loss) is 0, and
      // no average is negative.
      this.updatesSinceGain = newValue > prevValue ? 0 : Math.min(this.updatesSinceGain + 1, this.periods);
      this.updatesSinceLoss = newValue < prevValue ? 0 : Math.min(this.updatesSinceLoss + 1, this.periods);
      averageGain = this.updatesSinceGain === this.periods ? 0 : Math.max(0, averageGain);
      averageLoss = this.updatesSinceLoss === this.periods ? 0 : Math.max(0, averageLoss);
    }
    if (averageLoss === 0) {
      if (averageGain === 0) {
        return (this.relativeStrength = 0);
      } else {
        return (this.relativeStrength = 100);
      }
    }
    if (averageGain === 0) {
      return (this.relativeStrength = 0);
    }
    this.relativeStrength = averageGain / averageLoss;
    return 100 - 100 / (1 + this.relativeStrength);
  }
}
