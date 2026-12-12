/**
 * @file CallRecordingLayer.tsx
 * @description P1799: what the call provider shows for studio recording outside the call screen: the upload card after
 * a call (spec §6, with the leave warning), the sign-out question while video is still sending, and the notice before
 * joining a call that is already recording (spec 2026-12-08 (b)).
 */
import type { UploadProgress } from '@/app/contexts/use-call-recording';
import type { RecordingJoinNoticeState } from '@/app/contexts/use-recording-join-notice';
import { RecordingUploadNotice } from './RecordingUploadNotice';
import { RecordingJoinNotice, RecordingSignOutQuestion } from './RecordingDialogs';

export function CallRecordingLayer({ uploads, inCall, screenOpen, joinNotice, onPhone }: {
  uploads: UploadProgress;
  inCall: boolean;
  /** The call screen is open over the page after a call (Leave, or an end message); not while ringing out, whose controls
   *  the card would cover. */
  screenOpen: boolean;
  joinNotice: RecordingJoinNoticeState;
  onPhone: boolean;
}) {
  return (
    <>
      {/* Rejoin can ask over the left-call screen: the card then goes back under the question. */}
      <RecordingUploadNotice uploads={uploads} inCall={inCall} overScreen={screenOpen && !joinNotice.ask} />
      <RecordingSignOutQuestion pending={uploads.pendingSegments > 0} />
      <RecordingJoinNotice ask={joinNotice.ask} onPhone={onPhone} onAnswer={joinNotice.answer} />
    </>
  );
}
