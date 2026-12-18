---
"@qtsurfer/strategy": minor
---

`BacktestConfig` has a new `attachData`: the `data` of the notice that attaches the strategy to its source, as a live run gives it to `onAttach` (text values under text keys, given as a `Map` or a plain object, read with `getData`, `hasData`, `getDataCount` and `getDataKey`). A backtest has no notice, so a strategy that sizes or refuses on a score it is attached with (a `risk.score`, a `signal.score`) could not be tested for those branches; now the caller says what the notice would have carried. `run` and `runKlines` hand the entries to `onAttach`, the context the strategy is detached with keeps them, and a config reused for several runs gives every run the same ones. Without it, or with `null` or an empty map, the context has no data, as before. A key or a value that is not text fails the run with a `TypeError` before any hook runs.
