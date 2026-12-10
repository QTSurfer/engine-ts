import { describe, expect, it } from "vitest";
import { FeeRates, FeeTable } from "../../../src/execution/emulator/amm";
import type { FeeTier } from "../../../src/execution/emulator/amm";
import { rows } from "./csv-resource";

/**
 * The fee table by market cap: the program's 25 tiers as read from its fee schedule, the boundaries between tiers,
 * and a client's own table, which keeps the program's shares where it matches the program's tiers.
 */

const DEFAULT = FeeTable.pumpSwapDefault();
const SCHEDULE = rows("real-swaps/fee-schedule.csv");

function rates(lp: bigint, protocol: bigint, creator: bigint): FeeRates {
  return new FeeRates(lp, protocol, creator);
}

/** The tiers of a table written `fromMarketCap:bps,...`; the tables of these tests are well formed. */
function parseTiers(text: string): FeeTier[] {
  return text.split(",").map((entry) => {
    const [from, bps] = entry.split(":");
    return { from: from.trim(), bps: BigInt(bps.trim()) };
  });
}

describe("the program's table", () => {
  it("the default is the twenty-five tiers of the fee schedule read from the chain", () => {
    expect(SCHEDULE).toHaveLength(25);

    for (const tier of SCHEDULE) {
      const from = BigInt(tier.fromLamports);
      const expected = rates(BigInt(tier.lpBps), BigInt(tier.protocolBps), BigInt(tier.creatorBps));

      expect(DEFAULT.ratesAtLamports(from), `from ${from} lamports`).toEqual(expected);
    }
  });

  it("each tier starts exactly where the schedule says it does", () => {
    for (let i = 1; i < SCHEDULE.length; i++) {
      const from = BigInt(SCHEDULE[i].fromLamports);
      const here = DEFAULT.ratesAtLamports(from);
      const justBelow = DEFAULT.ratesAtLamports(from - 1n);

      expect(here, `at ${from}`).not.toEqual(justBelow);
      expect(justBelow, `below ${from}`).toEqual(DEFAULT.ratesAtLamports(BigInt(SCHEDULE[i - 1].fromLamports)));
    }
  });

  it("the fee is 125 bps below 420 SOL and 120 from there to the 1470 SOL boundary", () => {
    expect(DEFAULT.ratesAt("0")).toEqual(rates(2n, 93n, 30n));
    expect(DEFAULT.ratesAt("419.999999999")).toEqual(rates(2n, 93n, 30n));
    expect(DEFAULT.ratesAt("419.999999999").totalBps()).toBe(125n);
    expect(DEFAULT.ratesAt("420")).toEqual(rates(20n, 5n, 95n));
    expect(DEFAULT.ratesAt("420").totalBps()).toBe(120n);
    expect(DEFAULT.ratesAt("1469.999999999").totalBps()).toBe(120n);
    expect(DEFAULT.ratesAt("1470")).toEqual(rates(20n, 5n, 90n));
    expect(DEFAULT.ratesAt("1470").totalBps()).toBe(115n);
  });

  it("the fee falls to 30 bps from 98240 SOL and stays there", () => {
    expect(DEFAULT.ratesAt("98239.999999999").totalBps()).toBe(33n);
    expect(DEFAULT.ratesAt("98240").totalBps()).toBe(30n);
    expect(DEFAULT.ratesAt("1000000000").totalBps()).toBe(30n);
  });

  it("a market cap below zero is the first tier", () => {
    expect(DEFAULT.ratesAt("-1").totalBps()).toBe(125n);
  });

  it("a market cap in lamports is the same market cap in SOL", () => {
    expect(DEFAULT.ratesAtLamports(419_999_999_999n)).toEqual(rates(2n, 93n, 30n));
    expect(DEFAULT.ratesAtLamports(420_000_000_000n)).toEqual(rates(20n, 5n, 95n));
  });

  it("a market cap may be a number or its text", () => {
    expect(DEFAULT.ratesAt(420)).toEqual(rates(20n, 5n, 95n));
    expect(DEFAULT.ratesAt(419.5)).toEqual(rates(2n, 93n, 30n));
    expect(DEFAULT.ratesAt("4.2e2")).toEqual(rates(20n, 5n, 95n));
    expect(DEFAULT.ratesAt(1e11)).toEqual(rates(20n, 5n, 5n));
  });

  it("the default is written in the spelling of a tiers parameter", () => {
    const text = DEFAULT.format();

    expect(text.startsWith("0:125,420:120,1470:115,2460:110,")).toBe(true);
    expect(text.endsWith(",93330:33,98240:30")).toBe(true);
    expect(parseTiers(text)).toHaveLength(25);
  });
});

