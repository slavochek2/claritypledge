/**
 * @file CallLineRecordings.tsx
 * @description P1799 §11: under a call line, the call's recordings in order. While devices are still sending it reads
 * "Recording: still arriving (n of m)"; once combined, a download list: the combined file and each device's track, named
 * for its person. A combine that gave up says so. A discarded recording (nobody recorded anything) is never listed; an
 * expired one is gone from the list. Every Download press signs a new six-hour link (§8). The starter can delete a
 * recording, behind one confirm (§7).
 */
import { useState } from 'react';
import { Download, Trash2 } from 'lucide-react';
import { deleteRecording, signRecordingDownload, type CallRecordingListing, type RecordingOutput } from '@/app/data/call-recordings';
import { RECORDING_COPY } from '@/app/components/calls/recording-copy';
import { DeleteRecordingDialog } from '@/app/components/calls/RecordingDialogs';
import { Button } from '@/components/ui/button';
import { safeLinkHref } from '@/app/prototypes/events/location-utils';
import { rereadRecordings, useCallRecordings } from './use-call-recordings';

const PILL = 'min-h-10 rounded-full px-3 text-[13px]';

function outputLabel(o: RecordingOutput, nameOf: (id: string) => string | null, sameUser: number): string {
  if (o.kind === 'combined') return RECORDING_COPY.downloadCombined;
  // The job's label is the track's tile name: the person, plus the device when the person had two (combine.py; review r2,
  // GLM 3: wrapping it again read "Ann (Ann (computer))").
  if (sameUser > 1 && o.label) return RECORDING_COPY.downloadTrack(o.label);
  return RECORDING_COPY.downloadTrack((o.user_id && nameOf(o.user_id)) || o.label || '');
}

function DownloadButton({ recordingId, output, label, onFail }: {
  recordingId: string; output: RecordingOutput; label: string; onFail: (failed: boolean) => void;
}) {
  const [busy, setBusy] = useState(false);
  const download = async () => {
    setBusy(true);
    onFail(false);
    try {
      const href = safeLinkHref(await signRecordingDownload(recordingId, output.index));
      if (href) window.location.assign(href);
      else onFail(true);
    } catch {
      onFail(true); // nothing downloaded; pressing again signs a new link
    } finally {
      setBusy(false);
    }
  };
  return (
    <Button variant="outline" className={PILL} disabled={busy} onClick={() => void download()} data-testid="call-recording-download">
      <Download className="h-3.5 w-3.5" aria-hidden="true" />
      {label}
    </Button>
  );
}

function DeleteControl({ r, conversationId }: { r: CallRecordingListing; conversationId: string }) {
  const [open, setOpen] = useState(false);
  if (!r.canDelete) return null;
  const remove = async () => {
    const ok = await deleteRecording(r.recordingId);
    if (ok) await rereadRecordings(conversationId);
    return ok;
  };
  return (
    <>
      <Button variant="outline" className={PILL} onClick={() => setOpen(true)} data-testid="call-recording-delete">
        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
        {RECORDING_COPY.deleteRecording}
      </Button>
      <DeleteRecordingDialog open={open} onOpenChange={setOpen} onDelete={remove} />
    </>
  );
}

function Status({ text, testId }: { text: string; testId: string }) {
  return <p className="text-[13px] text-muted-foreground" data-testid={testId}>{text}</p>;
}

function Downloads({ r, nameOf }: { r: CallRecordingListing; nameOf: (id: string) => string | null }) {
  const [failed, setFailed] = useState(false);
  const perUser = new Map<string, number>();
  for (const o of r.outputs) if (o.kind === 'track' && o.user_id) perUser.set(o.user_id, (perUser.get(o.user_id) ?? 0) + 1);
  return (
    <div className="contents" data-testid="call-recording-downloads">
      {r.outputs.map((o) => (
        <DownloadButton key={o.index} recordingId={r.recordingId} output={o} onFail={setFailed}
          label={outputLabel(o, nameOf, perUser.get(o.user_id ?? '') ?? 0)} />
      ))}
      {failed && <p className="w-full text-center text-[13px] text-destructive" role="alert" data-testid="call-recording-download-failed">{RECORDING_COPY.downloadFailed}</p>}
    </div>
  );
}

function RecordingEntry({ r, conversationId, nameOf }: {
  r: CallRecordingListing; conversationId: string; nameOf: (id: string) => string | null;
}) {
  if (r.combineState === 'discarded') return null;
  let body;
  // Review r4: files already combined stay downloadable while a late device's re-run builds new ones (a stored object is
  // replaced only once its new upload completes).
  if (r.outputs.length > 0 && r.stoppedAt !== null) body = <Downloads r={r} nameOf={nameOf} />;
  else if (r.combineState === 'failed') body = <Status text={RECORDING_COPY.combineFailed} testId="call-recording-failed" />;
  else body = <Status text={RECORDING_COPY.stillArriving(r.devicesFinished, r.devicesTotal)} testId="call-recording-arriving" />;
  return (
    <div className="flex flex-wrap items-center justify-center gap-1.5" data-testid="call-recording-entry">
      {body}
      <DeleteControl r={r} conversationId={conversationId} />
    </div>
  );
}

export function CallLineRecordings({ conversationId, callId, nameOf }: {
  conversationId: string;
  callId: string | null;
  nameOf: (userId: string) => string | null;
}) {
  const list = useCallRecordings(conversationId, callId);
  if (list.length === 0) return null;
  return (
    <div className="mt-1 flex flex-col items-center gap-1" data-testid="call-line-recordings">
      {list.map((r) => <RecordingEntry key={r.recordingId} r={r} conversationId={conversationId} nameOf={nameOf} />)}
    </div>
  );
}
