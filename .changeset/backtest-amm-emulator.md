---
"@qtsurfer/strategy": minor
---

New `amm` execution emulator, for tokens that trade against an on-chain pool: pump.fun's bonding curve, a PumpSwap pool or a constant-product pool. It rebuilds the pool from the price an order lands at and prices the swap in the integer arithmetic of the chain, with the pool's fee, a network fee, graduation and a slippage limit. `auto` with `venue: "dex"` now resolves to it. The run's `feeLeg` must be `QUOTE`.

A venue can refuse an order: `BacktestResult.refusedOrders` counts them, the strategy gets a `strategy.orders-refused` notice and the signal's marker says `venue-refused`.

For custom models: `SlippageContext` also carries `instrument`, `baseAmount` and `orderPrice`; a `SlippageModel` may price a buy from what it spends with `buyExactIn`, and may refuse an order by throwing `OrderRefusedError`.

Type change: `IgnoredReason` gains `venue-refused`, so an exhaustive switch over it needs the case.
