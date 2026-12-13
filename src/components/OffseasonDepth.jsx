import { useState } from 'react';
import { DepthTables, GroupedList, Legend } from './DepthChart.jsx';
import { GROUPS, completeness, onBooks, rawDepth, scenarioDepth } from '../offseason.js';
import { POSITIONS, careerGrade } from '../lib.js';

const ST_SLOT = /^(PT|PK|LS|H|KO|PR|KR)$/;

// The scenario's 2027 depth chart, built like the main depth chart, plus
// how complete the 2027 roster is. Only players on the 2027 roster appear.
export default function OffseasonDepth({ roster, scenario, ev, grades, prospects, externalCareers, teamMode = 'season', onSelect, updateScenario }) {
  const [editing, setEditing] = useState(false);
  const books = onBooks(ev);
  const resigned = new Set(ev.pending.filter((p) => p.move?.type === 'resign' || p.move?.type === 'tender').map((p) => p.id));

  // Roster players plus new signings who aren't on the roster yet.
  const byId = {};
  for (const p of roster.players) {
    byId[p.id] = resigned.has(p.id) ? { ...p, availability: null, badge: 'Re-signed', badgeKind: 'resigned' } : { ...p, availability: null };
  }
  for (const s of ev.signed) {
    const id = s.playerId ?? s.id;
    byId[id] = { ...(byId[id] ?? { id, name: s.name, position: s.position, jersey: '', external: true }), tag: 'new', badge: 'New signing', badgeKind: 'new' };
  }
  for (const p of ev.picks ?? []) {
    if (p.traded) continue;
    byId[p.id] = { id: p.id, name: p.name?.trim() || `Rd ${p.round} pick #${p.overall}`, position: p.position || 'DRAFT', jersey: '', external: true, tag: 'draft', badge: 'Rookie', badgeKind: 'rookie' };
  }
  const positionOf = (id) => byId[id]?.position ?? '';
  // Outside signings and rookies follow the same grade switch as everyone
  // else, from their PFF careers (college counts as "this season" for rookies).
  const chartGrades = { ...grades };
  const externalGrade = (career, rookie, fallback, collegeAll) => {
    if (teamMode === 'season') {
      const row = career?.seasons.find((x) => x.league === (rookie ? 'ncaa' : 'nfl') && x.phase !== 'pre' && x.season === 2026 && x.grade != null);
      if (row) return { grade: row.grade, snaps: row.snaps, mode: 'season', kind: rookie ? 'college' : null, mark: rookie ? 'C' : undefined, label: `2026 ${rookie ? 'college ' : ''}${career.gradeLabel.toLowerCase()} (${row.teams.join('/')})` };
      return fallback;
    }
    if (!career) return teamMode === 'all' && collegeAll ? { ...collegeAll, mode: 'all' } : { grade: null, snaps: null, mode: teamMode, label: 'No PFF career downloaded yet' };
    return { ...careerGrade(career, teamMode), mode: teamMode };
  };
  for (const s of ev.signed) {
    const id = s.playerId ?? s.id;
    if (grades[id]) continue;
    chartGrades[id] = externalGrade(externalCareers?.[id], false, s.grade != null ? { grade: s.grade, snaps: s.snaps ?? null, mode: 'season', label: 'PFF grade, 2025–26' } : {});
  }
  const prospectList = prospects?.players ?? [];
  for (const p of ev.picks ?? []) {
    if (p.traded) continue;
    const x = prospectList.find((q) => q.id === p.prospectId)
      ?? (p.name?.trim() ? prospectList.find((q) => q.boardRank && q.name.toLowerCase() === p.name.trim().toLowerCase()) : null);
    if (!x) continue;
    chartGrades[p.id] = externalGrade(externalCareers?.[x.id], true,
      x.grade2026 != null ? { grade: x.grade2026, snaps: x.snaps2026, mode: 'season', kind: 'college', mark: 'C', label: `2026 PFF college grade (${x.school})` } : {},
      x.grade != null ? { grade: x.grade, snaps: x.snaps, label: `PFF college grade 2025–26 (${x.school})` } : null);
  }

  const depth = scenarioDepth(roster.depthChart, scenario, ev);
  const done = completeness(depth, ev, positionOf);

  // Edits write the scenario's own copy of the chart. Players hidden right
  // now (cut, or a free agent not re-signed) keep their place in it, so
  // undoing that move brings them back to their spot.
  const setSlots = (changes) => updateScenario((s) => {
    const raw = rawDepth(roster.depthChart, s);
    for (const { unit, idx, players: visible } of changes) {
      const shown = new Set(depth[unit][idx].players);
      const merged = [];
      let next = 0;
      for (const id of raw[unit][idx].players) {
        if (!shown.has(id) && !visible.includes(id)) merged.push(id);
        else if (next < visible.length) merged.push(visible[next++]);
      }
      while (next < visible.length) merged.push(visible[next++]);
      raw[unit] = raw[unit].map((x, i) => (i === idx ? { ...x, players: merged } : x));
    }
    return { ...s, depthChart: raw };
  });
  const setSlot = (unit, idx, players) => setSlots([{ unit, idx, players }]);

  const groupOf = (pos) => GROUPS.find((g) => g.positions.includes(pos))?.key;
  const renderAdd = (unit, idx, slot) => {
    const slotGroup = groupOf(positionOf(depth[unit][idx].players[0]) || '');
    const options = [...books]
      .filter((id) => byId[id] && !slot.players.includes(id))
      .sort((a, b) => ((groupOf(positionOf(b)) === slotGroup) - (groupOf(positionOf(a)) === slotGroup)) || byId[a].name.localeCompare(byId[b].name));
    return (
      <select aria-label={`Add player at ${slot.slot}`} value="" onChange={(e) => e.target.value && setSlot(unit, idx, [...slot.players, e.target.value])}>
        <option value="">+ Add…</option>
        {options.map((id) => <option key={id} value={id}>{positionOf(id)} {byId[id].name}{byId[id].badge ? ` (${byId[id].badge.toLowerCase()})` : ''}</option>)}
      </select>
    );
  };

  // On the 2027 roster but not in an offense/defense spot (specialists count
  // when they're in their special-teams spot).
  const placed = new Set();
  for (const [unit, slots] of Object.entries(depth)) {
    for (const s of slots) for (const id of s.players) {
      if (unit !== 'specialTeams' || (ST_SLOT.test(s.slot) && ['P', 'K', 'LS'].includes(positionOf(id)))) placed.add(id);
    }
  }
  const unplaced = [...books].filter((id) => byId[id] && !placed.has(id)).map((id) => byId[id])
    .sort((a, b) => POSITIONS.indexOf(a.position) - POSITIONS.indexOf(b.position));

  return (
    <div className="offseason-depth">
      <h2 className="od-title">2027 depth chart</h2>
      <div className="completeness">
        <div className={`cap-tile ${done.rosterCount < 53 ? 'neg' : 'pos'}`}>
          <span className="cap-value">{done.rosterCount}/53</span>
          <span className="cap-label">Players on the 2027 roster</span>
        </div>
        <div className={`cap-tile ${done.emptyStarters.length ? 'neg' : 'pos'}`}>
          <span className="cap-value">{done.startersFilled}/{done.startersTotal}</span>
          <span className="cap-label">Starting spots filled</span>
        </div>
        {done.emptyStarters.length > 0 && (
          <div className="needs">
            <span className="cap-label">Needs a starter:</span>
            {done.emptyStarters.map((s) => <span key={`${s.unit}-${s.slot}`} className="need">{s.slot}</span>)}
          </div>
        )}
        <div className="table-wrap group-table">
          <table>
            <thead><tr>{GROUPS.map((g) => <th key={g.key}>{g.label}</th>)}</tr></thead>
            <tbody><tr>{done.groups.map((g) => (
              <td key={g.key} className={g.short ? 'short' : 'ok'} title={`Typical: ${g.target}`}>{g.count}<span className="op-sub">/{g.target}</span></td>
            ))}</tr></tbody>
          </table>
        </div>
      </div>

      <div className="toolbar">
        <Legend />
        <div className="scenario-actions">
          {scenario.depthChart && <button onClick={() => updateScenario((s) => { const { depthChart, ...rest } = s; return rest; })}>Reset to today’s chart</button>}
          <button onClick={() => setEditing((e) => !e)} aria-pressed={editing}>{editing ? 'Done editing' : 'Edit depth chart'}</button>
        </div>
      </div>

      <DepthTables
        depthChart={depth} schemes={roster.schemes} byId={byId} grades={chartGrades}
        editing={editing} onSelect={onSelect} onSlots={setSlots} renderAdd={renderAdd}
      />

      <section className="unit">
        <h2>On the 2027 roster, not on the depth chart <small>{unplaced.length}</small></h2>
        <GroupedList players={unplaced} grades={chartGrades} onSelect={onSelect} />
        <p className="hint">Starts from today’s depth chart. Cut players and pending free agents come off it; re-sign or tender a free agent to bring him back, and place new signings with “Edit depth chart”.</p>
      </section>
    </div>
  );
}
