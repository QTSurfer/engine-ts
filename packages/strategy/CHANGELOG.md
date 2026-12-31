# @qtsurfer/strategy

## 0.24.0

### Patch Changes

- Updated dependencies [[`4138d71`](https://github.com/QTSurfer/engine-ts/commit/4138d71176d6314af7471ce8b580e06378c3c12f)]:
  - @qtsurfer/indicators@0.24.0
  - @qtsurfer/core@0.24.0

## 0.23.0

### Minor Changes

- [#33](https://github.com/QTSurfer/engine-ts/pull/33) [`5449fcc`](https://github.com/QTSurfer/engine-ts/commit/5449fcc931ac1825b999c7d1e04f38b76f425315) Thanks [@mrmx](https://github.com/mrmx)! - `BacktestConfig` has a new `attachData`: the `data` of the notice that attaches the strategy to its source, as a live run gives it to `onAttach` (text values under text keys, given as a `Map` or a plain object, read with `getData`, `hasData`, `getDataCount` and `getDataKey`). A backtest has no notice, so a strategy that sizes or refuses on a score it is attached with (a `risk.score`, a `signal.score`) could not be tested for those branches; now the caller says what the notice would have carried. `run` and `runKlines` hand the entries to `onAttach`, the context the strategy is detached with keeps them, and a config reused for several runs gives every run the same ones. Without it, or with `null` or an empty map, the context has no data, as before. A key or a value that is not text fails the run with a `TypeError` before any hook runs.

- [#32](https://github.com/QTSurfer/engine-ts/pull/32) [`e779eae`](https://github.com/QTSurfer/engine-ts/commit/e779eae06ded74df4847b8435a4cd6ef3befdc0a) Thanks [@mrmx](https://github.com/mrmx)! - `YieldMetrics` and its snapshot report the trade-level profit and loss figures of the Java engine, with the same definitions: `grossProfit` and `grossLoss` (sums in the quote currency, the loss as a positive number), `averageWin`, `averageLoss`, `payoffRatio`, `profitFactor`, `expectancy` and `recoveryFactor`. A zero-yield trade is a loss of nothing: it counts in `lossCount` and in the `averageLoss` denominator. The six quotients are `null` when they are undefined (no trades, no wins, no losses, nothing lost, an equity that never fell), never infinite or `NaN`, and never a zero that would read as a result. The sums are kept with compensated addition, so they stay within one unit of the last place of the exact sum however many trades there are. `maxDrawdown` is now measured, like `maxDrawdownPercent` already was, only from a peak above zero, as in the Java engine: with no initial capital and an equity that has not yet been positive there is no peak to fall from, so both stay 0. A run with a positive initial capital is unchanged.

### Patch Changes

- Updated dependencies []:
  - @qtsurfer/core@0.23.0
  - @qtsurfer/indicators@0.23.0

## 0.22.0

### Minor Changes

- [#28](https://github.com/QTSurfer/engine-ts/pull/28) [`3c8f3f1`](https://github.com/QTSurfer/engine-ts/commit/3c8f3f16f3637c020bde10b27b972cfed48a3003) Thanks [@mrmx](https://github.com/mrmx)! - New `amm` execution emulator, for tokens that trade against an on-chain pool: pump.fun's bonding curve, a PumpSwap pool or a constant-product pool. It rebuilds the pool from the price an order lands at and prices the swap in the integer arithmetic of the chain, with the pool's fee, a network fee, graduation and a slippage limit. `auto` with `venue: "dex"` now resolves to it. The run's `feeLeg` must be `QUOTE`.

  A venue can refuse an order: `BacktestResult.refusedOrders` counts them, the strategy gets a `strategy.orders-refused` notice and the signal's marker says `venue-refused`.

  For custom models: `SlippageContext` also carries `instrument`, `baseAmount` and `orderPrice`; a `SlippageModel` may price a buy from what it spends with `buyExactIn`, and may refuse an order by throwing `OrderRefusedError`.

  Type change: `IgnoredReason` gains `venue-refused`, so an exhaustive switch over it needs the case.

- [#23](https://github.com/QTSurfer/engine-ts/pull/23) [`5ba017a`](https://github.com/QTSurfer/engine-ts/commit/5ba017a72b4ae244c8f05e93fa4378000f4ce588) Thanks [@mrmx](https://github.com/mrmx)! - A detach ends what the strategy is given, and nothing else. After `detach(...)` the strategy gets no more data of the instrument, but the simulated venue is still shown it for as long as something is pending: an order resting there (a limit, a stop, a trailing stop, a market order the fill policy lands on a later data point) or the stop an entry attached. A run that detached everything goes on, showing only the venue, until nothing is pending. Before, an exit placed in the same update as the detach, with a fill policy that lands it later, was lost. `totalTicks` still counts only the points the strategy was given.

  A run invents no fill for what is still open when it ends. `BacktestResult.leftOpen` lists, per instrument, the position still held and the orders still resting, the stop an entry attached among them, read after `onDetach` has run; `describeLeftOpen` writes it as a sentence.

- [#22](https://github.com/QTSurfer/engine-ts/pull/22) [`517753c`](https://github.com/QTSurfer/engine-ts/commit/517753ccca8d2ccfdfdb45ad18345b42a95b4f84) Thanks [@mrmx](https://github.com/mrmx)! - A backtest can name its execution emulator with `BacktestConfig.emulator`, a kind and its parameters, checked before the run; the result carries it resolved in `BacktestResult.emulator`. Two kinds: `classic`, the fee and slippage of the simulation as parameters, and `auto`, which picks the kind from the venue type. `emulators` lists the kinds and their parameters. A run without a spec does not change.

- [#28](https://github.com/QTSurfer/engine-ts/pull/28) [`3c8f3f1`](https://github.com/QTSurfer/engine-ts/commit/3c8f3f16f3637c020bde10b27b972cfed48a3003) Thanks [@mrmx](https://github.com/mrmx)! - **Behaviour change in backtests.** An order is judged and funded when it is sent, as the Java engine does, not when it fills:

  - a sell sent while flat is dropped (`no-position`) and a buy sent while long is dropped (`already-long`), even if a queued order would change that first;
  - a queued buy takes its cash when it is sent, so later buys, of any instrument, are sized without it;
  - one buy and one sell of the strategy are queued per instrument: a later one withdraws the earlier one (`cancelled`). Under `LONG_MULTI` every buy stays queued. The stop an entry attached is not affected;
  - closing a position withdraws every order queued for its instrument;
  - `leftOpen` states an `amount` for a queued buy too.

  A strategy that kept two sell orders queued, a stop-loss and a take-profit, now keeps only the last one: put the stop-loss on the entry with `setStopPrice`.

- [#26](https://github.com/QTSurfer/engine-ts/pull/26) [`2cae1e4`](https://github.com/QTSurfer/engine-ts/commit/2cae1e4c945194132cb5002b8bb787676ed34f0a) Thanks [@mrmx](https://github.com/mrmx)! - Strategies have notices, as in the Java engine. `strategy.getNotices()` returns the strategy's own and then those of its indicator groups, and a backtest that ends with a position open or an order resting raises `strategy.left-open-at-end` (`WARN` if an order rests, `NOTICE` if only positions are open). A strategy can raise its own with `raiseNotice(...)`. `Notice` and `NoticeLevel` are new in `@qtsurfer/core`.

  Type change: `IndicatorNotice` extends `Notice`, so its levels are `NOTICE`, `WARN` and `ERROR`. `INFO` is gone; no notice was ever raised with it.

### Patch Changes

- Updated dependencies [[`1062ae6`](https://github.com/QTSurfer/engine-ts/commit/1062ae673d148f2df74efb9685048c4e84266cd3), [`00e1da4`](https://github.com/QTSurfer/engine-ts/commit/00e1da4537c8b406a1323e5ed55583f7fe4c21d4), [`2cae1e4`](https://github.com/QTSurfer/engine-ts/commit/2cae1e4c945194132cb5002b8bb787676ed34f0a)]:
  - @qtsurfer/indicators@0.22.0
  - @qtsurfer/core@0.22.0

## 0.21.0

### Patch Changes

- [#21](https://github.com/QTSurfer/engine-ts/pull/21) [`b7feab8`](https://github.com/QTSurfer/engine-ts/commit/b7feab8698fb6c3b7a1e46ee651bf8b78e084fb6) Thanks [@mrmx](https://github.com/mrmx)! - A backtest over several instruments keeps a position for each one, over one balance, as the Java engine does. Before, there was one position for all of them: a sell of an instrument closed whatever was held at that instrument's price, a queued limit, stop or trailing order resolved against the prices of any instrument, and the protective stop of one entry replaced that of another. An entry made while any position is open now takes its share of the run's funds, capped at what the open positions have not spent. `session.trades` is built per instrument, a slippage model reads the ticker of the instrument that trades, and `BacktestExecutionPipeline.getStatus` takes an optional instrument. The results of backtests over a single instrument do not change.

- Updated dependencies [[`01c762f`](https://github.com/QTSurfer/engine-ts/commit/01c762f7b53a744c15f97e38d0828baa52207a2a)]:
  - @qtsurfer/indicators@0.21.0
  - @qtsurfer/core@0.21.0

## 0.20.1

### Patch Changes

- [#17](https://github.com/QTSurfer/engine-ts/pull/17) [`8825a84`](https://github.com/QTSurfer/engine-ts/commit/8825a84d47c6bab37d06c94dd9e83f1badd2dc83) Thanks [@mrmx](https://github.com/mrmx)! - The context a backtest hands to `onAttach` and `onDetach` lists the instruments of the data the run replays, together with those the strategy held before the run. It was empty for a strategy that finds its instruments in the data, so `getInstrument(0)` threw there. As a consequence, a `detach(context)` from `onAttach` is now about the first listed instrument, not about `backtest/spot`.

- Updated dependencies []:
  - @qtsurfer/core@0.20.1
  - @qtsurfer/indicators@0.20.1

## 0.20.0

### Minor Changes

- [#15](https://github.com/QTSurfer/engine-ts/pull/15) [`a1c6aee`](https://github.com/QTSurfer/engine-ts/commit/a1c6aeeb6761f4bf9b4e5e0f989362a6737fe811) Thanks [@mrmx](https://github.com/mrmx)! - The context of an attachment can carry the data of the notice that made it. `StrategyContext` reads it with `getData(key)` (the empty string when the key is missing, or `null`), `hasData(key)`, `getDataCount()` and `getDataKey(index)` (keys in ascending order of their characters, a `RangeError` for an index out of range), all scalars like the other accessors, and `StrategyContext.builder().data(...)` sets it from a `Map` or a plain object (copied, sorted, immutable; `null`, `undefined` or no entry means none; a key or a value that is not text throws a `TypeError`). `detached()` keeps the data, and `equals` and `toString` include it: `toString` now prints `data={...}` between the instruments and `warmingUp`. A context built without data answers the empty string and 0, as before. This mirrors the Java engine.

### Patch Changes

- Updated dependencies []:
  - @qtsurfer/core@0.20.0
  - @qtsurfer/indicators@0.20.0

## 0.19.0

### Minor Changes

- [#13](https://github.com/QTSurfer/engine-ts/pull/13) [`a17abb9`](https://github.com/QTSurfer/engine-ts/commit/a17abb9334beca98e4b16256742400ae056f8520) Thanks [@mrmx](https://github.com/mrmx)! - A backtest applies the detach a strategy asks for. `detach(instrument)` and `detach(context)` emit a `DETACH` system signal that `BacktestRunner` used to ignore, so the strategy went on receiving every data point. From the next data point a detached instrument is read by nobody: neither the strategy nor the simulated venue, so its pending orders and stops stay as they are, and `totalTicks` does not count it. The other instruments go on. When the strategy detaches the attachment of the run (`"backtest"`) or every instrument of the data, the run ends there and `onDetach` is called once with the reason `STRATEGY` instead of `OWNER`; a detach from `onAttach` reads nothing. `onDetach` runs with `setSourceDetaching(true)`, so a `detach(...)` inside it emits nothing. The metrics and the equity curve still span the whole data, whether or not the run was cut short. A strategy that never detaches runs as before. This mirrors the Java engine.

- [#13](https://github.com/QTSurfer/engine-ts/pull/13) [`1fc6243`](https://github.com/QTSurfer/engine-ts/commit/1fc62433738752366b4c58d06580a943627b49a8) Thanks [@mrmx](https://github.com/mrmx)! - A backtest can scale in. A strategy in `ExecutionMode.LONG_MULTI` (`setMultiEntryEnabled(true)`), which the backtest used to store and ignore, now builds its position in steps, as the Java engine's multi-entry pipeline does. Every buy while long adds an entry to the one position, where before it was dropped as `already-long`. The first entry spends `buyPercent` of the cash; each further one spends `buyPercent` of the funds of the run (the initial funding plus what the positions closed so far made, as the Java engine sizes a backtest's entries) and never more than the entries of the open position have not locked (what a partial sell brings back is not funds again until the position closes). A sell sells `sellPercent` percent of what the position holds (100 by default; 0 is dropped as `zero-size`), and a partial sell leaves the rest open with its stops. The protective stop of an entry that asks for one is re-placed for the whole position, and one that asks for none leaves the existing stop covering all of it. The yield is one, when the position closes: what every sell brought in less what every entry cost; `session.trades` shows that as one trade at the average entry and exit price. A strategy in `LONG` runs exactly as before: one entry, and a sell closes the position whatever its `sellPercent`.

- [#13](https://github.com/QTSurfer/engine-ts/pull/13) [`add9103`](https://github.com/QTSurfer/engine-ts/commit/add9103a278b8959907b4579d7a26ab8df1404bb) Thanks [@mrmx](https://github.com/mrmx)! - A buy or sell signal can ask for its own size. `setSizePercent(percent)` takes a number from 0 to 100 (it throws for anything else, NaN included) and `getSizePercent()` reads it, `undefined` when the signal asks for none. It is the share of its own base the signal trades: on a buy, the percent of the funds the entry spends, never more than what the open entries have not locked, which replaces the run's `buyPercent` for that signal only (a size of 0 buys nothing and is dropped as `zero-size`); on a sell, the percent of the open position, as `sellPercent` was. It works in `LONG` and `LONG_MULTI`, so a strategy can buy 10% of the funds, then 20%, then everything that is left. `setSellPercent` stays as the sell side's name and writes the same number, without validating it; `getSellPercent()` is the size, or 100 when there is none. `MarketHintSignal.KEY_SELL_PERCENT` (`"_sellPct"`) is replaced by `KEY_SIZE_PERCENT` (`"_sizePct"`). This mirrors the Java engine.

  Next to it, `setMaxPercent(percent)` / `getMaxPercent()` ask for a share, from 0 to 100, of the most the signal can trade. On a buy that is a share of what the run allows an entry: the `buyPercent` share of the funds, or all that is left unlocked when `buyPercent` is 100, and never more than what is left. 100 is that maximum, `buyPercent` is a ceiling it never passes (a `sizePercent` takes its place), and 0 buys nothing. On a sell the most is the open position, so it means what `sizePercent` means. A signal has one size: `setSizePercent`, `setMaxPercent` and `setSellPercent` each take back the others, and `getSellPercent()` reads `sizePercent`, else `maxPercent`, else 100.

### Patch Changes

- Updated dependencies [[`15406bd`](https://github.com/QTSurfer/engine-ts/commit/15406bd251feb5fa42c2a3fad6010c97c026b3ff)]:
  - @qtsurfer/indicators@0.19.0
  - @qtsurfer/core@0.19.0

## 0.18.0

### Minor Changes

- [#11](https://github.com/QTSurfer/engine-ts/pull/11) [`3de6e97`](https://github.com/QTSurfer/engine-ts/commit/3de6e9715278e8d705f357145cc768059a8abec6) Thanks [@mrmx](https://github.com/mrmx)! - A strategy can ask the platform to detach a market-data source. `detach(instrument)` asks for the source that reads that instrument, and `detach(context)`, for use from `onAttach` and `onDetach`, for the attachment the context describes, named by its id; the signal is about the first instrument of the context, or about its exchange and segment when it has none. Each emits a new `SystemSignal`, of the new event type `StrategyEventType.System` with the action `DETACH`, an optional `attachment` id and an optional `reason`. It is a signal for the platform that hosts the run, not an order: an execution pipeline ignores it, and a host that has no source to detach, such as a backtest, does nothing with it. `setSourceDetaching(boolean)` is for the host: while it is set around `onDetach`, `detach(...)` emits nothing. `StrategyContext.REASON_STRATEGY` (`"STRATEGY"`) is a new detach reason, for an attachment the strategy itself ended, accepted wherever the other reasons are. These mirror the Java engine.

### Patch Changes

- Updated dependencies []:
  - @qtsurfer/core@0.18.0
  - @qtsurfer/indicators@0.18.0

## 0.17.0

### Minor Changes

- [#8](https://github.com/QTSurfer/engine-ts/pull/8) [`9a72ebc`](https://github.com/QTSurfer/engine-ts/commit/9a72ebcc371a437ea799cbddf8bf54bad6cdfe3a) Thanks [@mrmx](https://github.com/mrmx)! - A strategy is told when a market-data source is attached to it and detached from it. `Strategy` gains `onAttach(context)` and `onDetach(context)`, which do nothing unless a strategy overrides them. The new `StrategyContext`, built with `StrategyContext.builder()`, says which attachment it is, where its data comes from (venue type, exchange, segment and data type, each also as a lower-case name for a caller that compares strings), which instruments it covers, whether the strategy is still warming up and, on a detach, why it ended; its accessors return scalars and two enums, never a collection. `@qtsurfer/core` adds the `VenueType` and `MarketDataSource` enums. `BacktestRunner` calls `onAttach` once before the first data point and `onDetach` once after the last, with the reason `OWNER`, also when an update throws but not when `onAttach` itself threw. Signals emitted from the hooks are handled like any other, and the results of a strategy that does not override them do not change.

### Patch Changes

- Updated dependencies [[`17976f0`](https://github.com/QTSurfer/engine-ts/commit/17976f03f382b95a194a7104ab7de3264b2ffdf9), [`9a72ebc`](https://github.com/QTSurfer/engine-ts/commit/9a72ebcc371a437ea799cbddf8bf54bad6cdfe3a)]:
  - @qtsurfer/indicators@0.17.0
  - @qtsurfer/core@0.17.0

## 0.16.0

### Minor Changes

- [#6](https://github.com/QTSurfer/engine-ts/pull/6) [`1c8f2cf`](https://github.com/QTSurfer/engine-ts/commit/1c8f2cf1a1d605879903a2774bdfa3bb8b271d10) Thanks [@mrmx](https://github.com/mrmx)! - A strategy has a global state store. `getGlobalStateStore()` returns the store of the strategy as a whole, created on first use and the same object on every call. It is a namespace of its own: a key written in it is never seen through an instrument's store (`getStateStore(instrument)`, which is unchanged), and the other way round. The windows of an instrument still use that instrument's store.

### Patch Changes

- Updated dependencies [[`f81518f`](https://github.com/QTSurfer/engine-ts/commit/f81518fff27ab53c3bfa90bf2a703e19e0c84138), [`dc30200`](https://github.com/QTSurfer/engine-ts/commit/dc3020010ec49670b6ec6da3d21189d9ee5de57f)]:
  - @qtsurfer/indicators@0.16.0
  - @qtsurfer/core@0.16.0

## 0.15.0

### Patch Changes

- Updated dependencies [[`7abf262`](https://github.com/QTSurfer/engine-ts/commit/7abf262d7daad2a03f1a6cb1536badf37286e916)]:
  - @qtsurfer/indicators@0.15.0
  - @qtsurfer/core@0.15.0

## 0.14.0

### Patch Changes

- Updated dependencies [[`67c092e`](https://github.com/QTSurfer/engine-ts/commit/67c092e3217c1d5ad0ab7301957e25e781b61c8f)]:
  - @qtsurfer/indicators@0.14.0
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
  - @qtsurfer/indicators@0.13.0
