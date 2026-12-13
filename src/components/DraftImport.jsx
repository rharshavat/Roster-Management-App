import { useEffect, useRef, useState } from 'react';

const POS_MAP = { EDGE: 'DE', ED: 'DE', OLB: 'LB', ILB: 'LB', G: 'OG', IOL: 'OG', OL: 'OG', T: 'OT', DL: 'DT', IDL: 'DT', DI: 'DT', HB: 'RB', FB: 'RB', FS: 'S', SS: 'S', DB: 'CB', SAF: 'S' };
const KNOWN_POS = ['QB', 'RB', 'WR', 'TE', 'OT', 'OG', 'C', 'DE', 'DT', 'LB', 'CB', 'S', 'K', 'P', 'LS'];
const normPos = (x) => { const u = String(x ?? '').toUpperCase().trim(); return POS_MAP[u] ?? (KNOWN_POS.includes(u) ? u : ''); };
const keyName = (n) => String(n ?? '').toLowerCase().replace(/[.'’]/g, '').replace(/\b(jr|sr|ii|iii|iv)\b/g, '').replace(/\s+/g, ' ').trim();

const ERROR_COPY = {
  not_granted: 'Reading screenshots needs permission to use Claude on this page.',
  rate_limited: 'Claude is busy or you’ve hit a usage limit. Try again in a bit.',
  image_rejected: 'That image couldn’t be read. Try a PNG or JPEG screenshot.',
  invalid_json: 'Couldn’t read picks from that image. Try a tighter crop of the picks list.',
  images_unavailable: 'This view can’t send images to Claude. Paste the picks as text instead.',
};

// Text like "Rd 2  Boubacar Traore  EDGE · Pick #62" (one pick per line, or
// split over lines as copied from a simulator page).
const PICK_RE = /(?:\b(?:rd|round)\.?\s*(\d)\s+)?([A-Za-z][A-Za-z.'’\- ]*?[A-Za-z.])\s+(QB|RB|HB|FB|WR|TE|OT|OG|IOL|OL|EDGE|ED|DE|DT|DL|IDL|LB|OLB|ILB|CB|DB|FS|SS|S|C|G|T|K|P|LS)\s*[·|,\-–]?\s*pick\s*#?\s*(\d{1,3})/gi;
export function parsePickText(text) {
  const flat = String(text).replace(/\s+/g, ' ');
  const out = [];
  for (const m of flat.matchAll(PICK_RE)) {
    const name = m[2].replace(/^(?:rd|round)\b/i, '').trim();
    const overall = Number(m[4]);
    out.push({ round: m[1] ? Number(m[1]) : Math.min(7, Math.ceil(overall / 32)), overall, name, position: m[3] });
  }
  return out;
}

// Import the Bears' picks from a mock draft (a screenshot read by Claude, or pasted text).
export default function DraftImport({ prospects, currentPicks, onApply, onClose }) {
  const [sample, setSample] = useState(undefined);
  const [canImages, setCanImages] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [text, setText] = useState('');
  const [parsed, setParsed] = useState(null);
  const [tradeMissing, setTradeMissing] = useState(true);
  const ctl = useRef(null);

  useEffect(() => {
    let live = true;
    (async () => {
      for (let i = 0; i < 30 && !window.claude?.use; i++) await new Promise((r) => setTimeout(r, 100));
      const s = window.claude?.use ? await window.claude.use('sample').catch(() => null) : null;
      const caps = s ? await s.limits().catch(() => null) : null;
      if (!live) return;
      setSample(() => s ?? null);
      setCanImages(!!caps?.images);
    })();
    return () => { live = false; ctl.current?.abort(); };
  }, []);

  const board = new Map();
  for (const p of prospects?.players ?? []) {
    const k = keyName(p.name);
    const prev = board.get(k);
    if (!prev || (p.boardRank ?? 1e9) < (prev.boardRank ?? 1e9)) board.set(k, p);
  }
  const withMatches = (rows) => rows
    .map((r) => ({ ...r, round: Number(r.round) || Math.min(7, Math.ceil(Number(r.overall) / 32)), overall: Number(r.overall), position: normPos(r.position), prospect: board.get(keyName(r.name)) ?? null }))
    .filter((r) => r.name && r.overall > 0)
    .sort((a, b) => a.overall - b.overall);

  const readImage = async (file) => {
    if (!file) return;
    setError('');
    setBusy(true);
    ctl.current = new AbortController();
    try {
      const rows = await sample.json(
        'This image is a screenshot from an NFL mock draft simulator showing the Chicago Bears\' drafted players. '
        + 'List every drafted player visible, in order. Reply with only a JSON array of objects: '
        + '{"round": number, "overall": number (the overall pick number, e.g. "Pick #62" → 62), "name": "First Last", "position": "as shown, e.g. EDGE", "school": "as shown, or null"}. '
        + 'Only include what is visible; if a field is not shown use null. Example: [{"round":2,"overall":62,"name":"Boubacar Traore","position":"EDGE","school":null}]',
        { images: [file], signal: ctl.current.signal },
      );
      if (!Array.isArray(rows) || !rows.length) throw { code: 'invalid_json' };
      setParsed(withMatches(rows));
    } catch (e) {
      if (e?.code !== 'cancelled') setError(ERROR_COPY[e?.code] ?? 'Couldn’t read that image. Try again, or paste the picks as text.');
    }
    setBusy(false);
  };

  const readText = () => {
    const rows = parsePickText(text);
    if (!rows.length) { setError('No picks found. Use one pick per line, like “Rd 2 Boubacar Traore EDGE · Pick #62”.'); return; }
    setError('');
    setParsed(withMatches(rows));
  };

  const ownedRounds = new Set(currentPicks.filter((p) => !p.traded).map((p) => p.round));
  const importedRounds = parsed ? new Set(parsed.map((p) => p.round)) : new Set();
  const willTrade = [...ownedRounds].filter((r) => !importedRounds.has(r)).sort();

  const apply = () => {
    // Keep pick ids per round where we can, so depth chart placements stay attached.
    const pool = [...currentPicks];
    const take = (round) => { const i = pool.findIndex((p) => p.round === round); return i >= 0 ? pool.splice(i, 1)[0] : null; };
    const picks = parsed.map((r, i) => {
      const old = take(r.round);
      const x = r.prospect;
      return {
        id: old?.id ?? `pick-i${Date.now().toString(36)}${i}`, round: r.round, overall: r.overall,
        name: x?.name ?? r.name, position: r.position || x?.position || '', traded: false, note: '', added: !old,
        prospectId: x?.id ?? null, school: x?.school ?? r.school ?? null, prospectGrade: x?.grade ?? null, prospectSnaps: x?.snaps ?? null, boardRank: x?.boardRank ?? null,
      };
    });
    for (const p of pool) {
      if (p.traded) picks.push(p);
      else if (tradeMissing) picks.push({ ...p, name: '', position: '', prospectId: null, traded: true, note: 'Not in the imported draft' });
      else picks.push(p);
    }
    picks.sort((a, b) => a.round - b.round || a.overall - b.overall);
    onApply(picks);
  };

  return (
    <div className="prospect-picker draft-import">
      <div className="fa-browser-head">
        <strong>Import picks from a mock draft</strong>
        <button className="link" onClick={onClose}>Close</button>
      </div>
      {!parsed && (
        <>
          {sample === undefined && <p className="hint">Checking whether this page can read screenshots…</p>}
          {canImages && (
            <label className="import-upload">
              <span>Upload a screenshot of your drafted players</span>
              <input type="file" accept="image/png,image/jpeg,image/webp,image/gif" disabled={busy} onChange={(e) => readImage(e.target.files?.[0])} />
            </label>
          )}
          {sample !== undefined && !canImages && <p className="hint">Screenshot import works on the claude.ai page. Here, paste the picks as text.</p>}
          {busy && <p className="hint">Reading the picks… <button className="link" onClick={() => ctl.current?.abort()}>Stop</button></p>}
          <details open={sample !== undefined && !canImages}>
            <summary>Or paste the picks as text</summary>
            <textarea rows={6} value={text} onChange={(e) => setText(e.target.value)} placeholder={'Rd 2 Boubacar Traore EDGE · Pick #62\nRd 3 Xavier Scott CB · Pick #94'} aria-label="Picks as text" />
            <button onClick={readText} disabled={!text.trim()}>Read picks</button>
          </details>
        </>
      )}
      {error && <p className="msg error">{error}</p>}
      {parsed && (
        <>
          <p className="hint">Check these before applying. Players are matched to the big board by name.</p>
          <table className="import-table">
            <thead><tr><th>Rd</th><th>Pick</th><th>Player</th><th>Board</th></tr></thead>
            <tbody>
              {parsed.map((r, i) => (
                <tr key={i}>
                  <td>{r.round}</td>
                  <td>#{r.overall}</td>
                  <td><span className="strong">{r.name}</span> <span className="hint">{r.position || '?'}{r.prospect ? ` · ${r.prospect.school}` : ''}</span></td>
                  <td>{r.prospect?.boardRank ? `#${r.prospect.boardRank}` : <span className="hint">{r.prospect ? 'unranked' : 'not found'}</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {willTrade.length > 0 && (
            <label className="check">
              <input type="checkbox" checked={tradeMissing} onChange={(e) => setTradeMissing(e.target.checked)} />
              Mark round {willTrade.join(', ')} as traded away (not in this draft)
            </label>
          )}
          <div className="scenario-actions">
            <button className="primary" onClick={apply}>Apply to this scenario</button>
            <button onClick={() => setParsed(null)}>Start over</button>
          </div>
        </>
      )}
    </div>
  );
}
