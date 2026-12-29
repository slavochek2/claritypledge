/**
 * P1830 Part 1: report when a screen's primary action sits outside the visible area.
 *
 * DevTools emulation does not model mobile browser toolbars, so a button anchored to the
 * bottom of a `100vh` layout passes every emulated check and still hides under the toolbar on
 * a real phone. This detector measures on the user's own device and sends one event.
 *
 * Contract:
 * - A screen marks its primary action explicitly with `data-primary-action="<action>"` and names
 *   the actions it owns when it starts a watch. A watch measures only its own actions, so an
 *   overlay never reports (or burns its event on) a button of the page underneath.
 * - While a watch is active it re-checks: after fonts are ready plus two animation frames, on every
 *   `visualViewport` resize (debounced), when focus leaves a text field, and every POLL_MS for
 *   WATCH_MS (a button that mounts after a loader, a toolbar that expands later).
 * - A check counts only when the tab is visible and not pinch-zoomed (Android reports a squashed viewport
 *   for a tab in the background), nothing editable is focused (the keyboard shrinks the viewport) and the
 *   page is scrolled to the top (a restored scroll position is not a layout bug). A call overlay is
 *   fixed on screen, so for it the page's scroll position does not matter.
 * - The event goes when an action is outside on two counting checks at least CONFIRM_MS apart, so a
 *   toolbar collapsing on its own (one resize) never reports.
 * - No `window.visualViewport` (some in-app browsers): no measurement, no event.
 * - At most one event per screen per page load.
 * - `route` is one of PRIMARY_ACTION_ROUTES: a route PATTERN from App.tsx (e.g. '/live/:code'), never the
 *   live path, so no room code or token can reach the event (P1304/P1325). The type makes the compiler
 *   refuse anything else; a test asserts every pattern exists in App.tsx.
 */
import { useEffect } from 'react';
import { analytics } from '@/lib/mixpanel';

export const PRIMARY_ACTION_ATTR = 'data-primary-action';
/** Every route a watch may report. Overlays render above any route, so they name themselves instead. */
export const PRIMARY_ACTION_ROUTES = ['/live', '/live/:code', '/m/:code', '/chats/*', '/chats/c/:conversationId/call'] as const;
export const PRIMARY_ACTION_OVERLAYS = ['call-overlay'] as const;
export type PrimaryActionRoute = (typeof PRIMARY_ACTION_ROUTES)[number] | (typeof PRIMARY_ACTION_OVERLAYS)[number];
export const OFFSCREEN_EVENT = 'primary_action_offscreen';
export const CONFIRM_MS = 1500;
export const POLL_MS = 2000;
export const WATCH_MS = 20000;
const RESIZE_DEBOUNCE_MS = 250;

const reported = new Set<string>();

/** Test hook: forget which screens already reported in this page load. */
export function resetOffscreenReportsForTest(): void {
  reported.clear();
}

export interface OffscreenMeasurement {
  /** px the action extends past the visible area (max of the four edges); 0 = fully inside */
  overflowPx: number;
  edge: 'bottom' | 'top' | 'left' | 'right' | null;
}

/** Pure: how far `rect` sticks out of the visual viewport. */
export function measureOverflow(
  rect: { top: number; bottom: number; left: number; right: number },
  vv: { offsetTop: number; offsetLeft: number; width: number; height: number },
): OffscreenMeasurement {
  const candidates: Array<[OffscreenMeasurement['edge'], number]> = [
    ['bottom', rect.bottom - (vv.offsetTop + vv.height)],
    ['top', vv.offsetTop - rect.top],
    ['right', rect.right - (vv.offsetLeft + vv.width)],
    ['left', vv.offsetLeft - rect.left],
  ];
  let best: OffscreenMeasurement = { overflowPx: 0, edge: null };
  for (const [edge, px] of candidates) {
    // 1px tolerance for sub-pixel rounding
    if (px > 1 && px > best.overflowPx) best = { overflowPx: Math.round(px), edge };
  }
  return best;
}

function inputFocused(): boolean {
  const el = document.activeElement as HTMLElement | null;
  if (!el) return false;
  const tag = el.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el.isContentEditable === true;
}

/** Coarse device label for triage. Order matters: Chromium forks also carry `Chrome/`. */
export function deviceClass(ua: string, coarsePointer: boolean): string {
  const family = /iPhone|iPad|iPod/.test(ua) ? 'ios' : /Android/.test(ua) ? 'android' : 'other';
  const browser = /SamsungBrowser\//.test(ua) ? 'samsung'
    : /EdgA?\/|EdgiOS\//.test(ua) ? 'edge'
    : /OPR\/|OPiOS\//.test(ua) ? 'opera'
    : /FxiOS|Firefox\//.test(ua) ? 'firefox'
    : /CriOS|Chrome\//.test(ua) ? 'chrome'
    : /Safari\//.test(ua) ? 'safari' : 'other';
  return `${family}-${browser}-${coarsePointer ? 'touch' : 'pointer'}`;
}

type Hit = { action: string; m: OffscreenMeasurement };

