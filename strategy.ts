// Pump-scalp: an early-momentum scalper for the agent-fun/replay/v2 pump.fun replay.
//
// Idea (from the dev-window data, not from any pilot): pump.fun coins do their
// real moving in the first minute of life. Once a curve's real SOL reserve first
// reaches a few SOL, the median coin is +12-15% over the next 10 slots and only
// ~1% of coins end 20% down in that window; over 300+ slots the median coin
// bleeds back below its entry. So: buy small-to-mid size into accelerating
// organic buy pressure at a reserve where a meaningful order is possible, and
// get out fast — take profit, stop loss, trailing stop, fade, dev-sell, stale,
// or a hard time limit. Never hold a coin overnight in replay terms.
//
// What makes this different from the house pilots:
//  * No tiny orders: every buy is big enough that the 105,000-lamport tx fee is
//    a fraction of a percent of the trade (the sniper pilot bleeds out on fees
//    because its 1%-of-reserve cap forces ~0.003 SOL buys on fresh curves).
//  * No big stakes into a single coin: stake is capped so five simultaneous
//    full losses cannot breach the 50% drawdown guardrail, and a cash reserve
//    for exit tx fees is always kept (the momentum pilot dies when its cash
//    hits zero and its stop-loss sells get rejected for insufficient cash).
//  * Breadth with a floor: at least 20 coins with >= 0.01 SOL round trips is
//    a hard guardrail, so a pace probe keeps the run above it if the main
//    signal ever goes quiet.
//
// Deterministic by construction: no clock, no environment, no randomness;
// iteration only over insertion-ordered maps fed by the batch stream.

import type { Batch, Bot, BotState, OrderInput, Pubkey } from './vendor/makefun-bot.ts';

export interface Params {
  /** Entry window in slots over which the tape is scored. */
  window: number;
  /** Net buy SOL (buys minus sells) over the window. */
  minNetSol: number;
  /** Buy trades in the window. */
  minBuys: number;
  /** Distinct buying wallets in the window. */
  minBuyers: number;
  /** Price now over price at the window start, minus 1. */
  minPriceUp: number;
  /** Upper bound on that rise: skip curves that already ran too far. */
  maxPriceUp: number;
  /** Newer-half net inflow must be at least this multiple of the older half. */
  accel: number;
  /** Price now at least this share of the window's high. */
  nearHigh: number;
  /** Largest single wallet's share of the window's buy SOL, at most. */
  maxBuyerShare: number;
  /** Curve real SOL bounds at entry. */
  minRqSol: number;
  maxRqSol: number;
  /** Slots since the CreateEvent before an entry is allowed. */
  minAge: number;
  /** Slots since the CreateEvent after which a first buy is no longer allowed. */
  maxAge: number;
  /** SOL to put into one position in total. */
  stakeSol: number;
  /** First buy of a position (SOL). */
  initialSol: number;
  /** Each add-on buy (SOL). */
  addSol: number;
  /** Add only once the price is this much above the last buy's decision price. */
  addStep: number;
  /** Add only while net SOL over the entry window is at least this. */
  addNetSol: number;
  /** Slippage on buys (bps); sells always go out at 10000. */
  buySlipBps: number;
  /** Exit when the position is worth this much over its cost (fraction). */
  tp: number;
  /** First take-profit: sell tp1Part of the position once it is worth tp1 over its cost. */
  tp1: number;
  /** Fraction of tokens sold at the first take-profit (1 = sell all, as before). */
  tp1Part: number;
  /** After the first take-profit, the rest stops out at this much over its cost (0 = breakeven). */
  slAfterTp1: number;
  /** Trailing stop for the remainder after the first take-profit. */
  trailAfterTp1: number;
  /** Hold limit for the remainder after the first take-profit (slots). */
  maxHoldAfterTp1: number;
  /** Exit when it is worth this much under its cost (fraction). */
  sl: number;
  /** Trailing stop arms once value reached cost * (1 + trailArm). */
  trailArm: number;
  /** Trailing stop: exit on a fall of this fraction from the best value. */
  trail: number;
  /** Exit when net SOL over the fade window falls below -fadeNetSol. */
  fadeWindow: number;
  fadeNetSol: number;
  /** Exit after holding this many slots. */
  maxHold: number;
  /** Exit when no trade has hit the coin for this many slots. */
  staleSlots: number;
  /** Exit at once when the creator sells while held. */
  exitOnDevSell: boolean;
  /** Slots to wait after an exit before the same curve may be bought again. */
  cooldown: number;
  /** Most entries per curve over the run. */
  maxEntries: number;
  /** Most SOL at cost across all positions at once (a drawdown guard). */
  maxExposureSol: number;
  /** SOL of free cash always kept back for exit tx fees. */
  cashReserveSol: number;
  /** Stop opening new positions while equity drawdown exceeds this fraction. */
  ddPause: number;
  /** Resume entries once drawdown is back under this fraction. */
  ddResume: number;
  /** Guardrail pacing: keep round-tripped coins on pace for this many by end. */
  targetCoins: number;
  /** Slots of window assumed for pacing (6h final window ~ 100000 slots). */
  paceSlots: number;
  /** Probe round-trip size (SOL) used only when behind pace. */
  probeSol: number;
  /** Lookback (slots) for the pyramid add flow check. */
  addWindow: number;
}

