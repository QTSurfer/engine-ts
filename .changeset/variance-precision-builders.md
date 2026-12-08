---
"@qtsurfer/indicators": minor
---

The group builders `stdDev`, `variance`, `bollinger` and `bollingerPercentB` take the variance precision as an optional last argument, and what is computed with `"fast"` carries `precision=fast` in its metadata (`IndicatorMeta.PRECISION`). `withPrecision` now throws a `RangeError` for a value other than `"exact"` or `"fast"`, which used to be taken as exact. Nothing changes for the exact default.
