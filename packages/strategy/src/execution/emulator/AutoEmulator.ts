import type { EmulatorFactory } from "./Emulator";
import { EmulatorSpecError } from "./EmulatorSpec";

/**
 * `auto`: the caller says what kind of venue the run trades on and the matching emulator is built;
 * it is never guessed from the instrument. `venue` `cex` runs `classic` and `dex` runs `amm` on the
 * pool of its `protocol`. Every other parameter goes on to the picked kind, which checks it. What
 * comes back is that kind's emulator, so the resolved spec names it.
 */
export const autoEmulator: EmulatorFactory = {
  kind: "auto",
  forwardsOtherParameters: true,
  parameters: [
    {
      name: "venue",
      type: "choice",
      choices: ["cex", "dex"],
      description:
        "The kind of venue the run trades on, which picks the emulator: cex runs classic, dex runs amm; required",
    },
    {
      name: "protocol",
      type: "choice",
      choices: ["pumpCurve", "pumpSwap"],
      description: "The protocol of the pool a dex trades on; required with venue dex and refused with venue cex",
    },
  ],
  create(params, context, registry) {
    const venue = params.get("venue");
    const protocol = params.get("protocol");
    const forwarded = Object.fromEntries(
      [...params].filter(([name]) => name !== "venue" && name !== "protocol"),
    );
    if (venue === undefined) {
      throw new EmulatorSpecError(`Emulator "auto": parameter "venue" is required, one of cex, dex`);
    }
    if (venue === "cex") {
      if (protocol !== undefined) {
        throw new EmulatorSpecError(`Emulator "auto": parameter "protocol" does not apply with venue "cex"`);
      }
      return registry.resolve({ kind: "classic", params: forwarded }, context);
    }
    if (protocol === undefined) {
      throw new EmulatorSpecError(
        `Emulator "auto": parameter "protocol" is required with venue "dex", one of pumpCurve, pumpSwap`,
      );
    }
    if ("pool" in forwarded) {
      throw new EmulatorSpecError(
        `Emulator "auto": parameter "pool" does not apply: with venue "dex" the pool is the "protocol", "${String(protocol)}"`,
      );
    }
    return registry.resolve({ kind: "amm", params: { pool: protocol, ...forwarded } }, context);
  },
};
