/**
 * @file room-style.ts
 * @description P1857: looks shared by the call's own buttons outside the dock.
 */

/** A secondary action on the dark call screen: blue border, never grey. */
export const DARK_OUTLINE = 'border-2 border-blue-500 bg-neutral-900 text-blue-300 hover:bg-neutral-800';

/** A filled button on the call's dark ground: when it arrives while another is filled (D110, one-filled.ts), index.css draws it
 *  with DARK_OUTLINE's look instead of the light one. */
export const ON_DARK = 'call-on-dark';

/** The pills above a desktop's tray. */
export const PILL = 'flex h-11 shrink-0 items-center gap-2 rounded-full px-4 text-sm font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white disabled:opacity-60';

/** Everything in the call's notices looks like this and is this wide (round 9, D113). */
export const NOTICE_CARD = 'w-full shrink-0 rounded-xl bg-white pl-3 text-left text-foreground shadow-xl ring-1 ring-black/10';

const PHONE_SHEET = 'absolute inset-x-0 top-[30%] z-40 flex flex-col overflow-hidden rounded-t-2xl bg-background text-foreground shadow-2xl outline-none [@media(max-height:500px)]:top-12';

/** A phone's button row (PHONE_ROW in CallControls.tsx): its padding, the circle, the gap and the word. The circle is 44 px
 *  under 360 px, 48 px, and 56 px from 640 px. Held low (500 px) a sheet covers the row, as there is no height to spare. */
const ABOVE_TRAY = 'bottom-[var(--tray)] [--tray:calc(4.875rem+max(0.5rem,env(safe-area-inset-bottom)))] max-[359px]:[--tray:calc(4.625rem+max(0.5rem,env(safe-area-inset-bottom)))] sm:[--tray:calc(5.375rem+max(0.5rem,env(safe-area-inset-bottom)))] [@media(max-height:500px)]:!bottom-0';
/** D111: once something is picked (`data-picked`, ListeningDraftPanel.tsx) the choice is as tall as what it holds, up to the
 *  height it has while the list is in use. */
const HUGS_THE_PICK = 'has-[[data-picked]]:!top-auto has-[[data-picked]]:max-h-[calc(70%-var(--tray))] [@media(max-height:500px)]:has-[[data-picked]]:max-h-[calc(100%-3rem)]';

/**
 * P1857 round 7, D102: the room a phone's round leaves above its sheet, so the pair's pictures stay in view (`--pair-room`,
 * measured from the top of the call): the top bar and the lines under it, two pictures of at least 4.5rem stacked with the
 * stage's gap and padding (9.75rem), and in a group 720 px high or more the strip of everyone else under them (4.625rem;
 * below 720 px it would leave no room for a round with its point closed, measured at 643 px, the founder's phone, so a
 * shorter phone has the thin row of small round pictures instead, 2.375rem: round 9, D116, ThinRow.tsx), and what the call
 * says under the pictures (`--said-line`, use-said-height.ts). Set on the call's column, which holds the pair's own sheet.
 * Written out in full: Tailwind reads class names from the source, so they cannot be put together from parts.
 */
export const PAIR_ROOM = {
  pair: '[--pair-room:calc(max(0.5rem,env(safe-area-inset-top))+3rem+var(--join-line,0px)+var(--round-line,0px)+var(--share-line,0px)+var(--said-line,0px)+9.75rem)]',
  group: '[--pair-room:calc(max(0.5rem,env(safe-area-inset-top))+3rem+var(--join-line,0px)+var(--round-line,0px)+var(--share-line,0px)+var(--said-line,0px)+12.125rem)] [@media(min-height:720px)]:[--pair-room:calc(max(0.5rem,env(safe-area-inset-top))+3rem+var(--join-line,0px)+var(--round-line,0px)+var(--share-line,0px)+var(--said-line,0px)+14.375rem)]',
} as const;

/** The pair's round on its sheet: as tall as what it holds, up to the room above. Never less than its header, slider, Submit
 *  and End round need (11.75rem): on the lowest phones with several lines up, the pictures give way before Submit (D115). */
