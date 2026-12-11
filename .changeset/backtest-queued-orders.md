---
'@qtsurfer/strategy': minor
---

**Behaviour change in backtests.** An order is judged and funded when it is sent, as the Java engine does, not when it fills:

- a sell sent while flat is dropped (`no-position`) and a buy sent while long is dropped (`already-long`), even if a queued order would change that first;
- a queued buy takes its cash when it is sent, so later buys, of any instrument, are sized without it;
- one buy and one sell of the strategy are queued per instrument: a later one withdraws the earlier one (`cancelled`). Under `LONG_MULTI` every buy stays queued. The stop an entry attached is not affected;
- closing a position withdraws every order queued for its instrument;
- `leftOpen` states an `amount` for a queued buy too.

A strategy that kept two sell orders queued, a stop-loss and a take-profit, now keeps only the last one: put the stop-loss on the entry with `setStopPrice`.
