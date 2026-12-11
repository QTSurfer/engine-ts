import { ammEmulator } from "./amm/AmmEmulator";
import { autoEmulator } from "./AutoEmulator";
import { classicEmulator } from "./ClassicEmulator";
import { EmulatorRegistry } from "./EmulatorRegistry";

/** The emulators a backtest can ask for with `BacktestConfig.emulator`. */
export const emulators = new EmulatorRegistry([ammEmulator, autoEmulator, classicEmulator]);

export { EmulatorRegistry };
export type { Emulator, EmulatorContext, EmulatorFactory } from "./Emulator";
export type { EmulatorParameter, EmulatorParameterType } from "./EmulatorParameter";
export { EmulatorSpecError } from "./EmulatorSpec";
export type { EmulatorSpec } from "./EmulatorSpec";
