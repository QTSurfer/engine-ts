/**
 * `amm`: orders traded against an on-chain pool. A backtest has bars and no pool state, so the pool
 * is rebuilt from the price an order lands at, and a swap against it is priced in the integer
 * arithmetic of the chain.
 */
import { MarketDataSource, type Ticker } from "@qtsurfer/core";
import { FeeLeg } from "../../FeeLeg";
import type { FeeModel } from "../../simulation/FeeModel";
import type { Emulator, EmulatorContext, EmulatorFactory } from "../Emulator";
import type { EmulatorParameter } from "../EmulatorParameter";
import { EmulatorSpecError } from "../EmulatorSpec";
import { parseTiers } from "../EmulatorTiers";
import type { AmmPool } from "./AmmPool";
import { BarSpotEstimator, type BarVolume } from "./BarSpotEstimator";
import { ConstantProductPool } from "./ConstantProductPool";
import { FeeTable } from "./FeeTable";
import { LandingFill, type Landing } from "./LandingFill";
import { PoolSlippage } from "./PoolSlippage";
import { PumpCurve } from "./PumpCurve";
import { PumpSwapPool } from "./PumpSwapPool";
import { Graduation, singlePool, type Routing } from "./Routing";
import { SwapRefusedError } from "./SwapRefusedError";

const KIND = "amm";

/** The constant of a PumpSwap pool as a pump.fun curve hands over, in SOL times whole tokens. */
const DEFAULT_POOL_K = 17_584_505_288.4795;
/** The virtual quote reserve of that pool, in SOL. */
const DEFAULT_VIRTUAL_QUOTE = 17.584505288;
/** 5,000 lamports, the median a swap paid on a PumpSwap pool. */
const DEFAULT_NETWORK_FEE = 0.000005;
const MAX_BPS = 10_000;

const POOLS = ["pumpCurve", "pumpSwap", "constantProduct"] as const;

const number = (
  name: string,
  type: "decimal" | "integer",
  description: string,
  rest: Partial<EmulatorParameter> = {},
): EmulatorParameter => ({ name, type, description, min: 0, ...rest });

const choice = (
  name: string,
  choices: readonly string[],
  description: string,
  fallback?: string,
): EmulatorParameter => ({
  name,
  type: "choice",
  choices,
  description,
  ...(fallback === undefined ? {} : { default: fallback }),
});

/** The parameters of one pool declare no default: a spec that gives one of another pool is refused. */
const PARAMETERS: readonly EmulatorParameter[] = [
  choice(
    "pool",
    POOLS,
    "The pool orders are priced against: pump.fun's bonding curve, a PumpSwap pool or a generic constant-product pool; required",
  ),
  number("decimals", "integer", "Decimals of the token: an amount in whole tokens is that times 10^decimals raw units (6 for pump.fun)", {
    default: 6,
    max: 9,
  }),
  number("totalSupply", "decimal", "Total supply of the token in whole tokens; its price times this is the market cap that picks the pumpSwap fee tier", {
    default: 1_000_000_000,
    min: 1,
  }),
  number("curveFeeBps", "integer", "Flat fee of the bonding curve in basis points, with pool pumpCurve; 125 when left out (95 protocol and 30 creator)", {
    max: MAX_BPS,
  }),
  {
    name: "feeTiers",
    type: "tiers",
    description:
      "Fee by market cap in SOL, written fromMarketCap:bps,..., ascending from 0, with pool pumpSwap; the program's 25 tiers when left out (125 bps below 420 SOL, 120 from 420, down to 30 from 98240)",
  },
  number("feeBps", "integer", "Flat fee of the pool in basis points, with pool constantProduct; 0 when left out", { max: MAX_BPS }),
  number("poolK", "decimal", "Constant of the pool, the effective quote in SOL times the token vault in whole tokens, with pool pumpSwap; 17584505288.4795 when left out (what a pump.fun curve hands over)"),
  number("virtualQuote", "decimal", "Virtual quote reserve of the pool in SOL, which a sell cannot take, with pool pumpSwap; 17.584505288 when left out"),
  number("baseReserve", "decimal", "Token reserve of the pool in whole tokens, with pool constantProduct; required, and only its product with quoteReserve is used"),
  number("quoteReserve", "decimal", "Quote reserve of the pool in SOL, with pool constantProduct; required, and only its product with baseReserve is used"),
  number("networkFee", "decimal", "Fixed fee of each order in SOL, charged in the quote asset; 0.000005 is 5,000 lamports", {
    default: DEFAULT_NETWORK_FEE,
  }),
  choice(
    "landing",
    ["worstOfNext", "nextOpen", "nextClose", "immediate"],
    "Where an order fills: worstOfNext, the next bar's high for a buy and low for a sell; nextOpen or nextClose, that bar's open or close; immediate, at once at the signal price. A tick fills at its ask for a buy and bid for a sell, else its last price",
    "worstOfNext",
  ),
  choice(
    "barPrice",
    ["average", "spot"],
    "What a bar's close is: average, the average price of its last swap, as a DEX candle holds it, so the pool's price after the bar is estimated for nextClose and worstOfNext to land on; spot, the pool's price itself, used as it is",
    "average",
  ),
  choice(
    "barVolume",
    ["quoteVolume", "volume", "none"],
    "With barPrice average, which column of the bar is the SOL that moved in it: quoteVolume, where volume is tokens; volume, where it is in SOL; or none, the bar taken as one swap. A column with less SOL than the move of the close needs counts as none; quoteVolume when left out",
  ),
  number("maxSlippagePct", "decimal", "The most, in percent, an order's average price may be worse than the signal's: past it the order is refused and pays only the network fee; above 0, and never refused for slippage when left out"),
  choice(
    "graduation",
    ["refuse", "continue"],
    "With pool pumpCurve, what happens to a token whose curve is complete: refuse its orders, or continue them as a PumpSwap pool, whose parameters then apply to the curve; refuse when left out",
  ),
];

