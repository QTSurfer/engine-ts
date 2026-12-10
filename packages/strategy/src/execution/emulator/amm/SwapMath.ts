import { FeeRates } from "./FeeRates";
import { fitsInt64 } from "./Int64";
import { SwapQuote } from "./SwapQuote";
import { SwapRefusedError } from "./SwapRefusedError";

/**
 * The arithmetic of a swap, written the way pump.fun's programs write it, in whole numbers.
 *
 * Nothing here is approximate. The reserves and amounts are 64-bit, their products are not, so every product is
 * taken in big integers and the result is brought back to 64 bits or refused. The rounding direction of each step
 * is the programs' own, which is what makes a quote equal what the chain does:
 *
 * - A swap of `x` into reserves `(in, out)` gives `floor(x * out / (in + x))`.
 * - Each fee is its own share of an amount, `ceil(amount * bps / 10,000)`, and the shares are added; none is
 *   worked out as a share of the total.
 * - A buy that fixes what it spends takes the largest net amount `n` whose own fees leave the total within the
 *   budget: `n = floor(budget * 10,000 / (10,000 + sum of bps))`, the fees worked out on that `n`, and if `n`
 *   plus those fees is over the budget the excess comes off `n`. It then swaps `n - 1`, not `n`: one lamport of
 *   the net amount stays out of the price, and the reserve is credited with the whole `n`.
 * - A buy that fixes the tokens it gets pays `ceil(quote * tokens / (base - tokens))` to a pool and
 *   `floor(quote * tokens / (base - tokens)) + 1` to a curve, and the fees on top.
 * - A sell gets `floor(quote * tokens / (base + tokens))` and the fees come off it.
 *
 * A swap that the arithmetic cannot price is refused with a {@link SwapRefusedError}. A swap that it can price
 * but a chain would not let through is priced and flagged in its {@link SwapQuote}.
 *
 * Every amount is a `bigint` that fits a signed 64-bit integer.
 */

/** The number of basis points in one whole. */
const BASIS_POINTS = FeeRates.BASIS_POINTS;

/** What an exact-input buy keeps after fees, and the fees it pays. */
interface Net {
  readonly netAmount: bigint;
  readonly lp: bigint;
  readonly protocol: bigint;
  readonly creator: bigint;
}

/**
 * A buy on a curve that fixes what it spends.
 *
 * @param virtualQuote the curve's virtual quote reserve
 * @param virtualToken the curve's virtual token reserve
 * @param realTokens the tokens the curve has left to sell
 * @param fees the fee rates
 * @param budget the quote to spend, fees included
 * @returns the quote, flagged if it takes more tokens than the curve has left
 */
export function curveBuyExactIn(
  virtualQuote: bigint,
  virtualToken: bigint,
  realTokens: bigint,
  fees: FeeRates,
  budget: bigint,
): SwapQuote {
  const net = netOfFees(budget, fees);
  const tokens = swapExactInput(net.netAmount - 1n, virtualQuote, virtualToken);
  if (tokens === 0n) {
    throw new SwapRefusedError("AMOUNT_TOO_SMALL", "the budget buys no token at the curve's price");
  }
  return new SwapQuote({
    side: "buy",
    quoteAmount: budget,
    baseAmount: tokens,
    quoteBeforeFees: net.netAmount,
    lpFee: net.lp,
    protocolFee: net.protocol,
    creatorFee: net.creator,
    exceedsVault: false,
    vault: 0n,
    crossesCurveEnd: tokens > realTokens,
  });
}

/**
 * A buy on a curve that fixes the tokens it gets.
 *
 * @param virtualQuote the curve's virtual quote reserve
 * @param virtualToken the curve's virtual token reserve
 * @param realTokens the tokens the curve has left to sell
 * @param fees the fee rates; the curve charges no liquidity providers' share here
 * @param tokens the tokens to receive
 * @returns the quote, flagged if it takes more tokens than the curve has left
 */
