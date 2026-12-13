// Contract estimates for pending free agents, from comparable signings.
//
// Comparable pool: every veteran contract signed 2024–2026 in nflverse's
// OverTheCap data, paired with the player's PFF grade and snaps from the
// season before he signed (PFF league-wide leaderboards). For each Bears
// pending free agent we take the closest comparables at the same PFF
// position by grade, snaps and age, and estimate the deal from their
// median share of the cap, years and guaranteed share.
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { normalizeName, pffGet, readCache } from './pff.js';
import { contractsTable } from './contracts.js';
import { CACHE_DIR } from './store.js';

const OUT = path.join(CACHE_DIR, 'market.json');
const SIGNING_YEARS = [2024, 2025, 2026];
const FACETS = { defense: ['defense/summary', 'grades_defense', 'snap_counts_defense'], offense: ['offense/summary', 'grades_offense', 'snap_counts_total'] };
const MAX_COMPS = 8;
// League minimum salary (rookie level) by signing year. Deals below it are
// practice-squad or futures contracts, not real free-agent market prices.
const LEAGUE_MINIMUM = { 2024: 795_000, 2025: 840_000, 2026: 885_000 };
// 2027 minimum by accrued seasons, from OverTheCap's 2027 base salaries
// (1 → $1.05M, 2 → $1.12M, 3+ → at least $1.19M).
const MIN_2027 = (accrued) => (accrued <= 1 ? 1_050_000 : accrued === 2 ? 1_120_000 : 1_190_000);
// 2027 league cap implied by OverTheCap's 2027 cap percentages (≈$330M).
export const LEAGUE_CAP_2027 = 330_000_000;

// PFF positions for comparison (the leaderboards' own position codes).
const PFF_POS = {
  QB: 'QB', RB: 'HB', HB: 'HB', FB: 'FB', WR: 'WR', TE: 'TE', OT: 'T', T: 'T', OG: 'G', G: 'G', C: 'C',
  DE: 'ED', ED: 'ED', DT: 'DI', DI: 'DI', LB: 'LB', CB: 'CB', S: 'S',
};

async function seasonGrades(season, log) {
  const cache = path.join(CACHE_DIR, `facet-v2-${season}.json`);
  try { return JSON.parse(await readFile(cache, 'utf8')); } catch { /* fetch */ }
  const out = [];
  for (const [unit, [report, gradeKey, snapKey]] of Object.entries(FACETS)) {
    log(`Fetching PFF ${unit} leaderboard for ${season}…`);
    const data = await pffGet(`/v1/facet/${report}`, { league: 'nfl', season }, 3);
    for (const r of Object.values(data)[0] ?? []) {
      if (r[gradeKey] == null) continue;
      out.push({ pffId: r.player_id, name: r.player, position: r.position, grade: r[gradeKey], snaps: r[snapKey] ?? null, team: r.team_name });
    }
  }
  await writeFile(cache, JSON.stringify(out));
  return out;
}

