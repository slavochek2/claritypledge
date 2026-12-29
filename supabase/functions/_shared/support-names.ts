/**
 * P1945 Part C: ClarityPledge Support answers from an English guide, so to a member whose app is in German it must say what the
 * button says there. The names come out of the app's catalogs (`npm run i18n:push`, scripts/i18n/support-names.mjs); names of
 * plans and payment are never among them, because those stay English everywhere. Pure, so vitest loads it.
 */
import { LANGUAGE_NAMES } from './answer-language.ts';
import { SUPPORT_NAMES } from './support-names.generated.ts';

/** What Support is told about this member's buttons, for the guide it is given; null for English and for a language without names yet. */
export function supportNames(language: string | null | undefined, guide: string, all: Record<string, Record<string, string>> = SUPPORT_NAMES): string | null {
  if (!language || !Object.hasOwn(all, language) || !Object.hasOwn(LANGUAGE_NAMES, language)) return null;
  const names = Object.entries(all[language] ?? {}).filter(([english]) => guide.includes(english)); // the store app's guide is shorter
  if (names.length === 0) return null;
  // Only where the guide has the page: the store app's guide does not, and must not get it from here (P1897).
  const plans = guide.includes('[pricing]') ? ' Names of plans stay in English, and so does the page "Pricing": it is called that in every language.' : '';
  return `Button and menu names for this member: their app is in ${LANGUAGE_NAMES[language]}, so a button or menu the guide names reads there as below. Write the name on the right, exactly, instead of the guide's, whatever language you answer in. When you answer in ${LANGUAGE_NAMES[language]}, call points, stories and letters themselves by the words of this list too. A name that is not here stays as the guide writes it.${plans}
${names.map(([english, own]) => `${english} = ${own}`).join('\n')}`;
}
