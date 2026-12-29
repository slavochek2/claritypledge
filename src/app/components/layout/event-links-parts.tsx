/**
 * @file event-links-parts.tsx
 * @description The links menu's panel body (the three tabs) and a row's text, identical in the desktop dropdown
 * (event-links-menu.tsx) and the phone sheet (event-links-sheet.tsx). Split out by P1587 so the sheet can load
 * after the app opens; the P1323 rule that the body is the same at every breakpoint lives here, once.
 */
import { useLanguage } from '@/i18n/use-language';
import { useRef } from 'react';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { cn } from '@/lib/utils';
import type { LinksMenuEntry } from '@/app/data/event-links';
import { TABS } from './event-links-classes';


/**
 * The panel body — IDENTICAL at every breakpoint, which is the P1323 contract. Only the
 * chrome around it differs (sheet below `lg`, anchored dropdown at `lg` and up).
 *
 * `renderEntry` is injected because the two chromes wrap a row differently: the sheet uses
 * a plain button carrying ANSWER_BUTTON_CLASS, the dropdown uses the nav's own menu-item
 * treatment so it reads as part of the nav. The GROUPING and the tab state live here once.
 */
export function LinksMenuTabs({
  entries,
  renderEntry,
}: {
  entries: LinksMenuEntry[];
  renderEntry: (entry: LinksMenuEntry, key: string) => React.ReactNode;
}) {
  useLanguage();
  const rootRef = useRef<HTMLDivElement>(null);
  return (
    <Tabs
      ref={rootRef}
      defaultValue="tools"
      className="w-full"
      // Start every tab at its TOP. The sheet's list scrolls, and the scroll position belongs to
      // the scroll container, not to a tab — so switching from a scrolled Letters tab left Points
      // scrolled too. Measured at 667x375 landscape (adversarial review, Gemini 3.8): after
      // Letters scrolled to the bottom, Points opened at scrollTop 183 with `cmp7` 38px above
      // the pinned switch, reading as a missing entry.
      onValueChange={() => rootRef.current?.closest('nav')?.scrollTo({ top: 0 })}
    >
      {/* STICKY, measured necessary: at 320x568 the Letters tab is taller than the sheet, and
          with the switch inside the scroll container, scrolling down to the ninth letter
          scrolled Points / Letters / Tools off the top — changing tabs meant scrolling back
          up first. Pinned under the title, the switch is reachable from any scroll position.
          `bg-background` on the wrapper, not just the pill, so rows passing underneath do not
          show through the pill's rounded corners and its padding. */}
      <div className="sticky top-0 z-10 bg-background pb-2">
        {/* h-12 list / h-10 triggers: the primitive's default (h-9 list, ~28px triggers) measured
            about 32px tall on a phone — under the 40px touch target — in independent visual QA.
            This switch is tapped standing, one-handed, mid-event; it gets a real target. */}
        <TabsList className="grid h-12 w-full grid-cols-3" data-testid="event-links-tabs">
          {TABS.map(t => (
            <TabsTrigger key={t.value} value={t.value} className="h-10" data-testid={`event-links-tab-${t.value}`}>
              {t.label}
            </TabsTrigger>
          ))}
        </TabsList>
      </div>
      {TABS.map(t => (
        <TabsContent
          key={t.value}
          value={t.value}
          // mt-0: the pinned switch's wrapper already carries the gap (pb-2). The primitive's own
          // mt-2 doubled it — visible as a loose band between the switch and the first row.
          className="mt-0 flex flex-col gap-2"
          data-testid={`event-links-panel-${t.value}`}
        >
          {entries
            .filter(e => e.group === t.value)
            .map((entry, i) => renderEntry(entry, `${entry.group}-${entry.label}-${i}`))}
        </TabsContent>
      ))}
    </Tabs>
  );
}

/**
 * A row's visible text. The `stN` hint trails the label at reduced weight — the codes are
 * internal taxonomy and may not LEAD (decisions.md: "do not surface them as primary labels
 * on outward-facing surfaces"), but they are what the founder says out loud in a room, so
 * dropping them entirely would make the menu unspeakable.
 *
 * `truncate` on the label, not on the row: at 320x568 a label is cut around 24-28
 * characters and the hint is what gets lost first if the row truncates as a whole. Keeping
 * the hint outside the truncating span means the code survives and the words give way,
 * which is the right way round for someone being told "tap st5".
 */
export function EntryText({ entry, wrap = false }: { entry: LinksMenuEntry; wrap?: boolean }) {
  return (
    <>
      {/* min-w-0 lets the label shrink inside a flex row; without it neither truncation nor
          wrapping engages and a long label pushes the code out of the panel instead.

          `wrap` is for the PHONE SHEET. Measured at 320x568: four of the nine approved letter
          labels truncated to "Agreement is not underst…" / "Grading your own underst…" —
          cutting exactly the words that carry the meaning, on a list whose words ARE the
          content. The sheet's rows are `min-h-11 py-4`, so they grow to two lines safely.
          The desktop dropdown keeps `truncate` as a guard only: at w-80 every approved
          label measured whole. */}
      <span className={cn('min-w-0', wrap ? 'break-words leading-snug' : 'truncate')}>{entry.label}</span>
      {/* The {' '} is for ASSISTIVE TECH, not layout (whitespace between flex items is not
          rendered). Without it the text is "Agreement is not understandingst6" — the gap was a
          CSS margin only. Chrome's accessibility tree happened to insert a space; an accessible-name
          computation on the DOM did not (adversarial review, Codex Sol). */}
      {entry.hint && <>{' '}<span className="ml-2 shrink-0 text-xs font-normal opacity-60">{entry.hint}</span></>}
    </>
  );
}
