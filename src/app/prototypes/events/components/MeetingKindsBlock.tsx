/**
 * @file MeetingKindsBlock.tsx
 * P1819 (founder 2026-12-10: "we don't need [the explainer]... an example of high-stakes meetings, more examples inside
 * that expands"): a few example meeting kinds, and an expander with the full /meeting-types list.
 */
import { useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { MEETING_KIND_GROUPS, MEETING_KINDS } from '@/app/data/meeting-question-model';

// [FOUNDER DECISION: which examples show first, proposed 2026-12-10] Four kinds, taking turns between the groups.
const FIRST = Array.from({ length: Math.max(...MEETING_KIND_GROUPS.map((g) => g.kinds.length), 0) }, (_, i) => MEETING_KIND_GROUPS.map((g) => g.kinds[i]))
  .flat()
  .filter(Boolean)
  .slice(0, 4);

export function MeetingKindsBlock() {
  const [expanded, setExpanded] = useState(false);
  if (MEETING_KINDS.length === 0) return null;
  return (
    <section className="mb-6" data-testid="meeting-kinds-block">
      {/* [FOUNDER DECISION: heading wording, proposed 2026-12-10] */}
      <h2 className="mb-2 text-base font-semibold">High-stakes meetings, for example</h2>
      {/* The description's blue ticks (index.css .event-description ul > li). */}
      <div className="event-description prose prose-sm max-w-none text-foreground/80">
        <ul>
          {FIRST.map((k) => <li key={k.key}>{k.label}</li>)}
        </ul>
      </div>
      <button
        type="button"
        aria-expanded={expanded}
        aria-controls="meeting-kinds-list"
        onClick={() => setExpanded((v) => !v)}
        className="mt-1 inline-flex min-h-10 items-center gap-1 text-sm text-blue-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600"
      >
        {expanded ? 'Fewer examples' : 'More examples'}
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
