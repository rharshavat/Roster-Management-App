// 2027 draft prospects from PFF's college data, with school, position and
// 2025–26 PFF grades. PFF's `eligible_season` is the draft after a player's
// last possible college season; anyone with 2029 or earlier is three years
// out of high school and can enter the 2027 draft (2027 = final season).
// A big board (ranked list from an outlet) can be merged in from
// data/pff-cache/bigboard-2027.json: { source, published, players: [{ rank, name, position, school }] }.
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { normalizeName, pffCsv, pffGet } from './pff.js';
import { CACHE_DIR } from './store.js';

const OUT = path.join(CACHE_DIR, 'prospects-2027.json');
const BOARD = path.join(CACHE_DIR, 'bigboard-2027.json');
const DRAFT_YEAR = 2027;
const LAST_ELIGIBLE = DRAFT_YEAR + 2;
const MIN_SNAPS = 300; // 2025–26 college snaps to be listed without a board rank
const KEEP = 1200;
const POS = { HB: 'RB', FB: 'RB', T: 'OT', G: 'OG', ED: 'DE', DI: 'DT' };
const BOARD_POS = { EDGE: 'DE', G: 'OG', OL: 'OG', IOL: 'OG', DL: 'DT', IDL: 'DT', HB: 'RB', OLB: 'LB', ILB: 'LB', FS: 'S', SS: 'S', DB: 'CB' };
const snapsOf = (p) => Object.values(p.seasons).reduce((t, s) => t + s.snaps, 0);

// How well a board school ("San Diego State") fits a PFF team ("S DIEGO ST").
const SCHOOL_WORDS = { STATE: 'ST', SAINT: 'ST', UNIVERSITY: '', OF: '', THE: '', NORTH: 'N', SOUTH: 'S', EAST: 'E', WEST: 'W', NORTHERN: 'N', SOUTHERN: 'SO', CENTRAL: 'C' };
const schoolTokens = (x) => String(x ?? '').toUpperCase().replace(/[^A-Z ]/g, ' ').split(/\s+/).filter(Boolean).map((w) => SCHOOL_WORDS[w] ?? w).filter(Boolean);
function schoolScore(a, b) {
  const ta = schoolTokens(a);
  const tb = schoolTokens(b);
  if (!ta.length || !tb.length) return 0;
  let hits = 0;
  for (const w of ta) if (tb.some((v) => v === w || (w.length > 3 && v.length > 2 && (w.startsWith(v) || v.startsWith(w))))) hits++;
  return hits / Math.max(ta.length, tb.length);
}

async function facet(report, season, log) {
  const file = path.join(CACHE_DIR, `ncaa-${report.replace('/', '-')}-${season}.json`);
  try { return JSON.parse(await readFile(file, 'utf8')); } catch {}
  log(`Fetching NCAA ${report} ${season}…`);
  let rows;
  try {
    const data = await pffGet(`/v1/facet/${report}`, { league: 'ncaa', season }, 3);
    rows = Object.values(data).find(Array.isArray) ?? [];
  } catch (e) {
    log(`  JSON download failed (${e.message}); trying the CSV export…`);
    rows = await pffCsv(`/v1/facet/${report}`, { league: 'ncaa', season });
    // The CSV has no eligible_season: take it from the earlier season's
    // reports (players new this season stay unknown and are left out).
    const known = new Map();
    for (const f of ['offense-summary', 'defense-summary']) {
      try {
        for (const r of JSON.parse(await readFile(path.join(CACHE_DIR, `ncaa-${f}-${season - 1}.json`), 'utf8'))) if (r.eligible) known.set(r.id, r.eligible);
      } catch {}
    }
    for (const r of rows) if (r.eligible_season == null) r.eligible_season = known.get(r.player_id) ?? null;
  }
  if (!rows.length) throw new Error(`PFF returned no rows for NCAA ${report} ${season}`);
  // Keep only what we use: the raw files are large.
  const slim = rows.map((r) => ({
    id: r.player_id, name: r.player, position: r.position, team: r.team_name, eligible: r.eligible_season,
    grade: r.grades_offense ?? r.grades_defense ?? null,
    snaps: r.snap_counts_offense ?? r.snap_counts_defense ?? r.snap_counts_total ?? 0,
    games: r.player_game_count ?? null,
  }));
  await writeFile(file, JSON.stringify(slim));
  return slim;
}

