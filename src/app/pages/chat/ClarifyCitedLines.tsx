/**
 * @file ClarifyCitedLines.tsx
 * @description The lines a Clarify draft cites, under the draft in the Mirror (moved out of ClarifyDrafts.tsx unchanged).
 */
import { useLanguage } from '@/i18n/use-language';
import { useId } from 'react';
import type { ClarifyDraft } from '@/app/data/clarify-service';
import { CITED_LEAD } from './clarify-copy';

/**
 * The lines a draft cites, in the Mirror only and never on the card (founder asks A5 and A7): the text the server read from the rows, with no names and
 * no count, under a lead that marks them as possibly wrong (live text is rough). A published card in the chat carries none of this.
 */
export function CitedLines({ draft }: { draft: ClarifyDraft }) {
  useLanguage();
  const leadId = useId();
  const lines = draft.cited.filter((l) => l.text.trim() !== ''); // a row with no words would draw an empty bordered line
  if (lines.length === 0) return null;
  return (
    <div className="min-w-0 space-y-1" data-testid={`clarify-cited-${draft.id}`}>
      <p id={leadId} className="text-xs text-muted-foreground">{CITED_LEAD}</p>
      <ul className="space-y-1" aria-labelledby={leadId}>
        {lines.map((l) => (
          <li key={l.id} className="whitespace-pre-wrap break-words border-l-2 border-border pl-2 text-sm text-muted-foreground">{l.text}</li>
        ))}
      </ul>
    </div>
  );
}
