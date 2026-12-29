/**
 * @file call-line-copy.ts
 * @description The words of a call line in a chat. Wording drafted in the P1711 spec D26 table; awaiting founder approval (D28).
 * {duration} is "14 sec" or "12 min" (call-line.ts).
 */
export const CALL_LINE_COPY = {
  outgoing: (duration: string) => `Outgoing call · ${duration}`,
  incoming: (duration: string) => `Incoming call · ${duration}`,
  declinedByCaller: 'Call declined',
  declinedForCalled: 'Declined call',
  cancelledByCaller: 'Cancelled call',
  missed: 'Missed call',
  noAnswer: 'No answer',
  busy: 'Busy',
  youStarted: 'You started a call',
  startedBy: (name: string) => `${name} started a call`,
  groupEnded: (duration: string) => `Call ended · ${duration}`,
  /** An unparseable or unknown line: never the raw body. */
  neutral: 'Call',
  /** The starter of a group call when their name is not known. */
  someone: 'Someone',
  seconds: (n: number) => `${n} sec`,
  minutes: (n: number) => `${n} min`,
  callBackLabel: (text: string) => `${text}. Call back`,
  /** P1953: the box a press on a direct line opens (founder's wording). `name` is the person's first name. */
  confirmTitle: (name: string, video: boolean) => `Want to ${video ? 'video call' : 'call'} ${name} back?`,
  confirmCall: 'Call',
  confirmCancel: 'Cancel',
} as const;
