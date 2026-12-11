/**
 * The text form of a fee table, `fromMarketCap:bps,fromMarketCap:bps`, as a `tiers` parameter of an
 * emulator takes it: ascending, the first tier from 0.
 */
import { compare, parseDecimal, signum, toPlainString, type Decimal } from "./amm/Decimal";
import { EmulatorSpecError } from "./EmulatorSpec";

/** The highest fee a tier takes, in basis points. */
const MAX_TIER_BPS = 10_000;

/** One tier of a fee table: from what market cap it applies, as plain digits, and its fee. */
export interface EmulatorTier {
  readonly from: string;
  readonly bps: bigint;
}

/**
 * Reads a fee table.
 *
 * @param parameter the name of the parameter, for the message of a refusal
 * @param text the table
 * @throws EmulatorSpecError if the text is not a table
 */
export function parseTiers(parameter: string, text: string): EmulatorTier[] {
  const refuse = (message: string) => new EmulatorSpecError(`parameter "${parameter}": ${message}`);
  if (text.trim() === "") {
    throw refuse("needs at least one tier, written fromMarketCap:bps");
  }
  const tiers: EmulatorTier[] = [];
  let previous: Decimal | undefined;
  for (const entry of text.split(",")) {
    const written = entry.trim();
    if (written === "") {
      throw refuse("has an empty tier, write each as fromMarketCap:bps");
    }
    const parts = written.split(":");
    if (parts.length !== 2) {
      throw refuse(`tier "${written}" is not written fromMarketCap:bps`);
    }
    const [startText, feeText] = parts.map((part) => part.trim()) as [string, string];
    let from: Decimal;
    try {
      from = parseDecimal(startText);
    } catch {
      throw refuse(`tier "${written}": the market cap "${startText}" is not a number`);
    }
    if (signum(from) < 0) {
      throw refuse(`tier "${written}": the market cap is below 0`);
    }
    if (!/^[+-]?\d+$/.test(feeText)) {
      throw refuse(`tier "${written}": the fee "${feeText}" is not a whole number of bps`);
    }
    const bps = Number(feeText);
    if (bps < 0 || bps > MAX_TIER_BPS) {
      throw refuse(`tier "${written}": the fee ${bps} bps is outside 0 to ${MAX_TIER_BPS}`);
    }
    if (previous === undefined && signum(from) !== 0) {
      throw refuse(`the first tier must start at 0, it starts at ${toPlainString(from)}`);
    }
    if (previous !== undefined && compare(from, previous) <= 0) {
      throw refuse(`the tiers must ascend strictly, but ${toPlainString(from)} follows ${toPlainString(previous)}`);
    }
    previous = from;
    tiers.push({ from: toPlainString(from), bps: BigInt(bps) });
  }
  return tiers;
}

/** A table in its one spelling: starts as plain digits with no trailing zeros, no spaces. */
export function formatTiers(tiers: readonly EmulatorTier[]): string {
  return tiers.map((tier) => `${tier.from}:${tier.bps}`).join(",");
}
