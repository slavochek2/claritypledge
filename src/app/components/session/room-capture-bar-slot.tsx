/**
 * @file room-capture-bar-slot.tsx
 * @description Where the room capture bar draws (P1307 D9): the layout's slot, a page's silent claim, and the app-level
 * fallback. P1917: these places stay in the file every opening downloads; the bar itself (room-capture-bar.tsx) loads
 * right after opening. Recording cannot start before the bar's code is here (loadSliceRecorder in
 * room-capture-tap.ts), so a running capture always has its indicator.
 */
import { useLanguage } from '@/i18n/use-language';
import { useLayoutEffect } from 'react';
import { useOfflineStripShown } from '@/app/contexts/offline-status-context';
import { useRoomCapture } from '@/app/contexts/room-capture-context';
import { useCaptureInCallBar } from '@/app/components/calls/use-capture-in-call-bar';
import { useDeferredPart } from '@/app/hooks/use-deferred-component';
import { barStickyTop, type BarTopNav } from './bar-sticky-top';
import { captureBarPart, captureNoticesPart } from './capture-bar-part';
import { useRoomBarClaimed } from './room-bar-owner';

/**
 * An in-flow place for the bar, where the page's own chrome leaves room for one — the landing
 * layout under its nav, the room page under its header. While at least one slot is mounted the
 * App-level fallback stays out of the way, so the bar is never drawn twice.
 */
export function RoomCaptureBarSlot({ topNav = 'all' }: {
  /**
   * P1512: which widths have a fixed top nav for the bar to stick under. `all` is every page with
   * the top nav; the signed-in shell has none on desktop (`phone`: only below lg, on focus pages)
   * or none anywhere (`none`: the bottom bar carries the phone).
   */
  topNav?: BarTopNav;
} = {}) {
  useLanguage();
  const { registerBarSlot, barVisible } = useRoomCapture();
  // The nav moves down exactly when the offline STRIP shows — read the same signal it reads.
  const offline = useOfflineStripShown();
  // The event room draws the bar itself, under its tabs row; the slot stays registered (no fallback) but draws nothing.
  const claimed = useRoomBarClaimed();
  const inCallBar = useCaptureInCallBar();
  useLayoutEffect(() => registerBarSlot(), [registerBarSlot]);
  const drawn = barVisible && !claimed && !inCallBar;
  const Bar = useDeferredPart(captureBarPart, { now: drawn });
  // P1388 (founder, 2026-10-02): the short bar, stuck under the fixed nav — so a recorder
  // browsing the feed always sees that capture is running (D9) and can pause it.
  // Offline, the nav sits 1.75rem lower under the offline strip (simple-navigation.tsx).
  return drawn && Bar ? (
    // data-testid: the event room measures this slot (any form of the bar) to pin its own head below it (P1429 A4).
    <div data-testid="room-capture-slot" className={`sticky z-30 ${barStickyTop(topNav, offline)}`}>
      <Bar short />
    </div>
  ) : null;
}

/**
 * P1323 R6: CLAIM the slot and draw NOTHING.
 *
 * `/transcribe/:code`'s running-room view already carries its own "End Session" in the page
 * header, its own listening indicator and the live transcript. The bar underneath it was a
 * second end-control plus an "Open" button pointing at the page it was drawn on.
 *
 * DELETING the page's slot does the OPPOSITE of what it looks like, and this is the whole
 * reason this component exists. `RoomCaptureBarFallback` is mounted app-wide (App.tsx) and
 * fires whenever `barSlotCount === 0`. The layout's own slot is already gated off for this
 * route (`clarity-landing-layout.tsx`, `!isLivePage`, and `isLivePage` covers
 * `/transcribe/`), so the page's slot is the ONLY one here. Remove it and the count drops to
 * zero, the fallback fires, and the same bar comes back as a `sticky top-0 z-[45]` overlay —
 * the duplicate relocated, not removed.
 *
 * So: keep the registration, drop the render. D9 ("capture never runs with no indicator") is
 * SATISFIED, not weakened — the room page's own indicator is a stronger signal than the bar.
 * And D9 stays a RULE rather than a route list: nothing here knows which route it is on. A
 * route check inside the fallback was the rejected alternative, because the next page with
 * its own header would reproduce this bug.
 */
export function RoomCaptureBarClaimSilent() {
  const { registerBarSlot } = useRoomCapture();
  useLayoutEffect(() => registerBarSlot(), [registerBarSlot]);
  return null;
}

/**
 * D9 as a rule, not a route list: on any route that mounts no slot — chrome-free letter pages,
 * ?embed=true, routes outside the layout — the bar still renders, in flow at the top of the
 * document, above the page's own content.
 */
export function RoomCaptureBarFallback() {
  useLanguage();
  const { barSlotCount, barVisible } = useRoomCapture();
  const inCallBar = useCaptureInCallBar();
  const drawn = barSlotCount === 0 && barVisible && !inCallBar;
  const Bar = useDeferredPart(captureBarPart, { now: drawn });
  const Notices = useDeferredPart(captureNoticesPart);
  const bar = drawn && Bar ? (
    <div className="sticky top-0 z-[45]">
      <Bar />
    </div>
  ) : null;
  // Mounted once at the app level next to the bar: the "Transcript ready" toast (it needs the router, the provider and
  // no slot), and P1845's early Mirror warning and P1892's refused start.
  return <>{Notices && <Notices />}{bar}</>;
}
