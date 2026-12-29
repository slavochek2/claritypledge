/**
 * @file stored-words.ts
 * @description P1945 A4: English that the database itself writes into a chat (a round thread's title) or into the last-message
 * line, said in the reader's language. The stored text stays English: it is one text for all readers, and older app versions
 * show it as it is. Only used where the message is known to come from the server, never on something a person typed. A text
 * that matches nothing here is shown as stored.
 *
 * The English is made by these SQL functions; src/tests/p1945-i18n-stored-words.test.ts fails when they say something else:
 * _transcribe_round_title, _p1529_mastermind_title, _transcribe_retitle_thread, _transcribe_place_title,
 * _transcribe_outside_title, circle_event_text, get_my_chats.
 */
import { plural, t } from '@lingui/core/macro';
import { i18n } from '@/i18n/i18n';
import { SOURCE_LANGUAGE } from '@/i18n/languages';

// i18n-ignore: the stored English, compared
const MISSING = " (some of this table's audio is missing)";

/** The title of a round's thread, or of the thread beside the rounds. */
export function storedTitle(stored: string): string {
  if (i18n.locale === SOURCE_LANGUAGE) return stored;
  if (stored.endsWith(MISSING)) {
    const title = storedTitle(stored.slice(0, -MISSING.length));
    return t`${title} (some of this table's audio is missing)`;
  }
  if (stored === 'Outside rounds') return t`Outside rounds`;
  if (stored === 'Before round 1') return t`Before round 1`;
  if (stored === 'The conversation') return t`The conversation`;
  if (stored === 'After the last round') return t`After the last round`;
  const [label = '', ...rest] = stored.split(' · ');
  const who = rest.join(' · ');
  const said = roundLabel(label);
  if (!said) return stored;
  if (!who) return said;
  // The names only: "Anna, Ben & Cleo" reads the same everywhere.
  if (label.startsWith('Round ')) return `${said} · ${who}`;
  const canvas = /^(.+?)'s canvas(?:, with (.+))?$/.exec(who);
  if (!canvas) return stored;
  const [, owner = '', partner] = canvas;
  return partner ? t`${said} · ${owner}'s canvas, with ${partner}` : t`${said} · ${owner}'s canvas`;
}

function roundLabel(label: string): string | null {
  if (label === 'Demo') return t`Demo`;
  const m = /^(Round|Discussion round) (\d+)$/.exec(label);
  if (!m) return null;
  const roundNo = m[2] ?? '';
  return m[1] === 'Round' ? t`Round ${roundNo}` : t`Discussion round ${roundNo}`;
}

/** One line of a group's history. `actor` and `target` are names; null for an event we do not know. */
export function groupEventLine(event: string | undefined, actor: string, target: string, title: string): string | null {
  switch (event) {
    case 'added': return t`${actor} added ${target}`;
    case 'left': return t`${actor} left`;
    case 'removed': return t`${actor} removed ${target}`;
    case 'renamed': return t`${actor} renamed the group to ${title}`;
    case 'unnamed': return t`${actor} removed the group name`;
    default: return null;
  }
}

/** The last-message line of a group event, which the server sends as a sentence: "Ana added Ben". */
export function storedGroupEvent(stored: string): string {
  if (i18n.locale === SOURCE_LANGUAGE) return stored;
  const name = (n: string) => (n === 'Someone' ? t`Someone` : n);
  const m = /^(.+?) (?:(added|removed) (?!the group name$)(.+)|(renamed) the group to (.*)|removed the (group) name|(left))$/.exec(stored);
  if (!m) return stored;
  const [, actor = '', addedOrRemoved, target, renamed, title, unnamed] = m;
  const event = addedOrRemoved ?? (renamed ? 'renamed' : unnamed ? 'unnamed' : 'left');
  return groupEventLine(event, name(actor), name(target ?? ''), title ?? '') ?? stored;
}

const photoCount = (count: number) => plural(count, { one: '# photo', other: '# photos' });

/**
 * The last-message line of a message with no text of its own. The list does not say which it is, so a person who typed exactly
 * "Photo" reads it translated in the list; the message itself stays as typed.
 */
export function storedAttachment(stored: string): string {
  if (i18n.locale === SOURCE_LANGUAGE) return stored;
  if (stored === 'Voice message') return t`Voice message`;
  if (stored === 'Photo') return t`Photo`;
  const photos = /^(\d+) photos$/.exec(stored);
  if (!photos) return stored;
  const count = Number(photos[1]);
  return photoCount(count);
}
