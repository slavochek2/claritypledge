/**
 * @file JoiningInfoDialog.tsx
 * @description P1820 §2: after "Create a meeting for later", only the joining information and its link, as Google
 * Meet shows it. No invite, no new link, no call (those live in the meeting chat's Meeting link).
 */
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { MeetingLinkRow } from './MeetingLinkRow';
import { MEETING_COPY } from './meeting-copy';

export function JoiningInfoDialog({ code, onClose }: { code: string; onClose: () => void }) {
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      {/* The grid's one column must be allowed to shrink, or the unbroken URL widens the dialog past a phone's edge. */}
      <DialogContent className="w-[calc(100vw-2rem)] grid-cols-[minmax(0,1fr)] rounded-xl sm:max-w-md" data-testid="meeting-joining-info">
        <DialogHeader className="text-left">
          <DialogTitle className="text-xl font-normal">{MEETING_COPY.laterTitle}</DialogTitle>
          <DialogDescription className="text-[15px] leading-relaxed">{MEETING_COPY.laterLine}</DialogDescription>
        </DialogHeader>
        <MeetingLinkRow code={code} />
      </DialogContent>
    </Dialog>
  );
}
