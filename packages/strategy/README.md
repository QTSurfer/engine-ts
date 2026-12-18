# @qtsurfer/strategy

Strategy framework for trading signal generation and backtesting. 1-a-1 port of the Java engine's strategy module.

```bash
npm install @qtsurfer/strategy
```

## Architecture

```
AbstractStrategy                    — base: listener management, properties, stats
  └─ AbstractSubscriptionStrategy<T> — indicator groups, crossover detection, signal emission
      └─ AbstractTickerStrategy      — accepts Ticker data, default indicators
```

### Signal Hierarchy

```
StrategyEvent (interface)
  └─ AbstractStrategyEvent           — key-value properties
      └─ StrategySignal (interface)
          └─ AbstractStrategySignal
              └─ InfoStrategySignal
                  └─ EventTypeValueSignal
                      └─ MarketHintSignal  — price, stopLoss, orderKind
                          ├─ BuySignal
                          └─ SellSignal
```

### Execution Pipeline

```
Ticker[] → Strategy.update() → emits BuySignal/SellSignal
  → BacktestExecutionPipeline.handle() → fake fill at signal price + fees
  → produces StrategyYield (input, output, yield%, instrument, currency)
  → YieldMetrics accumulates stats (Sharpe, Sortino, CAGR, drawdown)
```

## Usage

### Strategy Definition

```ts
import { AbstractTickerStrategy, BuySignal, SellSignal } from "@qtsurfer/strategy";
import type { Ticker } from "@qtsurfer/core";
import type { InstrumentGroupRTIndicator } from "@qtsurfer/indicators";

class EmaCrossover extends AbstractTickerStrategy {
  private readonly emaCross = new CrossDetector();

  protected override setupIndicators(indicators: InstrumentGroupRTIndicator) {
    super.setupIndicators(indicators);
    indicators.ema("emaFast", 3).ema("emaSlow", 7);
  }

  override update(ticker: Ticker) {
    this.updateInstrument(ticker.instrument, ticker.timestamp);
    const ind = this.updateIndicators(ticker.instrument, ticker);
    const fast = ind.getIndicatorValue("emaFast");
    const slow = ind.getIndicatorValue("emaSlow");

    const cross = this.emaCross.check(fast, slow);
    if (cross.above) {
      this.emitBuy(ticker.instrument, ticker.last ?? 0);
    }
    if (cross.below) {
      this.emitSell(ticker.instrument, ticker.last ?? 0);
    }
  }
}
```

### Strategy Settings

A strategy sets its own configuration from its constructor:

```ts
class Dca extends AbstractTickerStrategy {
  constructor() {
    super("Dca");
    this.setPercentGain(0.5);              // read back with getPercentGain()
    this.setMinGain(2);                    // getMinGain()
    this.setMultiEntryEnabled(true);       // execution mode LONG_MULTI (false: LONG)
    this.setWhitelistedCurrencies(["BTC", "ETH"]);  // base assets; "¿USD" and "USD¿" are wildcards
    this.setBlacklistedCurrencies(["DOGE"]);
    this.setEnableIndicatorsSignals(true);
  }

  // Which instruments the strategy takes. The default keeps the instruments quoted in the
  // output currency (when one is set) whose base the currency filter allows.
  override acceptInstrument(instrument: Instrument): boolean {
    return !instrument.isDerivative() && super.acceptInstrument(instrument);
  }
}
```

