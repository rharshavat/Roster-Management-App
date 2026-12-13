import { useEffect, useRef, useState } from 'react';
import { analystPrompt, fallbackReport, gradeOffseason } from '../grading.js';

// What the grade depends on, so a stale report can be flagged.
const fingerprint = (s) => JSON.stringify([s.moves, s.signings, s.picks, s.depthChart]);

const ERROR_COPY = {
  rate_limited: 'Claude is busy or you’ve hit a usage limit. Try again in a bit.',
  session_expired: 'Sign in to claude.ai again, then try again.',
  invalid_json: 'The write-up came back garbled. Try again.',
  refused: 'Claude declined to write this one. Try again after changing a move.',
};

// "Grade my offseason": a fixed scorecard and letter grade, plus an
// analyst-voice write-up from Claude when the page can ask Claude.
export default function OffseasonGrade({ base, scenario, ev, roster, careers, market, pffPlayers, updateScenario }) {
  const [sample, setSample] = useState(undefined); // undefined: checking; null: unavailable
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');
  const [open, setOpen] = useState(true);
  const ctl = useRef(null);

  useEffect(() => {
    let live = true;
    (async () => {
      for (let i = 0; i < 30 && !window.claude?.use; i++) await new Promise((r) => setTimeout(r, 100));
      const s = window.claude?.use ? await window.claude.use('sample').catch(() => null) : null;
      if (live) setSample(() => s ?? null);
    })();
    return () => { live = false; ctl.current?.abort(); };
  }, []);

  const report = scenario.report;
  const stale = report && report.fingerprint !== fingerprint(scenario);
  const history = scenario.gradeHistory ?? [];

  const run = async () => {
    const result = gradeOffseason({ base, scenario, ev, roster, careers, market, pffPlayers });
    const entry = { at: new Date().toISOString(), letter: result.letter, score: result.score };
    const save = (narrative, by) => updateScenario((s) => ({
      ...s,
      report: { ...entry, parts: result.parts, narrative, by, fingerprint: fingerprint(s) },
      gradeHistory: [...(s.gradeHistory ?? []), entry].slice(-20),
    }));
    setNote('');
    setOpen(true);
    if (!sample) { save(fallbackReport(result), 'scorecard'); return; }
    setBusy(true);
    ctl.current = new AbortController();
    try {
      const out = await sample.json(analystPrompt(result), { signal: ctl.current.signal, cache: false });
      if (!out || typeof out !== 'object' || !out.headline) throw { code: 'invalid_json' };
      save(out, 'claude');
    } catch (e) {
      if (e?.code === 'cancelled') { setBusy(false); return; }
      if (['not_granted', 'sampling_disabled', 'not_declared', 'capability_disabled', 'capability_removed'].includes(e?.code)) setSample(null);
      setNote(ERROR_COPY[e?.code] ?? 'Couldn’t reach Claude for the write-up, so here’s the scorecard on its own.');
      save(fallbackReport(result), 'scorecard');
    }
    setBusy(false);
  };

  const n = report?.narrative;
  const best = history.length ? history.reduce((a, b) => (b.score > a.score ? b : a)) : null;
  return (
    <section className="unit grade-card">
      <div className="grade-head">
        <h2>Offseason grade</h2>
        <div className="grade-actions">
          {busy && <button onClick={() => ctl.current?.abort()}>Stop</button>}
          <button className="primary" onClick={run} disabled={busy || sample === undefined}>
            {busy ? 'Writing the report…' : report ? 'Regrade my offseason' : 'Grade my offseason'}
          </button>
        </div>
      </div>
      {!report && !busy && (
        <p className="hint">Get a letter grade and an analyst’s take on this plan. Change your moves and regrade to try to do better.{sample === null ? ' (The written take needs the claude.ai page; here you get the scorecard.)' : ''}</p>
      )}
      {busy && <p className="hint">Scoring the moves and writing the analyst’s take… this can take up to a minute.</p>}
      {note && <p className="msg info">{note}</p>}

      {report && (
        <>
          <div className="grade-summary">
            <div className={`grade-letter g-${report.letter[0]}`} aria-label={`Grade ${report.letter}`}>{report.letter}</div>
            <div>
              {n?.headline && <h3 className="grade-headline">{n.headline}</h3>}
              <p className="hint">
                {report.score}/100 · graded {new Date(report.at).toLocaleString()}
                {stale && <strong className="grade-stale"> · You’ve changed moves since. Regrade to update.</strong>}
              </p>
              {history.length > 1 && (
                <p className="grade-history">
                  Attempts: {history.slice(-8).map((h, i) => <span key={i} className={`hist g-${h.letter[0]}`} title={new Date(h.at).toLocaleString()}>{h.letter}</span>)}
                  {best && <span className="hint"> · best {best.letter} ({best.score})</span>}
                </p>
              )}
            </div>
            <button className="link" onClick={() => setOpen(!open)}>{open ? 'Hide' : 'Show'} report</button>
          </div>

          {open && (
            <>
              <table className="grade-parts">
                <tbody>
                  {report.parts.map((p) => (
                    <tr key={p.key}>
                      <th>{p.label} <small>{Math.round(p.weight * 100)}%</small></th>
                      <td><span className={`grade-pill g-${p.letter[0]}`}>{p.letter}</span></td>
                      <td className="hint">{p.note}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {n?.lede && <p className="grade-lede">{n.lede}</p>}
              {(n?.sections ?? []).map((s, i) => (
                <div key={i} className="grade-section">
                  <h4>{String(s.title ?? '')}</h4>
                  <p>{String(s.body ?? '')}</p>
                </div>
              ))}
              {(n?.best_move || n?.worst_move) && (
                <div className="grade-bw">
                  {n.best_move && <p><strong>Best move:</strong> {String(n.best_move)}</p>}
                  {n.worst_move && <p><strong>Worst move:</strong> {String(n.worst_move)}</p>}
                </div>
              )}
              {n?.verdict && <p className="grade-verdict"><strong>Verdict:</strong> {String(n.verdict)}</p>}
              {Array.isArray(n?.to_raise_the_grade) && n.to_raise_the_grade.length > 0 && (
                <div className="grade-improve">
                  <h4>To raise the grade</h4>
                  <ul>{n.to_raise_the_grade.map((t, i) => <li key={i}>{String(t)}</li>)}</ul>
                </div>
              )}
              <p className="hint">The letter grade comes from a fixed scorecard, so attempts are comparable: starting lineup 40% (PFF grades 2025–26, rookies counted at a typical grade for their round), cap health 20%, roster completeness 20%, contracts vs. market estimates and draft picks vs. the big board 10%, risk 10%.{report.by === 'claude' ? ' The write-up is by Claude and can get things wrong.' : ''}</p>
            </>
          )}
        </>
      )}
    </section>
  );
}
