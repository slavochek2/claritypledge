/**
 * @file CallLineRecordings.tsx
 * @description P1799 §11 as redesigned (founder 2026-12-14): under a call line, one row per recording, the shape of the
 * chat's Transcript row: icon, "Recording", its date and length, and one link, Download video with its size. The row's
 * more button holds each person's own video and, apart from them and for the starter only, Delete (behind one confirm, §7).
 * While devices are still sending, or when the video could not be put together, the row says so in the link's place.
 * A discarded recording (nobody recorded anything) is never listed; an expired one is gone from the list. Every Download
 * press signs a new six-hour link (§8).
 */
import { useState } from 'react';
import { Download, MoreHorizontal, Trash2, Video } from 'lucide-react';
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

function MoreMenu({ separate, onDownload, onDelete }: {
  separate: SeparateVideo[];
  onDownload: (v: SeparateVideo) => void;
  /** null: this person did not start it. */
  onDelete: (() => void) | null;
}) {
  if (separate.length === 0 && !onDelete) return null;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        aria-label={RECORDING_COPY.rowMore}
        data-testid="call-recording-more"
        className={cn('flex h-11 w-11 shrink-0 items-center justify-center rounded-lg text-muted-foreground', HOVER, FOCUS_RING)}
      >
        <MoreHorizontal className="h-5 w-5" aria-hidden="true" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-64 max-w-[calc(100vw-1rem)]">
        {separate.length > 0 && (
          <DropdownMenuGroup data-testid="call-recording-separate">
            <DropdownMenuLabel className="text-xs text-muted-foreground">{RECORDING_COPY.separateVideos}</DropdownMenuLabel>
            {separate.map((v) => (
              <DropdownMenuItem key={v.output.index} className="min-h-11" onSelect={() => onDownload(v)}>
                <Download aria-hidden="true" />
                <span className="min-w-0 flex-1 truncate">{v.who}</span>
                <span className="shrink-0 text-xs text-muted-foreground">{sizeText(v.output.bytes)}</span>
              </DropdownMenuItem>
            ))}
          </DropdownMenuGroup>
        )}
        {separate.length > 0 && onDelete && <DropdownMenuSeparator />}
        {onDelete && (
          <DropdownMenuItem className="min-h-11 text-destructive focus:text-destructive" onSelect={onDelete} data-testid="call-recording-delete">
            <Trash2 aria-hidden="true" />
            {RECORDING_COPY.deleteRecording}
          </DropdownMenuItem>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function RecordingRow({ r, conversationId, nameOf, chatName }: RowProps) {
  const [deleting, setDeleting] = useState(false);
  const { busy, failed, download } = useDownload(r, chatName);
  const { whole, separate } = videosOf(r, nameOf);
  // Review r4: files already combined stay downloadable while a late device's re-run builds new ones (a stored object is
  // replaced only once its new upload completes).
  const ready = r.outputs.length > 0 && r.stoppedAt !== null;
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
        {ready && whole && (
          <button
            type="button"
            disabled={busy}
            onClick={() => void download(whole)}
            data-testid="call-recording-download"
            className={cn('-my-1.5 -ml-1 flex min-h-10 items-center gap-1.5 rounded-lg px-1 text-left text-sm font-semibold text-blue-700 disabled:opacity-60', HOVER, FOCUS_RING)}
          >
            {RECORDING_COPY.downloadVideo}{' '}
            <span className="text-xs font-normal text-muted-foreground">{sizeText(whole.bytes)}</span>
          </button>
        )}
        {gaveUp && <p className="text-sm text-muted-foreground" data-testid="call-recording-failed">{RECORDING_COPY.combineFailed}</p>}
        {!ready && !gaveUp && (
          <p className="text-sm text-muted-foreground" data-testid="call-recording-arriving">{RECORDING_COPY.stillArriving(r.devicesFinished, r.devicesTotal)}</p>
        )}
        {failed && <p className="text-sm text-destructive" role="alert" data-testid="call-recording-download-failed">{RECORDING_COPY.downloadFailed}</p>}
      </div>
      <MoreMenu
        separate={ready ? separate : []}
        onDownload={(v) => void download(v.output, v.who)}
        onDelete={r.canDelete ? () => setDeleting(true) : null}
      />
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
