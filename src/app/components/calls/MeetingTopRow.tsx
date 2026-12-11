/**
 * @file MeetingTopRow.tsx
 * @description P1825 §6: a meeting call's top bar is one row: Minimise, Pop out, the title (with the host's (i)) and the timer
 * under it, then on the right the host's waiting chip (while someone waits) and the people button. Below `sm` the title
 * truncates first and the chip shows an icon and the number. The transcribing pill, and the line that another person is
 * transcribing, wrap onto a second line of the same bar on a phone (so Stop and Join stay reachable) and sit in the row from
 * `sm`. One-on-one, group and event calls keep their own top bars.
 */
import type { ReactNode } from 'react';
import type { CallContextValue } from '@/app/contexts/call-context';
import { useRoomCapture } from '@/app/contexts/room-capture-context';
import { LiveSessionAnnouncer } from '@/app/components/session/LiveSessionText';
import { MeetingCallTitle } from '@/app/pages/chat/meeting/MeetingCallExtras';
import { MeetingWaitingChip } from '@/app/pages/chat/meeting/MeetingWaitingChip';
import { LiveLine, MinimiseButton, PopOutButton } from './call-top-buttons';
import { CallActivityLabels } from './CallActivityLabels';
import { recordingShown } from './recording-actions';
import type { ScreenModel } from './call-screen-model';
import type { useCallTranscribe } from './use-call-transcribe';

export function MeetingTopRow({ topHeader, model, barVisible, tr, minimise, people, recording }: {
  /** P1799: this device's part in the call's studio recording. */
  recording: CallContextValue['recording'];
  topHeader: string;
  model: ScreenModel;
  barVisible: boolean;
  tr: ReturnType<typeof useCallTranscribe>;
  minimise: () => void;
  people: ReactNode;
}) {
  const { roomId, endMyCapture } = useRoomCapture();
  const stopOther = roomId ? () => endMyCapture(roomId, { stop: true }) : undefined;
  return (
    <div data-testid="call-meeting-top-row" className={`flex min-h-11 shrink-0 flex-wrap items-center gap-x-1 gap-y-1 px-1.5 sm:flex-nowrap sm:gap-x-2 sm:px-3 ${topHeader}`}>
      <div className="flex shrink-0 gap-1" data-testid="call-minimise-column"><MinimiseButton onClick={minimise} /><PopOutButton /></div>
      <div className="min-w-0 flex-1 px-1 text-left" data-testid="call-meeting-title-block">
        <MeetingCallTitle name={model.name} conversationId={model.conversationId} chat={model.chat} start />
        <p role="status" className="min-h-5 truncate text-sm tabular-nums text-white/75" data-testid="call-screen-status">{model.status}</p>
        <LiveSessionAnnouncer name={tr.otherName} />
      </div>
      {/* P1799: on a phone the labels sit at the right edge, so their open list never runs off the left of the screen. */}
      {(barVisible || recordingShown(recording)) && (
        <div className="order-last flex w-full min-w-0 justify-end sm:order-none sm:w-auto sm:max-w-[40%]">
          <CallActivityLabels recording={recording} transcribe={tr.transcribe ?? null} barVisible={barVisible} onOpenRoom={minimise} onStopTranscribing={tr.transcribe?.on ? tr.transcribe.stop : stopOther} />
        </div>
      )}
      {tr.otherName && (
        <div className="order-last w-full sm:order-none sm:w-auto">
          <LiveLine name={tr.otherName} onJoin={tr.transcribe?.start} starting={tr.transcribe?.starting} />
        </div>
      )}
      <div className="flex shrink-0 items-center justify-end gap-1.5">
        <MeetingWaitingChip />
        <div className="flex justify-end" data-testid="call-people-column">{people}</div>
      </div>
    </div>
  );
}
