import { FixedFeeModel, MakerTakerFeeModel, type FeeModel } from "../simulation/FeeModel";
import { FixedBpsSlippage, NoSlippage } from "../simulation/SlippageModel";
import type { EmulatorFactory } from "./Emulator";
import type { EmulatorParameter } from "./EmulatorParameter";
import { EmulatorSpecError } from "./EmulatorSpec";

const rate = (name: string, description: string): EmulatorParameter => ({
  name,
  type: "decimal",
  min: 0,
  description,
});

/**
 * `classic`: the simulation as it has always behaved, with its fee and its slippage as parameters.
 * With none it charges the run's own rate on each side and has no slippage. It sets no fill policy,
 * so the run keeps its own.
 *
 * - `feeModel`: `fixed` (default) charges one rate per side; `makerTaker` one for a fill that makes
 *   liquidity and another for one that takes it.
 * - `buyFeeRate`, `sellFeeRate`, with `fixed`: the run's own rate when left out.
 * - `makerRate`, `takerRate`, with `makerTaker`: both required.
 * - `slippageBps`: basis points a fill moves against the trader; 0 by default.
 *
 * A parameter that does not go with the chosen fee model is refused.
 */
export const classicEmulator: EmulatorFactory = {
  kind: "classic",
  parameters: [
    {
      name: "feeModel",
      type: "choice",
      default: "fixed",
      choices: ["fixed", "makerTaker"],
      description: "How the fee rate is chosen: one rate per side, or by whether the fill made or took liquidity",
    },
    rate("buyFeeRate", "Decimal fee rate on buy fills, with feeModel fixed; the run's own buy rate when left out"),
    rate("sellFeeRate", "Decimal fee rate on sell fills, with feeModel fixed; the run's own sell rate when left out"),
    rate("makerRate", "Decimal fee rate on fills that make liquidity; required with feeModel makerTaker"),
    rate("takerRate", "Decimal fee rate on fills that take liquidity; required with feeModel makerTaker"),
    {
      name: "slippageBps",
      type: "decimal",
      default: 0,
      min: 0,
      description: "Basis points a fill moves against the trader; 0 is no slippage",
    },
  ],
  create(params, context) {
    const feeModelName = params.get("feeModel") as string;
    const refuse = (...names: string[]) => {
      const name = names.find((candidate) => params.has(candidate));
      if (name !== undefined) {
        throw new EmulatorSpecError(
          `Emulator "classic": parameter "${name}" does not apply with feeModel "${feeModelName}"`,
        );
      }
    };
    const required = (name: string): number => {
      if (!params.has(name)) {
        throw new EmulatorSpecError(
          `Emulator "classic": parameter "${name}" is required with feeModel "${feeModelName}"`,
        );
      }
      return params.get(name) as number;
    };

    let fees: Record<string, number>;
    let feeModel: FeeModel;
    if (feeModelName === "fixed") {
      refuse("makerRate", "takerRate");
      const buy = (params.get("buyFeeRate") as number | undefined) ?? context.buyFeeRate;
      const sell = (params.get("sellFeeRate") as number | undefined) ?? context.sellFeeRate;
      fees = { buyFeeRate: buy, sellFeeRate: sell };
      feeModel = new FixedFeeModel(buy, sell);
    } else {
      refuse("buyFeeRate", "sellFeeRate");
      const maker = required("makerRate");
      const taker = required("takerRate");
      fees = { makerRate: maker, takerRate: taker };
      feeModel = new MakerTakerFeeModel(maker, taker);
    }
    const slippageBps = params.get("slippageBps") as number;

    return {
      resolved: Object.freeze({
        kind: "classic",
        params: Object.freeze({ feeModel: feeModelName, ...fees, slippageBps }),
      }),
      feeModel,
      slippageModel: slippageBps === 0 ? new NoSlippage() : new FixedBpsSlippage(slippageBps),
    };
  },
};
