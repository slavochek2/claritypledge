/**
 * @file CallMoreSheet.tsx
 * @description P1857 (D17, D18): what the bottom row has no room for. Transcription, recording, sharing the screen where
 * a phone allows it, Pop out on a desktop, devices and finished rounds. A Stop that reaches everyone asks first here too.
 */
import { LanguageRow } from '@/i18n/language-select';
import { useLanguage } from '@/i18n/use-language';
import { useState } from 'react';
import { Captions, Circle, CircleHelp, Columns2, History, MonitorUp, MonitorX, PictureInPicture2, Settings2, Square, UsersRound } from 'lucide-react';
import { setDuoLayout, useDuoLayout } from '../duo-layout';
import type { CallContextValue } from '@/app/contexts/call-context';
import type { ListeningGameState } from '@/app/hooks/use-listening-game';
import { useMediaQuery } from '@/app/hooks/use-media-query';
import { ConfirmStopDialog } from '@/app/components/session/confirm-stop-dialog';
import { useStopQuestion } from '@/app/components/session/confirm-stop';
import { TRANSCRIBE_STARTING } from '@/app/components/session/capture-copy';
import { ROOM_CALL_COPY } from '@/app/pages/chat/call/call-room-copy';
import { CALL_SCREEN_COPY } from '@/app/pages/chat/call/call-screen-copy';
import { LISTENING_GAME_UI } from '@/app/pages/chat/call/call-listening-copy';
import type { TranscribeAction } from '../CallControls';
import { BREAKOUT_COPY } from '../breakout/breakout-copy';
import { BreakoutPanel } from '../breakout/BreakoutPanel';
import { useBreakoutGate, type BreakoutGate } from '../breakout/use-breakout-gate';
import type { ChatAuthor } from '@/app/data/chat-ui-helpers';
import { callDeviceActions } from '../call-device-actions';
import { DeviceLists } from '../DeviceMenu';
import { RecordingUnavailableDialog, StopRecordingDialog } from '../RecordingDialogs';
import { RECORDING_COPY } from '../recording-copy';
import { stopBoth } from '../recording-actions';
import { openFloatingWindow, useFloatingWindowAvailable } from '../floating-window-store';
import { useStopAsking } from '../use-stop-asking';
import { CallSheet, SheetRow } from './CallSheet';
import { finishedRounds } from './room-step';
import type { RoomSheets } from './use-room-sheets';

const ICON = 'h-5 w-5';

function TranscriptionRow({ transcribe, onDone }: { transcribe: TranscribeAction; onDone: () => void }) {
  useLanguage();
  const question = useStopQuestion(transcribe.stop);
  const busy = transcribe.starting || Boolean(transcribe.stopping) || question.checking;
  return (
    <>
      <SheetRow testId="more-transcription" icon={<Captions className={ICON} />} label={CALL_SCREEN_COPY.transcription} value={transcribe.starting ? TRANSCRIBE_STARTING : transcribe.on ? CALL_SCREEN_COPY.on : CALL_SCREEN_COPY.off} disabled={busy} onClick={() => { if (transcribe.on) void question.ask(); else transcribe.askStart(onDone); }} />
      <ConfirmStopDialog open={question.open} onOpenChange={question.setOpen} onStop={transcribe.stop} />
    </>
  );
}

/** As Google Meet: Start recording opens the Record panel; while one runs the row stops it, and asks first. */
function RecordingRow({ recording, transcribe, onRecord, onDone }: { recording: NonNullable<CallContextValue['recording']>; transcribe: TranscribeAction | null; onRecord: () => void; onDone: () => void }) {
  useLanguage();
  const [unavailable, setUnavailable] = useState(false);
  const [stopping, setStopping] = useStopAsking(recording);
  const live = recording.snapshot.live !== null;
  const pick = () => {
    if (live) {
      // In the 3 s countdown it cancels at once, as the label does.
      if (recording.snapshot.mine.kind === 'countdown') { void recording.stop(); onDone(); } else setStopping(true);
    } else if (recording.canRecord) onRecord();
    else setUnavailable(true);
  };
  return (
    <>
      <SheetRow testId="call-more-record" icon={live ? <Square className={`${ICON} fill-current text-red-600`} /> : <Circle className={`${ICON} text-red-600`} />} label={live ? RECORDING_COPY.stopRecording : RECORDING_COPY.record} onClick={pick} />
      <StopRecordingDialog open={stopping} onOpenChange={setStopping} transcribing={!!transcribe?.on} onStop={(also) => stopBoth(recording, transcribe, also)} />
      <RecordingUnavailableDialog open={unavailable} onOpenChange={setUnavailable} />
    </>
  );
}

/** D35: switches this device between the other person large and side by side. */
function SideBySideRow({ onDone }: { onDone: () => void }) {
  useLanguage();
  const layout = useDuoLayout();
  const on = layout === 'side-by-side';
  return <SheetRow testId="more-side-by-side" icon={<Columns2 className={ICON} />} label={CALL_SCREEN_COPY.sideBySide} value={on ? CALL_SCREEN_COPY.on : CALL_SCREEN_COPY.off} onClick={() => { setDuoLayout(on ? 'spotlight' : 'side-by-side'); onDone(); }} />;
}

