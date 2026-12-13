import { useEffect } from 'react';
import Grade from './Grade.jsx';
import { CareerTable } from './CareerSection.jsx';
import { rookieCost, usd } from '../offseason.js';

function Fact({ k, v }) {
  if (!v && v !== 0) return null;
  return <div><dt>{k}</dt><dd>{v}</dd></div>;
}

function weighted(rows) {
  const g = rows.filter((s) => s.grade != null && s.snaps > 0);
  const snaps = g.reduce((t, s) => t + s.snaps, 0);
  return snaps ? { grade: g.reduce((t, s) => t + s.grade * s.snaps, 0) / snaps, snaps } : { grade: null, snaps: 0 };
}

// Player page for someone who isn't on the Bears' roster: a league free
// agent or a draft prospect (signed or drafted in a 2027 scenario, or browsed).
export default function ExternalPlayerPanel({ id, market, ev, draft, onClose, backLabel }) {
  useEffect(() => {
    const onKey = (e) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const fa = (market?.freeAgents ?? []).find((f) => f.id === id);
  const prospect = (market?.prospects?.players ?? []).find((p) => p.id === id);
  const signing = ev?.signed.find((s) => (s.playerId ?? s.id) === id);
  const pick = ev?.picks.find((p) => !p.traded && (p.prospectId === id || p.id === id));
  const career = market?.externalCareers?.[id];
  const name = fa?.name ?? prospect?.name ?? signing?.name ?? (pick?.name?.trim() || (pick ? `Round ${pick.round} pick` : 'Player'));
  const position = fa?.position ?? prospect?.position ?? signing?.position ?? pick?.position ?? '';

  const nfl = career ? weighted(career.seasons.filter((s) => s.league === 'nfl' && s.phase !== 'pre')) : null;
  const college = career ? weighted(career.seasons.filter((s) => s.league === 'ncaa')) : null;
  const recent = career ? weighted(career.seasons.filter((s) => s.phase !== 'pre' && s.season >= 2025 && s.league === (prospect ? 'ncaa' : 'nfl'))) : null;
  const est = fa?.estimate;

  return (
    <div className="overlay" onClick={onClose}>
      <aside className="panel" role="dialog" aria-modal="true" aria-label={name} onClick={(e) => e.stopPropagation()}>
        <nav className="panel-nav">
          <button className="back" onClick={onClose}>‹ {backLabel ?? 'Back'}</button>
        </nav>
        <header className={`panel-head tag-${prospect || pick ? 'draft' : 'new'}`}>
          <div>
            <h2>{name}</h2>
            <p className="sub">
              {position}
              {fa ? ` · ${fa.team} · ${fa.type} free agent` : ''}
              {prospect ? ` · ${prospect.school}${prospect.boardRank ? ` · big board #${prospect.boardRank}` : ''}` : ''}
              {signing ? ' · signed in this scenario' : ''}
              {pick ? `${position ? ' · ' : ''}drafted round ${pick.round}, pick #${pick.overall}` : ''}
            </p>
          </div>
          <div className="panel-head-actions">
            <button className="close" onClick={onClose} aria-label="Close">✕</button>
          </div>
        </header>

        <section className="panel-section">
          <h3>Profile</h3>
          <dl className="facts">
            {fa && <>
              <Fact k="Team (2026)" v={fa.team} />
              <Fact k="Age in 2027" v={fa.age ? `${fa.age} (estimated from draft year)` : null} />
              <Fact k="Accrued seasons" v={fa.accrued} />
              <Fact k="Free-agent type" v={fa.type} />
              <Fact k="Last contract" v={fa.lastApy ? `${usd(fa.lastApy)} a year` : null} />
            </>}
            {prospect && <>
              <Fact k="School" v={prospect.school} />
              <Fact k="Big board" v={prospect.boardRank ? `#${prospect.boardRank}${market?.prospects?.board?.source ? ` (${market.prospects.board.source})` : ''}` : 'Not ranked'} />
              <Fact k="Eligibility" v={prospect.finalYear ? 'Final college season in 2026' : prospect.finalYear === false ? 'Underclassman (would declare early)' : null} />
              <Fact k="PFF position" v={prospect.pffPosition} />
            </>}
            {pick && draft && <Fact k="Rookie contract" v={`${usd(rookieCost(draft, pick.overall).total)} over 4 years; ${usd(pick.cost?.year1)} in 2027`} />}
            {signing && <Fact k="Contract (this scenario)" v={`${signing.years} yr, ${usd(Number(signing.total))} total; ${usd(signing.newCap)} in 2027`} />}
          </dl>
        </section>

        <section className="panel-section">
          <h3>Grade &amp; career</h3>
          {career ? (
            <>
              <div className="mode-cards static">
                <div className="mode-card"><span className="mode-card-label">{prospect ? 'College 2025–26' : 'NFL 2025–26'}</span><Grade value={recent.grade} snaps={recent.snaps} kind={prospect ? 'college' : null} /></div>
                {nfl.snaps > 0 && <div className="mode-card"><span className="mode-card-label">NFL career</span><Grade value={nfl.grade} snaps={nfl.snaps} /></div>}
                {college.snaps > 0 && <div className="mode-card"><span className="mode-card-label">College career</span><Grade value={college.grade} snaps={college.snaps} kind="college" /></div>}
              </div>
              <CareerTable career={career} position={position} />
            </>
          ) : (
            <p className="hint">
              {fa || prospect ? 'No PFF career history downloaded for this player yet.' : pick && !pick.name?.trim() ? 'No player chosen for this pick yet. Use “Choose prospect” or “Import picks” in the draft section.' : 'This player isn’t in the free-agent list or on the big board, so there’s no PFF data for them here.'}
              {fa?.grade != null && <> PFF grade 2025–26: <Grade value={fa.grade} snaps={(fa.snaps2025 ?? 0) + (fa.snaps2026 ?? 0)} /></>}
              {prospect?.grade != null && <> PFF college grade 2025–26: <Grade value={prospect.grade} snaps={prospect.snaps} kind="college" /></>}
            </p>
          )}
        </section>

        {fa && (
          <section className="panel-section">
            <h3>Market estimate</h3>
            {est ? (
              <>
                <p><b>{usd(est.apy)}</b> a year × {est.years} {est.years === 1 ? 'year' : 'years'} ({usd(est.total)} total, {usd(est.guaranteed)} guaranteed)</p>
                <p className="hint">From the closest comparable contracts signed 2024–26 at his position, by PFF grade, snaps and age.</p>
                <ul className="comps">
                  {(fa.comps ?? []).map((c, i) => (
                    <li key={i}>{c.name} ({c.team}, {c.year}): {usd(c.apy)} × {c.years}{c.grade != null ? ` · PFF ${c.grade} on ${c.snaps} snaps` : ''}</li>
                  ))}
                </ul>
              </>
            ) : <p className="hint">No estimate.</p>}
          </section>
        )}
      </aside>
    </div>
  );
}
