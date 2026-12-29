/**
 * @file ClarifyUpload.tsx
 * @description P1632: the upload control of the Mirror's composer: the canvas upload button and its limits. The server reads the file to text, the text starts a thread
 * of its own, and that thread opens.
 */
import { canvasSaid, withoutCanvas } from '@/app/data/canvas-words';
import { WORDS } from '../../../../supabase/functions/_shared/canvas-reply-table.ts';
import { useLanguage } from '@/i18n/use-language';
import { useRef, useState } from 'react';
import { toast } from 'sonner';
import { readClarifyFile, startClarifyFile } from '@/app/data/clarify-story-service';
import { UploadSpot } from './CanvasUploadButton';
import { DRAFT_ERROR_TEXT, MAX_UPLOAD_BYTES } from './canvas-thread-copy';
import { useChatNavigate } from './chat-hooks';
import { chatPath } from './chat-view-model';
import { notePress, trackFileFailed, trackFileUploaded } from './clarify-analytics';
import { CAPPED_TEXT, CLARIFY_BUSY_TOAST, CLARIFY_FAILED_TOAST } from './clarify-copy';
import { runClarifyDraft, touchClarifyThread, trackClarifyStart } from './clarify-run';

/** The canvas upload's own sentences, without the one that speaks of a canvas (cut from the English, then translated whole). */
const FILE_WORDS: Record<string, string> = {
  LIMIT: WORDS.fileLimit, TOO_LARGE: WORDS.fileTooLarge, UNSUPPORTED: WORDS.unsupported, UNREADABLE: WORDS.unreadable,
  TIMEOUT: WORDS.fileTimeout, READING_LIMITED: WORDS.fileCapped, READING_FAILED: WORDS.fileModelError,
};
function fileRefusalText(code: string): string {
  if (code === 'CAPPED') return CAPPED_TEXT;
  if (code === 'DISABLED' || code === 'UNAVAILABLE') return CLARIFY_FAILED_TOAST;
  const file = FILE_WORDS[code];
  if (file) return canvasSaid(withoutCanvas(file));
  return DRAFT_ERROR_TEXT[code] ?? DRAFT_ERROR_TEXT.FAILED ?? CLARIFY_FAILED_TOAST;
}

export function ClarifyUpload({ waiting = false }: { waiting?: boolean }) {
  useLanguage();
  const goTo = useChatNavigate();
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  const refuse = (code: string) => {
    trackFileFailed(code);
    toast.error(fileRefusalText(code));
  };
  const upload = async (file: File) => {
    const read = await readClarifyFile(file);
    if (!read.ok) { refuse(read.code); return; }
    const r = await trackClarifyStart(async (threadKnown) => {
      const answer = await startClarifyFile(read.file);
      if (answer.status === 'started') threadKnown(answer.threadRootId);
      return answer;
    });
    if (r.status === 'started') {
      trackFileUploaded(file);
      notePress(r.draftId, 'file');
      void runClarifyDraft(r.draftId);
      touchClarifyThread(r.threadRootId);
    } else if (r.status === 'busy') toast(CLARIFY_BUSY_TOAST);
    else refuse(r.status === 'empty' ? 'UNREADABLE' : 'FAILED');
    if ((r.status === 'started' || r.status === 'busy') && r.threadRootId && r.mirrorConversationId) goTo(chatPath(r.mirrorConversationId, { rootId: r.threadRootId }));
  };
  const onPick = (file: File | undefined) => {
    if (!file || pending.current) return;
    if (file.size > MAX_UPLOAD_BYTES) { refuse('TOO_LARGE'); return; }
    pending.current = true;
    setBusy(true);
    void upload(file).catch(() => refuse('FAILED')).finally(() => {
      pending.current = false;
      setBusy(false);
    });
  };
  return <UploadSpot waiting={waiting} busy={busy} onPick={onPick} quiet />;
}
