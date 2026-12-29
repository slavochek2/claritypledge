/**
 * @file CallActivityLabels.tsx
 * @description P1799 (founder 2026-12-10, as Google Meet): the call's "Transcribing" and "Recording" labels, on the right
 * of the top row, Recording after Transcribing (the founder's arrow). They show in full when something starts or changes,
 * then shrink to one small wave after 5 s (P1853); pressing it opens "Call activity", the same labels one per row, each with its
 * Stop; with a mouse, hovering it opens it too and leaving closes it, unless it was pressed. A label keeps its full size while it has something to say: a transcription warning (Reconnect mic among them), the
 * recording's 3 s countdown, or its note ("Not recorded on this device").
 *
 * The labels stay mounted in one place whether shrunk or not, so a Stop question open in one of them survives the shrink.
 *
 * P1857 round 7, D103: on a phone (`markOnly`) the transcription is only ever the small mark beside the time, never a label
 * over the pictures: a warning ("Live text stalled", "Mic lost") colours the mark and is read out, and pressing the mark
 * opens the list with Stop, Open room and Reconnect mic. The recording's countdown and note still show in full there.
 *
 * P1909: while a phone's controls are hidden (`onShowControls`) all of this stays, and pressing the mark brings them back.
 */
import { useLanguage } from '@/i18n/use-language';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ChevronDown, TriangleAlert } from 'lucide-react';
import { cn } from '@/lib/utils';
import type { CallRecording } from '@/app/contexts/use-call-recording';
import { SHORT, useCaptureStatus, type CaptureStatusKind } from '@/app/components/session/capture-status';
import type { TranscribeAction } from './CallControls';
import { CallRecordingPill, StopRecordingQuestion } from './CallRecordingControls';
import { CallTranscribePill } from './CallTranscribePill';
import { useStopAsking } from './use-stop-asking';
import { CallWave } from './CallWave';
import { RECORDING_COPY } from './recording-copy';
import { recordingNeedsFull, recordingShown } from './recording-actions';
import { HOVER_CLOSE_MS, useShrinkAfter } from './use-shrink-after';
import { useDrawn } from './room/hidden-controls-context';
import { LEVEL_WITH_CHECK } from './room/room-style';
import { CALL_SCREEN_COPY } from '@/app/pages/chat/call/call-screen-copy';

const OPEN_DIALOG = '[role="dialog"][data-state="open"],[role="alertdialog"][data-state="open"]';

/** Closes the open list on Escape or a press outside it. A press inside a dialog (a Stop question) is not outside.
 *  Escape gives focus back to the wave when it was inside the list. */
function useCloseOutside(open: boolean, root: React.RefObject<HTMLDivElement | null>, close: () => void) {
  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      const t = e.target;
      if (!(t instanceof Element)) return;
      if (root.current?.contains(t) || t.closest('[role="dialog"],[role="alertdialog"]')) return;
      close();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || document.querySelector(OPEN_DIALOG)) return;
      e.stopPropagation();
      if (root.current?.contains(document.activeElement)) root.current.querySelector<HTMLElement>('[data-testid="call-activity-toggle"]')?.focus();
      close();
    };
    document.addEventListener('pointerdown', onDown, true);
    window.addEventListener('keydown', onKey, true);
    return () => {
      document.removeEventListener('pointerdown', onDown, true);
      window.removeEventListener('keydown', onKey, true);
    };
  }, [open, root, close]);
}

/** Transcription that is held: its wave stands still, so a muted person is not shown a moving "Transcribing" (P1853). */
const HELD: ReadonlySet<CaptureStatusKind> = new Set<CaptureStatusKind>(['paused', 'autoPaused', 'muted', 'stopping']);

