// "Grade my offseason": a deterministic scorecard (so redoing the
// offseason gives comparable grades) plus a brief that an analyst-voice
// write-up is generated from.
import { onBooks, scenarioDepth, completeness, usd, GROUPS } from './offseason.js';

const UNIT = {
  QB: 'QB', RB: 'RB', LWR: 'WR/TE', RWR: 'WR/TE', SWR: 'WR/TE', TE: 'WR/TE',
  LT: 'OL', LG: 'OL', C: 'OL', RG: 'OL', RT: 'OL',
  LDE: 'DL', LDT: 'DL', RDT: 'DL', RDE: 'DL', WLB: 'LB', MLB: 'LB', SLB: 'LB',
  LCB: 'DB', RCB: 'DB', NB: 'DB', SS: 'DB', FS: 'DB',
};
// What a rookie starter is expected to grade, by round.
const ROOKIE_GRADE = { 1: 66, 2: 62, 3: 60, 4: 58, 5: 57, 6: 56, 7: 55 };

export const LETTERS = [[93, 'A'], [90, 'A−'], [87, 'B+'], [83, 'B'], [80, 'B−'], [77, 'C+'], [73, 'C'], [70, 'C−'], [67, 'D+'], [60, 'D']];
export const letterFor = (score) => (LETTERS.find(([min]) => score >= min)?.[1] ?? 'F');
const clamp = (x, lo = 0, hi = 100) => Math.max(lo, Math.min(hi, x));
const round1 = (x) => Math.round(x * 10) / 10;

// Snap-weighted NFL regular-season grade over 2025–26.
function recentGrade(career) {
  const rows = (career?.seasons ?? []).filter((s) => s.league === 'nfl' && s.phase !== 'pre' && s.grade != null && s.snaps > 0 && s.season >= 2025);
  const snaps = rows.reduce((t, s) => t + s.snaps, 0);
  return snaps ? { grade: rows.reduce((t, s) => t + s.grade * s.snaps, 0) / snaps, snaps } : { grade: null, snaps: 0 };
}

