/**
 * @file RidePosted.tsx
 * @description P1855: where the confirmation's ride card was, once the ride is posted: it says so and links to the chat.
 */
import { useLanguage } from '@/i18n/use-language';
import { useEffect, useRef } from 'react';
import { Check } from 'lucide-react';
import { RIDE_POSTED } from './ride-offer';
import { useOpenEventChat } from './use-open-event-chat';

export function RidePosted({ eventId, justNow, className }: {
  eventId: string;
  /** Posted on this page a moment ago: the pressed button is gone, so the keyboard and a screen reader continue here. */
  justNow: boolean;
  className?: string;
}) {
  useLanguage();
  const open = useOpenEventChat(eventId);
  const line = useRef<HTMLParagraphElement>(null);
  useEffect(() => { if (justNow) line.current?.focus({ preventScroll: true }); }, [justNow]);
  return (
    <p ref={line} tabIndex={-1} className={`text-center text-sm text-foreground outline-none ${className ?? ''}`} data-testid="ride-posted">
      <Check className="mr-1 inline h-4 w-4 text-green-600" aria-hidden="true" />
      {RIDE_POSTED.before}
      <button
        type="button"
        onClick={() => void open()}
        className="relative whitespace-nowrap font-medium underline underline-offset-4 after:absolute after:-inset-x-2 after:-inset-y-3 after:content-[''] hover:text-muted-foreground"
      >
        {RIDE_POSTED.link}
      </button>
    </p>
  );
}
