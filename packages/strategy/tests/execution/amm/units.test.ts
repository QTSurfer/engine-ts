import { describe, expect, it } from "vitest";
import { parseDecimal } from "../../../src/execution/emulator/amm/Decimal";
import {
  baseRaw,
  integerSquareRoot,
  quoteRaw,
  rawPrice,
  requireDecimals,
  requirePrice,
  reservesAt,
  wholeConstant,
} from "../../../src/execution/emulator/amm/Units";
import { refusalOf } from "./assertions";

/** The conversions between whole units and the chain's integers, and the exact rebuilding of reserves. */

function reserves(k: bigint, rawPriceText: string): [bigint, bigint] {
  const { quote, base } = reservesAt(k, parseDecimal(rawPriceText));
  return [quote, base];
}

describe("whole units to raw units", () => {
  it("converts exactly and rounds down", () => {
    expect(baseRaw("1073000000", 6)).toBe(1_073_000_000_000_000n);
    expect(baseRaw("793100000", 9)).toBe(793_100_000_000_000_000n);
    expect(baseRaw("1.9999999", 6)).toBe(1_999_999n);
    expect(baseRaw("0.0000009", 6)).toBe(0n);
    expect(quoteRaw("30")).toBe(30_000_000_000n);
    expect(quoteRaw("17.584505288")).toBe(17_584_505_288n);
    expect(quoteRaw("1e-10")).toBe(0n);
    expect(quoteRaw("0.0000000019")).toBe(1n);
    expect(quoteRaw("1e3")).toBe(1_000_000_000_000n);
  });

  it("is exact where a float is not", () => {
    // 17584505288.4795 * 10^15 is not a float.
    expect(baseRaw("17584505288.4795", 15)).toBe(17_584_505_288_479_500_000_000_000n);
    // 0.1 + 0.2 style values stay exact in decimal.
    expect(quoteRaw("0.3")).toBe(300_000_000n);
    expect(quoteRaw("1.005")).toBe(1_005_000_000n);
  });

  it("moves a price from quote per token to lamports per raw unit", () => {
    expect(rawPrice(parseDecimal("1e-7"), 6)).toEqual({ unscaled: 1n, scale: 4 });
    expect(rawPrice(parseDecimal("0.001"), 9)).toEqual({ unscaled: 1n, scale: 3 });
    expect(rawPrice(parseDecimal("0.001"), 0)).toEqual({ unscaled: 1n, scale: -6 });
  });

  it("writes the constant in whole units", () => {
    expect(wholeConstant(17_584_505_288_479_500_000_000_000n, 6)).toBe(17_584_505_288.4795);
    expect(wholeConstant(1_000_000_000_000_000_000_000_000n, 6)).toBe(1e9);
  });

  it("checks the decimals and the price", () => {
    expect(() => requireDecimals(0)).not.toThrow();
    expect(() => requireDecimals(9)).not.toThrow();
    expect(() => requireDecimals(10)).toThrow(RangeError);
    expect(() => requireDecimals(-1)).toThrow(RangeError);
    expect(() => requireDecimals(Number.NaN)).toThrow(RangeError);
    expect(() => requirePrice("0")).toThrow(RangeError);
    expect(() => requirePrice("-1e-7")).toThrow(RangeError);
    expect(() => requirePrice(undefined)).toThrow(RangeError);
    expect(() => requirePrice("1e-7")).not.toThrow();
  });
});

describe("the integer square root", () => {
  it("is the largest integer whose square is at most the value", () => {
    expect(integerSquareRoot(0n)).toBe(0n);
    expect(integerSquareRoot(1n)).toBe(1n);
    expect(integerSquareRoot(2n)).toBe(1n);
    expect(integerSquareRoot(3n)).toBe(1n);
    expect(integerSquareRoot(4n)).toBe(2n);
    expect(integerSquareRoot(99n)).toBe(9n);
    expect(integerSquareRoot(100n)).toBe(10n);
    const big = 10n ** 60n + 12345n;
    expect(integerSquareRoot(big * big)).toBe(big);
    expect(integerSquareRoot(big * big - 1n)).toBe(big - 1n);
    expect(integerSquareRoot(big * big + 2n * big)).toBe(big);
    expect(integerSquareRoot(big * big + 2n * big + 1n)).toBe(big + 1n);
  });

  it("holds for a spread of values", () => {
    let value = 7n;
    for (let i = 0; i < 300; i++) {
      value = (value * 6_364_136_223_846_793_005n + 1_442_695_040_888_963_407n) % (1n << 200n);
      const root = integerSquareRoot(value);
      expect(root * root <= value && value < (root + 1n) * (root + 1n)).toBe(true);
    }
  });
});

