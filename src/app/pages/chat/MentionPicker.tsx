/**
 * @file MentionPicker.tsx
 * @description P1520: the @ list above the composer. Pure display: the composer owns the query, the active
 * row and what picking does.
 */
import { useLanguage } from '@/i18n/use-language';
import { t } from '@lingui/core/macro';
import { useEffect, useRef } from 'react';
import { Skeleton } from '@/components/ui/skeleton';
import { cn } from '@/lib/utils';
import { HOVER } from './chat-kit';
import type { MentionPickerState } from './use-mention-picker';

export function MentionPicker({ picker }: { picker: MentionPickerState }) {
  useLanguage();
  const { listId, options, active, pick: onPick, open, loading } = picker;
  // A long list scrolls inside itself; the row the arrow keys are on stays in view.
  const list = useRef<HTMLUListElement>(null);
  useEffect(() => {
    list.current?.children[active]?.scrollIntoView?.({ block: 'nearest' });
  }, [active]);
  if (loading) {
    return (
      <div className="absolute inset-x-2 bottom-full z-20 mx-auto max-w-3xl lg:inset-x-3">
        <div role="status" aria-label={t`Loading people`} className="mb-1 flex min-h-11 items-center gap-2.5 rounded-xl border bg-background px-3 shadow-lg" data-testid="mention-loading">
          <Skeleton className="h-6 w-6 rounded-full" />
          <Skeleton className="h-4 w-40" />
        </div>
      </div>
    );
  }
  if (!open) return null;
  return (
    <div className="absolute inset-x-2 bottom-full z-20 mx-auto max-w-3xl lg:inset-x-3">
      <ul ref={list} id={listId} role="listbox" aria-label={t`Mention`} className="mb-1 max-h-[min(15rem,40dvh)] overflow-y-auto overscroll-contain rounded-xl border bg-background py-1 shadow-lg" data-testid="mention-picker">
        {options.map((o, i) => (
          <li
            key={o.id}
            id={`${listId}-${o.id}`}
            role="option"
            aria-selected={i === active}
            tabIndex={-1}
            onPointerDown={(e) => e.preventDefault()}
            onClick={() => onPick(o)}
            onKeyDown={(e) => e.key === 'Enter' && onPick(o)}
            className={cn('flex min-h-11 cursor-pointer items-center gap-2.5 px-3 py-1.5', i === active ? 'bg-accent' : HOVER)}
          >
            {o.mark}
            <span className="min-w-0 truncate text-sm">
              <span className="font-semibold text-foreground">{o.label}</span>
              {o.detail && <span className="text-muted-foreground"> · {o.detail}</span>}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}
