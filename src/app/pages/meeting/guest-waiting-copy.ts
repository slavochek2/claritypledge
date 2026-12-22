/**
 * @file guest-waiting-copy.ts
 * @description P1825: the words on the guest's waiting screen (spec: UI Contract rows "Guest waiting line" and "Guest permission hints").
 */
export const GUEST_WAITING_LINE = 'Please wait until a meeting host brings you into the call';
export const HINT_BLOCKED = 'Blocked';
/** The microphone's, while the browser was not asked yet or blocks it; pressing it asks again. */
export const HINT_ALLOW_MIC = 'Allow microphone'; // [copy: draft] P1857 D105
/** P1857 D84: under the buttons, once the browser blocks one of them. It says what is blocked: the button itself reads "Allow
 *  microphone" (D105), so "To undo it" alone named nothing. */
export const unblockLine = (what: 'microphone' | 'camera' | 'microphone and camera') => `Your browser blocks the ${what}. To undo it, open its settings for this site and allow the ${what}.`; // [copy: draft] P1857 D105
export const HINT_NO_CAMERA = 'No camera';
export const HINT_NO_MICROPHONE = 'No microphone';
