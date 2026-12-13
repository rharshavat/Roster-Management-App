// Build the 2027 draft prospect list from PFF college data (plus a big
// board, if data/pff-cache/bigboard-2027.json exists). Usage: npm run sync:prospects
import path from 'node:path';
import { ROOT } from '../server/store.js';

try { process.loadEnvFile(path.join(ROOT, '.env')); } catch {}
const { syncProspects } = await import('../server/prospects.js');
try {
  await syncProspects({ refresh: process.argv.includes('--refresh') });
} catch (e) {
  console.error(e.message);
  process.exit(1);
}
