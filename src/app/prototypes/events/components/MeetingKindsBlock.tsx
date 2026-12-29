/**
 * @file MeetingKindsBlock.tsx
 * P1819 (founder 2026-12-10: "we don't need [the explainer]... an example of high-stakes meetings, more examples inside
 * that expands"): the description already gives examples, so this is only a small grey link that expands the full list.
 */
import { useLanguage } from '@/i18n/use-language';
import { t } from '@lingui/core/macro';
import { useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { MEETING_KIND_GROUPS, MEETING_KINDS } from '@/app/data/meeting-question-model';

/**
 * Founder 2026-12-10: the link sits right under the description's "Why" list (the five points), not after the
 * whole description. Splits the rendered HTML after the first list (</ul> or </ol>) of the first <h2> section whose heading says
 * "why". No such section or list: matched false, and the caller puts the link after the description.
 */
export function splitAfterWhyList(html: string): { before: string; after: string; matched: boolean } {
  const heads = [...html.matchAll(/<h2[\s>]/g)].map((m) => m.index ?? 0);
  for (let i = 0; i < heads.length; i++) {
    const close = html.indexOf('</h2>', heads[i]);
    if (!/\bwhy\b/i.test(html.slice(heads[i], close).replace(/<[^>]*>/g, ''))) continue;
    const sectionEnd = i + 1 < heads.length ? heads[i + 1] : html.length;
    const list = /<\/(ul|ol)>/.exec(html.slice(close));
    if (!list || close + list.index > sectionEnd) break;
    const cut = close + list.index + list[0].length;
    return { before: html.slice(0, cut), after: html.slice(cut), matched: true };
  }
  return { before: html, after: '', matched: false };
}

export function MeetingKindsBlock() {
  useLanguage();
  const [expanded, setExpanded] = useState(false);
  if (MEETING_KINDS.length === 0) return null;
  return (
    <section className="mb-6" data-testid="meeting-kinds-block">
      <button
        type="button"
        aria-expanded={expanded}
        aria-controls="meeting-kinds-list"
        onClick={() => setExpanded((v) => !v)}
        className="inline-flex min-h-10 items-center gap-1 p-0 text-left text-sm text-blue-600 underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600"
      >
        {/* [FOUNDER DECISION: link wording, from the founder's note 2026-12-10] */}
        {expanded ? t`Hide the examples` : t`See examples of high-stakes meetings`}
        <ChevronDown className={`h-4 w-4 transition-transform ${expanded ? 'rotate-180' : ''}`} aria-hidden />
      </button>
      {expanded && (
        <div id="meeting-kinds-list" className="mt-2 space-y-3">
          {MEETING_KIND_GROUPS.map((g) => (
            <div key={g.group}>
              <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{g.group}</h3>
              <ul className="plain-dots mt-1 list-disc space-y-0.5 pl-5 text-sm">
                {g.kinds.map((k) => <li key={k.key}>{k.label}</li>)}
              </ul>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
