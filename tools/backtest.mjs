/* Honest walk-forward-ish backtest on Binance US hourly klines.
   Signal at bar t uses closes up to t; weights earn returns t -> t+rebal.
   No lookahead. Costs charged on turnover. This measures the *shape* of
   daily returns for tournament sizing; it does not promise race rank. */
const UNIVERSE = ['AAVE','ADA','ALGO','AVAX','BTC','DOGE','ETH','HYPE','LINK','LTC','NEAR','PEPE','SOL','SUI','TRX','UNI','XLM','XRP','ZEC'];
const COST = Number(process.env.COST_BPS || 15) / 10000;

async function klines(base) {
  const u = `https://api.binance.us/api/v3/klines?symbol=${base}USD&interval=1h&limit=1000`;
  const r = await fetch(u, { signal: AbortSignal.timeout(30000) });
  if (!r.ok) throw new Error(base + ' ' + r.status);
  const j = await r.json();
  return j.map(k => ({ t: k[0], c: Number(k[4]) }));
}
const series = {};
for (const b of UNIVERSE) { series[b] = await klines(b); }
const times = series.BTC.map(x => x.t);
const close = {}; for (const b of UNIVERSE) close[b] = new Map(series[b].map(x => [x.t, x.c]));
console.log('bars', times.length, 'from', new Date(times[0]).toISOString(), 'to', new Date(times.at(-1)).toISOString(), 'cost_bps', COST*10000);

function scoreAt(b, idx, L) {
  const t = times[idx], t0 = times[idx - L];
  const c1 = close[b].get(t), c0 = close[b].get(t0);
  if (!c1 || !c0) return null;
  let rets = [];
  for (let i = idx - L + 1; i <= idx; i++) {
    const a = close[b].get(times[i - 1]), d = close[b].get(times[i]);
    if (a && d) rets.push(Math.log(d / a));
  }
  if (rets.length < L * 0.8) return null;
  const m = rets.reduce((s, x) => s + x, 0) / rets.length;
  const vol = Math.sqrt(rets.reduce((s, x) => s + (x - m) ** 2, 0) / rets.length) * Math.sqrt(L);
  return { ret: c1 / c0 - 1, vol, z: (c1 / c0 - 1) / Math.max(vol, 1e-6) };
}

function run({ L = 12, rebal = 4, topK = 4, botK = 0, gross = 1.6, trendFilter = false, btcOnly = false, longGross = null, shortGross = null, meanRev = false }) {
  let weights = {}; // base -> weight (fraction of equity)
  let equity = 1;
  const daily = new Map();
  for (let idx = L; idx < times.length - 1; idx++) {
    if ((idx - L) % rebal === 0) {
      let target = {};
      if (btcOnly) target = { BTC: gross };
      else {
        const scored = UNIVERSE.map(b => [b, scoreAt(b, idx, L)]).filter(([, s]) => s)
          .sort((a, b) => b[1].z - a[1].z);
        const ranked = meanRev ? [...scored].reverse() : scored;
        const longs = ranked.slice(0, topK), shorts = botK ? ranked.slice(-botK) : [];
        const lg = longGross ?? gross * (botK ? 0.5 : 1), sg = shortGross ?? gross * (botK ? 0.5 : 0);
        if (topK) for (const [b] of longs) target[b] = (target[b] || 0) + lg / topK;
        if (botK) for (const [b] of shorts) target[b] = (target[b] || 0) - sg / botK;
        if (trendFilter) {
          const btc = scoreAt('BTC', idx, 24);
          if (btc && btc.ret < 0) for (const b in target) if (target[b] > 0) target[b] *= 0.35;
        }
      }
      let turnover = 0;
      const keys = new Set([...Object.keys(weights), ...Object.keys(target)]);
      for (const b of keys) turnover += Math.abs((target[b] || 0) - (weights[b] || 0));
      equity *= (1 - turnover * COST);
      weights = target;
    }
    let r = 0;
    for (const [b, w] of Object.entries(weights)) {
      const a = close[b].get(times[idx]), d = close[b].get(times[idx + 1]);
      if (a && d) r += w * (d / a - 1);
    }
    const day = new Date(times[idx + 1]).toISOString().slice(0, 10);
    daily.set(day, (daily.get(day) || 1) * (1 + r));
    equity *= (1 + r);
  }
  const days = [...daily.entries()].slice(1, -1).map(([, v]) => v - 1).sort((a, b) => a - b);
  const q = p => days[Math.min(days.length - 1, Math.floor(p * days.length))];
  const mean = days.reduce((s, x) => s + x, 0) / days.length;
  const pct = x => (x * 100).toFixed(2) + '%';
  return { n: days.length, mean, med: q(0.5), p10: q(0.1), p90: q(0.9), max: days.at(-1), min: days[0],
    pos: days.filter(x => x > 0).length / days.length,
    gt2: days.filter(x => x > 0.02).length / days.length,
    gt5: days.filter(x => x > 0.05).length / days.length,
    fmt: `n=${days.length} mean=${pct(mean)} med=${pct(q(0.5))} p10=${pct(q(0.1))} p90=${pct(q(0.9))} max=${pct(days.at(-1))} min=${pct(days[0])} pos=${(days.filter(x=>x>0).length/days.length*100).toFixed(0)}% >2%=${(days.filter(x=>x>0.02).length/days.length*100).toFixed(0)}% >5%=${(days.filter(x=>x>0.05).length/days.length*100).toFixed(0)}%` };
}

