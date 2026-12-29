/**
 * @file event-links-menu.tsx
 * @description P1179: the room's "Links" button and the menu it opens.
 *
 * PLACEMENT: a sibling of the avatar in the nav's right-hand group, at every
 * width. Decided 2026-08-28 after a prototype pass at literal widths. The nav
 * centre slot was built and rejected — it is centred on the VIEWPORT rather
 * than on the gap, so at 320px the control drifts under the avatar (the
 * documented /terms collision, simple-navigation.tsx:392-402), and the fix used
 * there (hide below 375px) is forbidden: the whole point is that the control is
 * in the same place on every phone in the room.
 *
 * OPEN SHAPE — TWO shapes, by breakpoint (revised 2026-08-31, founder):
 *   - Below `lg`: a bottom SHEET. It gets tapped repeatedly by standing people
 *     holding a phone one-handed during a live event; the sheet puts every
 *     entry in thumb reach and a top-anchored dropdown is a stretch on a large
 *     phone. This is the case the control was designed for and it is unchanged.
 *   - At `lg` and above: an anchored DROPDOWN, the same primitive and the same
 *     `align`/`sideOffset` the nav's own "Use cases" group uses. Founder,
 *     verbatim: "on desktop it just like slides up ... it should be like we
 *     have the use cases you know at the top and then I click". A full-width
 *     panel rising from the bottom of a desktop viewport for five links reads
 *     as a phone control on a monitor, and there is no thumb-reach argument to
 *     pay for it there.
 *
 * The two triggers are ALREADY breakpoint-exclusive (the nav renders both
 * right-hand groups and hides one with CSS), so each one owns the shape that
 * belongs to its breakpoint. Nothing measures the viewport at runtime.
 *
 * CONTENT — P1323: three tabs, Points · Letters · Tools. One flat list became a
 * segmented panel when the contents outgrew it: six standing collections plus nine
 * letters plus three tools is 18 entries, and P1310 had already had to cap this sheet
 * after the 8th entry ran to -83px at 320x568. The tab names are the founder's own
 * ("instruments is a point collection... maybe we want to call it just points").
 *
 * The per-event "This event" group and its FIRST position (founder 2026-08-31:
 * "tonight should be the first link if the event has it") are RETIRED — see the
 * provider below for why, and note the panel is now a FIXED shape as a result.
 *
 * WHY Radix `Tabs` AND NOT THE PROTOTYPE'S MARKUP. `/tree/links-menu` is the approved
 * reference, and its segmented control is hand-rolled `role="tab"` buttons whose selected
 * state is an arbitrary Tailwind value carrying the brand navy as a RAW HEX LITERAL. That
 * cannot come here: p1179-design-system-reuse.test.ts scans THIS FILE as source text and
 * asserts it contains no raw hex, no arbitrary radius and no height token other than the
 * shared 44px.
 *
 * (The literal is deliberately not quoted in this comment. The scan reads raw source and
 * cannot tell a comment from a class name, so writing the value here — even to explain why
 * it is banned — fails the very check being described. Measured: it did.) `@/components/ui/tabs` renders the same
 * segmented look entirely in design tokens (`bg-muted` / `data-[state=active]:bg-background`)
 * and brings roving tabindex, arrow-key navigation and correct aria for free. The
 * prototype's RENDERING wins over this spec's rules, but a green design-system test that
 * predates both wins over a throwaway prototype page.
 *
 * DESIGN SYSTEM: this control introduces no colour, radius or height of its own.
 * The button and the sheet entries take ANSWER_BUTTON_CLASS — the room's
 * existing outlined-navy 44px treatment (meeting-terms-page.tsx:145, already
 * shared with /ready and /meet). The navy it carries is the brand navy,
 * deliberate and confirmed with the founder 2026-08-31 — this file names no
 * colour of its own, which the design-system suite asserts by scanning it. The dropdown uses the nav's own menu-item treatment for
 * the same reason: it must read as part of the nav, not as a second system.
 */

import { useLanguage } from '@/i18n/use-language';
import { Trans } from '@lingui/react/macro';
import { t } from '@lingui/core/macro';
import { useContext, useEffect, useMemo, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
  DropdownMenuItem,
} from '@/components/ui/dropdown-menu';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { LayoutGrid as ToolsIcon } from 'lucide-react';
import { useDeferredComponent } from '@/app/hooks/use-deferred-component';
import { EntryText } from './event-links-parts';
import { FEATURED_ENTRY_CLASS, TABS } from './event-links-classes';
import type { EventLinksSheetProps } from './event-links-sheet';
import { cn } from '@/lib/utils';
import { analytics } from '@/lib/mixpanel';
import { buildLinksMenu, eventSlugFromLocation, type LinksMenuEntry } from '@/app/data/event-links';
import { EventLinksContext, EventLinksOverrideContext, type TriggerOverride } from '@/app/components/layout/event-links-context';

