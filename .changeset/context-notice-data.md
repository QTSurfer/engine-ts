---
"@qtsurfer/strategy": minor
---

The context of an attachment can carry the data of the notice that made it. `StrategyContext` reads it with `getData(key)` (the empty string when the key is missing, or `null`), `hasData(key)`, `getDataCount()` and `getDataKey(index)` (keys in ascending order of their characters, a `RangeError` for an index out of range), all scalars like the other accessors, and `StrategyContext.builder().data(...)` sets it from a `Map` or a plain object (copied, sorted, immutable; `null`, `undefined` or no entry means none; a key or a value that is not text throws a `TypeError`). `detached()` keeps the data, and `equals` and `toString` include it: `toString` now prints `data={...}` between the instruments and `warmingUp`. A context built without data answers the empty string and 0, as before. This mirrors the Java engine.
