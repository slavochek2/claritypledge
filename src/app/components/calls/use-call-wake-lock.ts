/**
 * @file use-call-wake-lock.ts
 * @description P1941: a call keeps the phone awake (P1711 D24), but not while it floats over other apps with only a profile
 * picture to show: measured on a Galaxy S22 Ultra, a voice call left in the small window kept the screen on for as long as it
 * ran. With somebody else's camera or shared screen to watch, the open call screen keeps it on there too.
 */
import type { UseCall } from '@/lib/calls/call-config';
import { useAppFloating } from '@/lib/store-app-call-view';
import type { ScreenModel } from './call-screen-model';
import { useWakeLock } from './call-ui-kit';

const AWAKE: readonly ScreenModel['mode'][] = ['ringing', 'connecting', 'direct', 'group'];

/** `mode`: what the open call screen shows; undefined while it is not open. */
export function useCallWakeLock(mode: ScreenModel['mode'] | undefined, call: Pick<UseCall, 'tiles' | 'share'> | undefined): void {
  const floating = useAppFloating();
  const watching = Boolean(call && ((call.share?.video && !call.share.isLocal) || call.tiles.some((t) => !t.isLocal && t.video)));
  useWakeLock(mode !== undefined && AWAKE.includes(mode) && (!floating || watching));
}
