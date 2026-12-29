/**
 * @file BreakoutLayer.tsx
 * @description P1908: what the breakout rooms ask or tell, over whatever page is open, so a minimised call says it too: the
 * invitation, "You're back in the main room", a Join that did not get in, and to the host a message written in a room. While
 * the call's own screen is open that message is one of its notices (room/RoomNotices.tsx).
 */
import { useLanguage } from '@/i18n/use-language';
import type { ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { useRoomCall, type CallContextValue } from '@/app/contexts/call-context';
import type { Breakouts } from '@/app/contexts/use-breakouts';
import { roomOf } from '@/lib/calls/breakout';
import { requestThreadOpen } from '../call-thread-intent';
import { CallNoticeCard } from '../room/CallNoticeCard';
import { useCallNotices } from '../room/call-notices';
import { BREAKOUT_COPY as COPY } from './breakout-copy';
import { useRoomMessages } from './room-messages';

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

/** Why the room was not reached. The server refuses a room that is still there only when choosing is off. */
function failedText({ copy, room, failedJoin }: Breakouts): string | null {
  if (!failedJoin) return null;
  if (failedJoin.refused && roomOf(copy, failedJoin.roomId)) return COPY.joinRefused;
  return COPY.joinFailed(failedJoin.name, room?.name ?? null);
}

function MessageCards({ onOpen }: { onOpen: (rootId: string) => void }) {
  const messages = useCallNotices().filter((n) => n.kind === 'room-message');
  return (
    <>
      <div role="status" className="sr-only">{messages.map((n) => <p key={n.id}>{n.text}</p>)}</div>
      {messages.map((n) => <div key={n.id} className="pointer-events-auto"><CallNoticeCard notice={n} onOpenThread={onOpen} /></div>)}
    </>
  );
}

/** `onMessage`: the call is minimised and this person is the host: a room's message shows here, and pressing it opens it. */
export function BreakoutLayer({ b, onMessage }: { b: Breakouts; onMessage: ((rootId: string) => void) | null }) {
  useLanguage();
  const failed = failedText(b);
  return (
    <>
      <Ask testId="breakout-invite" open={b.asked} title={COPY.inviteTitle} text={COPY.inviteText(b.invitedTo?.name ?? '')} onDismiss={b.notNow}>
        <Button variant="outline" className="min-h-11" data-testid="breakout-not-now" onClick={b.notNow}>{COPY.notNow}</Button>
        <Button className="min-h-11" data-testid="breakout-invite-join" onClick={() => { if (b.invitedTo) b.join(b.invitedTo.id); }}>{COPY.join}</Button>
      </Ask>
      <Ask testId="breakout-back" open={b.broughtBack && !b.asked} title={COPY.backTitle} text={COPY.backText} onDismiss={b.gotIt}>
        <Button className="min-h-11 w-full" data-testid="breakout-got-it" onClick={b.gotIt}>{COPY.gotIt}</Button>
      </Ask>
      {(failed || onMessage) && createPortal(
        <div className="pointer-events-none fixed inset-x-2 top-[calc(max(0.5rem,env(safe-area-inset-top))+3.5rem)] z-[65] mx-auto flex max-w-sm flex-col gap-2">
          {failed && (
            <div role="status" data-testid="breakout-join-failed" className="pointer-events-auto flex w-full items-center gap-2 rounded-xl bg-white p-3 text-sm text-foreground shadow-xl ring-1 ring-black/10">
              <p className="min-w-0 flex-1 break-words">{failed}</p>
              <Button variant="outline" className="min-h-10" onClick={b.closeFailed}>{COPY.gotIt}</Button>
            </div>
          )}
          {onMessage && <MessageCards onOpen={onMessage} />}
        </div>, document.body)}
    </>
  );
}

function InCall({ ctx, b, callId, conversationId }: { ctx: CallContextValue; b: Breakouts; callId: string; conversationId: string }) {
  useLanguage();
  useRoomMessages(b, callId, conversationId, ctx.account);
  const open = (rootId: string) => { requestThreadOpen(rootId); ctx.setScreenOpen(true); };
  return <BreakoutLayer b={b} onMessage={b.isHost && !ctx.screenOpen ? open : null} />;
}

export function BreakoutOverPages() {
  const ctx = useRoomCall();
  return ctx?.breakouts && ctx.callId && ctx.conversationId ? <InCall ctx={ctx} b={ctx.breakouts} callId={ctx.callId} conversationId={ctx.conversationId} /> : null;
}
