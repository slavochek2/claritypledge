/**
 * @file AfterLeaveActions.tsx
 * @description P1777 D3: under "You left the meeting": Rejoin (the one filled button) while the call is still running,
 * and the way back that exists today, the event or the chat. Nothing moves anyone on its own.
 *
 * P1809 (founder, 2026-12-15): for a guest the call is the meeting. Pressing Leave also leaves the meeting chat, so the
 * chat, the Mirror and recording close at once (the server refuses them outside a meeting). No way back to the chat; Rejoin
 * goes back through the meeting link and asks the host again. A lost connection does not leave: Rejoin there is the call's.
 */
import { useEffect } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import type { CallContextValue } from '@/app/contexts/call-context';
import { chatPath } from '@/app/pages/chat/chat-view-model';
import { HeldSignUpPanel } from '@/app/components/guest/HeldSignUpPanel';
import { forgetGuestChat, heldReturnPath, lastGuestCode } from '@/app/data/guest-scope';
import { leaveMeeting } from '@/app/data/meeting-service';
import { GUEST_LEFT_EVENT } from '@/app/pages/chat/use-held-in-chat';
import { AFTER_LEAVE_COPY, type ScreenModel } from './call-screen-model';

const BACK = 'min-h-11 min-w-32'; // colour from the outline variant (P1568)

export function AfterLeaveActions({ ctx, model, goToChat }: {
  ctx: CallContextValue;
  model: ScreenModel;
  goToChat: (to: string, intent?: 'follow') => unknown;
}) {
  const left = ctx.left;
  const held = ctx.held === true; // P1809 D8: a guest is offered the sign-up, in Meet's "You left the meeting" place
  const navigate = useNavigate();
  const out = held && model.mode === 'left' && !!left && !left.lost; // a guest who left: out of the meeting too
  // Once per time the guest's leave screen shows (a second Leave after Rejoin leaves again). Rejoin or unmount cancels the
  // pending retry, so it never takes out a guest the host has just let back in.
  useEffect(() => {
    if (!out) return;
    const id = model.conversationId;
    let live = true;
    forgetGuestChat(id);
    // The chat behind this screen closes once the server has the leave (the call's end does the same on the server).
    leaveMeeting(id)
      .catch(() => new Promise((r) => setTimeout(r, 2000)).then(() => (live ? leaveMeeting(id) : undefined))) // one retry after a network blip
      .catch(() => undefined)
      .finally(() => {
        if (live) window.dispatchEvent(new Event(GUEST_LEFT_EVENT));
      });
    return () => {
      live = false;
    };
  }, [out, model.conversationId]);
  if (model.mode !== 'left' || !left) return null;
  const code = out ? lastGuestCode() : null;
  const event = model.chat?.kind === 'event' ? model.chat.event : null;
  return (
    <>
    <div className="flex flex-wrap items-center justify-center gap-3" data-testid="call-after-leave">
      {!left.ended && (!out || code) && (
        <Button
          type="button"
          data-testid="call-rejoin"
          className="min-h-11 min-w-32"
          onClick={() => {
            if (!out) return void ctx.rejoin();
            ctx.closeLeft();
            navigate(`/m/${encodeURIComponent(code ?? '')}`);
          }}
        >
          {AFTER_LEAVE_COPY.rejoin}
        </Button>
      )}
      {out ? null : event ? (
        <Button asChild variant="outline" className={BACK} data-testid="call-left-back">
          <Link to={`/events/${encodeURIComponent(event.slug)}`} onClick={ctx.closeLeft}>{AFTER_LEAVE_COPY.backToEvent}</Link>
        </Button>
      ) : (
        <Button
          type="button"
          variant="outline"
          className={BACK}
          data-testid="call-left-back"
          onClick={() => {
            ctx.closeLeft();
            goToChat(chatPath(model.conversationId));
          }}
        >
          {AFTER_LEAVE_COPY.backToChat}
        </Button>
      )}
    </div>
    {held && (
      <div className="mx-auto mt-4 flex w-full max-w-xs flex-col items-center gap-3 text-center" data-testid="call-after-leave-sign-up">
        <p className="text-base font-semibold">{AFTER_LEAVE_COPY.signUpToKeep}</p>
        <HeldSignUpPanel secondary returnTo={heldReturnPath(model.conversationId)} />
      </div>
    )}
    </>
  );
}
