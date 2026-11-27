/**
 * @file layout-c.tsx
 * @description P1733 step 0 mockup C: the other topics are tappable chips above the first draft, always visible. Another point stays.
 */
import { MockAgentTurn, MockAnotherButton, MockDraftCard, MockFirstRefusal, MockLatestRow, MockPublishButton } from './topics-mock-parts';
import { TopicChips } from './topics-chips';
import type { LayoutProps } from './topics-types';

// sim.open is ignored in this layout: the chips are always visible.
export function LayoutChips(props: LayoutProps) {
  const { sim } = props;
  if (sim.firstRefused && sim.current === null) {
    return (
      <MockAgentTurn testId={`${props.frameId}-turn-refused`}>
        <MockFirstRefusal />
        <TopicChips {...props} />
      </MockAgentTurn>
    );
  }
  const last = sim.drafts.length - 1;
  return (
    <>
      {sim.drafts.map((draft, i) => (
        <MockAgentTurn key={draft.id} testId={`${props.frameId}-turn-${draft.id}`}>
          {i === 0 && <TopicChips {...props} />}
          <MockDraftCard draft={draft} />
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
