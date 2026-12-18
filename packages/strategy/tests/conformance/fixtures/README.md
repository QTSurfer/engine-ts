# Backtest conformance fixtures

Hand-verified JSON fixtures that pin the canonical backtest simulation contract:
fill math, fees, sizing, yield production and metric definitions. The
conformance suites (`../backtest-conformance.test.ts`, and `../run-conformance.test.ts` for the
`run` tier) load these and assert the engine reproduces every canonical number.

## Tiers

| tier | input | exercises |
|------|-------|-----------|
| `metrics` | a list of yield events (input/output/timestamp) | `YieldMetrics` — metric definitions |
| `pipeline` | a scripted buy/sell signal sequence + config | fill math, fees, sizing, yield production |
| `run` | interleaved bars of several instruments + scripted signals + config | a whole `BacktestRunner.runKlines`: fills, refused signals, fees, yields, final equity |

Pipeline-tier fixtures script the *signals* (not indicator logic) so conformance
is decoupled from indicator parity.

## Conventions

- `expected.canonical` holds the contract numbers; each fixture carries its own
  `tolerances` (`amounts` relative, `ratios` for percent/ratio metrics).
- Scales: a metric whose name ends in `Percent` is 0-100; `winRate` and `cagr` are ratios
  (`cagr` 0.10 is 10%). CAGR does not annualize a span shorter than one year: it is the plain
  equity return there.
- A metric the canonical form has no key for is undefined and the engine reports it as `null`:
  `averageWin`, `averageLoss`, `payoffRatio`, `profitFactor`, `expectancy` and `recoveryFactor`
  are never infinite, `NaN` or a `0` that reads as a result. `grossProfit` and `grossLoss` are
  always there.
- Queued limit, stop and trailing orders resolve against the tick's `last` price only, at the
  start of the next tick (no same-tick lookahead).
- A `run` fixture is the output of the Java engine: its numbers are exact decimal strings, compared
  with a relative tolerance of 1e-12, its bar timestamps are ISO close times, and a refused signal
  compares on its instrument, side and the time of its signal. Under `amm` token amounts compare
  exactly, and so does the text of the first refusal.
- A `run` fixture lists the fills the engine placed itself, the stop an entry attached among them,
  and nothing for an order that was withdrawn. A fixture may carry an `amountTolerance` that
  replaces the 1e-12: a buy that fires at a trail or a stop is rounded down by Java to the volume
  scale of its run (8 decimals in these), and this engine has no such scale, so its amount differs
  by up to 1e-8 of itself.
- Timestamps are epoch millis in the other tiers; CAGR fixtures space first→last trade an exact
  fraction of 365.25 days so the expected value is closed-form.

## Fee legs

The fee `RATE` (`feeRate`, or per-side `feeRateBuy` / `feeRateSell`) says *how
much*; the `feeLeg` says *in which asset*:

- **RECEIVED** (default): buy fee in BASE, sell fee in QUOTE — the everyday spot
  mechanic. `pipeline-long-roundtrip-fees` and `pipeline-asymmetric-fees`.
- **QUOTE**: fee in QUOTE on both sides (perps / cash-PnL); the buy fee is
  reserved out of the all-in cash at sizing so the balance never goes negative.
  `pipeline-quote-fees`.

## Fixture inventory

