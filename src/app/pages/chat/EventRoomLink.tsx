/**
 * @file EventRoomLink.tsx
 * @description A way back to the event room from an event's chat: shown in the channel header and the thread header, on
 * desktop and phones (founder, solo test 2026-11-02). Nothing for any other kind of chat.
 */
import { useLanguage } from '@/i18n/use-language';
import { Trans } from '@lingui/react/macro';
import { t } from '@lingui/core/macro';
import { Link } from 'react-router-dom';
import { DoorOpen } from 'lucide-react';
import type { ChatSummary } from '@/app/data/chat-service';
import { cn } from '@/lib/utils';
import { FOCUS_RING, HOVER } from './chat-kit';

/** `iconOnPhone`: the label hides below 640 px (the channel header, which also holds Call and Transcribe). The thread header keeps it. */
export function EventRoomLink({ chat, iconOnPhone = false }: { chat: ChatSummary; iconOnPhone?: boolean }) {
  useLanguage();
  if (chat.kind !== 'event' || !chat.event) return null;
  return (
    <Link
      to={`/events/${chat.event.slug}/room`}
      data-testid="event-room-link"
      aria-label={t`Event room`}
      title={t`Event room`}
      className={cn('flex min-h-11 min-w-11 shrink-0 items-center justify-center gap-1.5 rounded-full px-3 text-sm font-medium text-blue-700', HOVER, FOCUS_RING)}
    >
      <DoorOpen className="h-4 w-4" aria-hidden="true" />
      {/* P1711: named for screen readers either way. */}
      <span className={iconOnPhone ? 'hidden sm:inline' : undefined}><Trans>Event room</Trans></span>
    </Link>
  );
}
