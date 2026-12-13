import { useState } from 'react';
import Grade from './Grade.jsx';
import { GROUPS, completeness, onBooks, rawDepth, scenarioDepth, undecided } from '../offseason.js';

const UNITS = [['offense', 'Offense'], ['defense', 'Defense'], ['specialTeams', 'Special teams']];

// The scenario's 2027 depth chart and how complete the roster is.
export default function OffseasonDepth({ roster, scenario, ev, grades, onSelect, updateScenario }) {
  const [editing, setEditing] = useState(false);
  const byId = Object.fromEntries(roster.players.map((p) => [p.id, p]));
  const signingById = Object.fromEntries(ev.signed.map((s) => [s.playerId ?? s.id, s]));
  const positionOf = (id) => byId[id]?.position ?? signingById[id]?.position ?? '';
  const nameOf = (id) => byId[id]?.name ?? signingById[id]?.name ?? id;
  const books = onBooks(ev);
  const open = undecided(ev);
  const resigned = new Set(ev.pending.filter((p) => p.move?.type === 'resign' || p.move?.type === 'tender').map((p) => p.id));
  const depth = scenarioDepth(roster.depthChart, scenario, ev);
  const done = completeness(depth, ev, positionOf);

  // Editing writes the scenario's own copy of the chart. Players hidden
  // right now (cut, walked) stay in it after the visible ones, so undoing
  // that move brings them back.
  const setSlot = (unit, idx, visible) => updateScenario((s) => {
    const raw = rawDepth(roster.depthChart, s);
    const shown = new Set(depth[unit][idx].players);
    // Hidden players keep their place; the visible places take the new order.
    const merged = [];
    let next = 0;
    for (const id of raw[unit][idx].players) {
      if (!shown.has(id) && !visible.includes(id)) merged.push(id);
      else if (next < visible.length) merged.push(visible[next++]);
    }
    while (next < visible.length) merged.push(visible[next++]);
    return { ...s, depthChart: { ...raw, [unit]: raw[unit].map((x, i) => (i === idx ? { ...x, players: merged } : x)) } };
  });
  const move = (unit, idx, from, to) => {
    const players = [...depth[unit][idx].players];
    if (to < 0 || to >= players.length) return;
    [players[from], players[to]] = [players[to], players[from]];
    setSlot(unit, idx, players);
  };

  const groupOf = (pos) => GROUPS.find((g) => g.positions.includes(pos))?.key;
  const addOptions = (slotPlayers, slotGroup) => [...books, ...open]
    .filter((id) => !slotPlayers.includes(id))
    .sort((a, b) => ((groupOf(positionOf(b)) === slotGroup) - (groupOf(positionOf(a)) === slotGroup)) || nameOf(a).localeCompare(nameOf(b)));

  return (
    <section className="unit">
      <h2>2027 depth chart <small>{done.startersFilled}/{done.startersTotal} starters</small></h2>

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
            {done.emptyStarters.map((s) => (
              <span key={`${s.unit}-${s.slot}`} className={`need ${s.pendingOnly ? 'pending' : ''}`} title={s.pendingOnly ? 'Only an undecided free agent here' : 'Nobody under contract'}>
                {s.slot}{s.pendingOnly ? ' (FA?)' : ''}
              </span>
            ))}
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
        <p className="hint" style={{ margin: 0 }}>
          Starts from today’s depth chart. Cut players and free agents you let walk drop off; undecided free agents show dimmed with <b>FA?</b>. Place new signings with Edit.
        </p>
        <div className="scenario-actions">
          {scenario.depthChart && <button onClick={() => updateScenario((s) => { const { depthChart, ...rest } = s; return rest; })}>Reset to today’s chart</button>}
          <button onClick={() => setEditing((e) => !e)} aria-pressed={editing}>{editing ? 'Done editing' : 'Edit depth chart'}</button>
        </div>
      </div>

      {UNITS.map(([unit, label]) => (
        <div key={unit} className="od-unit">
          <h3 className="od-unit-title">{label}</h3>
          <div className="table-wrap">
            <table className="depth-table od-table">
              <tbody>
                {(depth[unit] ?? []).map((slot, idx) => {
                  const slotGroup = groupOf(positionOf(slot.players[0]) || '');
                  const starter = slot.players.find((id) => books.has(id));
                  return (
                    <tr key={slot.slot} className={!starter && unit !== 'specialTeams' ? 'hole' : ''}>
                      <th scope="row">{slot.slot}</th>
                      <td className="od-chips">
                        {slot.players.length === 0 && <span className="need">Empty</span>}
                        {slot.players.map((id, i) => {
                          const g = grades[id] ?? {};
                          const tag = open.has(id) ? 'FA?' : signingById[id] ? 'New' : resigned.has(id) ? 'Re-signed' : null;
                          return (
                            <span key={id} className={`od-chip ${open.has(id) ? 'pending' : ''}`}>
                              {byId[id] ? <button className="link" onClick={() => onSelect(id)}>{nameOf(id)}</button> : <span>{nameOf(id)}</span>}
                              {tag && <span className={`od-tag od-${tag === 'FA?' ? 'fa' : tag === 'New' ? 'new' : 'resigned'}`}>{tag}</span>}
                              {byId[id] && <Grade value={g.grade} title={g.label} mode={g.mode} />}
                              {editing && (
                                <span className="chip-controls">
                                  <button title="Move up" disabled={i === 0} onClick={() => move(unit, idx, i, i - 1)}>◀</button>
                                  <button title="Move down" disabled={i === slot.players.length - 1} onClick={() => move(unit, idx, i, i + 1)}>▶</button>
                                  <button title="Remove from this spot" onClick={() => setSlot(unit, idx, slot.players.filter((x) => x !== id))}>✕</button>
                                </span>
                              )}
                            </span>
                          );
                        })}
                        {editing && (
                          <select className="move-select" aria-label={`Add a player at ${slot.slot}`} value="" onChange={(e) => e.target.value && setSlot(unit, idx, [...slot.players, e.target.value])}>
                            <option value="">+ Add…</option>
                            {addOptions(slot.players, slotGroup).map((id) => (
                              <option key={id} value={id}>{positionOf(id)} {nameOf(id)}{open.has(id) ? ' (FA?)' : signingById[id] ? ' (new)' : ''}</option>
                            ))}
                          </select>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      ))}
    </section>
  );
}
