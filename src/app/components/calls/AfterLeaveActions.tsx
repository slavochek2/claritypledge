/**
 * @file AfterLeaveActions.tsx
 * @description P1777 D3: under "You left the meeting": Rejoin (the one filled button) while the call is still running,
 * and the way back that exists today, the event or the chat. Nothing moves anyone on its own.
 *
 * P1809 (founder, 2026-12-15): for a guest the call is the meeting. Pressing Leave also leaves the meeting chat, so the
 * chat, the Mirror and recording close at once (the server refuses them outside a meeting). No way back to the chat; Rejoin
 * goes back through the meeting link and asks the host again. A lost connection does not leave: Rejoin there is the call's.
 * D11: a guest has no chat page, so never "Back to chat"; signing up from here lands on Chats, to start a meeting.
 */
import { useLanguage } from '@/i18n/use-language';
import { useEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import type { CallContextValue } from '@/app/contexts/call-context';
import { chatPath } from '@/app/pages/chat/chat-view-model';
import { HeldSignUpPanel } from '@/app/components/guest/HeldSignUpPanel';
import { useHoldGuestSession } from '@/app/data/guest-session-in-use';
import { lastGuestCode, meetingCodeOfPath } from '@/app/data/guest-scope';
import { leaveMeeting } from '@/app/data/meeting-service';
import { CHATS_PATH } from '@/app/components/layout/app-shell/shell-nav';
import { AFTER_LEAVE_COPY, leftIsOver, type ScreenModel } from './call-screen-model';
import { RemovedRejoin } from './RemovedRejoin';

export { RemovedRejoin };

const BACK = 'min-h-11 min-w-32'; // colour from the outline variant (P1568)

const LEAVE_WAIT_MS = 5000; // a leave that never answers does not hold Rejoin longer than this

/** A guest's Leave takes them out of the meeting too: once per time the leave screen shows (a second Leave after Rejoin leaves
 *  again). Unmount cancels the pending retry, so it never takes out a guest the host has just let back in.
 *  `whenLeft` runs Rejoin once the leave has landed: before that the link still says "let in", and the late leave then takes
 *  them out again. */
function useLeaveTheMeeting(out: boolean, id: string) {
  const landed = useRef<Promise<unknown>>(Promise.resolve());
  const here = useRef(false);
  const [asking, setAsking] = useState(false);
  useEffect(() => {
    if (!out) return;
    here.current = true;
    landed.current = leaveMeeting(id)
      .catch(() => new Promise((r) => setTimeout(r, 2000)).then(() => (here.current ? leaveMeeting(id) : undefined))) // one retry after a network blip
      .catch(() => undefined);
    return () => {
      here.current = false;
    };
  }, [out, id]);
  const whenLeft = async (go: () => void) => {
    setAsking(true);
    await Promise.race([landed.current, new Promise((r) => setTimeout(r, LEAVE_WAIT_MS))]);
    if (!here.current) return;
    setAsking(false);
    go();
  };
  return { asking, whenLeft };
}

/** P1809 (founder, 2026-12-15): what a guest is offered once the call is over. It lands on Chats, where New meeting is. */
function HostYourOwn() {
  useLanguage();
  useHoldGuestSession(true);
  return (
    <div className="mx-auto mt-4 flex w-full max-w-xs flex-col items-center gap-3 px-4 text-center" data-testid="call-after-leave-sign-up">
      <p className="text-base font-semibold">{AFTER_LEAVE_COPY.hostYourOwn}</p>
      <HeldSignUpPanel secondary returnTo={CHATS_PATH} signInTo={CHATS_PATH} />
    </div>
  );
}

/** The call ended by itself (its time limit, the month's limit) or took the guest out of it. A failure of their own connection or
 *  microphone is no end of the meeting. */
const ENDED_BY_ITSELF: ReadonlySet<string | null> = new Set(['ended', 'removed', 'own_time_over', 'time_limit']);

/** The same offer when the call ended by itself. */
export function AfterEndOffer({ ctx }: { ctx: CallContextValue }) {
  const { status, failure } = ctx.call;
  if (ctx.held === true && status === 'failed' && ENDED_BY_ITSELF.has(failure)) return <HostYourOwn />;
  return <RemovedRejoin ctx={ctx} testId="call-removed-rejoin" />;
}

export function AfterLeaveActions({ ctx, model, goToChat }: {
  ctx: CallContextValue;
  model: ScreenModel;
  goToChat: (to: string, intent?: 'follow') => unknown;
}) {
  useLanguage();
  const left = ctx.left;
  const held = ctx.held === true; // P1809 D8: a guest is offered the sign-up, in Meet's "You left the meeting" place
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const out = held && model.mode === 'left' && !!left && !left.lost; // a guest who left: out of the meeting too
  const { asking, whenLeft } = useLeaveTheMeeting(out, model.conversationId);
  if (model.mode !== 'left' || !left) return null;
  const code = held ? meetingCodeOfPath(pathname) ?? lastGuestCode() : null;
  const event = model.chat?.kind === 'event' ? model.chat.event : null;
  return (
    <>
    <div className="flex flex-wrap items-center justify-center gap-3" data-testid="call-after-leave">
      {!leftIsOver(left, held) && (!out || code) && (
        <Button
          type="button"
          data-testid="call-rejoin"
          className="min-h-11 min-w-32"
          disabled={asking}
          aria-busy={asking}
          onClick={() => {
            if (!out) return void ctx.rejoin();
            void whenLeft(() => {
              ctx.closeLeft();
              navigate(`/m/${encodeURIComponent(code ?? '')}`, { replace: true }); // the guest is on it already; the page reads the meeting again
            });
          }}
        >
          {AFTER_LEAVE_COPY.rejoin}
        </Button>
      )}
      {held ? null : event ? (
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
    {held && <HostYourOwn />}
    </>
  );
}
