/** @file SetupFields.tsx @description P1908: how many rooms, and when they end. */
import { useLanguage } from '@/i18n/use-language';
import { useState } from 'react';
import { Minus, Plus, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { TIMER_DEFAULT_S, TIMER_MAX_S } from '@/lib/calls/breakout';
import { BREAKOUT_COPY as COPY } from './breakout-copy';
import { validCount, validTimer, withCount, withTimer, type Plan } from './setup-model';

const ICON_BTN = 'flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-blue-700 hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring';
const whole = (typed: string) => (/^\d+$/.test(typed.trim()) ? Number(typed) : NaN);

export function RoomCount({ plan, onPlan }: { plan: Plan; onPlan: (plan: Plan) => void }) {
  useLanguage();
  const count = plan.rooms.length;
  const [typed, setTyped] = useState<string | null>(null);
  const wrong = typed !== null && !validCount(whole(typed));
  const set = (n: number) => { setTyped(null); onPlan(withCount(plan, n)); };
  return (
    <div>
      <div className="flex items-center gap-1">
        {validCount(count - 1) && <button type="button" data-testid="breakout-fewer" aria-label={COPY.fewer} title={COPY.fewer} onClick={() => set(count - 1)} className={ICON_BTN}><Minus className="h-4 w-4" aria-hidden="true" /></button>}
        <Input inputMode="numeric" data-testid="breakout-count" aria-label={COPY.roomCount} aria-invalid={wrong} value={typed ?? String(count)} onChange={(e) => { setTyped(e.target.value); if (validCount(whole(e.target.value))) onPlan(withCount(plan, whole(e.target.value))); }} onBlur={() => setTyped(null)} className="h-10 w-14 text-center tabular-nums" />
        {validCount(count + 1) && <button type="button" data-testid="breakout-more" aria-label={COPY.more} title={COPY.more} onClick={() => set(count + 1)} className={ICON_BTN}><Plus className="h-4 w-4" aria-hidden="true" /></button>}
        <span className="text-sm">{COPY.rooms}</span>
      </div>
      <p role={wrong ? 'alert' : undefined} className={wrong ? 'mt-1 text-sm text-destructive' : 'mt-1 text-sm text-muted-foreground'}>{COPY.countRule}</p>
    </div>
  );
}

const clock = (s: number) => `${Math.floor(s / 60)} : ${String(s % 60).padStart(2, '0')}`;

/** `left`: the running timer of open rooms, shown until the host edits it. */
export function RoomTimer({ plan, left, onPlan }: { plan: Plan; left: number | null; onPlan: (plan: Plan) => void }) {
  useLanguage();
  const [typed, setTyped] = useState<string | null>(null); // the minutes while they are typed, an empty box included
  const running = !plan.timerChanged && left !== null;
  if (plan.timer === null && !running) {
    return <Button variant="outline" className="min-h-10 self-start" data-testid="breakout-add-timer" onClick={() => onPlan(withTimer(plan, TIMER_DEFAULT_S))}>{COPY.addTimer}</Button>;
  }
  const seconds = plan.timer ?? 0;
  const set = (m: number, s: number) => onPlan(withTimer(plan, Math.min(TIMER_MAX_S + 59, (m || 0) * 60 + Math.min(59, s || 0))));
  const wrong = !running && !validTimer(seconds);
  return (
    <div data-testid="breakout-timer" className="rounded-lg border p-3">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-sm font-semibold">{COPY.timer}</span>
        {running ? (
          <>
            <span className="text-sm tabular-nums">{clock(left)}</span>
            <Button variant="outline" className="ml-auto min-h-10" data-testid="breakout-edit-time" onClick={() => onPlan(withTimer(plan, Math.max(60, left)))}>{COPY.editTime}</Button>
          </>
        ) : (
          <>
            <Input inputMode="numeric" aria-label={COPY.minutes} aria-invalid={wrong} data-testid="breakout-minutes" value={typed ?? Math.floor(seconds / 60)} onChange={(e) => { setTyped(e.target.value); if (e.target.value.trim()) set(whole(e.target.value), seconds % 60); }} onBlur={() => setTyped(null)} className="h-10 w-16 text-center tabular-nums" />
            <span aria-hidden="true">:</span>
            <Input inputMode="numeric" aria-label={COPY.seconds} data-testid="breakout-seconds" value={String(seconds % 60).padStart(2, '0')} onFocus={(e) => e.target.select()} onChange={(e) => set(Math.floor(seconds / 60), whole(e.target.value))} className="h-10 w-14 text-center tabular-nums" />
            <button type="button" aria-label={COPY.removeTimer} title={COPY.removeTimer} data-testid="breakout-remove-timer" onClick={() => onPlan(withTimer(plan, null))} className={`${ICON_BTN} ml-auto`}><Trash2 className="h-4 w-4" aria-hidden="true" /></button>
          </>
        )}
      </div>
      <p className="mt-1 text-sm text-muted-foreground">{COPY.timerLine}</p>
      {wrong && <p role="alert" className="mt-1 text-sm text-destructive">{COPY.timerRule}</p>}
    </div>
  );
}
