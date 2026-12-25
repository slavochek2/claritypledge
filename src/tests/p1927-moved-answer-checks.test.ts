/**
 * @file p1927-moved-answer-checks.test.ts
 * @description P1927 moved the hike and meeting answer checks out of register_for_hike and register_with_meeting_answers
 * into two helpers, so registering and joining the waiting list refuse the same answers. sd-guard-completeness tracks
 * SECURITY DEFINER functions only, and _hike_answers_check is IMMUTABLE, so this file pins what the move must keep:
 * every refusal stays in the latest definition of its helper, and every caller still calls the helper.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const DIR = join(process.cwd(), 'supabase/migrations');
const FILES = readdirSync(DIR).filter((f) => f.endsWith('.sql')).sort();

/** The body of the latest CREATE OR REPLACE of `name`, or '' when no migration defines it. */
export function latestBody(name: string, files: { name: string; sql: string }[]): string {
  const head = new RegExp(`CREATE\\s+(?:OR\\s+REPLACE\\s+)?FUNCTION\\s+public\\.${name}\\s*\\(`, 'i');
  let body = '';
  for (const f of files) {
    const at = f.sql.search(head);
    if (at < 0) continue;
    const open = f.sql.indexOf('$$', at);
    const close = open < 0 ? -1 : f.sql.indexOf('$$', open + 2);
    if (close > open) body = f.sql.slice(at, close);
  }
  return body;
}

const real = FILES.map((name) => ({ name, sql: readFileSync(join(DIR, name), 'utf8') }));

const HIKE = [
  'choose when you will do the introduction',
  'choose how you are coming',
  'unknown way to help',
  'transport lead is for people who need a ride',
  'free seats must be a whole number from 0 to 20',
  'say in a few words how you would like to help (up to 280 characters)',
];
const MEETING = [
  'add your LinkedIn profile',
  'enter a LinkedIn profile link (linkedin.com/in/...)',
  'choose how often you lead high-stakes meetings',
  'choose at least one meeting you lead, or add your own',
];

describe('P1927: the answer checks moved into helpers and none was dropped', () => {
  it.each([
    ['_hike_answers_check', HIKE],
    ['_meeting_answers_check', MEETING],
  ])('%s still refuses every answer it refused before', (fn, messages) => {
    const body = latestBody(fn, real);
    expect(body, `${fn} is defined`).not.toBe('');
    for (const m of messages) expect(body, `${fn}: "${m}"`).toContain(`RAISE EXCEPTION '${m}'`);
  });

  it.each([
    ['register_for_hike', '_hike_answers_check'],
    ['register_with_meeting_answers', '_meeting_answers_check'],
    ['join_waiting_list', '_hike_answers_check'],
    ['join_waiting_list', '_meeting_answers_check'],
  ])('%s calls %s', (caller, helper) => {
    expect(latestBody(caller, real)).toContain(`public.${helper}(`);
  });

  // P1927 /finish review: the old six-argument join_event_waitlist became a wrapper, and the two mastermind refusals it used to
  // raise now live in join_waiting_list only (sd-guard-completeness lists them as moved for join_event_waitlist).
  it.each([
    'accepting transcription is a condition of this event',
    'choose where you will prepare',
  ])('join_waiting_list keeps the mastermind refusal "%s", and the old join hands its answers to it', (m) => {
    expect(latestBody('join_waiting_list', real)).toContain(`RAISE EXCEPTION '${m}'`);
    expect(latestBody('join_event_waitlist', real)).toContain('public.join_waiting_list(');
  });

  it('control: a later definition that drops a refusal is caught', () => {
    const latest = latestBody('_hike_answers_check', real);
    const dropped = latest.replace("RAISE EXCEPTION 'unknown way to help'", "RAISE NOTICE 'gone'");
    const files = [...real, { name: '99999999999999_later.sql', sql: `${dropped}$$;` }];
    expect(latestBody('_hike_answers_check', files)).not.toContain("RAISE EXCEPTION 'unknown way to help'");
  });
});