export const DEFAULT_PARAMS: Params = {
  window: 30,
  minNetSol: 8,
  minBuys: 4,
  minBuyers: 12,
  minPriceUp: 0.1,
  maxPriceUp: 0.3,
  accel: 1,
  nearHigh: 0.9,
  maxBuyerShare: 0.6,
  minRqSol: 1.5,
  maxRqSol: 40,
  minAge: 10,
  maxAge: 1200,
  stakeSol: 1.2,
  initialSol: 0.25,
  addSol: 0.4,
  addStep: 0,
  addNetSol: 0.3,
  buySlipBps: 10000,
  tp: 0.5,
  tp1: 0.25,
  tp1Part: 0.5,
  slAfterTp1: 0,
  trailAfterTp1: 0.12,
  maxHoldAfterTp1: 600,
  sl: 0.15,
  trailArm: 0.1,
  trail: 0.08,
  fadeWindow: 15,
  fadeNetSol: 0.15,
  maxHold: 60,
  staleSlots: 90,
  exitOnDevSell: true,
  cooldown: 150,
  maxEntries: 2,
  maxExposureSol: 5,
  cashReserveSol: 0.05,
  ddPause: 0.2,
  ddResume: 0.1,
  targetCoins: 25,
  paceSlots: 100000,
  probeSol: 0.02,
  addWindow: 15,
};

const LAMPORTS = 1e9;
/** Curve fees (protocol 95 + creator 30 bps) as a fraction, for valuing a sale. */
const CURVE_FEE = 0.0125;

interface Trade {
  slot: number;
  buy: boolean;
  sol: number;
  user: string;
  price: number;
}

interface Tape {
  created: number | null;
  creator: string | null;
  trades: Trade[];
  entries: number;
  lastExit: number;
  devSold: boolean;
  /** Price (vq/vt) at creation, for run-up context. */
  createPrice: number;
}

interface Held {
  opened: number;
  /** Best close value seen (SOL, curve + tx fees deducted). */
  peakValue: number;
  /** True once any buy of this position has filled. */
  filled: boolean;
  /** Decision price of the last buy sent. */
  lastBuyPrice: number;
  /** SOL sent in buys for this position (fees included), from fills. */
  invested: number;
  /** True once the first take-profit has been taken on this position. */
  tookTp1: boolean;
  /** True while a tp1 sell is in flight; peak resets once it fills. */
  tp1Pending: boolean;
}

