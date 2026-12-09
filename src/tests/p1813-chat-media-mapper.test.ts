/** P1813: media on the message row, and the chat-list line of a photo message. */
import { describe, expect, it } from 'vitest';
import { listBody, mapMessageRow, type ChatMessageRow } from '@/app/data/chat-mappers';

const row = (over: Partial<ChatMessageRow> = {}): ChatMessageRow => ({
  id: 'm1', conversation_id: 'c1', author_id: 'u1', body: null, created_at: '2026-12-01T10:00:00Z', edited_at: null,
  deleted_at: null, reply_to_id: null, thread_root_id: null, forwarded_from_message_id: null, forward_snapshot: null,
  kind: 'message', attachment_kind: null, attachment_id: null, ...over,
});
const media = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `id${i}`, w: 800, h: 600 }));

describe('P1813 media mapping', () => {
  it('maps [{id,w,h}] to width/height items in order', () => {
    expect(mapMessageRow(row({ media: media(2) })).media).toEqual([{ id: 'id0', width: 800, height: 600 }, { id: 'id1', width: 800, height: 600 }]);
  });

  it('null, absent, empty and malformed media all read as null', () => {
    expect(mapMessageRow(row()).media).toBeNull();
    expect(mapMessageRow(row({ media: null })).media).toBeNull();
    expect(mapMessageRow(row({ media: [] })).media).toBeNull();
    expect(mapMessageRow(row({ media: 'x' })).media).toBeNull();
    expect(mapMessageRow(row({ media: [{ id: 'a', w: 1 }] })).media).toBeNull();
    expect(mapMessageRow(row({ media: [{ id: 'a', w: 1, h: 1 }, null] })).media).toBeNull();
  });

  it('a deleted message keeps no media', () => {
    expect(mapMessageRow(row({ media: media(1), deleted_at: '2026-12-01T11:00:00Z' })).media).toBeNull();
  });
});

describe('P1813 listBody', () => {
  it('reads "Photo" for one, "N photos" for more', () => {
    expect(listBody(mapMessageRow(row({ media: media(1) })))).toBe('Photo');
    expect(listBody(mapMessageRow(row({ media: media(3) })))).toBe('3 photos');
  });

  it('a caption wins', () => {
    expect(listBody(mapMessageRow(row({ media: media(3), body: 'Sunset' })))).toBe('Sunset');
  });

  it('deleted and voice come first', () => {
    expect(listBody(mapMessageRow(row({ media: media(1), deleted_at: '2026-12-01T11:00:00Z' })))).toBe('Message deleted');
    expect(listBody(mapMessageRow(row({ audio_duration_ms: 1000 })))).toBe('Voice message');
  });
});
