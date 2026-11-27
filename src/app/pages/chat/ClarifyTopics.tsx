/**
 * @file ClarifyTopics.tsx
 * @description P1733: the "Other topics (N)" link and the open topic list under a Clarify press (founder-picked layout B). Labels and quotes are model
 * text: drawn as plain React text only.
 */
import { useState, type ReactNode } from 'react';
import { Check, ChevronDown, ChevronRight } from 'lucide-react';
import { Button } from '@/components/ui/button';
import type { ClarifyTopic, ClarifyTopicSet } from '@/app/data/clarify-topics-service';
import { MirrorThinking } from './MirrorReplyState';
import {
  CAPPED_TEXT, CLARIFY_WAITING_TEXT, FAILED_TEXT, NO_MORE_TOPICS_TEXT, RETRY_LABEL, SHOW_MORE_LABEL, TOPICS_HEADING, TOPIC_DRAFTED_TEXT, TOPIC_OPEN_LABEL, TOPIC_REFUSED_TEXT,
  otherTopicsLabel, partialMessagesText, partialMinutesText,
} from './clarify-copy';
import { anchorLine, otherTopics, rowStatus } from './clarify-topics-model';
import { scrollToDraftCard, type ClarifyTopicsControl } from './use-clarify-topics';

const ROW_BASE = 'flex min-h-11 w-full min-w-0 items-start justify-between gap-2 px-3 py-2 text-left';
const OUTLINE_BLUE = 'h-11 min-h-11 border-blue-600 text-blue-600 hover:bg-blue-50 hover:text-blue-700';
const LIST_TESTID = 'clarify-topic-list';
/** the list's element id, unique per set so two lists on one page never share it (aria-controls points at it) */
const listId = (setId: string) => `clarify-topic-list-${setId}`;

/**
 * The link is drawn in one of two places and the other copy is display:none, so it leaves the tab order too. A row at least 372px wide (link, Another point
 * and Publish fit): first in the row, at its left end. Narrower: its own right-aligned line under the buttons. Tailwind reads these classes literally.
 */
export function TopicsToggle({ count, open, onToggle, place, controls }: { count: number; open: boolean; onToggle: () => void; place: 'row' | 'below'; controls: string }) {
  const shown = place === 'row' ? 'mr-auto hidden [@container_(min-width:372px)]:inline-flex' : '[@container_(min-width:372px)]:hidden';
  return (
    <Button
      type="button" variant="ghost" aria-expanded={open} aria-controls={open ? controls : undefined}
      className={`h-11 min-h-11 px-1 text-blue-700 hover:bg-blue-50 hover:text-blue-700 ${shown}`}
      data-testid={`clarify-topics-toggle-${place}`} onClick={onToggle}
    >
      {otherTopicsLabel(count)}
      <ChevronDown className={`ml-1 h-4 w-4 transition-transform ${open ? 'rotate-180' : ''}`} aria-hidden />
    </Button>
  );
}

/** The link in both places, to be placed inside the latest row (the row is the `@container`). */
export function TopicsToggles({ set, open, onToggle, children }: { set: ClarifyTopicSet; open: boolean; onToggle: () => void; children: ReactNode }) {
  const count = otherTopics(set).length;
  return (
    <>
      <TopicsToggle count={count} open={open} onToggle={onToggle} place="row" controls={listId(set.id)} />
      {children}
      <div className="flex basis-full justify-end [@container_(min-width:372px)]:hidden"><TopicsToggle count={count} open={open} onToggle={onToggle} place="below" controls={listId(set.id)} /></div>
    </>
  );
}

function RowText({ topic, scope, muted }: { topic: ClarifyTopic; scope: ClarifyTopicSet['scope']; muted: boolean }) {
  const anchor = anchorLine(topic, scope);
  return (
    <span className="min-w-0 flex-1">
      <span className={`block break-words text-sm font-medium ${muted ? 'text-muted-foreground' : 'text-foreground'}`}>{topic.label}</span>
      {/* a quote is clamped to 2 lines: line-clamp sets its own display, so it must not also carry `block`, which overrides it and lets the quote run on */}
      {anchor && <span className={`break-words text-xs text-muted-foreground ${anchor.quote ? 'line-clamp-2 italic' : 'block'}`}>{anchor.text}</span>}
    </span>
  );
}

function FailLine({ capped, onRetry }: { capped: boolean; onRetry?: () => void }) {
  return (
    <span role={capped ? 'status' : 'alert'} className="flex flex-wrap items-center gap-x-2 text-sm text-muted-foreground">
      <span>{capped ? CAPPED_TEXT : FAILED_TEXT}</span>
      {!capped && onRetry && (
        <Button type="button" variant="ghost" className="h-11 min-h-11 text-blue-700 hover:bg-blue-50 hover:text-blue-700" onClick={onRetry} data-testid="clarify-topic-retry">{RETRY_LABEL}</Button>
      )}
    </span>
  );
}