| file | tier | pins |
|------|------|------|
| `metrics-mixed-trades.json` | metrics | win iff yield>0, Sortino denominator, equity curve, CAGR over a 365.25-day (exponent-1) span, weeklyReturns (fixed 7-day windows from first yield timestamp) |
| `metrics-cagr-multiyear.json` | metrics | CAGR annualization — two trades exactly two 365.25-day years apart (exponent 1/2) so CAGR (0.10) differs from total return (0.21) |
| `metrics-dirty-returns.json` | metrics | Sharpe and Sortino over the exact per-trade return (returns that are not exact at two significant digits), the equity curve and the weekly vector over a one-year span |
| `metrics-profit-loss.json` | metrics | gross profit and gross loss, a zero-yield trade as a loss of nothing that still counts in `lossCount` and in the `averageLoss` denominator, payoff ratio, profit factor, expectancy, recovery factor |
| `pipeline-percent-lock.json` | pipeline | fractional entry sizing: 50% of the available funds is committed, so the round trip trades 5 base (500 quote) and the yield basis is the 500 actually committed |
| `pipeline-maker-taker.json` | pipeline | a maker/taker fee model charges the taker rate on both sides of a market round trip (the maker rate is only for limit fills) |
| `pipeline-limit-fill.json` | pipeline | a queued limit buy resolves on the next tick against `last`, fills at the limit price as maker; the market exit is taker |
| `pipeline-stop-loss.json` | pipeline | a filled buy carrying a stop price places a protective stop sell; it fires on `last` at or below the stop and fills at the stop price |
| `pipeline-trailing-stop.json` | pipeline | percent-from-extreme trailing stop: the extreme starts at the signal price, follows `last` upward, and the stop fires when `last` falls the trail percent from it, filling at that level |
| `pipeline-kline-roundtrip-fees.json` | pipeline | the bar path: the long round-trip numbers replayed as closed flat-OHLC bars through a kline strategy (`BacktestRunner.runKlines`), so the bar path is the same simulation as the ticker path |
| `pipeline-long-roundtrip-fees.json` | pipeline | symmetric 0.1% both-side fees (RECEIVED), all-in buy@100 → sell@110 → net yield 9.78011% |
| `pipeline-asymmetric-fees.json` | pipeline | per-side fee routing — buy 0.1% (base), sell 0.2% (quote) → output 1096.7022 (a single shared rate would land 1097.8011) |
| `pipeline-quote-fees.json` | pipeline | FeeLeg.QUOTE — fee in QUOTE both sides, buy fee reserved at sizing → round trip 1000 → 1097.802198, all fees in quote (2.097902), no base entry |
| `run-two-instruments-all-in.json` | run | one position per instrument over one balance: an all-in entry leaves nothing for the other instrument, whose later sell has no position |
| `run-two-instruments-lock-50.json` | run | overlapping positions of two instruments, each entry 50% of the funds with the realized profit |
| `run-two-instruments-lock-60.json` | run | the cap on what is not locked: with 60% of the funds in one position, the entry on the other instrument takes the 40% left |
| `run-classic-maker-taker-slippage.json` | run | the `classic` emulator: taker rate on market fills, maker rate on a resting limit fill, slippage on every fill, and an entry sized at its fill price |
| `run-amm-lone-swap-average.json`, `run-amm-lone-swap-spot.json` | run | the `amm` emulator on pump.fun's curve: the same falling bar priced with the pool's price estimated from the bar, and with the close taken as the pool's price |
| `run-amm-refused-slippage.json` | run | a buy past `maxSlippagePct` is refused and pays only the network fee |
| `run-amm-refused-vault.json` | run | a sale a PumpSwap pool cannot pay is refused, the position stays open and a later sell fills |
| `run-amm-graduation-refuse.json`, `run-amm-graduation-continue.json` | run | a token that graduated during a bar: its exit refused, or priced as a PumpSwap pool |
| `run-amm-curve-floor.json` | run | a sale at the curve's lowest price is priced on the lowest curve that sold the seller's tokens |
| `run-resting-buy-then-sell-same-bar.json`, `run-resting-sell-then-buy-same-bar.json`, `run-resting-limit-buy-never-then-sell.json` | run | an order is judged by the position held when it is sent, whatever is queued |
| `run-resting-buy-replaced.json`, `run-resting-sell-replaced.json`, `run-resting-trailing-sell-replaces-limit-sell.json` | run | one entry and one exit are queued: a later one takes the place of the earlier |
| `run-resting-market-buy-withdraws-limit-buy.json`, `run-resting-market-sell-withdraws-limit-sell.json`, `run-resting-stop-fires-with-limit-sell-resting.json` | run | what withdraws a queued order: a market order of the same side, and the position closing |
| `run-resting-two-instruments-resting-lock-60.json`, `run-resting-two-instruments-resting-all-in.json`, `run-resting-stop-buy.json` | run | a queued entry takes its funds when it is sent |
| `run-resting-multi-sell-then-buy.json`, `run-resting-multi-sell-then-buy-same-bar.json` | run | under multi-entry a queued sell and a queued buy of one instrument both rest, and the yield costs every entry (the first has no fees, the second has) |
| `run-resting-multi-ladder-with-limit-sell.json` | run | a ladder of entries of one instrument, each costing its own funds, closed by a limit sell: the yield is net of every entry and every sell fee |
| `run-resting-trailing-buy-fills-above-seed.json`, `run-resting-trailing-buy-fills-below-seed.json` | run | a trailing buy is sized at the price it fires at, spends the funds and attaches no trailing sell. They carry an `amountTolerance` |
| `run-resting-limit-buy-left-open.json`, `run-amm-resting-buy-left-open.json` | run | an order still resting when the data ends is left open, and nothing is filled |
| `run-resting-attached-stop-and-*.json` | run | the stop an entry attached was placed first, so it fills before a sell of the strategy that crosses on the same bar; its fill is listed |
| `run-amm-resting-*.json` | run | the same rules for market orders on their way to a pool |

## Sync rule

These fixtures mirror a canonical source maintained in the Java engine. When a
canonical number changes there, copy the updated numbers here identically —
the prose (`description`, this table) may be adapted for the TS repo, but the
`expected.canonical` values themselves must not. A numeric divergence between
the two engines' conformance suites means a bug in whichever engine changed
last, not a fixture to "fix" locally.

The `run` files are outputs generated with a released Java engine from synthetic bars, and the
files here are their copy of record: to change one, generate it again with that engine.
