/**
 * @file MeetingReadyCard.tsx
 * @description P1748 §3: "Your meeting's ready", inside the call of a meeting the viewer hosts. Closing hides it; the link stays valid.
 * Mounted in the call screen's notices slot, above the controls, so it never covers them or a round.
 */
import { useState } from 'react';
import { X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { FOCUS_RING, HOVER } from '../chat-kit';
import { InviteByEmailDialog } from './InviteByEmailDialog';
import { MeetingLinkRow } from './MeetingLinkRow';
import { MEETING_COPY } from './meeting-copy';
import { dismissMeetingReady, useMeetingReady } from './meeting-ready-store';
import { useMeetingInfo } from './use-meeting-info';

export function MeetingReadyCard({ conversationId }: { conversationId: string }) {
  const shown = useMeetingReady(conversationId);
  const { info } = useMeetingInfo(shown ? conversationId : null);
  const [inviting, setInviting] = useState(false);
  if (!shown || !info?.isHost) return null;
  return (
    <div className="mx-auto w-full max-w-md px-2 text-left" data-testid="meeting-ready-card">
      <div className="relative rounded-xl bg-background p-3 pr-12 text-foreground shadow-lg">
        <button type="button" aria-label="Close" onClick={() => dismissMeetingReady(conversationId)} className={cn('absolute right-1 top-1 flex h-10 w-10 items-center justify-center rounded-full', HOVER, FOCUS_RING)}>
          <X className="h-4 w-4" aria-hidden="true" />
        </button>
        <p className="text-sm font-semibold">{MEETING_COPY.readyTitle}</p>
        <Button className="mt-2 min-h-10 w-full" onClick={() => setInviting(true)}>{MEETING_COPY.inviteByEmail}</Button>
        {info.code && <div className="mt-2"><MeetingLinkRow code={info.code} /></div>}
        <p className="mt-2 text-xs text-muted-foreground">{MEETING_COPY.readyLine}</p>
      </div>
      {inviting && <InviteByEmailDialog conversationId={conversationId} onClose={() => setInviting(false)} />}
    </div>
  );
}
