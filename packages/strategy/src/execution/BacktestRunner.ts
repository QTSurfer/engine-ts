import { Instrument, MarketDataSource, VenueType } from "@qtsurfer/core";
import type { Kline, Ticker } from "@qtsurfer/core";
import type { MarketHintSignal } from "$signal/MarketHintSignal";
import { MarketHintKind } from "$signal/MarketHintSignal";
import { SystemSignal } from "../event/signal/SystemSignal";
import type { StrategyYield } from "$yield/StrategyYield";
import { leftOpenAtEnd, ordersRefused } from "../StrategyNotice";
import type { AbstractKlineStrategy } from "../AbstractKlineStrategy";
import type { AbstractSubscriptionStrategy } from "../AbstractSubscriptionStrategy";
import type { AbstractTickerStrategy } from "../AbstractTickerStrategy";
import type { Strategy } from "../Strategy";
import { StrategyContext } from "../StrategyContext";
import type { BacktestConfig } from "./BacktestConfig";
import type { EmulatorSpec } from "./emulator/EmulatorSpec";
import { BacktestExecutionPipeline } from "./BacktestExecutionPipeline";
import { describeLeftOpen, isEmptyLeftOpen, type LeftOpen } from "./LeftOpen";
import { describeRefusedOrders, type RefusedOrders } from "./RefusedOrders";
import type { EquityPoint, RunOptions, SessionOutput } from "./SessionOutput";
import { SessionRecorder } from "./SessionRecorder";
import { YieldMetrics, type YieldMetricsSnapshot } from "./YieldMetrics";

/**
 * Result of a backtest run.
 */
export interface BacktestResult {
  yields: StrategyYield[];
  metrics: YieldMetricsSnapshot;
  /** The initial funding plus the realized PnL, as the Java engine's `finalEquity`. */
  finalEquity: number;
  /** The cash at the end: near 0 when the run ends holding an all-in position. */
  finalBalance: number;
  /**
   * Market data points the strategy was given: tickers for `run`, bars for `runKlines`. A point of
   * an instrument the strategy detached is not given to it, so it is not counted, even when the
   * simulated venue is still shown it for as long as an order rests on that instrument.
   */
  totalTicks: number;
  /**
   * Total fees charged per asset symbol: under RECEIVED, base-asset entries from
   * buy fills and quote-asset from sell fills; under QUOTE, every entry lands in
   * the quote currency.
   */
  feesByAsset: Record<string, number>;
  /**
   * What a chart and a results zone draw: markers, equity, trades and fills always, indicator
   * series when the run asked for them with {@link RunOptions.recordIndicators}.
   */
  session: SessionOutput;
  /**
   * The emulator the run used, its spec as resolved: defaults filled in, and the kind `auto` picked.
   * Passing it as `config.emulator` repeats the run. Absent when the run asked for none.
   */
  emulator?: EmulatorSpec;
  /**
   * What the run left behind: the positions still held and the orders still resting at the
   * simulated venue when it ended, whether the data ran out or the strategy detached everything it
   * read and nothing was left to resolve. No fill is made up for them and no trade is counted: a run
   * whose exit never filled shows a position here and no yield, instead of looking like a run that
   * chose not to trade. Read after `onDetach` has run, so an exit that hook places is part of it.
   * Empty for a run that ended flat with nothing resting.
   */
  leftOpen: LeftOpen;
  /**
   * The orders the simulated venue refused, by reason; empty when none was. Only an emulator whose
   * venue refuses orders, or a slippage model that throws `OrderRefusedError`, fills it. The same
   * is raised as a `strategy.orders-refused` notice on the strategy.
   */
  refusedOrders: RefusedOrders;
}

/**
 * Orchestrates a full backtest: feeds market data to a strategy,
 * processes signals through the execution pipeline, and collects results.
 *
 * Tickers and klines run through the same execution pipeline. A kline replay
 * is the same simulation fed closed bars: pending orders resolve against the
 * bar's close, and the bar's open/high/low reach the pipeline for the fee and
 * slippage models that consult them.
 */
export class BacktestRunner {
  static run(
    strategy: AbstractTickerStrategy,
    tickers: Ticker[],
    config: BacktestConfig,
    options?: RunOptions,
  ): BacktestResult {
    return BacktestRunner.replay(strategy, tickers, MarketDataSource.Ticker, config, options, (ticker) => {
      strategy.update(ticker);
    }, (ticker) => ticker);
  }

