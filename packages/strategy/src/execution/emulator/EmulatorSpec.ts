/**
 * Which execution emulator a backtest runs with, and its parameters. It is a plain value: it can be
 * written as JSON, it comes back resolved in the result of the run, and passing the resolved one
 * again repeats the run.
 */
export interface EmulatorSpec {
  /** The registered emulator, for example `classic`. */
  readonly kind: string;
  /** The parameters of that emulator. One left out takes its default. */
  readonly params?: Readonly<Record<string, unknown>>;
}

/** A spec no run can start on: an unknown kind or parameter, or a value that does not fit. */
export class EmulatorSpecError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "EmulatorSpecError";
  }
}
