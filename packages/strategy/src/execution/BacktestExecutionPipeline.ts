import { MarketDataSource, type Ticker } from "@qtsurfer/core";
import { MarketHintKind, OrderKind } from "$signal/MarketHintSignal";
import type { MarketHintSignal } from "$signal/MarketHintSignal";
import { SellSignal } from "$signal/SellSignal";
import { DefaultStrategyYield } from "$yield/DefaultStrategyYield";
import type { AbstractStrategy } from "../AbstractStrategy";
import type { BacktestConfig } from "./BacktestConfig";
import { emulators } from "./emulator";
import { parseDecimal, toPlainString } from "./emulator/amm/Decimal";
import type { Emulator } from "./emulator/Emulator";
import type { EmulatorSpec } from "./emulator/EmulatorSpec";
import type { ExecutionCallback } from "./ExecutionCallback";
import { NOOP_CALLBACK } from "./ExecutionCallback";
import { ExecutionMode } from "./ExecutionMode";
import type { ExecutionPipeline } from "./ExecutionPipeline";
import { ExecutionResult } from "./ExecutionResult";
import { ExecutionStatus } from "./ExecutionStatus";
import { FeeLeg } from "./FeeLeg";
import type { LeftOpen, LeftOpenInstrument, RestingOrder } from "./LeftOpen";
import { NOTHING_LEFT_OPEN } from "./LeftOpen";
import type { RefusedOrders } from "./RefusedOrders";
import { NOTHING_REFUSED } from "./RefusedOrders";
import type { IgnoredReason } from "./SessionOutput";
import type { FeeModel } from "./simulation/FeeModel";
import { FixedFeeModel } from "./simulation/FeeModel";
import type { FillPolicy } from "./simulation/FillPolicy";
import { ImmediateFill } from "./simulation/FillPolicy";
import { OrderRefusedError } from "./simulation/OrderRefusedError";
import type { SlippageContext, SlippageModel } from "./simulation/SlippageModel";
import { FixedBpsSlippage, NoSlippage } from "./simulation/SlippageModel";

type Liquidity = "maker" | "taker";

interface Resolution {
  readonly price: number;
  /**
   * Whether the fill consumed liquidity or provided it. Drives the fee
   * model's maker/taker routing.
   */
  readonly liquidity: Liquidity;
}

/** Running state for a trailing stop that has been queued but not yet filled. */
interface TrailState {
  /** Running peak (for sell-side trails) or trough (buy-side), seeded with the signal's own price. */
  extreme: number;
}

/** What a queued entry took when it was sent. */
interface QueuedEntry {
  /** The cash it may spend, its fixed fee included; no other entry is sized with it. */
  readonly cash: number;
  /** The base that cash buys at the signal's price. */
  readonly base: number;
}

/** A buy as priced: what it fills at, the base it gets, the quote it trades and the fee on that. */
interface PricedBuy {
  readonly price: number;
  readonly base: number;
  readonly cost: number;
  readonly quoteFee: number;
}

/** The open position of one instrument. */
interface OpenPosition {
  /**
   * What the position holds, as one aggregate of its entries: the sum of the base, counter and fee
   * amounts, at their average price, less what the sells so far took off in proportion. With one
   * entry and no partial sell it is that entry's own result.
   */
  enterResult: ExecutionResult;
  /** Counter spent on every entry of the position, whatever has been sold since. */
  totalInvested: number;
  /** Net counter every sell of the position has brought in so far. */
  totalExitProceeds: number;
  /**
   * Quote-denominated buy fee paid on the entries of the position — non-zero only under
   * {@link FeeLeg.QUOTE}, where the buy fee comes out of cash and so is a realized
   * cost folded into the output of the sell that closes the position. Like {@link totalInvested}
   * it is the sum over every entry, whatever has been sold since.
   */
  enterQuoteBuyFee: number;
  /** How many entries built the position. */
  entries: number;
}