  /**
   * Replays closed klines through a kline strategy. Each bar reaches the
   * execution pipeline first (so a pending order resolves against this bar's
   * close before the strategy sees it), then the strategy.
   */
  static runKlines(
    strategy: AbstractKlineStrategy,
    klines: Kline[],
    config: BacktestConfig,
    options?: RunOptions,
  ): BacktestResult {
    return BacktestRunner.replay(strategy, klines, MarketDataSource.KLine, config, options, (kline) => {
      strategy.update(kline);
    }, klineAsTicker);
  }

  /**
   * The one per-run body, shared by `run` and `runKlines`. Exactly two things depend on what is
   * replayed: how a data point reaches the strategy (`feedStrategy`) and how it is presented to the
   * pipeline (`asTicker`). `type` names the data for the strategy's attachment context.
   *
   * The strategy is told about its source around the loop: `onAttach` once before the first data
   * point and `onDetach` once after the last, even when the loop throws, but not when `onAttach`
   * itself threw. Both run before the result is built, so a trade they cause is part of it. See
   * {@link attachmentContext}.
   *
   * A strategy that calls `detach(...)` is detached as a live run detaches a source: from the
   * next data point the strategy is given no more of that instrument, and it is not counted in
   * `totalTicks`. What the strategy already left at the simulated venue is not taken back: the
   * pipeline is still shown the instrument's data points while an order rests on it or a stop is
   * armed for it, and once nothing is pending for it nobody is shown it. When the strategy has
   * nothing left to read (it detached the attachment, or every instrument of the data) the run ends
   * as soon as nothing is pending on any instrument, and `onDetach` says
   * {@link StrategyContext.REASON_STRATEGY}. See {@link StrategyDetaches}.
   *
   * No fill is made up for what is still open when the run ends: an order that rests stays resting
   * and a position stays open, and `leftOpen` says which. It is read after `onDetach` has run, and
   * the same is raised as a `strategy.left-open-at-end` notice on the strategy.
   */
  private static replay<T extends { readonly instrument: string }>(
    strategy: AbstractSubscriptionStrategy<T>,
    items: readonly T[],
    type: MarketDataSource,
    config: BacktestConfig,
    options: RunOptions | undefined,
    feedStrategy: (item: T) => void,
    asTicker: (item: T) => Ticker,
  ): BacktestResult {
    strategy.backtestEnabled = true;

    const yields: StrategyYield[] = [];
    const metrics = new YieldMetrics(strategy, config.initialFunding);
    const recorder = new SessionRecorder(options, (instrument) =>
      strategy.findInstrumentIndicatorGroup(instrument),
    );
    const pipeline = new BacktestExecutionPipeline(strategy, config, {
      onFilledBuy() {},
      onFilledSell() {},
      onFill(fill) {
        recorder.fill(fill);
      },
      onIgnored(signal, reason) {
        recorder.ignored(signal, reason);
      },
      onYield(y) {
        yields.push(y);
        metrics.addYield(y);
        recorder.yield(y);
      },
    }, type);

    // Wire strategy signals to the pipeline
    const unsubSignal = strategy.onSignal((signal) => {
      if (isMarketHint(signal)) {
        // The marker comes first: a signal the pipeline drops at once is flagged on it
        recorder.hint(signal as MarketHintSignal);
        pipeline.handle(signal as MarketHintSignal);
      } else {
        recorder.info(signal);
      }
    });

    // Before onAttach, which is told these instruments and may already ask to detach.
    const dataInstruments = instrumentsOf(items);
    const detaches = new StrategyDetaches(dataInstruments);
    const unsubDetach = strategy.onSignal((signal) => {
      if (signal instanceof SystemSignal) detaches.accept(signal);
    });

    try {
      const attachment = attachmentContext(strategy, type, dataInstruments, config.attachData);
      // Before the first data point the strategy has seen no time, and a signal emitted from
      // onAttach would carry zero. The first data point's own time is the earliest deterministic
      // one, so the clock is lent to the hook. It is given back afterwards: a strategy whose
      // update() never advances the clock keeps stamping what it emits with whatever it had before.
      const clock = strategy.lastEventTimestamp;
      if (items.length > 0) {
        strategy.lastEventTimestamp = asTicker(items[0] as T).timestamp;
      }
      try {
        // If this throws the run never started, so there is nothing to detach: the exception
        // leaves through the outer finally, which only releases what this method built.
        strategy.onAttach(attachment);
      } finally {
        strategy.lastEventTimestamp = clock;
      }

      // Feed the data. The pipeline is updated *before* the strategy sees the
      // point so that any signal emitted during `strategy.update` resolves its
      // fill with the current bar already in scope (relevant for slippage
      // models that consult bar high/low).
      let processed = 0;
      let replayed = false;
      try {
        for (const item of items) {
          // The strategy detached everything it read, and nothing it left at the venue is still to
          // resolve: the run ends here, as the data would.
          if (detaches.nothingLeft() && !pipeline.hasPending()) break;
          const ticker = asTicker(item);
          if (detaches.isDetached(ticker.instrument)) {
            // The strategy reads this instrument no more, but what it left at the venue for it, an
            // order that rests there or a stop the pipeline watches, is not taken back by a detach:
            // a swap that was already sent lands whether or not anything still listens. So the
            // point is shown to the pipeline, and only to it: the strategy is not given it and it
            // is not counted. Once nothing is pending for the instrument it is shown to nobody.
            if (pipeline.hasPending(ticker.instrument)) {
              pipeline.onTicker(ticker);
              // After the point is shown, as `update` moves it for a point the strategy is given:
              // a trade made in the tail is stamped as it is without the detach
              strategy.lastEventTimestamp = ticker.timestamp;
            }
            continue;
          }
          pipeline.onTicker(ticker);
          feedStrategy(item);
          recorder.point(ticker.instrument, ticker.timestamp);
          processed++;
        }
        replayed = true;
      } finally {
        detach(
          strategy,
          attachment,
          detaches.nothingLeft() ? StrategyContext.REASON_STRATEGY : StrategyContext.REASON_OWNER,
          replayed,
        );
      }

      // Bucketed over the data's own span, as the Java engine's runner does: the same boundaries
      // whether or not the strategy cut the run short.
      const first = items.length === 0 ? undefined : asTicker(items[0] as T).timestamp;
      const last = items.length === 0 ? undefined : asTicker(items[items.length - 1] as T).timestamp;
      const snapshot =
        first === undefined || last === undefined ? metrics.snapshot() : metrics.snapshot(first, last);
      // The curve starts where the session does, at the initial funding, then steps at each trade
      const anchor: EquityPoint | undefined =
        first === undefined ? undefined : { timestamp: first, equity: config.initialFunding };

      const emulator = pipeline.getEmulatorSpec();
      // After onDetach, which may itself leave a position or an order
      const leftOpen = pipeline.leftOpen();
      if (!isEmptyLeftOpen(leftOpen)) {
        const ordersResting = leftOpen.instruments.some((entry) => entry.restingOrders.length > 0);
        strategy.reportNotice(leftOpenAtEnd(describeLeftOpen(leftOpen), ordersResting));
      }
      const refusedOrders = pipeline.refusedOrders();
      if (refusedOrders.byReason.length > 0) {
        strategy.reportNotice(ordersRefused(describeRefusedOrders(refusedOrders)));
      }
      return {
        ...(emulator === undefined ? {} : { emulator }),
        yields,
        metrics: snapshot,
        finalEquity: config.initialFunding + metrics.getPnlTotal(),
        finalBalance: pipeline.getBalance(),
        totalTicks: processed,
        feesByAsset: pipeline.getFeesByAsset(),
        session: recorder.finish(anchor, snapshot.equityPoints),
        leftOpen,
        refusedOrders,
      };
    } finally {
      // Cleanup
      unsubSignal();
      unsubDetach();
      metrics.dispose();
    }
  }
}

