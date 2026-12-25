/**
 * @file ArchivedChats.tsx
 * @description P1929: the slim Archived row at the top of the chat list (WhatsApp's place and shape), and the archived
 * chats that open under it. While open the row is pinned until its last chat has scrolled past, so it can always be closed.
 */
import type { ReactNode } from 'react';
import { Archive, ChevronRight } from 'lucide-react';
import { cn } from '@/lib/utils';
import { FOCUS_RING, HOVER } from './chat-kit';

export function ArchivedChats({ count, open, onToggle, children }: { count: number; open: boolean; onToggle: () => void; children: ReactNode }) {
  return (
    <div className={cn(open && 'border-b')} data-testid="archived-chats">
      <button
        type="button"
        aria-label={`Archived (${count})`}
        aria-expanded={open}
        onClick={onToggle}
        className={cn('flex min-h-11 w-full items-center gap-3 bg-background px-3 text-left text-sm font-medium text-muted-foreground', open && 'sticky top-0 z-10 border-b', HOVER, FOCUS_RING, 'focus-visible:ring-inset')}
      >
        {/* The same box as a chat's avatar, so the icon and the word stand in the rows' own columns. */}
        <span className="flex w-12 shrink-0 justify-center" aria-hidden="true">
          <Archive className="h-5 w-5" />
        </span>
        <span className="min-w-0 flex-1 truncate">Archived</span>
        <span className="flex shrink-0 items-center gap-1.5 text-xs">
          {count}
          <span className="flex w-8 justify-center">
            <ChevronRight className={cn('h-4 w-4 transition-transform', open && 'rotate-90')} aria-hidden="true" />
          </span>
        </span>
      </button>
      {/* Half strength: a row's hover is the full grey and has to show on it. */}
      {open && <ul aria-label="Archived chats" className="bg-muted/50">{children}</ul>}
    </div>
  );
}
