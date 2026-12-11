/**
 * What a swap against the pool gives: a buy from what it spends, a sell from the tokens it gives,
 * in the integer arithmetic of the chain.
 */
import { OrderRefusedError } from "../../simulation/OrderRefusedError";
import type { ExactInContext, SlippageContext, SlippageModel } from "../../simulation/SlippageModel";
import { parseDecimal, toPlainString } from "./Decimal";
import { FeeRates } from "./FeeRates";
import { toLong } from "./SwapMath";
import { fixedPoint, rawUnits } from "./RawUnits";
import type { Routing } from "./Routing";
import { SwapQuote } from "./SwapQuote";
import { SwapRefusedError } from "./SwapRefusedError";

/** The fee is charged by the fee model, on top of what moves against the reserves. */
const NO_FEES = new FeeRates(0n, 0n, 0n);

/** The decimals a base amount keeps, as the Java engine's backtest rounds it. */
const BASE_SCALE = 8;

export class PoolSlippage implements SlippageModel {
  /** @param maxSlippagePct how much worse than the order's price a swap may average, in percent */
  constructor(
    private readonly routing: Routing,
    private readonly maxSlippagePct?: number,
  ) {}

  /** The average price of a sell of `ctx.baseAmount`. A buy is priced by {@link buyExactIn}. */
  adjust(ctx: SlippageContext): number {
    const { instrument, baseAmount, signalPrice: price } = ctx;
    if (ctx.side === "buy" || instrument === undefined || baseAmount === undefined || !(price > 0)) {
      return price;
    }
    const pool = this.routing.poolFor(instrument, price);
    const average = priced(() => {
      const tokens = toLong(rawUnits(baseAmount, pool.baseDecimals));
      if (tokens <= 0n) {
        throw new OrderRefusedError(`${toPlainString(parseDecimal(baseAmount))} is less than one raw unit of the token`);
      }
      // A seller's tokens came from the pool, so a curve is priced on the lowest state that holds them
      const quote = pool.stateForSale(price, tokens).sell(tokens);
      if (quote.exceedsVault) {
        throw new OrderRefusedError(
          `the pool holds ${fixedPoint(quote.vault, SwapQuote.QUOTE_DECIMALS)} of quote and the sale ` +
            `asks for ${fixedPoint(quote.quoteBeforeFees, SwapQuote.QUOTE_DECIMALS)}`,
        );
      }
      return Number(quote.averagePrice(pool.baseDecimals));
    });
    this.refuseBeyondSlippage(ctx, average);
    return average;
  }

  buyExactIn(ctx: ExactInContext): number {
    const { instrument, quoteBudget, signalPrice: price } = ctx;
    // With no price there is no pool, and the budget buys nothing
    if (instrument === undefined || !(price > 0)) return 0;
    const pool = this.routing.poolFor(instrument, price);
    const decimals = pool.baseDecimals;
    const tokens = priced(() => {
      const lamports = toLong(rawUnits(quoteBudget, SwapQuote.QUOTE_DECIMALS));
      if (lamports <= 0n) {
        throw new OrderRefusedError(
          `the pool cannot price the swap: ${toPlainString(parseDecimal(quoteBudget))} is less than one lamport`,
        );
      }
      const quote = pool.stateAt(price).withFees(NO_FEES).buyExactIn(lamports);
      if (quote.crossesCurveEnd) {
        throw new OrderRefusedError(
          `the buy takes ${fixedPoint(quote.baseAmount, decimals)} tokens and the curve has fewer left to sell`,
        );
      }
      return quote.baseAmount;
    });
    const base = Number(fixedPoint(roundTo(tokens, decimals - BASE_SCALE), decimals));
    if (!(base > 0)) return 0;
    this.refuseBeyondSlippage(ctx, quoteBudget / base);
    return base;
  }

  private refuseBeyondSlippage(ctx: SlippageContext, average: number): void {
    const order = ctx.orderPrice ?? ctx.signalPrice;
    if (this.maxSlippagePct === undefined || !(order > 0)) return;
    const buy = ctx.side === "buy";
    const fraction = this.maxSlippagePct / 100;
    const limit = order * (buy ? 1 + fraction : 1 - fraction);
    if (buy ? average <= limit : average >= limit) return;
    throw new OrderRefusedError(
      `the ${ctx.side} would average ${eightDigits(average)} against a signal at ` +
        `${toPlainString(parseDecimal(order))}: more than the ` +
        `${toPlainString(parseDecimal(this.maxSlippagePct))}% slippage accepted`,
    );
  }
}

/** A swap the pool cannot price is refused like any other the venue does not take. */
function priced<T>(swap: () => T): T {
  try {
    return swap();
  } catch (error) {
    if (error instanceof SwapRefusedError) {
      throw new OrderRefusedError(`the pool cannot price the swap: ${error.message}`);
    }
    throw error;
  }
}

/** Raw units with their last `digits` rounded away, halves up; nothing to round when there are none. */
function roundTo(raw: bigint, digits: number): bigint {
  if (digits <= 0) return raw;
  const step = 10n ** BigInt(digits);
  return ((raw + step / 2n) / step) * step;
}

/** A price in 8 significant digits, trailing zeros kept, written without an exponent. */
function eightDigits(value: number): string {
  const { unscaled, scale } = parseDecimal(value.toPrecision(8));
  return scale > 0 ? fixedPoint(unscaled, scale) : toPlainString({ unscaled, scale });
}
