/**
 * @file DevicePill.tsx
 * @description P1777 D1 (UAT: as Google Meet): from sm up, the device arrow and its microphone or camera button are one grey
 * pill, the arrow on the left. The pill is drawn behind the arrow and the 56 px circle only; what stands under the button
 * stays there. On a phone the one sheet control carries all lists. Used in the call, while ringing, and on the pages before
 * a meeting (P1857 D77), so the same control looks the same everywhere.
 */
import type { ReactNode } from 'react';
import { DeviceMenu } from './DeviceMenu';
import type { DeviceActions } from './device-menu-model';

export function DevicePill({ children, section, actions }: { children: ReactNode; section: 'mic' | 'cam'; actions: DeviceActions | null }) {
  if (!actions) return <>{children}</>;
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
