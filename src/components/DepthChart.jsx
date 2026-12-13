import { useState } from 'react';
import { DepthTables } from './DepthTables.jsx';
import { PlayerChip } from './PlayerChip.jsx';
import { POSITIONS, RESERVE_STATUSES, TAGS, depthSlots, rosterMoves, setStatus } from '../lib.js';

export { DepthTables, PlayerChip };

export default function DepthChart({ roster, grades, onChange, onSelect }) {
  const [editing, setEditing] = useState(false);
  const byId = Object.fromEntries(roster.players.map((p) => [p.id, p]));

  // Save one or more spots in a single change: [{ unit, idx, players }].
  function updateSlots(changes) {
    const depthChart = { ...roster.depthChart };
    for (const { unit, idx, players } of changes) {
      depthChart[unit] = depthChart[unit].map((x, i) => (i === idx ? { ...x, players } : x));
    }
    onChange({ ...roster, depthChart });
  }
  // Putting a practice-squad player or free agent on the depth chart
  // moves them to the active roster.
  function addToSlot(unit, idx, pid) {
    const slots = roster.depthChart[unit].map((s, i) => (i === idx ? { ...s, players: [...s.players, pid] } : s));
    const next = { ...roster, depthChart: { ...roster.depthChart, [unit]: slots } };
    onChange(byId[pid].status === 'active' ? next : setStatus(next, pid, 'active'));
  }
  const movePlayer = (pid, status) => onChange(setStatus(roster, pid, status));

  const ps = roster.players.filter((p) => p.status === 'practice_squad');
  const reserves = roster.players.filter((p) => RESERVE_STATUSES.includes(p.status));
  const freeAgents = roster.players.filter((p) => p.status === 'free_agent');
  const offChart = roster.players.filter((p) => p.status === 'active'
    && !depthSlots(roster, p.id).some((s) => !/^(PT|PK|LS|H|KO|PR|KR)\d/.test(s) || ['P', 'K', 'LS'].includes(p.position)));
  const listProps = { grades, onSelect, onMove: editing ? movePlayer : null };

  return (
    <div className="depth">
      <div className="toolbar">
        <Legend />
        <button onClick={() => setEditing((e) => !e)} aria-pressed={editing}>
          {editing ? 'Done editing' : 'Edit depth chart'}
        </button>
      </div>

      <DepthTables
        depthChart={roster.depthChart} schemes={roster.schemes} byId={byId} grades={grades} editing={editing} onSelect={onSelect}
        onSlots={updateSlots}
        renderAdd={(unit, idx, slot) => <AddToSlot roster={roster} exclude={slot.players} onAdd={(pid) => addToSlot(unit, idx, pid)} />}
      />

      {offChart.length > 0 && (
        <section className="unit">
          <h2>Active, not on the depth chart <small>{offChart.length}</small></h2>
          <GroupedList players={offChart} {...listProps} />
        </section>
      )}

      <section className="unit">
        <h2>Practice squad <small>{ps.length}/17</small></h2>
        <GroupedList players={ps} {...listProps} />
      </section>

      <section className="unit">
        <h2>Reserves <small>{reserves.length}</small></h2>
        <GroupedList players={reserves} {...listProps} groupBy="status" />
      </section>

      <section className="unit">
        <h2>Free-agent targets <small>{freeAgents.length}</small></h2>
        <GroupedList players={freeAgents} {...listProps} />
      </section>
      {!editing && <p className="hint">Tap “Edit depth chart” to move players between the roster, practice squad, IR and free-agent targets, or open any player.</p>}
    </div>
  );
}

const ORDER = ['active', 'practice_squad', 'free_agent'];

function AddToSlot({ roster, exclude, onAdd }) {
  const options = roster.players
    .filter((p) => !exclude.includes(p.id) && !RESERVE_STATUSES.includes(p.status))
    .sort((a, b) => ORDER.indexOf(a.status) - ORDER.indexOf(b.status) || a.name.localeCompare(b.name));
  return (
    <select aria-label="Add player to slot" value="" onChange={(e) => e.target.value && onAdd(e.target.value)}>
      <option value="">+ Add…</option>
      {options.map((p) => (
        <option key={p.id} value={p.id}>{p.position} {p.name}{p.status === 'practice_squad' ? ' (PS)' : p.status === 'free_agent' ? ' (FA)' : ''}</option>
      ))}
    </select>
  );
}

export function GroupedList({ players, grades, onSelect, onMove, groupBy = 'position' }) {
  if (!players.length) return <p className="hint">None.</p>;
  const groups = {};
  for (const p of players) (groups[groupBy === 'status' ? p.status.replace('_', ' ') : p.position] ??= []).push(p);
  const keys = groupBy === 'position'
    ? Object.keys(groups).sort((a, b) => POSITIONS.indexOf(a) - POSITIONS.indexOf(b))
    : Object.keys(groups);
  return (
    <div className="table-wrap">
      <table className="depth-table">
        <tbody>
          {keys.map((k) => (
            <tr key={k}>
              <th scope="row">{groupBy === 'status' ? k.toUpperCase() : k}</th>
              <td className="chips">
                {groups[k].map((p) => (
                  <span key={p.id} className="chip-row-item">
                    <PlayerChip player={p} grade={grades[p.id]} onSelect={onSelect} />
                    {groupBy === 'status' && <span className="pos-badge">{p.position}</span>}
                    {onMove && (
                      <select className="move-select" aria-label={`Move ${p.name}`} value="" onChange={(e) => e.target.value && onMove(p.id, e.target.value)}>
                        <option value="">Move…</option>
                        {rosterMoves(p.status).map(([to, label]) => <option key={to} value={to}>{label}</option>)}
                      </select>
                    )}
                  </span>
                ))}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function Legend() {
  return (
    <div className="legend">
      <span className="chip-swatch tag-none">Returning</span>
      <span className="chip-swatch tag-new">{TAGS.new}</span>
      <span className="chip-swatch tag-draft">{TAGS.draft}</span>
      <span className="chip-swatch tag-udfa">{TAGS.udfa}</span>
    </div>
  );
}
