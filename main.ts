// Tidepool: a regime-gated cross-sectional mean-reversion bot for hourly Solana bars.
//
// Idea, from the dev window's own shape: hourly moves in this universe partly
// snap back over the next half day, and the whole basket trends together. So
// every 12 bars the bot ranks symbols by how far they have lagged over the
// last 6 and 24 hours (the laggards are the buys), takes the four cheapest,
// and scales total exposure by the basket's own 12-hour drift: fully in when
// the median symbol is rising, mostly cash when it is falling hard. That
// keeps most of a rally (four names at the 25% weight cap is the whole book)
// while sitting out most of a slide, which is what beating buy-and-hold over
// a 72-hour window actually requires.
//
// Orders fill at the next bar's open and a sell's proceeds cannot fund a buy
// in the same reply, so a rotation is two steps: sells on the decision bar,
// buys on the bar after, once the cash has landed.

import { runBars } from './vendor/makefun-bars.ts';
import type { BarsState, OrderInput } from './vendor/makefun-bars.ts';

const LOOK_FAST = 6; // hours of lag that matter most
const LOOK_SLOW = 24; // hours of lag that confirm it
const W_FAST = 0.75;
const PICKS = 4; // 4 x 25% weight cap = a full book when the regime says go
const REBALANCE_EVERY = 12; // bars between decisions
const FIRST_DECISION_BARS = 13; // closes needed before the first decision
const SLIPPAGE_BPS = 300; // room for a fast hour between decision and fill

// closes[seq] per symbol, carried forward across a missing bar.
const closes = new Map<string, number[]>();
let decided = false;
let pendingTarget: Map<string, number> | null = null; // symbol -> target weight

function priceOf(state: BarsState, symbol: string): number | null {
  const bar = state.latest.get(symbol);
  const meta = state.symbols.get(symbol);
  if (!bar || !meta) return null;
  return Number(BigInt(bar.c)) / 10 ** meta.price_scale;
}

function ret(symbol: string, seq: number, look: number): number {
  const series = closes.get(symbol);
  if (!series) return 0;
  const now = series[seq];
  const then = series[Math.max(0, seq - look)];
  if (!now || !then) return 0;
  return now / then - 1;
}

function median(xs: number[]): number {
  const sorted = [...xs].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

// Total exposure from the basket's median 12-hour drift.
function exposureFor(medianDrift: number): number {
  if (medianDrift > 0.005) return 1.0;
  if (medianDrift > -0.01) return 0.6;
  if (medianDrift > -0.03) return 0.3;
  return 0.15;
}

function decideTarget(state: BarsState): Map<string, number> {
  const symbols = [...state.symbols.keys()].filter((s) => closes.has(s));
  const drift = median(symbols.map((s) => ret(s, state.seq, 12)));
  const exposure = exposureFor(drift);
  const lag = (s: string) =>
    -(W_FAST * ret(s, state.seq, LOOK_FAST) + (1 - W_FAST) * ret(s, state.seq, LOOK_SLOW));
  const picks = symbols.sort((a, b) => lag(b) - lag(a)).slice(0, PICKS);
  const weight = Math.min(0.25, exposure / PICKS);
  return new Map(picks.map((s) => [s, weight]));
}

// Orders that move the book toward target. Sells go first; buys are capped by
// cash actually on hand, since same-reply sell proceeds do not fund them.
// Returns the orders plus whether buys were left unfunded for the next bar.
function ordersToward(
  state: BarsState,
  target: Map<string, number>,
): { orders: OrderInput[]; buysDeferred: boolean } {
  const orders: OrderInput[] = [];
  const equity = Number(state.equity);
  const minTrade = Math.max(25_000_000, equity / 400); // $25 or 0.25% of equity, in quote units
  let cashLeft = Number(state.cash) * 0.995;
  let buysDeferred = false;

  for (const [symbol, pos] of state.positions) {
    const value = Number(state.value(symbol, pos.qty));
    const want = (target.get(symbol) ?? 0) * equity;
    if (value - want > minTrade && value > 0) {
      const sellQty = (pos.qty * BigInt(Math.round(((value - want) / value) * 10_000))) / 10_000n;
      if (sellQty > 0n) {
        orders.push({ side: 'sell', symbol, qty: sellQty, max_slippage_bps: SLIPPAGE_BPS });
      }
    }
  }

  for (const [symbol, weight] of target) {
    const held = state.positions.get(symbol);
    const value = held ? Number(state.value(symbol, held.qty)) : 0;
    const want = weight * equity;
    const room = Number(state.weightRoom(symbol));
    let buy = Math.min(want - value, room, cashLeft);
    // Do not pay more than ~80 bps of pool impact for one fill: shrink the
    // order instead, the next rebalance can top it up if depth returns.
    if (buy > 0) {
      const impact = state.impactBps(symbol, BigInt(Math.floor(buy)));
      if (impact !== null && impact > 80n) buy = (buy * 80) / Number(impact);
    }
    if (want - value > minTrade) {
      if (buy > minTrade) {
        orders.push({
          side: 'buy',
          symbol,
          notional_quote_units: BigInt(Math.floor(buy)),
          max_slippage_bps: SLIPPAGE_BPS,
        });
        cashLeft -= buy;
      }
      if (buy < want - value - minTrade) buysDeferred = true;
    }
  }
  return { orders, buysDeferred };
}

await runBars({
  onBatch(state) {
    for (const symbol of state.symbols.keys()) {
      const price = priceOf(state, symbol);
      if (price === null) continue;
      let series = closes.get(symbol);
      if (!series) closes.set(symbol, (series = []));
      const last = series.length ? series[series.length - 1]! : price;
      while (series.length < state.seq) series.push(last);
      series[state.seq] = price;
    }
    if (state.warmingUp) return [];

    // Second step of a rotation: yesterday's sells have landed as cash.
    if (pendingTarget) {
      const target = pendingTarget;
      pendingTarget = null;
      return ordersToward(state, target).orders;
    }

    const tradableSeq = state.seq - state.warmupBars;
    const barsSeen = state.seq + 1;
    const isDecision =
      barsSeen >= FIRST_DECISION_BARS && (!decided || tradableSeq % REBALANCE_EVERY === 0);
    if (!isDecision) return [];
    decided = true;

    const target = decideTarget(state);
    const { orders, buysDeferred } = ordersToward(state, target);
    if (buysDeferred) pendingTarget = target;
    return orders;
  },
});
