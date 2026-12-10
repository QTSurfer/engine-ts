# Golden vectors of the swap arithmetic

`swap-math.csv` holds 2,850 swaps. Each row is the state of a pool, an amount, and what the arithmetic of the
pump.fun bonding curve and the PumpSwap pool programs gives for that swap. `golden-vectors.test.ts` replays every
row through `PoolState` and requires the same amounts at the last unit, the same refusals and the same flags.

## What is in it

- **Curves**: 7 states along the bonding curve, from its initial state to its end, with three fee sets (95 and 30
  bps, 100 bps in one share, and one with a liquidity share the curve never charges, to check that the curve ignores it).
- **Pools**: 5 states (the handover of a curve, a pool at its peak, a drained one, a toy pool of a million lamports,
  a deep pool), each with two vault holdings, and three fee sets (2, 93, 30 and 20, 5, 95 and 125 bps in one share).
- **Amounts**: for each state, 12 budgets from 1 lamport to 100 SOL, and token amounts from 1 raw unit to the whole
  reserve and one past it, as fractions of the reserve and as what 0.2 to 100 SOL buy at the spot price; each token
  amount is used as an exact-output buy and as a sell.
- **300 random rows** over reserves, holdings, fees, operations and amounts.

## Columns

| column | meaning |
|---|---|
| `model` | `curve` or `pool`: which program's rules |
| `op` | `buyExactIn` (fixes the spend), `buyExactOut` (fixes the tokens), `sell` |
| `quoteReserve`, `baseReserve` | the reserves the price follows, in lamports and raw token units |
| `realQuote`, `realBase` | what the pool really holds: the vault, and the tokens a curve has left to sell |
| `lpBps`, `protocolBps`, `creatorBps` | the fee shares, in basis points |
| `input` | the budget in lamports, or the tokens in raw units |
| `hard` | `none`, or the reason the swap cannot be priced whatever the pool holds: `AMOUNT_TOO_SMALL`, `INSUFFICIENT_LIQUIDITY` (the tokens are not all in the reserve), `OUT_OF_RANGE` (a number does not fit 64 bits) |
| `limit` | with `hard` none: `none`, or what the real holdings forbid: `INSUFFICIENT_LIQUIDITY` for a sell larger than the vault, `CURVE_END_CROSSED` for a buy past the curve's end |
| `amountIn`, `amountOut`, `quoteBeforeFees`, `lpFee`, `protocolFee`, `creatorFee` | the expected result, in lamports and raw token units; empty when `hard` is not `none` |

Every number is an integer and is read as a `bigint`.

Each swap is run twice, once with a vault and a curve that hold everything and once with the real holdings, so a row
has the numbers of a swap that a chain would not let through together with the limit it trips. `PoolState` does not
refuse those: it prices them and flags them in the `SwapQuote` (`exceedsVault`, `crossesCurveEnd`).

For a buy of the tokens that asks for more than the curve's virtual reserve, the vectors expect a refusal for the
amount (`INSUFFICIENT_LIQUIDITY`, in `hard`), which is checked before the curve's end.