export function curveBuyExactOut(
  virtualQuote: bigint,
  virtualToken: bigint,
  realTokens: bigint,
  fees: FeeRates,
  tokens: bigint,
): SwapQuote {
  if (tokens >= virtualToken) {
    throw new SwapRefusedError("INSUFFICIENT_LIQUIDITY", "the curve cannot sell that many tokens");
  }
  const cost = toLong((tokens * virtualQuote) / (virtualToken - tokens) + 1n);
  const protocol = fee(cost, fees.protocolBps);
  const creator = fee(cost, fees.creatorBps);
  return new SwapQuote({
    side: "buy",
    quoteAmount: addExact(cost, addExact(protocol, creator)),
    baseAmount: tokens,
    quoteBeforeFees: cost,
    lpFee: 0n,
    protocolFee: protocol,
    creatorFee: creator,
    exceedsVault: false,
    vault: 0n,
    crossesCurveEnd: tokens > realTokens,
  });
}

/**
 * A sell on a curve.
 *
 * @param virtualQuote the curve's virtual quote reserve
 * @param virtualToken the curve's virtual token reserve
 * @param realQuote the quote the curve really holds
 * @param fees the fee rates; the curve charges no liquidity providers' share here
 * @param tokens the tokens to sell
 * @returns the quote, flagged if it asks for more quote than the curve holds
 */
export function curveSell(
  virtualQuote: bigint,
  virtualToken: bigint,
  realQuote: bigint,
  fees: FeeRates,
  tokens: bigint,
): SwapQuote {
  const gross = toLong((tokens * virtualQuote) / (virtualToken + tokens));
  const protocol = fee(gross, fees.protocolBps);
  const creator = fee(gross, fees.creatorBps);
  const total = addExact(protocol, creator);
  if (gross <= total) {
    throw new SwapRefusedError("AMOUNT_TOO_SMALL", "the tokens fetch no more than the fees");
  }
  return new SwapQuote({
    side: "sell",
    quoteAmount: gross - total,
    baseAmount: tokens,
    quoteBeforeFees: gross,
    lpFee: 0n,
    protocolFee: protocol,
    creatorFee: creator,
    exceedsVault: gross > realQuote,
    vault: realQuote,
    crossesCurveEnd: false,
  });
}

/**
 * A buy in a pool that fixes what it spends.
 *
 * @param quoteReserve the pool's effective quote reserve
 * @param baseReserve the pool's token reserve
 * @param fees the fee rates
 * @param budget the quote to spend, fees included
 * @returns the quote
 */
export function poolBuyExactIn(quoteReserve: bigint, baseReserve: bigint, fees: FeeRates, budget: bigint): SwapQuote {
  const net = netOfFees(budget, fees);
  const tokens = swapExactInput(net.netAmount - 1n, quoteReserve, baseReserve);
  if (tokens === 0n) {
    throw new SwapRefusedError("AMOUNT_TOO_SMALL", "the budget buys no token at the pool's price");
  }
  return new SwapQuote({
    side: "buy",
    quoteAmount: budget,
    baseAmount: tokens,
    quoteBeforeFees: net.netAmount,
    lpFee: net.lp,
    protocolFee: net.protocol,
    creatorFee: net.creator,
    exceedsVault: false,
    vault: 0n,
    crossesCurveEnd: false,
  });
}

/**
 * A buy in a pool that fixes the tokens it gets.
 *
 * @param quoteReserve the pool's effective quote reserve
 * @param baseReserve the pool's token reserve
 * @param fees the fee rates
 * @param tokens the tokens to receive
 * @returns the quote
 */
