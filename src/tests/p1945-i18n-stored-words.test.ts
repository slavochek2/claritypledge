/** P1945 A4: English the database writes into a chat, said in the reader's language. */
import { readdirSync, readFileSync } from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import { i18n } from '@/i18n/i18n';
import { storedAttachment, storedGroupEvent, storedTitle } from '@/app/data/stored-words';

/** Another language with no translations: each message shows its English, so what is checked is which message was found. */
const other = () => i18n.loadAndActivate({ locale: 'de', messages: {} });
afterEach(() => i18n.loadAndActivate({ locale: 'en', messages: {} }));

const TITLES = [
  'Round 3', 'Round 1 · Ana', 'Round 2 · Ana, Ben & Cleo', 'Discussion round 2', "Discussion round 2 · Ana's canvas, with Ben", "Demo · Ana's canvas", 'Demo',
  "Round 1 · Ana & Ben (some of this table's audio is missing)", 'Outside rounds', 'Before round 1', 'The conversation', 'After the last round',
];
const EVENTS = ['Ana Lima added Ben', 'Someone removed Ben', 'Ana left', 'Ana renamed the group to Friday: who left early', 'Ana removed the group name'];

describe('the same words in English, whichever way they are made', () => {
  it.each(TITLES)('title: %s', (s) => { expect(storedTitle(s)).toBe(s); other(); expect(storedTitle(s)).toBe(s); });
  it.each(EVENTS)('group: %s', (s) => { expect(storedGroupEvent(s)).toBe(s); other(); expect(storedGroupEvent(s)).toBe(s); });
  it.each(['Voice message', 'Photo', '2 photos', 'see you at 9'])('last message: %s', (s) => { expect(storedAttachment(s)).toBe(s); other(); expect(storedAttachment(s)).toBe(s); });
});

it('another language gets its own sentence, with the names as written', async () => {
  const { messages } = await fakeCatalog();
  i18n.loadAndActivate({ locale: 'de', messages });
  expect(storedTitle('Round 2 · Ana, Ben & Cleo')).toBe('<Round {roundNo}> · Ana, Ben & Cleo');
  expect(storedGroupEvent('Ana Lima added Ben')).toBe('<{actor} added {target}>');
  expect(storedGroupEvent('Ana removed the group name')).toBe('<{actor} removed the group name>');
  expect(storedGroupEvent('Ana renamed the group to Friday')).toBe('<{actor} renamed the group to {title}>');
  expect(storedGroupEvent('Ana left')).toBe('<{actor} left>');
  expect(storedTitle('Something people typed')).toBe('Something people typed');
});

/** Every message of the module, marked, so a sentence that was not looked up shows. */
async function fakeCatalog() {
  const { generateMessageId } = await import('@lingui/message-utils/generateMessageId');
  const english = ['Round {roundNo}', '{actor} added {target}', '{actor} removed the group name', '{actor} renamed the group to {title}', '{actor} left'];
  return { messages: Object.fromEntries(english.map((m) => [generateMessageId(m), [`<${m}>`]])) };
}

/** The newest definition of each function in the migrations: when its words change, this module has to follow. */
function sqlBody(name: string): string {
  let body = '';
  for (const f of readdirSync('supabase/migrations').sort()) {
    const s = readFileSync(`supabase/migrations/${f}`, 'utf8');
    for (const m of s.matchAll(new RegExp(`CREATE\\s+(?:OR\\s+REPLACE\\s+)?FUNCTION\\s+public\\.${name}\\s*\\(`, 'gi'))) {
      const open = /\bAS\s+(\$\w*\$)/i.exec(s.slice(m.index));
      if (!open) continue;
      const from = m.index + open.index + open[0].length;
      body = s.slice(from, s.indexOf(open[1] ?? '', from));
    }
  }
  return body;
}

/** The words between quotes that a person can read: more than one letter, not a code. */
const words = (body: string) => [...body.replace(/--[^\n]*/g, '').matchAll(/'((?:[^']|'')*)'/g)].map((m) => (m[1] ?? '').replaceAll("''", "'"));

it.each([
  ['_transcribe_round_title', ['Round ', ' · ', ', ', ' & ']],
  ['_transcribe_place_title', ['Before round 1', 'The conversation', 'After the last round']],
  ['_transcribe_outside_title', ['Outside rounds']],
  ['_transcribe_retitle_thread', [" (some of this table's audio is missing)"]],
  ['_p1529_mastermind_title', ['Demo', 'Discussion round ', ' · ', "'s canvas", ', with ']],
  ['circle_event_text', [' added ', ' left', ' removed ', ' renamed the group to ', ' removed the group name']],
  ['get_my_chats', ['Voice message', 'Photo', ' photos', 'Message deleted']],
])('%s still writes these words, and no others with a space in them', (name, known) => {
  const said = words(sqlBody(name));
  for (const k of known) expect(said).toContain(k);
  const sentences = said.filter((w) => /[A-Za-z]{2,}/.test(w) && / /.test(w) && !/^(chat:|\d+ hours$|search_path)/.test(w));
  expect(sentences.filter((w) => !known.includes(w))).toEqual([]);
});
