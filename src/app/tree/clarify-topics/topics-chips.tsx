/**
 * @file topics-chips.tsx
 * @description P1733 step 0 mockups, layout C: the chip group. One chip per topic, each state visibly distinct, plus the
 * "Show 5 more" control as the last chip and one status line per refused, capped or failed chip.
 */
import { Check } from 'lucide-react';
import { CLARIFY_WAITING_TEXT } from '@/app/pages/chat/clarify-copy';
import { DRAFTED_ROW_TEXT, LIST_HEADING, NO_MORE_TEXT, ROW_REFUSED_TEXT, SHOW_MORE_LABEL, anchorText } from './topics-copy';
import { MockFailLine, MockThinking } from './topics-mock-parts';
import { revealDraft } from './topics-reveal';
import type { LayoutProps, MockTopic } from './topics-types';

const CHIP_BASE = 'inline-flex min-h-11 min-w-0 max-w-full items-center gap-1.5 rounded-full border px-3 text-sm font-medium whitespace-normal text-left break-words';
const ANCHOR_MAX = 24;

/** A quote anchor is cut to chip size; a minute anchor stays whole. */
function chipAnchor(t: MockTopic): string {
  const text = anchorText(t.anchor);
  if (t.anchor.kind === 'minute' || text.length <= ANCHOR_MAX) return text;
  return `${text.slice(0, ANCHOR_MAX).trimEnd()}…`;
}

function Anchor({ topic }: { topic: MockTopic }) {
  return <span className="shrink-0 text-xs font-normal text-muted-foreground">{chipAnchor(topic)}</span>;
}

function NewDot() {
  return <span className="h-2 w-2 shrink-0 rounded-full bg-blue-600" aria-label="New" role="img" />;
}

/** The topic the draft above is about: marked as current, not tappable. */
function CurrentChip({ topic }: { topic: MockTopic }) {
  return (
    <span aria-current="true" className={`${CHIP_BASE} border-blue-600 bg-blue-50 text-blue-700`}>
      <Check className="h-4 w-4 shrink-0" aria-hidden />
      <span className="min-w-0">{topic.label}</span>
    </span>
  );
}

interface ChipProps { topic: MockTopic; props: LayoutProps }

function IdleChip({ topic, props }: ChipProps) {
  return (
    <button type="button" className={`${CHIP_BASE} border-blue-300 bg-background text-blue-700 hover:bg-blue-50`} onClick={() => props.actions.pick(topic.id)}>
      <span className="min-w-0">{topic.label}</span>
      <Anchor topic={topic} />
    </button>
  );
}

/** Not a button while it works: nothing to tap, like the drafting row in A and B. */
function DraftingChip({ topic }: { topic: MockTopic }) {
  return (
    <span aria-busy="true" className={`${CHIP_BASE} border-blue-300 bg-background text-blue-700`}>
      <span className="min-w-0">{topic.label}</span>
      {/* P1586: a control waits with its own label, no pulse */}
      <span className="shrink-0 text-xs font-normal text-muted-foreground">{CLARIFY_WAITING_TEXT}</span>
    </span>
  );
}

function DraftedChip({ topic, props }: ChipProps) {
  const { actions } = props;
  const open = () => {
    const d = actions.draftFor(topic.id);
    if (d) revealDraft(props.frameId, d.id);
  };
  return (
    <button type="button" title={DRAFTED_ROW_TEXT} aria-label={`${topic.label}, ${DRAFTED_ROW_TEXT}`} className={`${CHIP_BASE} border-blue-600 bg-blue-50 text-blue-700`} onClick={open}>
      <Check className="h-4 w-4 shrink-0" aria-hidden />
      <span className="min-w-0">{topic.label}</span>
      <Anchor topic={topic} />
    </button>
  );
}

/** Refused, capped and failed chips are muted and inert; a failed one retries from its status line's Try again. */
function MutedChip({ topic }: { topic: MockTopic }) {
  return (
    <span className={`${CHIP_BASE} border-border bg-background text-muted-foreground`}>
      <span className="min-w-0">{topic.label}</span>
      <Anchor topic={topic} />
    </span>
  );
}

function TopicChip({ topic, props }: ChipProps) {
  const fresh = props.sim.freshIds.includes(topic.id);
  const chip = chipFor(topic, props);
  return (
    <span className="relative inline-flex min-w-0 max-w-full" data-testid={`${props.frameId}-topic-${topic.id}`} data-status={topic.status}>
      {chip}
      {fresh && <span className="absolute -right-0.5 -top-0.5"><NewDot /></span>}
    </span>
  );
}

function chipFor(topic: MockTopic, props: ChipProps['props']) {
  switch (topic.status) {
    case 'idle': return <IdleChip topic={topic} props={props} />;
    case 'drafting': return <DraftingChip topic={topic} />;
    case 'drafted': return <DraftedChip topic={topic} props={props} />;
    default: return <MutedChip topic={topic} />;
  }
}

function MoreChip({ props }: { props: LayoutProps }) {
  const { sim, actions, frameId } = props;
  if (sim.more === 'loading') return <MockThinking />;
  if (sim.more !== 'idle') return null;
  return (
    <button type="button" data-testid={`${frameId}-show-more`} className={`${CHIP_BASE} border-blue-600 bg-background text-blue-600 hover:bg-blue-50`} onClick={actions.showMore}>
      + {SHOW_MORE_LABEL}
    </button>
  );
}

function StatusLine({ topic, props }: ChipProps) {
  const prefix = `“${topic.label}”: `;
  let body = null;
  if (topic.status === 'refused') body = ROW_REFUSED_TEXT;
  else if (topic.status === 'capped') body = <MockFailLine capped />;
  else if (topic.status === 'failed') body = <MockFailLine capped={false} onRetry={() => props.actions.pick(topic.id)} />;
  if (body === null) return null;
  return (
    <p className="text-sm text-muted-foreground" data-testid={`${props.frameId}-chip-status-${topic.id}`}>
      {prefix}{body}
    </p>
  );
}

export function TopicChips(props: LayoutProps) {
  const { sim, frameId } = props;
  if (sim.topics.length < 1) return null;
  return (
    <div className="min-w-0 max-w-full space-y-1.5 pb-1">
      <div role="group" aria-label={LIST_HEADING} data-testid={`${frameId}-topic-chips`} className="flex min-w-0 max-w-full flex-wrap gap-2">
        {sim.current && <CurrentChip topic={sim.current} />}
        {sim.topics.map((t) => <TopicChip key={t.id} topic={t} props={props} />)}
        <MoreChip props={props} />
      </div>
      {sim.more === 'none' && <p className="text-sm text-muted-foreground" data-testid={`${frameId}-no-more`}>{NO_MORE_TEXT}</p>}
      {sim.partial !== null && <p className="text-xs text-muted-foreground" data-testid={`${frameId}-partial`}>{sim.partial}</p>}
      {sim.topics.map((t) => <StatusLine key={t.id} topic={t} props={props} />)}
    </div>
  );
}
