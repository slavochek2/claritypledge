/**
 * @file MeetingCalendarLinks.tsx
 * @description P1852 D4: opens a new event in the person's own calendar with this meeting's link filled in and no time.
 * They pick the time and the guests there, and the calendar sends the invitations. Same doors and labels as the events menu.
 */
import { useLanguage } from '@/i18n/use-language';
import { copyOf } from '@/i18n/copy';
import { t } from '@lingui/core/macro';
import { CalendarDays } from 'lucide-react';
import { useAuth } from '@/auth';
import { meetingUrl } from '@/app/data/meeting-service';
import { getGoogleCalendarUrl, getOffice365Url, getOutlookUrl } from '@/app/prototypes/events/utils';
import { cn } from '@/lib/utils';
import { FOCUS_RING, HOVER } from '../chat-kit';
import { calendarTitle } from './meeting-copy';

const CALENDARS = copyOf(() => ([
  { label: t`Google Calendar`, href: getGoogleCalendarUrl },
  { label: 'Outlook.com', href: getOutlookUrl },
  { label: t`Microsoft 365`, href: getOffice365Url },
] as const));

export function MeetingCalendarLinks({ code, name }: { code: string; name: string }) {
  useLanguage();
  const host = useAuth().user?.name ?? null;
  const url = meetingUrl(code);
  const event = { title: calendarTitle(host, name), description: url, location: url };
  return (
    <div className="-mx-2 flex flex-col">
      {CALENDARS.map(({ label, href }) => (
        <a key={label} href={href(event)} target="_blank" rel="noopener noreferrer" className={cn('flex min-h-12 items-center gap-4 rounded-lg px-2 text-[15px] font-medium text-foreground', HOVER, FOCUS_RING)}>
          <CalendarDays className="h-5 w-5 shrink-0 text-blue-700" aria-hidden="true" />
          {label}
        </a>
      ))}
    </div>
  );
}
