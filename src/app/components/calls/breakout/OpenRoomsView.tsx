/**
 * @file OpenRoomsView.tsx
 * @description P1908: the host's list while the rooms are open. Each person is listed where they are; a filled green dot
 * says they are where they were sent, a hollow blue one with the room's name that they have not gone there yet.
 */
import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { serverNow, type Breakout, type BreakoutRoom } from '@/lib/calls/breakout';
import type { Breakouts } from '@/app/contexts/use-breakouts';
import { BREAKOUT_COPY as COPY } from './breakout-copy';
import { PersonFace } from './PersonFace';
import type { RoomPerson } from './use-breakout-people';

function PersonLine({ person, copy }: { person: RoomPerson; copy: Breakout }) {
  const at = copy.people[person.id];
  const sent = at && at.assigned !== at.current ? copy.rooms.find((r) => r.id === at.assigned) : undefined;
  const word = sent ? COPY.assignedTo(sent.name) : COPY.here;
  return (
    <li data-testid="breakout-person" data-person={person.id} data-state={sent ? 'assigned' : 'here'} className="flex min-h-12 items-center gap-2 text-sm">
      <span title={word} className={`h-2.5 w-2.5 shrink-0 rounded-full ${sent ? 'border-2 border-blue-600' : 'bg-green-600'}`} />
      <PersonFace person={person} />
      <span className="min-w-0 flex-1 truncate">{person.name}</span>
      {sent ? <span className="max-w-[45%] shrink-0 truncate text-xs text-muted-foreground" title={word}><span className="sr-only">{word}</span><span aria-hidden="true">→ {sent.name}</span></span> : <span className="sr-only">{word}</span>}
    </li>
  );
}

function useMinutesSince(iso: string | null): number {
  const [, tick] = useState(0);
  useEffect(() => {
    if (!iso) return;
    const timer = setInterval(() => tick((n) => n + 1), 15_000);
    return () => clearInterval(timer);
  }, [iso]);
  return iso ? Math.max(0, Math.floor((serverNow() - Date.parse(iso)) / 60_000)) : 0;
}

function RoomBox({ room, here, people, copy, onJoin, onLeave }: { room: BreakoutRoom; here: boolean; people: readonly RoomPerson[]; copy: Breakout; onJoin: () => void; onLeave: () => void }) {
  const asked = useMinutesSince(room.helpBy ? room.helpAt : null);
  return (
    <section aria-label={room.name} data-testid="breakout-room" data-room={room.id} className="rounded-lg border p-3">
      <div className="flex items-center gap-2">
        <h3 className="min-w-0 flex-1 truncate text-sm font-semibold">{room.name} <span className="font-normal tabular-nums text-muted-foreground">({people.length})</span></h3>
        {here
          ? <Button variant="outline" className="min-h-10" data-testid="breakout-room-leave" onClick={onLeave}>{COPY.leave}</Button>
          : <Button variant="outline" className="min-h-10" data-testid="breakout-room-join" aria-label={COPY.joinRoom(room.name)} onClick={onJoin}>{COPY.join}</Button>}
      </div>
      {room.helpBy && <p role="status" data-testid="breakout-help-row" className="mt-2 rounded-md bg-blue-50 px-2 py-1.5 text-sm font-medium text-blue-800">{COPY.helpRow(asked)}</p>}
      {people.length ? <ul className="mt-1">{people.map((p) => <PersonLine key={p.id} person={p} copy={copy} />)}</ul> : <p className="mt-1 text-sm text-muted-foreground">{COPY.emptyRoom}</p>}
    </section>
  );
}

export function OpenRoomsView({ b, copy, people, onJoin }: { b: Breakouts; copy: Breakout; people: readonly RoomPerson[]; onJoin: (roomId: string) => void }) {
  const at = (id: string | null) => people.filter((p) => (copy.people[p.id]?.current ?? null) === id);
  const main = at(null);
  return (
    <div data-testid="breakout-open" className="flex flex-col gap-3 p-3">
      <section aria-label={COPY.mainCall} data-testid="breakout-main" className="rounded-lg border p-3">
        <h3 className="text-sm font-semibold">{COPY.mainCall} <span className="font-normal tabular-nums text-muted-foreground">({main.length})</span></h3>
        <ul>{main.map((p) => <PersonLine key={p.id} person={p} copy={copy} />)}</ul>
      </section>
      {copy.rooms.map((r) => <RoomBox key={r.id} room={r} here={b.room?.id === r.id} people={at(r.id)} copy={copy} onJoin={() => onJoin(r.id)} onLeave={b.returnToMain} />)}
    </div>
  );
}
