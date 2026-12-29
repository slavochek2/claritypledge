/**
 * @file MirrorTab.tsx
 * @description P1857 (D12, D16, D70): the chat panel's "Your Mirror" tab: the open thread, or this call's Clarifies
 * (MirrorThreads.tsx), or what Clarify does while there is none. Each begins with who sees it (D129). Clarify reads the call's
 * transcript, so with nobody transcribing it says so. On a desktop the buttons are above the tray (D69); on a phone, where
 * the chat covers them, the tab has them.
 */
import { useLanguage } from '@/i18n/use-language';
import { Suspense, lazy, type ReactNode } from 'react';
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

/** Round 12, D129: the first thing in the part that scrolls, so it goes with it. */
const ONLY_YOU = <p data-testid="mirror-only-you" className="px-4 py-1 text-xs text-muted-foreground">{CLARIFY_SUBTITLE}</p>;

/** The tab names the Mirror already and has the way back: the thread draws no header of its own. */
const NO_HEADER = { headless: true, listTop: ONLY_YOU } as const;

/** Round 7, D96: the way back from a thread stands on a line of its own only when the tabs' row has no room for it. An open
 *  thread has no Clarify button: the list's stays. */
function BackLine({ onBack }: { onBack: () => void }) {
  return <div data-testid="call-mirror-line" className="flex min-h-10 shrink-0 items-center border-b px-2"><ThreadBackArrow onBack={onBack} /></div>;
}

/** What Clarify does, or what a press has begun. Round 2, D31: in the middle while there is nothing else to show; it then
 *  begins with who sees the Mirror (D129), which over a list the list itself says. */
function IntroFrame({ testId, centred, children }: { testId: string; centred: boolean; children: ReactNode }) {
  useLanguage();
  return (
    <div data-testid={testId} className={cn('flex flex-col items-center gap-3 px-6 py-4 text-center', centred ? 'min-h-0 flex-1 justify-center' : 'shrink-0')}>
      {centred && ONLY_YOU}
      {children}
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

/** What Clarify does, and the button it needs now. */
function MirrorIntro({ transcribe, hasText, withButton, centred }: { transcribe: TranscribeAction | null; hasText: boolean | null; withButton: boolean; centred: boolean }) {
  useLanguage();
  const text = 'max-w-xs text-sm leading-relaxed text-muted-foreground';
  const words = firstWords(transcribe, hasText);
  if (words === 'failed') {
    return (
      <IntroFrame testId="call-mirror-failed" centred={centred}>
        <p role="alert" className={text}>{LISTENING_GAME_UI.clarifyStartFailed}</p>
        <Button type="button" data-testid="mirror-try-again" onClick={() => transcribe?.tryAgain()} className="h-11 w-full max-w-xs text-base">{LISTENING_GAME_UI.tryAgain}</Button>
      </IntroFrame>
    );
  }
  if (words) {
    const line = words === 'starting' ? LISTENING_GAME_UI.clarifyStarting : transcribe?.muted ? LISTENING_GAME_UI.clarifyListeningMuted : LISTENING_GAME_UI.clarifyListening;
    return <IntroFrame testId="call-mirror-listening" centred={centred}><p role="status" className={text}>{line}</p></IntroFrame>;
  }
  if (transcribe?.on) {
    return (
      <IntroFrame testId="call-mirror-ready" centred={centred}>
        <ClarifyOrElse on fallback={<p className={text}>{LISTENING_GAME_UI.clarifyWaits}</p>}>
          {({ press, pending }) => (
            <>
              <p data-testid="mirror-intro" className={text}>{LISTENING_GAME_UI.mirrorIntro}</p>
              {withButton && hasText && <Button type="button" data-testid="mirror-clarify" disabled={pending} onClick={press} className="h-11 w-full max-w-xs text-base">{LISTENING_GAME_UI.clarify}</Button>}
            </>
          )}
        </ClarifyOrElse>
      </IntroFrame>
    );
  }
  // D85: somebody transcribes and you are muted: there is nothing to start, and unmuting joins by itself.
  if (transcribe?.held) return <IntroFrame testId="call-mirror-muted" centred={centred}><p className={text}>{LISTENING_GAME_UI.clarifyWhenUnmuted}</p></IntroFrame>;
  return (
    <IntroFrame testId="call-mirror-cold" centred={centred}>
      <p className={text}>{transcribe?.elsewhere ? LISTENING_GAME_UI.mirrorIntro : LISTENING_GAME_UI.clarifyNeedsTranscript}</p>
      {transcribe && withButton && (
        <Button type="button" data-testid="mirror-start-transcribing" onClick={() => transcribe.askStart()} className="h-11 w-full max-w-xs text-base">{LISTENING_GAME_UI.startTranscribing}</Button>
      )}
    </IntroFrame>
  );
}

function ThreadClarify({ transcribe }: { transcribe: TranscribeAction | null }) {
  useLanguage();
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
  useLanguage();
  const { summary, rootId } = mirror;
  const hasText = useFirstText(visible && transcribe?.on === true);
  const intro = (centred: boolean) => <MirrorIntro transcribe={transcribe} hasText={hasText} withButton={!trayHasClarify} centred={centred} />;
  const open = summary && rootId ? { summary, rootId } : null;
  // Over the list: what a press on Clarify has begun (D114); then, on a phone, the next Clarify, or with nobody transcribing
  // what to start.
  const above = firstWords(transcribe, hasText) ? intro(false) : trayHasClarify ? null : transcribe?.on ? <div className="flex shrink-0 justify-end border-b px-2 py-1 empty:hidden"><ThreadClarify transcribe={transcribe} /></div> : intro(false);
  return (
    <div className="flex min-h-0 flex-1 flex-col" data-testid="call-mirror-tab">
      {open && backUnder && <BackLine onBack={mirror.back} />}
      <Suspense fallback={<CallPanelWait label={CALL_SCREEN_COPY.chatLoading} slowText={CALL_SCREEN_COPY.chatSlow} />}>
        {open && (
          <div className="flex min-h-0 flex-1" data-testid="call-mirror-frame">
            <ThreadPanel key={`clarify:${open.rootId}`} summary={open.summary} rootId={open.rootId} highlightId={null} onClose={mirror.back} clarifyPanel fill focusable={visible} inCallPanel={NO_HEADER} />
          </div>
        )}
        {!open && (summary ? <MirrorThreads summary={summary} mirror={mirror} visible={visible} intro={intro} above={above} top={ONLY_YOU} /> : intro(true))}
      </Suspense>
    </div>
  );
}
