import { useMemo, useState } from 'react';
import Grade from './Grade.jsx';
import { usd } from '../offseason.js';

// PFF position codes → the filters shown.
const FILTERS = [
  ['all', 'All'], ['QB', 'QB'], ['HB', 'RB'], ['WR', 'WR'], ['TE', 'TE'], ['T', 'OT'], ['G', 'G'], ['C', 'C'],
  ['ED', 'Edge'], ['DI', 'DT'], ['LB', 'LB'], ['CB', 'CB'], ['S', 'S'],
];
const POS_LABEL = Object.fromEntries(FILTERS);

// Expected 2027 free agents around the league (contracts ending after 2026),
// with PFF grades and estimated contracts. "Sign" adds them to the scenario.
export default function FreeAgentBrowser({ freeAgents, signedIds, onSign, onOpen }) {
  const [pos, setPos] = useState('all');
  const [ufaOnly, setUfaOnly] = useState(true);
  const [sort, setSort] = useState('grade');
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(null);

  const rows = useMemo(() => {
    const q = query.trim().toLowerCase();
    return freeAgents
      .filter((f) => (pos === 'all' || f.position === pos) && (!ufaOnly || f.type === 'UFA') && (!q || f.name.toLowerCase().includes(q) || (f.team ?? '').toLowerCase().includes(q)))
      .sort((a, b) => (sort === 'grade' ? b.grade - a.grade : (b.estimate?.apy ?? 0) - (a.estimate?.apy ?? 0)))
      .slice(0, 60);
  }, [freeAgents, pos, ufaOnly, sort, query]);

  if (!freeAgents?.length) return <p className="hint">No league free-agent list in this data yet.</p>;

  return (
    <div className="fa-browser">
      <div className="fa-filters" role="group" aria-label="Position">
        {FILTERS.map(([k, l]) => <button key={k} aria-pressed={pos === k} onClick={() => setPos(k)}>{l}</button>)}
      </div>
      <div className="fa-controls">
        <input type="search" placeholder="Search name or team" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Search free agents" />
        <select value={sort} onChange={(e) => setSort(e.target.value)} aria-label="Sort">
          <option value="grade">Best PFF grade</option>
          <option value="apy">Highest expected contract</option>
        </select>
        <label className="check small"><input type="checkbox" checked={ufaOnly} onChange={(e) => setUfaOnly(e.target.checked)} /> Unrestricted only</label>
      </div>
      <div className="fa-list">
        {rows.map((f) => {
          const e = f.estimate;
          const signed = signedIds.has(f.id);
          return (
            <div key={f.id} className={`fa-card ${signed ? 'signed' : ''}`}>
              <div className="fa-card-head">
                <div className="fa-card-who">
                  <button className="link name-link strong" onClick={() => onOpen?.(f.id)}>{f.name}</button>
                  <span className="op-meta">{POS_LABEL[f.position] ?? f.position} · {f.team}{f.age ? ` · age ${f.age}` : ''}</span>
                </div>
                <span className={`fa-type fa-${f.type.toLowerCase()}`}>{f.type}</span>
                <Grade value={f.grade} title="PFF grade, 2025–26 (weighted by snaps)" snaps={f.snaps2026 || f.snaps2025} />
              </div>
              <div className="fa-card-body">
                {e ? (
                  <button className="estimate" onClick={() => setOpen(open === f.id ? null : f.id)} aria-expanded={open === f.id}>
                    Est. <b>{usd(e.apy)}/yr</b> × {e.years}{e.guaranteed ? `, ${usd(e.guaranteed)} gtd` : ''} ▾
                  </button>
                ) : <span className="hint">No estimate</span>}
                <button className={signed ? '' : 'primary'} disabled={signed} onClick={() => onSign(f)}>{signed ? 'Signed ✓' : 'Sign'}</button>
              </div>
              {open === f.id && f.comps?.length > 0 && (
                <div className="table-wrap">
                  <table className="contract-table">
                    <thead><tr><th>Comparable</th><th>Signed</th><th className="num">Per year</th><th className="num">Yrs</th><th>Prior grade</th></tr></thead>
                    <tbody>{f.comps.map((c) => (
                      <tr key={`${c.name}-${c.year}`}><td>{c.name}</td><td>{c.year} {c.team}</td><td className="num strong">{usd(c.apy)}</td><td className="num">{c.years}</td><td><Grade value={c.grade} /></td></tr>
                    ))}</tbody>
                  </table>
                </div>
              )}
            </div>
          );
        })}
        {!rows.length && <p className="hint">No free agents match.</p>}
      </div>
      <p className="hint">Players whose contracts end after 2026, as of today; some will be extended or tagged before March. Grades blend 2025–26 (weighted by snaps); “Unrestricted” assumes 4+ accrued seasons. Estimates use the same comparable-contracts model as the Bears’ own free agents.</p>
    </div>
  );
}
