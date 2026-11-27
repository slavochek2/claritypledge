/**
 * @file layout-c.tsx
 * @description P1733 step 0 mockup C: the other topics are tappable chips above the first draft, always visible. Another point stays.
 */
import { MockAgentTurn, MockAnotherButton, MockDraftCard, MockFirstRefusal, MockLatestRow, MockPublishButton } from './topics-mock-parts';
import { TopicChips } from './topics-chips';
import type { LayoutProps } from './topics-types';

// sim.open is ignored in this layout: the chips are always visible.
export function LayoutChips(props: LayoutProps) {
  const { sim, actions, frameId } = props;
  // spec §8: a refused first call keeps its refusal on top; the chips show only with two or more topics
  const refused = sim.firstRefused && sim.current === null;
  const last = sim.drafts.length - 1;
  return (
    <>
      {refused && (
        <MockAgentTurn testId={`${frameId}-turn-refused`}>
          <MockFirstRefusal />
          {sim.topics.length >= 2 && <TopicChips {...props} />}
        </MockAgentTurn>
      )}
      {sim.drafts.map((draft, i) => (
        <MockAgentTurn key={draft.id} testId={`${frameId}-turn-${draft.id}`}>
          {i === 0 && !refused && <TopicChips {...props} />}
          <MockDraftCard draft={draft} frameId={frameId} onDelete={() => actions.erase(draft.id)} />
          {i === last && (
            <MockLatestRow>
              <MockAnotherButton />
              <MockPublishButton />
            </MockLatestRow>
          )}
        </MockAgentTurn>
      ))}
    </>
  );
}
