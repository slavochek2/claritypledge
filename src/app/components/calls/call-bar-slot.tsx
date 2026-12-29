/**
 * @file call-bar-slot.tsx
 * @description P1711 D8, review round 7 (Opus H1): where the call bar draws. Drawn above the layout, it sat under the fixed
 * sidebar (desktop) and the fixed top nav, and pushed the full-height screens (chats, the live session) taller than the
 * screen, their composer and bottom controls below the fold. It draws in a slot instead, the same pattern as the
 * room-capture bar: inside the layout's column (sidebar padding applies; on a full-height screen the column shrinks around
 * it), or inside a full-height page's own column, which then takes the bar from the layout. Only where no slot is mounted
 * does the fallback draw it, at the top of the page.
 */
import { useLanguage } from '@/i18n/use-language';
import { useLayoutEffect } from 'react';
import { useRoomCall } from '@/app/contexts/call-context';
import { useOfflineStripShown } from '@/app/contexts/offline-status-context';
import { useRoomCapture } from '@/app/contexts/room-capture-context';
import { barStickyTop, type BarTopNav } from '@/app/components/session/bar-sticky-top';
import { captureBarPart } from '@/app/components/session/capture-bar-part';
import { useDeferredPart } from '@/app/hooks/use-deferred-component';
import { callBarsPart } from './call-bars-part';
import { useCaptureInCallBar } from './use-capture-in-call-bar';

/** The bars themselves (call-bars.tsx), loaded at once, in the call screen's own file (call-bars-part.ts). */
function Bars() {
  useLanguage();
  const CallBars = useDeferredPart(callBarsPart, { now: true });
  return CallBars && <CallBars />;
}

/** In the layout's column, stuck under the fixed top nav; draws nothing while a page slot is mounted. */
export function CallBarSlot({ topNav = 'all' }: { topNav?: BarTopNav }) {
  useLanguage();
  const ctx = useRoomCall();
  const offline = useOfflineStripShown();
  const register = ctx?.registerBarSlot;
  useLayoutEffect(() => register?.('layout'), [register]);
  if (!ctx || ctx.barSlots.page > 0) return null;
  return (
    <div data-testid="call-bar-slot" className={`sticky z-30 shrink-0 ${barStickyTop(topNav, offline)}`}>
      <Bars />
    </div>
  );
}

/** In a full-height page's own flex column (the live session), so the page's height takes the bar into account. */
export function CallBarPageSlot() {
  const ctx = useRoomCall();
  const register = ctx?.registerBarSlot;
  useLayoutEffect(() => register?.('page'), [register]);
  if (!ctx) return null;
  return (
    <div data-testid="call-bar-slot" className="shrink-0">
      <Bars />
    </div>
  );
}

/** At the top of the app, only on a route with no slot. */
export function CallBarFallback() {
  const ctx = useRoomCall();
  if (!ctx || ctx.barSlots.layout + ctx.barSlots.page > 0) return null;
  return <FallbackStack />;
}

/**
 * Review round 21 (Opus 7) and round 22 (Gemini 3): the room capture bar's own fallback also sticks at the top of a route
 * with no slot, and a recording runs on through a call, so the two bars drew over each other, and keeping this one in
 * flow let it scroll away. As the layout does (its `top-bars` block), both now stick in one container: this registers
 * as a capture bar slot, so the capture fallback stands down, and draws the capture bar itself unless another slot
 * (a page's own) already counts. `barSlotCount` includes this registration, hence `<= 1`.
 */
function FallbackStack() {
  useLanguage();
  const { registerBarSlot, barVisible, barSlotCount } = useRoomCapture();
  useLayoutEffect(() => registerBarSlot(), [registerBarSlot]);
  const inCallBar = useCaptureInCallBar();
  const drawn = barVisible && barSlotCount <= 1 && !inCallBar;
  const CaptureBar = useDeferredPart(captureBarPart, { now: drawn });
  return (
    <div data-testid="call-bar-fallback" className="sticky top-0 z-[45]">
      {drawn && CaptureBar && <CaptureBar />}
      <Bars />
    </div>
  );
}