function TopicRow({ topic, scope, control }: { topic: ClarifyTopic; scope: ClarifyTopicSet['scope']; control: ClarifyTopicsControl }) {
  const status = rowStatus(topic);
  const testId = `clarify-topic-${topic.id}`;
  const draftId = topic.draftId;
  if (status === 'idle' || status === 'drafted') {
    const onTap = () => (status === 'idle' || !draftId ? control.pick(topic.id) : scrollToDraftCard(draftId));
    return (
      <button type="button" className={`${ROW_BASE} hover:bg-muted`} data-testid={testId} data-status={status} onClick={onTap}>
        <RowText topic={topic} scope={scope} muted={false} />
        {status === 'drafted' ? (
          <span className="flex shrink-0 items-center gap-1 pt-0.5 text-xs text-blue-700">
            <Check className="h-3.5 w-3.5" aria-hidden />
            <span>{TOPIC_DRAFTED_TEXT}</span>
            <span className="font-medium">{TOPIC_OPEN_LABEL}</span>
          </span>
        ) : <ChevronRight className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />}
      </button>
    );
  }
  let line: ReactNode;
  if (status === 'drafting') line = <span className="shrink-0 pt-0.5 text-xs text-muted-foreground">{CLARIFY_WAITING_TEXT}</span>;
  else if (status === 'refused') line = <span className="text-xs text-muted-foreground">{TOPIC_REFUSED_TEXT}</span>;
  else if (status === 'capped') line = <FailLine capped />;
  else line = <FailLine capped={false} onRetry={draftId ? () => control.retry(draftId) : undefined} />;
  return (
    <div className={`${ROW_BASE} flex-col items-stretch gap-0.5`} data-testid={testId} data-status={status} aria-busy={status === 'drafting' || undefined}>
      <RowText topic={topic} scope={scope} muted={status === 'refused'} />
      <div className="min-w-0">{line}</div>
    </div>
  );
}

function partialLine(set: ClarifyTopicSet): string | null {
  if (set.scope === 'recording' && set.partialMinutes !== null) return partialMinutesText(set.partialMinutes);
  if (set.partialMessages !== null) return partialMessagesText(set.partialMessages);
  return null;
}

function Footer({ set, control, name, forced }: { set: ClarifyTopicSet; control: ClarifyTopicsControl; name: string; forced: boolean }) {
  const partial = partialLine(set);
  const working = control.more === 'loading' || set.moreState === 'running';
  // the cap line answers the press that met the cap, while the list it was pressed in stays open. A set stored as capped, or a list opened after the
  // answer came, offers the press again (the cap is daily), so a capped set never loses its control for good. Pressing while still capped by this app's
  // own daily cap makes no model call; a provider cap (429) is one refused call, charged nothing, and counts against the same daily cap.
  const [openedAt] = useState(() => Date.now());
  const capped = control.moreResult === 'capped' && (control.moreResultAt === undefined || control.moreResultAt >= openedAt);
  // a list shown open with no toggle (a refused press) cannot be closed and reopened, so there the cap line keeps the button under it
  const canMore = !working && !(capped && !forced) && set.moreRuns < 3 && (set.moreState === 'idle' || set.moreState === 'failed' || set.moreState === 'capped');
  return (
    <div className="space-y-2 px-3 py-2">
      {partial && <p className="text-xs text-muted-foreground" data-testid="clarify-topics-partial">{partial}</p>}
      {canMore && <Button type="button" variant="outline" className={OUTLINE_BLUE} onClick={control.showMore} data-testid="clarify-topics-more">{SHOW_MORE_LABEL}</Button>}
      {working && <MirrorThinking name={name} testId="clarify-topics-working" className="" />}
      {capped && !working && <p role="status" className="text-sm text-muted-foreground" data-testid="clarify-topics-capped">{CAPPED_TEXT}</p>}
      {set.moreState === 'exhausted' && !working && <p className="text-sm text-muted-foreground" data-testid="clarify-topics-no-more">{NO_MORE_TOPICS_TEXT}</p>}
    </div>
  );
}

/** The open list: every topic of the newest set except the one the press drafted. */
export function TopicList({ set, control, name, forced = false }: { set: ClarifyTopicSet; control: ClarifyTopicsControl; name: string; forced?: boolean }) {
  return (
    <div className="px-3 pt-2">
      <div id={listId(set.id)} data-testid={LIST_TESTID} className="rounded-lg border border-border bg-card">
        <p className="px-3 pt-2 text-xs text-muted-foreground">{TOPICS_HEADING}</p>
        <div className="divide-y divide-border">
          {otherTopics(set).map((t) => <TopicRow key={t.id} topic={t} scope={set.scope} control={control} />)}
        </div>
        <div className="border-t border-border"><Footer set={set} control={control} name={name} forced={forced} /></div>
      </div>
    </div>
  );
}
