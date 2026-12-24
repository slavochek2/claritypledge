/**
 * @file hidden-controls-context.ts
 * @description P1909: what the parts of a call tell the one place that hides its controls on a phone
 * (use-hidden-controls.ts). A part says what it draws now (a person's picture, your own muted mark, the open Call activity
 * list), and a line that begins brings the controls back. Each part speaks for itself, so nothing has to guess from
 * elsewhere whether a picture is on the page shown. Outside a call's column (the floating window) none of it does anything.
 */
import { createContext, useContext, useEffect, useRef } from 'react';

/** `picture`: a camera or a shared screen with video. `ownMuted`: your muted mark on your own picture. `list`: the Call
 *  activity list is open. */
export type Drawn = 'picture' | 'ownMuted' | 'list';

export interface HiddenControlsLink {
  /** Says it is drawn; the returned function takes that back. */
  draw: (what: Drawn) => () => void;
  /** Brings the controls back. */
  show: () => void;
}

const NOTHING: HiddenControlsLink = { draw: () => () => undefined, show: () => undefined };

export const HiddenControlsContext = createContext<HiddenControlsLink>(NOTHING);

export function useDrawn(what: Drawn, on: boolean): void {
  const { draw } = useContext(HiddenControlsContext);
  useEffect(() => (on ? draw(what) : undefined), [draw, what, on]);
}

/** Calls `show` once for each name that was not there before; a name that goes and one that stays do nothing. */
export function useOnceEachBegins(names: readonly string[], show: () => void): void {
  const seen = useRef<ReadonlySet<string>>(new Set());
  const key = names.join('\n');
  useEffect(() => {
    const now = new Set(key ? key.split('\n') : []);
    const begun = [...now].some((name) => !seen.current.has(name));
    seen.current = now;
    if (begun) show();
  }, [key, show]);
}

/** The lines on screen now that say something is wrong or about to end. */
export function useBringsControlsBack(names: readonly string[]): void {
  useOnceEachBegins(names, useContext(HiddenControlsContext).show);
}
