---
"@qtsurfer/core": minor
"@qtsurfer/indicators": minor
"@qtsurfer/strategy": minor
---

Strategies have notices, as in the Java engine. `strategy.getNotices()` returns the strategy's own and then those of its indicator groups, and a backtest that ends with a position open or an order resting raises `strategy.left-open-at-end` (`WARN` if an order rests, `NOTICE` if only positions are open). A strategy can raise its own with `raiseNotice(...)`. `Notice` and `NoticeLevel` are new in `@qtsurfer/core`.

Type change: `IndicatorNotice` extends `Notice`, so its levels are `NOTICE`, `WARN` and `ERROR`. `INFO` is gone; no notice was ever raised with it.