/**
 * Synchronous long backtest execution pipeline: one position per instrument, over one balance.
 * State machine of an instrument: IDLE → buy signal → EXECUTING (holding position) → sell signal →
 * emit yield → IDLE
 *
 * A signal, a queued order and a stop act on their own instrument's position, and a queued order
 * resolves only against the data points of its instrument. The funds are shared: an entry made
 * while any position is open takes its share of the run's funds (the initial funding and what closed
 * positions made), never more than the open positions have not spent, as the Java engine sizes the
 * entries of a backtest. An all-in position therefore leaves nothing for another instrument.
 *
 * Default behavior: market orders fill at signal price; fees charged on BOTH sides
 * per the canonical contract, routed by `feeLeg`:
 *  - `RECEIVED` (default): buy fee in BASE (the position holds net base), sell fee
 *    in QUOTE. The everyday spot mechanic.
 *  - `QUOTE`: fee in QUOTE on both sides; the buy fee is reserved out of the all-in
 *    cash at sizing (`base / (1 + buyRate)`) so the balance never goes negative,
 *    and is folded into the realized output of the matching sell.
 *
 * Opt-in simulation via BacktestConfig:
 *  - `feeRateBuy`    → buy-side rate (defaults to `feeRate`)
 *  - `feeRateSell`   → override of `feeRate` for sell side
 *  - `feeLeg`        → which leg the fee lands on (default RECEIVED)
 *  - `slippageBps`   → adverse price movement applied to market fills
 *  - `buyPercent`    → fraction of balance spent per buy (default 100); a buy signal's own
 *                      `sizePercent` replaces it for that signal, and its `maxPercent` takes
 *                      that share of what it allows
 *  - `feeModel`      → custom FeeModel (supersedes feeRate* shortcuts)
 *  - `slippageModel` → custom SlippageModel (supersedes slippageBps)
 *  - `fillPolicy`    → custom FillPolicy for market-order timing (defaults to ImmediateFill)
 *  - `emulator`      → an {@link EmulatorSpec}, whose models replace the ones above that it sets
 *
 * By default a position has one entry and a sell closes the whole of it, as the Java engine's single
 * long pipeline does (`ExecutionMode.LONG`, a second buy of an instrument while long is dropped as
 * `already-long`).
 * A strategy in `ExecutionMode.LONG_MULTI` (`setMultiEntryEnabled(true)`) scales in, as the Java
 * engine's multi-long pipeline does:
 *  - every buy while long adds an entry to its instrument's position, sized from the run's funds (the
 *    initial funding and what closed positions made, as the Java engine sizes a backtest's
 *    entries) and never more than the entries of the open position have not spent:
 *    `buyPercent: 10` is 10% of the funds for each entry, and a share of 100 spends all that is
 *    left. What a partial sell brought back is not funds again until the position closes;
 *  - a sell sells `signal.getSellPercent()` percent of what the position holds (100 by default,
 *    which closes it, and 0 is dropped as `zero-size`);
 *  - the protective stop an entry asks for is re-placed for the whole position, and one an entry
 *    does not ask for keeps covering all of it;
 *  - the yield is one, when the position is closed: what every sell brought in, less what every
 *    entry cost.
 *
 * Order kinds (on `signal.orderKind`). Queued limit, stop and trailing orders
 * resolve against the tick's `last` price only — never its high/low, which a
 * bar has not finished printing:
 *  - `market` (default) → routed through FillPolicy.
 *  - `limit`  → queued until `last` reaches `signal.price` (buy: last ≤ limit;
 *    sell: last ≥ limit). Fills at the limit price, as a maker fill for the fee
 *    model; the slippage model still applies, as in the Java engine.
 *  - `stop`   → queued until `last` reaches `signal.price`, its stop price
 *    (buy breakout: last ≥ stop; sell stop-loss: last ≤ stop). Fills at the
 *    stop price. Becomes market on trigger, so slippage applies.
 *  - `stopTrailing` → queued with a per-signal running extreme (peak for sell
 *    trails, trough for buy trails) seeded with `signal.price` and advanced by
 *    `last` on every resolving tick. The trigger level is the extreme less
 *    (sell) or plus (buy) `signal.getTrailPercent()` percent of the extreme, or
 *    the absolute `signal.getTrailDistance()` when no percent is set; it fires
 *    when `last` reaches it and fills at that level. Signals with no percent
 *    and no distance above zero are dropped on emission. Becomes market on
 *    trigger.
 *
 * A filled buy that carries `signal.getStopPrice()` auto-places a protective
 * `stop` sell at that price in the same queue; its size is whatever position the
 * instrument holds when it fires. It is not the strategy's exit: a sell the strategy
 * queues does not withdraw it, and a partial sell leaves it in place to protect the
 * remainder.
 *
 * Non-market orders resolve starting from the *next* `onTicker` call of their instrument after
 * emission — deliberately avoids same-tick look-ahead. Partial sells keep the
 * instrument EXECUTING with a residual position until the base amount is fully
 * unwound.
 *
 * An order is judged when it is sent, against the position held then and whatever is queued, as the
 * Java engine judges it: a buy while long is dropped (`already-long`) and a sell while flat
 * (`no-position`), even when a queued order would change that before this one could fill. A queued
 * entry takes the cash it may spend when it is sent, later entries of any instrument are sized
 * without it, and it spends that cash at the price it fills at. One entry and one exit of the
 * strategy's are queued per instrument: a later one withdraws it (`cancelled`); under `LONG_MULTI`
 * every entry stays queued. Closing a position withdraws every order queued for its instrument.
 *
 * A signal the pipeline drops without a fill is reported to the callback's optional
 * `onIgnored(signal, reason)`: a buy while a position is open, with no funds or with a size of
 * zero; a sell with no open position or a size of zero; a trailing stop with nothing to trail by;
 * a queued order withdrawn, because a later one took its place or its position closed. The
 * protective stop an entry attaches is the pipeline's own order: it is never reported. Reporting
 * reads state and changes no number.
 *
 * An emulator may price a buy from what it spends ({@link SlippageModel.buyExactIn}), charge a
 * fixed network fee on each order, and refuse one ({@link OrderRefusedError}). A refused order
 * trades nothing and pays only the network fee, which counts in the fees and not in the balance, the
 * equity or the yields. A refused entry spends nothing. A refused exit leaves the position open for
 * a later one; when it was a sell executed at once for the whole position, the stop an entry
 * attached was already withdrawn for it and is not placed again, as in the Java engine.
 *
 * Callers must invoke `onTicker` before feeding each bar to the strategy —
 * `BacktestRunner` handles this wiring.
 */
export class BacktestExecutionPipeline implements ExecutionPipeline {
  private readonly strategy: AbstractStrategy;
  private readonly config: BacktestConfig;
  private readonly callback: ExecutionCallback;
  private readonly feeModel: FeeModel;
  private readonly slippageModel: SlippageModel;
  private readonly fillPolicy: FillPolicy;
  private readonly feeLeg: FeeLeg;
  private readonly emulator: Emulator | undefined;
  /** What the data points are, which an emulator may read them by. */
  private readonly data: MarketDataSource;
  /** The orders refused, and what the first of them was refused for. */
  private refused = 0;
  private firstRefusal = "";

