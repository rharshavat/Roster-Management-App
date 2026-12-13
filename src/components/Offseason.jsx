import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Grade from './Grade.jsx';
import OffseasonDepth from './OffseasonDepth.jsx';
import FreeAgentBrowser from './FreeAgentBrowser.jsx';
import OffseasonGrade from './OffseasonGrade.jsx';
import ProspectPicker from './ProspectPicker.jsx';
import DraftImport from './DraftImport.jsx';
import ExternalPlayerPanel from './ExternalPlayerPanel.jsx';
import * as api from '../api.js';
import { POST_JUNE1_LIMIT, TOP_N, contractCapHit, evaluate, minimumSalary, newScenario, rookieCost, scenarioPicks, usd } from '../offseason.js';

const SAVE_DELAY_MS = 600;
const M = 1e6;
const toM = (dollars) => (dollars == null || dollars === '' ? '' : String(Math.round((dollars / M) * 1000) / 1000));
const fromM = (text) => (text === '' || text == null ? '' : Math.round(Number(text) * M));

// 2027 offseason simulator: cuts, re-signings, tenders and new signings,
// saved as named scenarios. Never changes the real roster.
export default function Offseason({ roster, grades, careers, pffPlayers, teamMode, onSelect }) {
  const [data, setData] = useState(null);
  const [doc, setDoc] = useState(null); // { scenarios, activeId }
  const [error, setError] = useState('');
  const [saveState, setSaveState] = useState('saved');
  const savedJson = useRef(null);
  const latest = useRef(null);
  const inFlight = useRef(false);
  const [storage, setStorage] = useState('loading');
  const [external, setExternal] = useState(null); // id of a non-roster player whose page is open
  latest.current = doc;

  useEffect(() => {
    api.loadOffseason().then((d) => {
      if (!d.base) { setError('No 2027 cap data yet.'); return; }
      let s = d.scenarios?.scenarios?.length ? d.scenarios : null;
      savedJson.current = JSON.stringify(s);
      if (!s) { const first = newScenario('My 2027 offseason'); s = { scenarios: [first], activeId: first.id }; }
      setData(d);
      setStorage(d.storage);
      setDoc(s);
    }).catch((e) => setError(e.message));
  }, []);

  // ---- Autosave, one write at a time ----
  const flush = useCallback(async () => {
    if (inFlight.current || !latest.current) return;
    const snapshot = latest.current;
    const json = JSON.stringify(snapshot);
    if (json === savedJson.current) { setSaveState('saved'); return; }
    inFlight.current = true;
    setSaveState('saving');
    let failed = false;
    try { await api.saveScenarios(snapshot); savedJson.current = json; } catch (e) { failed = true; setError(e.message); setSaveState('error'); }
    inFlight.current = false;
    if (failed) return;
    if (JSON.stringify(latest.current) !== savedJson.current) flush(); else setSaveState('saved');
  }, []);
  useEffect(() => {
    if (!doc || storage === 'loading') return undefined;
    if (JSON.stringify(doc) === savedJson.current) return undefined;
    if (storage === 'none') { setSaveState('unavailable'); return undefined; }
    setSaveState('pending');
    const t = setTimeout(flush, SAVE_DELAY_MS);
    return () => clearTimeout(t);
  }, [doc, storage, flush]);
  useEffect(() => {
    const now = () => { if (document.visibilityState === 'hidden') flush(); };
    document.addEventListener('visibilitychange', now);
    return () => document.removeEventListener('visibilitychange', now);
  }, [flush]);

  const byId = useMemo(() => Object.fromEntries(roster.players.map((p) => [p.id, p])), [roster]);
  // Rostered players OverTheCap doesn't list either way are treated as pending free agents.
  const extraPending = useMemo(() => {
    if (!data?.base) return [];
    const known = new Set([...data.base.underContract, ...data.base.pendingFreeAgents].map((p) => p.id));
    return roster.players
      .filter((p) => ['active', 'injured_reserve'].includes(p.status) && !known.has(p.id))
      .map((p) => ({ id: p.id, name: p.name, type: '?', age: null, accrued: null }));
  }, [data, roster]);

  if (error && !data) return <p className="msg error">{error}</p>;
  if (!data || !doc) return <p className="hint">Loading 2027 cap data…</p>;

  const scenario = doc.scenarios.find((s) => s.id === doc.activeId) ?? doc.scenarios[0];
  const ev = evaluate(data.base, scenario, extraPending, data.market?.draft);
  const market = data.market?.players ?? {};

  // Roster players open the regular player page; rookies and outside free agents open their own.
  const rosterIds = new Set(roster.players.map((p) => p.id));
  const openAny = (id) => {
    if (rosterIds.has(id)) { onSelect(id); return; }
    const pick = ev.picks.find((p) => p.id === id);
    if (pick) {
      const list = data.market?.prospects?.players ?? [];
      const x = list.find((q) => q.id === pick.prospectId) ?? (pick.name ? list.find((q) => q.boardRank && q.name.toLowerCase() === pick.name.trim().toLowerCase()) : null);
      setExternal(x?.id ?? id);
      return;
    }
    setExternal(id);
  };

  const updateScenario = (fn) => setDoc((d) => ({
    ...d,
    scenarios: d.scenarios.map((s) => (s.id === scenario.id ? { ...fn(s), updatedAt: new Date().toISOString() } : s)),
  }));
  const setMove = (id, move) => updateScenario((s) => {
    const moves = { ...s.moves };
    if (move) moves[id] = move; else delete moves[id];
    return { ...s, moves };
  });

  return (
    <div className="offseason">
      <ScenarioBar doc={doc} setDoc={setDoc} scenario={scenario} saveState={saveState} />
      {saveState === 'unavailable' && <p className="msg info">Scenarios can’t be saved in this view. Open the page on claude.ai while signed in.</p>}
      {saveState === 'error' && <p className="msg error">Your last change wasn’t saved: {error} <button className="link" onClick={flush}>Try again</button></p>}

      <OffseasonGrade key={scenario.id} base={data.base} scenario={scenario} ev={ev} roster={roster} careers={careers} market={data.market} pffPlayers={pffPlayers} updateScenario={updateScenario} />

      <CapSummary ev={ev} start={evaluate(data.base, { moves: {}, signings: [] }, extraPending, data.market?.draft)} />
      <MovesList ev={ev} byId={byId} onUndo={(id) => setMove(id, null)} onRemoveSigning={(sid) => updateScenario((s) => ({ ...s, signings: s.signings.filter((x) => x.id !== sid) }))} />

      <OffseasonDepth roster={roster} scenario={scenario} ev={ev} grades={grades} prospects={data.market?.prospects} externalCareers={data.market?.externalCareers} teamMode={teamMode} onSelect={openAny} updateScenario={updateScenario} />

      <section className="unit">
        <h2>Under contract for 2027 <small>{data.base.underContract.length} players</small></h2>
        <p className="hint">Cut figures are OverTheCap’s. A post–June 1 cut keeps this year’s bonus and guaranteed pay in 2027 and moves the rest of the dead money to 2028 (limit {POST_JUNE1_LIMIT} per team).</p>
        <UnderContract ev={ev} grades={grades} byId={byId} onSelect={onSelect} setMove={setMove} />
      </section>

      <section className="unit">
        <h2>Pending free agents <small>{ev.pending.length}</small></h2>
        <p className="hint">Estimates come from the closest comparable contracts signed 2024–26 at the same position (by PFF grade, snaps and age), scaled to a ≈$330M 2027 cap. Tap a player’s estimate to see the comparables.</p>
        <PendingFreeAgents ev={ev} grades={grades} market={market} byId={byId} onSelect={onSelect} setMove={setMove} />
      </section>

      <section className="unit">
        <h2>2027 draft <small>{ev.picks.filter((p) => !p.traded).length} picks</small></h2>
        <DraftPicks ev={ev} draft={data.market?.draft} prospects={data.market?.prospects} base={data.base} scenario={scenario} updateScenario={updateScenario} onOpen={openAny} />
      </section>

      <section className="unit">
        <h2>New signings <small>{ev.signed.length}</small></h2>
        <NewSignings ev={ev} roster={roster} updateScenario={updateScenario} freeAgents={data.market?.freeAgents ?? []} onOpen={openAny} />
      </section>

      {external && <ExternalPlayerPanel id={external} market={data.market} ev={ev} draft={data.market?.draft} onClose={() => setExternal(null)} backLabel="2027 offseason" />}

      <p className="hint">
        Baseline: {data.base.source} Team cap {usd(data.base.teamCap, { exact: true })}; OverTheCap’s starting cap space {usd(data.base.baseline.capSpace, { exact: true })}.
        {' '}Only the top {TOP_N} cap hits count in the offseason, so late-round rookies may not add to the cap.
      </p>
    </div>
  );
}

