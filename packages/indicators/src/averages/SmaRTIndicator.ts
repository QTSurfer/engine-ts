import { AbstractDecorableIncrementalRTIndicator } from "$core/AbstractDecorableIncrementalRTIndicator";
import type { RTIndicator } from "$core/RTIndicator";
import { MovingAverage } from "$statistics/MovingAverage";

/**
 * Simple Moving Average.
 *
 * With a period it is, by default, the sliding average of the last `periods` values, refreshed at every
 * update (what TA-Lib's `sma` computes). Until the first period is complete it holds the first value.
 *
 * `withDiscreteMode(true)` selects the discrete (block) average instead: the average of each consecutive
 * block of `periods` values, computed at the end of the block and held until the next one ends.
 *
 * Without a period there is no window and the mode makes no difference: each value is the mean of the
 * previous value and the new input.
 *
 * Port of com.wualabs.qtsurfer.engine.indicators.averages.SmaRTIndicator
 */
export class SmaRTIndicator extends AbstractDecorableIncrementalRTIndicator {
  private sum = 0;
  private _discreteMode = false;
  private movingAverage: MovingAverage | null = null;

  constructor();
  constructor(periods: number);
  constructor(indicator: RTIndicator);
  constructor(periods: number, indicator: RTIndicator);
  constructor(periodsOrIndicator?: number | RTIndicator, indicator?: RTIndicator) {
    if (typeof periodsOrIndicator === "number") {
      super(periodsOrIndicator, indicator ?? null);
    } else if (periodsOrIndicator != null) {
      super(0, periodsOrIndicator);
    } else {
      super(0);
    }
    this.movingAverage = this.slidingWindow();
  }

  /**
   * Selects the averaging mode: `true` for the discrete (block) average, `false` (the default) for the
   * sliding one. It starts the rolling window over, so call it before the first update.
   */
  withDiscreteMode(discreteMode: boolean): this {
    this._discreteMode = discreteMode;
    this.movingAverage = this.slidingWindow();
    return this;
  }

  /** The rolling window of the sliding mode: there is none in discrete mode or without a period. */
  private slidingWindow(): MovingAverage | null {
    return this._discreteMode || !this.isPeriodic ? null : new MovingAverage(this.periods);
  }

  override reset(): void {
    super.reset();
    this.sum = 0;
    this.movingAverage?.reset();
  }

  protected override tickValue(
    tick: number,
    init: boolean,
    endPeriod: boolean,
    newValue: number,
  ): number {
    return this._discreteMode
      ? this.tickValueDiscrete(tick, init, endPeriod, newValue)
      : this.tickValueMoving(tick, init, endPeriod, newValue);
  }

  /**
   * Non-periodic (2-period) SMA: simple average of previous and new values.
   */
  protected override nextValue(prevValue: number, newValue: number): number {
    return (prevValue + newValue) / 2;
  }

  private tickValueDiscrete(
    tick: number,
    init: boolean,
    endPeriod: boolean,
    newValue: number,
  ): number {
    if (tick === 1) {
      this.sum = 0;
    }
    this.sum += newValue;
    if (init) {
      return newValue;
    }
    return endPeriod ? this.sum / this.periods : this.getPrevValue();
  }

  private tickValueMoving(
    _tick: number,
    init: boolean,
    endPeriod: boolean,
    newValue: number,
  ): number {
    this.movingAverage!.update(newValue);
    if (init) {
      return newValue;
    }
    return this.periodCycles > 0 || endPeriod
      ? this.movingAverage!.average
      : this.getPrevValue();
  }
}