  private balance: number;
  /** The instruments that hold a position. */
  private readonly positions = new Map<string, OpenPosition>();
  /** What the positions closed so far gained or lost: with the funding, the equity an entry is sized from. */
  private realizedPnl = 0;
  /**
   * The latest data point of each instrument other than the current one's: kept when the replay
   * moves on to another instrument, so a run over one instrument writes nothing.
   */
  private readonly earlierTickers = new Map<string, Ticker>();
  private currentTicker: Ticker | null = null;
  private pending: MarketHintSignal[] = [];
  private readonly queuedEntries = new Map<MarketHintSignal, QueuedEntry>();
  /** The orders the current data point fired and has not filled yet: an earlier fill may withdraw them. */
  private readonly due = new Set<MarketHintSignal>();
  private readonly trailState = new Map<MarketHintSignal, TrailState>();
  /** The protective stops this pipeline queued itself: housekeeping, not strategy signals. */
  private readonly attachedStops = new WeakSet<MarketHintSignal>();
  /** Total fees charged per asset symbol — leg-aware accumulation surface. */
  private readonly feesByAsset = new Map<string, number>();

  constructor(
    strategy: AbstractStrategy,
    config: BacktestConfig,
    callback?: ExecutionCallback,
    data: MarketDataSource = MarketDataSource.Ticker,
  ) {
    this.strategy = strategy;
    this.config = config;
    this.balance = config.initialFunding;
    this.callback = callback ?? NOOP_CALLBACK;
    this.data = data;
    this.feeLeg = config.feeLeg ?? FeeLeg.RECEIVED;
    // A spec that does not resolve throws here, before the run has seen any data
    const emulator =
      config.emulator == null
        ? undefined
        : emulators.resolve(config.emulator, {
            buyFeeRate: config.feeRateBuy ?? config.feeRate,
            sellFeeRate: config.feeRateSell ?? config.feeRate,
            feeLeg: this.feeLeg,
          });
    this.emulator = emulator;
    this.feeModel = emulator?.feeModel ?? resolveFeeModel(config);
    this.slippageModel = emulator?.slippageModel ?? resolveSlippageModel(config);
    this.fillPolicy = emulator?.fillPolicy ?? config.fillPolicy ?? new ImmediateFill();
    if (this.feeLeg === FeeLeg.BASE) {
      throw new Error(
        "FeeLeg.BASE (fee always in base) is reserved and not implemented",
      );
    }
  }

  handle(signal: MarketHintSignal): void {
    // A trailing stop is useless without a percent or a distance above zero
    // to trail by — drop it rather than let it sit in the queue forever.
    if (signal.orderKind === OrderKind.stopTrailing && !trailsBy(signal)) {
      this.ignore(signal, "invalid-order");
    } else if (signal.kind === MarketHintKind.buy) {
      this.sendBuy(signal);
    } else if (signal.kind === MarketHintKind.sell) {
      this.sendSell(signal);
    } else {
      this.ignore(signal, "invalid-order");
    }
  }

  private sendBuy(signal: MarketHintSignal): void {
    const instrument = signal.instrument;
    const scalesIn = this.scalesIn(signal);
    if (this.positions.has(instrument) && !scalesIn) {
      this.ignore(signal, "already-long");
      return;
    }
    // One entry rests at a time, and a later one takes its place; entries that scale in all rest
    if (!scalesIn) {
      this.withdraw((order) => order.instrument === instrument && order.kind === MarketHintKind.buy);
    }
    const cash = this.entryCash(signal);
    if (cash === undefined) return;
    if (!this.waits(signal)) {
      this.processBuy(signal, signal.price, "taker", cash);
      return;
    }
    this.queuedEntries.set(signal, { cash, base: this.baseAtSignalPrice(signal, cash) });
    this.queue(signal);
  }

  private sendSell(signal: MarketHintSignal): void {
    const instrument = signal.instrument;
    if (!this.positions.has(instrument)) {
      this.ignore(signal, "no-position");
      return;
    }
    if (this.sellFraction(signal) <= 0) {
      this.ignore(signal, "zero-size");
      return;
    }
    // One exit of the strategy's rests at a time, and a later one takes its place. The stop an
    // entry attached is not one of them: it goes on protecting the position until it closes
    this.withdraw(
      (order) =>
        order.instrument === instrument && order.kind === MarketHintKind.sell && !this.attachedStops.has(order),
    );
    if (this.waits(signal)) {
      this.queue(signal);
    } else {
      this.processSell(signal, signal.price, "taker", true);
    }
  }

  /**
   * Whether an order waits for a later data point. A limit, stop or trailing order does whatever
   * the market-fill policy says; a market order when the policy does not fill it at once.
   */
  private waits(signal: MarketHintSignal): boolean {
    return signal.orderKind !== OrderKind.market || !this.fillPolicy.isImmediate(signal);
  }

  private queue(signal: MarketHintSignal): void {
    this.pending.push(signal);
    if (signal.orderKind === OrderKind.stopTrailing) {
      this.trailState.set(signal, { extreme: signal.price });
    }
  }