export async function syncProspects({ log = console.log, refresh = false } = {}) {
  const seasons = [2026, 2025];
  const by = new Map(); // player id → prospect
  for (const report of ['offense/summary', 'defense/summary']) {
    for (const season of seasons) {
      if (refresh && season === 2026) {
        try { await writeFile(path.join(CACHE_DIR, `ncaa-${report.replace('/', '-')}-${season}.json`), ''); } catch {}
      }
      for (const r of await facet(report, season, log)) {
        if (r.grade == null || !r.snaps) continue;
        // Offensive and defensive reports both list two-way players; keep the side they play most.
        const p = by.get(r.id) ?? { id: r.id, name: r.name, position: POS[r.position] ?? r.position, school: r.team, eligible: r.eligible, seasons: {} };
        const prev = p.seasons[season];
        if (!prev || r.snaps > prev.snaps) p.seasons[season] = { grade: r.grade, snaps: r.snaps, team: r.team, position: r.position };
        if (season === 2026 || !by.has(r.id)) {
          p.eligible = r.eligible ?? p.eligible;
          p.school = p.seasons[2026]?.team ?? p.school;
          p.position = POS[p.seasons[2026]?.position ?? r.position] ?? (p.seasons[2026]?.position ?? r.position);
        }
        by.set(r.id, p);
      }
    }
  }
  let board = null;
  try { board = JSON.parse(await readFile(BOARD, 'utf8')); } catch {}

  // Match each board player to a PFF college player: same name, and the
  // school that fits best when several players share a name.
  const byName = new Map();
  for (const p of by.values()) {
    const k = normalizeName(p.name);
    if (!byName.has(k)) byName.set(k, []);
    byName.get(k).push(p);
  }
  const matchOf = new Map(); // PFF id → board entry
  const unmatched = [];
  const seen = new Set();
  for (const b of board?.players ?? []) {
    // Some boards list a player twice (at two positions); keep the higher rank.
    const key = `${normalizeName(b.name)}|${String(b.school).toLowerCase()}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const cands = (byName.get(normalizeName(b.name)) ?? []).filter((p) => !matchOf.has(p.id));
    const scored = cands.map((p) => ({ p, s: schoolScore(b.school, p.school) })).sort((x, y) => y.s - x.s || snapsOf(y.p) - snapsOf(x.p));
    const best = scored[0];
    if (best && (best.s > 0 || cands.length === 1)) matchOf.set(best.p.id, b); else unmatched.push(b);
  }

  const list = [];
  for (const p of by.values()) {
    const b = matchOf.get(p.id);
    if (!b && (!p.eligible || p.eligible < DRAFT_YEAR || p.eligible > LAST_ELIGIBLE)) continue;
    const rows = Object.values(p.seasons);
    const snaps = rows.reduce((t, s) => t + s.snaps, 0);
    if (snaps < MIN_SNAPS && !b) continue;
    list.push({
      id: `pr-${p.id}`, pffId: p.id, name: p.name,
      position: b ? (BOARD_POS[b.position] ?? b.position) : p.position, pffPosition: p.position, school: b?.school ?? p.school,
      grade: Math.round((rows.reduce((t, s) => t + s.grade * s.snaps, 0) / snaps) * 10) / 10, snaps,
      grade2026: p.seasons[2026]?.grade ?? null, snaps2026: p.seasons[2026]?.snaps ?? 0,
      finalYear: p.eligible === DRAFT_YEAR,
      boardRank: b?.rank ?? null,
    });
  }
  list.sort((a, b) => b.grade - a.grade);
  list.forEach((p, i) => { p.gradeRank = i + 1; });
  const players = list.filter((p) => p.boardRank != null || p.gradeRank <= KEEP);
  // Board players PFF has no college grades for still get listed.
  for (const b of unmatched) {
    players.push({ id: `bb-${b.rank}`, pffId: null, name: b.name, position: BOARD_POS[b.position] ?? b.position, school: b.school, grade: null, snaps: 0, grade2026: null, snaps2026: 0, finalYear: null, boardRank: b.rank });
  }
  const doc = {
    builtAt: new Date().toISOString(),
    draftYear: DRAFT_YEAR,
    board: board ? { source: board.source, published: board.published ?? null, count: board.players.length, matched: players.filter((p) => p.boardRank != null && p.pffId).length, url: board.url ?? null } : null,
    players,
  };
  await writeFile(OUT, JSON.stringify(doc));
  log(`Prospects: ${players.length} draft-eligible for ${DRAFT_YEAR}${board ? `, ${doc.board.matched}/${doc.board.count} big-board players matched` : ''}.`);
  return doc;
}

export async function loadProspects() {
  try { return JSON.parse(await readFile(OUT, 'utf8')); } catch { return null; }
}