/** P1853: one gray wave for whatever runs, transcription or recording; the button's name says which, in the labels' own words. */
function ShrunkToggle({ transcription, recording, open, onToggle, warn = false, onShowControls }: { transcription: CaptureStatusKind | null; recording: boolean; open: boolean; onToggle: () => void; warn?: boolean; onShowControls?: () => void }) {
  useLanguage();
  const running = [...(transcription ? [SHORT[transcription]] : []), ...(recording ? [RECORDING_COPY.recording] : [])];
  const name = onShowControls ? `${running.join(', ')}. ${CALL_SCREEN_COPY.showControls}` : RECORDING_COPY.showActivity(running);
  const moving = recording || (transcription !== null && !HELD.has(transcription));
  return (
    <button
      type="button"
      data-testid="call-activity-toggle"
      aria-label={name}
      title={name}
      aria-expanded={onShowControls ? undefined : open}
      onClick={onShowControls ?? onToggle}
      data-top-mark
      data-warn={warn || undefined}
      className={cn('group pointer-events-auto inline-flex min-h-11 items-center rounded-full text-white focus-visible:outline-none', onShowControls && cn('px-2.5', LEVEL_WITH_CHECK))}
    >
      {/* P1957: with the controls hidden it is drawn as tall as the check mark on the picture beside it (OptInMark's h-5); what is pressed stays 44 px. */}
      <span
        data-testid="call-activity-drawn"
        className={cn('inline-flex items-center rounded-full backdrop-blur transition-colors group-focus-visible:ring-2 group-focus-visible:ring-white', onShowControls ? 'h-5 gap-1 px-1.5' : 'h-11 gap-2 px-3', warn ? 'bg-blue-600 group-hover:bg-blue-700' : 'bg-black/40 group-hover:bg-black/55')}
      >
        {warn && <TriangleAlert className={onShowControls ? 'h-3 w-3' : 'h-4 w-4'} aria-hidden="true" />}
        <CallWave moving={moving} testId="call-activity-wave" />
        <ChevronDown className={cn('transition-transform', onShowControls ? 'h-3 w-3' : 'h-4 w-4', open && 'rotate-180')} aria-hidden="true" />
      </span>
    </button>
  );
}

const LIST = 'pointer-events-auto absolute right-0 top-full z-40 mt-2 flex w-max max-w-[calc(100vw-1rem)] flex-col items-stretch gap-2 rounded-2xl bg-neutral-800 p-3 shadow-xl ring-1 ring-white/10';

/** What the full-size labels stand under: the top bar, or the line about someone else's transcription with its Join. */
type LabelsBelow = 'bar' | 'join-line' | 'edge' | undefined;

const LABELS_TOP = {
  bar: 'top-[calc(26px+var(--round-line,0px)+var(--shared-line,0px))]',
  'join-line': 'top-[calc(78px+var(--round-line,0px)+var(--shared-line,0px))]',
  /** The controls are hidden: right under the top edge, below the marks and the lines that stay (P1909). */
  edge: 'top-[calc(0.25rem+var(--join-line,0px)+var(--top-marks,0px)+var(--shared-line,0px))]',
} as const;

/** One element in both states, the title's slot always there, so the labels are never remounted by a shrink. */
/** Review round 8: on a phone with someone else's recording note standing apart under the bar (26px, or 78px under the Join line, 44px
 *  tall), the open list starts under that note instead of covering it. The note stays where it is, so its Stop and its question do too. */
const LIST_REST = 'pointer-events-auto absolute right-0 z-40 flex w-max max-w-[calc(100vw-1rem)] flex-col items-stretch gap-2 rounded-2xl bg-neutral-800 p-3 shadow-xl ring-1 ring-white/10';
const listUnderNote = (below: LabelsBelow) =>
  `${LIST_REST} ${below === 'join-line' ? 'top-[calc(130px+var(--round-line,0px)+var(--shared-line,0px))]' : 'top-[calc(78px+var(--round-line,0px)+var(--shared-line,0px))]'}`;

function Labels({ shrunk, open, below, underNote = false, children }: { shrunk: boolean; open: boolean; below: LabelsBelow; underNote?: boolean; children: ReactNode }) {
  useLanguage();
  return (
    <div
      data-testid={shrunk ? 'call-activity-list' : 'call-activity-labels'}
      role="group"
      aria-label={RECORDING_COPY.callActivity}
      className={!shrunk ? below ? `absolute right-0 ${LABELS_TOP[below]} flex w-max max-w-[calc(100vw-1rem)] flex-col items-end gap-1` : 'flex min-w-0 flex-wrap items-center justify-end gap-1' : open ? underNote ? listUnderNote(below) : LIST : 'hidden'}
    >
      {shrunk && <p className="px-1 text-sm font-semibold text-white">{RECORDING_COPY.callActivity}</p>}
      {children}
    </div>
  );
}

/** The shrunk labels' list: opened by a press (stays until pressed again or Escape) or by a mouse resting on it. */
function useActivityList(shrunk: boolean, root: React.RefObject<HTMLDivElement | null>) {
  const [open, setOpen] = useState(false);
  // Opened by hovering (closes when the pointer leaves) rather than pressed (stays until pressed again or Escape). A ref, not
  // state: a press in the same moment as the hover must see it (round 7's walk: the press closed what the hover had just opened).
  const byHover = useRef(false);
  // Review r1: the list closes when the labels grow again, so the next shrink does not open it by itself.
  if (!shrunk && open) setOpen(false);
  const close = () => { byHover.current = false; setOpen(false); };
  const leaving = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (leaving.current) clearTimeout(leaving.current); }, []);
  const hover = (e: React.PointerEvent, entering: boolean) => {
    if (e.pointerType !== 'mouse' || !shrunk) return;
    if (leaving.current) { clearTimeout(leaving.current); leaving.current = null; }
    if (entering && !open) { setOpen(true); byHover.current = true; }
    // Review r2: not at once (the gap to the list), and never behind a Stop question the list opened.
    if (!entering && byHover.current) {
      leaving.current = setTimeout(() => {
        leaving.current = null;
        if (!document.querySelector(OPEN_DIALOG)) close();
      }, HOVER_CLOSE_MS);
    }
  };
  const toggle = () => {
    // Pressing a list that hovering opened keeps it open (pinned); otherwise pressing opens or closes it.
    if (byHover.current) { byHover.current = false; setOpen(true); return; }
    setOpen((o) => !o);
  };
  useCloseOutside(open && shrunk, root, close);
  return { open, hover, toggle };
}