/** The attachment id of every backtest: a replay has one source, so there is nothing to tell apart. */
const ATTACHMENT_ID = "backtest";

/** The venue a backtest says its data comes from: a replay has no venue to ask. */
const EXCHANGE = "backtest";

/** The segment a backtest says its data belongs to; a run config has no other to offer. */
const SEGMENT = "spot";

/**
 * What the strategy is told about the source of a backtest, for `onAttach` and, in its detached
 * form, `onDetach`. Built once per run, before the first data point.
 *
 * - `id`: always `"backtest"`, so a backtest names its attachment the same way every time.
 * - `venueType` and `segment`: `VenueType.CEX` and `"spot"`. The run config carries neither, and a
 *   replay has no venue to ask.
 * - `exchange`: `"backtest"`.
 * - `type`: what the run replays, `MarketDataSource.Ticker` or `MarketDataSource.KLine`, passed
 *   down by the entry point that knows it.
 * - `instruments`: those of the data the run replays, as a live source lists the ones it delivers,
 *   together with those the strategy holds before the run. Each once, sorted by symbol so the order
 *   does not depend on the data or on insertion. The strategy's `acceptInstrument` is not asked. A
 *   symbol that is no instrument (not in `BASE/QUOTE` form) is replayed but not listed.
 * - `warmingUp`: false. A backtest replays its own warm-up as ordinary data.
 * - `data`: the entries of `config.attachData`, none unless the caller gave some. A backtest has no
 *   notice to carry them, so the caller says what it would have; every run given the same config
 *   is given the same entries, and the context the strategy is detached with keeps them.
 */
