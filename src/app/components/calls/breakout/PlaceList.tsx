/**
 * @file PlaceList.tsx
 * @description P1908: one place of the host's plan, the main room or a room: who is in it, a field that takes a typed name,
 * and the place a dragged person is dropped on.
 */
import { useLanguage } from '@/i18n/use-language';
import { useId, useState, type ReactNode } from 'react';
import { Input } from '@/components/ui/input';
import { cn } from '@/lib/utils';
import { BREAKOUT_COPY as COPY } from './breakout-copy';
import { PERSON_DRAG, PersonChip } from './PersonChip';
import type { PlanRoom } from './setup-model';
import type { RoomPerson } from './use-breakout-people';

/** Typing shows who matches; Enter takes the first. */
function AddByName({ place, others, onAdd }: { place: string; others: readonly RoomPerson[]; onAdd: (id: string) => void }) {
  useLanguage();
  const [typed, setTyped] = useState('');
  const listId = useId();
  const q = typed.trim().toLowerCase();
  const found = q ? others.filter((p) => p.name.toLowerCase().includes(q)) : [];
  const take = (p: RoomPerson | undefined) => { if (p) { onAdd(p.id); setTyped(''); } };
  return (
    <div>
      <Input value={typed} onChange={(e) => setTyped(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); take(found[0]); } }} aria-label={COPY.addTo(place)} aria-controls={found.length ? listId : undefined} placeholder={COPY.emptyList} autoComplete="off" data-testid="breakout-add" className="min-h-10" />
      {found.length > 0 && (
        <ul id={listId} className="mt-1 max-h-48 overflow-y-auto rounded-md border bg-popover shadow">
          {found.map((p) => <li key={p.id}><button type="button" data-testid="breakout-add-match" onClick={() => take(p)} className="block min-h-10 w-full truncate px-3 text-left text-sm hover:bg-muted focus-visible:bg-muted focus-visible:outline-none">{p.name}</button></li>)}
        </ul>
      )}
    </div>
  );
}

export function PlaceList({ room, heading, people, others, rooms, onMove }: {
  /** null: the main room. */
  room: PlanRoom | null;
  heading: ReactNode;
  people: readonly RoomPerson[];
  /** Everyone who is not here: who a typed name can bring. */
  others: readonly RoomPerson[];
  rooms: readonly PlanRoom[];
  onMove: (id: string, key: string | null) => void;
}) {
  useLanguage();
  const [over, setOver] = useState(false);
  const key = room?.key ?? null;
  const name = room?.name ?? COPY.mainRoom;
  return (
    <section
      aria-label={name}
      data-testid={room ? 'breakout-plan-room' : 'breakout-plan-main'}
      onDragOver={(e) => { if (e.dataTransfer.types.includes(PERSON_DRAG)) { e.preventDefault(); setOver(true); } }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => { setOver(false); const id = e.dataTransfer.getData(PERSON_DRAG); if (id) { e.preventDefault(); onMove(id, key); } }}
      className={cn('flex flex-col gap-2 rounded-lg border p-3', over && 'border-blue-600 bg-blue-50')}
    >
      {heading}
      {people.length > 0 && <ul className="flex flex-wrap gap-1.5">{people.map((p) => <PersonChip key={p.id} person={p} at={room} rooms={rooms} onMove={(to) => onMove(p.id, to)} />)}</ul>}
      <AddByName place={name} others={others} onAdd={(id) => onMove(id, key)} />
    </section>
  );
}
