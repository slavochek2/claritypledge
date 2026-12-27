/**
 * @file call-device-actions.ts
 * @description P1777 D1: choosing devices in a call, offered once the call is up (connecting, the join opens the
 * remembered devices itself).
 */
import type { CallContextValue } from '@/app/contexts/call-context';
import type { DeviceKind } from '@/lib/calls/call-devices';
import { pickCallSound } from '@/lib/store-app-call-sound';
import type { DeviceActions } from './device-menu-model';

export function callDeviceActions(call: CallContextValue['call']): DeviceActions | null {
  if (call.status !== 'in-call' && call.status !== 'reconnecting') return null;
  return {
    pick: (kind: DeviceKind, id: string) => (kind === 'mic' ? call.switchMic(id) : kind === 'cam' ? call.switchCamera(id) : call.setSpeaker(id)),
    inUse: call.deviceInUse,
    pickSound: pickCallSound,
  };
}