export function poolBuyExactOut(quoteReserve: bigint, baseReserve: bigint, fees: FeeRates, tokens: bigint): SwapQuote {
  if (tokens >= baseReserve) {
    throw new SwapRefusedError("INSUFFICIENT_LIQUIDITY", "the pool does not hold that many tokens");
  }
  const raw = toLong(ceilDiv(quoteReserve * tokens, baseReserve - tokens));
  const lp = fee(raw, fees.lpBps);
  const protocol = fee(raw, fees.protocolBps);
  const creator = fee(raw, fees.creatorBps);
  return new SwapQuote({
    side: "buy",
    quoteAmount: addExact(raw, addExact(lp, addExact(protocol, creator))),
    baseAmount: tokens,
    quoteBeforeFees: raw,
    lpFee: lp,
    protocolFee: protocol,
    creatorFee: creator,
    exceedsVault: false,
    vault: 0n,
    crossesCurveEnd: false,
  });
}

/**
 * A sell in a pool. The pool pays the seller out of what it really holds, and the program refuses a sell that
 * asks for more than that holds once the liquidity providers' share, which stays in the pool, is left out.
 *
 * @param quoteReserve the pool's effective quote reserve
 * @param baseReserve the pool's token reserve
 * @param realQuote the quote the pool really holds
 * @param fees the fee rates
 * @param tokens the tokens to sell
 * @returns the quote, flagged if it asks for more than the pool holds
 */
export function poolSell(
  quoteReserve: bigint,
  baseReserve: bigint,
  realQuote: bigint,
  fees: FeeRates,
  tokens: bigint,
): SwapQuote {
  const raw = toLong((quoteReserve * tokens) / (baseReserve + tokens));
  const lp = fee(raw, fees.lpBps);
  const protocol = fee(raw, fees.protocolBps);
  const creator = fee(raw, fees.creatorBps);
  const total = addExact(lp, addExact(protocol, creator));
  if (raw <= total) {
    throw new SwapRefusedError("AMOUNT_TOO_SMALL", "the tokens fetch no more than the fees");
  }
  return new SwapQuote({
    side: "sell",
    quoteAmount: raw - total,
    baseAmount: tokens,
    quoteBeforeFees: raw,
    lpFee: lp,
    protocolFee: protocol,
    creatorFee: creator,
    exceedsVault: realQuote < raw - lp,
    vault: realQuote,
    crossesCurveEnd: false,
  });
}

/** `floor(amount * out / (in + amount))`. */
export function swapExactInput(amount: bigint, inReserve: bigint, outReserve: bigint): bigint {
  return toLong((amount * outReserve) / (inReserve + amount));
}

/** `ceil(amount * bps / 10,000)`. */
export function fee(amount: bigint, basisPoints: bigint): bigint {
  return toLong(ceilDiv(amount * basisPoints, BASIS_POINTS));
}

function netOfFees(budget: bigint, fees: FeeRates): Net {
  const total = fees.lpBps + fees.protocolBps + fees.creatorBps;
  let net = toLong((budget * BASIS_POINTS) / (BASIS_POINTS + total));
  const lp = fee(net, fees.lpBps);
  const protocol = fee(net, fees.protocolBps);
  const creator = fee(net, fees.creatorBps);
  const cost = addExact(net, addExact(lp, addExact(protocol, creator)));
  if (cost > budget) {
    net -= cost - budget;
  }
  // One lamport of the net amount stays out of the swap, so a net of 1 swaps nothing.
  if (net < 2n) {
    throw new SwapRefusedError("AMOUNT_TOO_SMALL", "the budget does not cover the fees and a swap");
  }
  return { netAmount: net, lp, protocol, creator };
}

/** The quotient rounded up, for a dividend that is not negative and a divisor above 0. */
function ceilDiv(numerator: bigint, denominator: bigint): bigint {
  const quotient = numerator / denominator;
  return numerator % denominator === 0n ? quotient : quotient + 1n;
}

/** Brings a big integer back to 64 bits, or refuses. */
export function toLong(value: bigint): bigint {
  if (!fitsInt64(value)) {
    throw new SwapRefusedError("OUT_OF_RANGE", "an amount in the calculation does not fit 64 bits");
  }
  return value;
}

/** The sum of two 64-bit amounts, or a refusal if it does not fit 64 bits. */
function addExact(a: bigint, b: bigint): bigint {
  return toLong(a + b);
}
