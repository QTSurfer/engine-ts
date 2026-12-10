---
"@qtsurfer/strategy": minor
---

A backtest can name its execution emulator with `BacktestConfig.emulator`, a kind and its parameters, checked before the run; the result carries it resolved in `BacktestResult.emulator`. Two kinds: `classic`, the fee and slippage of the simulation as parameters, and `auto`, which picks the kind from the venue type (only `cex`, which is `classic`, for now). `emulators` lists the kinds and their parameters. A run without a spec does not change.
