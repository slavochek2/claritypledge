/**
 * @file is-ios.ts
 * @description An iPhone, iPod or iPad, including an iPad that presents as a desktop Mac (iPadOS 13+ sends a Macintosh user
 * agent but has touch). Shared by the install prompt and calls (P1711 D13: no call control on these devices).
 */
export function isIOSDevice(): boolean {
  if (typeof navigator === 'undefined') return false;
  const iOSLegacy = /iPhone|iPad|iPod/.test(navigator.userAgent) && !(window as unknown as Record<string, unknown>).MSStream;
  const isiPadOS = /Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1;
  return iOSLegacy || isiPadOS;
}
