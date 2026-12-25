/**
 * @file capture-bar-part.ts
 * @description P1917: the room capture bar and the app-level capture notices, loaded right after opening instead of with it.
 */
import { deferredPart } from '@/app/hooks/use-deferred-component';

export const captureBarPart = deferredPart(async () => ({ default: (await import('./room-capture-bar')).RoomCaptureBar }));
export const captureNoticesPart = deferredPart(() => import('./capture-notices'));
