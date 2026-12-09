/**
 * @file MeetingLinkDialog.tsx
 * @description P1748 §1/§8: the meeting link with Copy for every member; the host also gets Invite by email and Make a new link.
 */
import { Skeleton } from '@/components/ui/skeleton';
import { useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { makeNewMeetingLink } from '@/app/data/meeting-service';
import { InviteByEmailDialog } from './InviteByEmailDialog';
import { MeetingLinkRow } from './MeetingLinkRow';
import { MEETING_COPY } from './meeting-copy';
import { meetingInfoChanged, useMeetingInfo } from './use-meeting-info';

/** `code`/`isHost` may be passed when already known (just created); otherwise the dialog reads them. */
export function MeetingLinkDialog({ conversationId, code, isHost, onClose }: { conversationId: string; code?: string; isHost?: boolean; onClose: () => void }) {
  const known = code !== undefined && isHost !== undefined;
  const { info, failed } = useMeetingInfo(known ? null : conversationId);
  const [fresh, setFresh] = useState<string | null>(null);
  const [inviting, setInviting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [renewing, setRenewing] = useState(false);
  const busy = useRef(false);
  const host = known ? isHost : info?.isHost ?? false;
  const link = fresh ?? (known ? code : info?.code ?? null);

  if (inviting) return <InviteByEmailDialog conversationId={conversationId} onClose={() => setInviting(false)} />;

  const renew = async () => {
    if (busy.current) return;
    busy.current = true;
    setRenewing(true);
    setError(null);
    try {
      setFresh(await makeNewMeetingLink(conversationId));
      meetingInfoChanged(conversationId); // the ready card and other readers show the new link
    } catch {
      setError("Couldn't make a new link. Please try again.");
    } finally {
      busy.current = false;
      setRenewing(false);
    }
  };

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      {/* The grid's one column must be allowed to shrink, or the unbroken URL widens the dialog past a phone's edge. */}
      <DialogContent className="w-[calc(100vw-2rem)] grid-cols-[minmax(0,1fr)] rounded-lg sm:max-w-sm">
        <DialogHeader className="text-left">
          <DialogTitle>{MEETING_COPY.linkTitle}</DialogTitle>
        </DialogHeader>
        {link ? (
          <MeetingLinkRow code={link} />
        ) : failed ? (
          <p className="text-sm text-muted-foreground">Couldn&apos;t load the link.</p>
        ) : (
          <Skeleton className="h-10 w-full" data-testid="meeting-link-loading" />
        )}
        {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
        {host && (
          <div className="flex flex-col gap-2">
            <Button className="min-h-11 w-full" onClick={() => setInviting(true)}>{MEETING_COPY.inviteByEmail}</Button>
            <Button variant="outline" className="min-h-11 w-full" onClick={() => void renew()} disabled={renewing}>{MEETING_COPY.makeNewLink}</Button>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
