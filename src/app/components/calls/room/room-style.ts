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

/**
 * P1857 round 7, D102: the room a phone's round leaves above its sheet, so the pair's pictures stay in view (`--pair-room`,
 * measured from the top of the call): the top bar and the lines under it, two pictures of at least 4.5rem stacked with the
 * stage's gap and padding (9.75rem), and in a group 720 px high or more the strip of everyone else under them (4.625rem;
 * a shorter phone leaves it out during a round, CallStage.tsx: below 720 px the strip would leave no room for a round with
 * its point closed, measured at 643 px, the founder's phone). Set on the call's column, which holds the pair's own sheet. Written out in
 * full: Tailwind reads class names from the source, so they cannot be put together from parts.
 */
export const PAIR_ROOM = {
  pair: '[--pair-room:calc(max(0.5rem,env(safe-area-inset-top))+3rem+var(--join-line,0px)+var(--round-line,0px)+var(--share-line,0px)+9.75rem)]',
  group: '[--pair-room:calc(max(0.5rem,env(safe-area-inset-top))+3rem+var(--join-line,0px)+var(--round-line,0px)+var(--share-line,0px)+9.75rem)] [@media(min-height:720px)]:[--pair-room:calc(max(0.5rem,env(safe-area-inset-top))+3rem+var(--join-line,0px)+var(--round-line,0px)+var(--share-line,0px)+14.375rem)]',
} as const;

/** What opens over the call: a phone's sheet over the lower part, a desktop's card on the right. `phoneAboveTray`: the
 *  choice before a request leaves Mute and Leave in reach (D82). `phoneRound`: a round's panel on a phone (someone watching
 *  it), as tall as what it holds up to the room the pair's pictures keep (D102). It stands outside the call's column, so
 *  it cannot read the Join and share lines there; the floor counts the bar, the pair and the strip (a watcher's round is
 *  always a group), and held sideways it covers the call as every sheet does. */
export const SHEET_FRAME = {
  phone: `${PHONE_SHEET} bottom-0`,
  phoneAboveTray: `${PHONE_SHEET} ${ABOVE_TRAY}`,
  phoneRound: 'absolute inset-x-0 bottom-0 z-40 flex max-h-[calc(100%-max(0.5rem,env(safe-area-inset-top))-12.75rem)] flex-col overflow-hidden rounded-t-2xl bg-background text-foreground shadow-2xl outline-none [@media(min-height:720px)]:max-h-[calc(100%-max(0.5rem,env(safe-area-inset-top))-17.375rem)] [@media(max-height:500px)]:top-12 [@media(max-height:500px)]:!max-h-none',
  desktop: 'my-2 mr-2 flex w-[380px] shrink-0 flex-col overflow-hidden rounded-2xl bg-background text-foreground shadow-2xl outline-none',
} as const;

/** The top bar is drawn over the stage (RoomTopBar.tsx): its own top padding and 44px of buttons. `--share-line` is the
 *  height of the line about a shared screen, which stands right under the bar (CallShareStage.tsx); on a phone it stands
 *  under the Join line while someone else transcribes (`--join-line`), and the activity labels stand under it
 *  (`--shared-line`). RoomColumn sets both, on a phone only. P1857 round 7, D99: `--round-line` is the line about two
 *  others' round (RoundLine.tsx), right under the bar (and the Join line), on a phone and a desktop; everything else under
 *  the bar stands below it. */
export const BELOW_TOP_BAR = 'pt-[calc(max(0.5rem,env(safe-area-inset-top))+3rem+var(--join-line,0px)+var(--round-line,0px)+var(--share-line,0px))] lg:pt-[calc(max(0.5rem,env(safe-area-inset-top))+3.25rem+var(--round-line,0px)+var(--share-line,0px))]';
/** Where the round line stands: right under the bar, under the Join line on a phone. */
export const ROUND_LINE_TOP = 'top-[calc(max(0.5rem,env(safe-area-inset-top))+3rem+var(--join-line,0px))] lg:top-[calc(max(0.5rem,env(safe-area-inset-top))+3.25rem)]';
export const UNDER_TOP_BAR = 'top-[calc(max(0.5rem,env(safe-area-inset-top))+3rem+var(--join-line,0px)+var(--round-line,0px))] lg:top-[calc(max(0.5rem,env(safe-area-inset-top))+3.25rem+var(--round-line,0px))]';
/** The top left corner of a phone's large picture, which runs on under the top bar (D61). */
export const CORNER_UNDER_BAR = 'left-3 top-[calc(max(0.5rem,env(safe-area-inset-top))+3.25rem+var(--join-line,0px)+var(--round-line,0px)+var(--share-line,0px))]';
/** A phone held sideways has no height for a card under the people, so it stands beside them (CallScreen.tsx). */
export const PHONE_CARD = 'relative flex shrink-0 flex-col overflow-hidden rounded-t-2xl bg-white text-foreground [@media(max-height:500px)]:w-[46%] [@media(max-height:500px)]:self-stretch [@media(max-height:500px)]:rounded-l-2xl [@media(max-height:500px)]:rounded-tr-none';
