import type { AmmPool } from "./AmmPool";
import { multiply, parseDecimal, scaleByPowerOfTen, signum, toPlainString, truncate } from "./Decimal";
import type { Decimal, DecimalInput } from "./Decimal";
import type { FeeTable } from "./FeeTable";
import { FeeRates } from "./FeeRates";
import { longValueExact, max } from "./Int64";
import { PoolState } from "./PoolState";
import { SwapQuote } from "./SwapQuote";
import { SwapRules } from "./SwapRules";
import { baseRaw, quoteRaw, rawPrice, requireDecimals, requirePrice, reservesAt, wholeConstant } from "./Units";

/**
 * A PumpSwap pool, the market a pump.fun token moves to after its curve completes, rebuilt from a price.
 *
 * The pool prices on an effective quote, its real quote vault plus a virtual amount `V` the program keeps, against
 * the token vault: `effectiveQuote * baseVault = k`. A price fixes the state: `effectiveQuote = sqrt(k * price)`
 * and `baseVault = sqrt(k / price)`, with the price in lamports per raw token unit, and the real vault is
 * `effectiveQuote - V`, never below 0. A sell is limited by that real vault, so a pool that was drained keeps a
 * price (about `V / baseVault`) at which it holds almost nothing to pay out; the sell is flagged in its
 * {@link SwapQuote} when it asks for more.
 *
 * The model holds `k` and `V` as they were when the curve handed over; the growth of `k` from the liquidity
 * providers' fees (a percent or so) and the moves of `V` are ignored. The fee is the program's tiers by market cap,
 * the price times the total supply.
 */
export class PumpSwapPool implements AmmPool {
  readonly baseDecimals: number;
  readonly constant: number;
  readonly floorPrice: number;

  private readonly feeTable: FeeTable;
  private readonly k: bigint;
  private readonly virtualQuote: bigint;
  private readonly totalSupplyRaw: bigint;
  private readonly totalSupply: Decimal;

  /**
   * A pool of the given constant, virtual quote and fees.
   *
   * @param baseDecimals the token's decimals, from 0 to 9; pump.fun's are 6
   * @param poolK the product of the effective quote, in SOL, and the token vault, in whole tokens, as decimal text
   * @param virtualQuote the pool's virtual quote reserve `V`, in SOL, not negative, as decimal text
   * @param totalSupply the token's total supply, in whole tokens, as decimal text, for the market cap that picks
   *   the fee tier
   * @param feeTable the fee tiers
   * @throws TypeError if an argument is missing
   * @throws RangeError if the decimals are outside 0 to 9, the constant or the supply is not above 0, or the
   *   virtual quote is negative
   */
  constructor(baseDecimals: number, poolK: string, virtualQuote: string, totalSupply: string, feeTable: FeeTable) {
    requireDecimals(baseDecimals);
    const constant = parseDecimal(poolK);
    if (signum(constant) <= 0) {
      throw new RangeError(`poolK: must be above 0, was ${poolK}`);
    }
    if (signum(parseDecimal(virtualQuote)) < 0) {
      throw new RangeError(`virtualQuote: must not be negative, was ${virtualQuote}`);
    }
    const supply = parseDecimal(totalSupply);
    if (signum(supply) <= 0) {
      throw new RangeError(`totalSupply: must be above 0, was ${totalSupply}`);
    }
    if (feeTable === null || feeTable === undefined) {
      throw new TypeError("feeTable: must not be null");
    }
    this.baseDecimals = baseDecimals;
    this.feeTable = feeTable;
    this.k = truncate(scaleByPowerOfTen(constant, baseDecimals + SwapQuote.QUOTE_DECIMALS));
    if (this.k <= 0n) {
      throw new RangeError(`poolK: rounds to nothing in raw units, was ${poolK}`);
    }
    this.constant = wholeConstant(this.k, baseDecimals);
    this.virtualQuote = longValueExact(quoteRaw(virtualQuote));
    const virtualQuoteWhole = Number(this.virtualQuote) / 10 ** SwapQuote.QUOTE_DECIMALS;
    this.floorPrice = (virtualQuoteWhole * virtualQuoteWhole) / this.constant;
    this.totalSupply = supply;
    this.totalSupplyRaw = baseRaw(totalSupply, baseDecimals);
    Object.freeze(this);
  }

  stateAt(price: DecimalInput): PoolState {
    const reserves = reservesAt(this.k, rawPrice(requirePrice(price), this.baseDecimals));
    const effectiveQuote = reserves.quote;
    const baseVault = reserves.base;
    const marketCapLamports = (effectiveQuote * this.totalSupplyRaw) / baseVault;
    return new PoolState({
      rules: SwapRules.POOL,
      quoteReserve: effectiveQuote,
      baseReserve: baseVault,
      realQuote: max(0n, effectiveQuote - this.virtualQuote),
      realBase: baseVault,
      fees: this.feeTable.ratesAtLamports(marketCapLamports),
    });
  }

  stateForSale(price: DecimalInput, _rawTokens: bigint): PoolState {
    return this.stateAt(price);
  }

  feeRateAt(price: DecimalInput | null | undefined): number {
    const marketCap = this.marketCapOf(price);
    return Number(this.feeTable.ratesAt(marketCap).totalBps()) / Number(FeeRates.BASIS_POINTS);
  }

  /** The market cap of a price as plain decimal text, 0 for a price that is absent or not above 0. */
  private marketCapOf(price: DecimalInput | null | undefined): string {
    if (price === null || price === undefined) {
      return "0";
    }
    const parsed = parseDecimal(price);
    return signum(parsed) <= 0 ? "0" : toPlainString(multiply(parsed, this.totalSupply));
  }
}