/** Measure this watch's own marked actions; the worst outside per action (empty = all inside). */
function offscreenByAction(vv: VisualViewport, actions: readonly string[]): Map<string, Hit> {
  const out = new Map<string, Hit>();
  document.querySelectorAll<HTMLElement>(`[${PRIMARY_ACTION_ATTR}]`).forEach(el => {
    const action = el.getAttribute(PRIMARY_ACTION_ATTR) || '';
    if (!actions.includes(action)) return;
    const r = el.getBoundingClientRect();
    if (r.width === 0 && r.height === 0) return; // not rendered (display:none)
    const m = measureOverflow(r, vv);
    const prev = out.get(action);
    if (m.overflowPx > 0 && (!prev || m.overflowPx > prev.m.overflowPx)) out.set(action, { action, m });
  });
  return out;
}

function send(screen: string, route: PrimaryActionRoute, vv: VisualViewport, hit: Hit): void {
  if (reported.has(screen)) return;
  reported.add(screen);
  const coarse = typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches;
  analytics.track(OFFSCREEN_EVENT, {
    screen,
    action: hit.action,
    route,
    device_class: deviceClass(navigator.userAgent || '', coarse),
    visual_viewport_width: Math.round(vv.width),
    visual_viewport_height: Math.round(vv.height),
    inner_height: window.innerHeight,
    overflow_px: hit.m.overflowPx,
    overflow_edge: hit.m.edge,
  });
}

function nextFrames(n: number): Promise<void> {
  return new Promise(resolve => {
    const step = (left: number) => (left <= 0 ? resolve() : requestAnimationFrame(() => step(left - 1)));
    step(n);
  });
}

/**
 * Start the check for one screen and the actions it owns. Returns a stop function (call on
 * unmount). Safe to call on every mount: the per-load dedupe keeps it to one event per screen.
 */
export function watchPrimaryAction(screen: string, route: PrimaryActionRoute, actions: readonly string[]): () => void {
  const vv = typeof window !== 'undefined' ? window.visualViewport : null;
  if (!vv || reported.has(screen) || actions.length === 0) return () => {};

  // An overlay is fixed on screen, so the scroll position of the page behind it says nothing about it.
  const overlay = (PRIMARY_ACTION_OVERLAYS as readonly string[]).includes(route);
  let stopped = false;
  // When each action was first seen outside in the current run of counting checks. Tracked per
  // action, so two clipped buttons trading places as the worst one cannot keep resetting the clock.
  const firstSeen = new Map<string, number>();
  const timers = new Set<ReturnType<typeof setTimeout>>();
  let resizeTimer: ReturnType<typeof setTimeout> | undefined;
  const handles: { poll?: ReturnType<typeof setInterval> } = {};
  const later = (ms: number) => {
    const t = setTimeout(() => { timers.delete(t); check(); }, ms);
    timers.add(t);
  };

  function check(): void {
    if (stopped || reported.has(screen)) return stop();
    if (!vv) return;
    // Not a counting check: forget any half-confirmed sighting, so confirmation always needs two
    // consecutive counting checks and the expiry branch below can still stop the watch.
    if (document.visibilityState !== 'visible' || (vv.scale ?? 1) > 1.01 || inputFocused() || (!overlay && window.scrollY > 1)) {
      firstSeen.clear();
      return;
    }
    const hits = offscreenByAction(vv, actions);
    const now = Date.now();
    for (const action of [...firstSeen.keys()]) if (!hits.has(action)) firstSeen.delete(action);
    let confirmed: Hit | null = null;
    let fresh = false;
    for (const [action, hit] of hits) {
      const since = firstSeen.get(action);
      if (since === undefined) {
        firstSeen.set(action, now);
        fresh = true;
      } else if (now - since >= CONFIRM_MS && (!confirmed || hit.m.overflowPx > confirmed.m.overflowPx)) {
        confirmed = hit;
      }
    }
    if (confirmed) {
      send(screen, route, vv, confirmed);
      stop();
    } else if (fresh) {
      later(CONFIRM_MS); // confirm once the grace has passed even if nothing else triggers a check
    }
  }
  const onResize = () => {
    if (resizeTimer) clearTimeout(resizeTimer);
    resizeTimer = setTimeout(check, RESIZE_DEBOUNCE_MS);
  };
  const onFocusOut = () => later(RESIZE_DEBOUNCE_MS);
  function stop(): void {
    if (stopped) return;
    stopped = true;
    timers.forEach(t => clearTimeout(t));
    timers.clear();
    if (resizeTimer) clearTimeout(resizeTimer);
    if (handles.poll) clearInterval(handles.poll);
    vv?.removeEventListener('resize', onResize);
    document.removeEventListener('focusout', onFocusOut);
  }

  vv.addEventListener('resize', onResize);
  document.addEventListener('focusout', onFocusOut);
  const startedAt = Date.now();
  handles.poll = setInterval(() => {
    const age = Date.now() - startedAt;
    // Expire once nothing is pending; a pending sighting gets one confirmation window more, never longer.
    if (age > WATCH_MS && (firstSeen.size === 0 || age > WATCH_MS + CONFIRM_MS + POLL_MS)) return stop();
    check();
  }, POLL_MS);

  const fontsReady: Promise<unknown> =
    (document as Document & { fonts?: { ready: Promise<unknown> } }).fonts?.ready ?? Promise.resolve();
  void fontsReady.then(() => nextFrames(2)).then(check);

  return stop;
}

/**
 * React wrapper: watch `actions` while `active` (pass false until the screen has rendered).
 * `actions` must be a module-level constant (its identity is a dependency).
 */
export function usePrimaryActionWatch(screen: string, route: PrimaryActionRoute, actions: readonly string[], active = true): void {
  useEffect(() => (active ? watchPrimaryAction(screen, route, actions) : undefined), [screen, route, actions, active]);
}
