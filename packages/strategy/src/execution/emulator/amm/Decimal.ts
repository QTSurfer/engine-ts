/**
 * Exact decimal numbers on top of `bigint`, for the few places where a price or an amount in whole units
 * meets the integer arithmetic of a pool: a decimal is read from text without going through a float,
 * scaled by a power of ten, cut to an integer, compared, and written back.
 *
 * Nothing in here is rounded unless it says so; {@link ratio} is the one operation that is, and it says how.
 */

/** A decimal number, exactly: `unscaled * 10^-scale`. */
export interface Decimal {
  readonly unscaled: bigint;
  readonly scale: number;
}

/**
 * A decimal given as text (`"0.00125"`, `"1e-7"`, `"-3"`) or as a JS number. A number is read through its
 * shortest decimal form, `String(value)`, so `1e-7` is exactly one ten-millionth and `0.1` is exactly one tenth.
 */
export type DecimalInput = string | number;

/**
 * The largest exponent a decimal may be written with. A reserve cannot be 10^10,000 times anything, and a
 * larger exponent in a spec would only make a very large integer to compute with.
 */
const MAX_EXPONENT = 10_000;

const DECIMAL_TEXT = /^([+-]?)(\d*)(?:\.(\d*))?(?:[eE]([+-]?\d+))?$/;

/**
 * Reads a decimal.
 *
 * @param value the number or the text: a sign, digits with an optional fraction, and an optional exponent
 * @throws TypeError if the value is neither a string nor a number
 * @throws RangeError if the text is not a decimal number, or its exponent is out of range
 */
export function parseDecimal(value: DecimalInput): Decimal {
  if (typeof value !== "string" && typeof value !== "number") {
    throw new TypeError(`a decimal must be a string or a number, was ${value === null ? "null" : typeof value}`);
  }
  const text = typeof value === "number" ? String(value) : value;
  const match = DECIMAL_TEXT.exec(text);
  const integer = match?.[2] ?? "";
  const fraction = match?.[3] ?? "";
  if (match === null || integer.length + fraction.length === 0) {
    throw new RangeError(`not a decimal number: "${text}"`);
  }
  const exponent = match[4] === undefined ? 0 : Number(match[4]);
  if (Math.abs(exponent) > MAX_EXPONENT) {
    throw new RangeError(`the exponent of a decimal must be within ${MAX_EXPONENT}, was "${text}"`);
  }
  const digits = BigInt(integer + fraction);
  return { unscaled: match[1] === "-" ? -digits : digits, scale: fraction.length - exponent };
}

/** The sign of a decimal: -1, 0 or 1. */
export function signum(value: Decimal): -1 | 0 | 1 {
  return value.unscaled > 0n ? 1 : value.unscaled < 0n ? -1 : 0;
}

/** The decimal times `10^power`; nothing is rounded. */
export function scaleByPowerOfTen(value: Decimal, power: number): Decimal {
  return { unscaled: value.unscaled, scale: value.scale - power };
}

/** The product of two decimals. */
export function multiply(a: Decimal, b: Decimal): Decimal {
  return { unscaled: a.unscaled * b.unscaled, scale: a.scale + b.scale };
}

/** Compares two decimals by value, whatever their scales: -1, 0 or 1. */
export function compare(a: Decimal, b: Decimal): -1 | 0 | 1 {
  let left = a.unscaled;
  let right = b.unscaled;
  if (a.scale < b.scale) {
    left *= 10n ** BigInt(b.scale - a.scale);
  } else if (a.scale > b.scale) {
    right *= 10n ** BigInt(a.scale - b.scale);
  }
  return left > right ? 1 : left < right ? -1 : 0;
}

/** The integer part of a decimal, cut toward zero. */
export function truncate(value: Decimal): bigint {
  return value.scale <= 0 ? value.unscaled * 10n ** BigInt(-value.scale) : value.unscaled / 10n ** BigInt(value.scale);
}

/**
 * A decimal that is a whole number, as an integer.
 *
 * @throws RangeError if the decimal has a fractional part
 */
export function toBigIntExact(value: Decimal): bigint {
  if (value.scale > 0 && value.unscaled % 10n ** BigInt(value.scale) !== 0n) {
    throw new RangeError("rounding necessary");
  }
  return truncate(value);
}

/**
 * The quotient of two integers rounded to `precision` significant digits, half to even: the rounding of
 * `BigDecimal.divide(divisor, MathContext.DECIMAL128)` when `precision` is 34. A quotient that has fewer
 * digits is exact.
 *
 * @param numerator the dividend
 * @param denominator the divisor, not 0
 * @param precision the significant digits to keep, at least 1
 * @throws RangeError if the divisor is 0
 */
export function ratio(numerator: bigint, denominator: bigint, precision = 34): Decimal {
  if (denominator === 0n) {
    throw new RangeError("division by zero");
  }
  if (numerator === 0n) {
    return { unscaled: 0n, scale: 0 };
  }
  const negative = (numerator < 0n) !== (denominator < 0n);
  const top = numerator < 0n ? -numerator : numerator;
  const bottom = denominator < 0n ? -denominator : denominator;

  // Scaled by 10^shift, the quotient has `precision` digits, or one more when it just reaches the next power.
  let shift = precision - (top.toString().length - bottom.toString().length);
  let divided = divide(top, bottom, shift);
  if (divided.quotient.toString().length > precision) {
    shift -= 1;
    divided = divide(top, bottom, shift);
  }
  let rounded = divided.quotient;
  const twice = divided.remainder * 2n;
  if (twice > divided.divisor || (twice === divided.divisor && rounded % 2n === 1n)) {
    rounded += 1n;
  }
  if (rounded.toString().length > precision) {
    rounded /= 10n;
    shift -= 1;
  }
  return { unscaled: negative ? -rounded : rounded, scale: shift };
}

/** Divides `top * 10^shift` by `bottom`: the integer quotient, the remainder, and the divisor the remainder is of. */
function divide(top: bigint, bottom: bigint, shift: number): { quotient: bigint; remainder: bigint; divisor: bigint } {
  const dividend = shift >= 0 ? top * 10n ** BigInt(shift) : top;
  const divisor = shift >= 0 ? bottom : bottom * 10n ** BigInt(-shift);
  return { quotient: dividend / divisor, remainder: dividend % divisor, divisor };
}

/**
 * The decimal as plain digits: no exponent, and no trailing zeros after the point. Two decimals that are equal
 * by value write the same.
 */
export function toPlainString(value: Decimal): string {
  let unscaled = value.unscaled;
  let scale = value.scale;
  if (unscaled === 0n) {
    return "0";
  }
  while (unscaled % 10n === 0n && scale > 0) {
    unscaled /= 10n;
    scale -= 1;
  }
  const sign = unscaled < 0n ? "-" : "";
  const digits = (unscaled < 0n ? -unscaled : unscaled).toString();
  if (scale <= 0) {
    return sign + digits + "0".repeat(-scale);
  }
  const padded = digits.padStart(scale + 1, "0");
  return `${sign}${padded.slice(0, padded.length - scale)}.${padded.slice(padded.length - scale)}`;
}

/** The decimal as the nearest `number`, ties to even: `BigDecimal.doubleValue()`. */
export function toNumber(value: Decimal): number {
  return Number(`${value.unscaled}e${-value.scale}`);
}
