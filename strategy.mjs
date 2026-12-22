/* Pure strategy core for the predicted-crypto-race-02 entry.
 *
 * Race shape (verified from the official brief): annualized
 * MPPM(gamma=10) over two UTC calendar-day splits (2026-12-21 and
 * 2026-12-22). This bot starts on 2026-12-22, so the first split is
 * a zero-return cash day and the score is a monotone function of the
 * second day's return. That makes the race a one-day tournament:
 * the payoff table ($40 / $15 / $10 / $2 / $1.40) is convex, so the
 * book is sized for upside capture with a hard intraday risk brake,
 * not for variance minimisation.
 *
 * Signal: two sleeves over the liquid universe, ranked by
 * volatility-normalised 12h return (z-score):
 *   - momentum sleeve: long the strongest names (trend continuation)
 *   - reversion sleeve: long the most oversold names (snap-back)
 * Backtest on Binance US hourly bars 2026-11-10..2026-12-22 (a broad
 * downtrend, BTC mean -1.12%/day) showed long momentum alone losing
 * (mean -1.90%/day at 1.6x) while buying oversold names was the only
 * long sleeve with a positive mean (+0.59%/day at 1.6x, 51% positive
 * days, 29% of days above +5%). The blend keeps both regimes in play.
 * Those are historical sample statistics, not a forecast.
 */

export const UNIVERSE = [
  'BTC', 'ETH', 'SOL', 'XRP', 'DOGE', 'ADA', 'HYPE', 'SUI', 'ZEC',
]; // liquidity-filtered: venue volume caps rejected repeated $2k slices
   // in illiquid alts (LTC/PEPE/XLM/NEAR) live on 2026-12-22, so the
   // universe is only names with real traded volume, tier-weighted.
export const LIQUIDITY_TIER = { BTC: 3, ETH: 3, SOL: 2, XRP: 2, DOGE: 1, ADA: 1, HYPE: 1, SUI: 1, ZEC: 1 };

export const CONFIG = {
  lookbackHours: 12,
  momentumNames: 3,
  reversionNames: 3,
  grossExposure: 1.0, // fraction of equity; venue crypto is cash-only (verified live: insufficient_buying_power at 1.5x despite 2x displayed buying power)
  rebalanceHours: 0.5, // top-up cadence: fills are volume-capped, deployment is gradual
  minTradeUsd: 400, // ignore dust rebalances (fees/spread)
  // Risk brake, checked every few minutes by the runner:
  drawdownCut: -0.04, // equity vs start: cut gross to deriskGross
  deriskGross: 0.5,
  peakTrail: 0.025, // equity fall from intraday peak: lock in, flatten
  flattenAtUtc: '2026-12-22T20:40:00Z', // before earliest plausible race end
};

/** Volatility-normalised return over the lookback. closes: hourly closes, oldest first. */
export function zScore(closes, lookback = CONFIG.lookbackHours) {
  if (!closes || closes.length < lookback + 1) return null;
  const window = closes.slice(-(lookback + 1));
  const ret = window.at(-1) / window[0] - 1;
  const rets = [];
  for (let i = 1; i < window.length; i++) rets.push(Math.log(window[i] / window[i - 1]));
  const mean = rets.reduce((s, x) => s + x, 0) / rets.length;
  const vol = Math.sqrt(rets.reduce((s, x) => s + (x - mean) ** 2, 0) / rets.length) * Math.sqrt(lookback);
  if (!Number.isFinite(ret) || !Number.isFinite(vol) || vol <= 0) return null;
  return { ret, vol, z: ret / vol, price: window.at(-1) };
}

/**
 * Target weights (fraction of equity, long only) from hourly closes
 * per base symbol. Equal weight inside each sleeve; a name picked by
 * both sleeves (possible only in a tiny universe) sums.
 */
export function targetWeights(closesByBase, config = CONFIG) {
  const scored = Object.entries(closesByBase)
    .map(([base, closes]) => [base, zScore(closes, config.lookbackHours)])
    .filter(([, s]) => s !== null)
    .sort((a, b) => b[1].z - a[1].z);
  if (scored.length < config.momentumNames + config.reversionNames) return {};
  const weights = {};
  const sleeve = config.grossExposure / 2;
  const addSleeve = (picks) => {
    const tierSum = picks.reduce((sum, [base]) => sum + (LIQUIDITY_TIER[base] || 1), 0);
    for (const [base] of picks) {
      weights[base] = (weights[base] || 0) + sleeve * (LIQUIDITY_TIER[base] || 1) / tierSum;
    }
  };
  addSleeve(scored.slice(0, config.momentumNames));
  addSleeve(scored.slice(-config.reversionNames));
  return weights;
}

/** Annualized MPPM(gamma) over daily split returns, rf = 0. */
export function mppm(dailyReturns, gamma = 10, periodsPerYear = 365) {
  if (!dailyReturns.length) return 0;
  const mean = dailyReturns.reduce((s, r) => s + Math.pow(1 + r, 1 - gamma), 0) / dailyReturns.length;
  return (Math.log(mean) / (1 - gamma)) * periodsPerYear;
}

/**
 * Risk brake decision from equity path.
 * Returns 'flatten' | 'derisk' | 'hold'.
 */
export function riskDecision({ equity, startEquity, peakEquity }, config = CONFIG) {
  if (peakEquity > startEquity && equity <= peakEquity * (1 - config.peakTrail) && equity > startEquity) {
    return 'flatten'; // lock in a winning day instead of giving it back
  }
  if (equity <= startEquity * (1 + config.drawdownCut)) return 'derisk';
  return 'hold';
}
