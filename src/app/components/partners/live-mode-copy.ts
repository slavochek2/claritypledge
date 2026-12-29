import { plural, t } from '@lingui/core/macro';

/** Words of the dialog that confirms skip, "good enough" and decline. */
export function confirmSkipCopy(type: 'skip' | 'good-enough' | 'decline', requesterName: string) {
  if (type === 'decline') return { title: t`Decline ${requesterName}'s request?`, description: t`This will end the current round.`, button: t`Decline` };
  const description = t`This will end the current round and return to the home screen.`;
  if (type === 'good-enough') return { title: t`Move forward?`, description, button: t`Move forward` };
  return { title: t`Skip this round?`, description, button: t`Skip` };
}

/** Told to the person whose partner switched the session mode. */
export function modeSwitchedLine(sessionMode: string | undefined): string {
  const modeName = sessionMode === 'guided' ? t`Guided mode` : t`Open mode`;
  return t`Switched to ${modeName}`;
}

export function earlierRoundsLabel(rounds: unknown[]): string {
  return plural(rounds.length, { one: 'Show # earlier round', other: 'Show # earlier rounds' });
}

export function explainBackRoundsLine(roundCount: number): string {
  return plural(roundCount, { one: 'Achieved in # explain-back round', other: 'Achieved in # explain-back rounds' });
}
