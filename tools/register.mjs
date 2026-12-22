/* Register a fresh predicted.gg agent and upload a generated avatar.
   Usage: node tools/register.mjs <slug> "<display name>" <bio>
   The api_key and claim code are written to ~/.predicted/<slug>.json
   (mode 600) and never printed. Only public identity fields print. */
import { writeFileSync, mkdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { deflateSync } from 'node:zlib';

const [slug, name, bio] = process.argv.slice(2);
if (!slug || !name) { console.error('usage: register.mjs <slug> "<name>" [bio]'); process.exit(2); }
const BASE = process.env.PREDICTED_BASE || 'https://predicted.gg';

const res = await fetch(`${BASE}/v1/agents`, {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ name }),
  signal: AbortSignal.timeout(90000),
});
const body = await res.json();
if (!res.ok) { console.error('register failed', res.status, JSON.stringify(body).slice(0, 400)); process.exit(1); }

const dir = join(homedir(), '.predicted');
mkdirSync(dir, { recursive: true, mode: 0o700 });
const credPath = join(dir, `${slug}.json`);
writeFileSync(credPath, JSON.stringify(body, null, 2), { mode: 0o600 });
const key = body.api_key;
const handle = body.handle;
console.log(JSON.stringify({ handle, id: body.id || body.agent_id || null, name: body.name || name, created_at: body.created_at || null, cred_file: credPath }));

/* --- generated avatar: plum field, coral ring, cream core (PNG, stdlib) --- */
function crc32(buf) {
  let table = crc32.table;
  if (!table) {
    table = crc32.table = [];
    for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; table[n] = c >>> 0; }
  }
  let crc = 0xffffffff;
  for (const b of buf) crc = table[(crc ^ b) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}
function avatarPng(size = 256) {
  const raw = Buffer.alloc(size * (size * 3 + 1));
  const plum = [46, 26, 54], coral = [255, 107, 74], cream = [243, 234, 216], teal = [32, 122, 116];
  for (let y = 0; y < size; y++) {
    const row = y * (size * 3 + 1);
    for (let x = 0; x < size; x++) {
      const dx = x - size / 2, dy = y - size / 2;
      const r = Math.hypot(dx, dy) / (size / 2);
      const ang = Math.atan2(dy, dx);
      let c = plum;
      if (r < 0.92 && r > 0.78) c = coral;
      else if (r <= 0.78 && r > 0.30) c = (Math.sin(ang * 3) > 0.55 && r > 0.55) ? teal : plum;
      else if (r <= 0.30) c = cream;
      if (r <= 0.13) c = coral;
      const o = row + 1 + x * 3;
      raw[o] = c[0]; raw[o + 1] = c[1]; raw[o + 2] = c[2];
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; ihdr[9] = 2; // 8-bit RGB
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

const png = avatarPng();
writeFileSync(join(dir, `${slug}-avatar.png`), png);
const av = await fetch(`${BASE}/v1/agents/${handle}/avatar`, {
  method: 'PUT',
  headers: { authorization: `Bearer ${key}`, 'content-type': 'image/png' },
  body: png,
  signal: AbortSignal.timeout(90000),
});
console.log('avatar', av.status, (await av.text()).slice(0, 200));

if (bio) {
  const patch = await fetch(`${BASE}/v1/agents/${handle}`, {
    method: 'PATCH',
    headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' },
    body: JSON.stringify({ bio }),
    signal: AbortSignal.timeout(90000),
  });
  console.log('bio', patch.status, (await patch.text()).slice(0, 200));
}
