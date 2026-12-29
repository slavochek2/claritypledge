/**
 * @file SharedUnderstandingInfo.tsx
 * @description P1783: the ⓘ next to "Shared understanding". It says why the shared number is the
 * lower one: the short answer first, the longer text on "Why?" (which turns into "Less"). Closing
 * and opening again starts from the short answer. Radix closes it on Escape, a tap outside or the
 * ⓘ again, returns focus to the ⓘ, and flips it to the side with more room; it scrolls inside
 * itself when the longer text does not fit.
 */
import { useLanguage } from '@/i18n/use-language';
import { useState } from 'react';
import { Info } from 'lucide-react';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { LISTENING_GAME_UI } from './call-listening-copy';

export function SharedUnderstandingInfo() {
  useLanguage();
  const [open, setOpen] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const onOpenChange = (next: boolean) => {
    setOpen(next);
    if (!next) setExpanded(false);
  };
  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      <PopoverTrigger
        aria-label={LISTENING_GAME_UI.sharedInfoLabel}
        data-testid="shared-understanding-info"
        className="-my-2 inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-blue-700 hover:bg-blue-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
      >
        <Info className="h-4 w-4" aria-hidden="true" />
      </PopoverTrigger>
      <PopoverContent
        collisionPadding={8}
        className="w-[min(18rem,calc(100vw-1rem))] max-h-[var(--radix-popover-content-available-height)] space-y-2 overflow-y-auto text-sm"
        data-testid="shared-understanding-info-sheet"
      >
        <p>{LISTENING_GAME_UI.sharedInfoShort}</p>
        {expanded && (
          <div data-testid="shared-understanding-info-long" className="space-y-2 text-muted-foreground">
            {LISTENING_GAME_UI.sharedInfoLong.map((line) => <p key={line}>{line}</p>)}
          </div>
        )}
        <button
          type="button"
          aria-expanded={expanded}
          onClick={() => setExpanded((v) => !v)}
          data-testid="shared-understanding-info-toggle"
          className="min-h-10 min-w-10 px-1 font-medium text-blue-700 hover:underline"
        >
          {expanded ? LISTENING_GAME_UI.sharedInfoLess : LISTENING_GAME_UI.sharedInfoMore}
        </button>
      </PopoverContent>
    </Popover>
  );
}
