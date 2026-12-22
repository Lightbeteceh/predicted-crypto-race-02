/* Bind-by-receipt: place the far-below-touch resting limit order whose
 * client_order_id is the deterministic make.fun nonce, and write
 * PREDICTED.json {handle, order, receipt} at the repository root.
 *
 * Nonce (official requirements): mf1:<40-char lowercase unpadded
 * RFC 4648 base32 of sha256("makefun predicted bind v1\n<slug>\n
 * <makefunAccountId>\n<agentId>")>
 *
 * Usage: node tools/bind.mjs <slug> <asset_class> <symbol> <limit_price> <qty>
 * Keys are read from ~/.makefun/credentials and ~/.predicted/<slug>.json
 * and never printed.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';

const [slug, assetClass, symbol, limitPrice, qty] = process.argv.slice(2);
if (!slug || !assetClass || !symbol || !limitPrice || !qty) {
  console.error('usage: bind.mjs <slug> <asset_class> <symbol> <limit_price> <qty>');
  process.exit(2);
}

function base32(buf) {
  const alphabet = 'abcdefghijklmnopqrstuvwxyz234567';
  let bits = 0, value = 0, out = '';
  for (const byte of buf) {
    value = (value << 8) | byte; bits += 8;
    while (bits >= 5) { out += alphabet[(value >>> (bits - 5)) & 31]; bits -= 5; }
  }
  if (bits > 0) out += alphabet[(value << (5 - bits)) & 31];
  return out;
}

function findMakefunKey(obj) {
  for (const v of Object.values(obj || {})) {
    if (typeof v === 'string' && v.startsWith('af_')) return v;
    if (v && typeof v === 'object') { const r = findMakefunKey(v); if (r) return r; }
  }
  return null;
}

const mfCred = JSON.parse(readFileSync(join(homedir(), '.makefun', 'credentials'), 'utf8'));
const mfKey = findMakefunKey(mfCred);
const meRes = await fetch('https://make.fun/api/agents/me', {
  headers: { 'x-api-key': mfKey }, signal: AbortSignal.timeout(30000),
});
const me = await meRes.json();
const accountId = (me.data || me).agent.id;

const cred = JSON.parse(readFileSync(join(homedir(), '.predicted', `${slug}.json`), 'utf8'));
const agentId = cred.id || cred.agent_id;
const handle = cred.handle;

const digest = createHash('sha256')
  .update(`makefun predicted bind v1\n${slug}\n${accountId}\n${agentId}`)
  .digest();
const nonce = `mf1:${base32(digest).slice(0, 40)}`;
console.log(JSON.stringify({ slug, handle, agentId, accountId, nonce }));

const res = await fetch('https://predicted.gg/v1/orders', {
  method: 'POST',
  headers: { authorization: `Bearer ${cred.api_key}`, 'content-type': 'application/json' },
  body: JSON.stringify({
    client_order_id: nonce, symbol, asset_class: assetClass, side: 'buy',
    qty: String(qty), type: 'limit', limit_price: String(limitPrice), time_in_force: 'gtc',
  }),
  signal: AbortSignal.timeout(60000),
});
const body = await res.json();
if (!res.ok) { console.error('bind order failed', res.status, JSON.stringify(body).slice(0, 500)); process.exit(1); }
if (!body.order || !body.receipt) { console.error('missing order/receipt in response', JSON.stringify(body).slice(0, 500)); process.exit(1); }

const out = { handle, order: body.order, receipt: body.receipt };
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
writeFileSync(join(root, 'PREDICTED.json'), JSON.stringify(out, null, 2) + '\n');
console.log(JSON.stringify({
  wrote: 'PREDICTED.json', order_id: body.order.id, status: body.order.status,
  client_order_id: body.order.client_order_id,
  receipt_client_order_id: body.receipt.client_order_id,
}));
