import type { MarketHintKind, OrderKind } from "$signal/MarketHintSignal";

/**
 * What a replay left open when it ended: the positions still held and the orders still resting at
 * the simulated venue, per instrument. A replay ends when the data is exhausted or when the strategy
 * has detached everything it read and nothing is left to resolve; in each case it invents no fill.
 * An order that rests at the venue and never got its data point stays resting, a position that was
 * not closed stays open, no trade is counted for either, and this says which they were.
 *
 * Read it from {@link BacktestResult.leftOpen}. It is empty when the run ended flat with nothing
 * resting. The stop an entry attached (its `stopPrice`) rests at the venue like any other order and
 * is listed as one, next to the position it protects.
 */
export interface LeftOpen {
  /** One entry per instrument that has a position open or an order resting, in symbol order. */
  readonly instruments: readonly LeftOpenInstrument[];
}

/** What was left on one instrument. */
export interface LeftOpenInstrument {
  readonly instrument: string;
  /** The position still held on it; absent when it ended flat. */
  readonly position?: LeftOpenPosition;
  /** The orders still resting on it, in the order the venue looks at them; empty when none. */
  readonly restingOrders: readonly RestingOrder[];
}

/** A position still held. */
export interface LeftOpenPosition {
  /** The side that opened it: `buy` for a long position. A backtest here is long only. */
  readonly side: MarketHintKind;
  /** The base amount still held, net of fees paid in the base asset. */
  readonly amount: number;
  /** The price its entries traded at on average, in the quote asset. */
  readonly averageEntryPrice: number;
  /** How many entries built it. */
  readonly entries: number;
}

/**
 * An order still resting at the venue, as it was submitted: a limit, a stop, a trailing stop, or a
 * market order that the run's fill policy lands on a later data point than the one it was placed
 * on, which never came.
 */
export interface RestingOrder {
  readonly side: MarketHintKind;
  readonly kind: OrderKind;
  /**
   * The base amount it trades. A sell trades what the position holds (or its share, when the
   * strategy scales out); a buy, what the cash it took when it was sent buys at its signal's price.
   */
  readonly amount?: number;
  /** The level it rests at: a limit order's limit, a stop's trigger. Absent for the other kinds. */
  readonly price?: number;
  /** How far a trailing stop trails, in percent; absent for any other kind and for a trail by distance. */
  readonly trailPercent?: number;
  /** How far a trailing stop trails, in price units, when it was not asked for in percent. */
  readonly trailDistance?: number;
}

/** The report of a run that ended flat, with nothing resting. */
export const NOTHING_LEFT_OPEN: LeftOpen = Object.freeze({ instruments: Object.freeze([]) });

/** Whether the run left nothing open. */
export function isEmptyLeftOpen(leftOpen: LeftOpen): boolean {
  return leftOpen.instruments.length === 0;
}

/**
 * The report as a sentence a person can read: for each instrument, its position and its resting
 * orders, one clause per instrument separated by semicolons. Empty for a report that is empty.
 */
export function describeLeftOpen(leftOpen: LeftOpen): string {
  return leftOpen.instruments.map(describeInstrument).join("; ");
}

function describeInstrument(entry: LeftOpenInstrument): string {
  const base = entry.instrument.split("/")[0] ?? entry.instrument;
  const parts: string[] = [];
  const position = entry.position;
  if (position !== undefined) {
    const entries = position.entries === 1 ? "1 entry" : `${position.entries} entries`;
    parts.push(
      `${position.side === "buy" ? "long" : "short"} position of ${plain(position.amount)} ${base} ` +
        `(average entry price ${plain(position.averageEntryPrice)}, ${entries})`,
    );
  }
  if (entry.restingOrders.length > 0) {
    parts.push(`resting orders: ${entry.restingOrders.map((order) => describeOrder(order, base)).join(", ")}`);
  }
  return `${entry.instrument} ${parts.join(", ")}`;
}

function describeOrder(order: RestingOrder, base: string): string {
  let text = `${order.side} ${order.kind}`;
  if (order.amount !== undefined) text += ` ${plain(order.amount)} ${base}`;
  if (order.price !== undefined) text += ` at ${plain(order.price)}`;
  if (order.trailPercent !== undefined) text += ` trailing ${plain(order.trailPercent)}%`;
  if (order.trailDistance !== undefined) text += ` trailing by ${plain(order.trailDistance)}`;
  return text;
}

/** A number as it reads in a message: no exponent, no trailing zeros. */
function plain(value: number): string {
  if (value === 0) return "0";
  const text = value.toString();
  if (!/e/i.test(text)) return text;
  return value.toFixed(20).replace(/\.?0+$/, "");
}
