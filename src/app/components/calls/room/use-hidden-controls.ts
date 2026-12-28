/**
 * @file use-hidden-controls.ts
 * @description P1909: on a phone, a tap on the call's pictures hides the controls and the next one brings them back. There is
 * no timer: they hide only by the person's own tap or the screen reader's button (HideControlsButton.tsx), and come back by
 * themselves when something needs the person (hidden-controls-model.ts, hidden-controls-context.ts). Hiding changes only
 * what is drawn: every part stays mounted.
 */
import { useCallback, useEffect, useLayoutEffect, useMemo, useState, type RefObject } from 'react';
import { useRoomCapture } from '@/app/contexts/room-capture-context';
import { useCaptureStatus } from '@/app/components/session/capture-status';
import { useUsageWarnings } from '@/app/components/plans/plan-usage-warning';
import { useMediaQuery } from '@/app/hooks/use-media-query';
import { useHostWaiting } from '@/app/pages/chat/meeting/use-host-waiting';
import { useOnceEachBegins, type Drawn, type HiddenControlsLink } from './hidden-controls-context';
import { useRoomEnding } from '../breakout/use-seconds-left';
import { mayHide, whatBegins, type CallNow } from './hidden-controls-model';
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

export function useHiddenControls({ isDesktop, knocking, column, stage, button, ...call }: Omit<CallNow, 'onPhone' | 'waiting' | 'roomEnding'> & {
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
  const now: CallNow = { ...call, onPhone: touch && !isDesktop, waiting: useHostWaiting().count > 0 || knocking, roomEnding: useRoomEnding(call.ctx.breakouts) !== null };
  const offered = mayHide(now) && drawn.picture > 0 && drawn.list === 0;
  // Set while rendering: what needs the person shows at once, and the controls stay when it is over.
  if (wanted && !offered) setWanted(false);
  const hidden = wanted && offered;

  const show = useCallback(() => setWanted(false), []);
  const toggle = useCallback(() => setWanted((w) => !w && offered && !dialogOpen()), [offered]);
  const focusAndShow = useCallback(() => { button.current?.focus(); show(); }, [button, show]);

  const { barVisible } = useRoomCapture();
  const { warn, kind } = useCaptureStatus();
  useOnceEachBegins(whatBegins(now, barVisible && warn ? kind : null, useUsageWarnings()), show);
  useWhenDialogOpens(hidden, show);
  useStageTap(stage, () => offered && !dialogOpen(), toggle);
  useEscapeShows(hidden, focusAndShow);
  useKeepFocus(hidden, column, button);
  usePageFullScreen(hidden, show);
  useAppStatusBar(hidden, show);

  const link = useMemo(() => ({ draw, show }), [draw, show]);
  const muted = call.ctx.call.muted || call.ctx.call.tiles.some((t) => t.isLocal && t.micMuted);
  // Your own muted mark stands at the top only when no picture on the screen carries it.
  return { hidden, offered, bar: hidden ? { show, ownMuted: muted && drawn.ownMuted === 0 } : undefined, toggle, link };
}
