/**
 * @file CallChatPanel.tsx
 * @description The call's chat (P1857, D12): beside the call on a desktop, over its lower part on a phone, with the tabs
 * "Meeting chat" and "Your Mirror". The choice before a request, a round's thread and Points stand in its place. D57: Your
 * Mirror, once seen, stays mounted behind the other tab, so its open thread and typed text are there again.
 */
import { Suspense, lazy, useEffect, useRef, useState, type KeyboardEvent, type ComponentProps, type RefObject } from 'react';
import { useBackBesideTabs } from './room/use-back-beside-tabs';
import { ThreadBackArrow } from './room/ThreadBackArrow';
import { useSheetOver } from './room/use-sheet-over';
import { ArrowLeft, ArrowRight, MoreVertical, Sparkles, X } from 'lucide-react';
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
import type { AskTopic } from '@/app/hooks/use-listening-actions';
import type { ListeningGameState } from '@/app/hooks/use-listening-game';
import type { CallTile } from '@/lib/calls/use-call';
import { ListeningDraftPanel } from '@/app/pages/chat/call/ListeningDraftPanel';
import { useCallChatFocus } from '@/app/pages/chat/call/call-chat-focus';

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
  /** Round 7, D96: a Clarify thread is open in Your Mirror; its way back is an arrow left of the tabs. */
  onBack?: () => void;
  /** The arrow has no room left of the tabs (measured): it stands on the line under them (MirrorTab.tsx). */
  onBackUnder?: (under: boolean) => void;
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

function ChatPanelHead(props: HeadProps) {
  // Round 7, D91: no "Ask about a point or story" here; Request to listen, above the tray and under each card, does it.
  return <ChatPanelTopRow {...props} />;
}