export function gradeOffseason({ base, scenario, ev, roster, careers, market, pffPlayers }) {
  const byId = Object.fromEntries(roster.players.map((p) => [p.id, p]));
  const faById = Object.fromEntries((market?.freeAgents ?? []).map((f) => [f.id, f]));
  const ageOf = {};
  const accruedOf = {};
  for (const p of [...base.underContract, ...base.pendingFreeAgents]) { ageOf[p.id] = p.age; accruedOf[p.id] = p.accrued; }
  const pickById = Object.fromEntries((ev.picks ?? []).map((p) => [p.id, p]));
  const signingByPlayer = Object.fromEntries(ev.signed.map((s) => [s.playerId ?? s.id, s]));

  const info = (id) => {
    const pick = pickById[id];
    if (pick) {
      return { id, name: pick.name?.trim() || `Round ${pick.round} rookie`, position: pick.position || '', grade: ROOKIE_GRADE[pick.round] ?? 55, snaps: 0, age: 22, rookie: true, round: pick.round };
    }
    const fa = faById[id];
    const s = signingByPlayer[id];
    if (fa || (s && !byId[id])) {
      return { id, name: fa?.name ?? s.name, position: fa?.position ?? s.position, grade: fa?.grade ?? s?.grade ?? null, snaps: (fa?.snaps2025 ?? 0) + (fa?.snaps2026 ?? 0) || s?.snaps || 0, age: fa?.age ?? null, accrued: fa?.accrued ?? null, team: fa?.team ?? s?.team, signing: true };
    }
    const p = byId[id];
    const r = recentGrade(careers?.[id]);
    const dob = pffPlayers?.[id]?.bio?.dob;
    return {
      id, name: p?.name ?? id, position: p?.position ?? '', grade: r.grade, snaps: r.snaps,
      age: ageOf[id] ?? (dob ? 2027 - Number(String(dob).slice(0, 4)) : null), accrued: accruedOf[id] ?? null, signing: !!s,
    };
  };

  const lineup = (depth) => {
    const out = [];
    for (const unit of ['offense', 'defense']) for (const s of depth[unit] ?? []) if (s.players[0]) out.push({ slot: s.slot, ...info(s.players[0]) });
    return out;
  };
  const before = lineup(roster.depthChart);
  const depth = scenarioDepth(roster.depthChart, scenario, ev);
  const after = lineup(depth);
  const avg = (xs) => { const g = xs.filter((x) => x.grade != null); return g.length ? g.reduce((t, x) => t + x.grade, 0) / g.length : null; };
  const units = {};
  for (const [label, lu] of [['before', before], ['after', after]]) {
    for (const x of lu) ((units[UNIT[x.slot] ?? 'Other'] ??= { before: [], after: [] })[label]).push(x);
  }
  const unitRows = Object.entries(units).map(([unit, u]) => ({ unit, before: avg(u.before), after: avg(u.after) }));
  const startersBefore = avg(before);
  const startersAfter = avg(after);
  const delta = startersBefore != null && startersAfter != null ? startersAfter - startersBefore : 0;

  // Who changed at each starting spot.
  const beforeBySlot = Object.fromEntries(before.map((x) => [x.slot, x]));
  const changes = after.filter((x) => beforeBySlot[x.slot] && beforeBySlot[x.slot].id !== x.id).map((x) => ({ slot: x.slot, out: beforeBySlot[x.slot], in: x }));

  // ---- Roster completeness ----
  const positionOf = (id) => pickById[id]?.position || byId[id]?.position || faById[id]?.position || signingByPlayer[id]?.position || '';
  const done = completeness(depth, ev, positionOf);
  const qbCount = done.groups.find((g) => g.key === 'QB')?.count ?? 0;
  const ls = [...onBooks(ev)].some((id) => positionOf(id) === 'LS');
  const gaps = [];
  for (const s of done.emptyStarters) gaps.push(`no starter at ${s.slot}`);
  if (qbCount < 2) gaps.push('no backup quarterback');
  if (!ls) gaps.push('no long snapper');
  for (const g of done.groups) if (g.short > 0) gaps.push(`${g.label} ${g.count}/${g.target}`);

  // ---- Contracts vs market ----
  const deals = [];
  for (const p of ev.pending) {
    if (p.move?.type !== 'resign') continue;
    const est = market?.players?.[p.id]?.estimate;
    const apy = Number(p.move.total) / Math.max(1, Number(p.move.years) || 1);
    deals.push({ name: p.name, kind: 're-sign', apy, years: Number(p.move.years) || 1, estApy: est?.apy ?? null, estYears: est?.years ?? null, cap: p.newCap });
  }
  for (const s of ev.signed) {
    const est = faById[s.playerId]?.estimate ?? null;
    deals.push({ name: s.name, kind: 'signing', position: s.position, team: s.team, apy: Number(s.total) / Math.max(1, Number(s.years) || 1), years: Number(s.years) || 1, estApy: est?.apy ?? null, estYears: est?.years ?? null, cap: s.newCap });
  }
  const priced = deals.filter((d) => d.estApy);
  const overpay = priced.reduce((t, d) => t + Math.max(0, d.apy - d.estApy), 0);
  const underpay = priced.reduce((t, d) => t + Math.max(0, d.estApy - d.apy), 0);

  // ---- Experience and risk ----
  const lightStarters = after.filter((x) => !x.rookie && x.snaps < 300);
  const oldStarters = after.filter((x) => (x.age ?? 0) >= 33);
  const rookieStarters = after.filter((x) => x.rookie);
  const cutPlayers = ev.under.filter((p) => p.cut).map((p) => ({ ...info(p.id), savings: p.cut.savings2027, dead: p.cut.dead2027, postJune1: !!p.move?.postJune1 }));
  const departures = ev.pending.filter((p) => !p.move || p.move.type === 'walk').map((p) => ({ ...info(p.id), type: p.type, decided: !!p.move }));
  const resigned = ev.pending.filter((p) => p.move?.type === 'resign' || p.move?.type === 'tender').map((p) => ({ ...info(p.id), move: p.move.type, cap: p.newCap }));

  // ---- Scores (0–100) ----
  const quality = clamp(72 + delta * 6);
  const space = ev.capSpace;
  let cap = space < 0 ? clamp(40 + space / 1e6 * 3, 0, 40) : space < 5e6 ? 70 + space / 5e6 * 15 : space <= 30e6 ? 88 : clamp(88 - (space - 30e6) / 1e6 * 0.5, 70, 88);
  cap -= clamp((ev.dead2027 - 30e6) / 1e6 * 0.4, 0, 20);
  cap -= clamp((ev.dead2028 - 10e6) / 1e6 * 0.3, 0, 10);
  cap = clamp(cap);
  const groupShort = done.groups.reduce((t, g) => t + g.short, 0);
  const complete = clamp(100 - done.emptyStarters.length * 12 - (qbCount < 2 ? 15 : 0) - (ls ? 0 : 8) - groupShort * 3 - Math.max(0, 53 - done.rosterCount) * 1.5);
  const prospectList = market?.prospects?.players ?? [];
  const sameName = (p) => (x) => x.name.toLowerCase() === p.name.trim().toLowerCase();
  const prospectOf = (p) => prospectList.find((x) => x.id === p.prospectId)
    ?? (p.name ? prospectList.find((x) => x.boardRank && sameName(p)(x)) ?? prospectList.find(sameName(p)) : null);
  const boardSize = market?.prospects?.board?.count ?? 0;
  // A prospect off the board counts as ranked just past its end, when the board reaches well past the pick.
  const rankOf = (p, x) => x?.boardRank ?? (x && boardSize && boardSize >= p.overall * 1.5 ? boardSize + 1 : null);
  // Draft value: where each pick's prospect sits on the big board vs. the pick number.
  const drafted = (ev.picks ?? []).filter((p) => !p.traded).map((p) => { const x = prospectOf(p); return { p, x, rank: rankOf(p, x) }; }).filter(({ rank }) => rank);
  const reaches = drafted.filter(({ p, rank }) => rank > p.overall * 1.5);
  const steals = drafted.filter(({ p, rank }) => rank < p.overall * 0.8);
  const draftAdj = steals.length * 3 - reaches.reduce((t, { p, rank }) => t + Math.min(12, (rank / p.overall - 1.5) * 6), 0);
  const where = ({ x }) => (x.boardRank ? `board #${x.boardRank}` : `not in the board’s top ${boardSize}`);
  const value = clamp(80 - overpay / 1e6 * 1.5 + underpay / 1e6 * 0.5 + draftAdj);
  const draftNote = [
    reaches.length && `reach${reaches.length > 1 ? 'es' : ''}: ${reaches.map((d) => `${d.x.name} (${where(d)}) at #${d.p.overall}`).join(', ')}`,
    steals.length && `value: ${steals.map((d) => `${d.x.name} (${where(d)}) at #${d.p.overall}`).join(', ')}`,
  ].filter(Boolean).join('; ');
  const risk = clamp(90 - lightStarters.length * 6 - oldStarters.length * 4 - rookieStarters.length * 3);
  const parts = [
    { key: 'quality', label: 'Starting lineup', weight: 0.4, score: quality, note: startersBefore != null ? `Starters’ PFF grade ${round1(startersBefore)} → ${round1(startersAfter)} (2025–26, snap-weighted)` : '' },
    { key: 'cap', label: 'Cap health', weight: 0.2, score: cap, note: `${usd(space)} cap space; ${usd(ev.dead2027)} dead money in 2027, ${usd(ev.dead2028)} in 2028` },
    { key: 'complete', label: 'Roster completeness', weight: 0.2, score: complete, note: gaps.length ? gaps.slice(0, 5).join(', ') : `${done.rosterCount}/53, every starting spot filled` },
    { key: 'value', label: 'Contracts & draft value', weight: 0.1, score: value, note: [priced.length ? `${usd(overpay)} a year over contract estimates, ${usd(underpay)} under` : 'No deals with a market estimate', draftNote].filter(Boolean).join('; ') },
    { key: 'risk', label: 'Risk', weight: 0.1, score: risk, note: [lightStarters.length && `${lightStarters.length} starter(s) under 300 snaps`, oldStarters.length && `${oldStarters.length} starter(s) 33+`, rookieStarters.length && `${rookieStarters.length} rookie starter(s)`].filter(Boolean).join(', ') || 'Proven, prime-age starters' },
  ].map((p) => ({ ...p, score: Math.round(p.score), letter: letterFor(Math.round(p.score)) }));
  const score = Math.round(parts.reduce((t, p) => t + p.score * p.weight, 0));

  const draft = market?.draft;
  return {
    score, letter: letterFor(score), parts,
    facts: {
      scenarioName: scenario.name,
      record: typeof draft?.bearsRecord === 'string' ? draft.bearsRecord : null,
      topTeams: (draft?.order ?? []).slice(-6).reverse().map((t) => `${t.abbr} ${t.wins}-${t.losses}`),
      cap: { space, start: ev.baselineSpace, teamCap: ev.teamCap, dead2027: ev.dead2027, dead2028: ev.dead2028, cutSavings: ev.cutSavings, added: ev.added },
      startersBefore, startersAfter, delta, unitRows, changes,
      cuts: cutPlayers, departures, resigned, deals,
      picks: (ev.picks ?? []).map((p) => {
        const x = prospectOf(p);
        return { round: p.round, overall: p.overall, traded: !!p.traded, name: p.name?.trim() || null, position: p.position || x?.position || null, school: x?.school ?? p.school ?? null, collegeGrade: x?.grade ?? p.prospectGrade ?? null, boardRank: x?.boardRank ?? p.boardRank ?? null, cap: p.cost?.year1 ?? null };
      }),
      gaps, rosterCount: done.rosterCount,
      lightStarters, oldStarters, rookieStarters,
      ageBefore: avg(before.map((x) => ({ grade: x.age }))), ageAfter: avg(after.map((x) => ({ grade: x.age }))),
    },
  };
}

