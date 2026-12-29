/**
 * P1945 B: reads the text named in a request with the reader's own rights: the same table or function the app shows it from,
 * asked with their token, so the database decides. A refusal is "not there".
 */
import type { Ask, Source } from './handler.ts';

type Row = Record<string, unknown>;
export interface ReaderDb {
  /** One row by id; null when there is none for this reader. */
  row: (table: string, columns: string, id: string) => Promise<Row | null>;
  rows: (table: string, columns: string, where: Record<string, string>) => Promise<Row[]>;
  rpc: (fn: string, args: Row) => Promise<unknown>;
}

const words = (value: unknown, isPublic = false): Source | null => (typeof value === 'string' ? { text: value, isPublic } : null);
const listOf = (value: unknown): Row[] => (Array.isArray(value) ? value as Row[] : []);

async function agreement(db: ReaderDb, { id, token }: Ask): Promise<Source | null> {
  const own = await db.row('clarity_agreements', 'terms_text', id);
  if (own) return words(own.terms_text);
  if (token) {
    const invited = listOf(await db.rpc('get_agreement_by_token', { p_token: token })).find((a) => a.id === id);
    if (invited) return words(invited.terms_text);
  }
  return words(listOf(await db.rpc('get_public_agreement', { p_id: id }))[0]?.terms_text);
}

/** The copies of stories and points a sent letter shows: by its invitation, as sender or receiver, or a letter open to everyone. */
async function letterCopies(db: ReaderDb, { letter, token }: Ask): Promise<Row[]> {
  if (token) {
    const read = await db.rpc('get_letter_for_reading', { p_token: token }) as Row | null;
    return listOf(read?.snapshots);
  }
  const own = await db.rows('letter_story_snapshots', 'story_id,point_config', { letter_id: letter as string });
  if (own.length) return own;
  return listOf((await db.rpc('get_letter_for_public_reading', { p_letter_id: letter }) as Row | null)?.snapshots);
}

export async function readSource(db: ReaderDb, ask: Ask): Promise<Source | null> {
  const { kind, id } = ask;
  if (kind === 'story') {
    const story = await db.row('stories', 'content,visibility', id);
    return words(story?.content, story?.visibility === 'public');
  }
  if (kind === 'point') {
    const point = await db.row('points', 'statement,visibility', id);
    return words(point?.statement, point?.visibility === 'public');
  }
  if (kind === 'message') {
    const message = await db.row('chat_messages', 'body,transcript', id); // a voice message shows its transcript; deleting it empties both
    return words(message?.body || message?.transcript);
  }
  if (kind === 'agreement') return agreement(db, ask);
  if (kind === 'letter_reply') { // what the receiver answered to a point, for the two people of that delivery
    const replies = ask.letter ? listOf(await db.rpc('get_letter_position_stories', { p_delivery_id: ask.letter })) : [];
    return words(replies.find((r) => r.story_id === id)?.content);
  }
  const copies = await letterCopies(db, ask);
  if (kind === 'letter_story') return words((copies.find((c) => c.story_id === id)?.point_config as Row | undefined)?.storyText);
  const point = copies.flatMap((c) => listOf((c.point_config as Row | undefined)?.points)).find((p) => p.id === id && p.hidden !== true);
  return words(point?.text);
}