  /** Takes back the queued orders `which` picks: their cash is free again and they never fill. */
  private withdraw(which: (order: MarketHintSignal) => boolean): void {
    const taken: MarketHintSignal[] = [];
    this.pending = this.pending.filter((order) => {
      if (!which(order)) return true;
      taken.push(order);
      return false;
    });
    for (const order of this.due) {
      if (!which(order)) continue;
      this.due.delete(order);
      taken.push(order);
    }
    for (const order of taken) {
      this.trailState.delete(order);
      this.queuedEntries.delete(order);
      this.ignore(order, "cancelled");
    }
  }

  onTicker(ticker: Ticker): void {
    const previous = this.currentTicker;
    if (previous !== null && previous.instrument !== ticker.instrument) {
      this.earlierTickers.set(previous.instrument, previous);
    }
    this.currentTicker = ticker;
    // Before anything resolves, and with nothing queued too: an emulator may keep state from it
    this.emulator?.onMarketData?.(ticker, this.data);
    if (this.pending.length === 0) return;

    // Each deferred signal of this instrument gets one resolve attempt against this tick; signals
    // not ready, and those of other instruments, stay in the queue in order for the next tick. The whole queue
    // is resolved before any fill executes, and the fills then execute in the order the orders were
    // queued, so a fill that closes a position withdraws what comes after it.
    const queue = this.pending;
    this.pending = [];
    const fills: { signal: MarketHintSignal; resolution: Resolution }[] = [];
    for (const signal of queue) {
      const resolution = signal.instrument === ticker.instrument ? this.resolvePending(signal, ticker) : null;
      if (resolution == null) {
        this.pending.push(signal);
        continue;
      }
      this.trailState.delete(signal);
      this.due.add(signal);
      fills.push({ signal, resolution });
    }
    for (const { signal, resolution } of fills) {
      if (!this.due.delete(signal)) continue;
      const entry = this.queuedEntries.get(signal);
      if (entry === undefined) {
        this.processSell(signal, resolution.price, resolution.liquidity, false);
      } else {
        this.queuedEntries.delete(signal);
        this.processBuy(signal, resolution.price, resolution.liquidity, entry.cash);
      }
    }
  }

  /** The status of an instrument or, with none named, whether any instrument holds a position. */
  getStatus(instrument?: string): ExecutionStatus {
    const holds = instrument === undefined ? this.positions.size > 0 : this.positions.has(instrument);
    return holds ? ExecutionStatus.EXECUTING : ExecutionStatus.IDLE;
  }

  getBalance(): number {
    return this.balance;
  }

  /** The emulator spec of the run with every default filled in; undefined when the run has none. */
  getEmulatorSpec(): EmulatorSpec | undefined {
    return this.emulator?.resolved;
  }

  /** The orders the simulated venue has refused so far. */
  refusedOrders(): RefusedOrders {
    if (this.refused === 0) return NOTHING_REFUSED;
    return { byReason: [{ reason: "VENUE_REJECTED", count: this.refused, firstDetail: this.firstRefusal }] };
  }

  /**
   * Whether an order is queued, for the instrument or, with none named, for any: a limit, a stop, a
   * trailing stop, a market order the fill policy lands on a later data point, or the protective
   * stop an entry attached. An open position on its own is not pending: nothing can resolve it, so
   * showing the pipeline more of its instrument would change nothing.
   */
  hasPending(instrument?: string): boolean {
    return instrument === undefined
      ? this.pending.length > 0
      : this.pending.some((signal) => signal.instrument === instrument);
  }

  /**
   * What the run holds now: the positions still open and the orders still queued, per instrument in
   * symbol order. The stop an entry attached rests at the venue like any other and is listed with
   * them. Empty when the run is flat with nothing queued.
   */
  leftOpen(): LeftOpen {
    const found = new Map<string, { position?: LeftOpenInstrument["position"]; orders: RestingOrder[] }>();
    const entryOf = (instrument: string) => {
      let entry = found.get(instrument);
      if (entry === undefined) {
        entry = { orders: [] };
        found.set(instrument, entry);
      }
      return entry;
    };
    for (const [instrument, position] of this.positions) {
      entryOf(instrument).position = {
        side: MarketHintKind.buy,
        amount: this.heldBase(position),
        averageEntryPrice: position.enterResult.price,
        entries: position.entries,
      };
    }
    for (const signal of this.pending) {
      entryOf(signal.instrument).orders.push(this.restingOrder(signal));
    }
    if (found.size === 0) return NOTHING_LEFT_OPEN;
    return {
      instruments: [...found.keys()]
        .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
        .map((instrument) => {
          const entry = found.get(instrument)!;
          return {
            instrument,
            ...(entry.position === undefined ? {} : { position: entry.position }),
            restingOrders: entry.orders,
          };
        }),
    };
  }

  private restingOrder(signal: MarketHintSignal): RestingOrder {
    const position = this.positions.get(signal.instrument);
    const sells = signal.kind === MarketHintKind.sell;
    // A sell trades what the position holds; a buy, what the cash it took buys at its price
    const amount = sells
      ? position === undefined
        ? undefined
        : this.heldBase(position) * this.sellFraction(signal)
      : this.queuedEntries.get(signal)?.base;
    const trailing = signal.orderKind === OrderKind.stopTrailing;
    const trailPercent = trailing ? signal.getTrailPercent() : undefined;
    const trailDistance = trailing && trailPercent === undefined ? signal.getTrailDistance() : undefined;
    const level = signal.orderKind === OrderKind.limit || signal.orderKind === OrderKind.stop;
    return {
      side: signal.kind,
      kind: signal.orderKind,
      ...(amount === undefined ? {} : { amount }),
      ...(level ? { price: signal.price } : {}),
      ...(trailPercent === undefined ? {} : { trailPercent }),
      ...(trailDistance === undefined ? {} : { trailDistance }),
    };
  }

