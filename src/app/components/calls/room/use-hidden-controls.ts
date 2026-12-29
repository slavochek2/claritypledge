/**
 * @file use-hidden-controls.ts
 * @description P1909: on a phone, a tap on the call's pictures hides the controls and the next one brings them back. There is
 * no timer: they hide only by the person's own tap or the screen reader's button (HideControlsButton.tsx), and come back by
 * themselves only when something asks the person for an answer (hidden-controls-model.ts, open-dialog.ts): the person ends
 * full screen, a message never does (P1957). Hiding changes only
 * what is drawn: every part stays mounted.
 */
import { useCallback, useEffect, useLayoutEffect, useMemo, useState, type RefObject } from 'react';
import { useMediaQuery } from '@/app/hooks/use-media-query';
import { useHostWaiting } from '@/app/pages/chat/meeting/use-host-waiting';
import type { Drawn, HiddenControlsLink } from './hidden-controls-context';
import { mayHide, mayStayHidden, type CallNow } from './hidden-controls-model';
import { dialogOpen, useWhenDialogOpens } from './open-dialog';
import type { BareBar } from './RoomTopBar';
import { useAppStatusBar } from './use-app-status-bar';
import { usePageFullScreen } from './use-page-full-screen';
import { useStageTap } from './use-stage-tap';

/** Used by a finger: a narrow window with a mouse keeps its controls. */
const TOUCH_QUERY = '(pointer: coarse)';

const NONE: Record<Drawn, number> = { picture: 0, ownMuted: 0, list: 0 };

/** How many parts say they draw each thing now. */
function useDrawnParts() {
  const [drawn, setDrawn] = useState(NONE);
  const draw = useCallback((what: Drawn) => {
    const by = (n: number) => setDrawn((d) => ({ ...d, [what]: d[what] + n }));
    by(1);
    return () => by(-1);
  }, []);
  return { drawn, draw };
}

/** Escape brings the controls back instead of minimising the call (CallScreen.tsx leaves an Escape already used alone). */
function useEscapeShows(on: boolean, show: () => void) {
  useEffect(() => {
    if (!on) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented || dialogOpen()) return;
      e.preventDefault();
      show();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [on, show]);
}

/** Focus on a control that hides would be lost: it moves to the button that brings the controls back. */
function useKeepFocus(hidden: boolean, column: RefObject<HTMLElement | null>, button: RefObject<HTMLButtonElement | null>) {
  useLayoutEffect(() => {
    const held = document.activeElement;
    if (!hidden || !held || !column.current?.contains(held) || held === button.current) return;
    if (typeof held.checkVisibility === 'function' && held.checkVisibility()) return;
    button.current?.focus();
  }, [hidden, column, button]);
}

export interface HiddenControls {
  hidden: boolean;
  /** Pressing the button would do something now. */
  offered: boolean;
  /** What the top bar draws while they are hidden; undefined while they are shown. */
  bar?: BareBar;
  toggle: () => void;
  link: HiddenControlsLink;
}

export function useHiddenControls({ isDesktop, knocking, column, stage, button, ...call }: Omit<CallNow, 'onPhone' | 'waiting'> & {
  isDesktop: boolean;
  /** The host's "wants to join" is up. */
  knocking: boolean;
  column: RefObject<HTMLElement | null>;
  stage: RefObject<HTMLElement | null>;
  button: RefObject<HTMLButtonElement | null>;
}): HiddenControls {
  const [wanted, setWanted] = useState(false);
  const { drawn, draw } = useDrawnParts();
  const touch = useMediaQuery(TOUCH_QUERY);
  const now: CallNow = { ...call, onPhone: touch && !isDesktop, waiting: useHostWaiting().count > 0 || knocking };
  const stays = wanted && mayStayHidden(now) && drawn.list === 0;
  // Set while rendering: what needs the person shows at once, and the controls stay when it is over.
  if (wanted && !stays) setWanted(false);
  const hidden = stays;
  const offered = hidden || (mayHide(now) && drawn.picture > 0 && drawn.list === 0);

  const show = useCallback(() => setWanted(false), []);
  const toggle = useCallback(() => setWanted((w) => !w && offered && !dialogOpen()), [offered]);
  const focusAndShow = useCallback(() => { button.current?.focus(); show(); }, [button, show]);

  useWhenDialogOpens(hidden, show);
  useStageTap(stage, () => offered && !dialogOpen(), toggle);
  useEscapeShows(hidden, focusAndShow);
  useKeepFocus(hidden, column, button);
  usePageFullScreen(hidden, show);
  useAppStatusBar(hidden, show);

  const link = useMemo(() => ({ draw }), [draw]);
  const muted = call.ctx.call.muted || call.ctx.call.tiles.some((t) => t.isLocal && t.micMuted);
  // Your own muted mark stands at the top only when no picture on the screen carries it.
  return { hidden, offered, bar: hidden ? { show, ownMuted: muted && drawn.ownMuted === 0 } : undefined, toggle, link };
}
