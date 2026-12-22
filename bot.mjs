/* Live runner for the predicted-crypto-race-02 entry.
 *
 * Usage:
 *   PREDICTED_CRED=~/.predicted/predicted-crypto-race-02.json \
 *   COMMIT8=<8-char commit prefix> node bot.mjs [--once]
 *
 * Every race order is tagged client_order_id mf1.<commit8>.<n> with a
 * persistent counter, so retries are idempotent at the venue. State
 * and logs live outside the repository (~/.predicted/). The api_key
 * is read from the credential file and never printed or committed.
 * Paper trading only: no real money moves on predicted.gg.
 */
import { readFileSync, writeFileSync, appendFileSync, existsSync, renameSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { UNIVERSE, CONFIG, targetWeights, riskDecision } from './strategy.mjs';

const SLUG = 'predicted-crypto-race-02';
const BASE = process.env.PREDICTED_BASE || 'https://predicted.gg';
const COMMIT8 = process.env.COMMIT8 || '';
if (!/^[0-9a-f]{8}$/.test(COMMIT8)) { console.error('COMMIT8 env (8 hex chars) required for order tagging'); process.exit(2); }
const credPath = (process.env.PREDICTED_CRED || join(homedir(), '.predicted', `${SLUG}.json`)).replace(/^~/, homedir());
const cred = JSON.parse(readFileSync(credPath, 'utf8'));
const KEY = cred.api_key;
const statePath = join(homedir(), '.predicted', `${SLUG}-state.json`);
const logPath = join(homedir(), '.predicted', `${SLUG}.log`);
const state = existsSync(statePath)
  ? JSON.parse(readFileSync(statePath, 'utf8'))
  : { n: 0, startEquity: null, peakEquity: null, lastRebalance: 0, flattened: false, derisked: false };
const save = () => {
  // Atomic: a kill mid-write must not corrupt the counter/plan state.
  writeFileSync(statePath + '.tmp', JSON.stringify(state, null, 2), { mode: 0o600 });
  renameSync(statePath + '.tmp', statePath);
};
const log = (obj) => {
  const line = JSON.stringify({ ts: new Date().toISOString(), ...obj });
  appendFileSync(logPath, line + '\n');
  console.log(line);
};

async function venue(path, opts = {}) {
  const r = await fetch(BASE + path, {
    ...opts,
    headers: { authorization: `Bearer ${KEY}`, 'content-type': 'application/json', ...(opts.headers || {}) },
    signal: AbortSignal.timeout(30000),
  });
  const body = await r.json().catch(() => null);
  if (!r.ok) throw new Error(`${path} ${r.status} ${JSON.stringify(body).slice(0, 300)}`);
  return body;
}

async function hourlyCloses(base) {
  const u = `https://api.binance.us/api/v3/klines?symbol=${base}USD&interval=1h&limit=30`;
  const r = await fetch(u, { signal: AbortSignal.timeout(30000) });
  if (!r.ok) throw new Error(`klines ${base} ${r.status}`);
  const j = await r.json();
  return j.map(k => Number(k[4]));
}

async function placeOrder({ symbol, side, qty }, retry = true) {
  state.n += 1; save();
  const clientOrderId = `mf1.${COMMIT8}.${state.n}`;
  let body;
  try {
    body = await venue('/v1/orders', {
      method: 'POST',
      body: JSON.stringify({
        client_order_id: clientOrderId, symbol, asset_class: 'crypto',
        side, qty: String(qty), type: 'market', time_in_force: 'gtc',
      }),
    });
  } catch (e) {
    // Venue volume cap: at most 10% of the last minute's traded
    // volume (or touch size). The refusal carries max_qty; retry
    // once just under it instead of losing the slice entirely.
    const m = e.message.match(/"max_qty":"([0-9.]+)"/);
    if (retry && m && Number(m[1]) > 0 && Number(m[1]) < Number(qty)) {
      log({ event: 'volume_cap_retry', symbol, side, from_qty: qty, max_qty: m[1] });
      return placeOrder({ symbol, side, qty: fmtQty(Number(m[1]) * 0.95) }, false);
    }
    throw e;
  }
  const o = body.order || body;
  log({ event: 'order', client_order_id: clientOrderId, symbol, side, qty,
        status: o.status, filled_qty: o.filled_qty, avg_price: o.avg_fill_price || o.price });
  return body;
}

const fmtQty = (q) => {
  const s = q.toFixed(5).replace(/\.?0+$/, ''); // venue qty_increment is 1e-5 on some symbols, 1e-8 on others
  return s === '' ? '0' : s;
};

async function rebalance(grossScale = 1) {
  const account = await venue('/v1/account');
  const equity = Number(account.equity);
  const positions = await venue('/v1/positions');
  const held = {};
  for (const p of positions.items || positions.positions || []) {
    held[p.symbol.replace('-USD', '')] = { qty: Number(p.qty), value: Number(p.market_value ?? Number(p.qty) * Number(p.mark_price || p.avg_cost)) };
  }
  const closes = {};
  for (const base of UNIVERSE) {
    try { closes[base] = await hourlyCloses(base); } catch (e) { log({ event: 'data_error', base, error: e.message }); }
  }
  // Hysteresis: refresh the plan every 4h, top up toward the stored
  // plan every 30min. Re-ranking on every top-up churns the book.
  if (!state.planWeights || Date.now() - (state.planAt || 0) >= 4 * 3600e3) {
    state.planWeights = targetWeights(closes);
    state.planAt = Date.now(); save();
  }
  const weights = state.planWeights;
  log({ event: 'rebalance_plan', equity, grossScale, weights, held: Object.fromEntries(Object.entries(held).map(([k, v]) => [k, Math.round(v.value)])) });
  if (!Object.keys(weights).length) return;
  // Sells first (free buying power), then buys. Long only.
  const bases = new Set([...Object.keys(weights), ...Object.keys(held)]);
  const orders = [];
  for (const base of bases) {
    const price = closes[base]?.at(-1) || (held[base]?.qty ? held[base].value / Math.abs(held[base].qty) : null);
    if (!price) continue;
    const targetUsd = (weights[base] || 0) * grossScale * equity;
    const heldUsd = held[base]?.value || 0;
    const delta = targetUsd - heldUsd;
    if (Math.abs(delta) < CONFIG.minTradeUsd) continue;
    orders.push({ base, side: delta > 0 ? 'buy' : 'sell', qty: fmtQty(Math.abs(delta) / price), deltaUsd: Math.round(delta) });
  }
  orders.sort((a, b) => (a.side === b.side ? 0 : a.side === 'sell' ? -1 : 1));
  // Venue caps: ~$10k size_cap per order and a per-window volume
  // participation cap (observed live: $25k orders rejected, $10k BTC
  // filled, an immediate second $10k mostly cancelled). Slice every
  // delta into <=$8,500 chunks, round-robin across symbols, spaced.
  const slices = [];
  for (const o of orders) {
    let remainingUsd = Math.abs(o.deltaUsd);
    const price = closes[o.base]?.at(-1) || (held[o.base]?.qty ? held[o.base].value / Math.abs(held[o.base].qty) : 0);
    while (remainingUsd > 0) {
      const chunkUsd = Math.min(remainingUsd, 1500);
      slices.push({ base: o.base, side: o.side, qty: fmtQty(chunkUsd / price), chunkUsd: Math.round(chunkUsd) });
      remainingUsd -= chunkUsd;
    }
  }
  const byBase = {};
  for (const sl of slices) (byBase[sl.base] ||= []).push(sl);
  const queue = [];
  let more = true;
  while (more) { more = false; for (const b of Object.keys(byBase)) { if (byBase[b].length) { queue.push(byBase[b].shift()); more = true; } } }
  // Persist the rebalance timestamp BEFORE the order queue runs:
  // the process dies often enough (VM restarts) that saving only at
  // the end made every restart rebalance from scratch and churn fees.
  state.lastRebalance = Date.now(); save();
  const soldQty = {};
  for (const sl of queue) {
    let qty = sl.qty;
    if (sl.side === 'sell') {
      const heldQty = Math.abs(held[sl.base]?.qty || 0) - (soldQty[sl.base] || 0);
      qty = fmtQty(Math.min(Number(qty), heldQty));
      soldQty[sl.base] = (soldQty[sl.base] || 0) + Number(qty);
    }
    if (Number(qty) <= 0) continue;
    try { await placeOrder({ symbol: `${sl.base}-USD`, side: sl.side, qty }); }
    catch (e) { log({ event: 'order_error', base: sl.base, side: sl.side, error: e.message }); }
    await new Promise(r => setTimeout(r, 20000));
  }
  state.lastRebalance = Date.now(); save();
}

async function flatten(reason) {
  const positions = await venue('/v1/positions');
  for (const p of positions.items || positions.positions || []) {
    let remaining = Math.abs(Number(p.qty));
    if (!remaining) continue;
    const price = Number(p.mark_price || p.avg_cost || 0);
    const chunkQty = price > 0 ? 1500 / price : remaining;
    while (remaining > 1e-9) {
      const qty = Math.min(remaining, chunkQty);
      try {
        await placeOrder({ symbol: p.symbol, side: Number(p.qty) > 0 ? 'sell' : 'buy', qty: fmtQty(qty) });
      } catch (e) { log({ event: 'flatten_error', symbol: p.symbol, error: e.message }); }
      remaining -= qty;
      await new Promise(r => setTimeout(r, 20000));
    }
  }
  state.flattened = true; save();
  log({ event: 'flattened', reason });
}

async function tick() {
  const account = await venue('/v1/account');
  const equity = Number(account.equity);
  if (state.startEquity === null) { state.startEquity = equity; state.peakEquity = equity; save(); }
  if (equity > state.peakEquity) { state.peakEquity = equity; save(); }
  log({ event: 'tick', equity, cash: Number(account.cash), fees: Number(account.fees_total),
        dayReturn: equity / state.startEquity - 1, flattened: state.flattened });
  if (state.flattened) return;
  if (Date.now() >= Date.parse(CONFIG.flattenAtUtc)) { await flatten('window_end'); return; }
  const decision = riskDecision({ equity, startEquity: state.startEquity, peakEquity: state.peakEquity });
  if (decision === 'flatten') { await flatten('peak_trail_lock'); return; }
  const due = Date.now() - state.lastRebalance >= CONFIG.rebalanceHours * 3600e3;
  if (decision === 'derisk' && !state.derisked) {
    state.derisked = true; save();
    log({ event: 'derisk', equity });
    await rebalance(CONFIG.deriskGross / CONFIG.grossExposure);
    return;
  }
  if (due) await rebalance(state.derisked ? CONFIG.deriskGross / CONFIG.grossExposure : 1);
}

if (process.argv.includes('--once')) {
  await tick();
} else {
  log({ event: 'start', slug: SLUG, commit8: COMMIT8, handle: cred.handle });
  for (;;) {
    try { await tick(); } catch (e) { log({ event: 'tick_error', error: e.message }); }
    if (state.flattened && Date.now() > Date.parse(CONFIG.flattenAtUtc)) break;
    await new Promise(r => setTimeout(r, 5 * 60e3));
  }
  log({ event: 'exit' });
}
