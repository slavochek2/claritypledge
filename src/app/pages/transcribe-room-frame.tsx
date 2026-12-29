/**
 * @file transcribe-room-frame.tsx
 * @description /transcribe: ONE frame for the join, the room and the ended view (founder: Stop never navigates; the view changes in
 * place, so the container, its width, its top padding and the Back do not move). Also the compact "Session ended" banner that takes the
 * place of the controls, with its one action. Split out of transcribe-room-page.tsx (its size limit).
 */
import { useLanguage } from '@/i18n/use-language';
import { Trans } from '@lingui/react/macro';
import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import { CallBarPageSlot } from '@/app/components/calls/call-bar-slot';

/** The same box in every view: clears the old nav (or not, in the shell) the same way, 44px under the Back. */
export function RoomFrame({ children, testId, claim }: { children: ReactNode; testId: string; claim?: ReactNode }) {
  return (
    <div className="flex flex-col h-full min-h-0" data-testid={testId}>
      {claim}
      {/* P1863: the call bar (and the recording upload notice) spans the page, outside the text column, and takes its height
          from the column, so the room keeps its bottom on screen. While something shows here this box clears the nav and the
          column keeps only its 1rem (index.css, data-room-bar); with nothing here it has no height and the column clears the
          nav itself, so the room does not move. The 8px gap goes with the call bar (P1711 review round 11, visual QA). */}
      <div
        data-room-bar
        className="shrink-0 has-[[data-testid=call-bar]]:mb-2 has-[[data-testid=call-bar-slot]:not(:empty)]:pt-[calc(4rem+env(safe-area-inset-top))] lg:has-[[data-testid=call-bar-slot]:not(:empty)]:pt-[calc(5rem+env(safe-area-inset-top))]"
      >
        <CallBarPageSlot />
      </div>
      <div
        data-clears-nav="1"
        className="max-w-2xl mx-auto px-4 pb-[calc(5rem+env(safe-area-inset-bottom))] lg:pb-4 pt-[calc(4rem+env(safe-area-inset-top)+1rem)] lg:pt-[calc(5rem+env(safe-area-inset-top)+1rem)] flex flex-col flex-1 min-h-0 w-full"
      >
        {children}
      </div>
    </div>
  );
}

/**
 * [FOUNDER DECISION: copy, proposed] The compact banner that replaces info / Pause / Stop once the session has ended.
 * "Session ended" and ONE action: the chat for a chat room, otherwise session history. Real links: they navigate only when tapped.
 */
export function EndedBanner({ conversationId }: { conversationId: string | null }) {
  useLanguage();
  const to = conversationId ? `/chats/c/${conversationId}` : '/sessions';
  return (
    <div className="flex min-w-0 items-center gap-2" data-testid="transcribe-ended-banner">
      <span className="truncate text-sm font-medium text-foreground"><Trans>Session ended</Trans></span>
      <Button asChild variant="secondary" className="min-h-11 shrink-0">
        <Link to={to}>{conversationId ? <Trans>Open chat</Trans> : <Trans>See your transcript</Trans>}</Link>
      </Button>
    </div>
  );
}
