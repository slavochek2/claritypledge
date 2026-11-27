/**
 * @file layout-b.tsx
 * @description P1733 step 0 mockup, layout B: today's row stays; "Other topics (N)" is a quiet text link under it.
 */
import { ChevronDown } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { MockAgentTurn, MockAnotherButton, MockDraftCard, MockFirstRefusal, MockLatestRow, MockPublishButton } from './topics-mock-parts';
import { otherTopicsLabel } from './topics-copy';
import { TopicList } from './topics-list';
import type { LayoutProps } from './topics-types';

function QuietLink({ sim, actions, frameId }: LayoutProps) {
  return (
    <div className="flex justify-end px-3">
      <Button
        type="button" variant="ghost" aria-expanded={sim.open} aria-controls={sim.open ? `${frameId}-topic-list` : undefined}
        className="h-11 min-h-11 text-blue-700 hover:bg-blue-50 hover:text-blue-700"
        data-testid={`${frameId}-topics-toggle`} onClick={actions.toggleOpen}
      >
        {otherTopicsLabel(sim.topics.length)}
        <ChevronDown className={`ml-1 h-4 w-4 transition-transform ${sim.open ? 'rotate-180' : ''}`} aria-hidden />
      </Button>
    </div>
  );
}

function FirstRefused(props: LayoutProps) {
  return (
    <>
      <MockAgentTurn><MockFirstRefusal /></MockAgentTurn>
      {props.sim.topics.length >= 2 && <TopicList {...props} />}
    </>
  );
}

export function LayoutQuietLink(props: LayoutProps) {
  const { sim, actions, frameId } = props;
  // spec §8: a refused first call keeps its refusal on top; once a pick drafts, its card follows as usual
  const refused = sim.firstRefused && sim.current === null;
  if (refused && sim.drafts.length === 0) return <FirstRefused {...props} />;
  const hasTopics = sim.topics.length >= 1;
  return (
    <>
      {refused && <MockAgentTurn><MockFirstRefusal /></MockAgentTurn>}
      {sim.drafts.map((d, i) => {
        const last = i === sim.drafts.length - 1;
        return (
          <div key={d.id}>
            <MockAgentTurn><MockDraftCard draft={d} frameId={frameId} onDelete={() => actions.erase(d.id)} /></MockAgentTurn>
            {last && (
              <>
                <MockLatestRow><MockAnotherButton /><MockPublishButton /></MockLatestRow>
                {hasTopics && <QuietLink {...props} />}
                {hasTopics && sim.open && <TopicList {...props} />}
              </>
            )}
          </div>
        );
      })}
    </>
  );
}
