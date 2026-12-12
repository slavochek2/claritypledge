/**
 * P1799: the recording migration's shape — the rules the spec puts on the server (§8, §12, Invariants) read from the SQL.
 * Behaviour against a live database is the integration canary's; this pins what must never drift.
 */
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const dir = join(process.cwd(), 'supabase/migrations');
// Every P1799 migration, in version order: a later one redefines, so the LAST definition is the live one.
const files = readdirSync(dir).filter((f) => /^\d{14}_p1799_.*\.sql$/.test(f)).sort();
const file = files.find((f) => f.endsWith('_p1799_call_recordings.sql'));
const sql = files.map((f) => readFileSync(join(dir, f), 'utf8')).join('\n');
const TABLES = ['call_recordings', 'call_recording_devices', 'call_recording_spans', 'call_recording_people'];

function fnBody(name: string): string {
  // Anchored on the definition: REVOKE/GRANT lines also say "FUNCTION public.<name>(" and come after it.
  const head = 'CREATE OR REPLACE ';
  const at = sql.lastIndexOf(`${head}FUNCTION public.${name}(`);
  expect(at, `function ${name}`).toBeGreaterThan(-1);
  const start = at + head.length;
  // The body runs from its opening AS $$ to the next $$; (one-line bodies close on the same line).
  const open = sql.indexOf('AS $$', start);
  const end = sql.indexOf('$$;', open + 'AS $$'.length);
  expect(open, `body of ${name}`).toBeGreaterThan(start);
  expect(end, `end of ${name}`).toBeGreaterThan(open);
  return sql.slice(start, end);
}

