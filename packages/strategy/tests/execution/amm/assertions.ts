import { expect } from "vitest";
import { SwapRefusedError } from "../../../src/execution/emulator/amm";
import type { SwapRefusedReason } from "../../../src/execution/emulator/amm";

/** Expects `action` to refuse the swap, and returns the reason. */
export function refusalOf(action: () => unknown): SwapRefusedReason {
  try {
    action();
  } catch (error) {
    expect(error).toBeInstanceOf(SwapRefusedError);
    return (error as SwapRefusedError).reason;
  }
  throw new Error("expected the swap to be refused, but it was priced");
}

/** Expects two integers to be at most `tolerance` apart. */
export function expectWithin(actual: bigint, expected: bigint, tolerance: bigint): void {
  const distance = actual > expected ? actual - expected : expected - actual;
  expect(distance <= tolerance, `${actual} is ${distance} from ${expected}, more than ${tolerance}`).toBe(true);
}

/** Expects two floats to be at most `tolerance` apart. */
export function expectClose(actual: number, expected: number, tolerance: number): void {
  expect(Math.abs(actual - expected) <= tolerance, `${actual} is not within ${tolerance} of ${expected}`).toBe(true);
}
