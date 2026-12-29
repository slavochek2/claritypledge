/**
 * @file BreakoutPanel.tsx
 * @description P1908: the Breakout rooms panel. While rooms are open anyone opens it from the top bar: every room, who is in
 * it, Join and Return to main room. The host also has it in More: one button before the first setup, the plan, Edit rooms and
 * Close rooms. A card on a desktop, a sheet as tall as the screen on a phone, the host's one main action pinned.
 */
import { useLanguage } from '@/i18n/use-language';
import { useEffect, useState, type ReactNode } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { UpgradePrompt } from '@/app/components/plans/upgrade-prompt';
import { chooseBreakouts, closeBreakouts, editBreakouts, openBreakouts, type BreakoutResult } from '@/app/data/call-breakouts';
import type { ChatAuthor } from '@/app/data/chat-ui-helpers';
import type { Breakouts } from '@/app/contexts/use-breakouts';
import { LAST_SECONDS, serverNow } from '@/lib/calls/breakout';
import type { CallTile } from '@/lib/calls/use-call';
import { CallSheet } from '../room/CallSheet';
import { BREAKOUT_COPY as COPY } from './breakout-copy';
import { OpenRoomsView } from './OpenRoomsView';
import { PersonFace } from './PersonFace';
import { SetupView } from './SetupView';
import { editPlan, startPlan, toSend, validTimer, type Plan } from './setup-model';
import { useBreakoutPeople, type RoomPerson } from './use-breakout-people';
import { useSecondsLeft } from './use-seconds-left';

const MAIN = 'min-h-11 flex-1';

/** One press at a time; the server's answer is shown at once, a refusal is said. */
function useSend(b: Breakouts) {
  const [busy, setBusy] = useState(false);
  const [upgrade, setUpgrade] = useState(false);
  const send = async (request: () => Promise<BreakoutResult>): Promise<boolean> => {
    if (busy) return false;
    setBusy(true);
    const answer = await request();
    setBusy(false);
    if (answer.ok) { b.put(answer.breakout); return true; }
    if (answer.reason === 'upgrade') setUpgrade(true);
    else toast.error(COPY.refused[answer.reason]);
    return false;
  };
  return { busy, upgrade, send };
}

function CloseQuestion({ open, seconds, onCancel, onClose }: { open: boolean; seconds: number; onCancel: () => void; onClose: () => void }) {
  useLanguage();
  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o) onCancel(); }}>
      <DialogContent hideCloseButton data-testid="breakout-close-question" className="max-w-sm" onKeyDown={(e) => e.stopPropagation()}>
        <DialogHeader>
          <DialogTitle>{COPY.closeTitle}</DialogTitle>
          <DialogDescription>{COPY.closeText(seconds)}</DialogDescription>
        </DialogHeader>
        <DialogFooter className="gap-2">
          <Button variant="outline" className="min-h-11" onClick={onCancel}>{COPY.cancel}</Button>
          <Button className="min-h-11" data-testid="breakout-close-all" onClick={onClose}>{COPY.closeAll}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function BeforeRooms({ people }: { people: readonly RoomPerson[] }) {
  useLanguage();
  return (
    <section aria-label={COPY.mainRoom} data-testid="breakout-before" className="p-3">
      <h3 className="text-sm font-semibold">{COPY.mainRoom} <span className="font-normal tabular-nums text-muted-foreground">({people.length})</span></h3>
      <ul>{people.map((p) => <li key={p.id} className="flex min-h-12 items-center gap-3 text-sm"><PersonFace person={p} /><span className="min-w-0 truncate">{p.name}</span></li>)}</ul>
    </section>
  );
}

interface Props {
  b: Breakouts;
  callId: string;
  me: string;
  tiles: readonly CallTile[];
  authors?: Record<string, ChatAuthor>;
  /** The call is held to a Free plan: the upgrade line stands instead of the rooms. */
  upgrade: boolean;
  /** This person is the call's host: before the first rooms only More knows it. */
  host: boolean;
  isDesktop: boolean;
  onClose: () => void;
}

/** The plan while it is made. `editing`: which opening it edits, so a plan for rooms that closed meanwhile is dropped. */
interface Draft { plan: Plan; editing: string | null }

