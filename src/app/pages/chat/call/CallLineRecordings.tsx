/**
 * @file CallLineRecordings.tsx
 * @description P1799 §11 as redesigned (founder 2026-12-14): under a call line, one row per recording, the shape of the
 * chat's Transcript row: icon, "Recording", its date and length, and one link, Download, which opens the list of videos:
 * everyone together, then each person's own, with their sizes. Beside it the starter has a quiet Delete (one confirm, §7).
 * While devices are still uploading, or when the video could not be put together, the row says so in the link's place.
 * A discarded recording (nobody recorded anything) is never listed; an expired one is gone from the list. Every Download
 * press signs a new six-hour link (§8).
 */
import { useState } from 'react';
import { ChevronDown, Video } from 'lucide-react';
import { deleteRecording, signRecordingDownload, type CallRecordingListing, type RecordingOutput } from '@/app/data/call-recordings';
import { RECORDING_COPY } from '@/app/components/calls/recording-copy';
import { DeleteRecordingDialog } from '@/app/components/calls/RecordingDialogs';
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuGroup, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { safeLinkHref } from '@/app/prototypes/events/location-utils';
import { cn } from '@/lib/utils';
import { ARTIFACT_DISC } from '../artifact-card-style';
import { FOCUS_RING, HOVER } from '../chat-kit';
import { fileNameFor, recordingMeta, sizeText, videosOf, type SeparateVideo } from './recording-row-model';
import { rereadRecordings, useCallRecordings } from './use-call-recordings';

interface RowProps {
  r: CallRecordingListing;
  conversationId: string;
  nameOf: (userId: string) => string | null;
  /** The other person or the meeting: the first word of a saved file's name. */
  chatName?: string;
}

function useDownload(r: CallRecordingListing, chatName?: string) {
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const download = async (o: RecordingOutput, who?: string) => {
    if (busy) return;
    setBusy(true);
    setFailed(false);
    try {
      const href = safeLinkHref(await signRecordingDownload(r.recordingId, o.index, fileNameFor(chatName, r.startedAt, who)));
      if (href) window.location.assign(href);
      else setFailed(true);
    } catch {
      setFailed(true); // nothing downloaded; pressing again signs a new link
    } finally {
      setBusy(false);
    }
  };
  return { busy, failed, download };
}

/** The row's one link. It opens the list of what can be downloaded: everyone in one video, then each person's own. */
function DownloadMenu({ whole, separate, busy, onDownload }: {
  whole: RecordingOutput | null;
  separate: SeparateVideo[];
  busy: boolean;
  onDownload: (o: RecordingOutput, who?: string) => void;
}) {
  const item = (o: RecordingOutput, label: string, who?: string) => (
    <DropdownMenuItem key={o.index} className="min-h-11" onSelect={() => onDownload(o, who)}>
      <span className="min-w-0 flex-1 truncate">{label}</span>
      <span className="shrink-0 text-xs text-muted-foreground">{sizeText(o.bytes)}</span>
    </DropdownMenuItem>
  );
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        disabled={busy}
        data-testid="call-recording-download"
        className={cn('-my-1.5 -ml-1 flex min-h-10 items-center gap-1 rounded-lg px-1 text-left text-sm font-semibold text-blue-700 disabled:opacity-60', HOVER, FOCUS_RING)}
      >
        {busy ? RECORDING_COPY.downloadStarting : RECORDING_COPY.download}
        <ChevronDown className="h-4 w-4" aria-hidden="true" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-72 max-w-[calc(100vw-1rem)]">
        {whole && item(whole, RECORDING_COPY.everyoneTogether)}
        {separate.length > 0 && (
          <DropdownMenuGroup data-testid="call-recording-separate">
            {whole && <DropdownMenuSeparator />}
            <DropdownMenuLabel className="text-xs text-muted-foreground">{RECORDING_COPY.separateVideos}</DropdownMenuLabel>
            {separate.map((v) => item(v.output, v.who, v.who))}
          </DropdownMenuGroup>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** A quiet word beside the link, for the person who started the recording only; it asks first (§7). */
function DeleteLink({ onPress }: { onPress: () => void }) {
  return (
    <button
      type="button"
      onClick={onPress}
      aria-label={RECORDING_COPY.deleteRecording}
      data-testid="call-recording-delete"
      className={cn('-my-1.5 -ml-1 flex min-h-10 items-center rounded-lg px-1 text-sm text-muted-foreground', HOVER, FOCUS_RING)}
    >
      {RECORDING_COPY.deleteConfirm}
    </button>
  );
}

function RecordingRow({ r, conversationId, nameOf, chatName }: RowProps) {
  const [deleting, setDeleting] = useState(false);
  const { busy, failed, download } = useDownload(r, chatName);
  const { whole, separate } = videosOf(r, nameOf);
  // Review r4: files already combined stay downloadable while a late device's re-run builds new ones (a stored object is
  // replaced only once its new upload completes).
  const ready = r.outputs.length > 0 && r.stoppedAt !== null;
  // The server joins once every device is done, or a day after the stop without the missing ones.
  const joining = r.combineState === 'running' || (r.stoppedAt !== null && r.devicesTotal > 0 && r.devicesFinished >= r.devicesTotal);
  const gaveUp = !ready && r.combineState === 'failed';
  const remove = async () => {
    const ok = await deleteRecording(r.recordingId);
    if (ok) await rereadRecordings(conversationId);
    return ok;
  };
  return (
    <div className="flex w-full gap-2.5 px-2 pb-1.5 pt-2.5" data-testid="call-recording-entry">
      <span className={ARTIFACT_DISC} aria-hidden="true"><Video className="h-[18px] w-[18px]" /></span>
      <div className="min-w-0 flex-1">
        <p className="flex flex-wrap items-baseline gap-x-1.5 leading-6">
          <span className="text-[15px] font-semibold text-foreground">{RECORDING_COPY.recording}</span>
          <span data-testid="call-recording-meta" className="text-xs text-muted-foreground">{recordingMeta(r)}</span>
        </p>
        <div className="flex flex-wrap items-center gap-x-4">
          {ready && <DownloadMenu whole={whole} separate={separate} busy={busy} onDownload={(o, who) => void download(o, who)} />}
          {gaveUp && <p className="text-sm text-muted-foreground" data-testid="call-recording-failed">{RECORDING_COPY.combineFailed}</p>}
          {!ready && !gaveUp && (
            <p className="text-sm text-muted-foreground" data-testid="call-recording-arriving">{RECORDING_COPY.stillArriving(r.devicesFinished, r.devicesTotal, joining)}</p>
          )}
          {r.canDelete && <DeleteLink onPress={() => setDeleting(true)} />}
        </div>
        {failed && <p className="text-sm text-destructive" role="alert" data-testid="call-recording-download-failed">{RECORDING_COPY.downloadFailed}</p>}
      </div>
      <DeleteRecordingDialog open={deleting} onOpenChange={setDeleting} onDelete={remove} />
    </div>
  );
}

export function CallLineRecordings({ conversationId, callId, nameOf, chatName }: Omit<RowProps, 'r'> & { callId: string | null }) {
  const list = useCallRecordings(conversationId, callId).filter((r) => r.combineState !== 'discarded');
  if (list.length === 0) return null;
  return (
    <div className="w-full" data-testid="call-line-recordings">
      {list.map((r) => <RecordingRow key={r.recordingId} r={r} conversationId={conversationId} nameOf={nameOf} chatName={chatName} />)}
    </div>
  );
}
