// Career history for players who aren't on the Bears' roster: the league's
// 2027 free agents and the big-board draft prospects. Same PFF career data
// as roster players, trimmed to what the career table shows.
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fetchCareer } from './career.js';
import { CACHE_DIR } from './store.js';
import { CAREER_KEYS } from '../src/careerColumns.js';

const DIR = path.join(CACHE_DIR, 'ext-career');
const POS = { ED: 'DE', DI: 'DT', HB: 'RB', T: 'OT', G: 'OG' };
const KEEP = new Set(CAREER_KEYS);
const STALE_MS = 6 * 24 * 60 * 60 * 1000;

function trim(c) {
  return {
    unit: c.unit, gradeLabel: c.gradeLabel, fetchedAt: c.fetchedAt,
    seasons: c.seasons.map((s) => ({
      league: s.league, phase: s.phase, season: s.season, teams: s.teams, snaps: s.snaps, grade: s.grade,
      stats: Object.fromEntries(Object.entries(s.stats).filter(([k, v]) => KEEP.has(k) && v != null)),
    })),
  };
}

export function externalPlayers(market) {
  const out = [];
  for (const f of market?.freeAgents ?? []) if (f.pffId) out.push({ id: f.id, name: f.name, position: POS[f.position] ?? f.position, pffId: f.pffId, pffPosition: f.position });
  for (const p of market?.prospects?.players ?? []) if (p.pffId && p.boardRank) out.push({ id: p.id, name: p.name, position: p.pffPosition ?? p.position, pffId: p.pffId, pffPosition: p.pffPosition });
  return out;
}

export async function syncExternalCareers(market, { force = false, log = console.log, ids = null } = {}) {
  await mkdir(DIR, { recursive: true });
  // Cached careers count as current for 6 days (a week of games later, fetch again).
  const have = new Set();
  if (!force) {
    for (const f of await readdir(DIR)) {
      try {
        const c = JSON.parse(await readFile(path.join(DIR, f), 'utf8'));
        if (Date.now() - Date.parse(c.fetchedAt) < STALE_MS) have.add(f.replace(/\.json$/, ''));
      } catch {}
    }
  }
  const todo = externalPlayers(market).filter((p) => !have.has(p.id) && (!ids || ids.includes(p.id)));
  log(`External careers: ${todo.length} to fetch (${have.size} cached).`);
  let done = 0;
  const failed = [];
  let next = 0;
  await Promise.all(Array.from({ length: 4 }, async () => {
    while (next < todo.length) {
      const p = todo[next++];
      try {
        const c = await fetchCareer({ position: p.position }, p.pffId, p.pffPosition);
        await writeFile(path.join(DIR, `${p.id}.json`), JSON.stringify(trim(c)));
        done++;
        if (done % 25 === 0 || done === todo.length) log(`External careers ${done}/${todo.length}`);
      } catch (e) {
        failed.push(`${p.name}: ${e.message}`);
      }
    }
  }));
  if (failed.length) log(`Failed: ${failed.length}\n${failed.slice(0, 10).join('\n')}`);
  return { fetched: done, failed };
}

export async function loadExternalCareers() {
  const out = {};
  let files = [];
  try { files = await readdir(DIR); } catch { return out; }
  await Promise.all(files.map(async (f) => {
    try { out[f.replace(/\.json$/, '')] = JSON.parse(await readFile(path.join(DIR, f), 'utf8')); } catch {}
  }));
  return out;
}
