import { EmulatorSpecError } from "./EmulatorSpec";
import { formatTiers, parseTiers } from "./EmulatorTiers";

/** `integer` is a whole number; `tiers` is a fee table written `fromMarketCap:bps,...`. */
export type EmulatorParameterType = "decimal" | "integer" | "choice" | "tiers";

/** One parameter of an emulator, described so that an API or a screen can list it. */
export interface EmulatorParameter {
  readonly name: string;
  readonly type: EmulatorParameterType;
  /** What the parameter is when the spec leaves it out; absent when it has no default. */
  readonly default?: number | string;
  /** Lowest value a number takes, when it has one. */
  readonly min?: number;
  /** Highest value a number takes, when it has one. */
  readonly max?: number;
  /** The values a `choice` takes. */
  readonly choices?: readonly string[];
  readonly description: string;
}

/** The value a spec gives for a parameter, or an {@link EmulatorSpecError} that names it. */
export function readParameter(parameter: EmulatorParameter, value: unknown): number | string {
  const named = `parameter "${parameter.name}"`;
  if (parameter.type === "choice") {
    const choices = parameter.choices ?? [];
    if (typeof value !== "string" || !choices.includes(value)) {
      throw new EmulatorSpecError(`${named}: ${show(value)} is not one of ${choices.join(", ")}`);
    }
    return value;
  }
  if (parameter.type === "tiers") {
    if (typeof value !== "string") {
      throw new EmulatorSpecError(
        `${named}: expected tiers written fromMarketCap:bps,fromMarketCap:bps, got ${show(value)}`,
      );
    }
    return formatTiers(parseTiers(parameter.name, value));
  }
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new EmulatorSpecError(`${named}: expected a number, got ${show(value)}`);
  }
  if (parameter.type === "integer" && !Number.isSafeInteger(value)) {
    throw new EmulatorSpecError(`${named}: ${value} is not a whole number`);
  }
  if (parameter.min !== undefined && value < parameter.min) {
    throw new EmulatorSpecError(`${named}: ${value} is below the minimum ${parameter.min}`);
  }
  if (parameter.max !== undefined && value > parameter.max) {
    throw new EmulatorSpecError(`${named}: ${value} is above the maximum ${parameter.max}`);
  }
  return value;
}

function show(value: unknown): string {
  return typeof value === "number" ? String(value) : (JSON.stringify(value) ?? String(value));
}
