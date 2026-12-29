/**
 * @file store-app-still-there.ts
 * @description P1965: asks the Android app to show "Are you still there?" as a notification of its own, since a page inside the
 * app cannot, and to take it away. The app sounds it as it shows it and once more at 30 seconds left. Outside the app, and in an
 * app version without the request, nothing happens and the answer is no.
 */
import { quietly, shell } from '@/lib/store-app-calls';

/** `secondsLeft`: how long the question stays open; null takes the notification away. True only when the app has shown it with
 *  its sound. `quiet`: the first sound was heard already, so the app sounds only the second. */
export async function setAppStillThere(secondsLeft: number | null, quiet = false): Promise<boolean> {
  if (typeof shell()?.setStillThere !== 'function') return false;
  const answer = await quietly(() => shell()?.setStillThere?.(secondsLeft === null ? { on: false } : { on: true, secondsLeft, quiet }));
  return answer?.shown === true && answer.sound === true;
}
