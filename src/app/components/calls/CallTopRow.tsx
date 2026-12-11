/**
 * @file CallTopRow.tsx
 * @description A one-on-one call's top row (split from
 * CallScreen.tsx, quality ratchet).
 */
import type { CallContextValue } from '@/app/contexts/call-context';
import { MinimiseButton, PopOutButton } from './call-top-buttons';
import { CallActivityLabels } from './CallActivityLabels';
import type { useCallTranscribe } from './use-call-transcribe';

/** P1783: a one-on-one call's top row: Minimise on the left, the pills beside it. P1799 (founder 2026-12-09): "Recording"
 *  beside the transcription pill, styled the same. */
export function DirectPillRow({ topHeader, minimise, recording, tr, barVisible, stopOther }: {
  topHeader: string;
  minimise: () => void;
  recording: CallContextValue['recording'];
  tr: ReturnType<typeof useCallTranscribe>;
  barVisible: boolean;
  stopOther: (() => void) | undefined;
}) {
  return (
    <div data-testid="call-direct-pill-row" className={`flex min-h-11 shrink-0 items-center justify-between gap-1 px-1.5 sm:gap-2 sm:px-3 ${topHeader}`}>
      <div className="flex shrink-0 gap-1" data-testid="call-minimise-column"><MinimiseButton onClick={minimise} /><PopOutButton /></div>
      {/* P1799 (founder 2026-12-10, as Meet): the labels sit on the right and shrink to icons after a few seconds. */}
      <div className="flex min-w-0 flex-1 items-center justify-end">
        <CallActivityLabels recording={recording} transcribe={tr.transcribe ?? null} barVisible={barVisible} onOpenRoom={minimise} onStopTranscribing={tr.transcribe?.on ? tr.transcribe.stop : stopOther} />
      </div>
    </div>
  );
}