function ChatPanelTopRow({ tab, onTab, withMirror, onOpenPoints, onBack, onBackUnder, onClose }: HeadProps) {
  const { listRef, beside } = useBackBesideTabs(Boolean(onBack && withMirror), onBackUnder);
  return (
    <div className="flex h-12 shrink-0 items-center gap-1 border-b px-2">
      {onBack && beside && <ThreadBackArrow onBack={onBack} />}
      {withMirror ? (
        <div ref={listRef} role="tablist" tabIndex={-1} aria-label={CALL_SCREEN_COPY.chat} onKeyDown={(e) => onTabKey(e, tab, onTab)} className="flex min-w-0 flex-1 overflow-hidden rounded-lg border">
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
  model, showPoints, onClosePoints, covered,
}: {
  model: ScreenModel;
  showPoints: boolean;
  onClosePoints: () => void;
  covered: boolean;
}) {
  // P1857 round 7, D98: after a publish in the call, the chat opens on the published card.
  const focusCard = useCallChatFocus(model.conversationId);
  if (showPoints) {
    return <PointsPanel conversationId={model.conversationId} onClose={onClosePoints} embedded />;
  }
  // P1777: under the people list the chat is hidden, not gone; it must not mark messages read meanwhile.
  return <ConversationPane conversationId={model.conversationId} highlightId={focusCard} paneVisible={!covered} embedded />;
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
function isDraftShown(isEventCall: boolean, mirrorTab: boolean, activeThreadId: string | null, choosing: boolean): boolean {
  return isEventCall && !mirrorTab && !activeThreadId && choosing;
}

function resolvePanelViewFlags(
  isEventCall: boolean,
  mirrorTab: boolean,
  activeThreadId: string | null,
  choosing: boolean,
  listening?: ListeningGameState,
) {
  const showingDraft = isDraftShown(isEventCall, mirrorTab, activeThreadId, choosing);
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

/** Your Mirror stands beside the chat while Clarify can be used here, or a thread of it is open. `mounted`: it was on
 *  screen in this panel, or has a thread open. D114: a press on Clarify opens it also before the server has said whether
 *  Clarify is on. */
function useMirrorTab(mirror: CallMirror | null, tab: ChatTab, transcribe: TranscribeAction | null) {
  const answer = useClarifyDraftAvailability(Boolean(transcribe));
  const clarifyOn = answer === true || (answer === null && tab === 'mirror');
  const hasThread = Boolean(mirror?.rootId);
  const withMirror = hasThread || Boolean(transcribe && clarifyOn);
  const mirrorTab = withMirror && tab === 'mirror';
  const [seen, setSeen] = useState(false);
  if (mirrorTab && !seen) setSeen(true);
  return { withMirror, mirrorTab, hasThread, mounted: withMirror && (mirrorTab || seen || hasThread) };
}

/** Which round's thread is mounted: the one on screen, or your own round, once seen, while the chat, Your Mirror or a closed
 *  panel hides it (D69), so a number or a slider not sent yet is there when you come back. */
function useMountedRound(shown: string | null, ownRoundRoot: string | null): string | null {
  const [kept, setKept] = useState<string | null>(null);
  const next = shown ?? (kept !== null && kept === ownRoundRoot ? kept : null);
  if (kept !== next) setKept(next);
  return next;
}

function RoundPart({ call, summary, rootId, shown, onCloseThread, onClose }: { call: string; summary: NonNullable<ScreenModel['chat']>; rootId: string; shown: boolean; onCloseThread: () => void; onClose: () => void }) {
  const focusCard = useCallChatFocus(summary.conversationId, rootId); // round 7 review: a card published into this thread
  return (
    <div data-testid="call-panel-round" className={shown ? 'flex min-h-0 flex-1 flex-col' : 'hidden'}>
      <CallPartBoundary key={`${call}:${rootId}`} part="chat-panel" fallback={<CallPanelFailed text={CALL_SCREEN_COPY.chatNotLoaded} />}>
        <Suspense fallback={<CallPanelWait label={CALL_SCREEN_COPY.chatLoading} slowText={CALL_SCREEN_COPY.chatSlow} />}>
          <ThreadPanel key={`thread:${rootId}`} summary={summary} rootId={rootId} highlightId={focusCard} onBackToChat={onCloseThread} onClose={onClose} fill focusable={shown} inCallPanel={{ closePanel: onClose }} />
        </Suspense>
      </CallPartBoundary>
    </div>
  );
}

/** Your Mirror's own part of the panel: one that failed to load does not stop the chat, nor the next thread. */
function MirrorPart({ call, mirror, shown, transcribe, trayHasClarify, backUnder }: { call: string; mirror: CallMirror; shown: boolean; transcribe: TranscribeAction | null; trayHasClarify: boolean; backUnder: boolean }) {
  return (
    <div className={shown ? 'flex min-h-0 flex-1 flex-col' : 'hidden'}>
      <CallPartBoundary key={`${call}:${mirror.rootId ?? 'mirror'}`} part="chat-panel" fallback={<CallPanelFailed text={CALL_SCREEN_COPY.chatNotLoaded} />}>
        <MirrorTab mirror={mirror} transcribe={transcribe} visible={shown} trayHasClarify={trayHasClarify} backUnder={backUnder} />
      </CallPartBoundary>
    </div>
  );
}

/** D65: the choice before a request. The chat or Your Mirror hides it and it stays mounted, so a point found by searching,
 *  and what was typed, are there when you come back. */
function DraftPart({ on, call, shown, listening, onAsk, ...draft }: Omit<ComponentProps<typeof ListeningDraftPanel>, 'game' | 'onAsk'> & { on: boolean; call: string; shown: boolean; listening?: ListeningGameState; onAsk?: (partnerId: string, topic: AskTopic) => void }) {
  if (!on || !listening?.drafting) return null;
  return (
    <div className={shown ? 'flex min-h-0 flex-1 flex-col' : 'hidden'}>
      <CallPartBoundary key={call} part="chat-panel" fallback={<CallPanelFailed text={CALL_SCREEN_COPY.chatNotLoaded} />}>
        <Suspense fallback={<CallPanelWait label={CALL_SCREEN_COPY.chatLoading} slowText={CALL_SCREEN_COPY.chatSlow} />}>
          <ListeningDraftPanel {...draft} game={listening} shown={shown} onAsk={(partnerId, topic) => onAsk?.(partnerId, topic)} />
        </Suspense>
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
function PanelHead({ points, onPoints, isEventCall, mirrorTab, onTab, withMirror, onBack, onBackUnder, onClose }: {
  points: boolean;
  onPoints: (show: boolean) => void;
  isEventCall: boolean;
  mirrorTab: boolean;
  onTab: (tab: ChatTab) => void;
  withMirror: boolean;
  onBack?: () => void;
  onBackUnder: (under: boolean) => void;
  onClose: () => void;
}) {
  if (points) return <PointsHead onBack={() => onPoints(false)} onClose={onClose} />;
  return <ChatPanelHead tab={mirrorTab ? 'mirror' : 'chat'} onTab={onTab} withMirror={withMirror} onOpenPoints={isEventCall ? () => onPoints(true) : undefined} onBack={onBack} onBackUnder={onBackUnder} onClose={onClose} />;
}

const PANEL_FRAME = {
  phone: { testId: 'call-mobile-drawer', className: SHEET_FRAME.phone },
  phoneChoice: { testId: 'call-mobile-drawer', className: SHEET_FRAME.phoneAboveTray },
  phoneRound: { testId: 'call-mobile-drawer', className: SHEET_FRAME.phoneRound },
  desktop: { testId: 'call-chat-panel', className: SHEET_FRAME.desktop },
} as const;

/** The choice ends above the call's buttons (D82); over a keyboard every sheet ends at the keyboard (useSheetAboveKeyboard).
 *  A round is as tall as it needs, leaving the pair's pictures in view (round 7, D102). */
function panelFrame(phone: boolean, choice: boolean, overKeyboard: boolean, round = false) {
  if (!phone) return PANEL_FRAME.desktop;
  if (choice && !overKeyboard) return PANEL_FRAME.phoneChoice;
  return round && !overKeyboard ? PANEL_FRAME.phoneRound : PANEL_FRAME.phone;
}

/** What the panel's parts are made of, from which view is on. */
function usePanelParts(o: { model: ScreenModel; callCount: number; flags: ReturnType<typeof resolvePanelViewFlags>; mirrorTab: boolean; showPoints: boolean; activeThreadId: string | null; ownRoundRoot: string | null }) {
  const { model, flags, mirrorTab } = o;
  const roundRoot = useMountedRound(flags.showingRoundThread ? o.activeThreadId : null, o.ownRoundRoot);
  const plain = !flags.showingDraft && !flags.showingRoundThread;
  return {
    call: `${model.conversationId}:${o.callCount}`,
    round: roundRoot && model.chat ? { rootId: roundRoot, summary: model.chat } : null,
    plain,
    activePoints: o.showPoints && !mirrorTab && plain,
    showsBody: !mirrorTab && !flags.showingDraft && !(flags.showingRoundThread && model.chat),
  };
}

/** The panel's frame: a desktop column, or a phone sheet that sits above the keyboard. A phone's round sheet tells the
 *  stage how far it reaches over it (round 7, D102), unless the keyboard is up. */
function usePanelFrame(aside: RefObject<HTMLElement | null>, phone: boolean, flags: { showingDraft: boolean; showingRoundThread: boolean }, covered: boolean) {
  const aboveKeyboard = useSheetAboveKeyboard(!phone);
  const roundSheet = phone && flags.showingRoundThread && !covered;
  useSheetOver(aside, roundSheet && aboveKeyboard === undefined);
  return { frame: panelFrame(phone, flags.showingDraft, aboveKeyboard !== undefined, roundSheet), aboveKeyboard };
}

/** Your Mirror with a thread open goes back to its list (D96: the arrow beside the tabs). */
const threadBackOf = (mirrorTab: boolean, mirror: CallMirror | null) => (mirrorTab && mirror?.rootId ? mirror.back : undefined);

/** "Meeting chat" is the chat, also over a kept choice (D65). */
function tabPress(choosing: boolean, showChat: () => void, onTab: (tab: ChatTab) => void) {
  return (next: ChatTab) => { if (next === 'chat' && choosing) showChat(); onTab(next); };
}

export function CallChatPanel({
  model, callCount, mirror, isEventCall, userId, listening, tiles, authorNames,
  activeThreadId, onOpenRoundThread, onCloseThread, onClose, mobileDrawer = false, covered = false, onAsk, tab, onTab, transcribe, trayHasClarify = false, ownRoundRoot = null, choosing = false,
}: {
  model: ScreenModel;
  callCount: number;
  /** The Mirror chat and the thread open in its tab. */
  mirror: CallMirror | null;
  tab: ChatTab;
  onTab: (tab: ChatTab) => void;
  transcribe: TranscribeAction | null;
  /** A desktop: Clarify is above the tray, so Your Mirror has none (D69). */
  trayHasClarify?: boolean;
  /** A desktop: the thread of your own request that waits or round that runs. */
  ownRoundRoot?: string | null;
  /** The choice before a request is on (D55), and the person has not gone to the chat since (D65). */
  choosing?: boolean;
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
  const pressTab = tabPress(choosing, onCloseThread, onTab);
  useFocusAfterSwap(aside, activeThreadId);
  const { withMirror, mirrorTab, hasThread, mounted } = useMirrorTab(mirror, tab, transcribe);
  useFocusAfterMirror(aside, hasThread);
  const flags = resolvePanelViewFlags(isEventCall, mirrorTab, activeThreadId, choosing, listening);
  const { showingDraft, showingRoundThread, openRootId, returnStatus } = flags;
  const { call, round, plain, activePoints, showsBody } = usePanelParts({ model, callCount, flags, mirrorTab, showPoints, activeThreadId, ownRoundRoot });
  const barWord = mobileDrawer ? null : returnBarWord(returnStatus, listening, userId, authorNames);
  const { frame, aboveKeyboard } = usePanelFrame(aside, mobileDrawer, flags, covered);
  const [backUnder, setBackUnder] = useState(false);
  const threadBack = threadBackOf(mirrorTab, mirror);

  return (
    <aside ref={aside} tabIndex={-1} aria-label={CALL_SCREEN_COPY.chat} data-testid={frame.testId} className={frame.className} style={aboveKeyboard}>
      {barWord && openRootId && (
        <ReturnToRoundStrip word={barWord} onReturn={() => { setShowPoints(false); onTab('chat'); onOpenRoundThread(openRootId); }} />
      )}
      {plain && (
        <PanelHead points={activePoints} onPoints={setShowPoints} isEventCall={isEventCall} mirrorTab={mirrorTab} onTab={pressTab} withMirror={withMirror} onBack={threadBack} onBackUnder={setBackUnder} onClose={handleClose} />
      )}
      <div className="flex min-h-0 flex-1 flex-col">
        <NarrowColumn value={true}>
          {mounted && mirror && <MirrorPart call={call} mirror={mirror} shown={mirrorTab && !covered} transcribe={transcribe} trayHasClarify={trayHasClarify} backUnder={backUnder} />}
          {round && <RoundPart call={call} summary={round.summary} rootId={round.rootId} shown={showingRoundThread && !covered} onCloseThread={onCloseThread} onClose={handleClose} />}
          <DraftPart on={isEventCall} call={call} shown={showingDraft && !covered} listening={listening} conversationId={model.conversationId} userId={userId} tiles={tiles} authorNames={authorNames} onAsk={onAsk} onClosePanel={handleClose} />
          {showsBody && <CallPartBoundary key={`${call}:${activePoints ? 'points' : 'chat'}`} part="chat-panel" fallback={<CallPanelFailed text={CALL_SCREEN_COPY.chatNotLoaded} />}>
            <Suspense fallback={<CallPanelWait label={CALL_SCREEN_COPY.chatLoading} slowText={CALL_SCREEN_COPY.chatSlow} />}>
              <PanelBodyContent
                covered={covered}
                model={model}
                showPoints={activePoints}
                onClosePoints={() => setShowPoints(false)}
              />
            </Suspense>
          </CallPartBoundary>}
        </NarrowColumn>
      </div>
    </aside>
  );
}
