---
"@qtsurfer/indicators": minor
---

**Behaviour change: `equal`, `notEqual`, `greatThan`, `greatOrEqual`, `lessThan` and `lessOrEqual` in their `(name, indicator, number)` form are conditions**, the same as `isEqual` and the other `is*` forms: the value is `1` while the comparison holds and `0` while it does not, and the entry is ready when its source is. They used to keep the last source value that passed the comparison. A strategy that uses these forms changes its values, and can change its trades. For the previous filter use `predicate(name, indicator, fn)`. The forms that select between indicators are unchanged.
