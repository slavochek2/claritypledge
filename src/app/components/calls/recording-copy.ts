/**
 * @file recording-copy.ts
 * @description P1799: the words of studio recording. Lines marked "spec" are quoted from the spec's founder decisions
 * (2026-12-08, 2026-12-09). Lines marked DRAFT are founder decisions still open (spec, "FOUNDER DECISION: exit-screen
 * copy, phone notice wording ..."): shown to the founder as drafts and changed here once answered.
 */
export const RECORDING_COPY = {
  /** spec 2026-12-09: the indicator's label. */
  recording: 'Recording',
  /** spec 2026-12-08: the bottom control (its own Record button). */
  record: 'Start recording',
  stopRecording: 'Stop recording',
  starting: 'Starting…',
  /** DRAFT: the start question when the recording could not start. */
  startFailed: "Couldn't start the recording. Try again.",
  /** spec 2026-12-08 (a): starting asks first. */
  readyTitle: 'Make sure everyone is ready',
  /** DRAFT (2026-12-10): the line under "Make sure everyone is ready". */
  readyBody: 'Everyone in the call is told it is being recorded. Ask them before you start.',
  /** spec 2026-12-10: the confirm's start button. */
  start: 'Start',
  /** DRAFT (2026-12-10): the bottom bar's ⋮ button, whose menu holds Record. */
  moreOptions: 'More options',
  /** DRAFT (2026-12-10): the Record panel (spec: our own words, not Meet's). */
  panelTitle: 'Record this call',
  panelBody: 'Each person is recorded on their own computer and the recording is put together after the call. Everyone in the call can download it for 90 days.',
  startRecording: 'Start recording',
  /** DRAFT (2026-12-10): the panel while a recording runs. */
  panelLive: 'This call is being recorded.',
  /** Founder-approved 2026-12-14: the panel on a call whose host is on the free plan (the host also gets the upgrade button). */
  planHost: 'Video recording is part of Premium.',
  planOther: "The host's free plan doesn't include video recording.",
  closePanel: 'Close recording',
  /** DRAFT (2026-12-10): the shrunk labels' list title and the button that opens it. */
  callActivity: 'Call activity',
  /** P1853: the shrunk corner's name says what is on, in the labels' own words. */
  showActivity: (on: string[]) => `${on.join(', ').replace(/…$/, '')}. Show call activity`,
  /** spec 2026-12-08: "Also start a transcript", ticked by default; on and locked while transcription runs. */
  alsoTranscribe: 'Also AI transcribe', // P1857 D32 (founder's words; confirmed before ship)
  /** spec 2026-12-08 (b): what everyone already in the call sees, with Stop. */
  startedBy: (name: string) => `${name} started recording`,
  /** spec 2026-12-08: stopping the recording asks this (default: keep transcribing). */
  alsoStopTranscribing: 'Also stop transcribing?',
  /** spec 2026-12-08 (c): anyone can stop it for everyone, behind a one-tap confirm. Mirrors the transcription question. */
  stopQuestion: 'This stops the recording for everyone. Stop?',
  stop: 'Stop',
  cancel: 'Cancel',
  stopping: 'Stopping…',
  /** DRAFT: the stop question when the server could not be told (this device has stopped). */
  stopFailed: "Couldn't stop the recording for everyone. Try again.",
  /** The Recording row while devices upload, then (P1853, founder) while the server joins the video. */
  stillArriving: (n: number, m: number) => `Uploading (${n} of ${m} done)`,
  processing: 'Processing video',
  /** DRAFT (founder decision open): the Record control on a phone or tablet (spec "Two parts" example wording). */
  phoneUnavailable: "Recording isn't available on phones yet",
  /** DRAFT: a phone's notice adds that the phone itself is not recorded. */
  phoneNotRecorded: 'This phone is not recorded',
  /** DRAFT: closes the phone's not-available message. */
  gotIt: 'OK',
  /** DRAFT: a device that could not record (old browser, a 4th device, no sound, storage full). */
  notRecordedHere: 'Not recorded on this device',
  /** Founder 2026-12-14: what is left to upload after a call. */
  uploadingTitle: 'Uploading your recording',
  /** P1853 (founder): the bar shows how far, the words only how long. */
  timeLeft: (minutes: number) => {
    const h = Math.floor(minutes / 60);
    const min = minutes % 60;
    return `about ${[h > 0 && `${h} h`, (min > 0 || h === 0) && `${min} min`].filter(Boolean).join(' ')} left`;
  },
  /** Some of it is only in this tab's memory (the browser's storage is full or blocked). */
  uploadingBodyUnsaved: "Keep this tab open until it's done. This browser couldn't save all of it, so closing the tab would lose part of your recording.",
  uploadingBody: 'Keep this tab open. If you close it, the upload continues next time you open Clarity Pledge in this browser.',
  /** spec 2026-12-08 (b): someone joining a call that is already recording, before entering. */
  beingRecorded: (transcribed: boolean) => (transcribed ? 'This call is being recorded and transcribed' : 'This call is being recorded'),
  join: 'Join',
  leave: 'Leave',
  /** DRAFT: signing out while a recording is still uploading (spec §6: sign-out first asks). */
  signOutTitle: 'Your recording is still uploading',
  signOutBody: 'Sign out now and it finishes uploading the next time you sign in here.',
  signOutBodyUnsaved: "This browser couldn't save all of it, so signing out now would lose part of your recording.",
  keepSending: 'Keep uploading',
  signOutAnyway: 'Sign out',
  /** Founder 2026-12-14: the Recording row under a call line: Download opens the list of videos. */
  download: 'Download',
  downloadStarting: 'Starting download…',
  everyoneTogether: 'Everyone together',
  separateVideos: 'Separate videos',
  /** A separate video whose person the chat no longer knows. */
  someone: 'Someone',
  /** DRAFT: a Download press whose link could not be signed (review r1). */
  downloadFailed: "Couldn't start the download. Try again.",
  /** DRAFT: the call line when the combine gave up after its tries (review r1, instead of "still arriving"). */
  combineFailed: "This recording couldn't be put together.",
  /** DRAFT: the starter's Delete on the call line, and its confirm (spec §7, Delete is the starter's only). */
  deleteRecording: 'Delete recording',
  deleteQuestion: 'Delete this recording for everyone?',
  deleteBody: 'It cannot be recovered.',
  deleteConfirm: 'Delete',
  deleting: 'Deleting…',
  deleteFailed: "Couldn't delete it. Try again.",
  /** spec Risks: no IndexedDB (private browsing) or a full one. Wording from the spec. */
  mayNotSurvive: 'Recording may not survive closing this tab',
} as const;
