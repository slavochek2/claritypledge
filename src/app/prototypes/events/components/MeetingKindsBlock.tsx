/**
 * @file MeetingKindsBlock.tsx
 * P1819 (founder 2026-12-10: "we don't need [the explainer]... an example of high-stakes meetings, more examples inside
 * that expands"): the description already gives examples, so this is only a small grey link that expands the full list.
 */
import { useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { MEETING_KIND_GROUPS, MEETING_KINDS } from '@/app/data/meeting-question-model';

export function MeetingKindsBlock() {
  const [expanded, setExpanded] = useState(false);
  if (MEETING_KINDS.length === 0) return null;
  return (
    <section className="mb-6" data-testid="meeting-kinds-block">
      <button
        type="button"
        aria-expanded={expanded}
        aria-controls="meeting-kinds-list"
        onClick={() => setExpanded((v) => !v)}
        className="inline-flex min-h-10 items-center gap-1 text-sm text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600"
      >
        {/* [FOUNDER DECISION: link wording, from the founder's note 2026-12-10] */}
        {expanded ? 'Hide the examples' : 'See more examples of high-stakes meetings'}
        <ChevronDown className={`h-4 w-4 transition-transform ${expanded ? 'rotate-180' : ''}`} aria-hidden />
      </button>
      {expanded && (
        <div id="meeting-kinds-list" className="mt-2 space-y-3">
          {MEETING_KIND_GROUPS.map((g) => (
            <div key={g.group}>
              <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{g.group}</h3>
              <ul className="mt-1 list-disc space-y-0.5 pl-5 text-sm">
                {g.kinds.map((k) => <li key={k.key}>{k.label}</li>)}
              </ul>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
