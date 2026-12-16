/**
 * @file ClarifyDrafts.tsx
 * @description P1631: what a Clarify thread draws for the Mirror agent's side of the conversation. Each draft is a message FROM the Mirror (its face and name, as its replies are shown
 * everywhere): thinking, a point card (the lines it cites above it), suggestions when the agent found nothing to test, or a failure with Try again. The view draws the drafts of ONE place in the thread
 * (the ones that follow one owner message), so the thread reads in time order; the first place also carries the loading and load-failure lines, the last carries the
 * row under the latest card: "Another point" and "Publish to chat".
 */
import { Fragment, useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { useTopicsOpen } from './use-topics-open';
import { Loader2 } from 'lucide-react';
import { createPortal } from 'react-dom';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import type { ClarifyDraft } from '@/app/data/clarify-service';
import { ClarifyDraftCard } from './ClarifyDraftCard';
import { ClarifyStoryCard, ExistingStory, StoryPublishRow, TickList } from './ClarifyStoryTurns';
import { laterPartnerPointId, storyToChat } from './clarify-story-chat';
import { endLine, isStory, mirrorLine, refusedLine, type ThreadStart } from './clarify-story-lines';
import { cutLine, openStory, storyOf, useShown } from './clarify-story-view';
import { ClarifyPublishButton } from './ClarifyPublishButton';
import { MirrorThinking } from './MirrorReplyState';
import { Failed } from './ClarifyFailed';
import { MirrorMark } from './chat-kit';
import { ANOTHER_POINT_LABEL, CITED_LEAD, LOAD_FAILED_TEXT, MAKE_ANYWAY_INSTRUCTION, MAKE_ANYWAY_LABEL, NO_SPLIT_TEXT, RETRY_LABEL, TOPICS_LOADING_LABEL, TOPICS_LOAD_FAILED_TOAST, UPDATED_LEAD, warningSourceName } from './clarify-copy';
import { earlierDraftIds, mayAddAnother } from './clarify-timeline';
import type { ClarifyActions } from './use-clarify-actions';
import type { ClarifyTopicsControl } from './use-clarify-topics';
import type { ClarifyTopicSet } from '@/app/data/clarify-topics-service';
import { TopicList } from './ClarifyTopics';
import { Choices, DraftsLoading } from './ClarifyChoices';
import { listForcedOpen, listHasMore, listId, showsList } from './clarify-topics-model';

/** What the latest row needs to open "Another point"'s topic list and draw it (P1733). */
// waitOnly: the slot is there only so "Another point" waits for a read; the set it holds offers no list (r69 Codex #1)
interface TopicsSlot { control: ClarifyTopicsControl; name: string; open: boolean; onToggle: () => void; waitOnly?: boolean }

/**
 * One Mirror message: its face and name on one line, then what it says UNDER them across the whole width. Beside the face the card would lose 46px, and the
 * position row (which drops its words below 270px) would show icons only in a 370px side panel; under it, the row keeps its words from a 320px screen up.
 */
function AgentTurn({ name, children, testId }: { name: string; children: ReactNode; testId?: string }) {
  return (
    <div className="min-w-0 max-w-full space-y-1.5 px-3 pt-2.5" data-testid={testId ?? 'clarify-agent-turn'}>
      <div className="flex min-w-0 items-center gap-2.5">
        <MirrorMark size="md" />
        <p className="min-w-0 truncate text-[15px] font-semibold leading-6 text-foreground" data-testid="clarify-agent-name">{name}</p>
      </div>
      {children}
    </div>
  );
}

function Refused({ draft, onPick, latest, listShown }: { draft: ClarifyDraft; onPick: (text: string) => void; latest: boolean; listShown: boolean }) {
  return (
    <div data-testid={`clarify-refused-${draft.id}`} className="space-y-2">
      <p className="text-sm text-foreground">{NO_SPLIT_TEXT}</p>
      <div className="flex flex-wrap gap-2">
        {/* one list at a time: while "Topics the Mirror found" shows, the refusal's own suggestions stay hidden */}
        {!listShown && draft.suggestions.slice(0, 3).map((s) => (
          <Button key={s} type="button" variant="outline" className="h-auto min-h-11 whitespace-normal rounded-2xl px-3 py-2 text-left text-sm font-normal" onClick={() => onPick(s)} data-testid="clarify-suggestion">
            {s}
          </Button>
        ))}
        {/* only on the newest answer of the thread: it drafts from the pressed item although the Mirror found no split */}
        {latest && (
          <Button type="button" variant="outline" className="h-auto min-h-11 whitespace-normal rounded-2xl px-3 py-2 text-left text-sm font-normal" onClick={() => onPick(MAKE_ANYWAY_INSTRUCTION)} data-testid="clarify-make-anyway">
            {MAKE_ANYWAY_LABEL}
          </Button>
        )}
      </div>
    </div>
  );
}


/**
 * The lines a draft cites, in the Mirror only and never on the card (founder asks A5 and A7): the text the server read from the rows, with no names and
 * no count, under a lead that marks them as possibly wrong (live text is rough). A published card in the chat carries none of this.
 */
function CitedLines({ draft }: { draft: ClarifyDraft }) {
  const leadId = useId();
  const lines = draft.cited.filter((l) => l.text.trim() !== ''); // a row with no words would draw an empty bordered line
  if (lines.length === 0) return null;
  return (
    <div className="min-w-0 space-y-1" data-testid={`clarify-cited-${draft.id}`}>
      <p id={leadId} className="text-xs text-muted-foreground">{CITED_LEAD}</p>
      <ul className="space-y-1" aria-labelledby={leadId}>
        {lines.map((l) => (
          <li key={l.id} className="whitespace-pre-wrap break-words border-l-2 border-border pl-2 text-sm text-muted-foreground">{l.text}</li>
        ))}
      </ul>
    </div>
  );
}

/**
 * The card Publish belongs to: the newest finished point that is not an earlier version. A refine or Another point that failed, was capped or
 * found nothing to split leaves the card before it current, so that card keeps its Publish.
 */
function publishable(all: ClarifyDraft[]): ClarifyDraft | null {
  for (let i = all.length - 1; i >= 0; i--) {
    const d = all[i];
    // the server says which card is the latest (get_clarify_thread is_latest); an old answer without it counts as latest
    if (d && d.state === 'done' && d.point && d.isLatest !== false) return d;
  }
  return null;
}

/**
 * One way in: while the topic list has something to offer, "Another point" opens and closes it (aria-expanded, aria-controls when open) and makes no
 * Mirror call; when it has nothing left it does what it did before the list existed.
 */
function AnotherButton({ onAnother, topics }: { onAnother: () => void; topics?: TopicsSlot }) {
  const set = topics?.control.set;
  const toggles = topics && set && !topics.waitOnly && showsList(set) && (topics.open || listHasMore(set));
  const readState = topics?.control.readState;
  // "Another point" never guesses: until the topic read has answered, a tap waits for it (no Mirror call), then does what a tap on a ready list does
  const [waiting, setWaiting] = useState(false);
  // the state seen on the previous run: only a change INTO 'failed' while waiting is a failure that settled after the tap. A tap made while already
  // 'failed' calls readNow, which shows 'loading' until its read settles, so its own failure is such a change too; a tap alone never toasts.
  const prev = useRef(readState);
  // a read that fails while the tab is hidden is told when the tab is next shown, or the toast would come and go unseen (r63 Gemini #1)
  // A held toast is dropped once the topics load or the user taps again: it would then report a failure that no longer holds (r64 Gemini #1)
  const heldToast = useRef<(() => void) | null>(null);
  const dropHeld = () => {
    if (heldToast.current) document.removeEventListener('visibilitychange', heldToast.current);
    heldToast.current = null;
  };
  useEffect(() => dropHeld, []); // unmount only; dropHeld reads the ref
  const failToast = () => {
    if (document.visibilityState !== 'hidden') { toast.error(TOPICS_LOAD_FAILED_TOAST); return; }
    if (heldToast.current) return;
    const onShown = () => {
      if (document.visibilityState === 'hidden') return;
      document.removeEventListener('visibilitychange', onShown);
      heldToast.current = null;
      toast.error(TOPICS_LOAD_FAILED_TOAST);
    };
    heldToast.current = onShown;
    document.addEventListener('visibilitychange', onShown);
  };
  useEffect(() => {
    const before = prev.current;
    prev.current = readState;
    if (readState === 'ready') dropHeld();
    if (!waiting) return;
    // the read answered, or the list's slot went away meanwhile (a read whose set draws no list here): the tap does what a tap does now. A slot that
    // went away must not leave the button waiting for good (r62: GLM #1, Gemini #5)
    if (!topics || readState === 'ready') {
      setWaiting(false);
      if (toggles) topics.onToggle();
      // metered-services rule 3: a tab hidden since the tap starts no Mirror run; the tap is dropped and the button is back to normal (r62 Codex #1)
      else if (document.visibilityState !== 'hidden') onAnother();
    } else if (readState === 'failed' && before !== 'failed') {
      setWaiting(false);
      // the answer shown could not be brought up to date: a list it offers is still opened (no Mirror call, so no guess); with none, the toast
      if (toggles) topics.onToggle(); else failToast();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- acts on a change of the read state, of waiting or of the slot; the rest is read as of that render
  }, [readState, waiting, !!topics]);
  const notReady = !!topics && readState !== 'ready';
  const onTap = () => {
    // closing an open list needs no answer: it is done at once, even while a read is out (r66 Codex #1)
    if (!notReady || (toggles && topics.open)) { if (toggles) topics.onToggle(); else onAnother(); return; }
    if (waiting) return;
    dropHeld();
    // a tap after failed reads asks for one read (the answer shown may predate the newest press, r69 Gemini #2). If none could be made, it is
    // answered at once as a failed wait is: the list the shown answer offers, else the toast; never a Mirror call (r68 Codex #3)
    if (readState === 'failed' && !topics.control.readNow()) { if (toggles) topics.onToggle(); else failToast(); return; }
    setWaiting(true);
  };
  return (
    <>
    {/* aria-busy is not announced; the wait is (r63 GLM #2). Outside the row, which holds only its buttons (P1631's order) */}
    {createPortal(<span className="sr-only" role="status" data-testid="clarify-another-status">{waiting ? TOPICS_LOADING_LABEL : ''}</span>, document.body)}
    <Button
      type="button" variant="outline" className="h-11 min-h-11 border-blue-600 text-blue-600 hover:bg-blue-50 hover:text-blue-700"
      onClick={onTap} data-testid="clarify-another" aria-busy={waiting || undefined}
      aria-expanded={toggles ? topics.open : undefined} aria-controls={toggles && topics.open ? listId(set.id) : undefined}
    >
      {waiting ? <><Loader2 className="h-4 w-4 animate-spin motion-reduce:animate-none" aria-hidden />{TOPICS_LOADING_LABEL}</> : ANOTHER_POINT_LABEL}
    </Button>
    </>
  );
}

/** A right-aligned row: Another point (the product's blue-outline secondary) and/or Publish to chat (the filled primary, right-most). */
function LatestRow({ latest, onAnother, onPublished, onReload, sourceName, topics, second }: { latest: ClarifyDraft | null; onAnother?: () => void; onPublished?: ClarifyActions['onPublished']; onReload?: () => void; sourceName?: string; topics?: TopicsSlot; second?: boolean }) {
  const set = topics?.control.set;
  const buttons = (
    <>
      {onAnother && <AnotherButton onAnother={onAnother} topics={topics} />}
      {latest?.point && (
        <ClarifyPublishButton
          id={latest.id} pointId={latest.point.id} serverHasPosition={latest.point.ownerPosition !== null}
          published={latest.published.length > 0} sourceKind={latest.sourceKind} visibility={latest.visibility ?? 'private'} publicWarning={latest.publicWarning} everPublished={latest.everPublished === true} statement={latest.point.statement} sourceName={sourceName} onReload={onReload} onPublished={onPublished} second={second}
        />
      )}
    </>
  );
  return (
    <>
      <div className="flex flex-wrap items-center justify-end gap-2 px-3 pt-1" data-testid="clarify-latest-row">{buttons}</div>
      {topics?.open && !topics.waitOnly && set && showsList(set) && <TopicList set={set} control={topics.control} name={topics.name} />}
    </>
  );
}

export interface ClarifyDraftsViewProps {
  /** The drafts drawn here: the ones that follow one owner message. */
  drafts: ClarifyDraft[];
  /** Every draft of the thread, for what only the whole shows (which cards are earlier versions, which is the latest). */
  all: ClarifyDraft[];
  loaded: boolean;
  failed: boolean;
  /** The Mirror's shown name. */
  name: string;
  userId: string;
  /** The card a Mention in chat names (its pill is in the typing box), or null. */
  mentionedId: string | null;
  onMention: (draftId: string) => void;
  actions: ClarifyActions;
  onReload: () => void;
  /** The first place: it also draws the loading skeleton and the load-failure line. */
  first: boolean;
  /** The last place: it draws "Another point" under the latest card. */
  last: boolean;
  /** P1722: a New point thread the owner has not replied in yet: the composer is the action, so no "Another point". */
  awaitingFirstReply?: boolean;
  /** P1722: the source chat's own title (the Clarify root's snapshot), named in the warning before a point goes public. */
  sourceTitle?: string | null;
  /** The thread's one open state for the topic list (useTopicsOpen); a view drawn alone keeps its own. */
  topicsOpen?: [boolean, () => void];
  /** The drafts drawn at the thread's last place, so an earlier place can tell whether a row there draws the open list. */
  lastDrafts?: ClarifyDraft[];
  /** P1733: the topic list of this thread. Absent (the gate fixture, tests of the drafts alone) draws no topics and makes no call. */
  topics?: ClarifyTopicsControl;
  /** P1632: how the thread started, and the question it opens with while the owner has said nothing. */
  start?: ThreadStart;
  /** P1632: where "Write it myself" goes when the Mirror cannot help; drawn in the latest card's failure line. */
  self?: string | null;
  question?: string | null;
  /** The owner's own story on the point this thread was started for: shown, and nothing is drafted. */
  existingStoryId?: string | null;
  /** P1632 decision 34: the press found several points and the owner has not chosen yet (thread-wide); `choosing`: this place draws the choices. */
  chooseActive?: boolean;
  choosing?: boolean;
  /** the first draft after the waiting one: the choices are drawn just before it when it is at this place, else after this place's drafts */
  chooseBefore?: string | null;
  /** the topic read for the waiting draft has landed; until then a loading line stands where the choices go (r2 Gemini #3) */
  chooseReady?: boolean;
}

function Say({ text }: { text: string | null | undefined }) {
  return text ? <p className="break-words text-sm text-foreground" data-testid="clarify-say">{text}</p> : null;
}

/** "Write it myself" in a failure line: the thread's latest card only. */
function failedSelf(draft: ClarifyDraft, props: ClarifyDraftsViewProps): { self: string | null; startKind: string | undefined } {
  const latest = props.all[props.all.length - 1]?.id === draft.id;
  return { self: latest ? props.self ?? null : null, startKind: props.start?.startKind ?? undefined };
}

function DraftTurn({ draft, props, earlier, listShown }: { draft: ClarifyDraft; props: ClarifyDraftsViewProps; earlier: ReadonlySet<string>; listShown: boolean }) {
  const { name, userId, actions, all, mentionedId, onMention } = props;
  useShown(draft);
  const line = mirrorLine(draft, all, props.start ?? {});
  const cut = cutLine(draft, all);
  const found = refusedLine(draft);
  if (found !== undefined) return found || cut ? <AgentTurn name={name}><Say text={cut} /><Say text={found} /></AgentTurn> : null;
  if (draft.state === 'queued' || draft.state === 'running') return <AgentTurn name={name}><MirrorThinking name={name} testId="clarify-thinking" className="" /></AgentTurn>;
  if (draft.state === 'refused') return <AgentTurn name={name}><Refused draft={draft} onPick={actions.onPick} latest={all[all.length - 1]?.id === draft.id} listShown={listShown} /></AgentTurn>;
  // while its guess run works, the question carries the Mirror's own thinking until the guesses come (founder testing)
  if (draft.state === 'ask' || draft.state === 'guesses') return <AgentTurn name={name}><Say text={line} />{draft.guessState && <MirrorThinking name={name} testId="clarify-thinking" className="" />}</AgentTurn>;
  if (draft.state === 'ticks') return <AgentTurn name={name}><Say text={cut} /><Say text={line} /><TickList draft={draft} onChanged={actions.onChanged} /></AgentTurn>;
  if (draft.state !== 'done') return <AgentTurn name={name}><Failed draft={draft} onRetry={() => actions.onRetry(draft)} {...failedSelf(draft, props)} /></AgentTurn>;
  const refines = !!draft.refineTargetId && all.some((d) => d.id === draft.refineTargetId);
  if (isStory(draft)) {
    return <AgentTurn name={name}><Say text={cut} /><Say text={line} /><CitedLines draft={draft} /><ClarifyStoryCard draft={draft} userId={userId} onChanged={actions.onChanged} toChat={storyToChat(draft, all)} laterPointId={laterPartnerPointId(draft, all)} /></AgentTurn>;
  }
  return (
    <AgentTurn name={name}>
      <Say text={cut} />
      <Say text={line} />
      <CitedLines draft={draft} />
      {refines && <p className="text-sm text-muted-foreground" data-testid="clarify-updated-lead">{UPDATED_LEAD}</p>}
      <ClarifyDraftCard draft={draft} userId={userId} onChanged={actions.onChanged} earlier={earlier.has(draft.id)} mentioned={mentionedId === draft.id} onMention={() => onMention(draft.id)} sourceName={warningSourceName(draft.sourceKind, props.sourceTitle ?? null)} storyId={storyOf(draft, all)} />
    </AgentTurn>
  );
}

/**
 * P1733: where the topic list goes. A refused press with two or more topics shows its list open under the refusal, with no toggle (spec Solution 8);
 * otherwise the last place carries the list in its latest row, opened by "Another point".
 */
function topicsPlan(props: ClarifyDraftsViewProps, open: boolean, onToggle: () => void): { forced: { set: ClarifyTopicSet; control: ClarifyTopicsControl } | null; slot: TopicsSlot | undefined } {
  const { topics, all, last, name } = props;
  const set = topics?.set ?? null;
  if (!topics) return { forced: null, slot: undefined };
  // P1632 decision 34: while the owner chooses, the choices are the only list, open where the press's draft would be, once the read for it has landed
  if (props.chooseActive) return { forced: props.choosing && props.chooseReady !== false && set ? { set, control: topics } : null, slot: undefined };
  // no set yet and the read not answered: "Another point" still needs the control, to wait for the read instead of guessing
  if (!set) return { forced: null, slot: last ? { control: topics, name, open, onToggle } : undefined };
  const pressState = all.find((d) => d.id === set.pressDraftId)?.state;
  // a refused press with fewer than two topics is today's refusal: nothing was drafted, so its one topic is not "other"
  // ...unless a read that may bring a newer press's list is still to come: "Another point" then keeps the control, to wait rather than guess (r68 Codex #2)
  if (pressState === 'refused' && set.topics.length < 2) return { forced: null, slot: last && topics.readState !== 'ready' ? { control: topics, name, open, onToggle, waitOnly: true } : undefined };
  // forced open until a later draft is done: only then is there a row (Publish, Another point) to carry the toggle. While a pick's draft is thinking,
  // refused or failed there is none, and the list (with that row's Retry) would be unreachable
  const pressAt = all.findIndex((d) => d.id === set.pressDraftId);
  const doneAfter = pressAt >= 0 && all.slice(pressAt + 1).some((d) => d.state === 'done');
  if (!doneAfter && listForcedOpen(set, pressState)) return { forced: { set, control: topics }, slot: undefined };
  return { forced: null, slot: last ? { control: topics, name, open, onToggle } : undefined };
}

/** Publish sits right under the card it publishes, wherever that card is drawn (a newer run that is thinking, failed or found nothing comes
 *  after it). Another point sits at the end of the thread; when the current card is the last thing drawn, the two share one row. */
function rowPlacement({ drafts, all, last, awaitingFirstReply, chooseActive }: ClarifyDraftsViewProps) {
  // P1632 decision 34: while the owner chooses, the choices are the next step; Another point would start a new press
  const another = Boolean(last && !awaitingFirstReply && !chooseActive && mayAddAnother(all) && !openStory(all));
  const current = publishable(all);
  const here = current && drafts.some((d) => d.id === current.id) ? current : null;
  const shared = another && here !== null && drafts[drafts.length - 1]?.id === here.id;
  return { another, here, shared };
}


/** P1733 (founder, 2026-12-02): one list at a time; true when "Topics the Mirror found" is on screen, so a refusal's own suggestions hide. */
function topicListShown(
  forced: { set: ClarifyTopicSet } | null,
  slot: TopicsSlot | undefined,
  topicSet: ClarifyTopicSet | null | undefined,
): boolean {
  if (forced !== null) return true;
  return Boolean(slot && slot.open && !slot.waitOnly && topicSet && showsList(topicSet));
}

/** Whether "Topics the Mirror found" is on screen anywhere in the thread: a forced list is drawn under its press draft; an
 *  open one only on a row of the last place (Another point, or the current card's Publish row). Review round 27 (Codex):
 *  an open state with no such row draws nothing, so the refusal's suggestions must stay. */
function listDrawnAnywhere(props: ClarifyDraftsViewProps, open: boolean, onToggle: () => void): boolean {
  if (props.chooseActive) return true;
  const atLast = props.last ? props : { ...props, last: true, drafts: props.lastDrafts ?? [] };
  const { forced, slot } = topicsPlan(atLast, open, onToggle);
  if (forced !== null) return true;
  const { another, here } = rowPlacement(atLast);
  return (another || here !== null) && topicListShown(null, slot, props.topics?.set);
}

/** A place with no drafts, no "Another point", no question, no existing story and no load failure draws nothing. */
function drawsNothing({ drafts, first, failed, choosing }: ClarifyDraftsViewProps, another: boolean, question: string | null | undefined, existing: string | null | undefined): boolean {
  return drafts.length === 0 && !another && !question && !existing && !(first && failed) && !choosing;
}

/** What the thread draws at one place for a set of drafts: pure, so every state can be rendered with no network (and by the P955 gate fixture). */
export function ClarifyDraftsView(props: ClarifyDraftsViewProps) {
  const { drafts, all, loaded, failed, onReload, first, actions } = props;
  const own = useTopicsOpen(props.topics?.set?.id);
  const [topicsOpen, toggleTopics] = props.topicsOpen ?? own;
  if (!loaded) return first ? <DraftsLoading /> : null;
  const earlier = earlierDraftIds(all);
  const { another, here, shared } = rowPlacement(props);
  const question = first ? props.question : null;
  const existing = first ? props.existingStoryId : null;
  if (drawsNothing(props, another, question, existing)) return null;
  const { forced, slot } = topicsPlan(props, topicsOpen, toggleTopics);
  // One list at a time across the whole thread: judged as the last place would draw it, wherever this place is.
  const listShown = listDrawnAnywhere(props, topicsOpen, toggleTopics);
  const standalone = another && !shared; // that row has Another point and alone carries the slot, so the list never shows twice; else the Publish row carries it (list only, no toggle)
  return (
    <div className="min-w-0 max-w-full space-y-1" data-testid="clarify-drafts">
      {first && failed && (
        <div role="alert" data-testid="clarify-load-failed" className="flex flex-wrap items-center gap-x-2 px-3 text-sm text-muted-foreground">
          <span>{LOAD_FAILED_TEXT}</span>
          <Button type="button" variant="ghost" className="h-11 min-h-11 text-blue-700 hover:bg-blue-50 hover:text-blue-700" onClick={onReload} data-testid="clarify-reload">{RETRY_LABEL}</Button>
        </div>
      )}
      {question && <AgentTurn name={props.name}><Say text={question} /></AgentTurn>}
      {existing && <AgentTurn name={props.name}><ExistingStory storyId={existing} userId={props.userId} /></AgentTurn>}
      {drafts.map((d) => (
        <Fragment key={d.id}>
          <Choices place={props} forced={forced} at={d.id} drafts={drafts} />
          <DraftTurn draft={d} props={props} earlier={earlier} listShown={listShown} />
          {!props.choosing && forced?.set.pressDraftId === d.id && <TopicList set={forced.set} control={forced.control} name={props.name} forced />}
          {here?.id === d.id && <LatestRow latest={here} onAnother={shared ? actions.onAnother : undefined} onPublished={actions.onPublished} onReload={onReload} sourceName={warningSourceName(here.sourceKind, props.sourceTitle ?? null)} topics={standalone ? undefined : slot} second={!!here.linkStoryId} />}
          {isStory(d) && d.state === 'done' && d.isLatest !== false && !d.storyPublished && <StoryPublishRow draft={d} all={all} userId={props.userId} onChanged={actions.onChanged} />}
        </Fragment>
      ))}
      <Choices place={props} forced={forced} at={null} drafts={drafts} />
      {props.last && drafts.length > 0 && endLine(all) && <AgentTurn name={props.name}><Say text={endLine(all)} /></AgentTurn>}
      {standalone && <LatestRow latest={null} onAnother={actions.onAnother} topics={slot} />}
    </div>
  );
}
