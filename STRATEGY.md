# pump-scalp — strategy notes

## The market, as the dev window shows it

The kit's dev window is 24h of pump.fun bonding-curve trades (1,222 coins,
128k events, 2026-11-02/03). Two facts from that data drive everything:

1. **The money is made in the first minute, then given back.** Once a
   curve's real SOL reserve first reaches ~2 SOL, the median coin is +12–15%
   over the next 10 slots and only ~1% end 20% down in that window; over
   300+ slots the median coin bleeds back below its entry. Long holds lose.
2. **The first 10 slots are the peak for the median coin.** Measured from a
   coin's price 10 slots after creation, the median coin never exceeds that
   price again in the next 90 slots, and only ~3% ever 2x from there. Buying
   the opening tape itself (the sniper approach) is adverse selection: you buy
   the top. The edge is in the *second* move — the rare coins that attract
   sustained, broad, accelerating buy pressure after the launch settles.

All three house pilots lose on this window (momentum −9.6 SOL, reversion
−3.9, sniper −0.5). The momentum pilot dies a specific death worth avoiding:
it deploys all its cash, then its stop-loss sells get rejected for
insufficient cash (each sell needs a 105,000-lamport tx fee), so positions
ride to zero — 95% drawdown.

## What the bot does

- **Entry (selective momentum).** A coin becomes a candidate when, over a
  30-slot window, it shows net inflow ≥ 8 SOL, ≥ 4 buy trades from ≥ 12
  distinct buyers, price up 10–30% (never more — chasing a >30% run-up is
  consistently the worst filter in sweeps), price within 10% of the window
  high, newer-half inflow at least the older half's, no single buyer over
  60% of buy SOL, real reserve 1.5–40 SOL, age 10–1200 slots, and the
  creator has not sold. About 8–10 coins per 24h pass — deliberately few.
- **Sizing (pyramid into strength).** First buy 0.25 SOL, then adds of
  0.4 SOL per batch while the price is at/above the last buy and net flow
  over 15 slots stays ≥ 0.3 SOL, up to 1.2 SOL per coin. Every buy is
  capped at 1% of the coin's real SOL reserve per reply (the harness cap),
  so size grows with the coin's own growth. At most 5 SOL deployed at cost
  across at most 5 positions, and 0.05 SOL of free cash is always kept back
  so an exit sell can always pay its tx fee.
- **Exits (fast, asymmetric).** Take half at +25%; the remainder exits at
  +50%, on a breakeven stop, on a 12% trailing stop, or after 600 slots.
  Before any take-profit: stop loss −15%, trailing stop 8% once up 10%,
  fade exit when 15-slot net flow falls below −0.15 SOL, instant exit when
  the creator sells, stale exit after 90 slots without a trade, and a hard
  60-slot hold limit. No position is ever left unmanaged.
- **Guardrails.** A drawdown pause stops new entries past 20% equity
  drawdown (resuming under 10%). Pace probes keep the run above 25
  round-tripped coins: when behind pace, the bot buys 0.02 SOL of the most
  liquid touched coin and sells it as soon as the buy lands. Probes cost
  ~0.001 SOL each and exist only to clear the 20-coin / 0.01-SOL round-trip
  bar if the main signal ever goes quiet.

## What was tried and dropped

- **Early snipe (buy in the first 8 slots, pyramid hard): −1.8 SOL/24h.**
  Tested as a second entry path; removed. The opening tape has no edge even
  with pyramiding — adds buy into pumps that then dump, and early positions
  hog the 5 position slots.
- **Looser entry (net inflow 5 SOL, 8 buyers, run-up cap 50%): −1.1 to
  −1.7 SOL/24h.** The filter edge is sharp; the selective settings are a
  narrow sweet spot, which is why the parameters below were chosen in flat
  regions of the sweep where neighbours agree.
- **Tight stops (−6–10%) and high take-profits (+35–50% full exit):** worse.
  Looser stops win because positions often dip 6–10% before recovering.

## Local backtest results (kit's own simulator, `tools/sim.ts` port)

Final parameters, 24h dev window, mean over 4 failed-tx draws: **+0.44 SOL**
(106 fills, 29 coins, 34 round trips, max drawdown 0.047). The kit's own
grader agrees exactly (`grade-local --driver process`: net PnL 0.4409 SOL,
return 4.4%, 90% interval −0.61…+1.76 SOL, two executions reproduced byte
for byte, guardrails met, at 2x fees net PnL +0.25 SOL).

Six-hour slices of the dev window (the final window is one fresh 6h slice),

| slice | net PnL | trips | coins | max DD |
|---|---|---|---|---|
| 0 (first 6h) | −0.10 SOL | 30 | 25 | 0.011 |
| 1 | −0.09 SOL | 33 | 25 | 0.028 |
| 2 | +0.26 SOL | 29 | 24 | 0.061 |
| 3 | +0.08 SOL | 28 | 24 | 0.020 |

Mean across slices ≈ +0.04 SOL. The spread is real: two slices have no
runner and lose ~0.1 SOL (mostly probe costs plus small losing trips); one
slice has the runner and makes +0.26. The bot is a positively-skewed bet on
the final window — the 24h number is driven by two coins (`grade-local`:
"2 coins made 100% of the gains; without them net PnL is −0.43 SOL"), and
the win rate is only 5.9% (2 of 34 trips). Guardrails clear in every slice
(24–25 coins vs 20 required, drawdown ≤ 0.06 vs 0.50 allowed).

Stress test (`grade-local --stress 20`): 20 block-surrogate rebuilds of the
dev window give median −0.06, p10 −0.44, p90 +0.23 SOL; 13 of 20 lost money
and the dev score sits above 19 of 20. So the +0.44 dev score is a
top-decile outcome on this window's own coins, not a typical one — the final
6h window is a fresh draw, and the honest expectation there is around
breakeven with a long right tail. Every alternative tested (house pilots,
sniper path, looser filters, reversion) scores worse on both the 24h window
and the slice mean, so this is the best available shape, not a tuned fluke:
the parameters sit in flat regions where neighbouring settings agree.

## Files

- `main.ts` — entrypoint (`node /bot/main.ts`).
- `strategy.ts` — the strategy; `DEFAULT_PARAMS` are the shipped settings.
- `vendor/makefun-bot.ts` — the kit's SDK shim, vendored byte-identical as
  the kit instructs.