/**
 * ONE instance of this provider owns the open state, the event fetch and the
 * entry list. The trigger below is mounted TWICE — once in each of the nav's two
 * right-hand groups (the `lg:hidden` mobile one and the `hidden lg:flex` desktop
 * one), because the nav renders both and hides one by breakpoint rather than
 * unmounting it.
 *
 * Splitting them is not a style preference. Mounting the whole menu twice gave
 * two INDEPENDENT instances: two `open` states, two `getEventBySlug` calls per
 * room load, and two identical `data-testid`s in the DOM at once. Caught by
 * e2e/p1179-links-menu.spec.ts, which failed on a strict-mode locator violation
 * before it could measure anything (2026-08-28).
 *
 * The dropdown variant renders its entries only while OPEN, and only the visible
 * trigger can be opened — so the two variants never put two entry lists in the
 * DOM at once, and the testid stays unique.
 */
/**
 * The trigger. Mount this wherever the avatar is; it renders null off-event.
 *
 * `variant` picks the open shape and MUST match the breakpoint of the group it
 * is mounted in — see the file header.
 */
export function EventLinksButton({
  variant = 'sheet',
  owner = 'nav',
  appearance,
}: {
  variant?: 'sheet' | 'dropdown';
  /**
   * P1512: lets the signed-in shell (sidebar row, phone sheet row) wear its own trigger skin while
   * opening THE SAME menu. Only the look and the dropdown's anchor change; the entries, the open
   * state and the testid are this component's own.
   */
  appearance?: EventLinksTriggerAppearance;
  /**
   * Which chrome this instance belongs to. The nav's instances stand down when a page has
   * ADOPTED the trigger; a page's instance renders only then. Exactly one is live at a
   * time, which is what keeps `data-testid="event-links-button"` unique in the DOM.
   */
  owner?: 'nav' | 'page';
}) {
  useLanguage();
  const ctx = useContext(EventLinksContext);
  if (!ctx) return null;
  if (ctx.override === 'decline') return null;
  if (owner === 'nav' && ctx.override === 'adopt') return null;
  if (owner === 'page' && ctx.override !== 'adopt') return null;

  /**
   * P1323: an ICON trigger, not the word "Links" in an outlined navy box. Founder, 2026-09-16:
   * "instead of writing links in the big thing, making it a small link icon — then everything
   * shrinks and it's nice." Measured before: in the full signed-in desktop header the boxed
   * trigger was 69x44 with a 2px near-black border and the largest type in the nav cluster —
   * 4px taller than the primary CTA beside it, competing with it for the eye (independent
   * visual QA). Mocked in the live header at 1280/375/320 before building.
   *
   * What is KEPT on purpose:
   *   - a 44x44 tap target (P1179 AC-2 asserts >= 44px at 320 and 375);
   *   - the word "Links" as the accessible name AND the visible tooltip, so a host can still
   *     say "tap Links" and a hover on desktop confirms it. The sr-only label is real text,
   *     which is also why existing assertions on the trigger's text still hold.
   * The known cost, stated rather than hidden: a chain icon can be read as "copy/share link".
   */
  /*
   * P1351 reverses the icon-only trigger above: attendees at Clarity Night #1 said the links
   * were "hard to find, not visible". The trigger is now a LABELED, OUTLINED button, "Tools".
   * Round 2 (founder: "why is it white button? should it be blue so it's visible?"): TINTED
   * blue — blue text, blue border, pale blue fill. Visible as a control at a glance, but never
   * the solid bg-blue-500 fill, which stays reserved for the page's one primary (P955). The width it needs comes from the removed
   * "Start a Clarity Session" header button. Still >= 44px tall (P1179 AC-2).
   */
  const triggerClass = appearance?.className ??
    'inline-flex h-11 shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-md border border-blue-300 bg-blue-50 px-3 text-sm font-semibold text-blue-700 shadow-sm transition-colors hover:bg-blue-100 dark:border-blue-700 dark:bg-blue-950 dark:text-blue-200 dark:hover:bg-blue-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring';
  const triggerContent = appearance?.content ?? (
    <>
      <ToolsIcon className="h-4 w-4" aria-hidden="true" />
      {/* P1945: on the narrowest phones a longer word would run into the logo; the icon stays, the word is still read out. */}
      <span className="[html:not([lang=en])_&]:max-[374px]:sr-only"><Trans>Tools</Trans></span>
    </>
  );

  if (variant === 'sheet') {
    return (
      <button
        type="button"
        data-testid="event-links-button"
        onClick={() => ctx.setOpen(true)}
        aria-haspopup="dialog"
        aria-expanded={ctx.open}
        title={t`Tools`}
        className={triggerClass}
      >
        {triggerContent}
      </button>
    );
  }

  return (
    <EventLinksDropdown
      ctx={ctx}
      triggerClass={triggerClass}
      triggerContent={triggerContent}
      side={appearance?.side}
      align={appearance?.align}
      tooltip={appearance?.tooltip}
    />
  );
}

