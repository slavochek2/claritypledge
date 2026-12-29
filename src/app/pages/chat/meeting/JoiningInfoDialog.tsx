/**
 * @file JoiningInfoDialog.tsx
 * @description P1820 §2: after "Create a meeting for later", only the joining information and its link, as Google
 * Meet shows it. No invite, no new link, no call (those live in the meeting chat's Meeting link).
 * P1852 D4: after "Schedule in calendar", the same screen with the calendars above the link. `name` is what the host typed
 * (P1947), for the calendar entry; this screen itself does not show it.
 */
import { useLanguage } from '@/i18n/use-language';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { MeetingCalendarLinks } from './MeetingCalendarLinks';
import { MeetingLinkRow } from './MeetingLinkRow';
import { MEETING_COPY } from './meeting-copy';

export function JoiningInfoDialog({ code, name, calendars, onClose, onClosed }: { code: string; name: string; calendars: boolean; onClose: () => void; onClosed: () => void }) {
  useLanguage();
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      {/* The grid's one column must be allowed to shrink, or the unbroken URL widens the dialog past a phone's edge. */}
      <DialogContent className="w-[calc(100vw-2rem)] grid-cols-[minmax(0,1fr)] rounded-xl sm:max-w-md" data-testid="meeting-joining-info" onCloseAutoFocus={(e) => { e.preventDefault(); onClosed(); }}>
        <DialogHeader className="text-left">
          <DialogTitle className="pr-6 text-xl font-normal">{calendars ? MEETING_COPY.schedule : MEETING_COPY.laterTitle}</DialogTitle>
          <DialogDescription className="text-[15px] leading-relaxed">{calendars ? MEETING_COPY.scheduleLine : MEETING_COPY.laterLine}</DialogDescription>
        </DialogHeader>
        {calendars && <MeetingCalendarLinks code={code} name={name} />}
        <MeetingLinkRow code={code} />
      </DialogContent>
    </Dialog>
  );
}
