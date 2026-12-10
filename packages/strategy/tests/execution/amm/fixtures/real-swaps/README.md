# Swaps read from mainnet

111 swaps read from the Solana mainnet: 60 on the bonding curve of one pump.fun token and 51 in the PumpSwap pool of
another, with the reserves before each swap, the amounts and the fees the chain recorded. `real-swaps.test.ts` uses
them in two ways: with the real reserves, each swap must be reproduced to the lamport by the integer arithmetic of
`PoolState`; with only the swap's average price, the reserves rebuilt from it must miss the real ones by no more than
was measured.

## Files

- `swaps.csv`: one row per swap.

  | column | meaning |
  |---|---|
  | `token` | a short label of the token; not an address |
  | `model` | `curve` or `pool` |
  | `side` | `buy` or `sell` |
  | `instruction` | the program instruction that made the swap: `buyExactOut` fixes the tokens, `buyExactIn` fixes the spend, `sell`; the chain data does not state it, it is the instruction whose integer rule reproduces the swap |
  | `slot`, `orderInSlot` | where the swap sits on the chain; with no wallet and no transaction signature, they identify it |
  | `tokenRaw` | the tokens, in raw units |
  | `reserveLeg` | the quote that moved against the reserves, in lamports |
  | `userLeg` | the quote the trader paid or received, in lamports |
  | `lpBps`, `protocolBps`, `creatorBps` | the fee shares the swap paid, in basis points |
  | `quoteReserve`, `baseReserve` | the reserves the price follows before the swap: a curve's virtual reserves, a pool's effective quote and token vault |
  | `realQuote`, `realBase` | what the pool really holds before the swap |
  | `quoteReserveAfter`, `baseReserveAfter` | the two price reserves after the swap |
  | `marketCapLamports` | the pool's market cap before the swap, from its reserves |

- `fee-schedule.csv`: the 25 tiers of PumpSwap's fee schedule for SOL-quoted pools made by the curve: `fromLamports`
  is the market cap from which a tier applies, and the three columns after it are the shares in basis points.
- `constants.csv`: the program constants and handover figures the tests compare against, as `name,value`. The network
  fee is the median paid by a swap in the pool, 5,000 lamports.

## Things to know

- A pool's virtual quote reserve `V` is not stored on the chain in a place the swap events show; it was estimated from
  the programs' own rounding, to within a few dozen lamports, and `quoteReserve` of a pool swap is its vault plus that
  estimate. All 51 pool swaps are reproduced exactly with it.
- In PumpSwap's events the field named `quote_amount_in` is the total the trader pays and `user_quote_amount_in` the
  net amount, the opposite of what the names suggest; the columns here follow the meaning.
- The pool's reserves in the events are the vault balances before the swap.
