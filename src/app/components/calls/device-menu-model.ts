/**
 * @file device-menu-model.ts
 * @description P1777: the device menu's copy and the actions a screen hands it.
 */
import { copyOf } from '@/i18n/copy';
import { t } from '@lingui/core/macro';
import type { DeviceKind, DeviceOption } from '@/lib/calls/call-devices';
import type { SoundDevice } from '@/lib/store-app-call-sound';

export const DEVICE_MENU_COPY = copyOf(() => ({
  micOptions: t`Microphone and speaker`,
  camOptions: t`Camera`,
  allOptions: t`Microphone, camera and speaker`,
  microphone: t`Microphone`,
  camera: t`Camera`,
  speaker: t`Speaker`,
  askMic: t`Allow the microphone to see your devices`,
  askCam: t`Allow the camera to see your devices`,
  allow: t`Allow`,
  failed: t`Could not use that device. The one before stays on.`,
  level: t`Microphone level`,
  // P1942, in the Android app: the phone's own parts, and a device Android gives no name for.
  phoneSpeaker: t`Phone speaker`,
  earpiece: t`Earpiece`,
  phoneMic: t`Phone microphone`,
  usbMic: t`USB microphone`,
  bluetooth: t`Bluetooth`,
  wired: t`Headphones`,
} as const)); // [copy]

/** What the menu does with a pick, and what is in use now. A pick resolves false when the old device stayed. */
export interface DeviceActions {
  pick: (kind: DeviceKind, deviceId: string) => Promise<boolean>;
  /** The device read from now, when known (the check mark); else the remembered one is marked. */
  inUse?: (kind: 'mic' | 'cam') => string | null;
  /** P1942: in a call, inside the Android app: a pick from the app's own lists, shown instead of the browser's when it has them. */
  pickSound?: (kind: 'mic' | 'speaker', id: string) => Promise<boolean>;
}

const OWN_NAMES: Record<string, string> = copyOf(() => ({
  speaker: DEVICE_MENU_COPY.phoneSpeaker, earpiece: DEVICE_MENU_COPY.earpiece, phone: DEVICE_MENU_COPY.phoneMic,
  usb: DEVICE_MENU_COPY.usbMic, headset: DEVICE_MENU_COPY.bluetooth, wired: DEVICE_MENU_COPY.wired,
}));

/** The app's devices as menu entries: the device's own name, else ours. */
export function soundOptions(devices: SoundDevice[]): DeviceOption[] {
  return devices.map((d) => ({ deviceId: d.id, label: d.name || OWN_NAMES[d.id] || d.id }));
}