export const ROUND_CARD_HEIGHT = 'max-h-[max(calc(100%-var(--pair-room,40%)),11.75rem)] [@media(max-height:500px)]:!max-h-none';

/** What opens over the call: a phone's sheet over the lower part, a desktop's card on the right. `phoneAboveTray`: the
 *  choice before a request leaves Mute and Leave in reach (D82). `phoneRound`: a round's panel on a phone (someone watching
 *  it), above the call's buttons, so Mute and Leave stay in reach (round 12, D132), and as tall as what it holds up to the
 *  room the pair's pictures keep (D102, `--round-room`). Never less than its header and what must be pressed (11.75rem, as
 *  ROUND_CARD_HEIGHT; 16.625rem for a host, whose end question has to fit): only there do the pictures give way. It stands
 *  outside the call's column; the room counts the bar, the Join line (`--join-line`, set on the whole call screen too: `joinLineVar`), the pair and the
 *  strip (a watcher's round is always a group), and held sideways it covers the call as every sheet does. A shared screen's
 *  line is not counted: on a phone a watcher's shared screen is the stage's picture, not a line. When the watcher can end the
 *  round (a host), its round area keeps the room the end question needs (11.25rem): a sheet as tall as its content grew when
 *  the question opened, and the whole panel moved (P1767: the end question moves nothing; round 7's call suites). Someone
 *  who cannot end it has no question, so closing the point gives all the room back (D102; review r2). */
export const SHEET_FRAME = {
  phone: `${PHONE_SHEET} bottom-0`,
  /** P1908: as tall as the screen, its footer above the phone's own bar. */
  phoneTall: `${PHONE_SHEET} bottom-0 !top-[max(0.5rem,env(safe-area-inset-top))]`,
  phoneAboveTray: `${PHONE_SHEET} ${ABOVE_TRAY} ${HUGS_THE_PICK}`,
  phoneRound: `absolute inset-x-0 ${ABOVE_TRAY} z-40 flex [&_[data-round-area]]:min-h-[11.25rem] [--round-room:calc(100%-var(--tray)-max(0.5rem,env(safe-area-inset-top))-15.125rem-var(--join-line,0px))] [@media(min-height:720px)]:[--round-room:calc(100%-var(--tray)-max(0.5rem,env(safe-area-inset-top))-17.375rem-var(--join-line,0px))] max-h-[max(var(--round-room),11.75rem)] has-[[data-round-area]]:max-h-[max(var(--round-room),16.625rem)] flex-col overflow-hidden rounded-t-2xl bg-background text-foreground shadow-2xl outline-none [@media(max-height:500px)]:top-12 [@media(max-height:500px)]:!max-h-none`,
  desktop: 'my-2 mr-2 flex w-[380px] shrink-0 flex-col overflow-hidden rounded-2xl bg-background text-foreground shadow-2xl outline-none',
} as const;

/** A phone's Join line while someone else transcribes (3rem under the top bar). Set on the call's column and on the whole call
 *  screen, so a watcher's round sheet, which stands outside the column, leaves the pictures that room too (round 7 review). */
export const joinLineVar = (someoneElseTranscribes: boolean, isDesktop: boolean): string | undefined =>
  !isDesktop && someoneElseTranscribes ? '[--join-line:3rem]' : undefined;

/** The top bar is drawn over the stage (RoomTopBar.tsx): its own top padding and 44px of buttons. `--share-line` is the
 *  height of the line about a shared screen, which stands right under the bar (CallShareStage.tsx); on a phone it stands
 *  under the Join line while someone else transcribes (`--join-line`), and the activity labels stand under it
 *  (`--shared-line`). RoomColumn sets both, on a phone only. P1857 round 7, D99: `--round-line` is the line about two
 *  others' round (RoundLine.tsx), right under the bar (and the Join line), on a phone and a desktop; everything else under
 *  the bar stands below it. */
