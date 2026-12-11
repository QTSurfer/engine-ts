import type { Emulator, EmulatorContext, EmulatorFactory } from "./Emulator";
import { readParameter, type EmulatorParameter } from "./EmulatorParameter";
import { EmulatorSpecError, type EmulatorSpec } from "./EmulatorSpec";

/** The emulators a run can ask for, by kind. */
export class EmulatorRegistry {
  private readonly byKind: ReadonlyMap<string, EmulatorFactory>;

  constructor(factories: readonly EmulatorFactory[]) {
    const byKind = new Map<string, EmulatorFactory>();
    for (const factory of factories) {
      if (byKind.has(factory.kind)) {
        throw new Error(`Two emulator factories register the kind "${factory.kind}"`);
      }
      checkDeclarations(factory);
      byKind.set(factory.kind, factory);
    }
    this.byKind = byKind;
  }

  /** The registered kinds, sorted. */
  kinds(): string[] {
    return [...this.byKind.keys()].sort();
  }

  /** What a kind can be given. */
  parameters(kind: string): readonly EmulatorParameter[] {
    return this.factory(kind).parameters;
  }

  /**
   * Checks a spec and builds its emulator. A kind or a parameter that is not known, or a value that
   * does not fit, is an {@link EmulatorSpecError} that names it.
   */
  resolve(spec: EmulatorSpec, context: EmulatorContext): Emulator {
    const factory = this.factory(spec.kind);
    const given = paramsOf(spec);
    const declared = factory.parameters.map((parameter) => parameter.name);
    const unknown = [...given.keys()].filter((name) => !declared.includes(name)).sort();
    if (unknown.length > 0 && !factory.forwardsOtherParameters) {
      throw new EmulatorSpecError(
        `Emulator "${spec.kind}" has no parameter ${unknown.map((name) => `"${name}"`).join(", ")}; ` +
          `its parameters are ${declared.join(", ")}`,
      );
    }

    const params = new Map<string, unknown>();
    for (const parameter of factory.parameters) {
      if (given.has(parameter.name)) {
        try {
          params.set(parameter.name, readParameter(parameter, given.get(parameter.name)));
        } catch (error) {
          if (!(error instanceof EmulatorSpecError)) throw error;
          throw new EmulatorSpecError(`Emulator "${spec.kind}", ${error.message}`);
        }
      } else if (parameter.default !== undefined) {
        params.set(parameter.name, parameter.default);
      }
    }
    for (const name of unknown) params.set(name, given.get(name));
    return factory.create(params, context, this);
  }

  private factory(kind: string): EmulatorFactory {
    const factory = this.byKind.get(kind);
    if (factory === undefined) {
      throw new EmulatorSpecError(
        `Unknown emulator kind "${kind}"; the known kinds are ${this.kinds().join(", ")}`,
      );
    }
    return factory;
  }
}

/** A kind's own parameters: each name once, and each default a value the parameter takes. */
function checkDeclarations(factory: EmulatorFactory): void {
  const names = new Set<string>();
  for (const parameter of factory.parameters) {
    if (names.has(parameter.name)) {
      throw new Error(`Emulator "${factory.kind}" declares the parameter "${parameter.name}" twice`);
    }
    names.add(parameter.name);
    if (parameter.default !== undefined) readParameter(parameter, parameter.default);
  }
}

/** The parameters a spec gives. A key whose value is `undefined` is one it leaves out. */
function paramsOf(spec: EmulatorSpec): Map<string, unknown> {
  const params: unknown = spec.params ?? {};
  if (typeof params !== "object" || params === null || Array.isArray(params)) {
    throw new EmulatorSpecError(`Emulator "${spec.kind}": params must be an object`);
  }
  return new Map(Object.entries(params).filter(([, value]) => value !== undefined));
}
