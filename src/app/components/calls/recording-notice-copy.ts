/**
 * @file recording-notice-copy.ts
 * @description P1799: the words of the two recording questions the app asks on any page (RecordingNoticeDialogs.tsx). Apart
 * from recording-copy.ts because every opening loads these and the rest comes with a call (P1587). "spec" and DRAFT: as there.
 */
import { copyOf } from '@/i18n/copy';
import { t } from '@lingui/core/macro';

export const RECORDING_NOTICE_COPY = copyOf(() => ({
  /** DRAFT: a phone's notice adds that the phone itself is not recorded. */
  phoneNotRecorded: t`This phone is not recorded`,
  /** DRAFT: a device that could not record (old browser, a 4th device, no sound, storage full). */
  notRecordedHere: t`Not recorded on this device`,
  /** spec 2026-12-08 (b): someone joining a call that is already recording, before entering. */
  beingRecorded: (transcribed: boolean) => (transcribed ? t`This call is being recorded and transcribed` : t`This call is being recorded`),
  join: t`Join`,
  leave: t`Leave`,
  /** DRAFT: signing out while a recording is still uploading (spec §6: sign-out first asks). */
  signOutTitle: t`Your recording is still uploading`,
  signOutBody: t`Sign out now and it finishes uploading the next time you sign in here.`,
  signOutBodyUnsaved: t`This browser couldn't save all of it, so signing out now would lose part of your recording.`,
  keepSending: t`Keep uploading`,
  signOutAnyway: t`Sign out`,
} as const));