export const BELOW_TOP_BAR = 'pt-[calc(max(0.5rem,env(safe-area-inset-top))+var(--top-bar,3rem)+var(--join-line,0px)+var(--round-line,0px)+var(--share-line,0px))] lg:pt-[calc(max(0.5rem,env(safe-area-inset-top))+3.25rem+var(--round-line,0px)+var(--share-line,0px))]';
/**
 * P1909: a phone's column while its controls are hidden. The stage starts at the top edge (`--top-bar`), and what stands
 * under the bar follows it. `--top-marks`: the row the marks at the top right take from what stands under them (the notices,
 * the recording's label); beside someone else's Join line they share its row. `--edge-bottom`: the phone's own bottom bar,
 * which the stage reaches. `--label-line`: the recording's own words at full size. `--said-over`: what the call says stands
 * over the picture (SAID_OVER), and the notices stand below it; nothing said (its height counts ten times), no space.
 * `--said-push`: how far the stage's own line (somebody left) moves down for them.
 */
export const BARE_COLUMN = '[--top-bar:0px] [--edge-bottom:env(safe-area-inset-bottom)] has-[[data-testid=call-activity-labels]]:[--label-line:3.5rem] [--said-push:calc(max(0.5rem,env(safe-area-inset-top))-0.5rem+var(--said-line,0px)+var(--label-line,0px)+var(--join-line,0px))] [--said-over:min(calc(10*var(--said-line,0px)),calc(var(--said-line,0px)+3.25rem+var(--label-line,0px)-var(--top-marks,0px)))]';
export const BARE_MARKS = 'has-[[data-top-mark]]:[--top-marks:3rem]';
/** P1957: what the call says while the controls are hidden, over the picture, so nothing moves. Below the marks' row, which the
 *  check mark on the picture shares. A tap beside a message is a tap on the picture. */
export const SAID_OVER = 'pointer-events-none absolute inset-x-2 z-20 flex max-h-[60%] flex-col gap-1 overflow-y-auto top-[calc(max(0.5rem,env(safe-area-inset-top))+3rem+var(--label-line,0px)+var(--join-line,0px)+var(--round-line,0px))] [&_:has(>[data-testid=call-plan-banner])]:px-0 [&>*]:pointer-events-auto [&_[data-said]]:rounded-xl [&_[data-said]]:bg-black/80 [&_[data-said]]:py-3';

/** Where the round line stands: right under the bar, under the Join line on a phone. */
export const ROUND_LINE_TOP = 'top-[calc(max(0.5rem,env(safe-area-inset-top))+3rem+var(--join-line,0px))] lg:top-[calc(max(0.5rem,env(safe-area-inset-top))+3.25rem)]';
export const UNDER_TOP_BAR = 'top-[calc(max(0.5rem,env(safe-area-inset-top))+var(--top-bar,3rem)+var(--top-marks,0px)+var(--said-over,0px)+var(--join-line,0px)+var(--round-line,0px))] lg:top-[calc(max(0.5rem,env(safe-area-inset-top))+3.25rem+var(--round-line,0px))]';
/** The top left corner of a phone's large picture, which runs on under the top bar (D61). */
export const CORNER_UNDER_BAR = 'left-3 top-[calc(max(0.5rem,env(safe-area-inset-top))+0.25rem+var(--top-bar,3rem)+var(--join-line,0px)+var(--round-line,0px)+var(--share-line,0px))]';
/** P1957: a 44 px mark at the top right while the controls are hidden: its middle is level with the check mark in that corner. */
export const LEVEL_WITH_CHECK = '-mt-0.5';
/** A phone held sideways has no height for a card under the people, so it stands beside them (CallScreen.tsx). */
export const PHONE_CARD = 'relative flex shrink-0 flex-col overflow-hidden rounded-t-2xl bg-white text-foreground [@media(max-height:500px)]:w-[46%] [@media(max-height:500px)]:self-stretch [@media(max-height:500px)]:rounded-l-2xl [@media(max-height:500px)]:rounded-tr-none';
