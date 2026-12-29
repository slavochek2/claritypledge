/**
 * @file CallRecordPanel.tsx
 * @description P1799 (founder 2026-12-10, as Google Meet's recording panel, in our own picture and words): the ⋮ menu's
 * Record opens this panel. A side panel on desktop (it takes the chat panel's place, as People does); a dialog below
 * 1024 px. It holds a picture, one line on what is recorded and where it goes, "Also transcribe" (ticked by default, on
 * and locked while transcription runs), and Start recording, which asks "Make sure everyone is ready" first. While a
 * recording runs it says so and holds Stop recording. Once Start worked it closes by itself on every screen (P1853). On a call whose host is on the free plan it says recording is part
 * of Premium instead of offering Start.
 */
import { useLanguage } from '@/i18n/use-language';
import { useEffect, useId, useRef, useState } from 'react';
import { X } from 'lucide-react';
import type { CallRecording } from '@/app/contexts/use-call-recording';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog';
import { fetchCallPlanState } from '@/app/data/plan-service';
import { UpgradePrompt } from '@/app/components/plans/upgrade-prompt';
import type { TranscribeAction } from './CallControls';
import { RECORDING_COPY } from './recording-copy';
import { startBoth, stopBoth } from './recording-actions';
import { useStopAsking } from './use-stop-asking';
import { SHEET_FRAME } from './room/room-style';
import { ReadyToRecordDialog, StopRecordingDialog } from './RecordingDialogs';

const HEAD_BTN = 'flex h-10 w-10 shrink-0 items-center justify-center rounded-full hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring';