function usePanel({ b, callId, me, tiles, authors, isDesktop, onClose }: Props) {
  const people = useBreakoutPeople(tiles, b.copy, b.open, authors);
  const left = useSecondsLeft(b.copy, b.open);
  const { busy, upgrade, send } = useSend(b);
  const [kept, setDraft] = useState<Draft | null>(null);
  const [asking, setAsking] = useState(false);
  const openCopy = b.open ? b.copy : null;
  const draft = kept && kept.editing === (openCopy?.session ?? null) ? kept : null;
  const ids = people.map((p) => p.id);
  const save = async () => {
    if (!draft || (draft.plan.timer !== null && !validTimer(draft.plan.timer))) return;
    const { rooms, people: places, timer } = toSend(draft.plan, ids, openCopy);
    const done = await send(() => (openCopy ? editBreakouts(callId, rooms, places, timer) : openBreakouts(callId, rooms, places, timer ?? null, draft.plan.choose)));
    if (done) setDraft(null);
  };
  return {
    people, left, busy, upgrade, draft, openCopy, asking, setAsking, save,
    setPlan: (plan: Plan) => setDraft((d) => (d ? { ...d, plan } : d)),
    cancel: () => setDraft(null),
    begin: () => setDraft(openCopy ? { plan: editPlan(openCopy), editing: openCopy.session } : { plan: startPlan(b.copy, ids, me), editing: null }),
    close: (now: boolean) => { setAsking(false); void send(() => closeBreakouts(callId, now)); },
    choose: (on: boolean) => void send(() => chooseBreakouts(callId, on)),
    // On a phone the panel covers the place the person just went to.
    join: (roomId: string) => { b.join(roomId); if (!isDesktop) onClose(); },
    back: () => { b.returnToMain(); if (!isDesktop) onClose(); },
  };
}

function footerOf(p: ReturnType<typeof usePanel>): ReactNode {
  if (p.draft) {
    return (
      <div className="flex flex-col gap-1">
        <Button className="min-h-11 w-full" aria-busy={p.busy} data-testid="breakout-save" onClick={() => void p.save()}>{p.openCopy ? COPY.save : COPY.openRooms}</Button>
        <Button variant="ghost" className="min-h-10 self-center text-muted-foreground" data-testid="breakout-cancel" onClick={p.cancel}>{COPY.cancel}</Button>
      </div>
    );
  }
  if (!p.openCopy) return <Button className={`${MAIN} w-full`} data-testid="breakout-set-up" onClick={p.begin}>{COPY.setUp}</Button>;
  const closing = p.left !== null && p.left <= LAST_SECONDS;
  return (
    <div className="flex gap-2">
      {/* Once the host has pressed Close, a longer timer would change nothing. */}
      {p.openCopy.closeAt === null && <Button variant="outline" className="min-h-11" data-testid="breakout-edit" onClick={p.begin}>{COPY.editRooms}</Button>}
      <Button className={MAIN} aria-busy={p.busy} data-testid="breakout-close" onClick={() => (closing ? p.close(true) : p.setAsking(true))}>{closing ? COPY.closeNow : COPY.closeRooms}</Button>
    </div>
  );
}

export function BreakoutPanel(props: Props) {
  useLanguage();
  const { b, me, host, isDesktop, onClose } = props;
  const p = usePanel(props);
  // Anyone else has nothing here once the rooms closed.
  const over = !host && !b.open;
  useEffect(() => { if (over) onClose(); }, [over, onClose]);
  if (over) return null;
  const frame = { title: COPY.title, testId: 'call-sheet-breakouts', isDesktop, onClose, tall: true };
  if ((props.upgrade && !b.open) || p.upgrade) return <CallSheet {...frame}><UpgradePrompt message={COPY.upgrade} testId="breakout-upgrade" className="p-6" /></CallSheet>;
  const timerLeft = p.openCopy?.timerEndsAt ? Math.max(0, Math.ceil((p.openCopy.timerEndsAt - serverNow()) / 1000)) : null;
  return (
    <CallSheet {...frame} footer={host ? footerOf(p) : undefined}>
      {p.draft && <SetupView plan={p.draft.plan} onPlan={p.setPlan} people={p.people} host={me} copy={p.openCopy} left={timerLeft} />}
      {!p.draft && p.openCopy && <OpenRoomsView b={b} copy={p.openCopy} people={p.people} onJoin={p.join} onReturn={p.back} onChoose={host ? p.choose : undefined} busy={p.busy} />}
      {!p.draft && !p.openCopy && <BeforeRooms people={p.people} />}
      <CloseQuestion open={p.asking && p.openCopy !== null} seconds={Math.min(LAST_SECONDS, p.left ?? LAST_SECONDS)} onCancel={() => p.setAsking(false)} onClose={() => p.close(false)} />
    </CallSheet>
  );
}
