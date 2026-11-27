/**
 * @file topics-mock-parts.tsx
 * @description P1733 step 0 mockups: look-alikes of the shipped Clarify thread pieces (src/app/pages/chat/ClarifyDrafts.tsx and
 * ClarifyDraftCard.tsx), built from the same presentational parts and classes. The shipped card, Publish and visibility
 * controls call the Clarify service when tapped, so the mockups draw copies: the same look, no network calls. (MirrorMark
 * and MirrorThinking come from chat modules that import data services transitively; nothing here calls them.) Every layout uses these, so the three mockups differ only in the topic control.
 */
import { useState, type ReactNode } from 'react';
import { MessageSquare, Mic, Pencil, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { PointCardShell } from '@/app/components/shared/presentational/point-card-shell';
// The presentational core, not the product wrapper: the wrapper writes the intensity-learning flags to localStorage and
// tracks analytics, and tapping a mockup must change nothing real. The core's default adapter is a no-op.
import { PositionButtons, type SevenPointCounts } from '@/app/components/shared/presentational/position-buttons';
import { VisibilityBadge } from '@/app/components/shared/visibility-badge';
import { CANVAS_QUIET_ACTION } from '@/app/components/canvas/canvas-pill-styles';
import { MirrorMark } from '@/app/pages/chat/chat-kit';
import { MirrorThinking } from '@/app/pages/chat/MirrorReplyState';
import { ANOTHER_POINT_LABEL, CAPPED_TEXT, DRAFT_PILL, FAILED_TEXT, NO_SPLIT_TEXT, PUBLISH_MIRROR_LABEL, RETRY_LABEL } from '@/app/pages/chat/clarify-copy';
import { draftDomId } from './topics-reveal';
import type { MockDraft, MockScope } from './topics-types';
import type { PositionType } from '@/app/types';

/** The shipped card's "Mention in chat" label (canvas-mention-in-chat.tsx), copied: that module pulls in the canvas workspace. */
const MENTION_LABEL = 'Mention';

/** The Mirror's shown name in every frame. */
export const MIRROR_NAME = 'Your Mirror';

const NO_COUNTS: SevenPointCounts = {
  strongly_agree: 0, agree: 0, somewhat_agree: 0, unsure: 0, somewhat_disagree: 0, disagree: 0, strongly_disagree: 0,
};

/** One Mirror message: face and name on one line, then what it says under them (as ClarifyDrafts.tsx AgentTurn). */
export function MockAgentTurn({ children, testId }: { children: ReactNode; testId?: string }) {
  return (
    <div className="min-w-0 max-w-full space-y-1.5 px-3 pt-2.5" data-testid={testId}>
      <div className="flex min-w-0 items-center gap-2.5">
        <MirrorMark size="md" imageUrl={null} />
        <p className="min-w-0 truncate text-[15px] font-semibold leading-6 text-foreground">{MIRROR_NAME}</p>
      </div>
      {children}
    </div>
  );
}

/** The existing Clarify working state. */
export function MockThinking() {
  return <MirrorThinking name={MIRROR_NAME} testId="topics-thinking" className="" />;
}

/** What the owner pressed Clarify on, as the thread's opening line. */
export function MockPressLine({ scope }: { scope: MockScope }) {
  const text = scope === 'recording' ? 'Clarify on a recording, 70 min' : 'Clarify on a message in Founders';
  return (
    <div className="flex justify-end px-3 pt-3">
      <p className="inline-flex max-w-[85%] items-center gap-1.5 rounded-2xl bg-blue-600 px-3 py-2 text-sm text-white">
        {scope === 'recording' && <Mic className="h-3.5 w-3.5 shrink-0" aria-hidden />}
        <span>{text}</span>
      </p>
    </div>
  );
}

/** The draft card: Draft pill and private badge, statement, the owner's position row, then the quiet icon row (no network). */
export function MockDraftCard({ draft, frameId, onDelete }: { draft: MockDraft; frameId: string; onDelete?: () => void }) {
  const [position, setPosition] = useState<PositionType | null>(null);
  const icon = `${CANVAS_QUIET_ACTION} h-auto min-h-11 w-11 px-0`;
  return (
    <PointCardShell
      id={draftDomId(frameId, draft.id)}
      aria-label={`Draft point: ${draft.statement}`}
      data-testid={draftDomId(frameId, draft.id)}
      className="transition-shadow"
      header={
        <div className="mb-1 flex items-center gap-2">
          <span className="rounded-full bg-muted px-2 py-0.5 text-xs font-medium text-muted-foreground">{DRAFT_PILL}</span>
          <VisibilityBadge visibility="private" showLabel />
        </div>
      }
      statement={<p className="min-w-0 flex-1 break-words text-base font-medium text-foreground">{draft.statement}</p>}
      footer={
        <div className="flex flex-wrap items-center justify-end gap-x-1 px-2 pb-2">
          <Button type="button" variant="ghost" className={icon} aria-label="Edit"><Pencil className="h-4 w-4" aria-hidden /></Button>
          <Button type="button" variant="ghost" className={icon} aria-label="Delete" onClick={onDelete}><Trash2 className="h-4 w-4" aria-hidden /></Button>
          <Button type="button" variant="ghost" className={`${CANVAS_QUIET_ACTION} h-auto shrink-0`}>
            <MessageSquare aria-hidden="true" /><span>{MENTION_LABEL}</span>
          </Button>
        </div>
      }
    >
      <div className="min-w-0 pt-2">
        <PositionButtons userPosition={position} counts={NO_COUNTS} compact narrow onPositionClick={(p) => setPosition(p)} onClear={() => setPosition(null)} />
      </div>
    </PointCardShell>
  );
}

/** "Another point": the product's blue-outline secondary (as ClarifyDrafts.tsx LatestRow). Inert in the mockup. */
export function MockAnotherButton() {
  return (
    <Button type="button" variant="outline" className="h-11 min-h-11 border-blue-600 text-blue-600 hover:bg-blue-50 hover:text-blue-700">
      {ANOTHER_POINT_LABEL}
    </Button>
  );
}

/** Publish: the filled primary at the right end of the latest row (a Mirror card reads "Publish"). Inert in the mockup. */
export function MockPublishButton() {
  return <Button type="button" className="h-11 min-h-11 px-4">{PUBLISH_MIRROR_LABEL}</Button>;
}

/** The right-aligned row under the latest card; layouts pass what it holds (Publish is always last, right-most). */
export function MockLatestRow({ children }: { children: ReactNode }) {
  return <div className="flex flex-wrap items-center justify-end gap-2 px-3 pt-1">{children}</div>;
}

/** The shipped refusal of a first draft: its sentence, with no suggestions (the topic list takes their place). */
export function MockFirstRefusal() {
  return <p className="text-sm text-foreground">{NO_SPLIT_TEXT}</p>;
}

/** The shipped capped and failed lines, for a row or a press. */
export function MockFailLine({ capped, onRetry }: { capped: boolean; onRetry?: () => void }) {
  return (
    <span role={capped ? 'status' : 'alert'} className="flex flex-wrap items-center gap-x-2 text-sm text-muted-foreground">
      <span>{capped ? CAPPED_TEXT : FAILED_TEXT}</span>
      {!capped && onRetry && (
        <Button type="button" variant="ghost" className="h-11 min-h-11 text-blue-700 hover:bg-blue-50 hover:text-blue-700" onClick={onRetry}>{RETRY_LABEL}</Button>
      )}
    </span>
  );
}
