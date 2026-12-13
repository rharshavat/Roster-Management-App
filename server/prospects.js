// 2027 draft prospects from PFF's college data, with school, position and
// 2025–26 PFF grades. PFF's `eligible_season` is the draft after a player's
// last possible college season; anyone with 2029 or earlier is three years
// out of high school and can enter the 2027 draft (2027 = final season).
// A big board (ranked list from an outlet) can be merged in from
// data/pff-cache/bigboard-2027.json: { source, published, players: [{ rank, name, position, school }] }.
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { normalizeName, pffGet } from './pff.js';
import { CACHE_DIR } from './store.js';

const OUT = path.join(CACHE_DIR, 'prospects-2027.json');
const BOARD = path.join(CACHE_DIR, 'bigboard-2027.json');
const DRAFT_YEAR = 2027;
const LAST_ELIGIBLE = DRAFT_YEAR + 2;
const MIN_SNAPS = 300; // 2025–26 college snaps to be listed without a board rank
const KEEP = 1200;
const POS = { HB: 'RB', FB: 'RB', T: 'OT', G: 'OG', ED: 'DE', DI: 'DT' };

async function facet(report, season, log) {
  const file = path.join(CACHE_DIR, `ncaa-${report.replace('/', '-')}-${season}.json`);
  try { return JSON.parse(await readFile(file, 'utf8')); } catch {}
  log(`Fetching NCAA ${report} ${season}…`);
  const data = await pffGet(`/v1/facet/${report}`, { league: 'ncaa', season }, 3);
  const rows = Object.values(data).find(Array.isArray) ?? [];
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
  const boardRank = new Map((board?.players ?? []).map((b) => [normalizeName(b.name), b]));

  const list = [];
  for (const p of by.values()) {
    if (!p.eligible || p.eligible < DRAFT_YEAR || p.eligible > LAST_ELIGIBLE) continue;
    const rows = Object.values(p.seasons);
    const snaps = rows.reduce((t, s) => t + s.snaps, 0);
    const b = boardRank.get(normalizeName(p.name));
    if (snaps < MIN_SNAPS && !b) continue;
    list.push({
      id: `pr-${p.id}`, pffId: p.id, name: p.name, position: p.position, school: p.school,
      grade: Math.round((rows.reduce((t, s) => t + s.grade * s.snaps, 0) / snaps) * 10) / 10, snaps,
      grade2026: p.seasons[2026]?.grade ?? null, snaps2026: p.seasons[2026]?.snaps ?? 0,
      finalYear: p.eligible === DRAFT_YEAR,
      boardRank: b?.rank ?? null,
    });
  }
  list.sort((a, b) => b.grade - a.grade);
  list.forEach((p, i) => { p.gradeRank = i + 1; });
  const players = list.filter((p) => p.boardRank != null || p.gradeRank <= KEEP);
  const doc = {
    builtAt: new Date().toISOString(),
    draftYear: DRAFT_YEAR,
    board: board ? { source: board.source, published: board.published ?? null, count: board.players.length, matched: players.filter((p) => p.boardRank != null).length } : null,
    players,
  };
  await writeFile(OUT, JSON.stringify(doc));
  log(`Prospects: ${players.length} draft-eligible for ${DRAFT_YEAR}${board ? `, ${doc.board.matched}/${doc.board.count} big-board players matched` : ''}.`);
  return doc;
}

export async function loadProspects() {
  try { return JSON.parse(await readFile(OUT, 'utf8')); } catch { return null; }
}
