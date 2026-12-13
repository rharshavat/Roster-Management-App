// 2027 offseason cap math. Amounts are whole dollars.
//
// Baseline numbers (cap hits, dead money, savings) come from OverTheCap's
// calculator. A scenario is a set of moves on top of that baseline:
//   moves[playerId] = { type: 'cut', postJune1: bool }
//                   | { type: 'resign', years, total, bonus, guaranteed, capHit? }
//                   | { type: 'tender', amount }
//                   | { type: 'walk' }
//   signings = [{ id, name, position, playerId?, years, total, bonus, guaranteed, capHit? }]

export const TOP_N = 51; // offseason: only the 51 largest cap hits count
export const POST_JUNE1_LIMIT = 2; // post-June 1 designations allowed per team

// 2027 minimum base salaries by accrued seasons, as shown on OverTheCap
// (1 → $1.05M, 2 → $1.12M, 3 → $1.19M). Used as the default ERFA tender.
const MINIMUM_BY_ACCRUED = { 0: 1_050_000, 1: 1_050_000, 2: 1_120_000, 3: 1_190_000 };
export const minimumSalary = (accrued) => MINIMUM_BY_ACCRUED[accrued] ?? null;

// A new contract's first-year cap hit: the signing bonus prorates over up to
// five years; the rest of the money is spread evenly over the contract.
export function firstYearCapHit({ years, total, bonus }) {
  const y = Math.max(1, Math.round(Number(years) || 1));
  const t = Math.max(0, Number(total) || 0);
  const b = Math.min(t, Math.max(0, Number(bonus) || 0));
  return Math.round(b / Math.min(y, 5) + (t - b) / y);
}

export function contractCapHit(c) {
  return c.capHit != null && c.capHit !== '' ? Math.round(Number(c.capHit)) : firstYearCapHit(c);
}

// Dead money for releasing a player under contract.
// Pre-June 1: everything remaining hits 2027 (OverTheCap's figure).
// Post-June 1: 2027 keeps this year's prorated bonus and this year's
// guaranteed pay; the rest of the dead money moves to 2028.
export function cutCost(p, postJune1) {
  if (!postJune1) return { dead2027: p.deadPre, dead2028: 0, savings2027: p.cap - p.deadPre };
  const thisYearGtd = Math.min(p.guaranteed, p.base + p.nonProrated);
  const dead2027 = Math.min(p.deadPre, p.prorated + thisYearGtd);
  return { dead2027, dead2028: p.deadPre - dead2027, savings2027: p.cap - dead2027 };
}

export function newScenario(name = 'New scenario') {
  return { id: `s${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`, name, moves: {}, signings: [], updatedAt: new Date().toISOString() };
}

// Everything the page shows for one scenario.
export function evaluate(base, scenario, extraPending = []) {
  const moves = scenario?.moves ?? {};
  const signings = scenario?.signings ?? [];
  const books = []; // contracts counting toward 2027: { id, name, cap, kind }
  let dead2027 = 0;
  let dead2028 = 0;
  let postJune1Used = 0;

  const under = base.underContract.map((p) => {
    const m = moves[p.id];
    if (m?.type === 'cut') {
      const c = cutCost(p, m.postJune1);
      dead2027 += c.dead2027;
      dead2028 += c.dead2028;
      if (m.postJune1) postJune1Used++;
      return { ...p, move: m, cut: c };
    }
    books.push({ id: p.id, name: p.name, cap: p.cap, kind: 'contract' });
    return { ...p, move: m ?? null, cut: null };
  });

  const pending = [...base.pendingFreeAgents, ...extraPending].map((p) => {
    const m = moves[p.id];
    let cap = 0;
    if (m?.type === 'resign') cap = contractCapHit(m);
    if (m?.type === 'tender') cap = Math.round(Number(m.amount) || 0);
    if (cap) books.push({ id: p.id, name: p.name, cap, kind: m.type });
    return { ...p, move: m ?? null, newCap: cap || null };
  });

  const signed = signings.map((s) => {
    const cap = contractCapHit(s);
    books.push({ id: s.id, name: s.name, cap, kind: 'signing' });
    return { ...s, newCap: cap };
  });

  const sorted = [...books].sort((a, b) => b.cap - a.cap);
  const top = sorted.slice(0, TOP_N);
  const top51 = top.reduce((t, x) => t + x.cap, 0);
  const other = base.otherLiabilities ?? 0;
  const liabilities = top51 + dead2027 + other;
  const cutSavings = under.filter((p) => p.cut).reduce((t, p) => t + p.cut.savings2027, 0);
  const added = books.filter((b) => b.kind !== 'contract').reduce((t, b) => t + b.cap, 0);

  return {
    under,
    pending,
    signed,
    teamCap: base.teamCap,
    top51,
    dead2027,
    dead2028,
    other,
    liabilities,
    capSpace: base.teamCap - liabilities,
    baselineSpace: base.baseline.capSpace,
    cutSavings,
    added,
    playersOnBooks: books.length,
    outsideTop51: sorted.slice(TOP_N),
    postJune1Used,
  };
}

// Dollars → "$12.5M" / "$850K" / "−$22.2M".
export function usd(n, { exact = false } = {}) {
  if (n == null || Number.isNaN(n)) return '';
  const sign = n < 0 ? '−' : '';
  const a = Math.abs(n);
  if (exact) return `${sign}$${a.toLocaleString()}`;
  if (a >= 1e6) return `${sign}$${(a / 1e6).toFixed(a >= 1e8 ? 0 : 1)}M`;
  if (a >= 1e3) return `${sign}$${Math.round(a / 1e3)}K`;
  return `${sign}$${a}`;
}
