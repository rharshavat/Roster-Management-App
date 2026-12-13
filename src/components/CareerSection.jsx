import { useEffect, useState } from 'react';
import Grade from './Grade.jsx';
import { canSync, compactCareer, playerCareer } from '../api.js';
import { GRADE_MODES, careerGrade, gradeFor } from '../lib.js';
import { columnsFor } from '../careerColumns.js';

const fmt = (v) => (v == null ? '' : typeof v === 'number' && !Number.isInteger(v) ? v.toFixed(1) : v.toLocaleString());

export default function CareerSection({ player, seasonGrade, pffSeason, teamMode, override, onOverride, onCareerLoaded }) {
  const [state, setState] = useState({ loading: true });

  async function load(refresh = false) {
    setState((s) => ({ ...s, loading: true, error: null }));
    try {
      const data = await playerCareer(player.id, refresh);
      setState({ data });
      onCareerLoaded?.(player.id, compactCareer(data));
    } catch (e) {
      setState({ error: e.message });
    }
  }

  useEffect(() => { load(); }, [player.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const career = state.data;
  const options = {
    season: seasonGrade.grade != null || !career ? seasonGrade : gradeFor('season', player, null, career, pffSeason),
    nfl: career ? careerGrade(career, 'nfl') : {},
    all: career ? careerGrade(career, 'all') : {},
    pre: career ? careerGrade(career, 'pre') : {},
  };
  const active = override ?? teamMode;

  return (
    <div className="career">
      <div className="mode-cards" role="radiogroup" aria-label="Grade shown for this player">
        {Object.entries(GRADE_MODES).map(([k, m]) => (
          <button key={k} role="radio" aria-checked={active === k} className={`mode-card${active === k ? ' active' : ''}`} onClick={() => onOverride(player.id, k === teamMode ? null : k)}>
            <span className="mode-card-label">{m.label}</span>
            <Grade value={options[k].grade} title={options[k].label} mode={k} />
            <span className="mode-card-sub">{options[k].snaps != null ? `${options[k].snaps.toLocaleString()} snaps` : ''}</span>
          </button>
        ))}
      </div>
      <p className="hint">
        Shown across the app: <b>{GRADE_MODES[active].label}</b>
        {override ? <> (set for this player · <button className="link" onClick={() => onOverride(player.id, null)}>use team setting</button>)</> : ' (team setting)'}.
        Career grades are averages weighted by snaps; NFL career excludes preseason, which is listed separately.
      </p>

      {state.loading && <p className="hint">Loading career history…</p>}
      {state.error && <p className="msg error">{state.error}{canSync && <> <button className="link" onClick={() => load(true)}>Retry</button></>}</p>}
      {career && (career.seasons.length === 0 ? <p className="hint">PFF has no graded seasons for this player.</p> : (
        <CareerTable career={career} position={player.position} onRefresh={() => load(true)} />
      ))}
    </div>
  );
}

// Preseason and college seasons get their own chip colours.
const kindOf = (s) => (s.league === 'ncaa' ? 'college' : s.phase === 'pre' ? 'pre' : null);

const GROUPS = [
  { key: 'nfl', label: 'NFL career', test: (s) => s.league === 'nfl' && s.phase !== 'pre' },
  { key: 'pre', label: 'NFL preseason', test: (s) => s.league === 'nfl' && s.phase === 'pre' },
  { key: 'ncaa', label: 'College', test: (s) => s.league === 'ncaa' },
];

function weighted(rows) {
  const graded = rows.filter((s) => s.grade != null && s.snaps > 0);
  const snaps = graded.reduce((t, s) => t + s.snaps, 0);
  return snaps ? graded.reduce((t, s) => t + s.grade * s.snaps, 0) / snaps : null;
}

export function CareerTable({ career, position, onRefresh }) {
  const { seasons } = career;
  const present = ([k]) => seasons.some((s) => s.stats[k] != null);
  const spec = columnsFor(career, position);
  const gradeCols = spec.grades.filter(present);
  const statCols = spec.stats.filter(present);
  const summary = GROUPS.map((g) => {
    const rows = career.seasons.filter(g.test);
    if (!rows.length) return null;
    return { ...g, seasons: rows.length, snaps: rows.reduce((t, s) => t + s.snaps, 0), grade: weighted(rows) };
  }).filter(Boolean);

  return (
    <>
      <div className="table-wrap">
        <table className="career-table">
          <thead>
            <tr>
              <th>Season</th><th>Team</th><th>{career.gradeLabel}</th>
              {gradeCols.map(([k, l]) => <th key={k}>{l}</th>)}
              <th className="num">Snaps</th>
              {statCols.map(([k, l]) => <th key={k} className="num">{l}</th>)}
            </tr>
          </thead>
          <tbody>
            {seasons.map((s) => (
              <tr key={`${s.league}-${s.phase}-${s.season}`} className={s.league === 'ncaa' ? 'college' : s.phase === 'pre' ? 'preseason' : ''}>
                <td>
                  {s.season}
                  {s.league === 'ncaa' && <span className="level"> College</span>}
                  {s.phase === 'pre' && <span className="level pre"> Preseason</span>}
                </td>
                <td>{s.teams.join(' / ')}</td>
                <td><Grade value={s.grade} kind={kindOf(s)} /></td>
                {gradeCols.map(([k]) => <td key={k}><Grade value={s.stats[k]} /></td>)}
                <td className="num">{s.snaps.toLocaleString()}</td>
                {statCols.map(([k]) => <td key={k} className="num">{fmt(s.stats[k])}</td>)}
              </tr>
            ))}
          </tbody>
          <tfoot>
            {summary.map((t) => (
              <tr key={t.key}>
                <th>{t.label}</th>
                <td>{t.seasons} season{t.seasons > 1 ? 's' : ''}</td>
                <td><Grade value={t.grade} title="Weighted by snaps" kind={t.key === 'pre' ? 'pre' : t.key === 'ncaa' ? 'college' : null} /></td>
                {gradeCols.length > 0 && <td colSpan={gradeCols.length} />}
                <td className="num">{t.snaps.toLocaleString()}</td>
                {statCols.length > 0 && <td colSpan={statCols.length} />}
              </tr>
            ))}
          </tfoot>
        </table>
      </div>
      <p className="hint">
        Fetched {new Date(career.fetchedAt).toLocaleString()}{canSync && <> · <button className="link" onClick={onRefresh}>Refresh from PFF</button></>}
      </p>
    </>
  );
}