const median = (xs) => {
  const s = xs.filter((x) => x != null && !Number.isNaN(x)).sort((a, b) => a - b);
  if (!s.length) return null;
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

function distance(a, b) {
  const g = Math.abs(a.grade - b.grade) / 5;
  const s = Math.abs(Math.log(a.snaps + 50) - Math.log(b.snaps + 50)) / 0.7;
  const age = a.age != null && b.age != null ? Math.abs(a.age - b.age) / 3 : 0.5;
  return g + s + age;
}

export async function syncMarket(roster, offseason, { log = console.log } = {}) {
  await mkdir(CACHE_DIR, { recursive: true });
  const table = await contractsTable({ log, refresh: false });
  const col = (n) => table.getChild(n);

  // Season-before grades, keyed by normalized name + PFF position.
  const grades = {};
  for (const y of SIGNING_YEARS) {
    grades[y - 1] = new Map();
    for (const g of await seasonGrades(y - 1, log)) grades[y - 1].set(`${normalizeName(g.name)}|${g.position}`, g);
  }

  // League cap by signing year, recovered from APY / (APY share of cap) on
  // larger deals, where nflverse's rounding of the share matters least.
  const capByYear = {};
  for (const y of SIGNING_YEARS) {
    const est = [];
    for (let i = 0; i < table.numRows; i++) {
      if (Number(col('year_signed').get(i)) !== y) continue;
      const apy = Number(col('apy').get(i)), pct = Number(col('apy_cap_pct').get(i));
      if (apy >= 10 && pct > 0) est.push((apy * 1e6) / pct);
    }
    capByYear[y] = median(est);
  }

  // Comparable pool: veteran deals (not rookie contracts) with a prior-season grade.
  const pool = [];
  const seen = new Set();
  for (let i = 0; i < table.numRows; i++) {
    const year = Number(col('year_signed').get(i));
    if (!SIGNING_YEARS.includes(year)) continue;
    const draftYear = Number(col('draft_year').get(i)) || null;
    if (draftYear && draftYear === year) continue; // rookie deal
    const apy = Number(col('apy').get(i));
    if (!(apy * 1e6 >= LEAGUE_MINIMUM[year])) continue;
    const apyPct = (apy * 1e6) / capByYear[year];
    const name = col('player').get(i);
    const dupKey = `${normalizeName(name ?? '')}|${year}|${apy}`;
    if (seen.has(dupKey)) continue;
    seen.add(dupKey);
    const key = normalizeName(name ?? '');
    let g = null;
    for (const pos of new Set(Object.values(PFF_POS))) {
      g = grades[year - 1].get(`${key}|${pos}`);
      if (g) break;
    }
    if (!g || !g.snaps) continue;
    const years = Number(col('years').get(i)) || 1;
    const value = Number(col('value').get(i)) || apy * years;
    pool.push({
      name, team: col('team').get(i), year, years, apy: apy * 1e6, value: value * 1e6,
      guaranteed: (Number(col('guaranteed').get(i)) || 0) * 1e6, apyPct,
      position: g.position, grade: g.grade, snaps: g.snaps, gradeSeason: year - 1,
      age: draftYear ? 22 + (year - draftYear) : null,
    });
  }
  log(`League cap by signing year: ${Object.entries(capByYear).map(([y, c]) => `${y} $${(c / 1e6).toFixed(1)}M`).join(', ')}`);
  log(`Comparable pool: ${pool.length} veteran contracts signed ${SIGNING_YEARS[0]}–${SIGNING_YEARS.at(-1)} with prior-season PFF grades.`);

  // Each Bears pending free agent: 2026 regular-season grade and snaps.
  const directory = (await readCache('players')) ?? {};
  const byId = Object.fromEntries(roster.players.map((p) => [p.id, p]));
  const out = {};
  for (const fa of offseason.pendingFreeAgents) {
    const p = byId[fa.id];
    if (!p) continue;
    let career = null;
    try { career = JSON.parse(await readFile(path.join(CACHE_DIR, 'career', `${fa.id}.json`), 'utf8')); } catch { /* none */ }
    const nfl = (career?.seasons ?? []).filter((s) => s.league === 'nfl' && s.phase !== 'pre' && s.grade != null && s.snaps > 0);
    // The last two seasons he played (2025-26 if healthy; earlier if he missed them).
    const lastTwo = [...new Set(nfl.map((s) => s.season))].sort((a, b) => b - a).slice(0, 2);
    const recent = nfl.filter((s) => lastTwo.includes(s.season));
    const snaps = recent.reduce((t, s) => t + s.snaps, 0) / Math.max(1, new Set(recent.map((s) => s.season)).size);
    const grade = recent.length ? recent.reduce((t, s) => t + s.grade * s.snaps, 0) / recent.reduce((t, s) => t + s.snaps, 0) : null;
    const pos = PFF_POS[directory[fa.id]?.position] ?? PFF_POS[p.position];
    if (grade == null || !pos) { out[fa.id] = { basis: null, comps: [], estimate: null, note: 'No recent NFL grade to compare.' }; continue; }
    const me = { grade, snaps, age: fa.age };
    const self = normalizeName(p.name);
    const comps = pool
      .filter((c) => c.position === pos && normalizeName(c.name) !== self) // never his own past deals
      .map((c) => ({ ...c, d: distance(me, c) }))
      .sort((a, b) => a.d - b.d)
      .slice(0, MAX_COMPS)
      .filter((c) => c.d < 3);
    const estimate = comps.length >= 3 ? (() => {
      const market = Math.round((median(comps.map((c) => c.apyPct)) * LEAGUE_CAP_2027) / 5000) * 5000;
      const floor = MIN_2027(fa.accrued);
      const apy = Math.max(market, floor);
      const years = Math.max(1, Math.round(median(comps.map((c) => c.years))));
      const gtdShare = median(comps.map((c) => (c.value ? c.guaranteed / c.value : 0))) ?? 0;
      const total = apy * years;
      return { apy, years, total, guaranteed: Math.round((total * gtdShare) / 5000) * 5000, apyPct: median(comps.map((c) => c.apyPct)), atMinimum: market <= floor };
    })() : null;
    out[fa.id] = {
      basis: { grade: Math.round(grade * 10) / 10, snaps: Math.round(snaps), age: fa.age, position: pos, seasons: [...new Set(recent.map((s) => s.season))] },
      estimate,
      comps: comps.map(({ d, ...c }) => ({ ...c, similarity: Math.round(d * 100) / 100 })),
      note: estimate ? null : 'Too few close comparables for an estimate.',
    };
  }
  const doc = { builtAt: new Date().toISOString(), leagueCap2027: LEAGUE_CAP_2027, poolSize: pool.length, players: out };
  await writeFile(OUT, JSON.stringify(doc));
  log(`Market estimates for ${Object.values(out).filter((x) => x.estimate).length}/${Object.keys(out).length} pending free agents.`);
  return doc;
}

export async function loadMarket() {
  try { return JSON.parse(await readFile(OUT, 'utf8')); } catch { return null; }
}
