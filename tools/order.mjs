/* Place one tagged market order by approximate USD notional.
   Usage: COMMIT8=xxxxxxxx node tools/order.mjs <slug> <asset_class> <symbol> <side> <usd> <ref_price>
   Shares the bot's persistent counter so client_order_ids never repeat. */
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
const [slug, assetClass, symbol, side, usd, refPrice] = process.argv.slice(2);
const commit8 = process.env.COMMIT8 || '';
if (!slug || !/^[0-9a-f]{8}$/.test(commit8)) { console.error('slug + COMMIT8 required'); process.exit(2); }
const cred = JSON.parse(readFileSync(join(homedir(), '.predicted', `${slug}.json`), 'utf8'));
const statePath = join(homedir(), '.predicted', `${slug}-state.json`);
const state = existsSync(statePath) ? JSON.parse(readFileSync(statePath, 'utf8')) : { n: 0 };
state.n += 1; writeFileSync(statePath, JSON.stringify(state, null, 2), { mode: 0o600 });
const qty = (Number(usd) / Number(refPrice)).toFixed(5).replace(/\.?0+$/, '');
const clientOrderId = `mf1.${commit8}.${state.n}`;
const r = await fetch('https://predicted.gg/v1/orders', {
  method: 'POST',
  headers: { authorization: `Bearer ${cred.api_key}`, 'content-type': 'application/json' },
  body: JSON.stringify({ client_order_id: clientOrderId, symbol, asset_class: assetClass, side, qty, type: 'market', time_in_force: 'gtc' }),
  signal: AbortSignal.timeout(60000),
});
const body = await r.json();
console.log(JSON.stringify({ clientOrderId, symbol, side, qty, http: r.status,
  status: body.order?.status, id: body.order?.id, error: body.code || null }));
