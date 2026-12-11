/**
 * @file p1800-circle-event-texts.test.ts
 * @description P1800: the sentences of many group lines come from ONE profiles read; an erased person reads "Someone".
 */
import { describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ inFn: vi.fn(), from: vi.fn() }));
vi.mock('@/lib/supabase', () => ({ supabase: { from: h.from } }));

import { circleEventTexts } from '@/app/data/group-service';

describe('P1800 circleEventTexts', () => {
  it('resolves every line with one profiles read, names read now', async () => {
    h.inFn.mockResolvedValue({ data: [{ id: 'a', name: 'Ana' }, { id: 'b', name: 'Ben' }], error: null });
    h.from.mockReturnValue({ select: () => ({ in: h.inFn }) });
    const bodies = [
      '{"e":"added","actor":"a","target":"b","title":null}',
      '{"e":"added","actor":"a","target":"gone","title":null}',
      '{"e":"left","actor":"b","target":null,"title":null}',
      '{"e":"renamed","actor":"a","target":null,"title":"Trip"}',
      '{"e":"unnamed","actor":"a","target":null,"title":null}',
      '{"e":"removed","actor":"a","target":"b","title":null}',
    ];
    const t = await circleEventTexts(bodies);
    expect(h.from).toHaveBeenCalledTimes(1);
    expect([...t.values()]).toEqual([
      'Ana added Ben', 'Ana added Someone', 'Ben left', 'Ana renamed the group to Trip', 'Ana removed the group name', 'Ana removed Ben',
    ]);
  });

  it('a body that is not an event is left out', async () => {
    h.from.mockClear();
    expect((await circleEventTexts(['not json'])).size).toBe(0);
    expect(h.from).not.toHaveBeenCalled();
  });
});
