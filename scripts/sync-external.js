// Fetch PFF career history for the league's 2027 free agents and the
// big-board prospects. Usage: npm run sync:external [-- --force]
import path from 'node:path';
import { ROOT } from '../server/store.js';

try { process.loadEnvFile(path.join(ROOT, '.env')); } catch {}
const { loadMarket } = await import('../server/market.js');
const { syncExternalCareers } = await import('../server/external.js');
try {
  const r = await syncExternalCareers(await loadMarket(), { force: process.argv.includes('--force') });
  if (r.failed.length) process.exitCode = 1;
} catch (e) {
  console.error(e.message);
  process.exit(1);
}