/** P1512: a trigger skin for the signed-in shell. See `appearance` on EventLinksButton. */
export interface EventLinksTriggerAppearance {
  className: string;
  content: React.ReactNode;
  /** Dropdown only: which side of the trigger the panel opens on (default bottom). */
  side?: 'top' | 'right' | 'bottom' | 'left';
  /** Dropdown only: alignment along that side (default end). */
  align?: 'start' | 'center' | 'end';
  /** Dropdown only: show this as a Radix tooltip instead of the native title (needs a TooltipProvider above). */
  tooltip?: string;
}


/**
 * The DESKTOP panel body. Same three segments and the same rows as the sheet — but built from
 * `DropdownMenuItem`, not Radix `Tabs` and plain buttons. That split is deliberate and was
 * forced by two defects found in adversarial review (Gemini 3.8) and REPRODUCED in a real
 * browser at 1280px before this was written:
 *
 *   1. KEYBOARD: `DropdownMenuContent` is a WAI-ARIA menu. It swallows Tab (focus never
 *      leaves the menu container) and its arrow-key roving focus only visits
 *      `role="menuitem"` children. With Tabs + plain buttons inside, Tab, ArrowDown and
 *      ArrowRight all left focus stuck on the container — measured: zero `focusin` events
 *      across five key presses. No tab and no row was reachable by keyboard.
 *   2. CLOSE ON SELECT: a plain button does not run the menu's select handler, so opening a
 *      letter (new tab — no route change, so the close-on-navigate effect never fires) left
 *      the dropdown standing open behind it. Measured: dropdownStillOpen === true.
 *
 * Both were regressions: before P1323 the rows were `DropdownMenuItem`s. As menu items, arrow
 * keys walk the segments and then the rows, typeahead works, Enter selects, and a row CLOSES
 * the menu by default. A segment calls `preventDefault()` in `onSelect` so switching tabs
 * keeps the menu open.
 *
 * The phone SHEET keeps real Radix Tabs: a Drawer is a dialog, not a menu, so Tab moves
 * through it normally and tab semantics are the correct ones there. "The body is identical at
 * every breakpoint" is the VISUAL contract; the element roles follow the container.
 */
function LinksMenuDropdownBody({
  entries,
  go,
}: {
  entries: LinksMenuEntry[];
  go: (entry: LinksMenuEntry) => void;
}) {
  useLanguage();
  const [tab, setTab] = useState<(typeof TABS)[number]['value']>('tools');

  return (
    <>
      {/* role="group" + label: related menuitemradio items announced as one set of three
          (WAI-ARIA menu pattern; /finish code review). */}
      <div role="group" aria-label={t`Tools sections`} className="grid grid-cols-3 gap-1 rounded-lg bg-muted p-1" data-testid="event-links-tabs">
        {TABS.map(t => (
          <DropdownMenuItem
            key={t.value}
            data-testid={`event-links-tab-${t.value}`}
            data-active={tab === t.value}
            // "Choose one of three" inside a menu is a RADIO menu item — the role Radix's own
            // DropdownMenuRadioItem renders. A first version used plain menuitems with
            // aria-current, which announced three unrelated commands and no selected state
            // (adversarial review, Codex Sol). Radix spreads these after its default role, so
            // they take effect.
            role="menuitemradio"
            aria-checked={tab === t.value}
            // Keep the menu open: switching segments is navigation WITHIN the panel.
            onSelect={e => { e.preventDefault(); setTab(t.value); }}
            // The segments LOOK horizontal, so Left/Right must move between them — the menu's
            // own roving focus is vertical and only answers Up/Down. Measured before this: Right
            // Arrow left focus on Points. Up/Down still work, and continue into the rows.
            onKeyDown={e => {
              if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
              e.preventDefault();
              const i = TABS.findIndex(x => x.value === t.value);
              const next = TABS[(i + (e.key === 'ArrowRight' ? 1 : TABS.length - 1)) % TABS.length];
              if (!next) return;
              setTab(next.value);
              const el = e.currentTarget.parentElement?.querySelector<HTMLElement>(
                `[data-testid="event-links-tab-${next.value}"]`
              );
              el?.focus();
            }}
            className="justify-center rounded-md px-2 py-1 font-medium text-muted-foreground focus:bg-background/60 focus:text-foreground data-[active=true]:bg-background data-[active=true]:text-foreground data-[active=true]:shadow"
          >
            {t.label}
          </DropdownMenuItem>
        ))}
      </div>
      <div className="mt-2 flex flex-col" data-testid={`event-links-panel-${tab}`}>
        {entries
          .filter(e => e.group === tab)
          .map((entry, i) => (
            <DropdownMenuItem
              key={`${entry.group}-${entry.label}-${i}`}
              data-testid="event-links-entry"
              // Default onSelect behaviour closes the menu — which is the fix for defect 2.
              onSelect={() => go(entry)}
              className={cn('cursor-pointer justify-between', entry.featured && FEATURED_ENTRY_CLASS)}
            >
              <EntryText entry={entry} />
            </DropdownMenuItem>
          ))}
      </div>
    </>
  );
}

