/**
 * P1865: chat_call_check_join's old access rule moved into _chat_call_check_access. This pins that the move is not a removal:
 * the latest chat_call_check_join still runs the helper first, and the latest helper still refuses a chat without calls.
 * (sd-guard-completeness allows the guard's absence from chat_call_check_join's own body on the strength of this test.)
 */
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const DIR = join(__dirname, '../../supabase/migrations');
const files = readdirSync(DIR).filter((f) => f.endsWith('.sql')).sort();

/** The body of the latest CREATE OR REPLACE of `name`, up to its closing $$. */
function latest(name: string): string {
  const head = new RegExp(`CREATE OR REPLACE FUNCTION public\\.${name}\\(`);
  for (const f of [...files].reverse()) {
    const sql = readFileSync(join(DIR, f), 'utf8');
    const at = sql.search(head);
    if (at < 0) continue;
    const open = sql.indexOf('$$', at);
    return sql.slice(open, sql.indexOf('$$', open + 2));
  }
  throw new Error(`no definition of ${name}`);
}

describe('P1865: the access rule moved, it was not dropped', () => {
  it('chat_call_check_join runs the access rule before anything else', () => {
    expect(latest('chat_call_check_join')).toMatch(/^\$\$\s*BEGIN\s*PERFORM public\._chat_call_check_access\(p_uid, p_conversation\);/);
  });

  it('the access rule still refuses a chat without calls', () => {
    const body = latest('_chat_call_check_access');
    expect(body).toMatch(/IF NOT COALESCE\(v_conv\.calls_enabled, false\) THEN\s*RAISE EXCEPTION 'chat: calls are not available'/);
    expect(body).toMatch(/public\._chat_assert_can_post\(p_conversation, p_uid\)/);
  });
});
