/**
 * @file live-mode-layout.ts
 * @description Layout classes for the /live session screens (LiveModeView), kept out of the component file.
 */

/** Standard content container layout - centered, max-width, top-aligned.
 *  max-w-2xl matches letter reading (P777) and STORY_CARD_LAYOUT / JOURNEY_LAYOUT child widths. */
export const CONTENT_LAYOUT = "flex-1 min-h-0 flex flex-col items-center justify-start pt-8 px-6 pb-[calc(env(safe-area-inset-bottom)+24px)] space-y-6 max-w-2xl mx-auto w-full overflow-y-auto live-scroll";

/** P1835: the same, for states that render the bottom rating drawer. The 280px extends the scroll range past the
 *  drawer so the last item clears it at max scroll; states without a drawer must not carry it (dead space). */
export const CONTENT_LAYOUT_ABOVE_DRAWER = "flex-1 min-h-0 flex flex-col items-center justify-start pt-8 px-6 pb-[calc(env(safe-area-inset-bottom)+280px)] space-y-6 max-w-2xl mx-auto w-full overflow-y-auto live-scroll";

/** Content layout variant - vertically centered (for idle state without history). */
export const CONTENT_LAYOUT_CENTERED = "flex-1 min-h-0 flex flex-col items-center justify-center px-6 pb-6 pt-16 space-y-8 max-w-lg mx-auto w-full overflow-y-auto live-scroll";

/** The idle screen's container: two-zone ('' — laid out inline), top-aligned content (drawer-aware), or centered.
 *  hasContent = scrollable content or rating data exists (the caller ORs the two). */
export function idleLayoutClass(isCleanIdle: boolean, hasContent: boolean, showRatingDrawer: boolean): string {
  if (isCleanIdle) return '';
  if (showRatingDrawer) return CONTENT_LAYOUT_ABOVE_DRAWER;
  return hasContent ? CONTENT_LAYOUT : CONTENT_LAYOUT_CENTERED;
}

/** P600/P667 two-zone idle split: the button zone (flex-[2]) over the picker/history zone (flex-[3]), keeping the
 *  button at a stable ~40% mark. P1835: while the story picker is open, the button zone shrinks to the button and
 *  the list takes the rest; with the phone keyboard up the 2:3 split left only a sliver of list. */
/** P1835 founder decision: while the phone keyboard is up and focus is inside the story picker, the Speak zone steps
 *  aside so the list gets the space above the keyboard. Keyed on the keyboard actually being open (useSoftKeyboardInset
 *  drives data-keyboard-open), so Android Back, which closes the keyboard but keeps focus, brings Speak back, and
 *  hardware keyboards never trigger it. focus-within keeps it hidden while a story tap moves focus to the row.
 *  Needs `group/idle` on the IdleScreen root and `data-story-search` on the picker root. */
const PICKER_OPEN_TOP = 'flex-none pt-4 group-has-[[data-story-search][data-keyboard-open]:focus-within]/idle:hidden';

export function idleZoneSizes(showStoryPicker: boolean): { top: string; bottom: string } {
  return showStoryPicker ? { top: PICKER_OPEN_TOP, bottom: 'flex-1 min-h-0' } : { top: 'flex-[2]', bottom: 'flex-[3]' };
}
