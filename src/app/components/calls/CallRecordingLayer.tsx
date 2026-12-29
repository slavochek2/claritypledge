/**
 * @file CallRecordingLayer.tsx
 * @description P1799: what the call provider shows for studio recording outside the call screen: the sign-out
 * question while video is still uploading, and the notice before joining a call that is already recording (spec 2026-12-08 (b)).
 */
import type { UploadProgress } from '@/app/contexts/use-call-recording';
import type { RecordingJoinNoticeState } from '@/app/contexts/use-recording-join-notice';
import { RecordingJoinNotice, RecordingSignOutQuestion } from './RecordingNoticeDialogs';

export function CallRecordingLayer({ uploads, joinNotice, onPhone, held = false }: {
  uploads: UploadProgress;
  joinNotice: RecordingJoinNoticeState;
  onPhone: boolean;
  /** P1809 D14: a guest's device records nothing, on a computer too. */
  held?: boolean;
}) {
  return (
    <>
      <RecordingSignOutQuestion pending={uploads.pendingSegments > 0} unsaved={uploads.unsaved} />
      <RecordingJoinNotice ask={joinNotice.ask} onPhone={onPhone} held={held} onAnswer={joinNotice.answer} />
    </>
  );
}
