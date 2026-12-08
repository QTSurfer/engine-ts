---
"@qtsurfer/strategy": patch
---

The context a backtest hands to `onAttach` and `onDetach` lists the instruments of the data the run replays, together with those the strategy held before the run. It was empty for a strategy that finds its instruments in the data, so `getInstrument(0)` threw there. As a consequence, a `detach(context)` from `onAttach` is now about the first listed instrument, not about `backtest/spot`.
