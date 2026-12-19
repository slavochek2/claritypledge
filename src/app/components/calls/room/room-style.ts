/**
 * @file room-style.ts
 * @description P1857: looks shared by the call's own buttons outside the dock.
 */

/** A secondary action on the dark call screen: blue border, never grey. */
export const DARK_OUTLINE = 'border-2 border-blue-500 bg-neutral-900 text-blue-300 hover:bg-neutral-800';

/**
 * D19, one filled button at a time: while a question or popup with its own filled button stands over the call (a dialog,
 * or anything marked `data-call-question`), the ask is outlined instead. The rules are in index.css.
 */
export const ASK_YIELDS_DARK = 'call-ask-yields-dark';
export const ASK_YIELDS_LIGHT = 'call-ask-yields-light';

/** The pills above a desktop's tray. */
export const PILL = 'flex h-11 shrink-0 items-center gap-2 rounded-full px-4 text-sm font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white disabled:opacity-60';

const PHONE_SHEET = 'absolute inset-x-0 top-[30%] z-40 flex flex-col overflow-hidden rounded-t-2xl bg-background text-foreground shadow-2xl outline-none [@media(max-height:500px)]:top-12';

/** A phone's button row (PHONE_ROW in CallControls.tsx): its padding, the circle, the gap and the word. The circle is 44 px
 *  under 360 px, 48 px, and 56 px from 640 px. Held low (500 px) a sheet covers the row, as there is no height to spare. */
const ABOVE_TRAY = 'bottom-[calc(4.875rem+max(0.5rem,env(safe-area-inset-bottom)))] max-[359px]:bottom-[calc(4.625rem+max(0.5rem,env(safe-area-inset-bottom)))] sm:bottom-[calc(5.375rem+max(0.5rem,env(safe-area-inset-bottom)))] [@media(max-height:500px)]:!bottom-0';

/** What opens over the call: a phone's sheet over the lower part, a desktop's card on the right. `phoneAboveTray`: the
 *  choice before a request leaves Mute and Leave in reach (D82). */
export const SHEET_FRAME = {
  phone: `${PHONE_SHEET} bottom-0`,
  phoneAboveTray: `${PHONE_SHEET} ${ABOVE_TRAY}`,
  desktop: 'my-2 mr-2 flex w-[380px] shrink-0 flex-col overflow-hidden rounded-2xl bg-background text-foreground shadow-2xl outline-none',
} as const;

/** The top bar is drawn over the stage (RoomTopBar.tsx): its own top padding and 44px of buttons. `--share-line` is the
 *  height of the line about a shared screen, which stands right under the bar (CallShareStage.tsx); on a phone it stands
 *  under the Join line while someone else transcribes (`--join-line`), and the activity labels stand under it
 *  (`--shared-line`). RoomColumn sets both, on a phone only. */
export const BELOW_TOP_BAR = 'pt-[calc(max(0.5rem,env(safe-area-inset-top))+3rem+var(--join-line,0px)+var(--share-line,0px))] lg:pt-[calc(max(0.5rem,env(safe-area-inset-top))+3.25rem+var(--share-line,0px))]';
export const UNDER_TOP_BAR = 'top-[calc(max(0.5rem,env(safe-area-inset-top))+3rem+var(--join-line,0px))] lg:top-[calc(max(0.5rem,env(safe-area-inset-top))+3.25rem)]';
/** The top left corner of a phone's large picture, which runs on under the top bar (D61). */
export const CORNER_UNDER_BAR = 'left-3 top-[calc(max(0.5rem,env(safe-area-inset-top))+3.25rem+var(--join-line,0px)+var(--share-line,0px))]';
/** A phone held sideways has no height for a card under the people, so it stands beside them (CallScreen.tsx). */
export const PHONE_CARD = 'relative flex shrink-0 flex-col overflow-hidden rounded-t-2xl bg-white text-foreground [@media(max-height:500px)]:w-[46%] [@media(max-height:500px)]:self-stretch [@media(max-height:500px)]:rounded-l-2xl [@media(max-height:500px)]:rounded-tr-none';
