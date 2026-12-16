/**
 * @file MirrorTab.tsx
 * @description P1857 (D12, D16): the chat's "Your Mirror" tab before anything was clarified. Clarify reads the call's
 * transcript, so with nobody transcribing it says so and offers to start.
 */
import { Button } from '@/components/ui/button';
import { TRANSCRIBE_STARTING } from '@/app/components/session/capture-copy';
import { LISTENING_GAME_UI } from '@/app/pages/chat/call/call-listening-copy';
import type { TranscribeAction } from '../CallControls';
import { ClarifyOrElse } from '../CallClarifyControl';

export function MirrorTab({ transcribe }: { transcribe: TranscribeAction | null }) {
  if (transcribe?.on) {
    return (
      <div className="p-4" data-testid="call-mirror-ready">
        <ClarifyOrElse fallback={null}>
          {({ press, pending }) => <Button type="button" data-testid="mirror-clarify" disabled={pending} onClick={press} className="h-11 w-full text-base">{LISTENING_GAME_UI.clarify}</Button>}
        </ClarifyOrElse>
      </div>
    );
  }
  return (
    <div className="space-y-3 p-4" data-testid="call-mirror-cold">
      <p className="text-sm text-muted-foreground">{LISTENING_GAME_UI.clarifyNeedsTranscript}</p>
      {transcribe && (
        <Button type="button" data-testid="mirror-start-transcribing" disabled={transcribe.starting} onClick={transcribe.start} className="h-11 w-full text-base">
          {transcribe.starting ? TRANSCRIBE_STARTING : LISTENING_GAME_UI.startTranscribing}
        </Button>
      )}
    </div>
  );
}
