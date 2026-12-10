import { describe, expect, it } from "vitest";
import {
  compare,
  multiply,
  parseDecimal,
  ratio,
  scaleByPowerOfTen,
  signum,
  toBigIntExact,
  toNumber,
  toPlainString,
  truncate,
} from "../../../src/execution/emulator/amm/Decimal";

/** The exact decimals under the price and amount conversions. */

function plain(text: string | number): string {
  return toPlainString(parseDecimal(text));
}

describe("reading a decimal", () => {
  it("reads a sign, a fraction and an exponent", () => {
    expect(parseDecimal("1e-7")).toEqual({ unscaled: 1n, scale: 7 });
    expect(parseDecimal("1E3")).toEqual({ unscaled: 1n, scale: -3 });
    expect(parseDecimal("+5")).toEqual({ unscaled: 5n, scale: 0 });
    expect(parseDecimal(".5")).toEqual({ unscaled: 5n, scale: 1 });
    expect(parseDecimal("5.")).toEqual({ unscaled: 5n, scale: 0 });
    expect(parseDecimal("-0.25")).toEqual({ unscaled: -25n, scale: 2 });
    expect(parseDecimal("1.50e+2")).toEqual({ unscaled: 150n, scale: 0 });
    expect(parseDecimal("0042")).toEqual({ unscaled: 42n, scale: 0 });
  });

  it("reads a number through its shortest decimal form", () => {
    expect(plain(1e-7)).toBe("0.0000001");
    expect(plain(0.1)).toBe("0.1");
    expect(plain(1e21)).toBe("1000000000000000000000");
    expect(plain(1.5e-10)).toBe("0.00000000015");
    expect(plain(-2.5)).toBe("-2.5");
    expect(plain(17_584_505_288.4795)).toBe("17584505288.4795");
    expect(plain(0)).toBe("0");
  });

  it("refuses what is not a decimal", () => {
    for (const text of ["", ".", "e5", "1e", "abc", "1,5", " 1", "1 ", "0x10", "1e+", "--1", "Infinity"]) {
      expect(() => parseDecimal(text), `"${text}"`).toThrow(RangeError);
    }
    expect(() => parseDecimal(Number.NaN)).toThrow(RangeError);
    expect(() => parseDecimal(Number.POSITIVE_INFINITY)).toThrow(RangeError);
    expect(() => parseDecimal(null as unknown as string)).toThrow(TypeError);
    expect(() => parseDecimal(1n as unknown as string)).toThrow(TypeError);
  });

  it("refuses an exponent that would only make a huge integer", () => {
    expect(() => parseDecimal("1e1000000000")).toThrow(RangeError);
    expect(() => parseDecimal("1e-1000000000")).toThrow(RangeError);
    expect(parseDecimal("1e10000").scale).toBe(-10_000);
  });
});

describe("working on decimals", () => {
  it("scales by a power of ten and multiplies without rounding", () => {
    expect(toPlainString(scaleByPowerOfTen(parseDecimal("1.25"), 3))).toBe("1250");
    expect(toPlainString(scaleByPowerOfTen(parseDecimal("1.25"), -3))).toBe("0.00125");
    expect(toPlainString(multiply(parseDecimal("0.99"), parseDecimal("4.1088017e-7")))).toBe("0.0000004067713683");
  });

  it("cuts toward zero", () => {
    expect(truncate(parseDecimal("2.7"))).toBe(2n);
    expect(truncate(parseDecimal("-2.7"))).toBe(-2n);
    expect(truncate(parseDecimal("1e3"))).toBe(1000n);
    expect(truncate(parseDecimal("0.999999999"))).toBe(0n);
    expect(truncate(parseDecimal("12345.6789e-2"))).toBe(123n);
  });

  it("gives a whole number as an integer and refuses a fraction", () => {
    expect(toBigIntExact(parseDecimal("1.50e2"))).toBe(150n);
    expect(toBigIntExact(parseDecimal("17584505288.4795e4"))).toBe(175_845_052_884_795n);
    expect(() => toBigIntExact(parseDecimal("1.5"))).toThrow(RangeError);
  });

  it("compares by value whatever the scale", () => {
    expect(compare(parseDecimal("1.50"), parseDecimal("1.5"))).toBe(0);
    expect(compare(parseDecimal("1e-7"), parseDecimal("0.0000001"))).toBe(0);
    expect(compare(parseDecimal("420"), parseDecimal("419.999999999"))).toBe(1);
    expect(compare(parseDecimal("-1"), parseDecimal("0"))).toBe(-1);
    expect(compare(parseDecimal("1e3"), parseDecimal("999.9"))).toBe(1);
  });

  it("knows its sign", () => {
    expect(signum(parseDecimal("-0.001"))).toBe(-1);
    expect(signum(parseDecimal("0.000"))).toBe(0);
    expect(signum(parseDecimal("-0"))).toBe(0);
    expect(signum(parseDecimal("1e-30"))).toBe(1);
  });

  it("writes plain digits with no trailing zeros after the point", () => {
    expect(plain("420.00")).toBe("420");
    expect(plain("1E3")).toBe("1000");
    expect(plain("0.50")).toBe("0.5");
    expect(plain("-0.05")).toBe("-0.05");
    expect(plain("0.0")).toBe("0");
    expect(plain("100")).toBe("100");
    expect(plain("1.5e-7")).toBe("0.00000015");
  });

  it("gives the nearest number, which is the correctly rounded one", () => {
    expect(toNumber(parseDecimal("17584505288.4795"))).toBe(17_584_505_288.4795);
    expect(toNumber(parseDecimal("32190000000000000000000000e-15"))).toBe(32_190_000_000);
    expect(toNumber(parseDecimal("1e-7"))).toBe(1e-7);
    expect(toNumber(parseDecimal("-0.1"))).toBe(-0.1);
  });
});

