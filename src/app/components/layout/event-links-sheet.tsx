/**
 * @file event-links-sheet.tsx
 * @description The links menu's phone sheet (below `lg`): the drawer with the three tabs. Its own file since P1587,
 * so vaul's drawer and the room's button styles load after the app opens instead of with it; event-links-menu.tsx
 * owns the open state and draws this (event-links-menu.tsx's file header has the design rules).
 *
 * The sheet entries take ANSWER_BUTTON_CLASS (the room's outlined treatment) for the featured row; the design-system
 * suite scans this file and event-links-menu.tsx for raw colours.
 */
import { useLanguage } from '@/i18n/use-language';
import { Trans } from '@lingui/react/macro';
import { t } from '@lingui/core/macro';
import { Drawer, DrawerContent, DrawerDescription, DrawerTitle } from '@/components/ui/drawer';
import { ANSWER_BUTTON_CLASS } from '@/app/components/agreements/meeting-principle-view';
import { cn } from '@/lib/utils';
import type { LinksMenuEntry } from '@/app/data/event-links';
import { EntryText, LinksMenuTabs } from './event-links-parts';
import { FEATURED_ENTRY_CLASS, SHEET_ENTRY_CLASS } from './event-links-classes';

export interface EventLinksSheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  eventSlug: string | null;
  entries: LinksMenuEntry[];
  go: (entry: LinksMenuEntry) => void;
}

export default function EventLinksSheet({ open, onOpenChange, eventSlug, entries, go }: EventLinksSheetProps) {
  useLanguage();
  return (
  <Drawer open={open} onOpenChange={onOpenChange}>
    {/* P1310: the sheet is bottom-anchored and `h-auto` (drawer.tsx), so it grows UPWARD
        with no cap — past the top of a short phone once the list is long enough.
        Measured at 320x568 with the 8th entry (Slides) added: the sheet ran to
        -83px, taking the "Links" title and cmp7 off-screen. The same page on prod,
        one entry shorter, clipped nothing — so this is a real ceiling that the
        entry list had simply not reached yet, not a pre-existing defect. Capping
        here rather than in drawer.tsx: this is the one sheet whose content is a
        list that grows, and every other Drawer caller keeps its current behaviour.
        The cap itself lives in index.css as `.event-links-sheet` — this file names
        no height token of its own, which the P1179 design-system suite asserts by
        scanning it, and a fix should meet that standard rather than relax it. */}
    <DrawerContent data-testid="event-links-menu" data-shape="sheet" className="event-links-sheet px-4 pb-6">
      {/* P1351: sr-only — a visible "Tools" title sat directly above the selected "Tools" tab (visual QA). */}
      <DrawerTitle className="sr-only"><Trans>Tools</Trans></DrawerTitle>
      {/* Keeps the space the visible title used to take, so the grab handle clears the tabs. */}
      <div aria-hidden="true" className="h-4 shrink-0" />
      <DrawerDescription className="sr-only">
        {eventSlug
          ? t`Destinations for this event. The list does not change during the event.`
          : t`Destinations for this session.`}
      </DrawerDescription>
      {/* The tabs and the entries scroll together; the title does not — so the heading
          that names the sheet stays on screen no matter how long a tab's list is. With
          the per-event group retired (P1323) the tallest case is a FIXED one: nine
          letters. That is what makes AC-3b testable rather than data-dependent. */}
      {/* Kept on ONE line deliberately: p1310-mobile-nav asserts the sheet's scroll
          container as source text with `<nav className="[^"]*overflow-y-auto`, which
          cannot span a line break. Wrapping these attributes fails a green test that is
          pinning real behaviour (P1310's viewport cap), not formatting. */}
      {/* min-h-0 flex-1: the list alone absorbs the fixed sheet height. Without it, a tab
          whose list is taller than the space (Letters) made EVERY item in the sheet's flex
          column shrink a little — drag handle included — so the title and switch rode up
          2–3px on that tab only. Measured: nothing scrolled; the list height changed. */}
      <nav className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto overscroll-contain" aria-label={eventSlug ? t`Event links` : t`Links`}>
        <LinksMenuTabs
          entries={entries}
          renderEntry={(entry, key) => (
            <button
              key={key}
              type="button"
              data-testid="event-links-entry"
              onClick={() => go(entry)}
              // Ordinary rows read like the desktop popover's: plain, neutral, 44px. Only the
              // featured action keeps the room's outlined treatment, as it does on desktop.
              className={cn(
                entry.featured
                  ? cn(ANSWER_BUTTON_CLASS, 'w-full rounded-md px-4 text-left flex items-center justify-between gap-2', FEATURED_ENTRY_CLASS)
                  : SHEET_ENTRY_CLASS,
              )}
            >
              <EntryText entry={entry} wrap />
            </button>
          )}
        />
      </nav>
    </DrawerContent>
  </Drawer>
  );
}
