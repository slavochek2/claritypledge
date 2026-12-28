/**
 * @file p1908-open-keeps-refusals.test.ts
 * @description P1908: chat_call_breakout_open has two forms. The one with the host's switch hands everything to the first form
 * before it does anything else, so the plan and the "already open" refusals hold for both. sd-guard-completeness goes by name
 * and sees only the latest form, so this file pins what its allowlist entries say.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const DIR = join(process.cwd(), 'supabase/migrations');
const REAL = readdirSync(DIR).filter((f) => f.endsWith('.sql')).sort().map((f) => readFileSync(join(DIR, f), 'utf8'));
const PLAN = "RAISE EXCEPTION 'calls: breakout rooms need Premium' USING ERRCODE = 'CC030'";
const ALREADY = "RAISE EXCEPTION 'breakout: rooms are already open' USING ERRCODE = 'CC041'";
const FORM = /CREATE\s+(?:OR\s+REPLACE\s+)?FUNCTION\s+public\.chat_call_breakout_open\s*\(([^)]*)\)[\s\S]*?AS \$\$([\s\S]*?)\$\$;/gi;

/** The latest body of the form with (true) or without (false) the switch. */
function openBody(withSwitch: boolean, files: readonly string[]): string {
  let body = '';
  for (const sql of files) {
    for (const m of sql.matchAll(FORM)) {
      if ((m[1] ?? '').includes('p_choose') === withSwitch) body = m[2] ?? '';
    }
  }
  return body;
}

describe('P1908 opening rooms refuses the same in both forms', () => {
  it('the first form still raises both refusals', () => {
    expect(openBody(false, REAL)).toContain(PLAN);
    expect(openBody(false, REAL)).toContain(ALREADY);
  });
  it('the form with the switch calls the first one before anything else', () => {
    expect(openBody(true, REAL).trim()).toMatch(/^BEGIN\s+PERFORM public\.chat_call_breakout_open\(p_call, p_rooms, p_people, p_seconds\);/);
  });
  it('no migration drops a form', () => {
    expect(REAL.filter((sql) => /DROP\s+FUNCTION[^;]*chat_call_breakout_open/i.test(sql))).toEqual([]);
  });
  it('control: a later first form without a refusal is caught', () => {
    const later = [
      'CREATE OR REPLACE FUNCTION public.chat_call_breakout_open(p_call uuid, p_rooms jsonb, p_people jsonb, p_seconds integer)',
      `AS $$${openBody(false, REAL).replace(ALREADY, 'NULL')}$$;`,
    ].join('\n');
    expect(openBody(false, [...REAL, later])).toContain(PLAN);
    expect(openBody(false, [...REAL, later])).not.toContain(ALREADY);
  });
});
