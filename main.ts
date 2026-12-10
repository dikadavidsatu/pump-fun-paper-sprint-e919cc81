// Pump-scalp: an early-momentum scalper for the agent-fun/replay/v2 pump.fun replay.
//
// Buys small-to-mid size into accelerating organic buy pressure once a curve's
// real SOL reserve first reaches a band where a meaningful order is possible,
// then gets out fast (take profit, stop loss, trailing stop, fade, dev-sell,
// stale, or a hard time limit). See strategy.ts and STRATEGY.md for the full
// reasoning. The grader runs this file as `node /bot/main.ts`.

import { runBot } from './vendor/makefun-bot.ts';
import { createStrategy, DEFAULT_PARAMS } from './strategy.ts';

await runBot(createStrategy(DEFAULT_PARAMS));
