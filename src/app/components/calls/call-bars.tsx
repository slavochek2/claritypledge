/**
 * @file call-bars.tsx
 * @description The bars of a call in their slot: the way back to a minimised call (P1711 D24) and the upload of its recording
 * (P1799). P1917: loaded right after opening, like the call screen that a call is minimised from.
 */
import { CallBar } from './CallBar';
import { RecordingUploadBar } from './RecordingUploadNotice';

export default function CallBars() {
  return (
    <>
      <CallBar />
      <RecordingUploadBar />
    </>
  );
}
