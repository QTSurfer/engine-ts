/**
 * Amounts the backtest holds as floats, brought to the integer units a swap takes.
 */

/**
 * An amount in raw units of `decimals`, rounded down. A float that lands a few units in the last
 * place away from a whole raw unit is that unit: the difference is the float's, not the amount's.
 */
export function rawUnits(amount: number, decimals: number): bigint {
  const scaled = amount * 10 ** decimals;
  const nearest = Math.round(scaled);
  return BigInt(Math.abs(scaled - nearest) <= Math.abs(scaled) * 4 * Number.EPSILON ? nearest : Math.floor(scaled));
}

/** Raw units written with all of their decimals, `206534457` of 9 as `0.206534457`. */
export function fixedPoint(raw: bigint, decimals: number): string {
  if (decimals === 0) return raw.toString();
  const digits = raw.toString().padStart(decimals + 1, "0");
  return `${digits.slice(0, -decimals)}.${digits.slice(-decimals)}`;
}
