import { parseDecimal, scaleByPowerOfTen, signum, toNumber, truncate } from "./Decimal";
import type { Decimal, DecimalInput } from "./Decimal";
import { SwapQuote } from "./SwapQuote";
import { toLong } from "./SwapMath";
import { SwapRefusedError } from "./SwapRefusedError";

/**
 * The conversions between what the engine says and what the chain holds: prices in quote per whole token, amounts
 * in whole units, and the reserves of a constant-product pool that has a given price.
 *
 * The engine's price is quote per whole token, SOL per token. A pool's reserves are integers of the smallest
 * units, lamports and raw token units, so its price is lamports per raw unit: the engine's price times
 * `10^(9 - decimals)`.
 *
 * An amount in whole units is a decimal string and a price is a decimal string or a number (read through
 * `String(price)`), so nothing passes through a float on the way to an integer.
 */

/** The reserves of a pool: the quote in lamports and the base in raw token units. */
export interface Reserves {
  readonly quote: bigint;
  readonly base: bigint;
}

/**
 * Checks the decimals of a token: a whole number from 0 to 9.
 *
 * @throws RangeError if they are not
 */
export function requireDecimals(baseDecimals: number): void {
  if (!Number.isInteger(baseDecimals) || baseDecimals < 0 || baseDecimals > 9) {
    throw new RangeError(`baseDecimals: from 0 to 9, was ${baseDecimals}`);
  }
}

/**
 * A price in lamports per raw token unit.
 *
 * @param price the engine's price, in quote per whole token
 * @param baseDecimals the token's decimals
 * @returns the price in the pool's own units
 */
export function rawPrice(price: Decimal, baseDecimals: number): Decimal {
  return scaleByPowerOfTen(price, SwapQuote.QUOTE_DECIMALS - baseDecimals);
}

/**
 * A whole-unit amount of the token in raw units, rounded down.
 *
 * @param units the amount in whole tokens, as decimal text
 * @param baseDecimals the token's decimals
 * @returns the raw units
 */
export function baseRaw(units: string, baseDecimals: number): bigint {
  return truncate(scaleByPowerOfTen(parseDecimal(units), baseDecimals));
}

/**
 * A whole-unit amount of the quote asset in lamports, rounded down.
 *
 * @param units the amount in whole quote units, as decimal text
 * @returns the lamports
 */
export function quoteRaw(units: string): bigint {
  return truncate(scaleByPowerOfTen(parseDecimal(units), SwapQuote.QUOTE_DECIMALS));
}

/**
 * The reserves of a constant-product pool whose product is `k` when its price is `rawPrice`: quote
 * `sqrt(k * price)` and base `sqrt(k / price)`, each rounded to the nearest unit, halves up.
 *
 * The square roots are exact. With the price as the fraction `n / d` of two integers, the nearest integer to
 * `sqrt(x)`, halves up, is `floor((floor(2 * sqrt(x)) + 1) / 2)`, and `floor(2 * sqrt(x))` is the integer square
 * root of `floor(4 * x)`. The Java engine takes the roots to 60 significant digits and then rounds; the two
 * differ only when the true root is within about `1e-60` (relative) of a half-integer, where the 60-digit root
 * may land on the half and round up while the true root is just below it.
 *
 * @param k the product, in lamports times raw token units
 * @param rawPrice the price in lamports per raw token unit, above 0
 * @returns the quote reserve in lamports and the base reserve in raw token units
 * @throws SwapRefusedError if a reserve rounds to nothing or does not fit 64 bits
 */
export function reservesAt(k: bigint, rawPrice: Decimal): Reserves {
  const numerator = rawPrice.scale >= 0 ? rawPrice.unscaled : rawPrice.unscaled * 10n ** BigInt(-rawPrice.scale);
  const denominator = rawPrice.scale >= 0 ? 10n ** BigInt(rawPrice.scale) : 1n;
  const quote = nearest(nearestRoot(k * numerator, denominator));
  const base = nearest(nearestRoot(k * denominator, numerator));
  return { quote, base };
}

/** The integer nearest to `sqrt(numerator / denominator)`, halves up. */
function nearestRoot(numerator: bigint, denominator: bigint): bigint {
  return (integerSquareRoot((4n * numerator) / denominator) + 1n) / 2n;
}

/** The largest integer whose square is at most `value`, for a `value` that is not negative. */
export function integerSquareRoot(value: bigint): bigint {
  if (value < 2n) {
    return value;
  }
  // Newton's method from a start at or above the root: the estimates fall until they reach the root.
  let estimate = 1n << BigInt((value.toString(2).length + 1) >> 1);
  for (;;) {
    const next = (estimate + value / estimate) >> 1n;
    if (next >= estimate) {
      return estimate;
    }
    estimate = next;
  }
}

/** A reserve brought to a whole unit, which must fit 64 bits and be above 0. */
function nearest(rounded: bigint): bigint {
  if (rounded <= 0n) {
    throw new SwapRefusedError("OUT_OF_RANGE", "the price leaves a reserve of less than one unit");
  }
  return toLong(rounded);
}

/**
 * A constant of raw units, lamports times raw token units, in the whole units of the engine: quote times whole
 * tokens.
 *
 * @param rawConstant the product of the reserves, in lamports times raw token units
 * @param baseDecimals the token's decimals
 * @returns the constant in quote units times whole tokens, as the nearest `number`
 */
export function wholeConstant(rawConstant: bigint, baseDecimals: number): number {
  return toNumber({ unscaled: rawConstant, scale: SwapQuote.QUOTE_DECIMALS + baseDecimals });
}

/**
 * Checks that a price can be turned into a pool.
 *
 * @param price the price, in quote per whole token
 * @returns the price as an exact decimal
 * @throws RangeError if the price is absent, not a decimal number, or not above 0
 */
export function requirePrice(price: DecimalInput | null | undefined): Decimal {
  if (price === null || price === undefined) {
    throw new RangeError(`price: must be above 0, was ${price}`);
  }
  let parsed: Decimal;
  try {
    parsed = parseDecimal(price);
  } catch (error) {
    throw new RangeError(`price: must be above 0, was ${String(price)} (${(error as Error).message})`);
  }
  if (signum(parsed) <= 0) {
    throw new RangeError(`price: must be above 0, was ${String(price)}`);
  }
  return parsed;
}
