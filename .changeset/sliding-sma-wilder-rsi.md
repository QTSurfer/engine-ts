---
"@qtsurfer/indicators": minor
---

**Behaviour change: `sma` is a sliding average and `rsi` is Wilder's, unless you ask otherwise.** A strategy that does not name the mode computes different values after upgrading, as it does on the Java engine.

- `new SmaRTIndicator(periods)`, the `sma(...)` builders, `volatility(...)`, `percentVolatility(...)` and `DistanceFromMaRTIndicator.sma(...)` now average the last `periods` values at every update. They used to average each block of `periods` values and hold the result until the next block closed. For the old values call `withDiscreteMode(true)`, or `sma(name, periods, true)` on a group.
- `new RsiRTIndicator(periods)`, `rsi(periods)` and `new StochasticRsiRTIndicator(periods)` now use Wilder's smoothing. For simple averages pass `sma = true`.
- `sma = true` on the RSI and the Stochastic RSI now means Cutler's RSI over sliding averages. The RSI over block averages is no longer available.
- With `sma = true`, an average over a window with no gain (or no loss) is exactly 0, so the RSI stays within 0 and 100.
- `new RsiRTIndicator(0, false)` no longer reads `NaN`.

Bollinger bands, the standard deviation, MACD and the exponential averages do not change.
