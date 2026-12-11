/**
 * Which pool an order of an instrument is priced on.
 */
import { OrderRefusedError } from "../../simulation/OrderRefusedError";
import type { AmmPool } from "./AmmPool";
import { compare, parseDecimal } from "./Decimal";
import type { PumpCurve } from "./PumpCurve";

export interface Routing {
  /** The pool an order at `price` trades on; refuses one that no pool takes. */
  poolFor(instrument: string, price: number): AmmPool;
  /** The pool whose fee and shape apply at `price`. It never refuses. */
  poolToRead(instrument: string, price: number): AmmPool;
}

/** Every order on one pool. */
export function singlePool(pool: AmmPool): Routing {
  return { poolFor: () => pool, poolToRead: () => pool };
}

/**
 * pump.fun's bonding curve until a token graduates: from the first data point that reaches the
 * price the curve ends at, or an order priced at or past it. Its orders are then refused, or go to
 * the pool the token moved to.
 */
export class Graduation implements Routing {
  private readonly graduated = new Set<string>();
  private readonly graduationPrice: string;

  constructor(
    private readonly curve: PumpCurve,
    private readonly afterGraduation: AmmPool | null,
  ) {
    this.graduationPrice = curve.graduationPrice();
  }

  /** Latches an instrument whose data reached the end of the curve: a bar's high, a tick's price. */
  observe(instrument: string, reached: number | null): void {
    if (reached !== null && reached >= Number(this.graduationPrice)) this.graduated.add(instrument);
  }

  poolFor(instrument: string, price: number): AmmPool {
    if (!this.hasGraduated(instrument, price)) return this.curve;
    if (this.afterGraduation === null) {
      throw new OrderRefusedError(
        `the bonding curve is complete (graduated at ${this.graduationPrice} quote per token), ` +
          "and the order is refused; graduation=continue prices it on PumpSwap",
      );
    }
    return this.afterGraduation;
  }

  poolToRead(instrument: string, price: number): AmmPool {
    return this.afterGraduation !== null && this.hasGraduated(instrument, price) ? this.afterGraduation : this.curve;
  }

  private hasGraduated(instrument: string, price: number): boolean {
    return this.graduated.has(instrument) || compare(parseDecimal(price), parseDecimal(this.graduationPrice)) >= 0;
  }
}
