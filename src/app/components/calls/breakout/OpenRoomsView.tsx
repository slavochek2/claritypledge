/**
 * @file OpenRoomsView.tsx
 * @description P1908: the list while the rooms are open, for everyone in the call. Each person is listed where they are; a
 * filled green dot says they are where they were sent, a hollow blue one with the room's name that they have not gone there
 * yet. Join stands on every room this person may enter, Return on the main room. The host also has the switch for choosing.
 */
import { useLanguage } from '@/i18n/use-language';
import type { ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import { SwitchRow } from '@/components/ui/switch-row';
import type { Breakout } from '@/lib/calls/breakout';
import type { Breakouts } from '@/app/contexts/use-breakouts';
import { BREAKOUT_COPY as COPY } from './breakout-copy';
import { PersonFace } from './PersonFace';
import type { RoomPerson } from './use-breakout-people';

function PersonLine({ person, copy }: { person: RoomPerson; copy: Breakout }) {
  useLanguage();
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

/** The main room, or a room: its name, how many are in it, what this person can press, and who is there. */
function PlaceBox({ name, testId, room, here, people, copy, action }: { name: string; testId: string; room?: string; here: boolean; people: readonly RoomPerson[]; copy: Breakout; action: ReactNode }) {
  useLanguage();
  return (
    <section aria-label={name} aria-current={here || undefined} data-testid={testId} data-room={room} className={`rounded-lg border p-3 ${here ? 'border-blue-600' : ''}`}>
      <div className="flex min-h-10 items-center gap-2">
        <h3 className="flex min-w-0 flex-1 items-center gap-1 text-sm font-semibold"><span className="truncate">{name}</span><span className="shrink-0 font-normal tabular-nums text-muted-foreground">({people.length})</span></h3>
        {here && <span data-testid="breakout-here" className="shrink-0 text-xs font-semibold text-blue-700">{COPY.youAreHere}</span>}
        {action}
      </div>
      {people.length ? <ul className="mt-1">{people.map((p) => <PersonLine key={p.id} person={p} copy={copy} />)}</ul> : room && <p className="mt-1 text-sm text-muted-foreground">{COPY.emptyRoom}</p>}
    </section>
  );
}

export function OpenRoomsView({ b, copy, people, onJoin, onReturn, onChoose, busy }: {
  b: Breakouts;
  copy: Breakout;
  people: readonly RoomPerson[];
  onJoin: (roomId: string) => void;
  onReturn: () => void;
  /** The host only. */
  onChoose?: (on: boolean) => void;
  busy: boolean;
}) {
  useLanguage();
  const at = (id: string | null) => people.filter((p) => (copy.people[p.id]?.current ?? null) === id);
  const mayJoin = (roomId: string) => b.isHost || copy.choose || b.invitedTo?.id === roomId;
  const back = b.room && <Button variant="outline" className="min-h-10 shrink-0" data-testid="breakout-return" onClick={onReturn}>{COPY.returnToMain}</Button>;
  return (
    <div data-testid="breakout-open" className="flex flex-col gap-3 p-3">
      {onChoose && <SwitchRow testId="breakout-choose" label={COPY.choose} on={copy.choose} busy={busy} onToggle={() => onChoose(!copy.choose)} />}
      <PlaceBox testId="breakout-main" name={COPY.mainRoom} here={b.room === null} people={at(null)} copy={copy} action={back} />
      {copy.rooms.map((r) => {
        const here = b.room?.id === r.id;
        const join = !here && mayJoin(r.id) && <Button variant="outline" className="min-h-10 shrink-0" data-testid="breakout-room-join" aria-label={COPY.joinRoom(r.name)} onClick={() => onJoin(r.id)}>{COPY.join}</Button>;
        return <PlaceBox key={r.id} testId="breakout-room" room={r.id} name={r.name} here={here} people={at(r.id)} copy={copy} action={join} />;
      })}
    </div>
  );
}
