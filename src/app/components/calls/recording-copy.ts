/**
 * @file recording-copy.ts
 * @description P1799: the words of studio recording. Lines marked "spec" are quoted from the spec's founder decisions
 * (2026-12-08, 2026-12-09). Lines marked DRAFT are founder decisions still open (spec, "FOUNDER DECISION: exit-screen
 * copy, phone notice wording ..."): shown to the founder as drafts and changed here once answered.
 */
import { copyOf } from '@/i18n/copy';
import { t } from '@lingui/core/macro';
export const RECORDING_COPY = copyOf(() => ({
  /** spec 2026-12-09: the indicator's label. */
  recording: t`Recording`,
  /** spec 2026-12-08: the bottom control (its own Record button). */
  record: t`Start recording`,
  stopRecording: t`Stop recording`,
  starting: t`Starting…`,
  /** DRAFT: the start question when the recording could not start. */
  startFailed: t`Couldn't start the recording. Try again.`,
  /** spec 2026-12-08 (a): starting asks first. */
  readyTitle: t`Make sure everyone is ready`,
  /** DRAFT (2026-12-10): the line under "Make sure everyone is ready". */
  readyBody: t`Everyone in the call is told it is being recorded. Ask them before you start.`,
  /** spec 2026-12-10: the confirm's start button. */
  start: t`Start`,
  /** DRAFT (2026-12-10): the bottom bar's ⋮ button, whose menu holds Record. */
  moreOptions: t`More options`,
  /** DRAFT (2026-12-10): the Record panel (spec: our own words, not Meet's). */
  panelTitle: t`Record this call`,
  panelBody: t`Each person is recorded on their own computer and the recording is put together after the call. Everyone in the call can download it for 90 days.`,
  startRecording: t`Start recording`,
  /** DRAFT (2026-12-10): the panel while a recording runs. */
  panelLive: t`This call is being recorded.`,
  /** Founder-approved 2026-12-14: the panel on a call whose host is on the free plan (the host also gets the upgrade button). */
  planHost: t`Video recording is part of Premium.`,
  planOther: t`The host's free plan doesn't include video recording.`,
  closePanel: t`Close recording`,
  /** DRAFT (2026-12-10): the shrunk labels' list title and the button that opens it. */
  callActivity: t`Call activity`,
  /** P1853: the shrunk corner's name says what is on, in the labels' own words. */
  showActivity: (on: string[]) => t`${on.join(', ').replace(/…$/, '')}. Show call activity`,
  /** spec 2026-12-08: "Also start a transcript", ticked by default; on and locked while transcription runs. */
  alsoTranscribe: t`Also AI transcribe`, // P1857 D32 (founder's words; confirmed before ship)
  /** spec 2026-12-08 (b): what everyone already in the call sees, with Stop. */
  startedBy: (name: string) => t`${name} started recording`,
  /** spec 2026-12-08: stopping the recording asks this (default: keep transcribing). */
  alsoStopTranscribing: t`Also stop transcribing?`,
  /** spec 2026-12-08 (c): anyone can stop it for everyone, behind a one-tap confirm. Mirrors the transcription question. */
  stopQuestion: t`This stops the recording for everyone. Stop?`,
  stop: t`Stop`,
  cancel: t`Cancel`,
  stopping: t`Stopping…`,
  /** DRAFT: the stop question when the server could not be told (this device has stopped). */
  stopFailed: t`Couldn't stop the recording for everyone. Try again.`,
  /** The Recording row while devices upload, then (P1853, founder) while the server joins the video. */
  stillArriving: (n: number, m: number) => t`Uploading (${n} of ${m} done)`,
  processing: t`Processing video`,
  /** DRAFT (founder decision open): the Record control on a phone or tablet (spec "Two parts" example wording). */
  phoneUnavailable: t`Recording isn't available on phones yet`,
  /** DRAFT: a phone's notice adds that the phone itself is not recorded. */
  phoneNotRecorded: t`This phone is not recorded`,
  /** DRAFT: closes the phone's not-available message. */
  gotIt: t`OK`,
  /** DRAFT: a device that could not record (old browser, a 4th device, no sound, storage full). */
  notRecordedHere: t`Not recorded on this device`,
  /** Founder 2026-12-14: what is left to upload after a call. */
  uploadingTitle: t`Uploading your recording`,
  /** P1853 (founder): the bar shows how far, the words only how long. */
  timeLeft: (minutes: number) => {
    const h = Math.floor(minutes / 60);
    const min = minutes % 60;
    if (h > 0 && min > 0) return t`about ${h} h ${min} min left`;
    return h > 0 ? t`about ${h} h left` : t`about ${min} min left`;
  },
  /** Some of it is only in this tab's memory (the browser's storage is full or blocked). */
  uploadingBodyUnsaved: t`Keep this tab open until it's done. This browser couldn't save all of it, so closing the tab would lose part of your recording.`,
  uploadingBody: t`Keep this tab open. If you close it, the upload continues next time you open ClarityPledge in this browser.`,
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
  /** Founder 2026-12-14: the Recording row under a call line: Download opens the list of videos. */
  download: t`Download`,
  downloadStarting: t`Starting download…`,
  everyoneTogether: t`Everyone together`,
  separateVideos: t`Separate videos`,
  /** A separate video whose person the chat no longer knows. */
  someone: t`Someone`,
  /** DRAFT: a Download press whose link could not be signed (review r1). */
  downloadFailed: t`Couldn't start the download. Try again.`,
  /** DRAFT: the call line when the combine gave up after its tries (review r1, instead of "still arriving"). */
  combineFailed: t`This recording couldn't be put together.`,
  /** DRAFT: the starter's Delete on the call line, and its confirm (spec §7, Delete is the starter's only). */
  deleteRecording: t`Delete recording`,
  deleteQuestion: t`Delete this recording for everyone?`,
  deleteBody: t`It cannot be recovered.`,
  deleteConfirm: t`Delete`,
  deleting: t`Deleting…`,
  deleteFailed: t`Couldn't delete it. Try again.`,
  /** spec Risks: no IndexedDB (private browsing) or a full one. Wording from the spec. */
  mayNotSurvive: t`Recording may not survive closing this tab`,
} as const));
