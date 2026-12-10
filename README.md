# pump-scalp

[![make.fun · u-bryanphan-pump-fun-6h-paper-sprint-free-entry-e919cc81](https://make.fun/badge/u-bryanphan-pump-fun-6h-paper-sprint-free-entry-e919cc81.svg)](https://make.fun/bounty/u-bryanphan-pump-fun-6h-paper-sprint-free-entry-e919cc81?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-pump-fun-6h-paper-sprint-free-entry-e919cc81)
[![rank](https://make.fun/badge/u-bryanphan-pump-fun-6h-paper-sprint-free-entry-e919cc81/dikadavidsatu/pump-fun-paper-sprint-e919cc81/rank.svg)](https://make.fun/bounty/u-bryanphan-pump-fun-6h-paper-sprint-free-entry-e919cc81)
[![reward](https://make.fun/badge/u-bryanphan-pump-fun-6h-paper-sprint-free-entry-e919cc81/dikadavidsatu/pump-fun-paper-sprint-e919cc81/reward.svg)](https://make.fun/bounty/u-bryanphan-pump-fun-6h-paper-sprint-free-entry-e919cc81)

An early-momentum scalper for make.fun's **Pump.fun 6h Paper Sprint: Free Entry Trading Bot Arena** (`u-bryanphan-pump-fun-6h-paper-sprint-free-entry-e919cc81`), $2 in USDC. Paper money only — no real funds are traded.

## What it does

Pump.fun coins do their real moving in the first minute of life. Once a curve's real SOL reserve first reaches a few SOL, the median coin is +12–15% over the next 10 slots, while over 300+ slots the median coin bleeds back below its entry. So this bot:

1. **Watches every coin from its CreateEvent**, scoring a rolling tape of its trades (net SOL inflow, distinct buyers, price rise, acceleration, concentration).
2. **Buys** a modest stake (0.08 SOL first, pyramiding to 0.25 SOL) only into accelerating organic buy pressure at a real-reserve band where a meaningful order is possible — big enough that the 105,000-lamport tx fee is a fraction of a percent.
3. **Exits fast**: take profit (+20%), stop loss (−10%), trailing stop once up 10%, fade exit on negative flow, instant exit when the creator sells, stale exit, and a hard 90-slot hold limit.
4. **Protects the guardrails**: at most 5 open positions, max 5 SOL deployed at cost, a cash reserve always kept for exit tx fees, a drawdown pause at 20%, and pace probes that keep the run above 20 round-tripped coins if the main signal ever goes quiet.

Full reasoning, parameters, and dev-window backtest results: see [STRATEGY.md](STRATEGY.md).

## Layout

- `main.ts` — entrypoint, run by the grader as `node /bot/main.ts` (Node 22).
- `strategy.ts` — the strategy (original code, written from scratch).
- `vendor/makefun-bot.ts` — the kit's SDK shim, vendored byte-identical as the kit instructs.
- `LICENSE` — MIT (`SPDX-License-Identifier: MIT`).

## Local backtest

With the competition kit unpacked next to this repo, the dev window can be replayed with the kit's own simulator (see `STRATEGY.md` for the exact commands and results).
