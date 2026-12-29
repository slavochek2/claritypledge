/** The words of the two buttons under a reveal, by where the advance leads. Call while rendering, so they follow the language. */
import { t } from '@lingui/core/macro';

/** `story`: the story whose points come first. */
export type RevealStep = 'complete' | 'chapter' | 'point' | 'story';

export function revealLabels(step: RevealStep, firstName: string): { cta: string; skip: string } {
  if (step === 'complete') return { cta: t`Complete Letter`, skip: t`Complete Letter` };
  if (step === 'chapter') return { cta: t`Next chapter`, skip: t`Skip to next chapter` };
  if (step === 'point') return { cta: t`Next point`, skip: t`Skip to next point` };
  const lowerFirstName = firstName.toLowerCase();
  return { cta: t`Read ${firstName}'s story`, skip: t`Skip to read ${lowerFirstName}'s story` };
}
