/**
 * @file StartTranscribingDialog.tsx
 * @description P1857 round 12, D128: the question before AI transcription starts for everyone, looking like recording's
 * "Make sure everyone is ready" (RecordingDialogs.tsx). When it is asked: use-start-question.ts.
 */
import { useLanguage } from '@/i18n/use-language';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { CALL_SCREEN_COPY } from '@/app/pages/chat/call/call-screen-copy';
import type { StartQuestion } from './use-start-question';

export function StartTranscribingDialog({ question }: { question: StartQuestion }) {
  useLanguage();
  return (
    <Dialog open={question.open} onOpenChange={(next) => { if (!next) question.cancel(); }}>
      <DialogContent className="sm:max-w-md" data-testid="transcribe-start-dialog">
        <DialogHeader className="max-sm:px-6">
          <DialogTitle>{CALL_SCREEN_COPY.startTranscribingTitle}</DialogTitle>
        </DialogHeader>
        <DialogDescription>{CALL_SCREEN_COPY.startTranscribingBody}</DialogDescription>
        <DialogFooter className="gap-2">
          <Button variant="outline" onClick={question.cancel} data-testid="transcribe-start-cancel">{CALL_SCREEN_COPY.cancel}</Button>
          <Button onClick={question.confirm} data-testid="transcribe-start-confirm">{CALL_SCREEN_COPY.start}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
