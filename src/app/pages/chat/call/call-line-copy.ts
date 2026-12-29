/**
 * @file call-line-copy.ts
 * @description The words of a call line in a chat. Wording drafted in the P1711 spec D26 table; awaiting founder approval (D28).
 * {duration} is "14 sec" or "12 min" (call-line.ts).
 */
import { copyOf } from '@/i18n/copy';
import { t } from '@lingui/core/macro';
export const CALL_LINE_COPY = copyOf(() => ({
  outgoing: (duration: string) => t`Outgoing call · ${duration}`,
  incoming: (duration: string) => t`Incoming call · ${duration}`,
  declinedByCaller: t`Call declined`,
  declinedForCalled: t`Declined call`,
  cancelledByCaller: t`Cancelled call`,
  missed: t`Missed call`,
  noAnswer: t`No answer`,
  busy: t`Busy`,
  youStarted: t`You started a call`,
  startedBy: (name: string) => t`${name} started a call`,
  groupEnded: (duration: string) => t`Call ended · ${duration}`,
  /** An unparseable or unknown line: never the raw body. */
  neutral: t`Call`,
  /** The starter of a group call when their name is not known. */
  someone: t`Someone`,
  seconds: (n: number) => t`${n} sec`,
  minutes: (n: number) => t`${n} min`,
  callBackLabel: (text: string) => t`${text}. Call back`,
  /** P1953: the box a press on a direct line opens (founder's wording). `name` is the person's first name. */
  confirmTitle: (name: string, video: boolean) => (video ? t`Want to video call ${name} back?` : t`Want to call ${name} back?`),
  confirmCall: t`Call`,
  confirmCancel: t`Cancel`,
} as const));
