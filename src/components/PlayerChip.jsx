import Grade from './Grade.jsx';
import { AVAILABILITY, TAGS, describeAcquisition } from '../lib.js';

// `player.badge` adds a small label (e.g. "Re-signed", "New signing");
// players not on the roster (rookies, outside signings) open their own page.
export function PlayerChip({ player, grade: h = {}, onSelect, controls }) {
  if (!player) return null;
  const clickable = !!onSelect;
  return (
    <div className={`chip tag-${player.tag ?? 'none'}`}>
      <button className="chip-main" onClick={() => clickable && onSelect(player.id)} disabled={!clickable} title={[TAGS[player.tag], describeAcquisition(player.acquisition)].filter(Boolean).join(' · ')}>
        <span className="jersey">{player.jersey}</span>
        <span className="name">{player.name}</span>
        {player.badge && <span className={`od-tag od-${player.badgeKind ?? 'new'}`}>{player.badge}</span>}
        {player.acquisition && <span className="acq">{player.acquisition}</span>}
        {player.availability && <span className={`avail avail-${player.availability}`} title={AVAILABILITY[player.availability]}>{player.availability}</span>}
        <Grade value={h.grade} rank={h.rank} of={h.of} title={h.label} mode={h.mode} kind={h.kind} mark={h.mark} snaps={h.snaps ?? null} />
      </button>
      {controls}
    </div>
  );
}
