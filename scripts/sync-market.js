// Build contract estimates for the Bears' pending free agents from
// comparable 2024–2026 signings. Usage: npm run sync:market
import path from 'node:path';
import { readFile } from 'node:fs/promises';
import { ROOT, readRoster } from '../server/store.js';

try { process.loadEnvFile(path.join(ROOT, '.env')); } catch {}
const { syncMarket } = await import('../server/market.js');
const offseason = JSON.parse(await readFile(path.join(ROOT, 'data', 'offseason-2027.json'), 'utf8'));
try {
  await syncMarket(await readRoster(), offseason);
} catch (e) {
  console.error(e.message);
  process.exit(1);
}
