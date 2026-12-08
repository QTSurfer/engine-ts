---
"@qtsurfer/strategy": patch
---

A backtest over several instruments keeps a position for each one, over one balance, as the Java engine does. Before, there was one position for all of them: a sell of an instrument closed whatever was held at that instrument's price, a queued limit, stop or trailing order resolved against the prices of any instrument, and the protective stop of one entry replaced that of another. An entry made while any position is open now takes its share of the run's funds, capped at what the open positions have not spent. `session.trades` is built per instrument, a slippage model reads the ticker of the instrument that trades, and `BacktestExecutionPipeline.getStatus` takes an optional instrument. The results of backtests over a single instrument do not change.
