import assert from 'node:assert';
import { zScore, targetWeights, mppm, riskDecision, CONFIG } from '../strategy.mjs';

// zScore: steady climb has positive z; flat series has none.
const climb = Array.from({ length: 20 }, (_, i) => 100 * Math.pow(1.01, i));
assert.ok(zScore(climb).z > 0);
assert.equal(zScore(Array(20).fill(100)), null);
assert.equal(zScore([1, 2, 3]), null);

// targetWeights: gross exposure respected, long only, 6 names.
const closes = {};
const bases = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'];
bases.forEach((b, i) => {
  closes[b] = Array.from({ length: 20 }, (_, t) => 100 * Math.pow(1 + (i - 3.5) * 0.004, t) * (1 + 0.001 * Math.sin(t + i)));
});
const w = targetWeights(closes);
const gross = Object.values(w).reduce((s, x) => s + x, 0);
assert.ok(Math.abs(gross - CONFIG.grossExposure) < 1e-9, `gross ${gross}`);
assert.ok(Object.values(w).every(x => x > 0));
assert.equal(Object.keys(w).length, 6);

// MPPM: zero day + positive day beats cash; symmetric +/- days lose to cash at gamma=10.
assert.ok(mppm([0, 0.01]) > 0);
assert.ok(mppm([0.01, -0.01]) < 0);
assert.ok(Math.abs(mppm([0, 0])) < 1e-12);
// One effective day: score monotone in that day's return.
assert.ok(mppm([0, 0.02]) > mppm([0, 0.01]));

// Risk brake.
assert.equal(riskDecision({ equity: 103000, startEquity: 100000, peakEquity: 106000 }), 'flatten');
assert.equal(riskDecision({ equity: 95000, startEquity: 100000, peakEquity: 100000 }), 'derisk');
assert.equal(riskDecision({ equity: 101000, startEquity: 100000, peakEquity: 102000 }), 'hold');

console.log('strategy tests: all pass');
