/** P1842: a retry after a half-finished save stores what is missing and leaves what is stored alone. */
import { describe, it, expect } from 'vitest';
import type { PostgrestError } from '@supabase/supabase-js';
import { insertSkippingSaved } from '@/app/data/letter-reply-rows';

const refusal = (code: string) => ({ code, message: code }) as PostgrestError;

/** A table that, like Postgres, refuses the whole batch when any row is already stored. */
function table(stored: string[], broken: string[] = []) {
  const rows = [...stored];
  const insert = async (batch: string[]) => {
    if (batch.some((r) => broken.includes(r))) return { error: refusal('42501') };
    if (batch.some((r) => rows.includes(r))) return { error: refusal('23505') };
    rows.push(...batch);
    return { error: null };
  };
  return { rows, insert };
}

describe('insertSkippingSaved', () => {
  it('stores a new batch', async () => {
    const t = table([]);
    expect(await insertSkippingSaved(['a', 'b'], t.insert)).toBeNull();
    expect(t.rows).toEqual(['a', 'b']);
  });

  it('stores only the missing rows when some are already stored', async () => {
    const t = table(['b']);
    expect(await insertSkippingSaved(['a', 'b', 'c'], t.insert)).toBeNull();
    expect(t.rows).toEqual(['b', 'a', 'c']);
  });

  it('treats a single stored row as saved', async () => {
    const t = table(['a']);
    expect(await insertSkippingSaved(['a'], t.insert)).toBeNull();
    expect(t.rows).toEqual(['a']);
  });

  it('reports any other refusal of the batch', async () => {
    expect((await insertSkippingSaved(['a'], table([], ['a']).insert))?.code).toBe('42501');
  });

  it('reports a refusal met while storing the missing rows', async () => {
    const insert = async (batch: string[]) => ({ error: refusal(batch.length > 1 || batch[0] === 'a' ? '23505' : '42501') });
    expect((await insertSkippingSaved(['a', 'b'], insert))?.code).toBe('42501');
  });
});
