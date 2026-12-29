/**
 * @file MeetingReadyCard.tsx
 * @description P1748 §3, P1820 §4: "Your meeting's ready", as Google Meet shows it, to the host in every call of their
 * meeting. A floating card at the bottom left above the controls on a computer, in the flow above them on a phone.
 * Closing it hides it until the call ends; the link stays valid. It closes by itself when a second person comes in, and its
 * Add others is blue-bordered (P1857 D110).
 */
import { useLanguage } from '@/i18n/use-language';
import { t } from '@lingui/core/macro';
import { useEffect, useState } from 'react';
import { ShieldCheck, UserPlus, X } from 'lucide-react';
import { useRoomCall } from '@/app/contexts/call-context';
import { Button } from '@/components/ui/button';
import { useAuth } from '@/auth';
import { cn } from '@/lib/utils';
import { FOCUS_RING, HOVER } from '../chat-kit';
import { AddPeopleDialog } from './AddPeopleDialog';
import { MeetingLinkRow } from './MeetingLinkRow';
import { MEETING_COPY, joinedAsText } from './meeting-copy';
import { closeOnceMet, dismissMeetingReady, useMeetingReady } from './meeting-ready-store';
import { useMeetingInfo } from './use-meeting-info';

/** `hideOnPhone`: P1825 §3, the host's "wants to join" popup takes the card's place in the flow on a phone.
 *  `aside`: P1857 D82, a phone's sheet is open or a round runs on it: the pictures stay in view above it. The card is back after it. */
export function MeetingReadyCard({ conversationId, hideOnPhone = false, aside = false }: { conversationId: string; hideOnPhone?: boolean; aside?: boolean }) {
  useLanguage();
  const shown = useMeetingReady(conversationId);
  const { info } = useMeetingInfo(shown ? conversationId : null);
  const email = useAuth().session?.user.email ?? null;
  const [adding, setAdding] = useState(false);
  const inCompany = (useRoomCall()?.call.tiles?.length ?? 0) > 1;
  // Not under the hands of a host who is adding someone: it closes once that is done.
  useEffect(() => { if (inCompany && !adding) closeOnceMet(conversationId); }, [inCompany, adding, conversationId]);
  if (!shown || !info?.isHost) return null;
  return (
    <div
      className={cn('mx-auto w-full max-w-md px-2 text-left sm:absolute sm:bottom-full sm:left-4 sm:z-30 sm:mx-0 sm:mb-3 sm:w-[360px] sm:px-0', hideOnPhone && 'max-sm:hidden', aside && 'hidden')}
      data-testid="meeting-ready-card"
    >
      <div className="relative rounded-xl bg-background p-5 text-foreground shadow-lg">
        <button type="button" aria-label={t`Close`} onClick={() => dismissMeetingReady(conversationId)} className={cn('absolute right-2 top-2 flex h-10 w-10 items-center justify-center rounded-full', HOVER, FOCUS_RING)}>
          <X className="h-5 w-5" aria-hidden="true" />
        </button>
        <p className="pr-10 text-lg">{MEETING_COPY.readyTitle}</p>
        <Button type="button" variant="outline" onClick={() => setAdding(true)} className="mt-4 min-h-10 rounded-full px-5">
          <UserPlus aria-hidden="true" />
          {MEETING_COPY.addOthers}
        </Button>
        <p className="mt-3 text-sm text-muted-foreground">{MEETING_COPY.readyShare}</p>
        {info.code && <div className="mt-2"><MeetingLinkRow code={info.code} /></div>}
        <p className="mt-3 flex items-start gap-2 text-xs text-muted-foreground">
          <ShieldCheck className="mt-px h-4 w-4 shrink-0 text-blue-700" aria-hidden="true" />
          {MEETING_COPY.readyLine}
        </p>
        {email && <p className="mt-3 text-xs text-muted-foreground">{joinedAsText(email)}</p>}
      </div>
      {adding && <AddPeopleDialog conversationId={conversationId} onClose={() => setAdding(false)} />}
    </div>
  );
}