describe('P1799 recording migration', () => {
  it('exists', () => {
    expect(file).toBeTruthy();
  });
  it.each(TABLES)('%s has RLS on and clients may only read it', (t) => {
    expect(sql).toContain(`ALTER TABLE public.${t} ENABLE ROW LEVEL SECURITY;`);
    expect(sql).toMatch(new RegExp(`CREATE POLICY ${t}_select ON public\\.${t} FOR SELECT TO authenticated`));
    expect(sql).not.toMatch(new RegExp(`GRANT (INSERT|UPDATE|DELETE|ALL)[^;]*public\\.${t}\\b[^;]*TO authenticated`));
    expect(sql).not.toMatch(new RegExp(`CREATE POLICY [a-z_]+ ON public\\.${t} FOR (INSERT|UPDATE|DELETE|ALL)`));
  });
  it('reading needs the CALLER\'s presence: the check takes no person argument (no presence oracle)', () => {
    const b = fnBody('_call_recording_visible');
    expect(b.startsWith('FUNCTION public._call_recording_visible(p_recording uuid)\n')).toBe(true);
    expect(b).toContain('p.user_id = auth.uid()');
    expect(sql).toContain('DROP FUNCTION IF EXISTS public._call_recording_visible(uuid, uuid);');
    // The last policy on each table uses the one-argument check.
    for (const t of TABLES) {
      const at = sql.lastIndexOf(`CREATE POLICY ${t}_select`);
      expect(sql.slice(at, sql.indexOf(';', at))).toMatch(/_call_recording_visible\((id|recording_id)\)/);
    }
  });
  it('reading hides deleted, expired and discarded recordings', () => {
    const b = fnBody('_call_recording_visible');
    expect(b).toContain('r.deleted_at IS NULL');
    expect(b).toContain('r.expires_at > now()');
    expect(b).toContain("r.combine_state <> 'discarded'");
  });
  it('expiry is stop time plus 90 days, set on the recording row (§12)', () => {
    expect(fnBody('call_recording_stop')).toContain("expires_at = now() + interval '90 days'");
    expect(fnBody('call_recording_stop_for_call')).toContain("expires_at = now() + interval '90 days'");
  });
  it('the expiry selection takes the current time as an argument (§12)', () => {
    const b = fnBody('call_recordings_expired');
    expect(b).toContain('p_now timestamptz');
    expect(b).toContain('r.expires_at <= p_now');
    expect(b).not.toMatch(/\bnow\(\)/);
  });
  it('a recording with no span is discarded at stop (Stop during the countdown, §1)', () => {
    expect(fnBody('call_recording_stop')).toContain("CASE WHEN v_any THEN 'waiting' ELSE 'discarded' END");
  });
  it('delete is the starter\'s only', () => {
    expect(fnBody('call_recording_delete')).toContain('started_by = auth.uid()');
  });
  it('device rows and spans are keyed by person, so a device id cannot be squatted by another account', () => {
    expect(sql).toContain('ALTER TABLE public.call_recording_devices ADD PRIMARY KEY (recording_id, user_id, device_id);');
    expect(sql).toContain('ALTER TABLE public.call_recording_spans ADD PRIMARY KEY (recording_id, user_id, device_id, track, span);');
    const join = fnBody('call_recording_join');
    expect(join).not.toContain("'device_taken'");
    expect(join).toContain('ON CONFLICT (recording_id, user_id, device_id) DO');
    // A rejoin of the same row clears its finish report: the device has new spans to upload (P1799 migration 5).
    expect(join).toMatch(/ON CONFLICT \(recording_id, user_id, device_id\) DO UPDATE\s+(--[^\n]*\n\s*)?SET reported = NULL, reported_at = NULL, finished_at = NULL/);
    expect(fnBody('call_recording_span_start')).toContain('d.user_id = v_uid');
  });
  it('combine runs on all-finished or 24 h after stop, re-runs at most hourly for late finishes (§10)', () => {
    const b = fnBody('call_recordings_due_combine');
    expect(b).toContain("r.stopped_at <= p_now - interval '24 hours'");
    expect(b).toContain("r.combined_at <= p_now - interval '1 hour'");
    expect(b).toContain('r.deleted_at IS NULL');
  });
  it('server-only functions are not granted to clients (only to the service role)', () => {
    for (const f of ['call_recordings_due_combine(timestamptz)', 'call_recordings_expired(timestamptz)', 'call_recording_purge(uuid)',
      'call_recording_stop_for_call(uuid)', 'call_recording_devices_to_verify(timestamptz, integer)',
      'call_recording_device_checked(uuid, uuid, text, timestamptz, boolean)', 'call_recording_combine_claim(uuid, timestamptz)',
      'call_recording_combine_done(uuid, uuid, boolean, jsonb, bigint)', 'call_recording_mark_purged(uuid)',
      '_call_recording_has_work(timestamptz)']) {
      expect(sql).toContain(`REVOKE ALL ON FUNCTION public.${f} FROM PUBLIC, anon, authenticated;`);
      const grants = sql.match(new RegExp(`GRANT EXECUTE ON FUNCTION public\\.${f.replace(/[()]/g, '\\$&')} TO [^;]+;`, 'g')) ?? [];
      for (const g of grants) expect(g, g).toMatch(/ TO service_role;$/);
    }
  });
  it('a span start cannot race a stop: both lock the recording row, so a real recording is never marked discarded', () => {
    const span = fnBody('call_recording_span_start');
    expect(span).toMatch(/FROM public\.call_recordings[^;]*stopped_at IS NULL[^;]*FOR SHARE;/);
    expect(fnBody('call_recording_join')).toMatch(/FROM public\.call_recordings[^;]*stopped_at IS NULL[^;]*FOR UPDATE;/);
    // The server stop locks each row before it counts spans, in a statement of its own.
    expect(fnBody('call_recording_stop_for_call')).toMatch(/stopped_at IS NULL\s+FOR UPDATE/);
  });
  it('a call that ends, or whose row is deleted, stops its running recording in the database (no recording runs forever)', () => {
    expect(sql).toMatch(/CREATE TRIGGER trg_p1799_stop_recording_on_call_end\s+AFTER UPDATE OF ended_at ON public\.chat_calls/);
    expect(sql).toMatch(/CREATE TRIGGER trg_p1799_stop_recording_on_call_delete\s+BEFORE DELETE ON public\.chat_calls/);
    expect(fnBody('_trg_p1799_stop_recording_for_call')).toContain('public.call_recording_stop_for_call(');
  });
  it('expiry also takes recordings never stopped past 90 days, and those whose conversation is gone', () => {
    const b = fnBody('call_recordings_expired');
    expect(b).toContain("r.stopped_at IS NULL AND r.started_at <= p_now - interval '90 days'");
    expect(b).toContain('r.conversation_id IS NULL');
    expect(sql).toContain('REFERENCES public.chat_conversations(id) ON DELETE SET NULL');
  });
  it('device ids are plain tokens (they name bucket objects), and one person has at most 3 devices per recording', () => {
    expect(sql).toContain("CHECK (device_id ~ '^[A-Za-z0-9_-]{8,64}$')");
    const join = fnBody('call_recording_join');
    expect(join).toContain('>= 3');
    expect(join).toContain("'too_many_devices'");
    // Devices that never started a span do not hold back the first combine (nor a re-run, INBOX-481 2).
    const due = fnBody('call_recordings_due_combine');
    expect(due).toMatch(/d\.finished_at IS NULL\s+AND public\._call_recording_device_recorded\(r\.id, d\.user_id, d\.device_id\)/);
    expect(due).toMatch(/d\.finished_at > COALESCE\(r\.combined_upto, r\.combined_at\)\s+AND public\._call_recording_device_recorded/);
    expect(fnBody('_call_recording_device_recorded')).toContain('FROM public.call_recording_spans s');
  });
  it('person columns follow the account: device and presence rows go with it, the starter becomes unknown', () => {
    expect(sql).toMatch(/call_recording_devices_user_id_fkey FOREIGN KEY \(user_id\) REFERENCES public\.profiles\(id\) ON DELETE CASCADE/);
    expect(sql).toMatch(/call_recording_people_user_id_fkey FOREIGN KEY \(user_id\) REFERENCES public\.profiles\(id\) ON DELETE CASCADE/);
    expect(sql).toMatch(/call_recordings_started_by_fkey FOREIGN KEY \(started_by\) REFERENCES public\.profiles\(id\) ON DELETE SET NULL/);
  });
  it('stop checks who is asking before it locks or says anything about the recording; a present person needs chat access', () => {
    const b = fnBody('call_recording_stop');
    expect(b.indexOf('_call_recording_running_for')).toBeGreaterThan(-1);
    expect(b.indexOf('_call_recording_running_for')).toBeLessThan(b.indexOf('FOR UPDATE'));
    expect(b).toContain('public._chat_access_since(r.conversation_id, v_uid) IS NOT NULL');
    expect(b).not.toContain("'not_present'");
  });
  it('the second migration can run twice: the new spans key is dropped before the devices key it depends on', () => {
    const m2 = files.find((f) => f.includes('_p1799_recording_device_key_and_visibility'))!;
    const s = readFileSync(join(dir, m2), 'utf8');
    const dropFk = s.indexOf('DROP CONSTRAINT IF EXISTS call_recording_spans_device_fkey;');
    expect(dropFk).toBeGreaterThan(-1);
    expect(dropFk).toBeLessThan(s.indexOf('DROP CONSTRAINT IF EXISTS call_recording_devices_pkey;'));
  });
  it('internal helpers are not granted to clients', () => {
    for (const f of ['_call_recording_my_call(uuid, uuid)', '_call_recording_running_for(uuid, uuid)', '_trg_p1799_stop_recording_for_call()']) {
      expect(sql).toContain(`REVOKE ALL ON FUNCTION public.${f} FROM PUBLIC, anon, authenticated;`);
      expect(sql).not.toContain(`GRANT EXECUTE ON FUNCTION public.${f}`);
    }
  });
  it('the body reader stops at its own function, one-line bodies included', () => {
    const b = fnBody('recording_server_now');
    expect(b).toContain('clock_timestamp()');
    expect(b).not.toContain('CREATE');
  });
  it('a start cannot race the call\'s end: it holds the running call row, so the end trigger sees the new recording', () => {
    const b = fnBody('call_recording_start');
    const lock = b.search(/FROM public\.chat_calls c\s+WHERE c\.id = v_call AND c\.ended_at IS NULL\s+FOR SHARE;/);
    expect(lock).toBeGreaterThan(-1);
    expect(lock).toBeLessThan(b.indexOf('INSERT INTO public.call_recordings'));
  });
  it('being marked present cannot race a stop either: it holds the running recording row', () => {
    const b = fnBody('call_recording_present');
    const lock = b.search(/FROM public\.call_recordings[^;]*stopped_at IS NULL[^;]*FOR SHARE;/);
    expect(lock).toBeGreaterThan(-1);
    expect(lock).toBeLessThan(b.indexOf('INSERT INTO public.call_recording_people'));
  });
  it('a deleted recording answers stop as not found, and delete never leaves it in the recording state', () => {
    expect(fnBody('call_recording_stop')).toMatch(/v_r\.deleted_at IS NOT NULL THEN RETURN jsonb_build_object\('ok', false, 'reason', 'not_found'\)/);
    expect(fnBody('call_recording_delete')).toContain("combine_state = CASE WHEN combine_state = 'recording' THEN 'discarded' ELSE combine_state END");
  });
  it('every SECURITY DEFINER function pins search_path', () => {
    const defs = sql.split('CREATE OR REPLACE FUNCTION').slice(1);
    for (const d of defs) if (d.includes('SECURITY DEFINER')) expect(d).toContain("SET search_path = ''");
  });
  it('a recorded call keeps its line even when the minute check saw nobody: its downloads hang on it', () => {
    expect(fnBody('_chat_call_write_line')).toMatch(
      /IF NOT EXISTS \(SELECT 1 FROM public\.chat_call_seen s WHERE s\.call_id = c\.id\)\s+AND NOT EXISTS \(SELECT 1 FROM public\.call_recordings r WHERE r\.call_id = c\.id\) THEN/,
    );
  });

  it('a deleted account: nothing that shows them stays listed, and no combine starts before their files are gone (founder 2026-12-12)', () => {
    const t = fnBody('_trg_p1799_erase_recordings_of');
    expect(t).toMatch(/d\.user_id <> OLD\.id AND d\.reported_at IS NULL/); // another's unreported video is kept
    expect(t).toMatch(/combine_attempts = 0\s+WHERE/);
    expect(t).toContain("o->>'kind' = 'track' AND o->>'user_id' IS DISTINCT FROM OLD.id::text");
    expect(t).toContain("combine_rebuild = (r.combine_state = 'running')");
    expect(sql).toContain('BEFORE DELETE ON public.profiles');
    expect(fnBody('call_recordings_due_combine')).toContain('e.files_deleted_at IS NULL');
    expect(fnBody('_call_recording_has_work')).toContain('call_recording_erasures_due(p_now)');
    expect(sql).toContain('ALTER TABLE public.call_recording_erasures ENABLE ROW LEVEL SECURITY;');
    expect(sql).not.toMatch(/CREATE POLICY [a-z_]+ ON public\.call_recording_erasures/);
  });
});