// The prompt for the analyst write-up. Plain facts only; the grade is fixed.
export function analystPrompt(result, { gm = 'Ryan Poles', coach = 'Ben Johnson' } = {}) {
  const f = result.facts;
  const g = (x) => (x == null ? 'n/a' : round1(x));
  const who = (x) => `${x.name}${x.position ? ` (${x.position}` : ' ('}${x.age ? `, ${x.age}` : ''}${x.grade != null ? `, PFF ${g(x.grade)} on ${x.snaps} snaps 2025–26` : ''})`;
  const lines = [];
  lines.push(`Chicago Bears 2027 offseason plan "${f.scenarioName}". GM ${gm}, head coach ${coach}. The Bears are ${f.record ?? 'n/a'} in 2026; the league's best records: ${f.topTeams.join(', ')}.`);
  lines.push(`OVERALL GRADE (fixed, do not change): ${result.letter} (${result.score}/100).`);
  lines.push('Scorecard: ' + result.parts.map((p) => `${p.label} ${p.letter} (${p.score}) — ${p.note}`).join('; '));
  lines.push(`Cap: started at ${usd(f.cap.start)} of space, ends at ${usd(f.cap.space)} (2027 cap ${usd(f.cap.teamCap)}). Cuts saved ${usd(f.cap.cutSavings)}; dead money ${usd(f.cap.dead2027)} in 2027 and ${usd(f.cap.dead2028)} pushed to 2028.`);
  lines.push('Cuts: ' + (f.cuts.length ? f.cuts.map((c) => `${who(c)} saves ${usd(c.savings)}, ${usd(c.dead)} dead${c.postJune1 ? ', post–June 1' : ''}`).join('; ') : 'none'));
  lines.push('Re-signed/tendered: ' + (f.resigned.length ? f.resigned.map((r) => `${who(r)} at ${usd(r.cap)} 2027 cap`).join('; ') : 'none'));
  lines.push('Let walk or undecided free agents: ' + (f.departures.length ? f.departures.map((d) => `${who(d)} ${d.type}${d.decided ? '' : ' (no decision)'}`).join('; ') : 'none'));
  lines.push('Outside signings and re-sign terms vs market estimate: ' + (f.deals.length ? f.deals.map((d) => `${d.name}${d.team ? ` from ${d.team}` : ''} ${d.kind}: ${d.years} yr at ${usd(d.apy)}/yr${d.estApy ? ` (estimate ${usd(d.estApy)}/yr)` : ''}`).join('; ') : 'none'));
  lines.push('Draft: ' + f.picks.map((p) => (p.traded ? `R${p.round} traded away` : `R${p.round} #${p.overall}${p.name ? ` ${p.name}` : ''}${p.position ? ` ${p.position}` : ''}${p.school ? ` (${p.school}${p.collegeGrade != null ? `, PFF college grade ${p.collegeGrade}` : ''}${p.boardRank ? `, big board #${p.boardRank}` : ''})` : ''}`)).join('; '));
  lines.push(`Starting lineup PFF grade (2025–26) ${g(f.startersBefore)} today → ${g(f.startersAfter)} in 2027; average starter age ${g(f.ageBefore)} → ${g(f.ageAfter)}. By unit: ` + f.unitRows.map((u) => `${u.unit} ${g(u.before)} → ${g(u.after)}`).join(', '));
  lines.push('Starting-spot changes: ' + (f.changes.length ? f.changes.map((c) => `${c.slot}: ${who(c.out)} → ${who(c.in)}${c.in.rookie ? ' [rookie, grade is an expectation]' : ''}`).join('; ') : 'none'));
  lines.push('Roster gaps: ' + (f.gaps.length ? f.gaps.join(', ') : 'none') + `. Roster count ${f.rosterCount}/53.`);
  return `You are an NFL analyst writing a sharp, entertaining offseason report card on the Chicago Bears, in the voice of a TV/web football analyst talking about GM ${gm}'s moves. Talk about the real players by name and place the moves in the context of the league and the Bears' situation. Be candid: praise smart moves, call out mistakes. Use ONLY the facts below for numbers, contracts and grades; do not invent stats, injuries, trades or quotes. Keep the overall grade exactly as given.

FACTS
${lines.join('\n')}

Reply with only a JSON object:
{"headline": "punchy headline, max 12 words",
 "lede": "2-3 sentence opening take",
 "sections": [{"title": "short title", "body": "1 paragraph, 3-5 sentences"}],
 "best_move": "one sentence",
 "worst_move": "one sentence",
 "verdict": "2 sentences: are they better, are they contenders",
 "to_raise_the_grade": ["3 specific, actionable suggestions using the scorecard"]}
Use 3-4 sections (e.g. the cuts, the spending, the draft, the depth chart).`;
}

// A plain report for when Claude isn't available (local server mode).
export function fallbackReport(result) {
  const f = result.facts;
  const weakest = [...result.parts].sort((a, b) => a.score - b.score);
  const best = f.changes.filter((c) => c.in.grade != null && c.out.grade != null).sort((a, b) => (b.in.grade - b.out.grade) - (a.in.grade - a.out.grade));
  return {
    headline: `${result.letter}: ${f.delta > 0.5 ? 'better on paper' : f.delta < -0.5 ? 'a step back on paper' : 'about the same on paper'}, ${usd(f.cap.space)} in cap space`,
    lede: `The starting lineup moves from ${round1(f.startersBefore)} to ${round1(f.startersAfter)} on PFF grades over 2025–26.`,
    sections: [],
    best_move: best[0] ? `${best[0].slot}: ${best[0].in.name} (${round1(best[0].in.grade)}) replaces ${best[0].out.name} (${round1(best[0].out.grade)}).` : '',
    worst_move: best.length > 1 ? `${best.at(-1).slot}: ${best.at(-1).in.name} (${round1(best.at(-1).in.grade)}) replaces ${best.at(-1).out.name} (${round1(best.at(-1).out.grade)}).` : '',
    verdict: '',
    to_raise_the_grade: weakest.slice(0, 3).map((p) => `${p.label} (${p.letter}): ${p.note}`),
  };
}

export { GROUPS };
