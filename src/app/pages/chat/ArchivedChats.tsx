/**
 * @file ArchivedChats.tsx
 * @description P1929: the slim Archived row at the top of the Inbox (WhatsApp's place and shape), and the Archived page it
 * opens: every archived chat under a Back arrow, in the place of the whole list. There is no setting: a chat stays archived
 * when new messages arrive, and the page says so. Only set_chat_state changes the flag: for Archive and Unarchive, and when the
 * person joins a call in the chat (P1964, contexts/archived-chat-returns.tsx).
 */
import { useLanguage } from '@/i18n/use-language';
import { Trans } from '@lingui/react/macro';
import { t } from '@lingui/core/macro';
import { useEffect, useRef, type MouseEvent, type ReactNode, type Ref } from 'react';
import { Archive, ArrowLeft, ChevronRight } from 'lucide-react';
import { cn } from '@/lib/utils';
import { FOCUS_RING, HOVER } from './chat-kit';

export interface PressPoint {
  x: number;
  y: number;
}

export function ArchivedRow({ ref, count, onOpen }: { ref?: Ref<HTMLButtonElement>; count: number; onOpen: (at: PressPoint) => void }) {
  useLanguage();
  return (
    <button
      ref={ref}
      type="button"
      aria-label={t`Archived (${count})`}
      onClick={(e) => onOpen({ x: e.clientX, y: e.clientY })}
      className={cn('flex min-h-11 w-full items-center gap-3 bg-background px-3 text-left text-sm font-medium text-muted-foreground', HOVER, FOCUS_RING, 'focus-visible:ring-inset')}
    >
      {/* The same box as a chat's avatar, so the icon and the word stand in the rows' own columns. */}
      <span className="flex w-12 shrink-0 justify-center" aria-hidden="true">
        <Archive className="h-5 w-5" />
      </span>
      <span className="min-w-0 flex-1 truncate"><Trans>Archived</Trans></span>
      <span className="flex shrink-0 items-center gap-1.5 text-xs">
        {count}
        <span className="flex w-8 justify-center">
          <ChevronRight className="h-4 w-4" aria-hidden="true" />
        </span>
      </span>
    </button>
  );
}

/** A double press on the row ends on the page that took its place: its second press, in the same spot, must not open the chat that now stands there. */
const SECOND_PRESS_MS = 400;
const SECOND_PRESS_PX = 24;

/** `pressedAt`: where the row was pressed to open it; null when it was opened by its address. `children`: the archived chats' rows, or what stands in for them while they load. */
export function ArchivedPage({ pressedAt, onBack, ready, empty, children }: { pressedAt: PressPoint | null; onBack: () => void; ready: boolean; empty: boolean; children: ReactNode }) {
  useLanguage();
  const backButton = useRef<HTMLButtonElement>(null);
  const arrived = useRef<number | null>(null);
  const from = useRef(pressedAt);
  useEffect(() => {
    if (!from.current) return;
    arrived.current = performance.now();
    // The row that was pressed is gone with the list: the keyboard goes on from here.
    backButton.current?.focus({ preventScroll: true });
  }, []);
  const dropSecondPress = (e: MouseEvent) => {
    // detail 0: the keyboard or a screen reader, never the second half of a double press
    if (e.detail === 0 || !from.current || arrived.current === null || performance.now() - arrived.current > SECOND_PRESS_MS) return;
    if (Math.hypot(e.clientX - from.current.x, e.clientY - from.current.y) > SECOND_PRESS_PX) return;
    e.preventDefault();
    e.stopPropagation();
  };
  return (
    <section aria-label={t`Archived`} onClickCapture={dropSecondPress} className="flex h-full min-h-0 min-w-0 flex-1 flex-col" data-testid="archived-page">
      <header className="flex min-h-14 shrink-0 items-center gap-1 border-b bg-background px-2">
        <button ref={backButton} type="button" onClick={onBack} aria-label={t`Back to chats`} className={cn('flex h-11 w-11 shrink-0 items-center justify-center rounded-lg text-foreground', HOVER, FOCUS_RING)}>
          <ArrowLeft className="h-5 w-5" aria-hidden="true" />
        </button>
        <h1 className="min-w-0 truncate text-base font-semibold text-foreground"><Trans>Archived</Trans></h1>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto" data-testid="archived-scroll">
        {ready && !empty && <p className="border-b px-6 py-3 text-center text-xs text-muted-foreground"><Trans>These chats stay archived when new messages arrive.</Trans></p>}
        {ready && empty ? <p className="px-6 py-10 text-center text-sm text-muted-foreground"><Trans>No archived chats.</Trans></p> : children}
      </div>
    </section>
  );
}
