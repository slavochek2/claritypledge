/**
 * @file DevicePill.tsx
 * @description P1777 D1 (UAT: as Google Meet): from sm up, the device arrow and its microphone or camera button are one grey
 * pill, the arrow on the left. The pill is drawn behind the arrow and the 56 px circle only; what stands under the button
 * stays there. On a phone the one sheet control carries all lists. Used in the call, while ringing, and on the pages before
 * a meeting (P1857 D77), so the same control looks the same everywhere.
 *
 * `phoneArrow` (P1857 round 7, D104) is only for the meeting-link page: there a phone also gets each button's own arrow, as on
 * the desktop page, so the separate device button can go. The call tray never passes it, so its output is unchanged.
 */
import type { ReactNode } from 'react';
import { DeviceMenu } from './DeviceMenu';
import type { DeviceActions } from './device-menu-model';

export function DevicePill({ children, section, actions, phoneArrow = false }: { children: ReactNode; section: 'mic' | 'cam'; actions: DeviceActions | null; phoneArrow?: boolean }) {
  if (!actions) return <>{children}</>;
  if (phoneArrow) {
    return (
      // P1857 round 7, D104: below 304 px two pills (arrow 40 + button column 80, twice, plus the 16 px gap = 256) no longer fit
      // the 16 px page padding, so the arrow goes under its button. From 304 px up it stands beside it, as on desktop.
      <div data-testid={`device-pill-${section}`} className="relative flex items-start max-[303px]:flex-col-reverse max-[303px]:items-center sm:pl-1">
        <span aria-hidden="true" className="absolute inset-x-0 top-0 hidden h-14 rounded-full bg-white/10 sm:block" />
        <div className="relative flex h-12 items-center max-[303px]:h-10 sm:h-14">
          {/* A phone has no grey pill to carry the arrow, so the arrow draws its own round fill there; from sm up the pill does. */}
          <DeviceMenu variant="arrow" tone="pill" sections={[section]} actions={actions} className="bg-white/15 hover:bg-white/25 sm:bg-transparent sm:hover:bg-white/15" />
        </div>
        <div className="relative flex justify-center sm:w-14">{children}</div>
      </div>
    );
  }
  return (
    <div data-testid={`device-pill-${section}`} className="relative flex items-start sm:pl-1">
      <span aria-hidden="true" className="absolute inset-x-0 top-0 hidden h-14 rounded-full bg-white/10 sm:block" />
      <div className="relative hidden h-14 items-center sm:flex">
        <DeviceMenu variant="arrow" tone="pill" sections={[section]} actions={actions} />
      </div>
      {/* The circle's own width: a long caption overflows under it, so the pill hugs the arrow and the circle. */}
      <div className="relative flex justify-center sm:w-14">{children}</div>
    </div>
  );
}
