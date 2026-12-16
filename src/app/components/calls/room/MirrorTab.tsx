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
import { ASK_YIELDS_LIGHT } from './room-style';
import { cn } from '@/lib/utils';

export function MirrorTab({ transcribe }: { transcribe: TranscribeAction | null }) {
  if (transcribe?.on) {
    return (
      <div className="p-4" data-testid="call-mirror-ready">
        <ClarifyOrElse on fallback={<p className="text-sm text-muted-foreground">{LISTENING_GAME_UI.clarifyWaits}</p>}>
          {({ press, pending }) => <Button type="button" data-testid="mirror-clarify" disabled={pending} onClick={press} className={cn('h-11 w-full text-base', ASK_YIELDS_LIGHT)}>{LISTENING_GAME_UI.clarify}</Button>}
        </ClarifyOrElse>
      </div>
    );
  }
  return (
    <div className="space-y-3 p-4" data-testid="call-mirror-cold">
      <p className="text-sm text-muted-foreground">{LISTENING_GAME_UI.clarifyNeedsTranscript}</p>
      {transcribe && (
        <Button type="button" data-testid="mirror-start-transcribing" disabled={transcribe.starting} onClick={transcribe.start} className={cn('h-11 w-full text-base', ASK_YIELDS_LIGHT)}>
          {transcribe.starting ? TRANSCRIBE_STARTING : LISTENING_GAME_UI.startTranscribing}
        </Button>
      )}
    </div>
  );
}
