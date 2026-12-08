/**
 * @file mock-chats.tsx
 * @description P1748 placement mockups: a phone-width copy of the Chats screen (header, folders, rows, bottom nav)
 * and the New message dialog's top rows. Copied in look from ChatList.tsx and new-message-rows.tsx; mock data only.
 * The header's buttons are passed in, because the header is the thing the options differ on.
 */
import type { ReactNode } from 'react';
import { CalendarDays, Home, LayoutGrid, MessageCircle, QrCode, Search, User, UserPlus, Video, X } from 'lucide-react';
import { cn } from '@/lib/utils';
import { FOCUS_RING, HOVER } from '@/app/pages/chat/chat-kit';
import { SECONDARY_PILL_COLOURS } from '@/app/components/canvas/canvas-pill-styles';

const ROWS = [
  { name: 'Example Partner', line: 'See you tomorrow', time: '14:02', tint: 'bg-emerald-600' },
  { name: 'Clarity Night group', line: 'Thanks everyone for today', time: '12:40', tint: 'bg-sky-600' },
  { name: 'Mirror', line: 'Clarify: what did they mean?', time: 'Mon', tint: 'bg-blue-600' },
  { name: 'Test Person', line: 'Voice message', time: 'Sun', tint: 'bg-rose-600' },
];

const NAV = [
  { label: 'Home', Icon: Home },
  { label: 'Chats', Icon: MessageCircle, active: true },
  { label: 'Events', Icon: CalendarDays },
  { label: 'Artifacts', Icon: LayoutGrid },
  { label: 'You', Icon: User },
];

/** A round header button, the same look as My code and + in ChatList.tsx. */
export function HeaderButton({ label, onClick, children }: { label: string; onClick?: () => void; children: ReactNode }) {
  return (
    <button type="button" aria-label={label} title={label} onClick={onClick} className={cn('flex h-11 w-11 shrink-0 items-center justify-center rounded-full border', SECONDARY_PILL_COLOURS, FOCUS_RING)}>
      {children}
    </button>
  );
}

export function ChatsScreen({ buttons, children }: { buttons: ReactNode; children?: ReactNode }) {
  return (
    <div className="relative flex h-full flex-col bg-background">
      <div className="flex items-center gap-2 px-3 pb-2 pt-3">
        <div className="flex min-h-11 min-w-0 flex-1 items-center gap-2 rounded-full bg-muted px-3 text-sm text-muted-foreground">
          <Search className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span className="truncate">Search, @handle</span>
        </div>
        {buttons}
      </div>
      <div className="flex gap-0.5 overflow-hidden border-b px-2 text-sm font-medium">
        {['Inbox', 'Unread', 'Partners', 'Channels'].map((t, i) => (
          <span key={t} className={cn('inline-flex min-h-11 shrink-0 items-center border-b-2 px-2.5', i === 0 ? 'border-blue-600 text-blue-700' : 'border-transparent text-muted-foreground')}>{t}</span>
        ))}
      </div>
      <ul className="min-h-0 flex-1 overflow-hidden">
        {ROWS.map((r) => (
          <li key={r.name} className="flex items-center gap-3 px-3 py-2.5">
            <span className={cn('flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-sm font-semibold text-white', r.tint)}>{r.name[0]}</span>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[15px] font-medium">{r.name}</span>
              <span className="block truncate text-sm text-muted-foreground">{r.line}</span>
            </span>
            <span className="self-start pt-1 text-xs text-muted-foreground">{r.time}</span>
          </li>
        ))}
      </ul>
      <nav className="flex border-t">
        {NAV.map(({ label, Icon, active }) => (
          <span key={label} className={cn('flex flex-1 flex-col items-center gap-1 py-2 text-xs', active ? 'font-semibold text-blue-700' : 'text-muted-foreground')}>
            <Icon className="h-5 w-5" aria-hidden="true" />
            {label}
          </span>
        ))}
      </nav>
      {children}
    </div>
  );
}

const DIALOG_ROW = cn('flex min-h-14 w-full items-center gap-3 px-4 text-left text-[15px] font-medium text-foreground', HOVER, FOCUS_RING);
const DIALOG_ICON = 'flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-muted text-foreground';

/** The New message dialog (top rows only), optionally with a "New meeting" row first. */
export function NewMessageDialog({ withMeetingRow, onMeeting, onClose }: { withMeetingRow: boolean; onMeeting?: () => void; onClose: () => void }) {
  return (
    <div className="absolute inset-0 z-20 flex flex-col bg-background">
      <div className="flex items-center gap-2 border-b px-2 py-2">
        <button type="button" aria-label="Close" onClick={onClose} className={cn('flex h-11 w-11 items-center justify-center rounded-full', HOVER, FOCUS_RING)}>
          <X className="h-5 w-5" aria-hidden="true" />
        </button>
        <p className="text-base font-semibold">New message</p>
      </div>
      <div className="mx-3 mt-3 flex min-h-11 items-center gap-2 rounded-full bg-muted px-3 text-sm text-muted-foreground">
        <Search className="h-4 w-4" aria-hidden="true" /> Name or @handle
      </div>
      <div className="pt-1">
        {withMeetingRow && (
          <button type="button" onClick={onMeeting} className={DIALOG_ROW}>
            <span className={cn(DIALOG_ICON, 'bg-blue-50 text-blue-700')}><Video className="h-4 w-4" aria-hidden="true" /></span>
            New meeting
          </button>
        )}
        <span className={DIALOG_ROW}><span className={DIALOG_ICON}><QrCode className="h-4 w-4" aria-hidden="true" /></span>My code</span>
        <span className={DIALOG_ROW}><span className={DIALOG_ICON}><UserPlus className="h-4 w-4" aria-hidden="true" /></span>Invite a Clarity Partner</span>
      </div>
      <p className="px-4 pt-4 text-xs font-medium uppercase tracking-wide text-muted-foreground">People</p>
    </div>
  );
}
