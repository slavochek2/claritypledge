/**
 * @file pseudo.ts
 * @description P1945: the pseudo-language en-XA, for looking at the app: accents show what is translated, brackets around each
 * message show what is cut or glued together, and about 35% more letters show what will not fit. Made from the English as
 * it is shown; loaded only on a device that previews the languages.
 */
import type { CompiledMessage } from '@lingui/message-utils/compileMessage';
import { compileMessage } from './compile-message';

const FROM = 'aceiklnorstuyzACEIKLNORSTUYZ';
const TO = 'áčéíķľñóřšťúýžÁČÉÍĶĽÑÓŘŠŤÚÝŽ';

/** `Start <0>now</0>` keeps its tags. */
const stretch = (words: string): string => words.split(/(<\/?\d+\/?>)/).map((part) => {
  if (/^<\/?\d+\/?>$/.test(part)) return part;
  // Word by word: one long tail would be a word that no line can break.
  // The app's name stays as it is in every language.
  return part.replace(/[a-z]+/gi, (word) => word === 'ClarityPledge' ? word : [...word].map((c) => TO[FROM.indexOf(c)] ?? c).join('') + '~'.repeat(Math.round(word.length * 0.35)));
}).join('');

export const compilePseudo = (message: string): CompiledMessage => {
  const read = compileMessage(message, stretch);
  return (typeof read === 'string' ? ['[', read, ']'] : ['[', ...read, ']']) as CompiledMessage;
};