/**
 * The desktop shape. It owns its OWN open state deliberately: the provider's
 * `open` drives the bottom sheet, and reusing it here would mount the sheet
 * underneath the dropdown — the overlay would swallow the clicks the dropdown
 * is trying to receive. Two shapes, two states, one entry list.
 */
function EventLinksDropdown({
  ctx,
  triggerClass,
  triggerContent,
  side,
  align = 'end',
  tooltip,
}: {
  ctx: NonNullable<React.ContextType<typeof EventLinksContext>>;
  triggerClass: string;
  triggerContent: React.ReactNode;
  side?: 'top' | 'right' | 'bottom' | 'left';
  align?: 'start' | 'center' | 'end';
  tooltip?: string;
}) {
  useLanguage();
  const location = useLocation();
  const [open, setOpen] = useState(false);
  // Same contract as the sheet: never still covering the destination on arrival.
  useEffect(() => { setOpen(false); }, [location.pathname, location.search]);

  return (
    <DropdownMenu open={open} onOpenChange={setOpen}>
      {tooltip ? (
        <Tooltip>
          <TooltipTrigger asChild>
            <DropdownMenuTrigger data-testid="event-links-button" aria-label={tooltip} className={triggerClass}>
              {triggerContent}
            </DropdownMenuTrigger>
          </TooltipTrigger>
          <TooltipContent side="right">{tooltip}</TooltipContent>
        </Tooltip>
      ) : (
        <DropdownMenuTrigger data-testid="event-links-button" title={t`Tools`} className={triggerClass}>
          {triggerContent}
        </DropdownMenuTrigger>
      )}
      {/* `align="end"`: the trigger sits in the nav's RIGHT-hand group, so an
          "end"-aligned panel stays inside the viewport. The nav's own left-hand
          "Use cases" group uses align="start" for the mirrored reason. */}
      <DropdownMenuContent
        side={side}
        align={align}
        sideOffset={8}
        // P1323: w-80, not the original w-64. Measured in a browser at 1280px: the nine
        // approved letter labels need ~218px at text-sm plus the stN code and row padding
        // (~270px). At w-64 (256px) three of them truncated — "Shared belief vs common be…" —
        // on a MONITOR, where there is no width reason to cut founder-approved copy. w-80
        // holds the full ~30-character label budget event-links.ts documents.
        className="w-80"
        data-testid="event-links-menu"
        data-shape="dropdown"
      >
        <LinksMenuDropdownBody entries={ctx.entries} go={ctx.go} />
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/**
 * P1587: the sheet loads once the app has opened (or at the first tap, whichever comes first) and is drawn closed
 * until then, as before. Until it has loaded nothing is drawn: a tap opens it the moment it arrives.
 */
function DeferredLinksSheet(props: EventLinksSheetProps) {
  useLanguage();
  const Sheet = useDeferredComponent(() => import('./event-links-sheet'), { now: props.open });
  return Sheet ? <Sheet {...props} /> : null;
}

export function EventLinksMenu({
  enabled,
  children,
}: {
  /**
   * P1323: whether this page is a product surface. Comes from `ClarityLandingLayout`'s
   * required `surface` prop via `SimpleNavigation` — the ONE place that mounts this.
   *
   * When false the provider is not installed, so every `EventLinksButton` beneath it
   * renders null (it returns null with no context). That is deliberately the same
   * mechanism the old location gate used, so the "exactly one trigger in the DOM"
   * property e2e/p1179-links-menu.spec.ts asserts is unchanged.
   */
  enabled: boolean;
  children?: React.ReactNode;
}) {
  const language = useLanguage();
  const location = useLocation();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const [override, setOverride] = useState<TriggerOverride>(null);

  /**
   * P1323 REMOVED the per-event extras machinery that used to live here: the
   * `getEventBySlug` fetch, the `liveTags` emptiness probe, its `PROBE_CAP` fan-out
   * limit, the fail-open-on-error branch and `visibleExtras`.
   *
   * They existed to serve the "This event" group, which is retired — an extra carried a
   * TAG, i.e. the same thing a Points entry carries, and no UI to write `events.links`
   * ever existed, so 0 of 14 prod events had one. The column and the `EventLinkEntry`
   * type are kept, so restoring the capability is a code change against data that is
   * still there.
   *
   * Two consequences worth stating, because they were load-bearing before:
   *   - The menu no longer performs ANY network call to render. It was one
   *     `getEventBySlug` plus up to 8 concurrent feed probes per room mount.
   *   - The panel is a FIXED shape. The variable-height region above the tabs is gone,
   *     which is what made the 9-letter list safe to add at 320px.
   *
   * `eventSlugFromLocation` STAYS. It is not part of the retired group: it is what puts
   * `?event=` on a Points entry so a stake surface opened from inside a room still knows
   * which room. Removing it would silently drop event attribution from every stake link.
   */
  const eventSlug = eventSlugFromLocation(location.pathname, location.search);

  // Close on navigation — the attendee taps an entry and the menu must not
  // still be covering the destination when they arrive.
  useEffect(() => { setOpen(false); }, [location.pathname, location.search]);

  // `language`: buildLinksMenu makes the entries' words, so they are made again on a language change.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const entries = useMemo(() => buildLinksMenu(eventSlug), [eventSlug, language]);

  const ctxValue = useMemo(() => ({
    open,
    setOpen: (v: boolean) => {
      setOpen(v);
      if (v) analytics.track('event_links_opened', { event: eventSlug });
    },
    entries,
    go: (entry: LinksMenuEntry) => {
      analytics.track('event_links_entry_clicked', { label: entry.label, group: entry.group, event: eventSlug });
      setOpen(false);
      // P1310: `newTab` entries point at a static page outside the SPA router
      // (`/presi`), which `navigate()` would resolve to the 404 route. Opened in
      // a new tab so the room this attendee is standing in keeps running behind
      // it. `noopener` because the deck must not reach back into this window.
      // The path is still internal and still built in event-links.ts — see the
      // no-URL invariant there.
      if (entry.newTab) {
        window.open(entry.to, '_blank', 'noopener,noreferrer');
        return;
      }
      // P1351 (carries P818 from the retired header button): a same-URL navigation is a
      // silent no-op — /live would keep its post-disconnect state. Reload instead.
      if (entry.to === location.pathname) {
        navigate(entry.to, { replace: true });
        window.location.reload();
        return;
      }
      navigate(entry.to);
    },
    override,
  }), [open, eventSlug, entries, navigate, override, location.pathname]);

  /**
   * P1323: THE LOCATION GATE IS GONE. This used to read
   * `if (!linksMenuAppliesTo(pathname, search)) return <>{children}</>` — a path predicate
   * that mounted the menu only inside a room or on a `?event=`-carrying stake URL.
   *
   * That predicate was the defect: the destinations it guards are entirely
   * event-independent, so an event-shaped mount rule meant a `/stake/understanding` link
   * shared without `?event=` opened the same page with no menu at all.
   *
   * The decision moved to where a route is DECLARED — `ClarityLandingLayout`'s required
   * `surface` prop, read by `SimpleNavigation`, which is the only thing that mounts this
   * provider. So this component no longer decides WHERE it appears; it only decides what
   * it contains. Do not reintroduce a path check here: a regex in this file is exactly the
   * list the prop exists to avoid.
   */
  if (!enabled) return <>{children}</>;

  return (
    <EventLinksOverrideContext.Provider value={setOverride}>
    <EventLinksContext.Provider value={ctxValue}>
      {children}
      {/* P1587: the phone sheet (vaul's drawer and the room's button styles) is its own file, loaded after the app
          opens instead of with it; event-links-sheet.tsx. */}
      <DeferredLinksSheet open={open} onOpenChange={setOpen} eventSlug={eventSlug} entries={entries} go={ctxValue.go} />
    </EventLinksContext.Provider>
    </EventLinksOverrideContext.Provider>
  );
}
