/**
 * @file MeetingLinkDialog.tsx
 * @description P1748 §8, P1820 §5: the meeting link with Copy for every member; the host also gets Add people and Make a new link.
 */
import { useLanguage } from '@/i18n/use-language';
import { Trans } from '@lingui/react/macro';
import { t } from '@lingui/core/macro';
import { QRCodeSVG } from 'qrcode.react';
import { Skeleton } from '@/components/ui/skeleton';
import { useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { makeNewMeetingLink, meetingUrl } from '@/app/data/meeting-service';
import { AddPeopleDialog } from './AddPeopleDialog';
import { MeetingLinkRow } from './MeetingLinkRow';
import { GROUP_COPY } from '../group/group-copy';
import { MEETING_COPY } from './meeting-copy';
import { meetingInfoChanged, useMeetingInfo } from './use-meeting-info';

/** `code`/`isHost` may be passed when already known (just created); otherwise the dialog reads them. */
export function MeetingLinkDialog({ conversationId, code, isHost, onClose }: { conversationId: string; code?: string; isHost?: boolean; onClose: () => void }) {
  useLanguage();
  const known = code !== undefined && isHost !== undefined;
  const { info, failed } = useMeetingInfo(known ? null : conversationId);
  const [fresh, setFresh] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [renewing, setRenewing] = useState(false);
  const busy = useRef(false);
  const host = known ? isHost : info?.isHost ?? false;
  const link = fresh ?? (known ? code : info?.code ?? null);

  if (adding) return <AddPeopleDialog conversationId={conversationId} onClose={() => setAdding(false)} />;

  const renew = async () => {
    if (busy.current) return;
    busy.current = true;
    setRenewing(true);
    setError(null);
    try {
      setFresh(await makeNewMeetingLink(conversationId));
      meetingInfoChanged(conversationId); // the ready card and other readers show the new link
    } catch {
      setError(t`Couldn't make a new link. Please try again.`);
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
          <DialogTitle>{GROUP_COPY.inviteLink}</DialogTitle>
        </DialogHeader>
        {link ? (
          <>
            <MeetingLinkRow code={link} />
            <div className="flex justify-center rounded-lg bg-white p-3" data-testid="group-link-qr">
              <QRCodeSVG value={meetingUrl(link)} size={160} aria-label={t`QR code for the invite link`} role="img" />
            </div>
          </>
        ) : failed ? (
          <p className="text-sm text-muted-foreground"><Trans>Couldn&apos;t load the link.</Trans></p>
        ) : (
          <Skeleton className="h-10 w-full" data-testid="meeting-link-loading" />
        )}
        {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
        {host && (
          <div className="flex flex-col gap-2">
            <Button className="min-h-11 w-full" onClick={() => setAdding(true)}>{MEETING_COPY.addPeople}</Button>
            <Button variant="outline" className="min-h-11 w-full" onClick={() => void renew()} disabled={renewing}>{MEETING_COPY.makeNewLink}</Button>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