const variants = [
  ['BTC long 1.0x', { btcOnly: true, gross: 1 }],
  ['BTC long 1.6x', { btcOnly: true, gross: 1.6 }],
  ['mom L12 top4 long 1.0x r4', { L: 12, topK: 4, gross: 1 }],
  ['mom L12 top4 long 1.6x r4', { L: 12, topK: 4, gross: 1.6 }],
  ['mom L12 top4 long 1.6x r4 trend', { L: 12, topK: 4, gross: 1.6, trendFilter: true }],
  ['mom L6 top4 long 1.6x r2', { L: 6, topK: 4, gross: 1.6, rebal: 2 }],
  ['mom L24 top4 long 1.6x r4', { L: 24, topK: 4, gross: 1.6 }],
  ['mom L12 top3/short3 1.6x r4', { L: 12, topK: 3, botK: 3, gross: 1.6 }],
  ['mom L12 top4/short4 2.0x r4', { L: 12, topK: 4, botK: 4, gross: 2 }],
  ['mom L12 top2 long 1.6x r4', { L: 12, topK: 2, gross: 1.6 }],
  ['mom L12 top6 long 1.6x r4', { L: 12, topK: 6, gross: 1.6 }],
];
for (const [name, cfg] of variants) console.log(name.padEnd(34), run(cfg).fmt);


console.log('--- direction variants (same downtrend sample) ---');
const extra = [
  ['BTC short 1.0x', { btcOnly: true, gross: -1 }],
  ['short bottom4 1.6x L12', { L: 12, topK: 0, botK: 4, longGross: 0, shortGross: 1.6 }],
  ['top2 long0.6/short4 1.2 L12', { L: 12, topK: 2, botK: 4, longGross: 0.6, shortGross: 1.2 }],
  ['top4 long1.2/short2 0.6 L12', { L: 12, topK: 4, botK: 2, longGross: 1.2, shortGross: 0.6 }],
  ['meanrev buy losers4 1.6x L12', { L: 12, topK: 4, gross: 1.6, meanRev: true }],
  ['meanrev buy losers4 1.6x L6 r2', { L: 6, topK: 4, gross: 1.6, meanRev: true, rebal: 2 }],
  ['mom top4 1.6x L12 r8', { L: 12, topK: 4, gross: 1.6, rebal: 8 }],
  ['mom top4 1.6x L48 r8', { L: 48, topK: 4, gross: 1.6, rebal: 8 }],
];
for (const [name, cfg] of extra) console.log(name.padEnd(34), run(cfg).fmt);

/* Blend check: average of the two sleeves' daily series is not the same as
   a blended book, so this is only a rough shape indicator (labelled). */
