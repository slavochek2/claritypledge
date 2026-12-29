/**
 * @file AloneCheckDialog.tsx
 * @description P1787 Solution 6: "Are you still there?" with Stay and a countdown, for a person alone in a meeting
 * (alone-check-model.ts holds the timing). Rendered by whichever call screen holds the call: the app-wide call provider, or
 * the meeting room's own call. P1965: it also puts the question where the floating windows read it, and calls the person back
 * with a sound and a notification (alone-signals.ts).
 */
import { t } from '@lingui/core/macro';
import { useLanguage } from '@/i18n/use-language';
import { useCallback, useEffect, useRef } from 'react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { stillHere } from '@/app/data/chat-calls';
import { useAloneCheck, type AloneCall } from './alone-check-model';
import { ALONE_COPY, timeLeft } from './alone-question-copy';
import { putAloneQuestion } from './alone-question-store';
import { useMeetingChat } from '@/app/contexts/use-meeting-chat';

/** Not part of what every opening of the app downloads (P1587). A download that failed is tried again at the next ask. */
let signals: Promise<typeof import('./alone-signals') | null> | null = null;
function loadSignals() {
  signals ??= import('./alone-signals').catch(() => { signals = null; return null; });
  return signals;
}

export interface AloneCheckDialogProps {
  call: AloneCall;
  conversationId: string | null;
  onLeave: () => Promise<unknown>;
  /** P1825: the call's chat is a meeting (kind `circle`), so the check applies there too. Read from the chat list when not
   *  given (the app-wide provider); the event meeting room has no chat list and relies on `eventMeeting`. */
  meetingChat?: boolean;
  /** P1908: others are in the call's breakout rooms: the person is not alone, whatever their own room shows. */
  othersElsewhere?: boolean;
  /** Tests stand in for the server write. */
  stillHereOverride?: (conversationId: string) => Promise<unknown>;
}

export function AloneCheckDialog({ call, conversationId, onLeave, meetingChat, othersElsewhere, stillHereOverride }: AloneCheckDialogProps) {
  useLanguage();
  const listed = useMeetingChat(conversationId);
  const tellServer = useCallback(async () => {
    if (!conversationId) return false;
    return (stillHereOverride ?? stillHere)(conversationId);
  }, [conversationId, stillHereOverride]);
  const { secondsLeft, endsAt, stayFailed, stay } = useAloneCheck(call, tellServer, onLeave, { meetingChat: meetingChat ?? listed, elsewhere: othersElsewhere });

  const owner = useRef({}).current;
  useEffect(() => {
    putAloneQuestion(owner, secondsLeft === null ? null : { secondsLeft, stayFailed, stay });
  }, [owner, secondsLeft, stayFailed, stay]);
  useEffect(() => () => putAloneQuestion(owner, null), [owner]);
  const inCall = call.status === 'in-call';
  useEffect(() => { if (inCall) void loadSignals(); }, [inCall]); // 20 minutes early: the question must not wait for it
  useEffect(() => {
    if (endsAt === null || !conversationId) return;
    let closed = false;
    let stop: (() => void) | undefined;
    void loadSignals().then((m) => { if (!closed) stop = m?.startAloneSignals({ conversationId, endsAt }); });
    return () => {
      closed = true;
      stop?.();
    };
  }, [endsAt, conversationId]);

  const time = timeLeft(secondsLeft ?? 0);
  return (
    <Dialog open={secondsLeft !== null} onOpenChange={(open) => { if (!open) stay(); }}>
      <DialogContent data-testid="alone-check" className="max-w-sm">
        <DialogHeader>
          <DialogTitle>{ALONE_COPY.title}</DialogTitle>
          <DialogDescription className="tabular-nums">
            {t`You have been alone in this meeting for 20 minutes. You will leave it in ${time}.`}
          </DialogDescription>
          {stayFailed && <p role="alert" className="text-sm text-destructive">{ALONE_COPY.failed}</p>}
        </DialogHeader>
        <DialogFooter>
          <Button type="button" className="min-h-11 w-full" onClick={stay} data-testid="alone-check-stay">{ALONE_COPY.stay}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
