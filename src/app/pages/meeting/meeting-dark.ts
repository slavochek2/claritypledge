/**
 * @file meeting-dark.ts
 * @description P1857 D49: the looks of the meeting-link page on the call's dark stage. The stage and the secondary button are the
 * call screen's own (CallScreen.tsx, room-style.ts); the rest are the few overrides the shared components need on a dark ground.
 */
import { DARK_OUTLINE } from '@/app/components/calls/room/room-style';

/** The call screen's ground and words, as tall as the viewport, behind the phone's safe areas too. */
export const STAGE = 'min-h-dvh bg-neutral-900 text-white';

/** A secondary button (Continue with email, Cancel): blue-bordered on dark, like the call's own. Sits on `Button variant="outline"`,
 *  whose own light hover is written with this media query and so has to be replaced with it. */
export const DARK_SECONDARY = `${DARK_OUTLINE} [@media(hover:hover)]:hover:bg-neutral-800 shadow-none focus-visible:ring-2 focus-visible:ring-white`;

/** The one primary stays the default blue; only its focus ring needs to be seen on dark. */
export const DARK_PRIMARY = 'focus-visible:ring-2 focus-visible:ring-white focus-visible:ring-offset-2 focus-visible:ring-offset-neutral-900';

/** The quiet last choice (Join as guest): words only, with a full-height touch area. The plain hover pair replaces the ghost button's light
 *  one: a phone keeps the hover on the spot last tapped, where "Other ways to join" then stood as a white button (seen on a Galaxy S22 Ultra). */
export const DARK_QUIET = 'text-blue-300 hover:bg-transparent hover:text-blue-300 [@media(hover:hover)]:hover:bg-white/10 [@media(hover:hover)]:hover:text-blue-200 focus-visible:ring-2 focus-visible:ring-white';

/** A link in words, with a full-height touch area. */
export const DARK_TEXT_LINK = 'inline-flex min-h-11 items-center rounded px-3 text-sm text-blue-300 underline underline-offset-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white';

/** Around the shared Google button: its error line, readable on dark. The button keeps its own look. */
export const DARK_GOOGLE = '[&_p]:!text-red-400';

/** Muted words (4.5:1 or better on neutral-900). */
export const DARK_MUTED = 'text-neutral-300';

/** Error words, readable on dark. */
export const DARK_ERROR = 'text-red-400';

export const DARK_INPUT = 'h-11 border-neutral-600 bg-neutral-800 text-white placeholder:text-neutral-400 focus-visible:ring-white';

/** The shared terms line, recoloured from outside: its own default look stays for every other page. */
export const DARK_TERMS = '!text-neutral-300 [&_a]:!text-blue-300';

/** The shared FocusHeader's Back, readable on dark. */
export const DARK_BACK_SCOPE = '[&_button]:text-neutral-200 [&_button:hover]:bg-white/10 [&_button:hover]:text-white';

/** A dark tile one step lighter than the stage, so it shows. */
export const DARK_TILE = 'bg-neutral-800';
