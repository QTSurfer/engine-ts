import { AbstractDecorableIncrementalRTIndicator } from "$core/AbstractDecorableIncrementalRTIndicator";
import type { RTIndicator } from "$core/RTIndicator";
import { SmaRTIndicator } from "$averages/SmaRTIndicator";
import { MmaRTIndicator } from "$averages/MmaRTIndicator";
import { GainRTIndicator } from "$helpers/GainRTIndicator";
import { LossRTIndicator } from "$helpers/LossRTIndicator";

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
  private readonly averageGainIndicator: RTIndicator;
  private readonly averageLossIndicator: RTIndicator;
  /** Whether the averages are simple ones over a window of `periods` updates. */
  private readonly slidingAverages: boolean;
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

    if (useSma || !this.isPeriodic) {
      // The one place that decides which simple average Cutler's RSI uses: SmaRTIndicator's default
      // mode, the sliding window.
      this.averageGainIndicator = new SmaRTIndicator(p, new GainRTIndicator());
      this.averageLossIndicator = new SmaRTIndicator(p, new LossRTIndicator());
    } else {
      this.averageGainIndicator = new MmaRTIndicator(p, new GainRTIndicator());
      this.averageLossIndicator = new MmaRTIndicator(p, new LossRTIndicator());
    }
  }

  override reset(): void {
    super.reset();
    this.relativeStrength = 0;
    this.updatesSinceGain = 0;
    this.updatesSinceLoss = 0;
    this.averageGainIndicator.reset();
    this.averageLossIndicator.reset();
  }

  getRelativeStrength(): number {
    return this.relativeStrength;
  }

  protected override initValue(initValue: number): number {
    this.averageGainIndicator.update(initValue);
    this.averageLossIndicator.update(initValue);
    return 0;
  }

  protected override getPrevValue(): number {
    return this.lastUpdateValue;
  }

  protected override nextValue(prevValue: number, newValue: number): number {
    let averageGain = this.averageGainIndicator.update(newValue);
    let averageLoss = this.averageLossIndicator.update(newValue);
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
