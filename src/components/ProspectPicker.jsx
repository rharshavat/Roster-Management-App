import { useMemo, useState } from 'react';
import Grade from './Grade.jsx';

const POS_GROUPS = ['All', 'QB', 'RB', 'WR', 'TE', 'OT', 'OG', 'C', 'DE', 'DT', 'LB', 'CB', 'S'];
const PAGE = 60;

// Pick a 2027 draft prospect for one of the Bears' picks.
export default function ProspectPicker({ prospects, pick, takenIds, onChoose, onClose, onOpen }) {
  const hasBoard = !!prospects?.board;
  const [pos, setPos] = useState(pick.position && POS_GROUPS.includes(pick.position) ? pick.position : 'All');
  const [q, setQ] = useState('');
  const [sort, setSort] = useState(hasBoard ? 'board' : 'grade');
  const [minSnaps, setMinSnaps] = useState(400);
  const [boardOnly, setBoardOnly] = useState(hasBoard);
  const [shown, setShown] = useState(PAGE);

  const rows = useMemo(() => {
    const needle = q.trim().toLowerCase();
    const list = (prospects?.players ?? []).filter((p) => (pos === 'All' || p.position === pos)
      && (!needle || p.name.toLowerCase().includes(needle) || p.school.toLowerCase().includes(needle))
      && (boardOnly ? p.boardRank != null : (p.boardRank != null || p.snaps >= minSnaps)));
    const by = {
      board: (a, b) => (a.boardRank ?? 1e9) - (b.boardRank ?? 1e9) || b.grade - a.grade,
      grade: (a, b) => b.grade - a.grade,
      grade2026: (a, b) => (b.grade2026 ?? 0) - (a.grade2026 ?? 0),
    }[sort];
    return list.sort(by);
  }, [prospects, pos, q, sort, minSnaps, boardOnly]);

  return (
    <div className="prospect-picker">
      <div className="fa-browser-head">
        <strong>Choose a prospect for round {pick.round}, pick #{pick.overall}</strong>
        <button className="link" onClick={onClose}>Close</button>
      </div>
      <p className="hint">
        {hasBoard
          ? <>Ranked by the {prospects.board.source} big board{prospects.board.published ? ` (updated ${prospects.board.published})` : ''}. The grade is PFF’s college grade over 2025–26. Players ranked well above this pick are flagged as likely gone. </>
          : <>No big board loaded, so prospects are sorted by PFF college grade (2025–26, snap-weighted). That’s a production measure, not a scouting ranking: small-school players grade high against weaker opponents. </>}
        Includes underclassmen who could declare early.
      </p>
      <div className="fa-filters">
        <select value={pos} onChange={(e) => { setPos(e.target.value); setShown(PAGE); }} aria-label="Position">
          {POS_GROUPS.map((x) => <option key={x}>{x}</option>)}
        </select>
        <input value={q} placeholder="Search name or school" onChange={(e) => { setQ(e.target.value); setShown(PAGE); }} aria-label="Search prospects" />
        <select value={sort} onChange={(e) => setSort(e.target.value)} aria-label="Sort">
          {hasBoard && <option value="board">Big board rank</option>}
          <option value="grade">PFF grade 2025–26</option>
          <option value="grade2026">PFF grade 2026</option>
        </select>
        {hasBoard && (
          <label className="check"><input type="checkbox" checked={boardOnly} onChange={(e) => { setBoardOnly(e.target.checked); setShown(PAGE); }} /> Big board only</label>
        )}
        {!boardOnly && (
          <select value={minSnaps} onChange={(e) => setMinSnaps(Number(e.target.value))} aria-label="Minimum snaps">
            {[0, 400, 800].map((n) => <option key={n} value={n}>{n ? `${n}+ snaps` : 'Any snaps'}</option>)}
          </select>
        )}
      </div>
      <ul className="prospect-list">
        {rows.slice(0, shown).map((p) => {
          const taken = takenIds.has(p.id);
          const likelyGone = hasBoard && p.boardRank != null && p.boardRank < pick.overall * 0.75;
          return (
            <li key={p.id} className={taken ? 'taken' : ''}>
              <span className="prospect-rank">{hasBoard ? (p.boardRank ? `#${p.boardRank}` : '—') : ''}</span>
              <span className="prospect-main">
                <button className="link name-link strong" onClick={() => onOpen?.(p.id)}>{p.name}</button>
                <span className="hint">{p.position} · {p.school}{p.finalYear ? ' · final year' : ''}</span>
                {likelyGone && <span className="prospect-flag">Likely gone by #{pick.overall}</span>}
              </span>
              <Grade value={p.grade} snaps={p.snaps} title={`PFF grade 2025–26: ${p.grade} on ${p.snaps} snaps${p.grade2026 != null ? `; 2026: ${p.grade2026} on ${p.snaps2026}` : ''}`} kind="college" />
              <button disabled={taken} onClick={() => onChoose(p)}>{taken ? 'Taken' : 'Draft'}</button>
            </li>
          );
        })}
      </ul>
      {rows.length === 0 && <p className="hint">No prospects match.</p>}
      {rows.length > shown && <button className="link" onClick={() => setShown(shown + PAGE)}>Show more ({rows.length - shown} left)</button>}
    </div>
  );
}
