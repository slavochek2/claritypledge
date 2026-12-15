/**
 * @file event-links-classes.ts
 * @description The links menu's row classes, shared by the desktop dropdown (event-links-menu.tsx) and the phone
 * sheet (event-links-sheet.tsx). Split out by P1587 so the sheet can load after the app opens.
 */

/**
 * P1351: the lead Tools entry (the Clarity Session). OUTLINED blue, bold, same height as the
 * rows below. Round 2 made it a solid, taller blue row; the founder: "it overshadows the
 * following items". A blue border + blue text marks it as the main tool without drowning the rest.
 */
/** A phone-sheet row: the desktop popover's menu-item look, at touch size. */
export const SHEET_ENTRY_CLASS =
  'flex min-h-11 w-full items-center justify-between gap-2 rounded-md px-3 text-left text-sm font-medium text-foreground transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring';

export const FEATURED_ENTRY_CLASS =
  'border-2 border-blue-500 font-semibold text-blue-700 hover:bg-blue-50 focus:bg-blue-50 dark:text-blue-300 dark:hover:bg-blue-950';


/** The three tabs, in render order. Values are the `group` field on every entry. */
export const TABS = [
  // P1351: Tools first and open by default — founder, 2026-09-22: "put the tools first,
  // points second and letters last."
  { value: 'tools' as const, label: 'Tools' },
  { value: 'points' as const, label: 'Points' },
  { value: 'letters' as const, label: 'Letters' },
];
