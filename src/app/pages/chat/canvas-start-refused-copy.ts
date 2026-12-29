/**
 * P1529 (founder 2026-11-13): what the canvas thread says when the request that STARTS a run was refused, instead of "Updating…" for the rest
 * of the lease. [FOUNDER DECISION: copy] No em dashes. Plain sentence plus a next step where one exists.
 */
import { follow } from '@/i18n/copy';
import { t } from '@lingui/core/macro';
import { DRAFT_ERROR_TEXT } from './canvas-thread-copy';

// [FOUNDER DECISION: copy] The strings below are proposed wording.
export let START_REFUSED_TERMS = follow(() => t`Please accept the updated terms to continue.`, (words) => { START_REFUSED_TERMS = words; });
export let START_REFUSED_GENERIC = follow(() => t`We couldn’t update your canvas.`, (words) => { START_REFUSED_GENERIC = words; });
export let START_REFUSED_TRY_AGAIN = follow(() => t`Try again`, (words) => { START_REFUSED_TRY_AGAIN = words; });
export let START_REFUSED_TRYING = follow(() => t`Trying…`, (words) => { START_REFUSED_TRYING = words; });
/** A Try again answered BUSY: the draft really is being written (or still holds the run). */
export let START_REFUSED_BUSY = follow(() => t`Your canvas is still updating. Wait a moment.`, (words) => { START_REFUSED_BUSY = words; });
export let START_REFUSED_TERMS_ACTION = follow(() => t`Review terms`, (words) => { START_REFUSED_TERMS_ACTION = words; });

export type StartRefusedKind = 'terms' | 'final' | 'retry';

/** What a refused start says and offers. `terms`: reload brings up the existing terms dialog. `final`: retrying cannot help (a limit, drafting off). `retry`: ask again. */
export function startRefusedNotice(code: string): { kind: StartRefusedKind; text: string } {
  if (code === 'TERMS_NOT_ACCEPTED') return { kind: 'terms', text: START_REFUSED_TERMS };
  if (code === 'CAPPED' || code === 'DISABLED' || code === 'REVISION_CAP' || code === 'LIMIT') return { kind: 'final', text: DRAFT_ERROR_TEXT[code] ?? START_REFUSED_GENERIC };
  return { kind: 'retry', text: START_REFUSED_GENERIC };
}