/** Our own picture of a recorded call: two people in frames, a record mark and a sound wave. */
function RecordPicture() {
  return (
    <svg viewBox="0 0 240 140" role="img" aria-hidden="true" data-testid="record-panel-picture" className="mx-auto h-32 w-auto">
      <rect x="20" y="16" width="96" height="72" rx="10" className="fill-blue-100" />
      <circle cx="68" cy="44" r="14" className="fill-blue-500" />
      <path d="M44 88c4-16 14-24 24-24s20 8 24 24z" className="fill-blue-500" />
      <rect x="124" y="16" width="96" height="72" rx="10" className="fill-slate-200" />
      <circle cx="172" cy="44" r="14" className="fill-slate-500" />
      <path d="M148 88c4-16 14-24 24-24s20 8 24 24z" className="fill-slate-500" />
      <circle cx="34" cy="116" r="9" className="fill-none stroke-red-500" strokeWidth="3" />
      <circle cx="34" cy="116" r="4" className="fill-red-500" />
      <path
        d="M56 116h10l6-12 8 24 8-20 8 16 8-12 8 8 8-14 8 20 8-16 8 10 8-6h44"
        className="fill-none stroke-blue-500"
        strokeWidth="3"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function StartPart({ recording, transcribe, onStarted }: { recording: CallRecording; transcribe: TranscribeAction | null; onStarted?: () => void }) {
  useLanguage();
  const [also, setAlso] = useState(true);
  const [asking, setAsking] = useState(false);
  const boxId = useId();
  const transcribing = !!transcribe?.on;
  return (
    <>
      {/* P1857 D85: muted while someone else transcribes, there is nothing to start. */}
      {!transcribe?.held && <label htmlFor={boxId} className="flex min-h-10 items-center gap-3 text-sm">
        <Checkbox
          id={boxId}
          checked={transcribing || also}
          disabled={transcribing}
          onCheckedChange={(v) => setAlso(v === true)}
          data-testid="record-also-transcribe"
        />
        {RECORDING_COPY.alsoTranscribe}
      </label>}
      <Button className="min-h-11 w-full rounded-full" data-testid="record-panel-start" onClick={() => setAsking(true)}>
        {RECORDING_COPY.startRecording}
      </Button>
      <ReadyToRecordDialog open={asking} onOpenChange={setAsking} onStart={async () => {
        const ok = await startBoth(recording, transcribe, !transcribing && also);
        if (ok) onStarted?.();
        return ok;
      }} />
    </>
  );
}

function LivePart({ recording, transcribe }: { recording: CallRecording; transcribe: TranscribeAction | null }) {
  useLanguage();
  const [asking, setAsking] = useStopAsking(recording);
  // During this device's 3 s countdown Stop cancels at once with no question (spec §1), as on the label.
  const counting = recording.snapshot.mine.kind === 'countdown';
  return (
    <>
      <p className="text-center text-sm font-medium" role="status" data-testid="record-panel-live">{RECORDING_COPY.panelLive}</p>
      <Button variant="outline" className="min-h-11 w-full rounded-full" data-testid="record-panel-stop" onClick={() => (counting ? void recording.stop().catch(() => false) : setAsking(true))}>
        {RECORDING_COPY.stopRecording}
      </Button>
      <StopRecordingDialog
        open={asking}
        onOpenChange={setAsking}
        transcribing={!!transcribe?.on}
        onStop={(alsoStop) => stopBoth(recording, transcribe, alsoStop)}
      />
    </>
  );
}

type PlanLimit = 'host' | 'other' | null;
/** A plan read slower than this leaves Start; a late answer still replaces it. */
const PLAN_READ_MS = 3000;

/**
 * Recording is Premium by the call's host. Read when the panel opens ('reading' until then, so Start never flashes up
 * and goes); a read that fails leaves Start, and the database's own refusal of it says the same.
 */
function usePlanLimit(recording: CallRecording, conversationId?: string) {
  const [limit, setLimit] = useState<PlanLimit | 'reading'>(conversationId ? 'reading' : null);
  useEffect(() => {
    if (!conversationId) return;
    let here = true;
    setLimit('reading');
    const giveUp = setTimeout(() => setLimit((l) => (l === 'reading' ? null : l)), PLAN_READ_MS);
    fetchCallPlanState(conversationId).then(
      (s) => { if (here) setLimit(s.host_limited ? (s.is_host ? 'host' : 'other') : null); },
      () => { if (here) setLimit(null); },
    );
    return () => { here = false; clearTimeout(giveUp); };
  }, [conversationId]);
  const start: CallRecording['start'] = async () => {
    const r = await recording.start();
    if (!r.ok && r.reason === 'plan_host') setLimit('host');
    if (!r.ok && r.reason === 'plan_other') setLimit('other');
    return r;
  };
  return { limit, guarded: { ...recording, start } };
}

function PanelBody({ recording, transcribe, conversationId, onStarted }: { recording: CallRecording; transcribe: TranscribeAction | null; conversationId?: string; onStarted?: () => void }) {
  useLanguage();
  const { limit, guarded } = usePlanLimit(recording, conversationId);
  const live = recording.snapshot.live !== null || recording.snapshot.mine.kind === 'countdown';
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto p-5">
      <RecordPicture />
      <p className="text-center text-sm text-muted-foreground" data-testid="record-panel-body">{RECORDING_COPY.panelBody}</p>
      {/* P1857 round 2, D36: the plan's line, and the host's upgrade, right under the explanation, not at the foot. */}
      {!live && (limit === 'host' || limit === 'other') && (
        <UpgradePrompt testId="record-panel-plan" message={limit === 'host' ? RECORDING_COPY.planHost : RECORDING_COPY.planOther} showButton={limit === 'host'} />
      )}
      <div className="mt-auto flex flex-col gap-3">
        {live && <LivePart recording={recording} transcribe={transcribe} />}
        {!live && limit === null && <StartPart recording={guarded} transcribe={transcribe} onStarted={onStarted} />}
      </div>
    </div>
  );
}

export function CallRecordPanel({ recording, transcribe, conversationId, onClose, asDialog }: {
  recording: CallRecording;
  /** The call's chat: whose host's plan decides whether a recording may start. */
  conversationId?: string;
  transcribe: TranscribeAction | null;
  onClose: () => void;
  /** Below 1024 px there is no side panel: the same content opens as a dialog. */
  asDialog: boolean;
}) {
  useLanguage();
  const root = useRef<HTMLElement>(null);
  useEffect(() => { if (!asDialog) root.current?.focus(); }, [asDialog]);
  if (asDialog) {
    return (
      <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
        <DialogContent className="flex max-h-[90dvh] flex-col p-0 sm:max-w-md" data-testid="record-panel" aria-describedby={undefined}>
          <DialogTitle className="px-5 pt-5 text-base">{RECORDING_COPY.panelTitle}</DialogTitle>
          <PanelBody recording={recording} transcribe={transcribe} conversationId={conversationId} onStarted={onClose} />
        </DialogContent>
      </Dialog>
    );
  }
  return (
    // Escape handling only; the focusable controls inside are the interactive elements (as CallPeoplePanel).
    // eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions
    <aside
      ref={root}
      aria-label={RECORDING_COPY.panelTitle}
      tabIndex={-1}
      data-testid="record-panel"
      className={SHEET_FRAME.desktop}
      onKeyDown={(e) => {
        // A Stop or Start question is drawn outside the panel but bubbles through it in React: it closes itself only.
        if (e.key !== 'Escape' || !(e.target instanceof Node) || !e.currentTarget.contains(e.target)) return;
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }}
    >
      <div className="flex h-12 shrink-0 items-center gap-1.5 border-b px-3">
        <h2 className="min-w-0 flex-1 truncate text-sm font-semibold">{RECORDING_COPY.panelTitle}</h2>
        <button type="button" aria-label={RECORDING_COPY.closePanel} title={RECORDING_COPY.closePanel} data-testid="record-panel-close" onClick={onClose} className={HEAD_BTN}>
          <X className="h-5 w-5" aria-hidden="true" />
        </button>
      </div>
      <PanelBody recording={recording} transcribe={transcribe} conversationId={conversationId} onStarted={onClose} />
    </aside>
  );
}
