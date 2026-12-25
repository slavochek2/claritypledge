/**
 * @file DevicePill.tsx
 * @description P1777 D1 (UAT: as Google Meet): the device arrow and its microphone or camera button are one grey pill, the
 * arrow on the left. The pill is drawn behind the arrow and the circle only (56 px, 48 on a phone); what stands under the
 * button stays there. Used in the call, while ringing, and on the pages before a meeting (P1857 D77), so the same control
 * looks the same everywhere.
 *
 * In the call a phone has no pill: the one sheet control carries all lists. `phoneArrow` (P1857 D104, D119) is for the
 * meeting-link page only: there a phone has the same pill as a desktop.
 */
import type { ReactNode } from 'react';
import { ChevronUp } from 'lucide-react';
import { cn } from '@/lib/utils';
import { DeviceMenu } from './DeviceMenu';
import type { DeviceActions } from './device-menu-model';

export function DevicePill({ children, section, actions, phoneArrow = false, keepPlace = false }: {
  children: ReactNode;
  section: 'mic' | 'cam';
  actions: DeviceActions | null;
  phoneArrow?: boolean;
  /** P1918: with no lists to open yet (a desktop's call while it joins), the pill and the arrow's place are still drawn,
   *  so the tray is as wide as while ringing and in the call. */
  keepPlace?: boolean;
}) {
  if (!actions && !keepPlace) return <>{children}</>;
  return (
    <div data-testid={`device-pill-${section}`} className={cn('relative flex items-start sm:pl-1', phoneArrow && 'pl-1')}>
      <span aria-hidden="true" className={cn('absolute inset-x-0 top-0 rounded-full bg-white/10 sm:block sm:h-14', phoneArrow ? 'h-12' : 'hidden')} />
      <div className={cn('relative items-center sm:flex sm:h-14', phoneArrow ? 'flex h-12' : 'hidden')}>
        {actions
          ? <DeviceMenu variant="arrow" tone="pill" sections={[section]} actions={actions} />
          : <span aria-hidden="true" data-testid={`device-arrow-place-${section}`} className="flex h-10 w-10 items-center justify-center text-white/40"><ChevronUp className="h-4 w-4" /></span>}
      </div>
      {/* The circle's own width: a long caption overflows under it, so the pill hugs the arrow and the circle. */}
      <div className={cn('relative flex justify-center sm:w-14', phoneArrow && 'w-12')}>{children}</div>
    </div>
  );
}