  /**
   * The base a position holds: the entry's NET base under RECEIVED (the buy fee was taken from the
   * received base) and the gross base under QUOTE.
   */
  private heldBase(position: OpenPosition): number {
    return this.feeLeg === FeeLeg.QUOTE ? position.enterResult.baseAmount : position.enterResult.getNetBaseAmount();
  }

  /**
   * Total fees charged per asset symbol so far: under RECEIVED, base-asset
   * entries from buy fills and quote-asset from sell fills; under QUOTE, every
   * entry lands in the quote currency.
   */
  getFeesByAsset(): Record<string, number> {
    return Object.fromEntries(this.feesByAsset);
  }

  /** Tells the callback a strategy signal was dropped without a fill. The pipeline's own stops are not signals. */
  private ignore(signal: MarketHintSignal, reason: IgnoredReason): void {
    if (this.attachedStops.has(signal)) return;
    this.callback.onIgnored?.(signal, reason);
  }

  private addFee(asset: string, amount: number): void {
    this.feesByAsset.set(asset, (this.feesByAsset.get(asset) ?? 0) + amount);
  }

  /**
   * When a fill happened: the data time of the tick it resolved on, which for a queued order is
   * later than the signal's own timestamp. Falls back to the signal's when no tick was fed.
   */
  private fillTimestamp(signal: MarketHintSignal): number {
    return this.currentTicker?.timestamp ?? signal.timestamp;
  }

  /** The latest data point of an instrument, or null when none was fed. */
  private tickerOf(instrument: string): Ticker | null {
    const current = this.currentTicker;
    if (current === null || current.instrument === instrument) return current;
    return this.earlierTickers.get(instrument) ?? null;
  }

  /**
   * The cash the entries of the open positions have spent, whatever has been sold since, and the
   * cash the queued entries took.
   */
  private lockedFunds(): number {
    let locked = 0;
    for (const entry of this.queuedEntries.values()) {
      locked += entry.cash;
    }
    for (const position of this.positions.values()) {
      locked += position.totalInvested + position.enterQuoteBuyFee;
    }
    return locked;
  }

  /** Base asset symbol from an "BASE/QUOTE" instrument (falls back to the whole string). */
  private baseAsset(instrument: string): string {
    return instrument.split("/")[0] ?? instrument;
  }

  private resolvePending(signal: MarketHintSignal, ticker: Ticker): Resolution | null {
    if (signal.orderKind === OrderKind.market) {
      const price = this.fillPolicy.resolvePending(signal, ticker);
      return price == null ? null : { price, liquidity: "taker" };
    }
    // A tick without a last trade cannot resolve a price-triggered order, and
    // must not advance a trailing extreme either.
    const last = ticker.last;
    if (last == null || Number.isNaN(last)) return null;
    if (signal.orderKind === OrderKind.limit) {
      const price = triggerLimit(signal, last);
      return price == null ? null : { price, liquidity: "maker" };
    }
    if (signal.orderKind === OrderKind.stop) {
      const price = triggerStop(signal, last);
      return price == null ? null : { price, liquidity: "taker" };
    }
    if (signal.orderKind === OrderKind.stopTrailing) {
      const state = this.trailState.get(signal);
      if (!state) return null;
      const price = triggerTrailing(signal, last, state);
      return price == null ? null : { price, liquidity: "taker" };
    }
    return null;
  }

  /**
   * The cash an entry takes of the run's funds, its fixed fee included; undefined when it takes
   * none, which is reported.
   */
  private entryCash(signal: MarketHintSignal): number | undefined {
    if (this.balance <= 0) {
      this.ignore(signal, "no-funds");
      return undefined;
    }

    // The share of the funds the signal asks for replaces the run's, for this signal only. A share
    // of the maximum (`maxPercent`) takes that fraction of what the run's own share allows.
    const buyFraction = clampPercent(signal.getSizePercent() ?? this.config.buyPercent ?? 100) / 100;
    const maxPercent = signal.getMaxPercent();
    const ofMaximum = maxPercent === undefined ? 1 : clampPercent(maxPercent) / 100;
    if (buyFraction <= 0 || ofMaximum <= 0) {
      this.ignore(signal, "zero-size");
      return undefined;
    }

    // With nothing open or queued an entry takes its share of the cash. Otherwise, a further entry
    // of a position or one of another instrument, it takes its share of the funds the run has (the
    // initial funding and what closed positions made, as the Java engine sizes every entry of a
    // backtest), never more than what the open and queued entries have not locked, so a share of
    // 100 is all of it. The proceeds of a partial sell are no funds until the position closes.
    let allInCash: number;
    if (this.positions.size > 0 || this.queuedEntries.size > 0) {
      const funds = this.config.initialFunding + this.realizedPnl;
      const left = funds - this.lockedFunds();
      // What is left of a float's rounding is not a position to open
      if (left <= funds * 1e-12) {
        this.ignore(signal, "no-funds");
        return undefined;
      }
      allInCash = Math.min(funds * buyFraction, left);
    } else {
      allInCash = this.balance * buyFraction;
    }
    if (ofMaximum < 1) {
      allInCash *= ofMaximum;
    }
    // A fixed fee of the order comes out of what the entry may spend. What does not cover it buys
    // nothing, and such an entry never reaches the venue
    const networkFee = this.emulator?.networkFee ?? 0;
    if (networkFee > 0 && allInCash - networkFee <= 0) {
      this.ignore(signal, "no-funds");
      return undefined;
    }
    return allInCash;
  }

