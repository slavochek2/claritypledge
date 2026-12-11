/**
 * P1830 Part 1: report when a screen's primary action sits outside the visible area.
 *
 * DevTools emulation does not model mobile browser toolbars, so a button anchored to the
 * bottom of a `100vh` layout passes every emulated check and still hides under the toolbar on
 * a real phone. This detector measures on the user's own device and sends one event.
 *
 * Contract:
 * - A screen marks its primary action explicitly with `data-primary-action`. Nothing is guessed
 *   from the DOM.
 * - "Settled" = document fonts ready, then two animation frames. Checked once then; if the action
 *   is outside, re-checked once after the next `visualViewport` resize (a toolbar collapsing on
 *   its own). The event goes only if the action is still outside after that resize, or if no resize
 *   comes within RESIZE_GRACE_MS.
 * - Skipped while an input/textarea/contenteditable is focused (the keyboard shrinks the viewport).
 * - No `window.visualViewport` (some in-app browsers): no measurement, no event.
 * - At most one event per screen per page load.
 * - `route` is the route PATTERN the caller passes from its route definition (e.g. '/live/:code'),
 *   never the live path, so no room code or token can reach the event (P1304/P1325).
 */
import { useEffect } from 'react';
import { analytics } from '@/lib/mixpanel';

export const PRIMARY_ACTION_ATTR = 'data-primary-action';
export const OFFSCREEN_EVENT = 'primary_action_offscreen';
export const RESIZE_GRACE_MS = 1500;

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

function deviceClass(): string {
  const ua = navigator.userAgent || '';
  const family = /iPhone|iPad|iPod/.test(ua) ? 'ios' : /Android/.test(ua) ? 'android' : 'other';
  const browser = /CriOS|Chrome\//.test(ua) ? 'chrome' : /FxiOS|Firefox\//.test(ua) ? 'firefox' : /Safari\//.test(ua) ? 'safari' : 'other';
  const touch = typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches;
  return `${family}-${browser}-${touch ? 'touch' : 'pointer'}`;
}

/** Measure every marked action on the page; returns the worst one, or null if all are inside. */
function worstOffscreen(): { screenAction: string; m: OffscreenMeasurement } | null {
  const vv = window.visualViewport;
  if (!vv) return null;
  let worst: { screenAction: string; m: OffscreenMeasurement } | null = null;
  document.querySelectorAll<HTMLElement>(`[${PRIMARY_ACTION_ATTR}]`).forEach(el => {
    const r = el.getBoundingClientRect();
    if (r.width === 0 && r.height === 0) return; // not rendered (display:none)
    const m = measureOverflow(r, vv);
    if (m.overflowPx > 0 && (!worst || m.overflowPx > worst.m.overflowPx)) {
      worst = { screenAction: el.getAttribute(PRIMARY_ACTION_ATTR) || 'primary', m };
    }
  });
  return worst;
}

function send(screen: string, route: string, hit: { screenAction: string; m: OffscreenMeasurement }): void {
  if (reported.has(screen)) return;
  const vv = window.visualViewport;
  if (!vv) return;
  reported.add(screen);
  analytics.track(OFFSCREEN_EVENT, {
    screen,
    action: hit.screenAction,
    route,
    device_class: deviceClass(),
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
 * Start the check for one screen. Returns a cancel function (call on unmount).
 * Safe to call on every mount: the per-load dedupe keeps it to one event per screen.
 */
export function watchPrimaryAction(screen: string, route: string): () => void {
  let cancelled = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let onResize: (() => void) | undefined;
  const vv = typeof window !== 'undefined' ? window.visualViewport : null;
  if (!vv || reported.has(screen)) return () => {};

  const cleanup = () => {
    if (timer) clearTimeout(timer);
    if (onResize) vv.removeEventListener('resize', onResize);
  };

  const fontsReady: Promise<unknown> =
    (document as Document & { fonts?: { ready: Promise<unknown> } }).fonts?.ready ?? Promise.resolve();

  void fontsReady.then(() => nextFrames(2)).then(() => {
    if (cancelled || inputFocused()) return;
    const first = worstOffscreen();
    if (!first) return;
    // Give a self-collapsing toolbar one chance to bring the action back in.
    onResize = () => {
      cleanup();
      if (cancelled || inputFocused()) return;
      const again = worstOffscreen();
      if (again) send(screen, route, again);
    };
    vv.addEventListener('resize', onResize);
    timer = setTimeout(() => {
      cleanup();
      if (cancelled || inputFocused()) return;
      const still = worstOffscreen();
      if (still) send(screen, route, still);
    }, RESIZE_GRACE_MS);
  });

  return () => {
    cancelled = true;
    cleanup();
  };
}

/** React wrapper: watch while `active` (pass false until the marked action has rendered). */
export function usePrimaryActionWatch(screen: string, route: string, active = true): void {
  useEffect(() => (active ? watchPrimaryAction(screen, route) : undefined), [screen, route, active]);
}