`setPercentGain` takes 0 to 100 and `setMinGain` a non-negative number; anything else throws. The strategy only stores them (`getMinPercentGainMultiplier()` gives the percent as a fraction): reading them is up to the strategy. A backtest simulates `LONG` (one entry, a sell closes the position) and `LONG_MULTI` (see [Scaling in](#scaling-in)); `SHORT` is stored and simulated as `LONG`. `getEngineVersion()`, `getEngineVersionMajor()` and `getEngineVersionMinor()` report the version of this package.

### Attach and detach hooks

A strategy is told when a market-data source is attached to it and when it is detached, by two hooks that do nothing unless it overrides them:

```ts
import { AbstractTickerStrategy, StrategyContext } from "@qtsurfer/strategy";

class Watcher extends AbstractTickerStrategy {
  override onAttach(context: StrategyContext) {
    // before the first event: where the data comes from, and which instruments it covers
    if (context.getTypeName() === "kline" && context.hasInstrument("BTC/USDT")) {
      // ...
    }
  }

  override onDetach(context: StrategyContext) {
    // after the last event; the reason says why it ended (an empty string if none was given)
    if (context.getReason() === StrategyContext.REASON_OWNER) {
      // ...
    }
  }
}
```

Both run in order with `update`, and a signal emitted from either is handled like one from `update`. `StrategyContext` is built with `StrategyContext.builder()` and read through scalars only: `getId()`, `getVenueType()` and `getVenueTypeName()` (`"cex"` or `"dex"`), `getExchange()`, `getSegment()`, `getType()` and `getTypeName()` (`"ticker"`, `"kline"` or `"funding"`), `getInstrumentCount()`, `getInstrument(index)`, `hasInstrument(symbol)`, `isWarmingUp()` and `getReason()` (`REASON_OWNER`, `REASON_REFUSED`, `REASON_POOL_GONE`, `REASON_CAPACITY`, `REASON_FUNDS` or `REASON_STRATEGY`). `getVenueType()` and `getType()` return the `VenueType` and `MarketDataSource` enums of `@qtsurfer/core`; `instrumentList()` is the typed view of the instruments. An attachment that comes from a notice of a signal channel also carries the `data` the notice was sent with, text values under text keys, which the builder takes with `data(...)` (a `Map` or a plain object, copied and sorted by the code units of the keys): `getData(key)` gives a value (the empty string for a missing key), `hasData(key)` tells a missing key from an empty value, and `getDataCount()` and `getDataKey(index)` list the keys in ascending order. A detach keeps the data; an attachment that does not come from a notice has none.

`BacktestRunner` calls `onAttach` once before the first data point, with the id `"backtest"`, a `CEX` venue named `"backtest"`, the `"spot"` segment and the type of the run (`Ticker` for `run`, `KLine` for `runKlines`). The instruments are those of the data the run replays, together with those the strategy holds before the run, each once and sorted by symbol, so a strategy that finds its instruments in the data can already read them with `getInstrument(0)`. `acceptInstrument` is not asked, a symbol that is not in `BASE/QUOTE` form is replayed but not listed, and `onDetach` has the same list. A backtest has no notice, so it carries no `data` unless the run says what a notice would have: `attachData` in the `BacktestConfig` (a `Map` or a plain object of text values under text keys, none by default) is what `onAttach` reads with `getData`, `hasData`, `getDataCount` and `getDataKey`, and what the detach context keeps. A strategy that sizes or refuses on a score it is attached with (a `risk.score`, a `signal.score`) can be tested for those branches this way, and a config reused for several runs gives every run the same entries. A key or a value that is not text fails the run with a `TypeError` before any hook runs. It calls `onDetach` once after the last data point, with the reason `OWNER` (or `STRATEGY`, see below), also when an update throws (the update's error is the one the caller sees). It does not call `onDetach` if `onAttach` threw. A signal emitted from `onAttach` carries the time of the first data point, and one from `onDetach` the time of the last (for a bar, its close time).

A strategy that has finished with a source can ask the platform to detach it, with `detach(...)` (protected, like `emitBuy`): `detach(instrument)` asks for the source that reads that instrument (from a window listener, which is a closure of the strategy, `this.detach(indicators.instrument)` asks for the source of the listener's own instrument), and `detach(context)`, for use from `onAttach` and `onDetach`, for the attachment the context describes, named by its id. Each emits a `SystemSignal` (event type `System`, action `DETACH`, with the optional `attachment` id and `reason`). It is a signal for the platform that hosts the run, not an order: an execution pipeline ignores it, and a host that has no source to detach does nothing with it. The platform applies it at the next event of its stream, so the strategy goes on receiving events until then. A backtest applies it from the next data point (asked from `onAttach`, from the first one): the strategy is given no more of a detached instrument and it is not counted in `totalTicks`, while the other instruments go on. A detach ends what the strategy is given, and nothing else: an order that is already at the simulated venue (a limit, a stop or a trailing stop that rests there, a market order the fill policy lands on a later data point) and the stop an entry attached still land, as a swap that is already sent lands. So the venue is shown the instrument's data points for as long as something is pending for it, and once nothing is, nobody is. When the strategy detaches the attachment of the run (`detach(context)`, whose id is `"backtest"`) or every instrument of the data, the run ends as soon as nothing is pending on any instrument, and `onDetach` is called once with the reason `STRATEGY` instead of `OWNER`; the metrics still span the whole data.

A run invents no fill for what is still open when it ends. `BacktestResult.leftOpen` lists, per instrument in symbol order, the position still held (side, amount net of fees paid in base, average entry price, number of entries) and the orders still resting (side, kind, level, trail and amount: for a buy, the base the cash it took buys at its signal's price). The stop an entry attached (its `stopPrice`) is listed as an order too, next to the position it protects. It is read after `onDetach` has run, so an exit that hook places is part of it, and it is empty for a run that ended flat with nothing resting. `describeLeftOpen(leftOpen)` writes it as a sentence. A host calls `setSourceDetaching(true)` around `onDetach`, and while it is set `detach(...)` emits nothing, so a strategy may call it from `onDetach` safely. `StrategyContext.REASON_STRATEGY` is the detach reason for an attachment the strategy itself ended.

### Notices

A notice says something about a run that its result does not. Read them from the strategy after the run:

```ts
for (const notice of strategy.getNotices()) {
  console.log(`${notice.level} ${notice.code}: ${notice.message}`);
}
```

Each has a `level` (`NOTICE`, `WARN` or `ERROR`), a `code` that code can switch on and a `message` for a person. The strategy's own come first, then those of its indicator groups, instrument by instrument. A backtest raises `strategy.left-open-at-end` when it ends with something in `leftOpen`: `WARN` if an order was left resting, `NOTICE` if only positions are open. It raises `strategy.orders-refused` (`WARN`) when the simulated venue refused an order. `indicator.bar-data-on-ticker-path` comes from an indicator that needs per-bar data and is fed from tickers. A strategy may add its own with `raiseNotice(...)`. One notice of each code is kept (for an indicator's, one per code, indicator and instrument), the first raised, also across runs of the same instance, so build a new strategy for each run.

### Backtesting

```ts
import { BacktestRunner } from "@qtsurfer/strategy";
import type { Ticker } from "@qtsurfer/core";

const strategy = new EmaCrossover();
const tickers: Ticker[] = loadHistoricalData();

const result = BacktestRunner.run(strategy, tickers, {
  initialFunding: 10000,
  feeRate: 0.001,   // 0.1% per trade
  currency: "USDT",
});

console.log(`Trades: ${result.metrics.totalTrades}`);
console.log(`Win rate: ${(result.metrics.winRate * 100).toFixed(1)}%`);
console.log(`PnL: ${result.metrics.pnlTotal.toFixed(2)}`);
console.log(`Sharpe: ${result.metrics.sharpeRatio.toFixed(2)}`);
console.log(`Max drawdown: ${result.metrics.maxDrawdownPercent.toFixed(1)}%`);
console.log(`Profit factor: ${result.metrics.profitFactor?.toFixed(2) ?? "n/a"}`);
console.log(`Final balance: ${result.finalBalance.toFixed(2)}`);
```

The trade-level figures `grossProfit` and `grossLoss` are sums, so they add up across runs. `averageWin`, `averageLoss`, `payoffRatio`, `profitFactor`, `expectancy` and `recoveryFactor` are `null` when they are undefined (no trades, no wins, no losses, nothing lost, an equity that never fell): never infinite, and never a zero that reads as a result.

As in the Java engine, `BacktestRunner` does not call `strategy.accept(...)`: it replays every data point it is given. The instruments a strategy accepts select what is subscribed to or run; a caller that wants to check a session against them asks `strategy.acceptInstrument(Instrument.parse(symbol))`.

### Session output

Besides the KPIs, every run returns what a chart and a results zone draw, collected while the data replays, with no second pass: `result.session`.

```ts
const result = BacktestRunner.run(strategy, tickers, config, { recordIndicators: true });

result.session.markers;     // every signal the strategy emitted: time, price, kind, text, and `ignored` when the emulator dropped it
result.session.equity;      // [{ timestamp, equity }, ...]
result.session.trades;      // one per closed yield: entry, exit, input, output, pnl, exitKind
result.session.fills;       // every simulated fill: side, price, amounts, fee, liquidity, orderKind
result.session.indicators;  // [] unless recordIndicators asked for them
```

- **`markers`**: one per `BuySignal` and `SellSignal` (`BUY @ 100`, `SELL stop @ 90`, with `orderKind`) and one `info` marker per info signal, with its key/value data as `text` and as a plain `data` object and `price` when the signal carries one. The per-tick indicator snapshot a strategy with `enableIndicatorsSignals` emits is left out. The stop a filled entry attaches (`setStopPrice`) is the pipeline's own order, so it has no marker; its fill is in `fills`.
- **`markers[].ignored`**: a marker marks what the strategy *emitted*, and the emulator does not act on every signal: a sell of an instrument with no open position, a second buy of one that has it, a buy with no funds left. The marker of a signal the pipeline dropped without a fill carries `ignored: { reason }`; every other marker has no `ignored` key. The `reason` (type `IgnoredReason`) is `already-long` (a buy of an instrument that holds a position, in `LONG`: in `LONG_MULTI` it adds to it), `no-position` (a sell of an instrument with nothing to sell), `no-funds` (a buy with no balance left), `zero-size` (a buy or a sell that works out to nothing, `buyPercent` or `sellPercent` at 0), `invalid-order` (a trailing stop with neither a percent nor a distance above zero), `cancelled` (a queued order of the strategy's, withdrawn because a later one took its place or its position closed) or `venue-refused` (the venue of the emulator took the order and said no, see [The amm emulator](#the-amm-emulator)). A signal is judged when it is sent, so a queued order is flagged at once if there is nothing it can act on, and later only if it is withdrawn or refused; one still queued when the run ends is not flagged. Info markers are never flagged. To draw what the emulator did, leave out the flagged markers: the buy and sell markers that remain match the fills one to one, except the exit fills of the protective stops an entry attached, which have no marker.
- **`equity`**: the first point is at the time of the first data point replayed, at `initialFunding`; then one point per closed trade, at the time of that trade's exit fill (so the times only move forward), at `initialFunding` plus the cumulative PnL. No data gives `[]`. `result.metrics.equityCurve` is unchanged, and `result.metrics.equityPoints` holds the same running equity with the timestamps, without the first point.
- **`fills`**: `timestamp` is the data time of the point the fill resolved on, so a limit order that waited shows the time it filled, not the time it was sent. `fee` is in `feeAsset`: the base asset for a buy under `FeeLeg.RECEIVED`, the quote currency otherwise. `orderKind` is the kind of the order that filled: `market`, `limit`, `stop` or `stopTrailing`, a protective stop included.
- **`trades`**: built from the entry fills, the exit fills and the yield: one trade per closed position, however many entries and sells it had (see [Scaling in](#scaling-in)).
- **`indicators`**: with `recordIndicators: true` each public indicator of each instrument is sampled after every data point of that instrument; `['ema9', 'rsi14']` keeps only the named ones. A series has `instrument`, `name`, `id` (the indicator type), `display` (`ABSOLUTE`, `PERCENT` or `VOLUME`), the `timestamps` of the instrument (shared by its series) and the `values`, `null` while the indicator is not ready. Hidden indicators (windows and `_` helpers) are not recorded. Recording reads the indicators and changes no computed value. `runKlines` takes the same options.

To follow fills as they happen, give the pipeline an `onFill(fill)` in its callback (see below), and an `onIgnored(signal, reason)` to hear of the signals it drops; both are optional.

### Manual Pipeline Wiring

```ts
import { BacktestExecutionPipeline, YieldMetrics } from "@qtsurfer/strategy";

const pipeline = new BacktestExecutionPipeline(strategy, config, {
  onFilledBuy(r)  { console.log("BUY filled @", r.price); },
  onFilledSell(r) { console.log("SELL filled @", r.price, "fee:", r.feeAmount); },
  onFill(f)       { console.log(f.side, f.orderKind, f.liquidity, "@", f.price); },  // optional
  onIgnored(s, reason) { console.log("dropped", s.kind, s.orderKind, reason); },       // optional
  onYield(y)      { console.log("Yield:", y.getYieldPercent().toFixed(2), "%"); },
});

strategy.onSignal((signal) => pipeline.handle(signal));
```

## Strategy Properties

A strategy declares properties the way the Java engine does with `@StrategyProperty`: a name, a description, a type (`int`, `long`, `double`, `boolean`, `String`, `duration` in milliseconds), a default, and optional `min`/`max`/`step` hints for sweeps and editors. TypeScript has no annotations, so the class lists them from its constructor, after `super()`, naming the field that receives each value.

```ts
class MyStrategy extends AbstractTickerStrategy {
  emaFast!: number;

  constructor() {
    super("MyStrategy");
    this.declareProperties([
      { name: "ema.fast", description: "Fast EMA period", type: "int", defaultValue: 9, field: "emaFast", min: 2, max: 50, step: 1 },
    ]);
  }
}

strategy.getPropertyDefs();          // the definitions, in the order they were declared
strategy.setProperty("ema.fast", "14"); // true: converted to 14 and written to emaFast
```

- `setProperty(name, value)` converts the value to the declared type as the Java engine does (`"14"` is 14, `14.7` is 14 for an `int`, only the text `true` is a true `boolean`, a number is refused for a `String`), writes it through the strategy's `set<Field>` method when it has one and to the field otherwise, and returns whether it did. A value that does not convert is not applied. A name nobody declared is kept in the property map, where nothing reads it. `min`, `max` and `step` never reject a value.
- A default is applied at the strategy's first use (the first update, or the first read or set of a property), not at construction: the fields of a subclass are defined after the base constructor returns and would overwrite it. A value set before that still wins.
- `registerProperty(def, { get, set })` binds a property to accessors instead of a field. `RESERVED_PROPERTY_KEYS` lists the names the Java engine registers on every strategy, which a property of yours must not reuse.

## Key Features

- **Signal emission** via listener pattern (replaces Java RxJava Observable)
- **Crossover detection** (`CrossDetector` — one instance per watched pair, both directions from one `check`)
- **Indicator groups** per instrument via `InstrumentGroupRTIndicator`
- **Default indicators** — a ticker strategy registers `price`, `chg` (percent change), `vwap`, `volAsk` and `volBid`. A registered name carries no display suffix, so `getIndicatorValue("chg")` reads the percent change and `"chg%"` does not resolve
- **State store** per instrument for custom strategy state
- **Backtest execution** — synchronous LONG pipeline with fake fills and configurable fees
- **Yield tracking** — `StrategyYield` with input/output/yield%
- **Performance metrics** — Sharpe ratio, Sortino ratio, CAGR, max drawdown, win rate (`winRate` and `cagr` are ratios, 0.15 is 15%; fields ending in `Percent` are 0-100; CAGR is not annualized for spans under one year)
- **Strategy stats** (yield tracking, PnL ratio, instrument update counts)

## Backtest Execution Model

The `BacktestExecutionPipeline` implements a synchronous LONG state machine (in `LONG_MULTI` a buy while `EXECUTING` adds an entry instead, see [Scaling in](#scaling-in)):

| State | On BuySignal | On SellSignal |
|-------|-------------|---------------|
| `IDLE` | Enter position at signal price → `EXECUTING` | Ignored |
| `EXECUTING` | Ignored (`LONG_MULTI`: adds an entry) | Unwind (`LONG_MULTI`: a share of the position), emit the yield when the position closes → `EXECUTING` / `IDLE` |

Each instrument has its own position and its own state: a signal, a queued order and a stop act on their instrument's position, and a queued order resolves only against the data points of its instrument. The funds are one balance for the run. An entry made while any position is open takes its share of the run's funds (the initial funding plus what closed positions made), never more than the open positions and the queued buys have not taken, so an all-in position leaves nothing for another instrument (`no-funds`) and `buyPercent: 50` gives two instruments half of the funds each.

With the legacy config shape (`initialFunding`, `feeRate`, `currency`), the pipeline fills immediately at `signal.price`, spends 100% of the balance on buy, closes 100% of the position on sell, and charges `grossAmount * feeRate` on sell only.

### Simulation options (opt-in)

Every extra field on `BacktestConfig` is optional; omitting them preserves the legacy semantics. Mix and match as needed:

| Field | Effect | Default |
|-------|--------|---------|
| `feeRateBuy` | Fee charged on buy as `cashToSpend * feeRateBuy`. | `0` (buys fee-free) |
| `feeRateSell` | Overrides `feeRate` for the sell side. | `feeRate` |
| `slippageBps` | Adverse price slippage in basis points. Buy fills at `price * (1 + bps/10000)`; sell fills at `price * (1 - bps/10000)`. | `0` |
| `buyPercent` | Fraction (0–100) of available balance spent per buy signal. Residual cash stays in `balance`. A buy signal's own `sizePercent` replaces it for that signal. | `100` |
| `signal.sizePercent` *(per-signal, not config)* | The share (0–100) of its own base a signal trades: on a buy, the percent of the funds the entry spends (see [Scaling in](#scaling-in)); on a sell, see `sellPercent`. Set via `new BuySignal(...).setSizePercent(20)`; 0 trades nothing (`zero-size`) and a value outside 0–100 throws. | none: `buyPercent` applies |
| `signal.maxPercent` *(per-signal, not config)* | The share (0–100) of the most the signal can trade, next to `sizePercent`'s share of the funds. On a buy the most is what the run is set to spend (`buyPercent` of the funds, or all that is left unlocked at 100) and never more than what is left: 100 is that maximum, and `buyPercent` is a ceiling it never passes, where `sizePercent` takes its place. On a sell the most is the position, so it means what `sizePercent` means. 0 trades nothing; a value outside 0–100 throws. A signal has one size: `setSizePercent`, `setMaxPercent` and `setSellPercent` each take back the others. | none |
| `signal.sellPercent` *(per-signal, not config)* | The sell side's name for `sizePercent`: it writes the same number. Fraction (0–100) of the open position to unwind on a sell signal, in `LONG_MULTI` only (`LONG` sells it all). When < 100 the position stays open with what is left of it, and the yield comes with the sell that closes it. Set via `new SellSignal(...).setSellPercent(50)`. | `100` |

```ts
const result = BacktestRunner.run(strategy, tickers, {
  initialFunding: 10000,
  feeRate: 0.001,        // fallback for sell
  feeRateBuy: 0.001,     // now charge symmetric fees
  slippageBps: 5,        // 0.05% adverse slippage per side
  buyPercent: 50,        // enter with half of available cash
  currency: "USDT",
});
```

### Scaling in

A strategy that calls `setMultiEntryEnabled(true)` (or `setExecutionMode(ExecutionMode.LONG_MULTI)`) can build a position in steps, as the Java engine's multi-entry pipeline does:

- **Every buy while long adds an entry** to its instrument's position, instead of being dropped as `already-long`. With no position open the entry spends `buyPercent` of the cash; each further one spends `buyPercent` of the funds the run has (the initial funding plus what the positions closed so far made, which is how the Java engine sizes a backtest's entries), and never more than the open and queued entries have not locked (the funds less what they cost or took, fees included). What a partial sell brings back is not funds again until the position closes. With `buyPercent: 25` every entry is a quarter of the funds, and a share of 100 spends everything that is left. A buy with nothing left is dropped as `no-funds`.
- **Each buy can ask for its own size** with `setSizePercent`, which replaces `buyPercent` for that signal: `10`, then `20`, then `100` buys a tenth of the funds, a fifth, and everything that is left. A size of 0 buys nothing (`zero-size`).
- **Or a share of the most it can take** with `setMaxPercent`: it takes that share of what the run allows an entry. With the default `buyPercent` that is all that is left unlocked, so `10`, `20`, then `100` buys a tenth of the 1000, a fifth of the 900 that is left, and all of the 720 that is left; with `buyPercent: 50` the most is half of the funds (500) whatever is left, a ceiling that a share of 100 never passes.
- **A sell sells `sellPercent` percent of what the position holds** (100 by default, which closes it; 0 is dropped as `zero-size`). A partial sell leaves the rest open, with its stop.
- **The protective stop** an entry asks for with `setStopPrice` is re-placed for the whole position when a later entry asks for one; a later entry that asks for none leaves the stop that is there covering all of it.
- **One yield, one trade, when the position closes**: what every sell brought in less what every entry cost. In `session.trades` the trade enters at the average price of its entries, at the time of the first one, and leaves at the average price of its exits, at the time of the last; `baseAmount` is the total sold. The fills of every entry and exit are all in `session.fills`.

```ts
class Staged extends AbstractTickerStrategy {
  constructor() {
    super("Staged");
    this.setMultiEntryEnabled(true);
  }
  // buy A and B as the setup confirms, then sell half and, later, the rest
}
```

### Pluggable simulation models

For richer simulation, supply your own `FeeModel` or `SlippageModel` through `BacktestConfig`. When set, they take precedence over the flat-rate shortcuts (`feeRate*`, `slippageBps`).

```ts
import {
  BacktestRunner,
  FixedFeeModel,
  BarRangeSlippage,
} from "@qtsurfer/strategy";

const result = BacktestRunner.run(strategy, tickers, {
  initialFunding: 10_000,
  feeRate: 0,                          // unused when feeModel is set
  currency: "USDT",
  feeModel: new FixedFeeModel(0.001, 0.001), // symmetric taker-style fee
  slippageModel: new BarRangeSlippage(0.5),  // mid-range slippage per bar
});
```

| Built-in | Behavior |
|----------|----------|
| `FixedFeeModel(buyRate, sellRate)` | Flat per-side percentage of the gross counter amount. Ignores maker/taker. |
| `MakerTakerFeeModel(makerRate, takerRate)` | Exchange-style schedule. Limit fills are maker; market, stop and trailing-stop fills are taker. Accepts a negative maker rate for rebate-style schedules. |
| `NoSlippage()` | Fills at the signal price. |
| `FixedBpsSlippage(bps)` | Adverse slippage in basis points, independent of the bar. |
| `BarRangeSlippage(bias)` | Interpolates between signal price (`bias=0`) and adverse bar extreme (`bias=1`). Requires the pipeline to see each ticker. |

The pipeline classifies every fill as **maker** (passive — limit orders that got their price) or **taker** (aggressive — market orders, triggered stops, triggered trailing stops). The liquidity role is exposed on `FeeContext.liquidity` so custom `FeeModel` implementations can route fees accordingly.

Custom models implement a single method:

```ts
const feeModel: FeeModel = {
  compute: (ctx) => /* fee amount in counter currency */ ...,
};
const slippageModel: SlippageModel = {
  adjust: (ctx) => /* effective price */ ...,
};
```

Slippage models that depend on the current bar (high/low, volume, …) need the pipeline to know which bar is active. `BacktestRunner` already wires this up — it calls `pipeline.onTicker(ticker)` before each `strategy.update(ticker)` so any signal emitted during that update resolves its fill with the correct bar context. When driving the pipeline manually, call `onTicker` yourself.

A `SlippageModel` may also price a buy from what it spends, as a swap does: with `buyExactIn(ctx)` it returns the base that `ctx.quoteBudget` buys, the fill's price is the budget over it, and `adjust` is then called for sells only. Either method refuses an order by throwing an `OrderRefusedError`.

### Fill policies — removing look-ahead bias

`ImmediateFill` (default) reproduces the legacy behavior: a signal emitted on bar *N* fills at `signal.price` during that same bar. For bar-close strategies this is optimistic — the strategy effectively "sees the close" and acts on it at the same timestamp.

`NextBarOpenFill` defers every signal to the next bar's open:

```ts
import { BacktestRunner, NextBarOpenFill } from "@qtsurfer/strategy";

BacktestRunner.run(strategy, tickers, {
  initialFunding: 10_000,
  feeRate: 0.001,
  currency: "USDT",
  fillPolicy: new NextBarOpenFill(),
});
```

The pipeline maintains an internal FIFO queue of deferred signals. On each `onTicker(ticker)`, the policy is asked to resolve each pending signal against the incoming bar (returning a reference price or `null` to keep waiting). Slippage then applies on top of the resolved price. If a deferred bar has no `open`, `NextBarOpenFill` falls back to the original `signal.price` so the queue never blocks indefinitely.

Custom policies plug in by implementing two methods:

```ts
const policy: FillPolicy = {
  isImmediate: (signal) => /* true to fill now, false to queue */ ...,
  resolvePending: (signal, ticker) => /* return fill price, or null to wait */ ...,
};
```

This is the same hook that the limit/stop order resolver uses — a limit order is simply a deferred signal that resolves when the tick's last price reaches its target.

### Execution emulator

A run can name its execution emulator as a plain value, a kind and its parameters, in `config.emulator`. It is checked before the first data point: an unknown kind or parameter, or a value out of range, throws an `EmulatorSpecError` that names it. The result carries the spec as resolved in `result.emulator`, with every default filled in, and passing it back repeats the run.

```ts
const result = BacktestRunner.run(strategy, tickers, {
  initialFunding: 10_000,
  feeRate: 0.001,
  currency: "USDT",
  emulator: { kind: "classic", params: { slippageBps: 5 } },
});
// result.emulator: { kind: "classic", params: { feeModel: "fixed", buyFeeRate: 0.001, sellFeeRate: 0.001, slippageBps: 5 } }
```

| `kind` | Parameters | What it does |
|--------|------------|--------------|
| `classic` | `feeModel` (`fixed`, default, or `makerTaker`); `buyFeeRate`, `sellFeeRate` (with `fixed`: the run's rates when left out); `makerRate`, `takerRate` (with `makerTaker`: both required); `slippageBps` (default 0) | The simulation of a run without a spec, with its fee and slippage as parameters |
| `auto` | `venue` (`cex` or `dex`, required); `protocol` (`pumpCurve` or `pumpSwap`, with `dex`); the rest go on to the kind picked | `cex` is `classic`. `dex` is `amm` on the pool of its `protocol` |
| `amm` | `pool`, required, and those of [The amm emulator](#the-amm-emulator) | Orders traded against an on-chain pool: pump.fun's bonding curve, a PumpSwap pool or a constant-product pool |

The models an emulator sets replace `feeModel`, `slippageModel` / `slippageBps` and `fillPolicy`; one it does not set keeps the run's. `classic` sets the fee and the slippage, so a `fillPolicy` of the run stays; `amm` sets all three. `emulators.kinds()` and `emulators.parameters(kind)` list what can be asked for, for a form or an API.

#### The amm emulator

A backtest has bars and no pool state, so `amm` rebuilds the pool from the price an order lands at and prices the swap against it in the integer arithmetic of the chain. The run's `feeLeg` must be `QUOTE`, since the pool's fees are paid in the quote asset.

```ts
const result = BacktestRunner.runKlines(strategy, bars, {
  initialFunding: 1,
  feeRate: 0,                     // the pool sets the fee
  currency: "SOL",
  feeLeg: FeeLeg.QUOTE,
  emulator: { kind: "amm", params: { pool: "pumpCurve", maxSlippagePct: 5 } },
});
result.refusedOrders; // { byReason: [] } when the venue took every order
```

| Parameter | Default | Meaning |
|-----------|---------|---------|
| `pool` | required | `pumpCurve`, `pumpSwap` or `constantProduct` |
| `decimals`, `totalSupply` | 6, 1e9 | The token. The price times the supply is the market cap that picks a PumpSwap fee tier |
| `landing` | `worstOfNext` | Where a market order fills: `worstOfNext` (next bar's high for a buy, low for a sell), `nextOpen`, `nextClose` or `immediate`. A ticker fills at its ask or bid, else its last price |
| `barPrice` | `average` | `average`: a bar's close is the average price of its last swap, so the pool's price after the bar is estimated. `spot`: the close is the pool's price |
| `barVolume` | `quoteVolume` | With `barPrice: "average"`, the column that holds the quote moved: `quoteVolume`, `volume` or `none` |
| `maxSlippagePct` | none | Refuses an order whose average price is this much worse than the signal's |
| `networkFee` | 0.000005 | Fixed fee of each order, in the quote asset |
| `curveFeeBps`, `graduation` | 125, `refuse` | `pumpCurve`: its fee, and whether a graduated token is refused or goes on (`continue`) as a PumpSwap pool |
| `feeTiers`, `poolK`, `virtualQuote` | the program's | `pumpSwap`, and `pumpCurve` with `continue`. `feeTiers` is written `fromMarketCap:bps,...` |
| `feeBps`, `baseReserve`, `quoteReserve` | 0, required, required | `constantProduct` |

A buy spends what the entry locks: the network fee and the pool's fee come out of it and the rest buys tokens, in the number the pool gives. The venue refuses an order that averages past `maxSlippagePct`, takes more tokens than the curve has left, asks a pool for more quote than it holds, or trades a graduated token. A refused order trades nothing and pays only the network fee, which counts in `feesByAsset` and not in the balance or the yields. A refused exit leaves the position open for a later one; a sell with `landing: "immediate"` has by then withdrawn the stop its entry attached. The run lists what was refused in `result.refusedOrders` and raises a `strategy.orders-refused` notice.

A market order lands on a later data point, so one sent on the last point is left in `leftOpen`.

### Limit and stop orders

The pipeline executes `OrderKind.market` signals through the configured `FillPolicy` (immediate by default). Non-market orders are always queued and resolved against subsequent ticks' `last` price by their own built-in trigger logic — users don't need to opt in.

| Order kind | Emit with | Triggers when | Fill price | Slippage |
|------------|-----------|--------------|------------|----------|
| `limit` (buy) | `new BuySignal(s, i, limit).setOrderKind(OrderKind.limit)` | `last ≤ limit` | `limit` | applied |
| `limit` (sell, take-profit) | `new SellSignal(s, i, limit).setOrderKind(OrderKind.limit)` | `last ≥ limit` | `limit` | applied |
| `stop` (buy, breakout) | `new BuySignal(s, i, trigger).setOrderKind(OrderKind.stop)` | `last ≥ stop` | stop | applied (becomes market) |
| `stop` (sell, stop-loss) | `new SellSignal(s, i, trigger).setOrderKind(OrderKind.stop)` | `last ≤ stop` | stop | applied |
| `stopTrailing` (sell) | `new SellSignal(s, i, ref).setOrderKind(OrderKind.stopTrailing).setTrailPercent(p)` | `last ≤ peak × (1 − p/100)` | `peak × (1 − p/100)` | applied |
| `stopTrailing` (buy) | `new BuySignal(s, i, ref).setOrderKind(OrderKind.stopTrailing).setTrailPercent(p)` | `last ≥ trough × (1 + p/100)` | `trough × (1 + p/100)` | applied |

Stop orders trigger on `signal.price`. Trailing stops need `setTrailPercent(p)` (percent of the running extreme) or `setTrailDistance(d)` (absolute price units, used when no percent is set) — the pipeline keeps a running peak (sell trail) or trough (buy trail) keyed by the signal instance, seeded with the signal's own price and advanced by `last` on every tick; the stop level is the extreme `∓` the percent or distance, and a price that sets a new extreme moves the level instead of firing. Signals with neither are dropped silently. Non-market orders do not fill on the same tick that emitted them — resolution starts from the next `onTicker` call, which avoids look-ahead bias.

A filled buy that carries `signal.setStopPrice(...)` also places a protective stop sell at that price (first eligible on the next tick, selling whatever position is held when it fires). It is not an exit of the strategy's: it stays while the position is open, next to the one sell the strategy may have queued. A `stop` order does not get a second one, since its own `getStopPrice()` is its trigger.

Resolution reads only the tick's `last`; high and low are never consulted, and a tick with `null` last leaves every limit, stop and trailing order pending.

#### Orders are judged when they are sent

As in the Java engine, a signal acts on the position held when it is sent, whatever is queued:

- A buy while a position is held is dropped (`already-long`; under `LONG_MULTI` it adds to the position).
- A sell while no position is held is dropped (`no-position`), even if a queued buy is about to open one. So with a market fill that lands later (a fill policy, the `amm` emulator), send the sell once the position is held, not right after the buy.
- A queued buy takes the cash it may spend when it is sent: later buys, of this instrument or another, are sized without it. It spends that cash at the price it fills at.
- One buy and one sell of the strategy are queued per instrument. A later one withdraws the earlier one (`cancelled`). Under `LONG_MULTI` every buy stays queued.
- Closing a position withdraws every order queued for its instrument.

So a position cannot be bracketed with two sell orders: the second takes the place of the first. Put the stop-loss on the entry with `setStopPrice`, and keep the queued sell for the other side.

Strategies emit non-market orders by constructing the signal directly and setting the order kind. The `emitBuy` / `emitSell` helpers always produce market orders today; for everything else, build the signal and call `emitSignal`:

```ts
import {
  AbstractTickerStrategy,
  BuySignal,
  SellSignal,
} from "@qtsurfer/strategy";
import { OrderKind } from "@qtsurfer/strategy";

class Breakout extends AbstractTickerStrategy {
  override update(ticker: Ticker) {
    const inst = ticker.instrument;
    this.updateInstrument(inst, ticker.timestamp);
    const ind = this.updateIndicators(inst, ticker);
    const last = ticker.last ?? 0;

    const high20 = ind.getIndicatorValue("max20");
    const low10 = ind.getIndicatorValue("min10");

    if (high20 > 0 && last >= high20) {
      // The stop at the 10-bar low is placed once the entry fills
      this.emitSignal(new BuySignal(this.name, inst, last).setStopPrice(low10));
      // Take profit 5% higher. While already long the buy above is dropped and this moves the target
      this.emitSignal(new SellSignal(this.name, inst, last * 1.05).setOrderKind(OrderKind.limit));
    }
  }
}
```

### Risk management patterns

A few recipes. Each queues at most one sell of the strategy's, next to the stop attached to the entry.

**Market entry with a hard stop-loss and a fixed take-profit.**

```ts
const last = ticker.last ?? 0;

this.emitSignal(new BuySignal(this.name, inst, last).setStopPrice(last * 0.98));
this.emitSignal(
  new SellSignal(this.name, inst, last * 1.03).setOrderKind(OrderKind.limit),
);
```

**Market entry with a trailing stop.** The trail ratchets upward with the peak, letting winners run while still enforcing an exit if the move reverses. Add `setStopPrice` to the entry for a floor that holds whatever the trail does.

```ts
const last = ticker.last ?? 0;

this.emitSignal(new BuySignal(this.name, inst, last).setStopPrice(last * 0.95));
this.emitSignal(
  new SellSignal(this.name, inst, last)
    .setOrderKind(OrderKind.stopTrailing)
    .setTrailDistance(5), // absolute price units
);
```

**Breakout entry with a protective stop.** The buy-stop only fills on a breakout above `high20`; the stop below is placed when it does.

```ts
const high20 = ind.getIndicatorValue("max20");
const low10 = ind.getIndicatorValue("min10");

this.emitSignal(
  new BuySignal(this.name, inst, high20).setOrderKind(OrderKind.stop).setStopPrice(low10),
);
```

A few things to keep in mind when combining orders:

- **FIFO**: queued orders resolve in the order they were emitted. The one that closes the position withdraws those after it.
- **Partial sells** (`setSellPercent`, `LONG_MULTI` only) keep the position and its attached stop.
- **Trailing stops are stateful per signal instance.** A fresh trail takes the place of the previous one and starts over from its own price, so emit it once per position.
- **Every fill slips**, a limit's too, as in the Java engine; the liquidity role only changes the fee.

## Scripts

```bash
pnpm build    # Build with tsup
pnpm test     # Run tests with vitest (211 tests)
pnpm lint     # Type-check
```

## License

Copyright (C) 2026 Wualabs LTD. The [GNU AGPL v3](LICENSE) (only) with the [QTSurfer Strategy Exception](STRATEGY-EXCEPTION.md):
the strategies you write against this package stay under terms of your choice. A commercial licence is also available.
See [LICENSING.md](LICENSING.md).
