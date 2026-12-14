import type { PostgrestError } from '@supabase/supabase-js';

export interface RatingEntry { storyId: string; rating: number }
export interface PositionEntry { pointId: string; position: number | string }

/**
 * P1842: insert answers so that a retry after a half-finished save works. One answer already stored
 * refuses the whole batch (23505), so the rows then go one by one and the stored ones are skipped:
 * the first answer stands, as in submitPointResponse (P960).
 */
export async function insertSkippingSaved<T>(
  rows: T[],
  insert: (rows: T[]) => PromiseLike<{ error: PostgrestError | null }>,
): Promise<PostgrestError | null> {
  const { error } = await insert(rows);
  if (error?.code !== '23505') return error;
  if (rows.length === 1) return null;
  for (const row of rows) {
    const { error: rowError } = await insert([row]);
    if (rowError && rowError.code !== '23505') return rowError;
  }
  return null;
}
