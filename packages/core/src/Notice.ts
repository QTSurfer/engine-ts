/**
 * How much attention a notice deserves, from least to most serious: `NOTICE` is worth knowing and
 * the result is still valid, `WARN` means the result is computable but probably not what the author
 * intended, and `ERROR` that it cannot be trusted.
 */
export type NoticeLevel = "NOTICE" | "WARN" | "ERROR";

/**
 * A diagnostic the engine raises about how a run is wired or behaving: something the caller should
 * know that is not an exception and not a market event.
 * Port of com.wualabs.qtsurfer.engine.core.Notice
 *
 * A notice is data, not a log line: it is read from the strategy or the indicator group that raised
 * it. Each source adds what its scope needs, an indicator notice the indicator and the instrument.
 */
export interface Notice {
  /** How much attention this deserves. */
  readonly level: NoticeLevel;
  /** Stable, greppable identifier of the condition: callers may switch on it. */
  readonly code: string;
  /** Human-readable explanation, safe to show to a strategy author. */
  readonly message: string;
}
