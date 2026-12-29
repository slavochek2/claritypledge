/** @file SetupView.tsx @description P1908: the host's plan being made, before the rooms open and in Edit rooms. */
import { useLanguage } from '@/i18n/use-language';
import { Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { SwitchRow } from '@/components/ui/switch-row';
import { ROOMS_MIN, ROOM_NAME_MAX, type Breakout } from '@/lib/calls/breakout';
import { BREAKOUT_COPY as COPY } from './breakout-copy';
import { PlaceList } from './PlaceList';
import { RoomCount, RoomTimer } from './SetupFields';
import { cleared, placeIn, placed, renamed, spread, withoutRoom, type Plan, type PlanRoom } from './setup-model';
import type { RoomPerson } from './use-breakout-people';

const Count = ({ n }: { n: number }) => <span className="shrink-0 text-sm tabular-nums text-muted-foreground">({n})</span>;

function RoomHeading({ room, n, count, plan, onPlan }: { room: PlanRoom; n: number; count: number; plan: Plan; onPlan: (plan: Plan) => void }) {
  useLanguage();
  const label = COPY.deleteRoom(room.name);
  return (
    <div className="flex items-center gap-2">
      <Input value={room.name} maxLength={ROOM_NAME_MAX} aria-label={COPY.roomName(n)} data-testid="breakout-room-name" onChange={(e) => onPlan(renamed(plan, room.key, e.target.value))} className="h-10 min-w-0 flex-1 font-semibold" />
      <Count n={count} />
      {plan.rooms.length > ROOMS_MIN && (
        <button type="button" data-testid="breakout-delete-room" aria-label={label} title={label} onClick={() => onPlan(withoutRoom(plan, room.key))} className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-muted-foreground hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
          <Trash2 className="h-4 w-4" aria-hidden="true" />
        </button>
      )}
    </div>
  );
}

export function SetupView({ plan, onPlan, people, host, copy, left }: {
  plan: Plan;
  onPlan: (plan: Plan) => void;
  people: readonly RoomPerson[];
  host: string;
  /** The open rooms, in Edit rooms; null before they open. */
  copy: Breakout | null;
  left: number | null;
}) {
  useLanguage();
  const ids = people.map((p) => p.id);
  const inPlace = (key: string | null) => people.filter((p) => placeIn(plan, p.id, copy) === key);
  const notIn = (key: string | null) => people.filter((p) => placeIn(plan, p.id, copy) !== key);
  const move = (id: string, key: string | null) => { if (ids.includes(id)) onPlan(placed(plan, id, key)); };
  const main = inPlace(null);
  return (
    <div data-testid="breakout-setup" className="flex flex-col gap-3 p-3">
      <RoomCount plan={plan} onPlan={onPlan} />
      <RoomTimer plan={plan} left={left} onPlan={onPlan} />
      {!copy && <SwitchRow testId="breakout-choose" label={COPY.choose} on={plan.choose} onToggle={() => onPlan({ ...plan, choose: !plan.choose })} />}
      <div>
        <h3 className="text-sm font-semibold">{COPY.assign}</h3>
        <p className="text-sm text-muted-foreground">{COPY.assignHint}</p>
      </div>
      <PlaceList room={null} heading={<div className="flex items-center gap-2"><h4 className="text-sm font-semibold">{COPY.mainRoom}</h4><Count n={main.length} /></div>} people={main} others={notIn(null)} rooms={plan.rooms} onMove={move} />
      <div className="flex gap-2 empty:hidden">
        {ids.filter((id) => id !== host).length >= 2 && <Button variant="outline" className="min-h-10" data-testid="breakout-shuffle" onClick={() => onPlan(spread(plan, ids, host))}>{COPY.shuffle}</Button>}
        {main.length < people.length && <Button variant="outline" className="min-h-10" data-testid="breakout-clear" onClick={() => onPlan(cleared(plan, ids))}>{COPY.clear}</Button>}
      </div>
      {plan.rooms.map((r, i) => {
        const here = inPlace(r.key);
        return <PlaceList key={r.key} room={r} heading={<RoomHeading room={r} n={i + 1} count={here.length} plan={plan} onPlan={onPlan} />} people={here} others={notIn(r.key)} rooms={plan.rooms} onMove={move} />;
      })}
    </div>
  );
}
