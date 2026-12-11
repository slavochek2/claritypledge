/**
 * @file device-kind.ts
 * @description P1799 Part 1: the one helper that decides whether this device is a phone or tablet, used everywhere a
 * recording asks (the Record panel's message, the notices, whether this device records). Spec Solution, "Two parts":
 * a device counts as a phone or tablet when `navigator.userAgentData` reports `mobile` or the Android platform (Chrome on
 * an Android tablet reports `mobile: false`), or its user agent names Android, Mobile, iPhone or iPad. An Android device
 * in "Desktop site" mode still counts. An iPad that presents as a Mac is caught by the shared iOS helper.
 */
import { isIOSDevice } from '@/lib/device/is-ios';

interface UADataLike {
  mobile?: boolean;
  platform?: string;
}

/** What the helper reads, so a test can stand in for the browser. */
export interface DeviceSignals {
  userAgent: string;
  userAgentData?: UADataLike | null;
  /** The shared iOS check (an iPad presenting as a Mac has a Macintosh user agent). */
  ios: boolean;
}

export function isPhoneOrTabletFrom(s: DeviceSignals): boolean {
  const d = s.userAgentData;
  if (d && (d.mobile === true || /android/i.test(d.platform ?? ''))) return true;
  if (/Android|Mobile|iPhone|iPad/i.test(s.userAgent)) return true;
  return s.ios;
}

function readSignals(): DeviceSignals | null {
  if (typeof navigator === 'undefined') return null;
  const nav = navigator as Navigator & { userAgentData?: UADataLike };
  return { userAgent: navigator.userAgent ?? '', userAgentData: nav.userAgentData ?? null, ios: isIOSDevice() };
}

/** This device is a phone or tablet: in Part 1 it joins recorded calls but records nothing. */
export function isPhoneOrTablet(): boolean {
  const s = readSignals();
  return s ? isPhoneOrTabletFrom(s) : false;
}
