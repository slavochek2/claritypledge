/**
 * @file guest-waiting-copy.ts
 * @description P1825: the words on the guest's waiting screen (spec: UI Contract rows "Guest waiting line" and "Guest permission hints").
 */
import { follow } from '@/i18n/copy';
import { t } from '@lingui/core/macro';
export let GUEST_WAITING_LINE = follow(() => t`Please wait until a meeting host brings you into the call`, (words) => { GUEST_WAITING_LINE = words; });
let HINT_BLOCKED = follow(() => t`Blocked`, (words) => { HINT_BLOCKED = words; });
/** The microphone's, while the browser was not asked yet or blocks it; pressing it asks again. */
let HINT_ALLOW_MIC = follow(() => t`Allow microphone`, (words) => { HINT_ALLOW_MIC = words; }); // [copy: draft] P1857 D105
/** P1857 D84: under the buttons, once the browser blocks one of them. It says what is blocked: the button itself reads "Allow
 *  microphone" (D105), so "To undo it" alone named nothing. */
export const unblockLine = (what: 'microphone' | 'camera' | 'microphone and camera') => // [copy: draft] P1857 D105
  what === 'microphone'
    ? t`Your browser blocks the microphone. To undo it, open its settings for this site and allow the microphone.`
    : what === 'camera'
      ? t`Your browser blocks the camera. To undo it, open its settings for this site and allow the camera.`
      : t`Your browser blocks the microphone and camera. To undo it, open its settings for this site and allow the microphone and camera.`;
let HINT_NO_CAMERA = follow(() => t`No camera`, (words) => { HINT_NO_CAMERA = words; });
let HINT_NO_MICROPHONE = follow(() => t`No microphone`, (words) => { HINT_NO_MICROPHONE = words; });
/** What stands in the way of a device, as a code: a screen compares this, and shows `hintText` in the language on screen. */
export type DeviceHint = 'allow-mic' | 'no-mic' | 'blocked' | 'no-camera';
export const hintText = (hint: DeviceHint | null): string | null =>
  hint && { 'allow-mic': HINT_ALLOW_MIC, 'no-mic': HINT_NO_MICROPHONE, blocked: HINT_BLOCKED, 'no-camera': HINT_NO_CAMERA }[hint];
