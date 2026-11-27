/**
 * @file layout-b.tsx
 * @description P1733 step 0 mockup, layout B: today's row stays; "Other topics (N)" is a quiet text link at the left end of the same
 * row where the row is wide enough, and on its own line under the buttons where it is not.
 */
import { ChevronDown } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { MockAgentTurn, MockAnotherButton, MockDraftCard, MockFirstRefusal, MockPublishButton } from './topics-mock-parts';
import { otherTopicsLabel } from './topics-copy';
import { TopicList } from './topics-list';
import type { LayoutProps } from './topics-types';

/**
 * The link is drawn in one of two places, and the other copy is display:none, so it leaves the tab order too. Row at least
 * 372px wide (link, Another point and Publish fit, measured with "(20)"): first in the row, at its left end. Narrower: its
 * own right-aligned line under the buttons. Each copy sits where it shows, so focus order follows what the eye reads at
 * both widths. Tailwind reads these classes literally, so they stay spelled out.
 */
function QuietLink({ sim, actions, frameId, place }: LayoutProps & { place: 'row' | 'below' }) {
  const shown = place === 'row'
    ? 'mr-auto hidden [@container_(min-width:372px)]:inline-flex'
    : '[@container_(min-width:372px)]:hidden';
  return (
    <Button
      type="button" variant="ghost" aria-expanded={sim.open} aria-controls={sim.open ? `${frameId}-topic-list` : undefined}
      className={`h-11 min-h-11 px-1 text-blue-700 hover:bg-blue-50 hover:text-blue-700 ${shown}`}
      data-testid={`${frameId}-topics-toggle-${place}`} onClick={actions.toggleOpen}
    >
      {otherTopicsLabel(sim.topics.length)}
      <ChevronDown className={`ml-1 h-4 w-4 transition-transform ${sim.open ? 'rotate-180' : ''}`} aria-hidden />
    </Button>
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
                {/* the row is its own container, so the 372px threshold is measured on exactly the width the buttons share */}
                <div className="mx-3 mt-1 flex flex-wrap items-center justify-end gap-2 [container-type:inline-size]">
                  {hasTopics && <QuietLink {...props} place="row" />}
                  <MockAnotherButton /><MockPublishButton />
                  {hasTopics && <div className="flex basis-full justify-end [@container_(min-width:372px)]:hidden"><QuietLink {...props} place="below" /></div>}
                </div>
                {hasTopics && sim.open && <TopicList {...props} />}
              </>
            )}
          </div>
        );
      })}
    </>
  );
}
