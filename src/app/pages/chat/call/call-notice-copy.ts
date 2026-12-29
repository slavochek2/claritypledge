/**
 * @file call-notice-copy.ts
 * @description The call words shown outside a call: the ringing signals and the notices of its end. Apart from
 * call-screen-copy.ts because every opening of the app loads these, and the call screen's words only come with a call (P1587).
 */
import { copyOf } from '@/i18n/copy';
import { t } from '@lingui/core/macro';

export const who = (name: string | null) => name?.trim() || t`Someone`; // [copy]

export const CALL_SIGNAL_COPY = copyOf(() => ({
  tabTitle: (name: string | null) => t`📞 ${who(name)} is calling…`, // [copy]
  noticeTitle: (name: string | null) => t`${who(name)} is calling you`, // [copy]
  noticeBody: t`Open ClarityPledge to answer`, // [copy]
} as const));

export const CALL_END_COPY = copyOf(() => ({
  ended: t`The call has ended.`, // [copy]
  /** Founder, 2026-11-26 ("Stop with the call"): shown to both people when the call ends with a transcript running. */
  transcriptStopped: t`Transcript stopped with the call. It will appear in the chat.`, // [copy]
  transcriptStoppedGuest: t`Transcript stopped with the call.`, // [copy] P1809: a guest has no chat once the call is over
} as const));
