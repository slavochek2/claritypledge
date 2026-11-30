/**
 * @file bar-sticky-top.ts
 * @description Where a bar at the top of the page content sticks: under the fixed top nav, or at the safe-area edge where
 * there is none. Shared by the room-capture bar's slot and the call bar's slot (P1711, review round 7), so both clear the
 * same chrome. Offline, the nav sits 1.75rem lower under the offline strip (simple-navigation.tsx).
 */

/** Which widths have a fixed top nav: `all` every page with the top nav; `phone` only below lg (focus pages in the
 * signed-in shell); `none` no top nav at all (the shell, where the bottom bar carries the phone). */
export type BarTopNav = 'all' | 'phone' | 'none';

export function barStickyTop(topNav: BarTopNav, offline: boolean): string {
  if (topNav === 'none') return 'top-[env(safe-area-inset-top)]';
  if (topNav === 'phone') {
    return offline
      ? 'top-[calc(5.75rem+env(safe-area-inset-top))] lg:top-[env(safe-area-inset-top)]'
      : 'top-[calc(4rem+env(safe-area-inset-top))] lg:top-[env(safe-area-inset-top)]';
  }
  return offline
    ? 'top-[calc(5.75rem+env(safe-area-inset-top))] lg:top-[calc(6.75rem+env(safe-area-inset-top))]'
    : 'top-[calc(4rem+env(safe-area-inset-top))] lg:top-[calc(5rem+env(safe-area-inset-top))]';
}
