import type { MarketDataSource, Ticker } from "@qtsurfer/core";
import type { FeeLeg } from "../FeeLeg";
import type { FeeModel } from "../simulation/FeeModel";
import type { FillPolicy } from "../simulation/FillPolicy";
import type { SlippageModel } from "../simulation/SlippageModel";
import type { EmulatorParameter } from "./EmulatorParameter";
import type { EmulatorRegistry } from "./EmulatorRegistry";
import type { EmulatorSpec } from "./EmulatorSpec";

/** What a spec resolves to: the spec with every default filled in, and the models it sets. */
export interface Emulator {
  readonly resolved: EmulatorSpec;
  /** Each model replaces the run's own; one the emulator leaves out keeps it. */
  readonly feeModel?: FeeModel;
  readonly slippageModel?: SlippageModel;
  readonly fillPolicy?: FillPolicy;
  /**
   * A fixed fee of each order, in the quote asset, on top of the fee model's. A fill pays it, and so
   * does an order the venue refuses.
   */
  readonly networkFee?: number;
  /**
   * Sees every data point of the run before anything resolves against it, whether or not an order
   * is waiting. An emulator that keeps state from it serves one run.
   */
  onMarketData?(ticker: Ticker, data: MarketDataSource): void;
}

/** What of the run's own settings an emulator may fall back on. */
export interface EmulatorContext {
  readonly buyFeeRate: number;
  readonly sellFeeRate: number;
  readonly feeLeg: FeeLeg;
}

/** Builds the emulators of one kind. */
export interface EmulatorFactory {
  readonly kind: string;
  readonly parameters: readonly EmulatorParameter[];
  /** Whether the parameters it does not declare go on to another kind, which checks them. */
  readonly forwardsOtherParameters?: boolean;
  /**
   * @param params the values the spec gave, checked, and the defaults of the others
   */
  create(
    params: ReadonlyMap<string, unknown>,
    context: EmulatorContext,
    registry: EmulatorRegistry,
  ): Emulator;
}