  /**
   * The base the cash of an entry buys at its signal's price, which a queued entry is reported to
   * ask for. What it gets is settled where it fills.
   */
  private baseAtSignalPrice(signal: MarketHintSignal, cash: number): number {
    const spendable = cash - (this.emulator?.networkFee ?? 0);
    const ctx = this.slippageContext("buy", signal, signal.price);
    let price = signal.price;
    // A model that prices a buy from what it spends holds nothing back for the price it gets
    if (this.slippageModel.buyExactIn === undefined) {
      try {
        price = this.slippageModel.adjust(ctx);
      } catch (error) {
        // The fill is refused as the venue states then; no size changes that
        if (!(error instanceof OrderRefusedError)) throw error;
      }
    }
    if (this.feeLeg !== FeeLeg.QUOTE) return spendable / price;
    const fee = this.feeModel.compute({
      price,
      baseAmount: spendable / price,
      counterAmount: spendable,
      side: "buy",
      liquidity: "taker",
      timestamp: signal.timestamp,
      instrument: signal.instrument,
    });
    return spendable / (1 + fee / spendable) / price;
  }

  /** @param allInCash the cash the entry took when it was sent */
  private processBuy(
    signal: MarketHintSignal,
    basePrice: number,
    liquidity: Liquidity,
    allInCash: number,
  ): void {
    // A position that is already open takes a further buy only as one more entry of it
    if (this.positions.has(signal.instrument) && !this.scalesIn(signal)) {
      this.ignore(signal, "already-long");
      return;
    }

    // The model returns the fee in QUOTE terms ("how much"). The pipeline then
    // routes it onto the leg `feeLeg` selects ("in which asset").
    const networkFee = this.emulator?.networkFee ?? 0;
    const spendable = allInCash - networkFee;

    let priced: PricedBuy;
    try {
      priced = this.priceBuy(signal, this.slippageContext("buy", signal, basePrice), spendable, liquidity);
    } catch (error) {
      this.refuse(signal, error);
      return;
    }
    const { price: effectivePrice, base: baseGross, cost, quoteFee } = priced;

    let feeAsset: string;
    let entry: ExecutionResult;
    let quoteBuyFee: number;

    if (this.feeLeg === FeeLeg.QUOTE) {
      quoteBuyFee = quoteFee + networkFee;
      entry = new ExecutionResult(effectivePrice, baseGross, cost, quoteBuyFee);
      // Whole all-in cash leaves the balance: cost on base + reserved quote fee.
      this.balance -= cost + quoteBuyFee;
      feeAsset = this.config.currency;
      this.addFee(feeAsset, quoteBuyFee);
    } else {
      // RECEIVED: the fee comes out of the base received, so the position holds the net base. A
      // fixed fee of the order is paid in quote
      const baseFee = quoteFee / effectivePrice;
      quoteBuyFee = networkFee;
      entry = new ExecutionResult(effectivePrice, baseGross, cost, baseFee);
      this.balance -= cost + networkFee;
      feeAsset = this.baseAsset(signal.instrument);
      this.addFee(feeAsset, baseFee);
      if (networkFee > 0) this.addFee(this.config.currency, networkFee);
    }

    this.addEntry(signal.instrument, entry, quoteBuyFee);
    this.callback.onFilledBuy(entry);
    this.callback.onFill?.({
      instrument: signal.instrument,
      timestamp: this.fillTimestamp(signal),
      side: "buy",
      price: effectivePrice,
      baseAmount: baseGross,
      counterAmount: cost,
      fee: entry.feeAmount,
      feeAsset,
      liquidity,
      orderKind: signal.orderKind,
    });
    this.attachStopLoss(signal);
  }

  /**
   * What a buy of `spendable` gets. A model with {@link SlippageModel.buyExactIn} prices it from
   * what it spends; any other from the price it fills at. Either way the fee model returns the fee in
   * quote terms ("how much") and `feeLeg` routes it onto a leg ("in which asset"): under QUOTE it is
   * reserved out of the cash at sizing, so cost + fee == spendable (zero residual, no negative
   * balance).
   */
  private priceBuy(
    signal: MarketHintSignal,
    ctx: SlippageContext,
    spendable: number,
    liquidity: Liquidity,
  ): PricedBuy {
    const quoteFeeOf = (price: number, baseAmount: number, counterAmount: number) =>
      this.feeModel.compute({
        price,
        baseAmount,
        counterAmount,
        side: "buy",
        liquidity,
        timestamp: signal.timestamp,
        instrument: signal.instrument,
      });
    const reserves = this.feeLeg === FeeLeg.QUOTE;
    const exactIn = this.slippageModel.buyExactIn?.bind(this.slippageModel);

    if (exactIn !== undefined) {
      // The price is not known before the swap is: the rate is the one where the order lands
      const rate = quoteFeeOf(ctx.signalPrice, spendable / ctx.signalPrice, spendable) / spendable;
      const cost = reserves ? spendable / (1 + rate) : spendable;
      const base = exactIn({ ...ctx, quoteBudget: cost });
      if (!(base > 0)) {
        throw new OrderRefusedError(`the ${plain(cost)} that is left to spend buys nothing at ${plain(ctx.signalPrice)}`);
      }
      return { price: cost / base, base, cost, quoteFee: cost * rate };
    }

    // Every fill slips, a limit's too: the Java engine's simulation applies the slippage model to
    // each execution and reads the liquidity only for the fee
    const price = this.slippageModel.adjust(ctx);
    const allInBase = spendable / price;
    if (!reserves) {
      return { price, base: allInBase, cost: spendable, quoteFee: quoteFeeOf(price, allInBase, spendable) };
    }
    // base = allInBase / (1 + buyRate); the rate comes from the model's quote fee on the
    // un-reserved sizing
    const rate = spendable > 0 ? quoteFeeOf(price, allInBase, spendable) / spendable : 0;
    const base = allInBase / (1 + rate);
    const cost = base * price;
    return { price, base, cost, quoteFee: cost * rate };
  }

