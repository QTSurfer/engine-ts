---
"@qtsurfer/indicators": patch
---

`RsiRTIndicator` is faster when other indicators run in the same process, with Wilder's averages (the default) and with simple ones (`sma = true`): it works the two averages out itself instead of through a chain of indicators, which cost several times more once the engine had run different indicator types. A test pins both to the previous chained version to the last bit, so the values do not change. The Stochastic RSI over it is faster too.
