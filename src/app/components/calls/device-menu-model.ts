/**
 * @file device-menu-model.ts
 * @description P1777: the device menu's copy and the actions a screen hands it.
 */
import type { DeviceKind } from '@/lib/calls/call-devices';

export const DEVICE_MENU_COPY = {
  micOptions: 'Microphone and speaker',
  camOptions: 'Camera',
  allOptions: 'Microphone, camera and speaker',
  microphone: 'Microphone',
  camera: 'Camera',
  speaker: 'Speaker',
  askMic: 'Allow the microphone to see your devices',
  askCam: 'Allow the camera to see your devices',
  allow: 'Allow',
  failed: 'Could not use that device. The one before stays on.',
  level: 'Microphone level',
} as const; // [copy]

/** What the menu does with a pick, and what is in use now. A pick resolves false when the old device stayed. */
export interface DeviceActions {
  pick: (kind: DeviceKind, deviceId: string) => Promise<boolean>;
  /** The device read from now, when known (the check mark); else the remembered one is marked. */
  inUse?: (kind: 'mic' | 'cam') => string | null;
}