function ScenarioBar({ doc, setDoc, scenario, saveState }) {
  const [renaming, setRenaming] = useState(false);
  const [name, setName] = useState('');
  const [confirmDelete, setConfirmDelete] = useState(false);
  const add = (s) => setDoc((d) => ({ scenarios: [...d.scenarios, s], activeId: s.id }));
  return (
    <div className="scenario-bar">
      <label className="scenario-pick">
        <span className="grade-mode-label">Scenario</span>
        {renaming ? (
          <form onSubmit={(e) => { e.preventDefault(); setDoc((d) => ({ ...d, scenarios: d.scenarios.map((s) => (s.id === scenario.id ? { ...s, name: name.trim() || s.name } : s)) })); setRenaming(false); }}>
            <input id="scenario-name" value={name} onChange={(e) => setName(e.target.value)} autoFocus aria-label="Scenario name" />
            <button className="primary" type="submit">Save name</button>
          </form>
        ) : (
          <select value={scenario.id} onChange={(e) => setDoc((d) => ({ ...d, activeId: e.target.value }))}>
            {doc.scenarios.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
        )}
      </label>
      {!renaming && (
        <div className="scenario-actions">
          <button onClick={() => add(newScenario(`Scenario ${doc.scenarios.length + 1}`))}>New</button>
          <button onClick={() => add({ ...structuredClone(scenario), ...newScenario(`${scenario.name} (copy)`), moves: structuredClone(scenario.moves), signings: structuredClone(scenario.signings) })}>Duplicate</button>
          <button onClick={() => { setName(scenario.name); setRenaming(true); }}>Rename</button>
          {doc.scenarios.length > 1 && (
            <button className={`danger${confirmDelete ? ' confirm' : ''}`} onBlur={() => setConfirmDelete(false)}
              onClick={() => {
                if (!confirmDelete) { setConfirmDelete(true); return; }
                setDoc((d) => { const rest = d.scenarios.filter((s) => s.id !== scenario.id); return { scenarios: rest, activeId: rest[0].id }; });
                setConfirmDelete(false);
              }}>{confirmDelete ? 'Tap again to delete' : 'Delete'}</button>
          )}
        </div>
      )}
      <span className={`scenario-save save-${saveState}`}>{{ saved: 'Saved', pending: 'Saving…', saving: 'Saving…', error: 'Not saved', unavailable: 'Not saving' }[saveState]}</span>
    </div>
  );
}

function CapSummary({ ev, start }) {
  // Compared with doing nothing: today's contracts plus the default draft picks.
  const delta = ev.capSpace - start.capSpace;
  return (
    <div className="cap-summary">
      <div className={`cap-tile big ${ev.capSpace < 0 ? 'neg' : 'pos'}`}>
        <span className="cap-value">{usd(ev.capSpace)}</span>
        <span className="cap-label">2027 cap space, rookies included{delta ? ` · ${delta > 0 ? '+' : ''}${usd(delta)} vs. no moves` : ''}</span>
      </div>
      <div className="cap-tile"><span className="cap-value">{usd(ev.teamCap)}</span><span className="cap-label">Team cap</span></div>
      <div className="cap-tile"><span className="cap-value">{usd(ev.top51)}</span><span className="cap-label">Top {TOP_N} contracts</span></div>
      <div className="cap-tile"><span className="cap-value">{usd(ev.dead2027 + ev.other)}</span><span className="cap-label">Dead money 2027</span></div>
      <div className="cap-tile"><span className="cap-value">{ev.playersOnBooks}</span><span className="cap-label">Players on the books</span></div>
      {ev.dead2028 > 0 && <div className="cap-tile"><span className="cap-value">{usd(ev.dead2028)}</span><span className="cap-label">Dead money pushed to 2028</span></div>}
      {ev.postJune1Used > POST_JUNE1_LIMIT && <p className="msg error">{ev.postJune1Used} post–June 1 cuts; teams get {POST_JUNE1_LIMIT}.</p>}
    </div>
  );
}

function MovesList({ ev, byId, onUndo, onRemoveSigning }) {
  const items = [
    ...ev.under.filter((p) => p.cut).map((p) => ({ id: p.id, text: `Cut ${p.name}${p.move.postJune1 ? ' (post–June 1)' : ''}`, effect: `saves ${usd(p.cut.savings2027)}`, pos: p.cut.savings2027 >= 0 })),
    ...ev.pending.filter((p) => p.move && p.move.type !== 'walk').map((p) => ({ id: p.id, text: `${p.move.type === 'tender' ? 'Tender' : 'Re-sign'} ${p.name}`, effect: `costs ${usd(p.newCap)}`, pos: false })),
    ...ev.pending.filter((p) => p.move?.type === 'walk').map((p) => ({ id: p.id, text: `Let ${p.name} walk`, effect: '', pos: true })),
  ];
  if (!items.length && !ev.signed.length) return <p className="hint">No moves yet. Cut players, re-sign or tender free agents, or add signings below; the cap space updates as you go.</p>;
  return (
    <ul className="moves-list" aria-label="Moves in this scenario">
      {items.map((m) => (
        <li key={m.id}><span>{m.text}</span>{m.effect && <span className={m.pos ? 'gain' : 'cost'}>{m.effect}</span>}<button className="link" onClick={() => onUndo(m.id)} aria-label={`Undo: ${m.text}`}>Undo</button></li>
      ))}
      {ev.signed.map((s) => (
        <li key={s.id}><span>Sign {s.name}</span><span className="cost">costs {usd(s.newCap)}</span><button className="link" onClick={() => onRemoveSigning(s.id)} aria-label={`Remove signing ${s.name}`}>Undo</button></li>
      ))}
    </ul>
  );
}

function PlayerCell({ id, name, byId, grades, onSelect, extra }) {
  const p = byId[id];
  const g = grades[id] ?? {};
  return (
    <div className="op-player">
      {p ? <button className="link strong" onClick={() => onSelect(id)}>{name}</button> : <span className="strong">{name}</span>}
      <span className="op-meta">{[p?.position, extra].filter(Boolean).join(' · ')}</span>
      <Grade value={g.grade} title={g.label} mode={g.mode} snaps={g.snaps ?? null} />
    </div>
  );
}

function UnderContract({ ev, grades, byId, onSelect, setMove }) {
  const rows = [...ev.under].sort((a, b) => b.cap - a.cap);
  return (
    <div className="table-wrap">
      <table className="offseason-table">
        <thead><tr><th>Player</th><th className="num">2027 cap</th><th className="num">Dead if cut</th><th className="num">Saves</th><th>Move</th></tr></thead>
        <tbody>
          {rows.map((p) => {
            const value = p.move?.type === 'cut' ? (p.move.postJune1 ? 'post' : 'pre') : 'keep';
            const dead = p.cut ? p.cut.dead2027 : p.deadPre;
            const save = p.cut ? p.cut.savings2027 : p.savingsPre;
            return (
              <tr key={p.id} className={p.cut ? 'cut' : ''}>
                <td><PlayerCell id={p.id} name={p.name} byId={byId} grades={grades} onSelect={onSelect} extra={`age ${p.age}`} /></td>
                <td className="num strong">{usd(p.cap)}</td>
                <td className="num">{usd(dead)}{p.cut?.dead2028 ? <span className="op-sub">+{usd(p.cut.dead2028)} in 2028</span> : null}</td>
                <td className={`num ${save < 0 ? 'cost' : 'gain'}`}>{usd(save)}</td>
                <td>
                  <select aria-label={`Move for ${p.name}`} value={value} onChange={(e) => {
                    const v = e.target.value;
                    setMove(p.id, v === 'keep' ? null : { type: 'cut', postJune1: v === 'post' });
                  }}>
                    <option value="keep">Keep</option>
                    <option value="pre">Cut</option>
                    <option value="post">Cut (post–June 1)</option>
                  </select>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

const TYPE_LABEL = { UFA: 'Unrestricted', RFA: 'Restricted', ERFA: 'Exclusive rights', '?': 'Type not listed' };

function PendingFreeAgents({ ev, grades, market, byId, onSelect, setMove }) {
  const [open, setOpen] = useState(null); // player id whose comparables are shown
  return (
    <div className="pending-list">
      {ev.pending.map((p) => {
        const est = market[p.id]?.estimate;
        const m = p.move;
        const decision = m?.type ?? 'undecided';
        return (
          <div key={p.id} className={`pending-row ${m?.type === 'walk' ? 'walk' : ''}`}>
            <div className="pending-head">
              <PlayerCell id={p.id} name={p.name} byId={byId} grades={grades} onSelect={onSelect}
                extra={[p.age ? `age ${p.age}` : null, p.accrued != null ? `${p.accrued} accrued` : null].filter(Boolean).join(' · ')} />
              <span className={`fa-type fa-${p.type === '?' ? 'unknown' : p.type.toLowerCase()}`} title={TYPE_LABEL[p.type]}>{p.type === '?' ? 'FA' : p.type}</span>
            </div>
            <div className="pending-body">
              {est ? (
                <button className="estimate" onClick={() => setOpen(open === p.id ? null : p.id)} aria-expanded={open === p.id}>
                  Est. <b>{usd(est.apy)}/yr</b> × {est.years}{est.guaranteed ? `, ${usd(est.guaranteed)} gtd` : ''}{est.atMinimum ? ' (minimum)' : ''} ▾
                </button>
              ) : <span className="hint">{market[p.id]?.note ?? 'No estimate'}</span>}
              <select aria-label={`Decision for ${p.name}`} value={decision} onChange={(e) => {
                const v = e.target.value;
                if (v === 'undecided') setMove(p.id, null);
                else if (v === 'walk') setMove(p.id, { type: 'walk' });
                else if (v === 'resign') setMove(p.id, est
                  ? { type: 'resign', years: est.years, total: est.total, bonus: 0, guaranteed: est.guaranteed }
                  : { type: 'resign', years: 1, total: minimumSalary(p.accrued) ?? 1_190_000, bonus: 0, guaranteed: 0 });
                else if (v === 'tender') setMove(p.id, { type: 'tender', amount: p.type === 'ERFA' ? (minimumSalary(p.accrued) ?? '') : '' });
              }}>
                <option value="undecided">Undecided</option>
                <option value="resign">Re-sign</option>
                {(p.type === 'RFA' || p.type === 'ERFA') && <option value="tender">Tender</option>}
                <option value="walk">Let walk</option>
              </select>
            </div>
            {open === p.id && <Comparables info={market[p.id]} />}
            {m?.type === 'resign' && <ContractEditor value={m} onChange={(v) => setMove(p.id, { ...m, ...v })} estimate={est} />}
            {m?.type === 'tender' && (
              <div className="contract-editor">
                <label>Tender amount ($M)<input id={`tender-${p.id}`} inputMode="decimal" value={toM(m.amount)} onChange={(e) => setMove(p.id, { ...m, amount: fromM(e.target.value) })} placeholder={p.type === 'RFA' ? 'enter the tender level' : ''} /></label>
                <span className="editor-result">2027 cap hit <b>{usd(p.newCap ?? 0)}</b></span>
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

function Comparables({ info }) {
  if (!info?.comps?.length) return null;
  const b = info.basis;
  return (
    <div className="comps">
      <p className="hint">Based on {b.grade} PFF grade, {b.snaps} snaps/season ({b.seasons.join(', ')}), {b.position}, age {b.age}. Closest comparable signings:</p>
      <div className="table-wrap">
        <table className="contract-table">
          <thead><tr><th>Player</th><th>Signed</th><th className="num">Per year</th><th className="num">Yrs</th><th>Prior grade</th><th className="num">Snaps</th></tr></thead>
          <tbody>
            {info.comps.map((c) => (
              <tr key={`${c.name}-${c.year}`}>
                <td>{c.name}</td><td>{c.year} {c.team}</td><td className="num strong">{usd(c.apy)}</td><td className="num">{c.years}</td>
                <td><Grade value={c.grade} /></td><td className="num">{c.snaps}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function ContractEditor({ value, onChange, estimate }) {
  const cap = contractCapHit(value);
  const f = (key, label) => (
    <label>{label}<input inputMode="decimal" value={toM(value[key])} onChange={(e) => onChange({ [key]: fromM(e.target.value) })} /></label>
  );
  return (
    <div className="contract-editor">
      <label>Years<input inputMode="numeric" value={value.years ?? ''} onChange={(e) => {
        if (e.target.value === '') return onChange({ years: '' });
        // Keep the per-year amount when the length changes.
        const years = Math.max(1, Math.min(7, Math.round(Number(e.target.value) || 1)));
        const perYear = (Number(value.total) || 0) / Math.max(1, Number(value.years) || 1);
        onChange({ years, total: Math.round(perYear * years) });
      }} /></label>
      <label>Per year ($M)<input inputMode="decimal" value={toM(Math.round((Number(value.total) || 0) / Math.max(1, Number(value.years) || 1)))} onChange={(e) => onChange({ total: fromM(e.target.value) === '' ? '' : fromM(e.target.value) * Math.max(1, Number(value.years) || 1) })} /></label>
      {f('total', 'Total ($M)')}
      {f('bonus', 'Signing bonus ($M)')}
      {f('guaranteed', 'Guaranteed ($M)')}
      <label>2027 cap hit override ($M)<input inputMode="decimal" placeholder="auto" value={toM(value.capHit)} onChange={(e) => onChange({ capHit: fromM(e.target.value) === '' ? null : fromM(e.target.value) })} /></label>
      <span className="editor-result">2027 cap hit <b>{usd(cap)}</b>{value.capHit != null && value.capHit !== '' ? ' (override)' : ' (bonus prorated, salary even)'}</span>
      {estimate && <button className="link" onClick={() => onChange({ years: estimate.years, total: estimate.total, guaranteed: estimate.guaranteed, bonus: 0 })}>Use estimate</button>}
    </div>
  );
}

function NewSignings({ ev, roster, updateScenario, freeAgents, onOpen }) {
  const targets = roster.players.filter((p) => p.status === 'free_agent');
  const [adding, setAdding] = useState(false);
  const [browsing, setBrowsing] = useState(false);
  const [editing, setEditing] = useState(null); // signing id whose terms are open
  const signedIds = new Set(ev.signed.map((s) => s.playerId ?? s.id));
  const signFromBrowser = (f) => {
    const e = f.estimate;
    const id = `sign-${Date.now().toString(36)}`;
    updateScenario((s) => ({
      ...s,
      signings: [...s.signings, {
        id, playerId: f.id, name: f.name, position: f.position, team: f.team,
        grade: f.grade, snaps: f.snaps2026 || f.snaps2025,
        years: e?.years ?? 1, total: e?.total ?? 1_500_000, bonus: 0, guaranteed: e?.guaranteed ?? 0,
      }],
    }));
    setEditing(id);
  };
  const updateSigning = (sid, v) => updateScenario((s) => ({ ...s, signings: s.signings.map((x) => (x.id === sid ? { ...x, ...v } : x)) }));
  const [form, setForm] = useState({ who: '', name: '', position: '', years: 1, total: 1_500_000, bonus: 0, guaranteed: 0 });
  const target = targets.find((t) => t.id === form.who);
  const save = () => {
    const name = target?.name ?? form.name.trim();
    if (!name) return;
    updateScenario((s) => ({
      ...s,
      signings: [...s.signings, {
        id: `sign-${Date.now().toString(36)}`, playerId: target?.id ?? null, name,
        position: target?.position ?? form.position, years: form.years, total: form.total, bonus: form.bonus, guaranteed: form.guaranteed,
      }],
    }));
    setAdding(false);
    setForm({ who: '', name: '', position: '', years: 1, total: 1_500_000, bonus: 0, guaranteed: 0 });
  };
  return (
    <>
      {ev.signed.length > 0 && (
        <ul className="moves-list">
          {ev.signed.map((s) => (
            <li key={s.id} className="signing-item">
              <span><button className="link name-link" onClick={() => onOpen(s.playerId ?? s.id)}>{s.name}</button>{s.position ? ` (${s.position}${s.team ? `, ${s.team}` : ''})` : ''} · {s.years} yr, {usd(s.total)}</span>
              <span className="cost">2027 cap {usd(s.newCap)}</span>
              <button className="link" onClick={() => setEditing(editing === s.id ? null : s.id)}>{editing === s.id ? 'Done' : 'Edit terms'}</button>
              {editing === s.id && <ContractEditor value={s} onChange={(v) => updateSigning(s.id, v)} />}
            </li>
          ))}
        </ul>
      )}
      {adding ? (
        <div className="signing-form">
          <label>Player
            <select value={form.who} onChange={(e) => setForm({ ...form, who: e.target.value })}>
              <option value="">Someone else…</option>
              {targets.map((t) => <option key={t.id} value={t.id}>{t.position} {t.name}</option>)}
            </select>
          </label>
          {!target && <label>Name<input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></label>}
          {!target && <label>Position<input value={form.position} onChange={(e) => setForm({ ...form, position: e.target.value.toUpperCase() })} /></label>}
          <ContractEditor value={form} onChange={(v) => setForm({ ...form, ...v })} />
          <div className="panel-actions">
            <button onClick={() => setAdding(false)}>Cancel</button>
            <button className="primary" onClick={save} disabled={!target && !form.name.trim()}>Add signing</button>
          </div>
        </div>
      ) : (
        <div className="scenario-actions">
          <button className="primary" onClick={() => setBrowsing((b) => !b)} aria-pressed={browsing}>{browsing ? 'Hide free-agent list' : 'Browse 2027 free agents'}</button>
          <button onClick={() => setAdding(true)}>+ Add someone else</button>
        </div>
      )}
      {browsing && !adding && <FreeAgentBrowser freeAgents={freeAgents} signedIds={signedIds} onSign={signFromBrowser} onOpen={onOpen} />}
    </>
  );
}

const DRAFT_POSITIONS = ['', 'QB', 'RB', 'WR', 'TE', 'OT', 'OG', 'C', 'DE', 'DT', 'LB', 'CB', 'S', 'K', 'P', 'LS'];

// The Bears' 2027 picks: projected slot, rookie cost, and an optional
// position and name so the pick fills a spot on the 2027 depth chart.
function DraftPicks({ ev, draft, prospects, base, scenario, updateScenario, onOpen }) {
  const [choosing, setChoosing] = useState(null); // pick id whose prospect list is open
  const [importing, setImporting] = useState(false);
  if (!draft?.rookieScale?.length) return <p className="hint">No draft data yet.</p>;
  // A pick's prospect: the one chosen from the list, or one whose name matches what was typed.
  const prospectById = new Map((prospects?.players ?? []).map((x) => [x.id, x]));
  const prospectByName = new Map((prospects?.players ?? []).filter((x) => x.boardRank).map((x) => [x.name.toLowerCase(), x]));
  const linked = (p) => prospectById.get(p.prospectId) ?? (p.name ? prospectByName.get(p.name.trim().toLowerCase()) : null) ?? null;
  const takenIds = new Set(ev.picks.filter((p) => !p.traded).map((p) => linked(p)?.id).filter(Boolean));
  const setPicks = (fn) => updateScenario((s) => ({ ...s, picks: fn(scenarioPicks(s, draft, base)) }));
  const setPick = (id, v) => setPicks((ps) => ps.map((p) => (p.id === id ? { ...p, ...v } : p)));
  const addPick = () => setPicks((ps) => {
    const round = 1;
    return [...ps, { id: `pick-x${Date.now().toString(36)}`, round, overall: (round - 1) * 32 + draft.bearsSlot, position: '', name: '', traded: false, added: true }];
  });
  return (
    <>
      <p className="hint">
        Projected from the Bears’ {draft.bearsRecord} record: pick {draft.bearsSlot} in each round they still own (playoff results and compensatory picks aren’t modeled).
        A rookie’s 2027 cap hit comes from the 2026 rookie contract at the same slot, scaled to the 2027 cap. Edit a pick number for trades, or mark a pick traded away.
        Pick a position to put the rookie on the 2027 depth chart; prospect names are optional.
      </p>
      <div className="pick-list">
        {ev.picks.map((p) => (
          <div key={p.id} className={`pick-row ${p.traded ? 'traded' : ''}`}>
            <div className="pick-head">
              <span className="strong">Round {p.round}</span>
              <label className="pick-num">Pick #
                <input inputMode="numeric" value={p.overall} aria-label={`Overall pick number, round ${p.round}`}
                  onChange={(e) => {
                    const overall = Math.max(1, Math.min(draft.rookieScale.length, Math.round(Number(e.target.value) || 1)));
                    setPick(p.id, { overall, round: Math.min(7, Math.ceil(overall / 32)) });
                  }} />
              </label>
              <span className="pick-cost">{p.traded ? (p.note || 'Traded away') : <>2027 cap <b>{usd(p.cost.year1)}</b> · {usd(rookieCost(draft, p.overall).total)} / 4 yrs</>}</span>
            </div>
            {!p.traded && (
              <div className="pick-body">
                <select value={p.position} onChange={(e) => setPick(p.id, { position: e.target.value })} aria-label={`Position for round ${p.round} pick`}>
                  {DRAFT_POSITIONS.map((x) => <option key={x} value={x}>{x || 'Best available'}</option>)}
                </select>
                <input value={p.name} placeholder="Prospect name (optional)" onChange={(e) => setPick(p.id, { name: e.target.value, prospectId: null, school: null, prospectGrade: null, prospectSnaps: null })} aria-label={`Prospect for round ${p.round} pick`} />
                {prospects?.players?.length > 0 && <button onClick={() => setChoosing(choosing === p.id ? null : p.id)}>{choosing === p.id ? 'Close list' : p.prospectId ? 'Change prospect' : 'Choose prospect'}</button>}
              </div>
            )}
            {!p.traded && linked(p) && (() => {
              const x = linked(p);
              return <p className="hint pick-prospect"><button className="link name-link" onClick={() => onOpen(x.id)}>Player page</button> · {x.boardRank ? <b>Big board #{x.boardRank}</b> : null}{x.boardRank ? ' · ' : ''}{x.position} · {x.school}{x.grade != null ? ` · PFF college grade ${x.grade} on ${x.snaps} snaps` : ''}</p>;
            })()}
            {choosing === p.id && (
              <ProspectPicker prospects={prospects} pick={p} takenIds={takenIds} onOpen={onOpen} onClose={() => setChoosing(null)}
                onChoose={(x) => { setPick(p.id, { name: x.name, position: x.position, prospectId: x.id, school: x.school, prospectGrade: x.grade, prospectSnaps: x.snaps, boardRank: x.boardRank }); setChoosing(null); }} />
            )}
            <div className="pick-actions">
              <button className="link" onClick={() => setPick(p.id, { traded: !p.traded })}>{p.traded ? 'Get it back' : 'Trade away'}</button>
              {p.added && <button className="link" onClick={() => setPicks((ps) => ps.filter((x) => x.id !== p.id))}>Remove</button>}
            </div>
          </div>
        ))}
      </div>
      <div className="scenario-actions">
        <button onClick={() => setImporting(!importing)}>Import picks from a mock draft</button>
        <button onClick={addPick}>+ Add an acquired pick</button>
        {scenario.picks && <button onClick={() => updateScenario((s) => { const { picks, ...rest } = s; return rest; })}>Reset picks</button>}
      </div>
      {importing && (
        <DraftImport prospects={prospects} currentPicks={scenarioPicks(scenario, draft, base)} onClose={() => setImporting(false)}
          onApply={(picks) => { updateScenario((s) => ({ ...s, picks })); setImporting(false); }} />
      )}
    </>
  );
}
