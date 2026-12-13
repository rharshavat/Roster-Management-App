import { useState } from 'react';
import {
  DndContext, DragOverlay, KeyboardSensor, MouseSensor, TouchSensor, closestCenter, pointerWithin, useDroppable, useSensor, useSensors,
} from '@dnd-kit/core';
import { SortableContext, arrayMove, rectSortingStrategy, sortableKeyboardCoordinates, useSortable } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { UNITS } from '../lib.js';
import { PlayerChip } from './PlayerChip.jsx';

// The offense / defense / special-teams tables, shared by the main depth
// chart and the 2027 offseason chart.
//
// In edit mode, drag players to reorder them within a spot or drop them on
// another spot (press and hold on a phone). `onSlots(changes)` saves one or
// two spots at once: [{ unit, idx, players }]. `renderAdd(unit, idx, slot)`
// draws the add control for a spot.
// Columns shown outside edit mode (edit mode lists every player).
const DEPTH_LABELS = ['Starter', '2nd', '3rd', '4th'];

const containerId = (unit, idx) => `${unit}|${idx}`;
const itemId = (unit, idx, pid) => `${unit}|${idx}|${pid}`;
const parse = (id) => {
  const [unit, idx, pid] = String(id).split('|');
  return { unit, idx: Number(idx), pid: pid ?? null };
};

// Pick the drop target: the row under the finger or cursor, then the
// nearest other player in that row. (The dragged player's own placeholder
// is skipped, or dropping where it slid would do nothing.) Keyboard
// dragging falls back to the nearest target overall.
function collide(args) {
  const hits = pointerWithin(args);
  if (!hits.length) return closestCenter(args);
  const row = String(hits[0].id).split('|').slice(0, 2).join('|');
  const candidates = args.droppableContainers.filter((d) => {
    const parts = String(d.id).split('|');
    return parts.length === 3 && parts.slice(0, 2).join('|') === row && d.id !== args.active.id;
  });
  if (!candidates.length) return hits.filter((c) => String(c.id) === row).length ? [{ id: row }] : hits;
  return closestCenter({ ...args, droppableContainers: candidates });
}

export function DepthTables({ depthChart, schemes, byId, grades, editing, onSelect, onSlots, renderAdd }) {
  const [dragging, setDragging] = useState(null);
  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 5 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 180, tolerance: 8 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  function onDragEnd({ active, over }) {
    setDragging(null);
    if (!over) return;
    const from = parse(active.id);
    const to = parse(over.id);
    const source = depthChart[from.unit][from.idx].players;
    const target = depthChart[to.unit][to.idx].players;
    const fromIndex = source.indexOf(from.pid);
    if (from.unit === to.unit && from.idx === to.idx) {
      const toIndex = to.pid ? target.indexOf(to.pid) : target.length - 1;
      if (toIndex < 0 || toIndex === fromIndex) return;
      onSlots([{ unit: to.unit, idx: to.idx, players: arrayMove(source, fromIndex, toIndex) }]);
      return;
    }
    if (target.includes(from.pid)) return; // already listed at that spot
    // Land before or after the neighbour, by which side of it the drop was.
    const dropped = active.rect.current.translated;
    const after = to.pid && dropped && over.rect && (dropped.left + dropped.width / 2 > over.rect.left + over.rect.width / 2);
    const at = to.pid ? target.indexOf(to.pid) + (after ? 1 : 0) : target.length;
    const next = [...target];
    next.splice(at < 0 ? target.length : at, 0, from.pid);
    onSlots([
      { unit: from.unit, idx: from.idx, players: source.filter((p) => p !== from.pid) },
      { unit: to.unit, idx: to.idx, players: next },
    ]);
  }

  const tables = UNITS.map(({ key, label }) => (
    <section key={key} className="unit">
      <h2>{label} {key !== 'specialTeams' && schemes?.[key] && <small>{schemes[key]}</small>}</h2>
      <div className="table-wrap">
        <table className={`depth-table${editing ? ' editing' : ''}`}>
          <thead>
            {editing
              ? <tr><th>Pos</th><th>Drag to reorder or move (hold on a phone)</th><th /></tr>
              : <tr><th>Pos</th>{DEPTH_LABELS.map((l) => <th key={l}>{l}</th>)}</tr>}
          </thead>
          <tbody>
            {(depthChart[key] ?? []).map((slot, idx) => (
              <tr key={slot.slot} className={!slot.players.length && key !== 'specialTeams' ? 'hole' : ''}>
                <th scope="row">{slot.slot}</th>
                {editing ? (
                  <>
                    <DropRow unit={key} idx={idx} slot={slot} byId={byId} grades={grades} onSelect={onSelect}
                      onRemove={(pid) => onSlots([{ unit: key, idx, players: slot.players.filter((p) => p !== pid) }])} />
                    <td className="add-cell">{renderAdd(key, idx, slot)}</td>
                  </>
                ) : DEPTH_LABELS.map((_, i) => {
                  const id = slot.players[i];
                  return (
                    <td key={i}>
                      {!id && i === 0 && <span className="need">Empty</span>}
                      {id && <PlayerChip player={byId[id]} grade={grades[id]} onSelect={onSelect} />}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {!editing && (depthChart[key] ?? []).some((s) => s.players.length > DEPTH_LABELS.length) && (
        <p className="hint">Some spots have more than four players; open Edit to see them all.</p>
      )}
    </section>
  ));

  if (!editing) return tables;
  const active = dragging && parse(dragging);
  return (
    <DndContext sensors={sensors} collisionDetection={collide}
      onDragStart={({ active: a }) => setDragging(a.id)} onDragCancel={() => setDragging(null)} onDragEnd={onDragEnd}>
      {tables}
      <DragOverlay>
        {active ? <div className="drag-ghost"><PlayerChip player={byId[active.pid]} grade={grades[active.pid]} onSelect={() => {}} /></div> : null}
      </DragOverlay>
    </DndContext>
  );
}

function DropRow({ unit, idx, slot, byId, grades, onSelect, onRemove }) {
  const { setNodeRef, isOver } = useDroppable({ id: containerId(unit, idx) });
  const ids = slot.players.map((pid) => itemId(unit, idx, pid));
  return (
    <td ref={setNodeRef} className={`drop-cell${isOver ? ' over' : ''}`}>
      <SortableContext items={ids} strategy={rectSortingStrategy}>
        <div className="drop-list">
          {slot.players.length === 0 && <span className="drop-empty">Drop a player here</span>}
          {slot.players.map((pid, i) => (
            <SortableChip key={pid} id={itemId(unit, idx, pid)} order={i + 1} player={byId[pid]} grade={grades[pid]}
              onSelect={onSelect} onRemove={() => onRemove(pid)} />
          ))}
        </div>
      </SortableContext>
    </td>
  );
}

function SortableChip({ id, order, player, grade, onSelect, onRemove }) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id });
  if (!player) return null;
  return (
    <div ref={setNodeRef} className={`drag-item${isDragging ? ' dragging' : ''}`}
      style={{ transform: CSS.Transform.toString(transform), transition }} {...attributes} {...listeners}
      aria-roledescription="Draggable player" aria-label={`${order}. ${player.name}. Drag to move.`}>
      <span className="drag-order" aria-hidden>{order}</span>
      <span className="drag-grip" aria-hidden>⠿</span>
      <PlayerChip player={player} grade={grade} onSelect={onSelect}
        controls={<button className="chip-remove" title="Take off this spot" aria-label={`Take ${player.name} off this spot`} onPointerDown={(e) => e.stopPropagation()} onClick={onRemove}>✕</button>} />
    </div>
  );
}
