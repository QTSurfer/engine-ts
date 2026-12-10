---
"@qtsurfer/strategy": minor
---

A detach ends what the strategy is given, and nothing else. After `detach(...)` the strategy gets no more data of the instrument, but the simulated venue is still shown it for as long as something is pending: an order resting there (a limit, a stop, a trailing stop, a market order the fill policy lands on a later data point) or the stop an entry attached. A run that detached everything goes on, showing only the venue, until nothing is pending. Before, an exit placed in the same update as the detach, with a fill policy that lands it later, was lost. `totalTicks` still counts only the points the strategy was given.

A run invents no fill for what is still open when it ends. `BacktestResult.leftOpen` lists, per instrument, the position still held and the orders still resting, the stop an entry attached among them, read after `onDetach` has run; `describeLeftOpen` writes it as a sentence.