export const ammEmulator: EmulatorFactory = {
  kind: KIND,
  parameters: PARAMETERS,
  create: createAmm,
};

type Params = ReadonlyMap<string, unknown>;
/** The spec as resolved, filled in the order its keys are written in. */
type Resolved = Record<string, number | string>;

function createAmm(params: Params, context: EmulatorContext): Emulator {
  const pool = params.get("pool") as (typeof POOLS)[number] | undefined;
  if (pool === undefined) {
    throw refuseSpec(`parameter "pool" is required, one of ${POOLS.join(", ")}`);
  }
  if (context.feeLeg !== FeeLeg.QUOTE) {
    throw refuseSpec(
      `the run's fee leg must be ${FeeLeg.QUOTE}, it is ${context.feeLeg}; pump.fun charges its fees ` +
        `in SOL, the quote asset (set feeLeg to ${FeeLeg.QUOTE} in the run's configuration)`,
    );
  }
  const decimals = params.get("decimals") as number;
  const totalSupply = params.get("totalSupply") as number;
  const networkFee = params.get("networkFee") as number;
  const landing = params.get("landing") as Landing;
  const maxSlippagePct = params.get("maxSlippagePct") as number | undefined;
  if (maxSlippagePct !== undefined) above("maxSlippagePct", maxSlippagePct);

  const resolved: Resolved = { pool, decimals, totalSupply };
  let routing: Routing;
  let graduation: Graduation | undefined;
  if (pool === "pumpCurve") {
    graduation = curve(params, decimals, totalSupply, resolved);
    routing = graduation;
  } else if (pool === "pumpSwap") {
    refuse(params, `pool "${pool}"`, "curveFeeBps", "feeBps", "baseReserve", "quoteReserve", "graduation");
    routing = singlePool(pumpSwap(params, decimals, totalSupply, resolved));
  } else {
    routing = singlePool(constantProduct(params, decimals, resolved));
  }
  resolved.networkFee = networkFee;
  resolved.landing = landing;
  const estimator = barPrice(params, resolved);
  if (maxSlippagePct !== undefined) resolved.maxSlippagePct = maxSlippagePct;

  const feeModel: FeeModel = {
    compute: (ctx) => ctx.counterAmount * routing.poolToRead(ctx.instrument, ctx.price).feeRateAt(ctx.price),
  };
  // What the point being replayed is, which only the pipeline knows
  let data = MarketDataSource.Ticker;
  return {
    resolved: Object.freeze({ kind: KIND, params: Object.freeze(resolved) }),
    feeModel,
    slippageModel: new PoolSlippage(routing, maxSlippagePct),
    fillPolicy: new LandingFill(
      landing,
      (bar) => estimator?.spotAfter(bar, routing) ?? NaN,
      () => data,
    ),
    networkFee,
    onMarketData(ticker: Ticker, source: MarketDataSource): void {
      data = source;
      const bar = source === MarketDataSource.KLine;
      graduation?.observe(ticker.instrument, bar ? ticker.high : ticker.last);
      if (bar) estimator?.observe(ticker);
    },
  };
}

