/**
 * P1809 D13 (founder, 2026-12-16): signing up after leaving keeps the meeting. The behaviour is tested on the server in
 * e2e/integration/p1809-held-accounts.spec.ts. This reads the migrations: the LATEST definition of each function must carry the rule,
 * so a later migration that redefines one from an older copy fails here.
 */
import { readFileSync, readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const DIR = 'supabase/migrations';
const files = readdirSync(DIR).filter((f) => f.endsWith('.sql')).sort();
function latest(name: string): string {
  let body = '';
  for (const f of files) {
    const sql = readFileSync(`${DIR}/${f}`, 'utf8');
    for (const m of sql.matchAll(new RegExp(`CREATE OR REPLACE FUNCTION public\\.${name}\\([\\s\\S]*?\\$\\$;`, 'g'))) body = m[0];
  }
  return body.replace(/--.*$/gm, '');
}

describe('signing up keeps the meeting', () => {
  it('a host\'s removal is told apart from a leave', () => {
    // P1865 D5: circle_remove's steps live in _circle_remove_member, shared with a call's guest removal; the rule must
    // hold through that one copy, so both halves are read.
    expect(latest('circle_remove')).toMatch(/RETURN public\._circle_remove_member\(p_conversation, v_uid, p_profile\);/);
    expect(latest('_circle_remove_member')).toMatch(/left_at = now\(\), removed_at = now\(\)/);
    const leave = latest('circle_leave');
    expect(leave).toMatch(/left_at = now\(\)/); // control: the reader finds the other function
    expect(leave).not.toMatch(/removed_at/);
  });

  it('only a guest\'s sign-up gives seats back, and a failure there never stops it', () => {
    const claimed = latest('_held_account_claimed');
    expect(claimed).toMatch(/p\.email IS NULL\) THEN RETURN NEW/);
    expect(claimed).toMatch(/PERFORM public\._held_restore_seats\(NEW\.id\);\s*EXCEPTION WHEN OTHERS THEN\s*RAISE WARNING/);
  });

  it.each([
    ['removed by the host', /m\.removed_at IS NULL OR m\.removed_at < m\.joined_at/],
    ['refused by the host', /r\.status = 'declined'/],
    ['closed meeting', /c\.closed_at IS NULL FOR UPDATE/],
    ['block with a member', /CONTINUE WHEN public\._circle_blocked_with_member/],
    ['full meeting', /CONTINUE WHEN public\._circle_count\(v_conv\) >= public\._circle_cap\(\)/],
    ['a meeting whose host has left', /CONTINUE WHEN public\._circle_host\(v_conv\) IS NULL/],
    ['restricted account', /IF public\._circle_barred\(p_uid\) THEN RETURN/],
  ])('no seat: %s', (_why, rule) => {
    const body = latest('_held_restore_seats');
    expect(body).toMatch(rule);
    expect(body.search(rule)).toBeLessThan(body.indexOf('_circle_add('));
  });

  it('a refusal is kept on the old seat, since a new link deletes the request', () => {
    expect(latest('circle_decline')).toMatch(/SET removed_at = now\(\)[\s\S]*m\.left_at IS NOT NULL/);
  });

  it('a guest is told of a recording and may stop it, but never joins one', () => {
    const calls = latest('_held_functions');
    for (const f of ['get_call_recording_live', 'call_recording_present', 'call_recording_stop']) expect(calls).toContain(`'${f}'`);
    expect(calls).not.toMatch(/'call_recording_(join|start|span_start)'/);
  });

  it('the removal backfill parses only the server\'s own lines, so a person\'s text cannot stop the migration', () => {
    const sql = readFileSync(`${DIR}/20261216050100_p1809_sign_up_keeps_the_meeting.sql`, 'utf8');
    for (const m of sql.matchAll(/x\.body::jsonb/g)) expect(sql.slice(Math.max(0, m.index - 90), m.index)).toContain("CASE WHEN x.system_kind = 'circle_event'");
  });

  it('the door records the terms as shown in a line, not ticked', () => {
    expect(latest('guest_enter')).toMatch(/VALUES \(v_uid, p_terms_version, 'notice'\)/);
  });
});
