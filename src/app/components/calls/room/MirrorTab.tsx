/**
 * @file MirrorTab.tsx
 * @description P1857 (D12, D16, D70): the chat panel's "Your Mirror" tab: one line saying who sees it, then the open
 * thread, or this call's Clarifies (MirrorThreads.tsx), or what Clarify does while there is none. Clarify reads the call's
 * transcript, so with nobody transcribing it says so. On a desktop the buttons are above the tray (D69); on a phone, where
 * the chat covers them, the tab has them.
 */
import { Suspense, lazy } from 'react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { LISTENING_GAME_UI } from '@/app/pages/chat/call/call-listening-copy';
import { CALL_SCREEN_COPY } from '@/app/pages/chat/call/call-screen-copy';
import { CLARIFY_SUBTITLE } from '@/app/pages/chat/clarify-copy';
import { CallPanelWait } from '../call-part-boundary';
import type { TranscribeAction } from '../CallControls';
import { ClarifyOrElse } from '../CallClarifyControl';
import type { CallMirror } from '../use-call-mirror';
import { ThreadBackArrow } from './ThreadBackArrow';
import { useFirstText } from './use-first-text';

const ThreadPanel = lazy(() => import('@/app/pages/chat/ThreadPanel').then((m) => ({ default: m.ThreadPanel })));
const MirrorThreads = lazy(() => import('./MirrorThreads').then((m) => ({ default: m.MirrorThreads })));

/** The tab names the Mirror already, and its line has the way back: the thread draws no header of its own. */
const NO_HEADER = { headless: true } as const;

/** Round 7, D96: the line under the tabs says who sees the Mirror; it holds the way back only when the tabs' row has no
 *  room for it. An open thread has no Clarify button: the list's stays. */
function MirrorLine({ onBack }: { onBack?: () => void }) {
  return (
    <div data-testid="call-mirror-line" className="flex min-h-10 shrink-0 items-center gap-1 border-b px-2">
      {onBack && <ThreadBackArrow onBack={onBack} />}
      <p className={cn('min-w-0 flex-1 truncate text-xs text-muted-foreground', !onBack && 'px-2')}>{CLARIFY_SUBTITLE}</p>
    </div>
  );
}

/** D114: the press on Clarify started the live text (or did not), and no words are in yet. */
type FirstWords = 'starting' | 'listening' | 'failed' | null;

function firstWords(transcribe: TranscribeAction | null, hasText: boolean | null): FirstWords {
  if (transcribe?.failed) return 'failed';
  if (transcribe?.starting) return 'starting';
  return transcribe?.on && hasText === false ? 'listening' : null;
}