function curve(params: Params, decimals: number, totalSupply: number, resolved: Resolved): Graduation {
  refuse(params, 'pool "pumpCurve"', "feeBps", "baseReserve", "quoteReserve");
  const graduation = (params.get("graduation") as string | undefined) ?? "refuse";
  if (graduation !== "continue") {
    refuse(
      params,
      'pool "pumpCurve" unless parameter "graduation" is "continue"',
      "feeTiers",
      "poolK",
      "virtualQuote",
    );
  }
  const bps = (params.get("curveFeeBps") as number | undefined) ?? Number(PumpCurve.DEFAULT_FEE_BPS);
  resolved.curveFeeBps = bps;
  resolved.graduation = graduation;
  const pumpCurve = new PumpCurve(decimals, PumpCurve.feeRates(BigInt(bps)));
  probe(pumpCurve, pumpCurve.initialPrice());
  const after = graduation === "continue" ? pumpSwap(params, decimals, totalSupply, resolved) : null;
  return new Graduation(pumpCurve, after);
}

function pumpSwap(params: Params, decimals: number, totalSupply: number, resolved: Resolved): AmmPool {
  const tiers = params.get("feeTiers") as string | undefined;
  const table = tiers === undefined ? FeeTable.pumpSwapDefault() : FeeTable.fromTiers(parseTiers("feeTiers", tiers));
  const poolK = (params.get("poolK") as number | undefined) ?? DEFAULT_POOL_K;
  const virtualQuote = (params.get("virtualQuote") as number | undefined) ?? DEFAULT_VIRTUAL_QUOTE;
  above("poolK", poolK);
  resolved.feeTiers = table.format();
  resolved.poolK = poolK;
  resolved.virtualQuote = virtualQuote;
  const pool = build(
    () => new PumpSwapPool(decimals, String(poolK), String(virtualQuote), String(totalSupply), table),
  );
  // The pool as it would be if the whole supply were in its token vault: the reserves must fit
  probe(pool, poolK / (totalSupply * totalSupply));
  return pool;
}

function constantProduct(params: Params, decimals: number, resolved: Resolved): AmmPool {
  refuse(params, 'pool "constantProduct"', "curveFeeBps", "feeTiers", "poolK", "virtualQuote", "graduation");
  const baseReserve = required(params, "baseReserve");
  const quoteReserve = required(params, "quoteReserve");
  above("baseReserve", baseReserve);
  above("quoteReserve", quoteReserve);
  const bps = (params.get("feeBps") as number | undefined) ?? 0;
  resolved.feeBps = bps;
  resolved.baseReserve = baseReserve;
  resolved.quoteReserve = quoteReserve;
  const pool = build(
    () => new ConstantProductPool(decimals, String(baseReserve), String(quoteReserve), BigInt(bps)),
  );
  probe(pool, quoteReserve / baseReserve);
  return pool;
}

/** The estimator of the price after a bar, or none when the close is that price. */
function barPrice(params: Params, resolved: Resolved): BarSpotEstimator | null {
  const price = params.get("barPrice") as string;
  resolved.barPrice = price;
  if (price === "spot") {
    refuse(params, 'barPrice "spot"', "barVolume");
    return null;
  }
  const volume = (params.get("barVolume") as BarVolume | undefined) ?? "quoteVolume";
  resolved.barVolume = volume;
  return new BarSpotEstimator(volume);
}

function required(params: Params, name: string): number {
  const value = params.get(name) as number | undefined;
  if (value === undefined) {
    throw refuseSpec(`parameter "${name}" is required with pool "constantProduct"`);
  }
  return value;
}

function above(name: string, value: number): void {
  if (!(value > 0)) throw refuseSpec(`parameter "${name}": ${value} must be above 0`);
}

function refuse(params: Params, withWhat: string, ...names: string[]): void {
  const name = names.find((candidate) => params.has(candidate));
  if (name !== undefined) throw refuseSpec(`parameter "${name}" does not apply with ${withWhat}`);
}

function build<T>(pool: () => T): T {
  try {
    return pool();
  } catch (error) {
    if (error instanceof RangeError) throw refuseSpec(error.message);
    throw error;
  }
}

function probe(pool: AmmPool, price: number | string): void {
  try {
    pool.stateAt(price);
  } catch (error) {
    if (error instanceof SwapRefusedError || error instanceof RangeError) {
      throw refuseSpec(`the pool cannot be priced with these parameters: ${error.message}`);
    }
    throw error;
  }
}

function refuseSpec(message: string): EmulatorSpecError {
  return new EmulatorSpecError(`Emulator "${KIND}": ${message}`);
}