/** Whether the labels are shrunk to the mark, and whether the mark warns. A desktop shrinks after 5 s and holds a warning
 *  at full size; a phone (round 7, D103) is always the mark, blue with a warning sign for a warning. A recording that needs its full words
 *  (its countdown, its note) shows them; on a phone with transcription running only the recording does, on a line of its own
 *  (`recApart`), and the transcription stays the mark (round 7 review: the note lasts the whole recording). */
function useActivityShape(recording: CallRecording | undefined, barVisible: boolean, markOnly: boolean, status: ReturnType<typeof useCaptureStatus>) {
  const recShown = recordingShown(recording);
  const needsFull = recordingNeedsFull(recording);
  const signature = `${barVisible}|${barVisible ? status.kind : ''}|${recording?.snapshot.live?.recordingId ?? ''}|${recording?.snapshot.mine.kind ?? ''}`;
  const shrinking = useShrinkAfter(signature, (barVisible && status.warn && !markOnly) || needsFull);
  const recApart = markOnly && barVisible && needsFull;
  const shrunk = (markOnly ? !needsFull || barVisible : shrinking) && (barVisible || recShown);
  return { recShown, shrunk, recApart, warn: markOnly && barVisible && status.warn };
}

export function CallActivityLabels({ recording, transcribe, barVisible, onOpenRoom, onStopTranscribing, below, markOnly = false, onShowControls }: {
  recording: CallRecording | undefined;
  transcribe: TranscribeAction | null;
  /** The transcription label is on show (this call's, or one running in another chat). */
  barVisible: boolean;
  /** null for a guest (P1809 D11): the room is outside their call screen. */
  onOpenRoom: (() => void) | null;
  onStopTranscribing: (() => unknown) | undefined;
  /** A phone: at full size the labels take a line of their own (P1857). */
  below?: LabelsBelow;
  /** A phone (round 7, D103): the transcription is only the mark, also with a warning. */
  markOnly?: boolean;
  /** The controls are hidden (P1909): pressing the mark brings them back. */
  onShowControls?: () => void;
}) {
  useLanguage();
  const status = useCaptureStatus();
  const root = useRef<HTMLDivElement>(null);
  const { recShown, shrunk, recApart, warn } = useActivityShape(recording, barVisible, markOnly, status);
  const { open, hover, toggle } = useActivityList(shrunk, root);
  const place = onShowControls ? 'edge' : below;
  useDrawn('list', open && shrunk);
  const asking = useStopAsking(recording); // review round 10: the pill moves when the labels change shape; its open question stays
  if (!barVisible && !recShown) return null;
  return (
    <div ref={root} className="pointer-events-auto relative flex min-w-0 justify-end" data-testid="call-activity" data-shrunk={shrunk}
      onPointerEnter={(e) => hover(e, true)} onPointerLeave={(e) => hover(e, false)}>
      {shrunk && <ShrunkToggle transcription={barVisible ? status.kind : null} recording={recShown} open={open} onToggle={toggle} warn={warn} onShowControls={onShowControls} />}
      {markOnly && <span role="status" data-testid="call-activity-said" className="sr-only">{warn ? status.text : ''}</span>}
      <Labels shrunk={shrunk} open={open} below={place} underNote={recApart}>
        {barVisible && <CallTranscribePill onOpenRoom={onOpenRoom} onStop={onStopTranscribing} named={shrunk} />}
        {!recApart && <CallRecordingPill recording={recording} transcribe={transcribe} underTranscribing={shrunk && barVisible} asking={asking} />}
      </Labels>
      {recApart && (
        <Labels shrunk={false} open={false} below={place}>
          <CallRecordingPill recording={recording} transcribe={transcribe} underTranscribing={false} asking={asking} />
        </Labels>
      )}
      {recording && <StopRecordingQuestion recording={recording} transcribe={transcribe} asking={asking} />}
    </div>
  );
}
