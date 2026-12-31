# @qtsurfer/indicators

## 0.24.0

### Minor Changes

- [#35](https://github.com/QTSurfer/engine-ts/pull/35) [`4138d71`](https://github.com/QTSurfer/engine-ts/commit/4138d71176d6314af7471ce8b580e06378c3c12f) Thanks [@mrmx](https://github.com/mrmx)! - **Behaviour change: `equal`, `notEqual`, `greatThan`, `greatOrEqual`, `lessThan` and `lessOrEqual` in their `(name, indicator, number)` form are conditions**, the same as `isEqual` and the other `is*` forms: the value is `1` while the comparison holds and `0` while it does not, and the entry is ready when its source is. They used to keep the last source value that passed the comparison. A strategy that uses these forms changes its values, and can change its trades. For the previous filter use `predicate(name, indicator, fn)`. The forms that select between indicators are unchanged.

### Patch Changes

- Updated dependencies []:
  - @qtsurfer/core@0.24.0

## 0.23.0

### Patch Changes

- Updated dependencies []:
  - @qtsurfer/core@0.23.0

## 0.22.0

### Minor Changes

- [#29](https://github.com/QTSurfer/engine-ts/pull/29) [`00e1da4`](https://github.com/QTSurfer/engine-ts/commit/00e1da4537c8b406a1323e5ed55583f7fe4c21d4) Thanks [@mrmx](https://github.com/mrmx)! - **Behaviour change: `sma` is a sliding average and `rsi` is Wilder's, unless you ask otherwise.** A strategy that does not name the mode computes different values after upgrading, as it does on the Java engine.

  - `new SmaRTIndicator(periods)`, the `sma(...)` builders, `volatility(...)`, `percentVolatility(...)` and `DistanceFromMaRTIndicator.sma(...)` now average the last `periods` values at every update. They used to average each block of `periods` values and hold the result until the next block closed. For the old values call `withDiscreteMode(true)`, or `sma(name, periods, true)` on a group.
  - `new RsiRTIndicator(periods)`, `rsi(periods)` and `new StochasticRsiRTIndicator(periods)` now use Wilder's smoothing. For simple averages pass `sma = true`.
  - `sma = true` on the RSI and the Stochastic RSI now means Cutler's RSI over sliding averages. The RSI over block averages is no longer available.
  - With `sma = true`, an average over a window with no gain (or no loss) is exactly 0, so the RSI stays within 0 and 100.
  - `new RsiRTIndicator(0, false)` no longer reads `NaN`.

  Bollinger bands, the standard deviation, MACD and the exponential averages do not change.

- [#26](https://github.com/QTSurfer/engine-ts/pull/26) [`2cae1e4`](https://github.com/QTSurfer/engine-ts/commit/2cae1e4c945194132cb5002b8bb787676ed34f0a) Thanks [@mrmx](https://github.com/mrmx)! - Strategies have notices, as in the Java engine. `strategy.getNotices()` returns the strategy's own and then those of its indicator groups, and a backtest that ends with a position open or an order resting raises `strategy.left-open-at-end` (`WARN` if an order rests, `NOTICE` if only positions are open). A strategy can raise its own with `raiseNotice(...)`. `Notice` and `NoticeLevel` are new in `@qtsurfer/core`.

  Type change: `IndicatorNotice` extends `Notice`, so its levels are `NOTICE`, `WARN` and `ERROR`. `INFO` is gone; no notice was ever raised with it.

### Patch Changes

- [#30](https://github.com/QTSurfer/engine-ts/pull/30) [`1062ae6`](https://github.com/QTSurfer/engine-ts/commit/1062ae673d148f2df74efb9685048c4e84266cd3) Thanks [@mrmx](https://github.com/mrmx)! - `RsiRTIndicator` is faster when other indicators run in the same process, with Wilder's averages (the default) and with simple ones (`sma = true`): it works the two averages out itself instead of through a chain of indicators, which cost several times more once the engine had run different indicator types. A test pins both to the previous chained version to the last bit, so the values do not change. The Stochastic RSI over it is faster too.

- Updated dependencies [[`2cae1e4`](https://github.com/QTSurfer/engine-ts/commit/2cae1e4c945194132cb5002b8bb787676ed34f0a)]:
  - @qtsurfer/core@0.22.0

## 0.21.0

### Minor Changes

- [#19](https://github.com/QTSurfer/engine-ts/pull/19) [`01c762f`](https://github.com/QTSurfer/engine-ts/commit/01c762f7b53a744c15f97e38d0828baa52207a2a) Thanks [@mrmx](https://github.com/mrmx)! - The group builders `stdDev`, `variance`, `bollinger` and `bollingerPercentB` take the variance precision as an optional last argument, and what is computed with `"fast"` carries `precision=fast` in its metadata (`IndicatorMeta.PRECISION`). `withPrecision` now throws a `RangeError` for a value other than `"exact"` or `"fast"`, which used to be taken as exact. Nothing changes for the exact default.

### Patch Changes

- Updated dependencies []:
  - @qtsurfer/core@0.21.0

## 0.20.1

### Patch Changes

- Updated dependencies []:
  - @qtsurfer/core@0.20.1

## 0.20.0

### Patch Changes

- Updated dependencies []:
  - @qtsurfer/core@0.20.0

## 0.19.0

### Minor Changes

- [#13](https://github.com/QTSurfer/engine-ts/pull/13) [`15406bd`](https://github.com/QTSurfer/engine-ts/commit/15406bd251feb5fa42c2a3fad6010c97c026b3ff) Thanks [@mrmx](https://github.com/mrmx)! - `tema` says it is ready when each of its three averages has its values: at update `3 * (periods - 1) + 1` (`tema(14)` at update 40), where it said so at update `periods`. The values do not change at any update, only the update from which the indicator is ready, and the updates that count are the finite ones. `tema` also ignores a price that is not finite (NaN or an infinity), as `ema` and the indicators built on it do: it returns the previous value and updates no average. Before, a first update of NaN started the second and third averages from 0 (`tema(3)` over closes near 100 read 175 instead of 100), and one in the middle fed them the same tick twice. With finite prices nothing changes. These mirror the Java engine.

### Patch Changes

- Updated dependencies []:
  - @qtsurfer/core@0.19.0

## 0.18.0

### Patch Changes

- Updated dependencies []:
  - @qtsurfer/core@0.18.0

## 0.17.0

### Minor Changes

- [#9](https://github.com/QTSurfer/engine-ts/pull/9) [`17976f0`](https://github.com/QTSurfer/engine-ts/commit/17976f03f382b95a194a7104ab7de3264b2ffdf9) Thanks [@mrmx](https://github.com/mrmx)! - Conditions, a stricter `distanceMa`, a name of its own for `percentChange`, and warm-up rules that keep a warming-up source out of what is built on it. These mirror the Java engine.

  **Conditions.** The group has `isEqual`, `isNotEqual`, `isGreatThan`, `isGreatOrEqual`, `isLessThan`, `isLessOrEqual` (name, indicator, coefficient) and `isTrue` (name, indicator, predicate). Each registers a new `ConditionRTIndicator`, which reads `1` while the condition holds and `0` while it does not, is ready when its source is, and carries the id `condition`, the source, the range `0:1` and the `N` display hint. `group.isValue(name)` reads any indicator as a flag: `true` when it is ready and its value is neither zero nor NaN, `false` while it warms up, and it throws for a name that is not registered. `equal`, `notEqual`, `greatThan`, `greatOrEqual`, `lessThan` and `lessOrEqual` stay what they were: filters that hold the last value that passed.

  **`distanceMa` accepts any moving average, and only those.** `sma`, `ema`, `mma`, `wma`, `wmaIncremental`, `hma`, `tema` and `kama` are accepted, found by their id, so a read-only view of one passes too. Any other indicator throws `Not a moving average indicator: <id>`, where before anything was accepted.

  **Names.** `percentChange(x)` registers as `pchg<x>` (new constant `PREFIX_PERCENT_CHANGE`) and `rateChange(x)` keeps `chg<x>`. A strategy that read the percent change under `chg<x>` reads it under `pchg<x>` now. The two builders no longer replace each other. Registering a name that is already used by a different indicator writes a warning to the console (`The name 'n' now reads a different indicator: A replaced B`); the last registration still wins.

  **`min`, `max` and `sum` of an indicator** take its values only from the update where it is ready, and hold `0` and report not ready until then. Before, the values of a source that was still warming up (an RSI starts at 0) went in and stayed: a minimum stuck at 0 for the whole run.

  **Warm-up of chained smoothing.** An average or a window is fed only once its source is valid. `hma(n)` is ready at update `n + round(sqrt n) - 1` (19 for 16) and reads the unsmoothed difference before that; `stochRsi(n)` is ready at `2n - 1` (27 for 14), or one window after its RSI when it reads another indicator. Values from the ready update on do not change.

### Patch Changes

- Updated dependencies [[`9a72ebc`](https://github.com/QTSurfer/engine-ts/commit/9a72ebcc371a437ea799cbddf8bf54bad6cdfe3a)]:
  - @qtsurfer/core@0.17.0

## 0.16.0

### Minor Changes

- [#6](https://github.com/QTSurfer/engine-ts/pull/6) [`dc30200`](https://github.com/QTSurfer/engine-ts/commit/dc3020010ec49670b6ec6da3d21189d9ee5de57f) Thanks [@mrmx](https://github.com/mrmx)! - The free indicators of the builder describe how a chart should draw them, with the same keys as the Java engine. `IndicatorMeta` gains placement (`plc`, drawn over the price), range (`rng`), floor (`flo`), levels (`lvl`), plot style (`sty`), side (`sde`) and drawn-by-default (`drw`), with typed accessors (`isOverlay`, `getRange`, `getFloor`, `getLevels`, `getPlotStyle`, `getPlotSide`, `isDrawnByDefault` and their setters), and constants for the keys of the parameters (`IndicatorMeta.PERIODS`, `K`, `BAND`, `OUTPUT`...). `PlotStyle` and `PlotSide` are new, `DisplayHint` gains `FRACTION` (`F`), `RATIO` (`R`), `INDEX` (`I`) and `NUMBER` (`N`), and `withMeta` accepts a function that edits the metadata.

  Averages (`sma`, `ema`, `wma`, `tema`, `hma`, `mma`, `kama`) and the Bollinger bands are drawn over the price; `cci` and `macd` carry a zero line; `rsi` and `stochRsi` have a 0 to 100 scale; `cci` and `variance` read as pure numbers, `bollingerPercentB` as a ratio, `volatility` and `percentVolatility` as percentages. An average or MACD of another indicator keeps no placement, and a MACD keeps its zero line. No value changes; the unit of `rsi` and `stochRsi` stays a percentage.

### Patch Changes

- [#6](https://github.com/QTSurfer/engine-ts/pull/6) [`f81518f`](https://github.com/QTSurfer/engine-ts/commit/f81518fff27ab53c3bfa90bf2a703e19e0c84138) Thanks [@mrmx](https://github.com/mrmx)! - A read-only view describes the indicator it wraps: the function form of `withMeta` reaches the wrapped indicator, like the key form and `withDisplayHint` already did. `hide()` on a view marks the view only, never the indicator it wraps, and the view reads as hidden. A view registered under an internal name (`_...`) is registered as a view of its own, so hiding that alias no longer hides the same view when it is held by another entry or handed out again by `getReadOnly`.

- Updated dependencies []:
  - @qtsurfer/core@0.16.0

## 0.15.0

### Minor Changes

- [#4](https://github.com/QTSurfer/engine-ts/pull/4) [`7abf262`](https://github.com/QTSurfer/engine-ts/commit/7abf262d7daad2a03f1a6cb1536badf37286e916) Thanks [@mrmx](https://github.com/mrmx)! - `stochRsi(periods)` and `stochRsi(name, periods)` on the group builder now use Wilder's RSI averages, as their name says.
  The previous default, discrete simple averages, held each RSI value for a whole block of `periods` updates, so the
  stochastic collapsed to 0 and 100 on real series. Behaviour change for strategies that use `stochRsi` without the new flag.
  Two overloads, `stochRsi(periods, sma)` and `stochRsi(name, periods, sma)`, pick the averages explicitly: `true` gives the
  previous behaviour. The `StochasticRsiRTIndicator` constructors are unchanged.

### Patch Changes

- Updated dependencies []:
  - @qtsurfer/core@0.15.0

## 0.14.0

### Minor Changes

- [#2](https://github.com/QTSurfer/engine-ts/pull/2) [`67c092e`](https://github.com/QTSurfer/engine-ts/commit/67c092e3217c1d5ad0ab7301957e25e781b61c8f) Thanks [@mrmx](https://github.com/mrmx)! - `InstrumentGroupRTIndicator` registers the indicators that had no builder method: `atr`, `wma` (the O(1) form), `tema`, `hma`, `mma`, `kama`, `stdDev`, `variance`, `volatility`, `percentVolatility` and `bollingerPercentB`. Each has a default id made of a prefix and its parameters (`atr14`, `wma5`, `kama10_2_30`, `pctB20_2`), the same as the Java engine, and `mma`, `stdDev` and `variance` can also read another indicator of the group.

  New `RichRTIndicator` interface for an indicator that reads a whole bar, with the optional `requiresBarData()` flag. `AtrRTIndicator` sets it. When a group is fed from a ticker stream, where high, low and volume are the exchange's 24-hour statistics, it now reports each such indicator once, as an `IndicatorNotice` you read with `getNotices()`; the indicator keeps updating.

### Patch Changes

- Updated dependencies []:
  - @qtsurfer/core@0.14.0

## 0.13.0

### Minor Changes

- [`b684d75`](https://github.com/QTSurfer/engine-ts/commit/b684d7596de8f40c63d58ca18a338abd7b99d400) Thanks [@mrmx](https://github.com/mrmx)! - First public release, on npm. The TypeScript port of the QTSurfer engine, licensed by Wualabs LTD under the GNU AGPL v3 with the QTSurfer Strategy Exception, or under a commercial licence (`LICENSING.md`):

  - `@qtsurfer/core`: tickers, klines, instruments and the state and window stores.
  - `@qtsurfer/indicators`: real-time streaming indicators, time windows and the instrument group builder, with the same numbers as the Java engine.
  - `@qtsurfer/strategy`: the strategy classes, the signal hierarchy and the backtest pipeline with its simulation layer and session output.

### Patch Changes

- Updated dependencies [[`b684d75`](https://github.com/QTSurfer/engine-ts/commit/b684d7596de8f40c63d58ca18a338abd7b99d400)]:
  - @qtsurfer/core@0.13.0