  private slippageContext(side: "buy" | "sell", signal: MarketHintSignal, basePrice: number): SlippageContext {
    return {
      side,
      signalPrice: basePrice,
      ticker: this.tickerOf(signal.instrument),
      instrument: signal.instrument,
      // A market order was sent at the signal's price; a resting level is its own
      orderPrice: signal.orderKind === OrderKind.market ? signal.price : basePrice,
    };
  }

  /** Counts a venue's refusal and charges its network fee; any other error goes on. */
  private refuse(signal: MarketHintSignal, error: unknown): void {
    if (!(error instanceof OrderRefusedError)) throw error;
    if (this.refused === 0) this.firstRefusal = error.message;
    this.refused++;
    const networkFee = this.emulator?.networkFee ?? 0;
    if (networkFee > 0) this.addFee(this.config.currency, networkFee);
    this.ignore(signal, "venue-refused");
  }

  /** Whether this signal's instrument is run in `LONG_MULTI`: its buys add to a position, its sells may be partial. */
  private scalesIn(signal: MarketHintSignal): boolean {
    return this.strategy.getExecutionMode(signal.instrument) === ExecutionMode.LONG_MULTI;
  }

  /**
   * Adds a filled entry to the position of its instrument. The first one is the position; a further
   * one grows it, at the average price of everything bought.
   */
  private addEntry(instrument: string, entry: ExecutionResult, quoteBuyFee: number): void {
    const position = this.positions.get(instrument);
    if (position === undefined) {
      this.positions.set(instrument, {
        enterResult: entry,
        totalInvested: entry.counterAmount,
        totalExitProceeds: 0,
        enterQuoteBuyFee: quoteBuyFee,
        entries: 1,
      });
      return;
    }
    const held = position.enterResult;
    const base = held.baseAmount + entry.baseAmount;
    const counter = held.counterAmount + entry.counterAmount;
    position.enterResult = new ExecutionResult(counter / base, base, counter, held.feeAmount + entry.feeAmount);
    position.totalInvested += entry.counterAmount;
    position.enterQuoteBuyFee += quoteBuyFee;
    position.entries++;
  }

  /**
   * Places the protective stop a filled entry asks for: a `stop` sell at the
   * entry's `stopPrice`, queued like any other pending order (first eligible on
   * the next tick). It carries no amount — the position it sells is whatever the
   * instrument holds when it fires.
   */
  private attachStopLoss(entry: MarketHintSignal): void {
    const stopPrice = entry.getStopPrice();
    if (stopPrice == null) return;
    // An entry that adds to the position re-places its stop for all of it: the old one goes
    this.dropAttachedStop(entry.instrument);
    const stop = new SellSignal(entry.strategyName, entry.instrument, stopPrice)
      .setOrderKind(OrderKind.stop);
    stop.timestamp = entry.timestamp;
    this.attachedStops.add(stop);
    this.pending.push(stop);
  }

  private dropAttachedStop(instrument: string): void {
    this.withdraw((order) => this.attachedStops.has(order) && order.instrument === instrument);
  }

  /** The share of its position a sell sells: all of it, unless the instrument scales out. */
  private sellFraction(signal: MarketHintSignal): number {
    return this.scalesIn(signal) ? clampPercent(signal.getSellPercent()) / 100 : 1;
  }

