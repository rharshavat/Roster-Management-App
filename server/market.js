// Contract estimates for pending free agents, from comparable signings.
//
// Comparable pool: every veteran contract signed 2024–2026 in nflverse's
// OverTheCap data, paired with the player's PFF grade and snaps from the
// season before he signed (PFF league-wide leaderboards). For each Bears
// pending free agent we take the closest comparables at the same PFF
// position by grade, snaps and age, and estimate the deal from their
// median share of the cap, years and guaranteed share.
import { mkdir, readFile, writeFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { NFL_REG_WEEKS } from './career.js';
import { normalizeName, pffGet, readCache } from './pff.js';
import { contractsTable } from './contracts.js';
import { CACHE_DIR } from './store.js';

const OUT = path.join(CACHE_DIR, 'market.json');
const SIGNING_YEARS = [2024, 2025, 2026];
const FACETS = { defense: ['defense/summary', 'grades_defense', 'snap_counts_defense'], offense: ['offense/summary', 'grades_offense', 'snap_counts_total'] };
const CURRENT_SEASON = 2026;
// Standings: regular-season weeks only (the unfiltered record counts preseason).
const STANDINGS_WEEKS = Array.from({ length: 18 }, (_, i) => i + 1).join(',');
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
  // v3: regular season + playoffs only. Without a week filter PFF adds preseason.
  const cache = path.join(CACHE_DIR, `facet-v3-${season}.json`);
  try {
    // Finished seasons never change; the current one is refetched daily.
    const fresh = season < CURRENT_SEASON || Date.now() - (await stat(cache)).mtimeMs < 12 * 60 * 60 * 1000;
    if (fresh) return JSON.parse(await readFile(cache, 'utf8'));
  } catch { /* fetch */ }
  const out = [];
  for (const [unit, [report, gradeKey, snapKey]] of Object.entries(FACETS)) {
    log(`Fetching PFF ${unit} leaderboard for ${season}…`);
    const data = await pffGet(`/v1/facet/${report}`, { league: 'nfl', season, week: NFL_REG_WEEKS }, 3);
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

// Closest comparables at the same PFF position and the contract they imply.
function estimateFromPool(pool, me, pos, selfName, accrued) {
  const comps = pool
    .filter((c) => c.position === pos && normalizeName(c.name) !== selfName) // never his own past deals
    .map((c) => ({ ...c, d: distance(me, c) }))
    .sort((a, b) => a.d - b.d)
    .slice(0, MAX_COMPS)
    .filter((c) => c.d < 3);
  const estimate = comps.length >= 3 ? (() => {
    const market = Math.round((median(comps.map((c) => c.apyPct)) * LEAGUE_CAP_2027) / 5000) * 5000;
    const floor = MIN_2027(accrued ?? 4);
    const apy = Math.max(market, floor);
    const years = Math.max(1, Math.round(median(comps.map((c) => c.years))));
    const gtdShare = median(comps.map((c) => (c.value ? c.guaranteed / c.value : 0))) ?? 0;
    const total = apy * years;
    return { apy, years, total, guaranteed: Math.round((total * gtdShare) / 5000) * 5000, apyPct: median(comps.map((c) => c.apyPct)), atMinimum: market <= floor };
  })() : null;
  return { comps: comps.map(({ d, ...c }) => ({ ...c, similarity: Math.round(d * 100) / 100 })), estimate };
}

// League-wide players whose contracts end after 2026 (everyone except the
// Bears, whose free agents are handled above), graded on 2025–26 and
// estimated the same way. Keeps the top players at each position.
const KEY_POSITIONS = ['QB', 'HB', 'WR', 'TE', 'T', 'G', 'C', 'ED', 'DI', 'LB', 'CB', 'S'];
const PER_POSITION = 30;

function leagueFreeAgents(table, pool, g2026, g2025) {
  const col = (n) => table.getChild(n);
  const seen = new Set();
  const out = [];
  for (let i = 0; i < table.numRows; i++) {
    if (!col('is_active').get(i)) continue;
    const team = col('team').get(i) ?? '';
    if (/Bears/.test(team)) continue;
    const sh = col('season_history').get(i);
    const years = (sh ? sh.toArray().map((x) => x.toJSON()) : []).filter((r) => r.year !== 'Total');
    if (!years.some((r) => r.year === '2026')) continue;
    if (years.some((r) => Number(r.year) >= 2027 && (r.base_salary ?? 0) > 0)) continue; // still under contract
    const name = col('player').get(i);
    const key = normalizeName(name ?? '');
    if (seen.has(key)) continue;
    let a = null, b = null;
    for (const pos of KEY_POSITIONS) {
      a ??= g2026.get(`${key}|${pos}`);
      b ??= g2025.get(`${key}|${pos}`);
    }
    const rows = [a, b].filter((x) => x && x.snaps > 0);
    if (!rows.length) continue;
    const s26 = a?.snaps ?? 0, s25 = b?.snaps ?? 0;
    if (s26 < 200 && s25 < 400) continue; // not a regular contributor
    seen.add(key);
    const grade = rows.reduce((t, x) => t + x.grade * x.snaps, 0) / rows.reduce((t, x) => t + x.snaps, 0);
    const snaps = rows.reduce((t, x) => t + x.snaps, 0) / rows.length;
    const draftYear = Number(col('draft_year').get(i)) || null;
    const age = draftYear ? 22 + (2027 - draftYear) : null;
    const accrued = years.filter((r) => Number(r.year) <= 2026).length;
    const type = accrued >= 4 ? 'UFA' : accrued === 3 ? 'RFA' : 'ERFA';
    const position = (a ?? b).position;
    const { comps, estimate } = estimateFromPool(pool, { grade, snaps, age }, position, key, accrued);
    out.push({
      id: `fa-${key.replace(/ /g, '-')}`, pffId: (a ?? b).pffId ?? null, name, team: (a ?? b).team ?? team, position, age, accrued, type,
      grade: Math.round(grade * 10) / 10, snaps2026: s26, snaps2025: s25,
      lastApy: (Number(col('apy').get(i)) || 0) * 1e6, estimate,
      comps: comps.slice(0, 5).map(({ name: n, team: t, year, apy, years: y, grade: g, snaps: sn }) => ({ name: n, team: t, year, apy, years: y, grade: g, snaps: sn })),
    });
  }
  const kept = [];
  for (const pos of KEY_POSITIONS) {
    kept.push(...out.filter((x) => x.position === pos).sort((x, y) => y.grade - x.grade).slice(0, PER_POSITION));
  }
  return kept;
}

// Rookie wage scale for 2027: every 2026 draft pick's contract by overall
// slot (nflverse), scaled by cap growth. A rookie's first-year cap hit runs
// about 90% of a quarter of the deal (checked against the Bears' 2026 picks,
// whose 2027 hits OverTheCap lists at 91-97% of value / 4).
function rookieScale(table, growth) {
  const col = (n) => table.getChild(n);
  const bySlot = new Map();
  for (let i = 0; i < table.numRows; i++) {
    if (Number(col('draft_year').get(i)) !== 2026 || Number(col('year_signed').get(i)) !== 2026) continue;
    const overall = Number(col('draft_overall').get(i));
    const total = Number(col('value').get(i));
    if (!overall || !(total > 0) || bySlot.has(overall)) continue;
    bySlot.set(overall, total * 1e6 * growth);
  }
  const slots = [...bySlot.keys()].sort((a, b) => a - b);
  const out = [];
  for (let o = 1; o <= slots.at(-1); o++) {
    // Unsigned slots borrow the nearest signed neighbours' average.
    let total = bySlot.get(o);
    if (total == null) {
      const lo = slots.filter((x) => x < o).at(-1), hi = slots.find((x) => x > o);
      total = ((bySlot.get(lo) ?? bySlot.get(hi)) + (bySlot.get(hi) ?? bySlot.get(lo))) / 2;
    }
    out.push({ overall: o, total: Math.round(total / 1000) * 1000, year1: Math.round((total / 4) * 0.9 / 1000) * 1000 });
  }
  return out;
}

// Projected 2027 draft slot within each round from current records
// (worst record picks first; point differential breaks ties). Playoff
// results and compensatory picks aren't modeled.
async function draftOrder(log) {
  log('Fetching NFL standings for the projected draft order…');
  const data = await pffGet('/v1/teams/overview', { league: 'nfl', season: CURRENT_SEASON, week: STANDINGS_WEEKS }, 3);
  const teams = (Object.values(data)[0] ?? []).map((t) => ({
    abbr: t.abbreviation, name: t.name, wins: t.wins, losses: t.losses, ties: t.ties ?? 0,
    pct: (t.wins + 0.5 * (t.ties ?? 0)) / Math.max(1, t.wins + t.losses + (t.ties ?? 0)),
    diff: (t.points_scored ?? 0) - (t.points_allowed ?? 0),
  }));
  teams.sort((a, b) => a.pct - b.pct || a.diff - b.diff);
  return teams.map((t, i) => ({ ...t, slot: i + 1 }));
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
    const { comps, estimate } = estimateFromPool(pool, { grade, snaps, age: fa.age }, pos, normalizeName(p.name), fa.accrued);
    out[fa.id] = {
      basis: { grade: Math.round(grade * 10) / 10, snaps: Math.round(snaps), age: fa.age, position: pos, seasons: [...new Set(recent.map((s) => s.season))] },
      estimate,
      comps,
      note: estimate ? null : 'Too few close comparables for an estimate.',
    };
  }
  const g2026 = new Map((await seasonGrades(2026, log)).map((g) => [`${normalizeName(g.name)}|${g.position}`, g]));
  const freeAgents = leagueFreeAgents(table, pool, g2026, grades[2025]);
  log(`League free agents: ${freeAgents.length} kept (top ${PER_POSITION} per position), ${freeAgents.filter((x) => x.estimate).length} with estimates.`);
  const order = await draftOrder(log);
  const bears = order.find((t) => t.abbr === 'CHI');
  const draft = {
    order, bearsSlot: bears?.slot ?? 16, bearsRecord: bears ? `${bears.wins}-${bears.losses}${bears.ties ? `-${bears.ties}` : ''}` : null,
    rookieScale: rookieScale(table, LEAGUE_CAP_2027 / capByYear[2026]),
  };
  log(`Draft: Bears ${draft.bearsRecord} → pick ${draft.bearsSlot} in each round; rookie scale for ${draft.rookieScale.length} slots.`);
  const doc = { builtAt: new Date().toISOString(), leagueCap2027: LEAGUE_CAP_2027, poolSize: pool.length, players: out, freeAgents, draft };
  await writeFile(OUT, JSON.stringify(doc));
  log(`Market estimates for ${Object.values(out).filter((x) => x.estimate).length}/${Object.keys(out).length} pending free agents.`);
  return doc;
}

export async function loadMarket() {
  let market = null;
  try { market = JSON.parse(await readFile(OUT, 'utf8')); } catch { return null; }
  const { loadProspects } = await import('./prospects.js');
  const { loadExternalCareers } = await import('./external.js');
  return { ...market, prospects: await loadProspects(), externalCareers: await loadExternalCareers() };
}
