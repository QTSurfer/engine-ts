import { describe, expect, it } from "vitest";
import { FeeRates, FeeTable, PumpSwapPool, SwapRules } from "../../../src/execution/emulator/amm";
import type { PoolState } from "../../../src/execution/emulator/amm";
import { ratio, scaleByPowerOfTen, parseDecimal, toBigIntExact, toPlainString } from "../../../src/execution/emulator/amm/Decimal";
import { expectWithin } from "./assertions";
import { DEFAULT_POOL_K, DEFAULT_TOTAL_SUPPLY, DEFAULT_VIRTUAL_QUOTE } from "./pump-swap-defaults";

/**
 * A PumpSwap pool rebuilt from a price: the effective quote is the real vault plus a virtual amount, their product
 * with the token vault is the pool's constant, and a sell is limited by the real vault.
 */

const K = DEFAULT_POOL_K;
const V = DEFAULT_VIRTUAL_QUOTE;
const SUPPLY = DEFAULT_TOTAL_SUPPLY;
const POOL = new PumpSwapPool(6, K, V, SUPPLY, FeeTable.pumpSwapDefault());

describe("a PumpSwap pool rebuilt from a price", () => {
  it("at the handover price the pool is what the curve handed over", () => {
    // 84.990359055 SOL of effective quote over 206.9 million tokens.
    const handover = toPlainString(ratio(84_990_359_055n, 206_900_000n * 1_000_000_000n));

    const state = POOL.stateAt(handover);

    expect(state.rules).toBe(SwapRules.POOL);
    expectWithin(state.quoteReserve, 84_990_359_055n, 2n);
    expectWithin(state.baseReserve, 206_900_000_000_000n, 2n);
    // The real vault holds the effective quote less the virtual 17.58 SOL: the 67.4 SOL read on the chain.
    expect(state.realQuote).toBe(state.quoteReserve - 17_584_505_288n);
    expectWithin(state.realQuote, 67_405_853_767n, 2n);
  });

  it("the effective quote and the token vault keep the constant", () => {
    const k = toBigIntExact(scaleByPowerOfTen(parseDecimal(K), 6 + 9));

    for (const text of ["2e-8", "4e-7", "1e-6", "5e-5"]) {
      const state = POOL.stateAt(text);
      const product = state.quoteReserve * state.baseReserve;

      // the product is within 1e-6 of k
      const distance = product > k ? product - k : k - product;
      expect(distance * 1_000_000n <= k, `k at ${text}`).toBe(true);
    }
  });

  it("a drained pool holds about one SOL while its price stays at the virtual quote over the tokens", () => {
    // Two drained pools read on the chain quoted 1.9e-8 SOL per token while holding 0.8 to 1.1 SOL.
    const drained = POOL.stateAt("1.9429653e-8");

    expect(drained.realQuote).toBeGreaterThanOrEqual(800_000_000n);
    expect(drained.realQuote).toBeLessThanOrEqual(1_100_000_000n);
    expect(drained.quoteReserve).toBeGreaterThan(17_000_000_000n);
    // A pool rebuilt on the price alone, with no virtual amount, would hold 17 times as much.
    const noVirtual = new PumpSwapPool(6, K, "0", SUPPLY, FeeTable.pumpSwapDefault());
    expect(noVirtual.stateAt("1.9429653e-8").realQuote).toBeGreaterThan(17n * drained.realQuote);
  });

  it("a sell of a tenth of the tokens from a drained pool is flagged", () => {
    const drained = POOL.stateAt("1.9429653e-8");

    const small = drained.sell(1_000_000_000n);
    const large = drained.sell(drained.baseReserve / 10n);

    expect(small.exceedsVault).toBe(false);
    expect(large.exceedsVault).toBe(true);
    expect(large.vault).toBe(drained.realQuote);
    // The quote is still worked out: the model reports, the order flow decides.
    expect(large.quoteAmount).toBeGreaterThan(drained.realQuote);
  });

  it("below the price where the effective quote is the virtual quote the vault is empty", () => {
    const empty = POOL.stateAt("1e-8");

    expect(empty.realQuote).toBe(0n);
    expect(empty.sell(1_000_000_000n).exceedsVault).toBe(true);
    expect(empty.buyExactIn(100_000_000n).exceedsVault).toBe(false);
  });

  it("the fee tier follows the market cap of the rebuilt pool", () => {
    // The supply is a billion tokens, so a price of 1e-7 SOL is a market cap of 100 SOL.
    expect(POOL.stateAt("1e-7").fees).toEqual(new FeeRates(2n, 93n, 30n));
    expect(POOL.stateAt("5e-7").fees).toEqual(new FeeRates(20n, 5n, 95n));
    expect(POOL.stateAt("2e-6").fees).toEqual(new FeeRates(20n, 5n, 90n));
    expect(POOL.stateAt("1e-4").fees).toEqual(new FeeRates(20n, 5n, 5n));
  });

  it("a smaller supply moves the same price to a lower tier", () => {
    const small = new PumpSwapPool(6, K, V, "1000000", FeeTable.pumpSwapDefault());

    expect(POOL.stateAt("5e-7").fees.totalBps()).toBe(120n);
    expect(small.stateAt("5e-7").fees.totalBps()).toBe(125n);
  });

  it("the fee rate is the tier's total at the market cap of the price", () => {
    expect(POOL.feeRateAt("1e-7")).toBe(0.0125);
    expect(POOL.feeRateAt("5e-7")).toBe(0.012);
    expect(POOL.feeRateAt("2e-6")).toBe(0.0115);
    expect(POOL.feeRateAt(null)).toBe(0.0125);
    expect(POOL.feeRateAt(undefined)).toBe(0.0125);
    expect(POOL.feeRateAt("0")).toBe(0.0125);
    expect(POOL.feeRateAt(-1)).toBe(0.0125);
    expect(POOL.feeRateAt(5e-7)).toBe(0.012);
  });

  it("a custom virtual quote moves what the vault holds", () => {
    const none = new PumpSwapPool(6, K, "0", SUPPLY, FeeTable.pumpSwapDefault());
    const ten = new PumpSwapPool(6, K, "10", SUPPLY, FeeTable.pumpSwapDefault());
    const at = "4e-7";

    expect(none.stateAt(at).realQuote).toBe(none.stateAt(at).quoteReserve);
    expect(ten.stateAt(at).realQuote).toBe(ten.stateAt(at).quoteReserve - 10_000_000_000n);
  });

  it("the parameters are checked", () => {
    const table = FeeTable.pumpSwapDefault();

    expect(() => new PumpSwapPool(10, K, V, SUPPLY, table)).toThrow(RangeError);
    expect(() => new PumpSwapPool(6, "0", V, SUPPLY, table)).toThrow(/poolK/);
    expect(() => new PumpSwapPool(6, "0", V, SUPPLY, table)).toThrow(RangeError);
    expect(() => new PumpSwapPool(6, K, "-1", SUPPLY, table)).toThrow(/virtualQuote/);
    expect(() => new PumpSwapPool(6, K, "-1", SUPPLY, table)).toThrow(RangeError);
    expect(() => new PumpSwapPool(6, K, V, "0", table)).toThrow(/totalSupply/);
    expect(() => new PumpSwapPool(6, K, V, "0", table)).toThrow(RangeError);
    expect(() => new PumpSwapPool(6, K, V, SUPPLY, null as unknown as FeeTable)).toThrow(TypeError);
    expect(() => new PumpSwapPool(6, "1e-20", V, SUPPLY, table)).toThrow(/rounds to nothing/);
    expect(POOL.baseDecimals).toBe(6);
  });

  it("a sale is priced on the pool the price rebuilds because other sellers can drain its vault", () => {
    const rebuilt: PoolState = POOL.stateAt("2e-8");

    expect(POOL.stateForSale("2e-8", 1_000_000_000n)).toEqual(rebuilt);
  });

  it("the constant and the floor price are the pool's own", () => {
    // 17,584,505,288.4795 SOL times whole tokens.
    expect(POOL.constant).toBe(17_584_505_288.4795);
    // V^2 over the constant: the price at which the real vault is empty.
    expect(POOL.floorPrice).toBe((17.584505288 * 17.584505288) / 17_584_505_288.4795);
  });
});