function attachmentContext(
  strategy: Strategy,
  type: MarketDataSource,
  dataInstruments: ReadonlySet<string>,
  data: BacktestConfig["attachData"],
): StrategyContext {
  // An earlier run leaves its data symbols among those the strategy holds, so both halves are checked
  const symbols = [...new Set([...strategy.instruments, ...dataInstruments])].filter(isInstrumentSymbol);
  return StrategyContext.builder()
    .id(ATTACHMENT_ID)
    .venueType(VenueType.CEX)
    .exchange(EXCHANGE)
    .segment(SEGMENT)
    .type(type)
    .instruments(
      symbols
        .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
        .map((symbol) => Instrument.parse(symbol)),
    )
    .warmingUp(false)
    .data(data)
    .build();
}

/** The distinct instruments of the data. Consecutive points of one instrument cost a comparison each. */
function instrumentsOf(data: readonly { readonly instrument: string }[]): ReadonlySet<string> {
  const found = new Set<string>();
  let previous: string | undefined;
  for (const { instrument } of data) {
    if (instrument === previous) continue;
    found.add(instrument);
    previous = instrument;
  }
  return found;
}

function isInstrumentSymbol(symbol: string): boolean {
  try {
    Instrument.parse(symbol);
    return true;
  } catch {
    return false;
  }
}

/**
 * Tells the strategy its source is gone: at the owner's will when the data ended or the run was cut
 * short, at the strategy's own when it detached everything it read. While the hook runs the
 * strategy is told the source is going, so a `detach(...)` it calls there emits nothing.
 *
 * When the replay itself failed (`replayCompleted` is false) a failure of the hook is dropped, so
 * it cannot replace the error that ended the run.
 */
function detach<T>(
  strategy: AbstractSubscriptionStrategy<T>,
  attachment: StrategyContext,
  reason: string,
  replayCompleted: boolean,
): void {
  strategy.setSourceDetaching(true);
  try {
    strategy.onDetach?.(attachment.detached(reason));
  } catch (error) {
    if (replayCompleted) throw error;
  } finally {
    strategy.setSourceDetaching(false);
  }
}

/**
 * The detaches the strategy asked for during a run, with a system signal whose action is `DETACH`:
 * what the replay loop no longer reads. The strategy emits them on the loop's own thread, while it
 * handles a data point, and the loop applies them from the next one, as a live run applies a
 * detach at the next event of its stream.
 *
 * A detach about an instrument stops that instrument; one that names the attachment of the run
 * stops everything, since a backtest has one. Once every instrument of the data is detached the
 * strategy has nothing left to read either. Once everything is detached it stays so.
 *
 * A detach ends what the strategy reads, and nothing else: see `BacktestRunner.replay`.
 */
class StrategyDetaches {
  private readonly instruments = new Set<string>();
  private everything = false;

  constructor(private readonly dataInstruments: ReadonlySet<string>) {}

  accept(signal: SystemSignal): void {
    if (signal.getEventTypeValue() !== SystemSignal.DETACH) return;
    if (signal.getAttachment() === ATTACHMENT_ID) {
      this.everything = true;
    } else if (!this.instruments.has(signal.instrument)) {
      this.instruments.add(signal.instrument);
      if (!this.everything) {
        this.everything = [...this.dataInstruments].every((instrument) => this.instruments.has(instrument));
      }
    }
  }

  /** Whether the data points of `instrument` are no longer given to the strategy. */
  isDetached(instrument: string): boolean {
    return this.everything || (this.instruments.size > 0 && this.instruments.has(instrument));
  }

  /** Whether the strategy has nothing left to read: the run ends once nothing is pending. */
  nothingLeft(): boolean {
    return this.everything;
  }
}

/** A closed bar as the pipeline sees it: `last` is the close. */
function klineAsTicker(kline: Kline): Ticker {
  return {
    instrument: kline.instrument,
    open: kline.open,
    high: kline.high,
    low: kline.low,
    last: kline.close,
    bid: null,
    bidSize: null,
    ask: null,
    askSize: null,
    volume: kline.volume,
    quoteVolume: kline.quoteVolume,
    vwap: null,
    percentageChange: null,
    timestamp: kline.timestamp,
  };
}

function isMarketHint(signal: unknown): boolean {
  return (
    typeof signal === "object" &&
    signal !== null &&
    "kind" in signal &&
    ((signal as { kind: string }).kind === MarketHintKind.buy ||
      (signal as { kind: string }).kind === MarketHintKind.sell)
  );
}
