/**
 * The 64-bit signed integers of the chain, held as `bigint`. A reserve, an amount or a fee is one of them;
 * the products of two are not, and are brought back or refused (see `SwapMath`).
 */

/** The largest signed 64-bit integer. */
export const INT64_MAX = (1n << 63n) - 1n;

/** The smallest signed 64-bit integer. */
export const INT64_MIN = -(1n << 63n);

/** Whether the value fits a signed 64-bit integer: its two's-complement bit length is at most 63. */
export function fitsInt64(value: bigint): boolean {
  return value >= INT64_MIN && value <= INT64_MAX;
}

/**
 * Checks that a value is a `bigint` that fits a signed 64-bit integer.
 *
 * @param value the value
 * @param name what the value is, for the message
 * @returns the value
 * @throws TypeError if the value is not a `bigint`
 * @throws RangeError if it does not fit 64 bits
 */
export function requireInt64(value: unknown, name: string): bigint {
  if (typeof value !== "bigint") {
    throw new TypeError(`${name}: must be a bigint, was ${value === null ? "null" : typeof value}`);
  }
  if (!fitsInt64(value)) {
    throw new RangeError(`${name}: does not fit a signed 64-bit integer, was ${value}`);
  }
  return value;
}

/**
 * The sum of two 64-bit integers.
 *
 * @throws RangeError if the sum does not fit 64 bits
 */
export function addExact(a: bigint, b: bigint): bigint {
  const sum = a + b;
  if (!fitsInt64(sum)) {
    throw new RangeError("long overflow");
  }
  return sum;
}

/**
 * The value as a 64-bit integer, which it must already be.
 *
 * @throws RangeError if the value does not fit 64 bits
 */
export function longValueExact(value: bigint): bigint {
  if (!fitsInt64(value)) {
    throw new RangeError("BigInteger out of long range");
  }
  return value;
}

/** The larger of two integers. */
export function max(a: bigint, b: bigint): bigint {
  return a > b ? a : b;
}