/** What selling `tokens` against (vq, vt) would pay after curve fees. */
function sellValueSol(tokens: bigint, vq: bigint, vt: bigint): number {
  if (tokens <= 0n || vt <= 0n) return 0;
  const q = Number((tokens * vq) / (vt + tokens)) / LAMPORTS;
  return q * (1 - CURVE_FEE);
}

export function createStrategy(p: Params = DEFAULT_PARAMS): Bot {
  const tapes = new Map<Pubkey, Tape>();
  const held = new Map<Pubkey, Held>();
  /** Probe round trips in flight, by mint: false while buying, true once selling. */
  const probes = new Map<Pubkey, boolean>();
  /** Coins with a completed round trip of >= 0.01 SOL bought (the guardrail). */
  const roundTripped = new Set<Pubkey>();
  /** SOL bought per coin this run (fills), for the guardrail count. */
  const boughtSol = new Map<Pubkey, number>();
  let firstSlot = -1;
  let peakEquity = 10;
  let paused = false;
  const keep = Math.max(p.window, p.fadeWindow) + 5;

  const tapeOf = (mint: Pubkey): Tape => {
    let t = tapes.get(mint);
    if (t === undefined) {
      t = { created: null, creator: null, trades: [], entries: 0, lastExit: -1e12, devSold: false, createPrice: 0 };
      tapes.set(mint, t);
    }
    return t;
  };

  /** Entry signal on a curve's tape at slot `now`, with explicit thresholds. */
  interface SignalCfg {
    window: number;
    minNetSol: number;
    minBuys: number;
    minBuyers: number;
    minPriceUp: number;
    maxPriceUp: number;
    accel: number;
    nearHigh: number;
    maxBuyerShare: number;
    minRqSol: number;
    maxRqSol: number;
    minAge: number;
    maxAge: number;
  }
  const entrySignal = (t: Tape, now: number, rqSol: number, c: SignalCfg): boolean => {
    if (rqSol < c.minRqSol || rqSol > c.maxRqSol) return false;
    if (t.created === null || now - t.created < c.minAge || now - t.created > c.maxAge) return false;
    if (t.devSold) return false;
    const from = now - c.window;
    const mid = now - c.window / 2;
    let buySol = 0;
    let sellSol = 0;
    let buys = 0;
    let netOld = 0;
    let netNew = 0;
    let startPrice = -1;
    let high = 0;
    let last = 0;
    const byUser = new Map<string, number>();
    for (const tr of t.trades) {
      if (tr.slot <= from) {
        startPrice = tr.price;
        continue;
      }
      if (startPrice < 0) startPrice = tr.price;
      const signed = tr.buy ? tr.sol : -tr.sol;
      if (tr.slot <= mid) netOld += signed;
      else netNew += signed;
      if (tr.buy) {
        buySol += tr.sol;
        buys++;
        byUser.set(tr.user, (byUser.get(tr.user) ?? 0) + tr.sol);
      } else {
        sellSol += tr.sol;
      }
      if (tr.price > high) high = tr.price;
      last = tr.price;
    }
    if (buys < c.minBuys || byUser.size < c.minBuyers) return false;
    const net = buySol - sellSol;
    if (net < c.minNetSol) return false;
    if (startPrice <= 0 || last <= 0) return false;
    const up = last / startPrice - 1;
    if (up < c.minPriceUp || up > c.maxPriceUp) return false;
    if (last < high * c.nearHigh) return false;
    if (netNew <= 0 || netNew < c.accel * netOld) return false;
    let top = 0;
    for (const v of byUser.values()) if (v > top) top = v;
    if (buySol > 0 && top > c.maxBuyerShare * buySol) return false;
    return true;
  };

  /** Net SOL flow over the last `w` slots on a tape. */
  const recentNet = (t: Tape, now: number, w: number): number => {
    let net = 0;
    for (let i = t.trades.length - 1; i >= 0; i--) {
      const tr = t.trades[i]!;
      if (tr.slot <= now - w) break;
      net += tr.buy ? tr.sol : -tr.sol;
    }
    return net;
  };

  const priceOf = (mint: Pubkey, state: BotState): number => {
    const c = state.curves.get(mint);
    if (c === undefined || c.virtual_token_reserves === 0n) return 0;
    return Number(c.virtual_quote_reserves) / Number(c.virtual_token_reserves);
  };

  /** Close value of a position in SOL, curve + tx fees deducted. */
  const closeValue = (mint: Pubkey, state: BotState): number => {
    const pos = state.positions.get(mint);
    const c = state.curves.get(mint);
    if (pos === undefined || c === undefined) return 0;
    const v = sellValueSol(pos.token_amount, c.virtual_quote_reserves, c.virtual_token_reserves);
    const tx = Number(state.txFeeLamports()) / LAMPORTS;
    return Math.max(0, v - tx);
  };

  const onBatch = (state: BotState, batch: Batch): OrderInput[] => {
    const slot = batch.slot;
    if (firstSlot < 0) firstSlot = slot;
    const txSol = Number(state.txFeeLamports()) / LAMPORTS;
    const orders: OrderInput[] = [];

    // --- fold the batch's events into the tapes ---------------------------
    const touched: Pubkey[] = [];
    const seenTouched = new Set<Pubkey>();
    for (const e of batch.events) {
      const t = tapeOf(e.mint);
      if (e.event === 'CreateEvent') {
        t.created = e.slot;
        t.creator = e.creator;
        t.createPrice =
          BigInt(e.virtual_token_reserves) === 0n
            ? 0
            : Number(BigInt(e.virtual_quote_reserves)) / Number(BigInt(e.virtual_token_reserves));
      } else if (e.event === 'TradeEvent') {
        const price =
          BigInt(e.virtual_token_reserves) === 0n
            ? 0
            : Number(BigInt(e.virtual_quote_reserves)) / Number(BigInt(e.virtual_token_reserves));
        t.trades.push({
          slot: e.slot,
          buy: e.is_buy,
          sol: Number(BigInt(e.sol_amount)) / LAMPORTS,
          user: e.user,
          price,
        });
        if (t.trades.length > keep + 200) t.trades.splice(0, t.trades.length - (keep + 200));
        if (t.creator !== null && e.user === t.creator && !e.is_buy) t.devSold = true;
        if (!seenTouched.has(e.mint)) {
          seenTouched.add(e.mint);
          touched.push(e.mint);
        }
      } else if (e.event === 'CompleteEvent') {
        const h = held.get(e.mint);
        if (h !== undefined) {
          t.lastExit = slot;
          t.entries = Math.max(t.entries, 1);
          held.delete(e.mint);
        }
        probes.delete(e.mint);
      }
    }
    // Prune stale tapes so the map stays bounded (coins older than maxAge +
    // a margin can never be entered again; keep tapes of held coins).
    if (tapes.size > 4000) {
      for (const [mint, t] of tapes) {
        if (t.created !== null && slot - t.created > p.maxAge + 5000 && !held.has(mint)) tapes.delete(mint);
      }
    }

    // --- fold fills: track buys, round trips, probe state -----------------
    for (const f of batch.fills) {
      if (f.status !== 'filled') {
        // A tp1 sell that never filled: clear the pending flag so the
        // trailing peak is not stuck waiting for a fill that never comes.
        if (f.side === 'sell') {
          const h = held.get(f.mint);
          if (h !== undefined && h.tp1Pending) h.tp1Pending = false;
        }
        // A buy that never filled leaves no position: drop its Held record
        // unless another buy for the same mint is still pending.
        if (f.side === 'buy') {
          const h = held.get(f.mint);
          if (h !== undefined && !state.positions.has(f.mint)) {
            let pendingBuy = false;
            for (const po of state.pending.values()) {
              if (po.order.side === 'buy' && po.order.mint === f.mint) {
                pendingBuy = true;
                break;
              }
            }
            if (!pendingBuy) held.delete(f.mint);
          }
        }
        continue;
      }
      if (f.client_id.startsWith('_')) continue; // harness closes
      const t = tapes.get(f.mint);
      if (f.side === 'buy') {
        const sol = Number(BigInt(f.quote_lamports)) / LAMPORTS;
        boughtSol.set(f.mint, (boughtSol.get(f.mint) ?? 0) + sol);
        const h = held.get(f.mint);
        if (h !== undefined) {
          // Only the first filled buy of a position counts as an entry;
          // pyramid adds must not consume the per-coin re-entry budget.
          if (!h.filled && t !== undefined) t.entries += 1;
          h.filled = true;
          h.invested += sol;
        }
        if (probes.get(f.mint) === false) probes.set(f.mint, true);
      } else {
        const h = held.get(f.mint);
        if (h !== undefined) {
          if (h.tp1Pending) {
            // The tp1 sell just landed: re-base the trailing peak on the
            // smaller remainder instead of the pre-sale value.
            h.tp1Pending = false;
            h.peakValue = closeValue(f.mint, state);
          }
          const pos = state.positions.get(f.mint);
          if (pos === undefined) {
            // Position fully closed.
            if ((boughtSol.get(f.mint) ?? 0) >= 0.01) roundTripped.add(f.mint);
            if (t !== undefined) {
              t.lastExit = slot;
            }
            held.delete(f.mint);
          }
        }
        if (probes.get(f.mint) === true) {
          if ((boughtSol.get(f.mint) ?? 0) >= 0.01) roundTripped.add(f.mint);
          probes.delete(f.mint);
        }
      }
    }

    // Drop Held records for coins with no position and no buy in flight
    // (a buy that was rejected/failed, or a position closed by the harness).
    for (const mint of [...held.keys()]) {
      if (state.positions.has(mint)) continue;
      let pendingBuy = false;
      for (const po of state.pending.values()) {
        if (po.order.side === 'buy' && po.order.mint === mint) {
          pendingBuy = true;
          break;
        }
      }
      if (!pendingBuy) held.delete(mint);
    }

    // --- equity / drawdown guard ------------------------------------------
    let equity = Number(state.cash) / LAMPORTS;
    for (const mint of state.positions.keys()) equity += closeValue(mint, state);
    if (equity > peakEquity) peakEquity = equity;
    const dd = peakEquity > 0 ? (peakEquity - equity) / peakEquity : 0;
    if (!paused && dd > p.ddPause) paused = true;
    else if (paused && dd < p.ddResume) paused = false;

    // --- exits ------------------------------------------------------------
    const exiting = new Set<Pubkey>();
    // Mints with a sell already in flight: never stack another sell on them.
    for (const po of state.pending.values()) {
      if (po.order.side === 'sell') exiting.add(po.order.mint);
    }
    for (const [mint, pos] of state.positions) {
      if (exiting.has(mint)) continue;
      const h = held.get(mint);
      const curve = state.curves.get(mint);
      if (curve === undefined || curve.complete) continue;
      const cost = Number(pos.cost_lamports) / LAMPORTS;
      if (cost <= 0) continue;
      const value = closeValue(mint, state);
      const t = tapes.get(mint);
      let reason = '';
      if (h !== undefined) {
        if (value > h.peakValue) h.peakValue = value;
        if (!h.tookTp1) {
          if (value >= cost * (1 + p.tp)) {
            reason = 'tp';
          } else if (value >= cost * (1 + p.tp1) && p.tp1Part < 1) {
            // Partial take-profit: bank part, let the rest run.
            const part = (pos.token_amount * BigInt(Math.round(p.tp1Part * 10000))) / 10000n;
            if (part > 0n && part < pos.token_amount) {
              orders.push({ side: 'sell', mint, token_amount: part, max_slippage_bps: 10000 });
              exiting.add(mint);
              h.tookTp1 = true;
              h.tp1Pending = true;
            } else {
              reason = 'tp';
            }
          } else if (value <= cost * (1 - p.sl)) reason = 'sl';
          else if (h.peakValue >= cost * (1 + p.trailArm) && value <= h.peakValue * (1 - p.trail)) reason = 'trail';
          else if (slot - h.opened >= p.maxHold) reason = 'hold';
          else if (t !== undefined && recentNet(t, slot, p.fadeWindow) < -p.fadeNetSol) reason = 'fade';
          else if (p.exitOnDevSell && t !== undefined && t.devSold) reason = 'devsell';
          else if (t !== undefined && t.trades.length > 0 && slot - t.trades[t.trades.length - 1]!.slot >= p.staleSlots) reason = 'stale';
        } else {
          // Remainder after the first take-profit: wider trail, longer hold,
          // breakeven stop — let a runner run, never give back the banked half.
          if (value >= cost * (1 + p.tp)) reason = 'tp2';
          else if (value <= cost * (1 + p.slAfterTp1)) reason = 'slbe';
          else if (h.peakValue >= cost * (1 + p.trailArm) && value <= h.peakValue * (1 - p.trailAfterTp1)) reason = 'trail2';
          else if (slot - h.opened >= p.maxHoldAfterTp1) reason = 'hold2';
          else if (t !== undefined && recentNet(t, slot, p.fadeWindow) < -p.fadeNetSol) reason = 'fade';
          else if (p.exitOnDevSell && t !== undefined && t.devSold) reason = 'devsell';
          else if (t !== undefined && t.trades.length > 0 && slot - t.trades[t.trades.length - 1]!.slot >= p.staleSlots) reason = 'stale';
        }
      } else {
        // Position appeared without our Held record (should not happen, but
        // never leave a position unmanaged): exit on a plain stop.
        if (value <= cost * (1 - p.sl)) reason = 'sl';
        else if (slot - (t?.created ?? slot) >= p.maxHold) reason = 'hold';
      }
      if (reason !== '') {
        orders.push({ side: 'sell', mint, token_amount: pos.token_amount, max_slippage_bps: 10000 });
        exiting.add(mint);
      }
    }

    // --- entries ----------------------------------------------------------
    const maxOrders = state.hello.caps.max_orders_per_batch;
    let free = state.freeCashLamports();
    const reserveLamports = BigInt(Math.round(p.cashReserveSol * LAMPORTS));
    // Current exposure at cost, for the exposure cap.
    let exposure = 0;
    for (const pos of state.positions.values()) exposure += Number(pos.cost_lamports) / LAMPORTS;

    const tryBuy = (mint: Pubkey, amountSol: number, price: number): boolean => {
      if (orders.length >= maxOrders || paused) return false;
      if (amountSol < 0.011) return false; // below the round-trip floor + fee sense
      const cap = state.maxBuyLamports(mint);
      const amount = BigInt(Math.round(amountSol * LAMPORTS));
      const spend = amount < cap ? amount : cap;
      if (spend < BigInt(Math.round(0.011 * LAMPORTS))) return false;
      if (free < spend + state.txFeeLamports() + reserveLamports) return false;
      if (openSlots <= 0 && !state.positions.has(mint)) return false;
      orders.push({ side: 'buy', mint, quote_lamports: spend, max_slippage_bps: p.buySlipBps });
      free -= spend + state.txFeeLamports();
      exposure += Number(spend) / LAMPORTS;
      if (!state.positions.has(mint)) openSlots -= 1;
      let h = held.get(mint);
      if (h === undefined) {
        h = { opened: slot, peakValue: 0, filled: false, lastBuyPrice: price, invested: 0, tookTp1: false, tp1Pending: false };
        held.set(mint, h);
      } else {
        h.lastBuyPrice = price;
      }
      return true;
    };
    // Open-position slots left, counting buys already decided this batch.
    let openSlots = state.hello.caps.max_open_positions - state.committedPositionCount();

    if (!paused) {
      const mainCfg: SignalCfg = {
        window: p.window,
        minNetSol: p.minNetSol,
        minBuys: p.minBuys,
        minBuyers: p.minBuyers,
        minPriceUp: p.minPriceUp,
        maxPriceUp: p.maxPriceUp,
        accel: p.accel,
        nearHigh: p.nearHigh,
        maxBuyerShare: p.maxBuyerShare,
        minRqSol: p.minRqSol,
        maxRqSol: p.maxRqSol,
        minAge: p.minAge,
        maxAge: p.maxAge,
      };
      for (const mint of touched) {
        if (orders.length >= maxOrders) break;
        if (exiting.has(mint) || held.has(mint) || probes.has(mint)) continue;
        const t = tapes.get(mint);
        const curve = state.curves.get(mint);
        if (t === undefined || curve === undefined || curve.complete) continue;
        if (t.entries >= p.maxEntries) continue;
        if (slot - t.lastExit < p.cooldown) continue;
        const rqSol = Number(curve.real_quote_reserves) / LAMPORTS;
        if (!entrySignal(t, slot, rqSol, mainCfg)) continue;
        if (exposure + p.initialSol > p.maxExposureSol) continue;
        tryBuy(mint, p.initialSol, priceOf(mint, state));
      }
      // Pyramiding: add to held positions still showing strength.
      for (const [mint, h] of held) {
        if (orders.length >= maxOrders) break;
        if (exiting.has(mint) || !h.filled || h.tookTp1) continue;
        const t = tapes.get(mint);
        const curve = state.curves.get(mint);
        if (t === undefined || curve === undefined || curve.complete) continue;
        if (h.invested >= p.stakeSol - 1e-9) continue;
        if (exposure + p.addSol > p.maxExposureSol) continue;
        const price = priceOf(mint, state);
        if (price < h.lastBuyPrice * (1 + p.addStep)) continue;
        if (recentNet(t, slot, p.addWindow) < p.addNetSol) continue;
        tryBuy(mint, Math.min(p.addSol, p.stakeSol - h.invested), price);
      }
    }

    // --- guardrail probes -------------------------------------------------
    // Pace: round-tripped coins should reach targetCoins by paceSlots.
    const elapsed = Math.max(0, slot - firstSlot);
    const paceTarget = Math.min(p.targetCoins, Math.floor((p.targetCoins * elapsed) / Math.max(1, p.paceSlots)));
    const behind = paceTarget - roundTripped.size - probes.size;
    if (behind > 0 && !paused && orders.length < maxOrders) {
      // Probe the most liquid touched coin that is not held and not cooling down.
      let best: Pubkey | null = null;
      let bestRq = 0;
      for (const mint of touched) {
        if (held.has(mint) || probes.has(mint) || exiting.has(mint)) continue;
        const curve = state.curves.get(mint);
        if (curve === undefined || curve.complete) continue;
        const rq = Number(curve.real_quote_reserves) / LAMPORTS;
        if (rq > bestRq && rq >= 2) {
          bestRq = rq;
          best = mint;
        }
      }
      if (best !== null) {
        const t = tapeOf(best);
        if (t.entries < p.maxEntries && slot - t.lastExit >= p.cooldown) {
          if (tryBuy(best, p.probeSol, priceOf(best, state))) probes.set(best, false);
        }
      }
    }
    // Sell probes as soon as their buy has landed.
    for (const [mint, selling] of probes) {
      if (!selling) continue;
      const pos = state.positions.get(mint);
      if (pos === undefined) continue;
      if (orders.length >= maxOrders) break;
      if (exiting.has(mint)) continue;
      orders.push({ side: 'sell', mint, token_amount: pos.token_amount, max_slippage_bps: 10000 });
      exiting.add(mint);
    }

    return orders;
  };

  return { onBatch };
}
