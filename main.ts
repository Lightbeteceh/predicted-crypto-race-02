/* Entry point for the make.fun grader sandbox (no network, no secrets).
   Copies PREDICTED.json — the signed bind-by-receipt file linking this
   entry to the live predicted.gg agent — into the output directory.
   The live bot itself is bot.mjs, run by the operator during the race
   window; the strategy core is strategy.mjs. Node 22 standard library. */
import { cpSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const out = process.env.MAKEFUN_OUTPUT_DIR || '/output';
mkdirSync(out, { recursive: true });
cpSync(join(here, 'PREDICTED.json'), join(out, 'PREDICTED.json'));
const bound = JSON.parse(readFileSync(join(here, 'PREDICTED.json'), 'utf8'));
console.log(`bound agent: ${bound.handle}`);
console.log(`bind order: ${bound.order.client_order_id} (${bound.order.status})`);