describe("the reserves a price implies", () => {
  it("are the exact roots when the product is a square", () => {
    expect(reserves(9n, "1")).toEqual([3n, 3n]);
    expect(reserves(36n, "1")).toEqual([6n, 6n]);
    // sqrt(36 * 4) = 12 and sqrt(36 / 4) = 3
    expect(reserves(36n, "4")).toEqual([12n, 3n]);
  });

  it("round to the nearest unit and a half goes up", () => {
    // sqrt(2) = 1.414 and sqrt(6) = 2.449 go down, sqrt(7) = 2.646 goes up
    expect(reserves(2n, "1")).toEqual([1n, 1n]);
    expect(reserves(6n, "1")).toEqual([2n, 2n]);
    expect(reserves(7n, "1")).toEqual([3n, 3n]);
    // k = 9 at a price of 1/4: the quote is sqrt(9 / 4) = 1.5, a half, which goes up to 2; the base is sqrt(36) = 6
    expect(reserves(9n, "0.25")).toEqual([2n, 6n]);
    // k = 9 at a price of 4: the quote is sqrt(36) = 6; the base is sqrt(9 / 4) = 1.5, which goes up to 2
    expect(reserves(9n, "4")).toEqual([6n, 2n]);
    // sqrt(0.25) = 0.5 goes up to 1, and sqrt(0.2499) = 0.4999 goes down to 0, which is refused
    expect(reserves(1n, "0.25")).toEqual([1n, 2n]);
    expect(refusalOf(() => reserves(2499n, "0.0001"))).toBe("OUT_OF_RANGE");
  });

  it("are the ones a 60-digit decimal square root gives", () => {
    // Values from an arbitrary-precision decimal library: sqrt to 60 significant digits, then half up.
    const cases: [bigint, string, bigint, bigint][] = [
      [32_190_000_000_000_000_000_000_000n, "7967758523e-15", 16_015_060_002n, 2_009_983_103_201_067n],
      [208_149_395_839_970_808_573_163_081_116n, "40339506729689540026e-22", 28_976_963_185_033n, 7_183_271_570_275_732n],
      [1_000_000_000n, "3072727624150280347e-18", 55_432n, 18_040n],
      [1_000_000_000_000_000_000_000_000n, "9e-1", 948_683_298_051n, 1_054_092_553_389n],
      [17_584_505_288_479_500_000_000_000n, "5286375280603737046e-21", 304_890_626_420n, 57_674_797_992_206n],
    ];
    for (const [k, price, quote, base] of cases) {
      expect(reserves(k, price), `k ${k} at ${price}`).toEqual([quote, base]);
    }
  });

  it("are refused when a reserve rounds to nothing or does not fit 64 bits", () => {
    const k = 32_190_000_000_000_000_000_000_000n;

    expect(refusalOf(() => reserves(k, "1e-30"))).toBe("OUT_OF_RANGE");
    expect(refusalOf(() => reserves(k, "1e30"))).toBe("OUT_OF_RANGE");
    expect(refusalOf(() => reserves(1n, "1e-10"))).toBe("OUT_OF_RANGE");
    // at the edge of 64 bits: sqrt(m^2 + m) is just under m + 1/2 and rounds down to the largest reserve m,
    // sqrt(m^2 + m + 1) is just over and rounds up to 2^63, which does not fit
    const m = (1n << 63n) - 1n;
    expect(reserves(m * m, "1")).toEqual([m, m]);
    expect(reserves(m * m + m, "1")).toEqual([m, m]);
    expect(refusalOf(() => reserves(m * m + m + 1n, "1"))).toBe("OUT_OF_RANGE");
  });
});
