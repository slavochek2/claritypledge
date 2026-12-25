/**
 * P1917: the call's bars, loaded right after opening instead of with it (call-bar-slot.tsx draws them). They are in the call
 * screen's own file, so the screen never comes without them.
 */
import { deferredPart } from '@/app/hooks/use-deferred-component';

export const callBarsPart = deferredPart(async () => ({ default: (await import('@/app/contexts/call-layer-overlays')).CallBars }));
