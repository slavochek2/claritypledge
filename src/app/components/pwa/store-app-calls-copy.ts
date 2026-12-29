/** P1738 Part B: the receive-calls card's strings. */
// [FOUNDER DECISION: wording and placement of the receive-calls card]
import { copyOf } from '@/i18n/copy';
import { t } from '@lingui/core/macro';
export const STORE_APP_CALLS_COPY = copyOf(() => ({
  offer: t`Get calls on this phone, even when ClarityPledge is closed.`, // [copy]
  turnOn: t`Receive calls`, // [copy]
  notNow: t`Not now`, // [copy]
  cannotRing: t`Calls cannot ring on this phone.`, // [copy]
  needNotifications: t`Turn on notifications for ClarityPledge.`, // [copy]
  needFullScreen: t`Allow ClarityPledge to show calls on the lock screen.`, // [copy]
  openSetting: t`Open settings`, // [copy]
  turnOff: t`Turn off calls`, // [copy]
} as const));