function MoreList({ ctx, transcribe, listening, userId, isDesktop, sheets, onRecord, onReviewPrinciple, duoSwitch, gate }: Props & { gate: BreakoutGate }) {
  useLanguage();
  // A computer, however narrow its window: what decides is the mouse, not the width.
  const withMouse = useMediaQuery('(pointer: fine)');
  const popOut = useFloatingWindowAvailable() && (isDesktop || withMouse);
  const { call, recording } = ctx;
  return (
    <div className="divide-y" data-testid="call-more-menu">
      {/* D85: muted while someone else transcribes, there is nothing to start; unmuting joins by itself. */}
      {transcribe && !transcribe.held && <TranscriptionRow transcribe={transcribe} onDone={sheets.close} />}
      {recording && (recording.canRecord || recording.onPhone) && <RecordingRow recording={recording} transcribe={transcribe} onRecord={() => { sheets.hide(); onRecord(); }} onDone={sheets.close} />}
      {gate && <SheetRow testId="more-breakouts" icon={<UsersRound className={ICON} />} label={BREAKOUT_COPY.title} onClick={() => sheets.show('breakouts')} />}
      {!isDesktop && (call.canShare || call.sharing) && (
        <SheetRow testId="more-share" icon={call.sharing ? <MonitorX className={ICON} /> : <MonitorUp className={ICON} />} label={call.sharing ? ROOM_CALL_COPY.stopSharing : ROOM_CALL_COPY.shareScreen} disabled={call.sharePending} onClick={() => { void call.toggleShare(); sheets.close(); }} />
      )}
      {duoSwitch && <SideBySideRow onDone={sheets.close} />}
      {popOut && <SheetRow testId="call-pop-out" icon={<PictureInPicture2 className={ICON} />} label={CALL_SCREEN_COPY.popOut} onClick={() => { sheets.close(); openFloatingWindow(); }} />}
      {callDeviceActions(call) && <SheetRow testId="more-devices" icon={<Settings2 className={ICON} />} label={CALL_SCREEN_COPY.devices} onClick={() => sheets.show('devices')} />}
      {listening.enabled && <SheetRow testId="more-rounds" icon={<History className={ICON} />} label={LISTENING_GAME_UI.myRounds} value={String(finishedRounds(listening, userId).length)} onClick={() => sheets.show('rounds')} />}
      {/* D131: what the mark on your own picture opens, wherever that picture has none. */}
      {listening.enabled && <SheetRow testId="more-review-principle" icon={<CircleHelp className={ICON} />} label={LISTENING_GAME_UI.reviewPrinciple} onClick={() => { sheets.close(); onReviewPrinciple(); }} />}
      <LanguageRow place="call" className="px-4" />
    </div>
  );
}

function RoundsList({ listening, userId, authorNames, onOpenRound }: Pick<Props, 'listening' | 'userId' | 'authorNames' | 'onOpenRound'>) {
  useLanguage();
  const rounds = finishedRounds(listening, userId);
  const nameOf = (id: string) => authorNames[id] ?? LISTENING_GAME_UI.someone;
  if (rounds.length === 0) return <p className="p-4 text-sm text-muted-foreground">{LISTENING_GAME_UI.noRounds}</p>;
  return (
    <ul className="divide-y">
      {rounds.map((r) => (
        <li key={r.id}>
          <button type="button" data-testid="my-round" disabled={!r.threadRootId} onClick={() => { if (r.threadRootId) onOpenRound(r.threadRootId); }} className="block min-h-[52px] w-full px-4 py-2.5 text-left text-sm hover:bg-muted focus-visible:bg-muted focus-visible:outline-none">
            <span className="block font-medium">{LISTENING_GAME_UI.understands(nameOf(r.listenerId), nameOf(r.speakerId))}</span>
            <span className="block text-muted-foreground">{LISTENING_GAME_UI.sharedUnderstanding} {Math.min(r.speakerSlider ?? 0, r.listenerSlider ?? 0)}/10</span>
          </button>
        </li>
      ))}
    </ul>
  );
}

interface Props {
  ctx: CallContextValue;
  transcribe: TranscribeAction | null;
  listening: ListeningGameState;
  userId: string;
  authorNames: Record<string, string>;
  authors?: Record<string, ChatAuthor>;
  /** P1908: the chat's kind decides whether the call can have breakout rooms. */
  chatKind?: string;
  isDesktop: boolean;
  sheets: RoomSheets;
  onRecord: () => void;
  onReviewPrinciple: () => void;
  onOpenRound: (rootId: string) => void;
  /** D35: a desktop call of two, outside a round and with no screen shared. Absent: no switch. */
  duoSwitch?: boolean;
}

export function CallMoreSheet(props: Props) {
  useLanguage();
  const { sheets, isDesktop, ctx } = props;
  const devices = callDeviceActions(ctx.call);
  const gate = useBreakoutGate(ctx.callId ?? null, props.chatKind, ctx.held === true, sheets.open === 'more');
  const frame = { isDesktop, onClose: sheets.close };
  if (sheets.open === 'devices' && devices) return <CallSheet key="devices" title={CALL_SCREEN_COPY.devices} testId="call-sheet-devices" {...frame}><div className="p-2"><DeviceLists sections={['mic', 'cam']} actions={devices} /></div></CallSheet>;
  if (sheets.open === 'rounds') return <CallSheet key="rounds" title={LISTENING_GAME_UI.myRounds} testId="call-sheet-rounds" {...frame}><RoundsList {...props} /></CallSheet>;
  if (sheets.open === 'breakouts') return ctx.breakouts && ctx.callId ? <BreakoutPanel key={ctx.callId} b={ctx.breakouts} callId={ctx.callId} me={props.userId} tiles={ctx.call.tiles} authors={props.authors} upgrade={gate === 'upgrade'} host={gate !== null || ctx.breakouts.isHost} {...frame} /> : null;
  if (sheets.open) return <CallSheet key="more" title={CALL_SCREEN_COPY.more} testId="call-sheet-more" {...frame}><MoreList {...props} gate={gate} /></CallSheet>;
  return null;
}
