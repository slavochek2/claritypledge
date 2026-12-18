/**
 * @file CallChatPanel.tsx
 * @description The call's chat (P1857, D12): beside the call on a desktop, over its lower part on a phone, with the tabs
 * "Meeting chat" and "Your Mirror". The choice before a request, a round's thread and Points stand in its place. D57: Your
 * Mirror, once seen, stays mounted behind the other tab, so its open thread and typed text are there again.
 */
import { Suspense, lazy, useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { ArrowLeft, ArrowRight, Hand, MoreVertical, Sparkles, X } from 'lucide-react';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { CALL_SCREEN_COPY } from '@/app/pages/chat/call/call-screen-copy';
import { LISTENING_GAME_UI } from '@/app/pages/chat/call/call-listening-copy';
import { NarrowColumn } from '@/app/components/shared/presentational/narrow-column';
import type { ScreenModel } from './call-screen-model';
import type { CallMirror, ChatTab } from './use-call-mirror';
import type { TranscribeAction } from './CallControls';
import { MirrorTab } from './room/MirrorTab';
import { roundBarWord } from './room/room-step';
import { SHEET_FRAME } from './room/room-style';
import { useSheetAboveKeyboard } from './room/use-sheet-above-keyboard';
import { cn } from '@/lib/utils';
import { useClarifyDraftAvailability } from '@/app/pages/chat/use-clarify-availability';
import { CallPanelFailed, CallPanelWait, CallPartBoundary } from './call-part-boundary';
import { useListeningGameContext } from '@/app/pages/chat/call/ListeningGameContext';
import type { AskTopic } from '@/app/hooks/use-listening-actions';
import type { ListeningGameState } from '@/app/hooks/use-listening-game';
import type { CallTile } from '@/lib/calls/use-call';
import { ListeningDraftPanel } from '@/app/pages/chat/call/ListeningDraftPanel';
import { SECONDARY_PILL_COLOURS } from '@/app/components/canvas/canvas-pill-styles';

const ConversationPane = lazy(() => import('@/app/pages/chat/ConversationPane').then((m) => ({ default: m.ConversationPane })));
const ThreadPanel = lazy(() => import('@/app/pages/chat/ThreadPanel').then((m) => ({ default: m.ThreadPanel })));
const PointsPanel = lazy(() => import('@/app/pages/chat/PointsPanel').then((m) => ({ default: m.PointsPanel })));
const HEAD_BTN = 'flex h-10 shrink-0 items-center justify-center gap-1.5 rounded-full px-2.5 text-sm hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring';

interface HeadProps {
  tab: ChatTab;
  onTab: (tab: ChatTab) => void;
  /** Without the Mirror's tab, the chat's name stands alone. */
  withMirror: boolean;
  onOpenPoints?: () => void;
  /** Absent while nobody can be asked. */
  onAskAboutTopic?: () => void;
  onClose: () => void;
}

/** The arrow keys move between the two tabs, as in any tab list. */
function onTabKey(e: KeyboardEvent<HTMLDivElement>, tab: ChatTab, onTab: (tab: ChatTab) => void) {
  if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
  e.preventDefault();
  const next: ChatTab = tab === 'chat' ? 'mirror' : 'chat';
  onTab(next);
  e.currentTarget.querySelector<HTMLElement>(`[data-testid="call-tab-${next}"]`)?.focus();
}

function Tab({ name, label, tab, onTab }: { name: ChatTab; label: string; tab: ChatTab; onTab: (tab: ChatTab) => void }) {
  return (
    <button type="button" role="tab" data-testid={`call-tab-${name}`} aria-selected={tab === name} tabIndex={tab === name ? 0 : -1} onClick={() => onTab(name)} className={cn('h-10 min-w-0 flex-1 truncate px-2 text-sm font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring', tab === name ? 'bg-blue-50 font-semibold text-blue-700 shadow-[inset_0_-2px_0_0_theme(colors.blue.600)]' : 'bg-background text-muted-foreground hover:bg-muted')}>
      {label}
    </button>
  );
}

/** D29: a round about a point or story starts in the chat, from a button anyone can see (it stays in ⋮ as well). Never
 *  filled (D19). */
function AskAboutTopicRow({ onAsk }: { onAsk: () => void }) {
  return (
    <div className="flex shrink-0 border-b px-2 py-1.5">
      <button type="button" data-testid="call-panel-ask-topic" onClick={onAsk} className={cn('inline-flex h-9 min-w-0 items-center gap-1.5 rounded-full border px-3 text-sm font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring', SECONDARY_PILL_COLOURS)}>
        <Hand className="h-4 w-4 shrink-0" aria-hidden="true" /><span className="truncate">{LISTENING_GAME_UI.askAboutTopic}</span>
      </button>
    </div>
  );
}

function ChatPanelHead(props: HeadProps) {
  return (
    <>
      <ChatPanelTopRow {...props} />
      {props.onAskAboutTopic && props.tab === 'chat' && <AskAboutTopicRow onAsk={props.onAskAboutTopic} />}
    </>
  );
}

function ChatPanelTopRow({ tab, onTab, withMirror, onOpenPoints, onAskAboutTopic, onClose }: HeadProps) {
  return (
    <div className="flex h-12 shrink-0 items-center gap-1 border-b px-2">
      {withMirror ? (
        <div role="tablist" tabIndex={-1} aria-label={CALL_SCREEN_COPY.chat} onKeyDown={(e) => onTabKey(e, tab, onTab)} className="flex min-w-0 flex-1 overflow-hidden rounded-lg border">
          <Tab name="chat" label={CALL_SCREEN_COPY.meetingChat} tab={tab} onTab={onTab} />
          <Tab name="mirror" label={CALL_SCREEN_COPY.yourMirror} tab={tab} onTab={onTab} />
        </div>
      ) : <span className="min-w-0 flex-1 truncate px-2 text-base font-semibold">{CALL_SCREEN_COPY.meetingChat}</span>}
      {onOpenPoints && tab === 'chat' && (
        <DropdownMenu modal={false}>
          <DropdownMenuTrigger asChild>
            <button type="button" data-testid="call-panel-more" aria-label="Chat options" title="Chat options" className={HEAD_BTN}>
              <MoreVertical className="h-4 w-4" aria-hidden="true" />
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="z-[70]">
            <DropdownMenuItem data-testid="call-panel-points-item" className="min-h-10 gap-2" onSelect={onOpenPoints}>
              <Sparkles className="h-4 w-4" aria-hidden="true" />
              <span>Points</span>
            </DropdownMenuItem>
            {onAskAboutTopic && (
              <DropdownMenuItem data-testid="call-panel-ask-topic-item" className="min-h-10 gap-2" onSelect={onAskAboutTopic}>
                <Hand className="h-4 w-4" aria-hidden="true" />
                <span>{LISTENING_GAME_UI.askAboutTopic}</span>
              </DropdownMenuItem>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      )}
      <button type="button" data-testid="call-chat-close" aria-label={CALL_SCREEN_COPY.closeChat} title={CALL_SCREEN_COPY.closeChat} onClick={onClose} className={HEAD_BTN}>
        <X className="h-5 w-5" aria-hidden="true" />
      </button>
    </div>
  );
}

/** D26: the bar's words, or null when there is no round to go back to. */
function returnBarWord(returnStatus: unknown, listening: ListeningGameState | undefined, userId: string, authorNames: Record<string, string>): string | null {
  if (!returnStatus || !listening) return null;
  return roundBarWord(listening, userId, (id) => authorNames[id] ?? LISTENING_GAME_UI.someone);
}

/** D26: the bar back to the round, above the tabs, the round named first. */
function ReturnToRoundStrip({ word, onReturn }: { word: string; onReturn: () => void }) {
  return (
    <button
      type="button"
      data-testid="call-return-to-round"
      onClick={onReturn}
      className="flex min-h-11 shrink-0 items-center justify-between gap-2 border-b border-blue-200 bg-blue-100 px-3 text-sm font-semibold text-blue-800 hover:bg-blue-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-blue-600"
    >
      <span className="min-w-0 truncate">{word}</span>
      <ArrowRight className="h-4 w-4 shrink-0" aria-hidden="true" />
    </button>
  );
}

function PanelBodyContent({
  model, showingDraft, showingRoundThread, showPoints, onClosePoints, userId, listening, tiles, authorNames, activeThreadId, onCloseThread, onClose, covered, onAsk,
}: {
  model: ScreenModel;
  showingDraft: boolean;
  showingRoundThread: boolean;
  showPoints: boolean;
  onClosePoints: () => void;
  userId: string;
  listening?: ListeningGameState;
  tiles: readonly CallTile[];
  authorNames: Record<string, string>;
  activeThreadId: string | null;
  onCloseThread: () => void;
  onClose: () => void;
  covered: boolean;
  onAsk?: (partnerId: string, topic: AskTopic) => void;
}) {
  if (showingDraft && listening) {
    return (
      <ListeningDraftPanel
        conversationId={model.conversationId}
        userId={userId}
        game={listening}
        tiles={tiles}
        authorNames={authorNames}
        onAsk={(partnerId, topic) => onAsk?.(partnerId, topic)}
        onClosePanel={onClose}
      />
    );
  }
  if (showingRoundThread && model.chat && activeThreadId) {
    return (
      <ThreadPanel key={`thread:${activeThreadId}`} summary={model.chat} rootId={activeThreadId} highlightId={null} onBackToChat={onCloseThread} onClose={onClose} fill inCallPanel={{ closePanel: onClose }} />
    );
  }
  if (showPoints) {
    return <PointsPanel conversationId={model.conversationId} onClose={onClosePoints} embedded />;
  }
  // P1777: under the people list the chat is hidden, not gone; it must not mark messages read meanwhile.
  return <ConversationPane conversationId={model.conversationId} highlightId={null} paneVisible={!covered} embedded />;
}

/** The round and the chat take turns in here: the button that swapped them is gone with its side, so the panel takes focus. */
function useFocusAfterSwap(aside: React.RefObject<HTMLElement | null>, threadId: string | null) {
  const was = useRef(threadId);
  useEffect(() => {
    const lost = !document.activeElement || document.activeElement === document.body;
    if (was.current !== threadId && lost) aside.current?.focus({ preventScroll: true });
    was.current = threadId;
  }, [aside, threadId]);
}

/** Back from a Mirror thread to the list: the pressed button went with it. */
function useFocusAfterMirror(aside: React.RefObject<HTMLElement | null>, open: boolean) {
  const had = useRef(open);
  useEffect(() => {
    const lost = !document.activeElement || document.activeElement === document.body;
    if (had.current && !open && lost) aside.current?.focus({ preventScroll: true });
    had.current = open;
  }, [aside, open]);
}

/** The choice before a request (P1857, D5, D55). D39: it stays while a request to you
 *  waits or two other people run a round; a round of yours clears the choice itself (use-listening-round-events). */
function isDraftShown(isEventCall: boolean, mirrorTab: boolean, activeThreadId: string | null, listening?: ListeningGameState): boolean {
  return Boolean(isEventCall && !mirrorTab && !activeThreadId && listening?.drafting);
}

function resolvePanelViewFlags(
  isEventCall: boolean,
  mirrorTab: boolean,
  activeThreadId: string | null,
  listening?: ListeningGameState,
) {
  const showingDraft = isDraftShown(isEventCall, mirrorTab, activeThreadId, listening);
  const showingRoundThread = Boolean(!mirrorTab && activeThreadId);
  const openRound = listening?.openRound ?? null;
  const openRootId = openRound?.threadRootId ?? null;
  // D26: in Meeting chat and Your Mirror alike (round 2).
  const returnStatus =
    isEventCall && !showingDraft && !showingRoundThread && openRootId &&
    (openRound?.status === 'pending' || openRound?.status === 'active')
      ? openRound.status
      : null;
  return { showingDraft, showingRoundThread, openRootId, returnStatus };
}

/** Each thing the panel can show is its own part: one that failed to load does not stop the others. */
function boundaryKeyOf(call: string, activeThreadId: string | null, points: boolean): string {
  return `${call}:${activeThreadId ?? (points ? 'points' : 'chat')}`;
}

/** Your Mirror stands beside the chat while Clarify can be used here, or a thread of it is open. `mounted`: it was on
 *  screen in this panel, or has a thread open. */
function useMirrorTab(mirror: CallMirror | null, tab: ChatTab, transcribe: TranscribeAction | null) {
  const clarifyOn = useClarifyDraftAvailability(Boolean(transcribe)) === true;
  const hasThread = Boolean(mirror?.rootId);
  const withMirror = hasThread || Boolean(transcribe && clarifyOn);
  const mirrorTab = withMirror && tab === 'mirror';
  const [seen, setSeen] = useState(false);
  if (mirrorTab && !seen) setSeen(true);
  return { withMirror, mirrorTab, hasThread, mounted: withMirror && (mirrorTab || seen || hasThread) };
}

/** Your Mirror's own part of the panel: one that failed to load does not stop the chat, nor the next thread. */
function MirrorPart({ call, mirror, shown, transcribe, trayHasClarify }: { call: string; mirror: CallMirror; shown: boolean; transcribe: TranscribeAction | null; trayHasClarify: boolean }) {
  return (
    <div className={shown ? 'flex min-h-0 flex-1 flex-col' : 'hidden'}>
      <CallPartBoundary key={`${call}:${mirror.rootId ?? 'mirror'}`} part="chat-panel" fallback={<CallPanelFailed text={CALL_SCREEN_COPY.chatNotLoaded} />}>
        <MirrorTab mirror={mirror} transcribe={transcribe} visible={shown} trayHasClarify={trayHasClarify} />
      </CallPartBoundary>
    </div>
  );
}

function PointsHead({ onBack, onClose }: { onBack: () => void; onClose: () => void }) {
  return (
    <div className="flex h-12 shrink-0 items-center justify-between gap-2 border-b px-2.5" data-testid="call-points-header">
      <button type="button" data-testid="call-points-back" onClick={onBack} className="inline-flex min-h-10 items-center gap-1 rounded-md px-2 text-sm font-medium text-muted-foreground hover:bg-muted hover:text-foreground">
        <ArrowLeft className="h-4 w-4" aria-hidden="true" />
        <span>{LISTENING_GAME_UI.backToChat}</span>
      </button>
      <span className="truncate text-sm font-semibold">Points</span>
      <button type="button" aria-label={CALL_SCREEN_COPY.closeChat} title={CALL_SCREEN_COPY.closeChat} onClick={onClose} className={HEAD_BTN}>
        <X className="h-5 w-5" aria-hidden="true" />
      </button>
    </div>
  );
}

/** The panel's top row: the two tabs, or the way back from the points. A round and a draft bring their own. */
function PanelHead({ points, onPoints, isEventCall, mirrorTab, onTab, withMirror, onClose }: {
  points: boolean;
  onPoints: (show: boolean) => void;
  isEventCall: boolean;
  mirrorTab: boolean;
  onTab: (tab: ChatTab) => void;
  withMirror: boolean;
  onClose: () => void;
}) {
  const { canAsk = false, openTopicPicker } = useListeningGameContext() ?? {};
  if (points) return <PointsHead onBack={() => onPoints(false)} onClose={onClose} />;
  return <ChatPanelHead tab={mirrorTab ? 'mirror' : 'chat'} onTab={onTab} withMirror={withMirror} onOpenPoints={isEventCall ? () => onPoints(true) : undefined} onAskAboutTopic={canAsk ? openTopicPicker : undefined} onClose={onClose} />;
}

export function CallChatPanel({
  model, callCount, mirror, isEventCall, userId, listening, tiles, authorNames,
  activeThreadId, onOpenRoundThread, onCloseThread, onClose, mobileDrawer = false, covered = false, onAsk, tab, onTab, transcribe, trayHasClarify = false,
}: {
  model: ScreenModel;
  callCount: number;
  /** The Mirror chat and the thread open in its tab. */
  mirror: CallMirror | null;
  tab: ChatTab;
  onTab: (tab: ChatTab) => void;
  transcribe: TranscribeAction | null;
  /** The Clarify above the tray is on screen, so Your Mirror has none (D57). */
  trayHasClarify?: boolean;
  isEventCall: boolean;
  userId: string;
  listening?: ListeningGameState;
  tiles: readonly CallTile[];
  authorNames: Record<string, string>;
  activeThreadId: string | null;
  onOpenRoundThread: (rootId: string) => void;
  onCloseThread: () => void;
  onClose: () => void;
  /** Sends a request about the point or story picked here. */
  onAsk?: (partnerId: string, topic: AskTopic) => void;
  mobileDrawer?: boolean;
  /** P1777: the people list is over it; the panel stays mounted (a round keeps its state) but is not on screen. */
  covered?: boolean;
}) {
  const aside = useRef<HTMLElement>(null);
  const [showPoints, setShowPoints] = useState(false);
  useEffect(() => { setShowPoints(false); }, [model.conversationId]);
  const handleClose = () => { setShowPoints(false); onClose(); };
  useFocusAfterSwap(aside, activeThreadId);
  const aboveKeyboard = useSheetAboveKeyboard(!mobileDrawer);
  const { withMirror, mirrorTab, hasThread, mounted } = useMirrorTab(mirror, tab, transcribe);
  useFocusAfterMirror(aside, hasThread);
  const { showingDraft, showingRoundThread, openRootId, returnStatus } = resolvePanelViewFlags(
    isEventCall, mirrorTab, activeThreadId, listening,
  );
  const barWord = returnBarWord(returnStatus, listening, userId, authorNames);
  const containerClass = mobileDrawer ? SHEET_FRAME.phone : SHEET_FRAME.desktop;
  const activePoints = showPoints && !mirrorTab && !showingDraft && !showingRoundThread;
  const call = `${model.conversationId}:${callCount}`;

  return (
    <aside ref={aside} tabIndex={-1} aria-label={CALL_SCREEN_COPY.chat} data-testid={mobileDrawer ? 'call-mobile-drawer' : 'call-chat-panel'} className={containerClass} style={aboveKeyboard}>
      {!mobileDrawer && barWord && openRootId && (
        <ReturnToRoundStrip word={barWord} onReturn={() => { setShowPoints(false); onTab('chat'); onOpenRoundThread(openRootId); }} />
      )}
      {!showingDraft && !showingRoundThread && (
        <PanelHead points={activePoints} onPoints={setShowPoints} isEventCall={isEventCall} mirrorTab={mirrorTab} onTab={onTab} withMirror={withMirror} onClose={handleClose} />
      )}
      <div className="flex min-h-0 flex-1 flex-col">
        <NarrowColumn value={true}>
          {mounted && mirror && <MirrorPart call={call} mirror={mirror} shown={mirrorTab && !covered} transcribe={transcribe} trayHasClarify={trayHasClarify} />}
          {!mirrorTab && <CallPartBoundary key={boundaryKeyOf(call, activeThreadId, activePoints)} part="chat-panel" fallback={<CallPanelFailed text={CALL_SCREEN_COPY.chatNotLoaded} />}>
            <Suspense fallback={<CallPanelWait label={CALL_SCREEN_COPY.chatLoading} slowText={CALL_SCREEN_COPY.chatSlow} />}>
              <PanelBodyContent
                covered={covered}
                onAsk={onAsk}
                model={model}
                showingDraft={showingDraft}
                showingRoundThread={showingRoundThread}
                showPoints={activePoints}
                onClosePoints={() => setShowPoints(false)}
                userId={userId}
                listening={listening}
                tiles={tiles}
                authorNames={authorNames}
                activeThreadId={activeThreadId}
                onCloseThread={onCloseThread}
                onClose={handleClose}
              />
            </Suspense>
          </CallPartBoundary>}
        </NarrowColumn>
      </div>
    </aside>
  );
}
