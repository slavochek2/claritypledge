/**
 * @file AloneCheckDialog.tsx
 * @description P1787 Solution 6: "Are you still there?" with Stay and a 60-second countdown, for a person alone in an
 * online event meeting (alone-check-model.ts holds the timing). Rendered by whichever call screen holds the call: the
 * app-wide call provider, or the meeting room's own call.
 */
import { plural, t } from '@lingui/core/macro';
import { Trans } from '@lingui/react/macro';
import { useLanguage } from '@/i18n/use-language';
import { useCallback } from 'react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import type { UseCall } from '@/lib/calls/use-call';
import { stillHere } from '@/app/data/chat-calls';
import { useAloneCheck } from './alone-check-model';
import { useMeetingChat } from '@/app/contexts/use-meeting-chat';

export interface AloneCheckDialogProps {
  call: Pick<UseCall, 'status' | 'eventMeeting' | 'tiles'>;
  conversationId: string | null;
  onLeave: () => Promise<unknown>;
  /** P1825: the call's chat is a meeting (kind `circle`), so the check applies there too. Read from the chat list when not
   *  given (the app-wide provider); the event meeting room has no chat list and relies on `eventMeeting`. */
  meetingChat?: boolean;
  /** Tests stand in for the server write. */
  stillHereOverride?: (conversationId: string) => Promise<unknown>;
}

export function AloneCheckDialog({ call, conversationId, onLeave, meetingChat, stillHereOverride }: AloneCheckDialogProps) {
  useLanguage();
  const listed = useMeetingChat(conversationId);
  const tellServer = useCallback(async () => {
    if (!conversationId) return false;
    return (stillHereOverride ?? stillHere)(conversationId);
  }, [conversationId, stillHereOverride]);
  const { secondsLeft, stayFailed, stay } = useAloneCheck(call, tellServer, onLeave, meetingChat ?? listed);
  const seconds = secondsLeft ?? 0;
  return (
    <Dialog open={secondsLeft !== null} onOpenChange={(open) => { if (!open) stay(); }}>
      <DialogContent data-testid="alone-check" className="max-w-sm">
        <DialogHeader>
          <DialogTitle><Trans>Are you still there?</Trans></DialogTitle>
          <DialogDescription>
            {t`You have been alone in this meeting for 20 minutes. You will leave it in ${plural(seconds, { one: '# second', other: '# seconds' })}.`}
          </DialogDescription>
          {stayFailed && <p role="alert" className="text-sm text-destructive"><Trans>Could not reach the server. Press Stay again.</Trans></p>}
        </DialogHeader>
        <DialogFooter>
          <Button type="button" className="min-h-11 w-full" onClick={stay} data-testid="alone-check-stay"><Trans>Stay</Trans></Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