  private processSell(
    signal: MarketHintSignal,
    basePrice: number,
    liquidity: Liquidity,
    atOnce: boolean,
  ): void {
    const position = this.positions.get(signal.instrument);
    if (position === undefined) {
      this.ignore(signal, "no-position");
      return;
    }

    const sellFraction = this.sellFraction(signal);
    if (sellFraction <= 0) {
      this.ignore(signal, "zero-size");
      return;
    }
    const closes = sellFraction >= 1;

    const positionBase = this.heldBase(position);
    const baseToSell = closes ? positionBase : positionBase * sellFraction;

    // Every fill slips, a limit's too: the Java engine's simulation applies the slippage model to
    // each execution and reads the liquidity only for the fee
    let effectivePrice: number;
    try {
      effectivePrice = this.slippageModel.adjust({
        ...this.slippageContext("sell", signal, basePrice),
        baseAmount: baseToSell,
      });
    } catch (error) {
      this.refuse(signal, error);
      // A sell of the whole position that executes at once withdraws its stop before it is sent
      if (atOnce && closes) this.dropAttachedStop(signal.instrument);
      return;
    }
    const grossAmount = baseToSell * effectivePrice;
    // Sell fee is QUOTE-denominated on both legs, and a fixed fee of the order goes with it.
    const tradeFee = this.feeModel.compute({
      price: effectivePrice,
      baseAmount: baseToSell,
      counterAmount: grossAmount,
      side: "sell",
      liquidity,
      timestamp: signal.timestamp,
      instrument: signal.instrument,
    });
    const feeAmount = tradeFee + (this.emulator?.networkFee ?? 0);
    const netAmount = grossAmount - feeAmount;
    this.addFee(this.config.currency, feeAmount);

    const sellResult = new ExecutionResult(
      effectivePrice,
      baseToSell,
      grossAmount,
      feeAmount,
    );
    this.callback.onFilledSell(sellResult);
    this.callback.onFill?.({
      instrument: signal.instrument,
      timestamp: this.fillTimestamp(signal),
      side: "sell",
      price: effectivePrice,
      baseAmount: baseToSell,
      counterAmount: grossAmount,
      fee: feeAmount,
      feeAsset: this.config.currency,
      liquidity,
      orderKind: signal.orderKind,
    });

    position.totalExitProceeds += netAmount;

    if (!closes) {
      // The position stays open with what is left of it: the stop attached goes on protecting it, and
      // the yield waits for the sell that closes it
      const held = position.enterResult;
      const remaining = 1 - sellFraction;
      position.enterResult = new ExecutionResult(
        held.price,
        held.baseAmount * remaining,
        held.counterAmount * remaining,
        held.feeAmount * remaining,
      );
      this.balance += netAmount;
      return;
    }

    // Yield: everything the entries cost in, everything the sells realized out. Under QUOTE the
    // buy fee left the cash separately, so fold it into the realized output
    // (it's a realized cost of this round trip). Under RECEIVED
    // the buy fee was paid in base and is already reflected in the smaller net
    // base sold, so there is no quote buy fee to subtract here.
    const invested = position.totalInvested;
    const buyFeeShare = position.enterQuoteBuyFee;
    const output = position.totalExitProceeds - buyFeeShare;
    const strategyYield = new DefaultStrategyYield(
      signal.instrument,
      this.config.currency,
      invested,
      output,
      this.strategy.yieldTimestamp(signal.timestamp),
    );

    // The amount gained or lost, as the Java engine counts it
    this.strategy.stats.countYield(output - invested);
    this.callback.onYield(strategyYield);

    this.balance += netAmount;

    this.realizedPnl += output - invested;
    this.positions.delete(signal.instrument);
    this.withdraw((order) => order.instrument === signal.instrument);
  }
}

/** A trailing stop needs a percent, or an absolute distance above zero, to trail by. */
function trailsBy(signal: MarketHintSignal): boolean {
  return signal.getTrailPercent() != null || (signal.getTrailDistance() ?? 0) > 0;
}

function triggerLimit(signal: MarketHintSignal, last: number): number | null {
  const limitPrice = signal.price;
  const fires =
    signal.kind === MarketHintKind.buy ? last <= limitPrice : last >= limitPrice;
  return fires ? limitPrice : null;
}

function triggerStop(signal: MarketHintSignal, last: number): number | null {
  const stopPrice = signal.price;
  const fires =
    signal.kind === MarketHintKind.buy ? last >= stopPrice : last <= stopPrice;
  return fires ? stopPrice : null;
}

/**
 * Trailing stop resolver. Advances the running extreme with `last` in place,
 * then checks whether `last` reached the trigger level computed from it.
 *
 * - Sell trail: `extreme` tracks the running peak; the level is
 *   `extreme - offset`. Fires when `last <= level`. Typical use: stop-loss that
 *   follows a long position up.
 * - Buy trail: `extreme` tracks the running trough; the level is
 *   `extreme + offset`. Fires when `last >= level`. Useful for dynamic breakout
 *   entries after a pullback.
 *
 * `offset` is `trailPercent` percent of the extreme, or the absolute
 * `trailDistance` when no percent is set. The extreme only ratchets in the
 * favorable direction, so once the trail is tightened it never loosens, and a
 * price that sets a new extreme moves the level with it instead of firing.
 */
function triggerTrailing(
  signal: MarketHintSignal,
  last: number,
  state: TrailState,
): number | null {
  const percent = signal.getTrailPercent();
  const distance = signal.getTrailDistance() ?? 0;
  if (percent == null && distance <= 0) return null;

  const sell = signal.kind === MarketHintKind.sell;
  state.extreme = sell
    ? Math.max(state.extreme, last)
    : Math.min(state.extreme, last);
  const offset = percent != null ? state.extreme * (percent / 100) : distance;
  const level = sell ? state.extreme - offset : state.extreme + offset;
  const fires = sell ? last <= level : last >= level;
  return fires ? level : null;
}

function resolveFeeModel(config: BacktestConfig): FeeModel {
  if (config.feeModel) return config.feeModel;
  // Canonical both-side fees: each side defaults to the shared `feeRate` (engine
  // parity). A per-side override narrows just that side.
  const buyRate = config.feeRateBuy ?? config.feeRate;
  const sellRate = config.feeRateSell ?? config.feeRate;
  return new FixedFeeModel(buyRate, sellRate);
}

function resolveSlippageModel(config: BacktestConfig): SlippageModel {
  if (config.slippageModel) return config.slippageModel;
  const bps = config.slippageBps ?? 0;
  return bps === 0 ? new NoSlippage() : new FixedBpsSlippage(bps);
}

/** A number written without an exponent. */
function plain(value: number): string {
  return Number.isFinite(value) ? toPlainString(parseDecimal(value)) : String(value);
}

function clampPercent(pct: number): number {
  if (!Number.isFinite(pct)) return 0;
  if (pct < 0) return 0;
  if (pct > 100) return 100;
  return pct;
}
