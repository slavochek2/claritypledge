/**
 * @file hidden-controls-context.ts
 * @description P1909: what the parts of a call tell the one place that hides its controls on a phone
 * (use-hidden-controls.ts). A part says what it draws now (a person's picture, your own muted mark, the open Call activity
 * list). Each part speaks for itself, so nothing has to guess from
 * elsewhere whether a picture is on the page shown. Outside a call's column (the floating window) none of it does anything.
 */
import { createContext, useContext, useEffect } from 'react';

/** `picture`: a camera or a shared screen with video. `ownMuted`: your muted mark on your own picture. `list`: the Call
 *  activity list is open. */
export type Drawn = 'picture' | 'ownMuted' | 'list';

export interface HiddenControlsLink {
  /** Says it is drawn; the returned function takes that back. */
  draw: (what: Drawn) => () => void;
}

const NOTHING: HiddenControlsLink = { draw: () => () => undefined };

export const HiddenControlsContext = createContext<HiddenControlsLink>(NOTHING);

export function useDrawn(what: Drawn, on: boolean): void {
  const { draw } = useContext(HiddenControlsContext);
  useEffect(() => (on ? draw(what) : undefined), [draw, what, on]);
}