/** What Clarify does, and the button it needs now. Round 2, D31: in the middle while there is nothing else to show. */
function MirrorIntro({ transcribe, hasText, withButton, centred }: { transcribe: TranscribeAction | null; hasText: boolean | null; withButton: boolean; centred: boolean }) {
  const frame = cn('flex flex-col items-center gap-3 px-6 py-4 text-center', centred ? 'min-h-0 flex-1 justify-center' : 'shrink-0');
  const text = 'max-w-xs text-sm leading-relaxed text-muted-foreground';
  const words = firstWords(transcribe, hasText);
  if (words === 'failed') {
    return (
      <div className={frame} data-testid="call-mirror-failed">
        <p role="alert" className={text}>{LISTENING_GAME_UI.clarifyStartFailed}</p>
        <Button type="button" data-testid="mirror-try-again" onClick={transcribe?.start} className="h-11 w-full max-w-xs text-base">{LISTENING_GAME_UI.tryAgain}</Button>
      </div>
    );
  }
  if (words) {
    const line = words === 'starting' ? LISTENING_GAME_UI.clarifyStarting : transcribe?.muted ? LISTENING_GAME_UI.clarifyListeningMuted : LISTENING_GAME_UI.clarifyListening;
    return <div className={frame} data-testid="call-mirror-listening"><p role="status" className={text}>{line}</p></div>;
  }
  if (transcribe?.on) {
    return (
      <div className={frame} data-testid="call-mirror-ready">
        <ClarifyOrElse on fallback={<p className={text}>{LISTENING_GAME_UI.clarifyWaits}</p>}>
          {({ press, pending }) => (
            <>
              <p data-testid="mirror-intro" className={text}>{LISTENING_GAME_UI.mirrorIntro}</p>
              {withButton && hasText && <Button type="button" data-testid="mirror-clarify" disabled={pending} onClick={press} className="h-11 w-full max-w-xs text-base">{LISTENING_GAME_UI.clarify}</Button>}
            </>
          )}
        </ClarifyOrElse>
      </div>
    );
  }
  // D85: somebody transcribes and you are muted: there is nothing to start, and unmuting joins by itself.
  if (transcribe?.held) return <div className={frame} data-testid="call-mirror-muted"><p className={text}>{LISTENING_GAME_UI.clarifyWhenUnmuted}</p></div>;
  return (
    <div className={frame} data-testid="call-mirror-cold">
      <p className={text}>{transcribe?.elsewhere ? LISTENING_GAME_UI.mirrorIntro : LISTENING_GAME_UI.clarifyNeedsTranscript}</p>
      {transcribe && withButton && (
        <Button type="button" data-testid="mirror-start-transcribing" onClick={transcribe.start} className="h-11 w-full max-w-xs text-base">{LISTENING_GAME_UI.startTranscribing}</Button>
      )}
    </div>
  );
}

function ThreadClarify({ transcribe }: { transcribe: TranscribeAction | null }) {
  return (
    <ClarifyOrElse on={transcribe?.on === true} fallback={null}>
      {({ press, pending }) => <Button type="button" variant="outline" size="sm" data-testid="mirror-clarify" disabled={pending} onClick={press} className="h-10 shrink-0">{LISTENING_GAME_UI.clarify}</Button>}
    </ClarifyOrElse>
  );
}

export function MirrorTab({ mirror, transcribe, visible, trayHasClarify, backUnder = false }: {
  mirror: CallMirror;
  transcribe: TranscribeAction | null;
  /** The tab is on screen: hidden it stays mounted (P1777) but marks nothing as read. */
  visible: boolean;
  /** A desktop: Clarify and Transcribe are above the tray. */
  trayHasClarify: boolean;
  /** D96: the tabs' row has no room for the way back from a thread, so it stands on this tab's own line. */
  backUnder?: boolean;
}) {
  const { summary, rootId } = mirror;
  const hasText = useFirstText(visible && transcribe?.on === true);
  const intro = (centred: boolean) => <MirrorIntro transcribe={transcribe} hasText={hasText} withButton={!trayHasClarify} centred={centred} />;
  const open = summary && rootId ? { summary, rootId } : null;
  // Over the list: what a press on Clarify has begun (D114); then, on a phone, the next Clarify, or with nobody transcribing
  // what to start.
  const above = firstWords(transcribe, hasText) ? intro(false) : trayHasClarify ? null : transcribe?.on ? <div className="flex shrink-0 justify-end border-b px-2 py-1 empty:hidden"><ThreadClarify transcribe={transcribe} /></div> : intro(false);
  return (
    <div className="flex min-h-0 flex-1 flex-col" data-testid="call-mirror-tab">
      <MirrorLine onBack={open && backUnder ? mirror.back : undefined} />
      <Suspense fallback={<CallPanelWait label={CALL_SCREEN_COPY.chatLoading} slowText={CALL_SCREEN_COPY.chatSlow} />}>
        {open && (
          <div className="flex min-h-0 flex-1" data-testid="call-mirror-frame">
            <ThreadPanel key={`clarify:${open.rootId}`} summary={open.summary} rootId={open.rootId} highlightId={null} onClose={mirror.back} clarifyPanel fill focusable={visible} inCallPanel={NO_HEADER} />
          </div>
        )}
        {!open && (summary ? <MirrorThreads summary={summary} mirror={mirror} visible={visible} intro={intro} above={above} /> : intro(true))}
      </Suspense>
    </div>
  );
}