describe("a quotient to 34 digits, half to even", () => {
  it("is exact when the quotient has fewer digits", () => {
    expect(toPlainString(ratio(1n, 8n))).toBe("0.125");
    expect(toPlainString(ratio(10n, 8_000_000n))).toBe("0.00000125");
    expect(toPlainString(ratio(6n, 3n))).toBe("2");
    expect(toPlainString(ratio(0n, 7n))).toBe("0");
  });

  it("rounds to the digits asked for", () => {
    expect(toPlainString(ratio(1n, 3n))).toBe("0.3333333333333333333333333333333333");
    expect(toPlainString(ratio(2n, 3n))).toBe("0.6666666666666666666666666666666667");
    expect(toPlainString(ratio(1n, 7n))).toBe("0.1428571428571428571428571428571429");
    expect(toPlainString(ratio(1n, 3n, 5))).toBe("0.33333");
    expect(toPlainString(ratio(200_000n, 3n, 5))).toBe("66667");
  });

  it("takes a tie to the even digit", () => {
    expect(toPlainString(ratio(25n, 10n, 1))).toBe("2");
    expect(toPlainString(ratio(35n, 10n, 1))).toBe("4");
    expect(toPlainString(ratio(125n, 1000n, 2))).toBe("0.12");
    expect(toPlainString(ratio(135n, 1000n, 2))).toBe("0.14");
    expect(toPlainString(ratio(1251n, 10_000n, 2))).toBe("0.13");
  });

  it("carries into a new digit", () => {
    expect(toPlainString(ratio(9_999n, 1_000n, 3))).toBe("10");
    expect(toPlainString(ratio(999_999n, 1_000_000n, 3))).toBe("1");
  });

  it("keeps the sign and refuses to divide by zero", () => {
    expect(toPlainString(ratio(-1n, 8n))).toBe("-0.125");
    expect(toPlainString(ratio(1n, -8n))).toBe("-0.125");
    expect(toPlainString(ratio(-1n, -8n))).toBe("0.125");
    expect(() => ratio(1n, 0n)).toThrow(RangeError);
  });

  it("is the quotient an arbitrary-precision decimal library gives", () => {
    const vectors: [bigint, bigint, string][] = [
      [501697044731689n, 1000n, "501697044731.689"],
      [3221998127404095055644467917443005732837075n, 15334077n, "210120121830880010296313753833569900"],
      [5429582499522357607029n, 125n, "43436659996178860856.232"],
      [12989798283890262588259453932636922198n, 15661545564449380189449100382502913n, "829.4071763502193412397717144444144"],
      [60176416974n, 95116535653053797n, "0.0000006326598899007313154408480226340191"],
      [7n, 6517680662581521409585101420319n, "0.000000000000000000000000000001074001682866653620576327112691737"],
    ];
    for (const [numerator, denominator, expected] of vectors) {
      expect(toPlainString(ratio(numerator, denominator)), `${numerator} / ${denominator}`).toBe(expected);
    }
  });
});
