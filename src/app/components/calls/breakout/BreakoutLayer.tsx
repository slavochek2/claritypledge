/**
 * @file BreakoutLayer.tsx
 * @description P1908: what the breakout rooms ask or tell, over whatever page is open, so a minimised call says it too: the
 * invitation, "You're back in the main room", a room's request for help (the host), and a Join that did not get in.
 */
import type { ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import type { CallTile } from '@/lib/calls/use-call';
import { useRoomCall } from '@/app/contexts/call-context';
import type { Breakouts } from '@/app/contexts/use-breakouts';
import { BREAKOUT_COPY as COPY } from './breakout-copy';
import { useBreakoutPeople } from './use-breakout-people';

function Ask({ testId, open, title, text, onDismiss, children }: { testId: string; open: boolean; title: string; text: string; onDismiss: () => void; children: ReactNode }) {
  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o) onDismiss(); }}>
      <DialogContent hideCloseButton data-testid={testId} className="max-w-sm">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription className="break-words">{text}</DialogDescription>
        </DialogHeader>
        <DialogFooter className="gap-2">{children}</DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function Card({ testId, children }: { testId: string; children: ReactNode }) {
  return <div role="status" data-testid={testId} className="pointer-events-auto flex w-full items-center gap-2 rounded-xl bg-white p-3 text-sm text-foreground shadow-xl ring-1 ring-black/10">{children}</div>;
}

function HelpCards({ b, tiles }: { b: Breakouts; tiles: readonly CallTile[] }) {
  const people = useBreakoutPeople(tiles, b.copy, b.open);
  return b.helpWanted.map((r) => (
    <Card key={r.id} testId="breakout-help-toast">
      <p className="min-w-0 flex-1 break-words">
        <span className="block font-semibold">{COPY.helpToast(r.name)}</span>
        <span className="block text-muted-foreground">{COPY.requestedBy(people.find((p) => p.id === r.helpBy)?.name ?? COPY.someone)}</span>
      </p>
      <Button variant="ghost" className="min-h-10" onClick={() => b.later(r)}>{COPY.later}</Button>
      <Button className="min-h-10" onClick={() => { b.later(r); b.join(r.id); }}>{COPY.join}</Button>
    </Card>
  ));
}

export function BreakoutOverPages() {
  const ctx = useRoomCall();
  return ctx?.breakouts && ctx.callId ? <BreakoutLayer b={ctx.breakouts} tiles={ctx.call.tiles} /> : null;
}

export function BreakoutLayer({ b, tiles }: { b: Breakouts; tiles: readonly CallTile[] }) {
  const cards = b.helpWanted.length > 0 || b.failedRoom !== null;
  return (
    <>
      <Ask testId="breakout-invite" open={b.asked} title={COPY.inviteTitle} text={COPY.inviteText(b.invitedTo?.name ?? '')} onDismiss={b.notNow}>
        <Button variant="ghost" className="min-h-11" data-testid="breakout-not-now" onClick={b.notNow}>{COPY.notNow}</Button>
        <Button className="min-h-11" data-testid="breakout-invite-join" onClick={() => { if (b.invitedTo) b.join(b.invitedTo.id); }}>{COPY.join}</Button>
      </Ask>
      <Ask testId="breakout-back" open={b.broughtBack && !b.asked} title={COPY.backTitle} text={COPY.backText} onDismiss={b.gotIt}>
        <Button className="min-h-11 w-full" data-testid="breakout-got-it" onClick={b.gotIt}>{COPY.gotIt}</Button>
      </Ask>
      {cards && createPortal(
        <div className="pointer-events-none fixed inset-x-2 top-[calc(max(0.5rem,env(safe-area-inset-top))+3.5rem)] z-[65] mx-auto flex max-w-sm flex-col gap-2">
          {b.failedRoom !== null && <Card testId="breakout-join-failed"><p className="min-w-0 flex-1 break-words">{COPY.joinFailed(b.failedRoom)}</p><Button variant="outline" className="min-h-10" onClick={b.closeFailed}>{COPY.gotIt}</Button></Card>}
          <HelpCards b={b} tiles={tiles} />
        </div>, document.body)}
    </>
  );
}
