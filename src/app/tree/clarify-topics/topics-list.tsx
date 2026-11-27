/**
 * @file topics-list.tsx
 * @description P1733 step 0 mockups: the open topic list and its rows, shared by layouts A and B.
 */
import type { ReactNode } from 'react';
import { Check, ChevronRight } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { CLARIFY_WAITING_TEXT } from '@/app/pages/chat/clarify-copy';
import { MockFailLine, MockThinking } from './topics-mock-parts';
import { revealDraft } from './topics-reveal';
import { LIST_HEADING, NO_MORE_TEXT, OPEN_DRAFT_LABEL, DRAFTED_ROW_TEXT, ROW_REFUSED_TEXT, SHOW_MORE_LABEL, anchorText } from './topics-copy';
import type { LayoutProps, MockTopic } from './topics-types';

const ROW_BASE = 'flex min-h-11 w-full min-w-0 items-start justify-between gap-2 px-3 py-2 text-left';
const OUTLINE_BLUE = 'h-11 min-h-11 border-blue-600 text-blue-600 hover:bg-blue-50 hover:text-blue-700';

function RowText({ topic, fresh, muted }: { topic: MockTopic; fresh: boolean; muted: boolean }) {
  // line-clamp sets its own display: `block` next to it would override it and the quote would run on
  const anchorClass = topic.anchor.kind === 'quote' ? 'line-clamp-2 italic' : 'block';
  return (
    <span className="min-w-0 flex-1">
      <span className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
        <span className={`break-words text-sm font-medium ${muted ? 'text-muted-foreground' : 'text-foreground'}`}>{topic.label}</span>
        {fresh && <span className="rounded-full border border-blue-300 px-1.5 text-[11px] text-blue-700">New</span>}
      </span>
      <span className={`break-words text-xs text-muted-foreground ${anchorClass}`}>{anchorText(topic.anchor)}</span>
    </span>
  );
}

function DraftedMark() {
  return (
    <span className="flex shrink-0 items-center gap-1 pt-0.5 text-xs text-blue-700">
      <Check className="h-3.5 w-3.5" aria-hidden />
      <span>{DRAFTED_ROW_TEXT}</span>
      <span className="font-medium">{OPEN_DRAFT_LABEL}</span>
    </span>
  );
}

function DraftingMark() {
  // P1586: a row waits with its own label, no pulse
  return <span className="shrink-0 pt-0.5 text-xs text-muted-foreground">{CLARIFY_WAITING_TEXT}</span>;
}

/** Rows that are a single tap target: idle (drafts it) and drafted (opens its card). */
function TappableRow({ topic, fresh, testId, onTap }: { topic: MockTopic; fresh: boolean; testId: string; onTap: () => void }) {
  return (
    <button type="button" className={`${ROW_BASE} hover:bg-muted`} data-testid={testId} data-status={topic.status} onClick={onTap}>
      <RowText topic={topic} fresh={fresh} muted={false} />
      {topic.status === 'drafted' ? <DraftedMark /> : <ChevronRight className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />}
    </button>
  );
}

/** Rows that are not a button: the status (or its Retry) sits under the text. */
function StaticRow({ topic, fresh, testId, children, busy = false }: { topic: MockTopic; fresh: boolean; testId: string; children: ReactNode; busy?: boolean }) {
  return (
    <div className={`${ROW_BASE} flex-col items-stretch gap-0.5`} data-testid={testId} data-status={topic.status} aria-busy={busy || undefined}>
      <RowText topic={topic} fresh={fresh} muted={topic.status === 'refused'} />
      <div className="min-w-0">{children}</div>
    </div>
  );
}

export function TopicRow({ topic, frameId, sim, actions }: { topic: MockTopic } & LayoutProps) {
  const testId = `${frameId}-topic-${topic.id}`;
  const fresh = sim.freshIds.includes(topic.id);
  switch (topic.status) {
    case 'idle':
      return <TappableRow topic={topic} fresh={fresh} testId={testId} onTap={() => actions.pick(topic.id)} />;
    case 'drafted':
      return <TappableRow topic={topic} fresh={fresh} testId={testId} onTap={() => { const d = actions.draftFor(topic.id); if (d) revealDraft(frameId, d.id); }} />;
    case 'drafting':
      return <StaticRow topic={topic} fresh={fresh} testId={testId} busy><DraftingMark /></StaticRow>;
    case 'refused':
      return <StaticRow topic={topic} fresh={fresh} testId={testId}><span className="text-xs text-muted-foreground">{ROW_REFUSED_TEXT}</span></StaticRow>;
    case 'capped':
      return <StaticRow topic={topic} fresh={fresh} testId={testId}><MockFailLine capped /></StaticRow>;
    case 'failed':
      return <StaticRow topic={topic} fresh={fresh} testId={testId}><MockFailLine capped={false} onRetry={() => actions.pick(topic.id)} /></StaticRow>;
  }
}

function ListFooter({ sim, actions, frameId }: LayoutProps) {
  return (
    <div className="space-y-2 px-3 py-2">
      {sim.partial !== null && <p className="text-xs text-muted-foreground" data-testid={`${frameId}-partial`}>{sim.partial}</p>}
      {sim.more === 'idle' && (
        <Button type="button" variant="outline" className={OUTLINE_BLUE} data-testid={`${frameId}-show-more`} onClick={actions.showMore}>{SHOW_MORE_LABEL}</Button>
      )}
      {sim.more === 'loading' && <MockThinking />}
      {sim.more === 'none' && <p className="text-sm text-muted-foreground" data-testid={`${frameId}-no-more`}>{NO_MORE_TEXT}</p>}
    </div>
  );
}

/** The open list under the latest row (or under the first refusal). */
export function TopicList(props: LayoutProps) {
  const { sim, frameId } = props;
  const id = `${frameId}-topic-list`;
  return (
    <div className="px-3 pt-2">
      <div id={id} data-testid={id} className="rounded-lg border border-border bg-card">
        <p className="px-3 pt-2 text-xs text-muted-foreground">{LIST_HEADING}</p>
        <div className="divide-y divide-border">
          {sim.topics.map((t) => <TopicRow key={t.id} topic={t} {...props} />)}
        </div>
        <div className="border-t border-border"><ListFooter {...props} /></div>
      </div>
    </div>
  );
}