describe("a client's table", () => {
  it("the default table written and read again is the program's table with its shares", () => {
    const again = FeeTable.fromTiers(parseTiers(DEFAULT.format()));

    expect(again.format()).toBe(DEFAULT.format());
    for (const tier of SCHEDULE) {
      const from = BigInt(tier.fromLamports);
      expect(again.ratesAtLamports(from)).toEqual(DEFAULT.ratesAtLamports(from));
    }
  });

  it("a tier of the client's that is not the program's puts its total in one share", () => {
    const client = FeeTable.fromTiers(parseTiers("0:100,50:80,500:10"));

    expect(client.ratesAt("49.9")).toEqual(rates(0n, 100n, 0n));
    expect(client.ratesAt("50")).toEqual(rates(0n, 80n, 0n));
    expect(client.ratesAt("499.9")).toEqual(rates(0n, 80n, 0n));
    expect(client.ratesAt("500")).toEqual(rates(0n, 10n, 0n));
    expect(client.format()).toBe("0:100,50:80,500:10");
  });

  it("a tier that is the program's own keeps its shares whatever the others are", () => {
    const client = FeeTable.fromTiers(parseTiers("0:125,420:120,1470:99"));

    expect(client.ratesAt("100")).toEqual(rates(2n, 93n, 30n));
    expect(client.ratesAt("500")).toEqual(rates(20n, 5n, 95n));
    expect(client.ratesAt("1500")).toEqual(rates(0n, 99n, 0n));
  });

  it("a tier with the program's start but another total is not the program's tier", () => {
    const client = FeeTable.fromTiers(parseTiers("0:125,420:119"));

    expect(client.ratesAt("500")).toEqual(rates(0n, 119n, 0n));
  });

  it("the starts are written in plain digits with no trailing zeros", () => {
    expect(FeeTable.fromTiers(parseTiers("0.0:125,420.00:120,1E3:115")).format()).toBe("0:125,420:120,1000:115");
    expect(FeeTable.fromTiers(parseTiers("0:1,0.5:2")).format()).toBe("0:1,0.5:2");
  });

  it("a tier that is the program's own is found whatever the spelling of its start", () => {
    const client = FeeTable.fromTiers(parseTiers("0:125,4.2E2:120,1470.0:115"));

    expect(client.ratesAt("500")).toEqual(rates(20n, 5n, 95n));
    expect(client.ratesAt("1500")).toEqual(rates(20n, 5n, 90n));
  });

  it("a table needs tiers, and a tier needs a coherent start and fee", () => {
    expect(() => FeeTable.fromTiers([])).toThrow(RangeError);
    expect(() => FeeTable.fromTiers(null as unknown as FeeTier[])).toThrow(TypeError);
    expect(() => FeeTable.fromTiers([{ from: "-1", bps: 1n }])).toThrow(RangeError);
    expect(() => FeeTable.fromTiers([{ from: "0", bps: -1n }])).toThrow(RangeError);
    expect(() => FeeTable.fromTiers([{ from: "0", bps: 10_001n }])).toThrow(RangeError);
    expect(() => FeeTable.fromTiers([{ from: "0", bps: 10_000n }])).not.toThrow();
    expect(() => FeeTable.fromTiers([{ from: "abc", bps: 1n }])).toThrow(RangeError);
    expect(() => DEFAULT.ratesAt(null as unknown as string)).toThrow(TypeError);
    expect(() => DEFAULT.ratesAtLamports(null as unknown as bigint)).toThrow(TypeError);
  });
});
