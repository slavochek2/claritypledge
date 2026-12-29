/**
 * @file ClarifyTopics.tsx
 * @description P1733: the open topic list under a Clarify press ("Another point" opens and closes it). P1632 decision 28: shown as choices,
 * like guesses: the Mirror asks "Which one do you mean?", then one blue-bordered button per topic. Labels are model text: plain React text only.
 */
import { useLanguage } from '@/i18n/use-language';
import { useState, type ReactNode } from 'react';
import { Check, Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import type { ClarifyTopic, ClarifyTopicSet } from '@/app/data/clarify-topics-service';
import { MirrorThinking } from './MirrorReplyState';
import {
  CAPPED_TEXT, CLARIFY_WAITING_TEXT, FAILED_TEXT, NO_MORE_TOPICS_TEXT, RETRY_LABEL, SHOW_MORE_LABEL, TOPICS_QUESTION, TOPIC_DRAFTED_TEXT, TOPIC_OPEN_LABEL, TOPIC_REFUSED_TEXT, TOPIC_STARTING_TEXT,
} from './clarify-copy';
import { listId, otherTopics, rowStatus } from './clarify-topics-model';
import { ClarifyChoice } from './ClarifyChoice';
import { scrollToDraftCard, type ClarifyTopicsControl } from './use-clarify-topics';

const ROW_BASE = 'flex min-h-11 w-full min-w-0 items-start justify-between gap-2 px-3 py-2 text-left';
const OUTLINE_BLUE = 'h-11 min-h-11 border-blue-600 text-blue-600 hover:bg-blue-50 hover:text-blue-700';
const LIST_TESTID = 'clarify-topic-list';

/** Decision 28: a topic shows its label only, in plain words: no quote, no minute, no arrow. */
function RowText({ topic, muted }: { topic: ClarifyTopic; muted: boolean }) {
  return <span className={`block min-w-0 break-words text-sm ${muted ? 'text-muted-foreground' : 'text-foreground'}`}>{topic.label}</span>;
}

/** `starting`: the retry's call is out. Retry stays the same button (focus and the row's height hold) and shows a small spinner and "Starting…" inside
 * it; further taps are ignored by the one-action guard (r62: Codex #4, Gemini #6) */
function FailLine({ capped, onRetry, starting = false }: { capped: boolean; onRetry?: () => void; starting?: boolean }) {
  useLanguage();
  return (
    <span role={capped ? 'status' : 'alert'} className="flex flex-wrap items-center gap-x-2 text-sm text-muted-foreground">
      <span>{capped ? CAPPED_TEXT : FAILED_TEXT}</span>
      {!capped && onRetry && (
        <Button type="button" variant="ghost" className="h-11 min-h-11 text-blue-700 hover:bg-blue-50 hover:text-blue-700" onClick={onRetry} data-testid="clarify-topic-retry" aria-busy={starting || undefined}>
          {starting ? <><Loader2 className="h-3.5 w-3.5 animate-spin motion-reduce:animate-none" aria-hidden />{TOPIC_STARTING_TEXT}</> : RETRY_LABEL}
        </Button>
      )}
    </span>
  );
}

/** The row a pick or a retry is starting for, and that draws "Starting…": an idle or failed row. A row whose draft is drafting, done, refused or
 * capped shows that instead. The list's status line uses the same match, so it never announces what no row shows (r64 Codex #2, r65 Codex #2,
 * r66 Gemini #3). */
function isStarting(p: ClarifyTopicsControl['pending'], topic: ClarifyTopic): boolean {
  const status = rowStatus(topic);
  if (status !== 'idle' && status !== 'failed') return false;
  return !!p && (('topicId' in p && p.topicId === topic.id) || ('draftId' in p && !!topic.draftId && p.draftId === topic.draftId));
}

function TopicRow({ topic, control }: { topic: ClarifyTopic; control: ClarifyTopicsControl }) {
  useLanguage();
  const status = rowStatus(topic);
  const testId = `clarify-topic-${topic.id}`;
  const draftId = topic.draftId;
  const starting = isStarting(control.pending, topic);
  if (status === 'idle' || status === 'drafted') {
    const onTap = () => (status === 'idle' || !draftId ? control.pick(topic.id) : scrollToDraftCard(draftId));
    return (
      <ClarifyChoice onClick={onTap} testId={testId} status={status} busy={starting}>
        <span className="flex min-w-0 flex-col gap-0.5">
          <RowText topic={topic} muted={false} />
          {/* the "Starting…" spinner is drawn by ClarifyChoice inside its own button (P1586) */}
          {!starting && status === 'drafted' && (
            <span className="flex items-center gap-1 text-xs text-blue-700">
              <Check className="h-3.5 w-3.5" aria-hidden />
              <span>{TOPIC_DRAFTED_TEXT}</span>
              <span className="font-medium">{TOPIC_OPEN_LABEL}</span>
            </span>
          )}
        </span>
      </ClarifyChoice>
    );
  }
  let line: ReactNode;
  if (status === 'drafting') line = <span className="shrink-0 pt-0.5 text-xs text-muted-foreground">{CLARIFY_WAITING_TEXT}</span>;
  else if (status === 'refused') line = <span className="text-xs text-muted-foreground">{TOPIC_REFUSED_TEXT}</span>;
  else if (status === 'capped') line = <FailLine capped />;
  else line = <FailLine capped={false} onRetry={draftId ? () => control.retry(draftId) : undefined} starting={starting} />;
  return (
    <div className={`${ROW_BASE} flex-col items-stretch gap-0.5`} data-testid={testId} data-status={status} aria-busy={status === 'drafting' || starting || undefined}>
      <RowText topic={topic} muted={status === 'refused'} />
      <div className="min-w-0">{line}</div>
    </div>
  );
}

function Footer({ set, control, name, forced }: { set: ClarifyTopicSet; control: ClarifyTopicsControl; name: string; forced: boolean }) {
  useLanguage();
  const working = control.more === 'loading' || set.moreState === 'running';
  // the cap line answers the press that met the cap, while the list it was pressed in stays open. A set stored as capped, or a list opened after the
  // answer came, offers the press again (the cap is daily), so a capped set never loses its control for good. Pressing while still capped by this app's
  // own daily cap makes no model call; a provider cap (429) is one refused call, charged nothing, and counts against the same daily cap.
  const [openedAt] = useState(() => Date.now());
  const capped = control.moreResult === 'capped' && (control.moreResultAt === undefined || control.moreResultAt >= openedAt);
  // a list shown open with no toggle (a refused press) cannot be closed and reopened, so there the cap line keeps the button under it
  const canMore = !working && !(capped && !forced) && set.moreRuns < 3 && (set.moreState === 'idle' || set.moreState === 'failed' || set.moreState === 'capped');
  return (
    <div className="space-y-2 pt-1">
      {canMore && <Button type="button" variant="outline" className={OUTLINE_BLUE} onClick={control.showMore} data-testid="clarify-topics-more">{SHOW_MORE_LABEL}</Button>}
      {working && <MirrorThinking name={name} testId="clarify-topics-working" className="" />}
      {capped && !working && <p role="status" className="text-sm text-muted-foreground" data-testid="clarify-topics-capped">{CAPPED_TEXT}</p>}
      {/* the server may mark a set exhausted right after the first press: "no more" answers only a "Show 5 more" that found nothing */}
      {set.moreState === 'exhausted' && set.moreRuns > 0 && !working && <p className="text-sm text-muted-foreground" data-testid="clarify-topics-no-more">{NO_MORE_TOPICS_TEXT}</p>}
    </div>
  );
}

/** The open list: every topic of the newest set except the one the press drafted. */
export function TopicList({ set, control, name, forced = false }: { set: ClarifyTopicSet; control: ClarifyTopicsControl; name: string; forced?: boolean }) {
  useLanguage();
  return (
    <div className="px-3 pt-2">
      <div id={listId(set.id)} data-testid={LIST_TESTID} className="min-w-0 space-y-1.5">
        <p className="break-words text-sm text-foreground">{TOPICS_QUESTION}</p>
        {otherTopics(set).map((t) => <TopicRow key={t.id} topic={t} control={control} />)}
        <Footer set={set} control={control} name={name} forced={forced} />
        {/* a tapped row's "Starting…" is announced; aria-busy on the row is not (r63 GLM #2) */}
        <span className="sr-only" role="status" data-testid="clarify-topics-status">{otherTopics(set).some((t) => isStarting(control.pending, t)) ? TOPIC_STARTING_TEXT : ''}</span>
      </div>
    </div>
  );
}
