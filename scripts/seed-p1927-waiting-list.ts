/**
 * P1927: seeds a FULL event with a waiting list on this worktree's TEST lane, for the founder to click through on localhost.
 * TEST only: refuses production before any request. Obviously fake people ("Anna Wait", ...).
 *
 * Usage:  npx tsx scripts/seed-p1927-waiting-list.ts                 (new event + people, prints one sign-in link per person)
 *         npx tsx scripts/seed-p1927-waiting-list.ts --links <ledger>  (new sign-in links for that run: links are single-use and expire)
 *         npx tsx scripts/seed-p1927-waiting-list.ts --cleanup <ledger>
 *
 * The event is shaped like the 13 January roundtable: no flow set (clarity-night), meeting questions on, a limit of 2.
 * Registered: Anna, Boris. Waiting list in order: Cara, Dan (with meeting answers). Not involved yet: Elif (a visitor).
 * The host (Hana) is not registered, so the host's page shows the waiting list with answers and an Add button.
 * SEED_BASE_URL overrides the link base (default http://localhost:6600).
 */
import './lib/test-lane-apply.mjs';
import { readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';

const BASE = process.env.SEED_BASE_URL ?? 'http://localhost:6600';
const PROD_REF = 'besjtuodziykmjidubzw';
const URL_ = process.env.VITE_SUPABASE_URL ?? '';
const ANON = process.env.VITE_SUPABASE_ANON_KEY ?? '';

interface Ledger { eventId?: string; slug?: string; users: Array<{ id: string; email: string; name: string; role: string }> }

const PEOPLE: Array<{ name: string; role: 'host' | 'registered' | 'waiting' | 'visitor' }> = [
  { name: 'Hana Wait', role: 'host' },
  { name: 'Anna Wait', role: 'registered' },
  { name: 'Boris Wait', role: 'registered' },
  { name: 'Cara Wait', role: 'waiting' },
  { name: 'Dan Wait', role: 'waiting' },
  { name: 'Elif Wait', role: 'visitor' },
];
const LABEL: Record<string, string> = {
  host: 'host, not registered: sees the waiting list with answers and Add',
  registered: 'registered: cancel to give the place to the first in line',
  waiting: 'on the waiting list',
  visitor: 'visitor: sees "Join the waiting list"',
};

async function links(admin: SupabaseClient, ledger: Ledger): Promise<void> {
  console.log('\nSign-in links (each signs the browser in as that person; use a private window or another browser profile per person):');
  for (const u of ledger.users) {
    const { data, error } = await admin.auth.admin.generateLink({ type: 'magiclink', email: u.email });
    const hash = data?.properties?.hashed_token;
    if (error || !hash) throw new Error(`sign-in link ${u.name}: ${error?.message ?? 'no token'}`);
    const path = u.role === 'host' ? `/events/${ledger.slug}` : `/events/${ledger.slug}`;
    console.log(`\n  ${u.name} (${LABEL[u.role]}):\n  ${BASE}/auth/verify?token_hash=${encodeURIComponent(hash)}&type=magiclink&redirect=${encodeURIComponent(path)}`);
  }
}

async function main() {
  if (!URL_ || URL_.includes(PROD_REF) || /claritypledge\.com/.test(URL_)) throw new Error('[P1927 seed] refused: not a TEST server.');
  const { supabaseAdmin: admin } = await import('../e2e/helpers/supabase-admin.ts');
  const { createTestUser, deleteTestUser, TEST_PASSWORD } = await import('../e2e/helpers/test-user.ts');
  const { createTestEvent, deleteTestEvent } = await import('../e2e/helpers/test-event.ts');
  console.log(`TEST server: ${new URL(URL_).host}`);

  const li = process.argv.indexOf('--links');
  if (li > -1) { await links(admin, JSON.parse(readFileSync(resolve(process.argv[li + 1]), 'utf8'))); return; }
  const ci = process.argv.indexOf('--cleanup');
  if (ci > -1) {
    const ledger = JSON.parse(readFileSync(resolve(process.argv[ci + 1]), 'utf8')) as Ledger;
    if (ledger.eventId) { await admin.from('email_send_log').delete().eq('event_id', ledger.eventId); await deleteTestEvent(ledger.eventId); }
    for (const u of ledger.users) await deleteTestUser(u.id);
    console.log(`Removed event ${ledger.slug} and ${ledger.users.length} people.`);
    return;
  }

  const ledgerPath = join(tmpdir(), `seed-p1927-ledger-${new Date().toISOString().replace(/[:.]/g, '-')}.json`);
  const ledger: Ledger = { users: [] };
  const save = () => writeFileSync(ledgerPath, JSON.stringify(ledger, null, 2));
  const clients = new Map<string, SupabaseClient>();
  for (const p of PEOPLE) {
    const u = await createTestUser({ name: p.name });
    ledger.users.push({ id: u.user.id, email: u.email, name: p.name, role: p.role }); save();
    const c = createClient(URL_, ANON, { auth: { autoRefreshToken: false, persistSession: false } });
    const { error } = await c.auth.signInWithPassword({ email: u.email, password: TEST_PASSWORD });
    if (error) throw new Error(`sign-in ${p.name}: ${error.message}`);
    clients.set(p.name, c);
  }
  const host = ledger.users[0];
  const ev = await createTestEvent(host.id, new Date(Date.now() + 7 * 24 * 3_600_000), {
    title: 'Waiting list test: roundtable (2 places)',
    description: 'A test event for P1927. Shaped like the 13 January roundtable: meeting questions, a limited number of places.',
  });
  ledger.eventId = ev.id;
  const d = new Date(); const two = (n: number) => String(n).padStart(2, '0');
  ledger.slug = `waitlist-test-${two(d.getMonth() + 1)}${two(d.getDate())}-${two(d.getHours())}${two(d.getMinutes())}`;
  save();
  const upd = await admin.from('events').update({ slug: ledger.slug, max_attendees: 2, asks_meeting_questions: true }).eq('id', ev.id);
  if (upd.error) throw new Error(`event patch: ${upd.error.message}`);

  const answers = (name: string, freq: string, kinds: string[]) =>
    ({ linkedin: `https://www.linkedin.com/in/${name.toLowerCase().replace(/\s+/g, '-')}-test`, frequency: freq, kinds, own_meetings: [] as string[] });
  const plan: Array<[string, string, string[]]> = [
    ['Anna Wait', 'hs_weekly', ['kickoff']], ['Boris Wait', 'hs_weekly', ['kickoff']],
    ['Cara Wait', 'hs_weekly', ['kickoff']], ['Dan Wait', 'hs_weekly', ['kickoff']],
  ];
  for (const [name, freq, kinds] of plan) {
    const a = answers(name, freq, kinds);
    const c = clients.get(name);
    const role = PEOPLE.find(p => p.name === name)?.role;
    if (!c || !role) throw new Error(`no person ${name}`);
    if (role === 'registered') {
      const r = await c.rpc('register_with_meeting_answers', { p_slug: ledger.slug, p_linkedin: a.linkedin, p_frequency: a.frequency, p_kinds: a.kinds, p_own_meetings: a.own_meetings });
      if (r.error || r.data !== 'ok') throw new Error(`register ${name}: ${r.error?.message ?? r.data}`);
    } else {
      const r = await c.rpc('join_waiting_list', { p_slug: ledger.slug, p_answers: a });
      if (r.error || r.data !== 'ok') throw new Error(`join ${name}: ${r.error?.message ?? r.data}`);
      await new Promise(res => setTimeout(res, 50));
    }
  }
  const rsvps = await admin.from('event_rsvps').select('profile_id').eq('event_id', ev.id);
  const wl = await admin.from('event_waitlist').select('profile_id').eq('event_id', ev.id).order('joined_at');
  const nameOf = (id: string) => ledger.users.find(u => u.id === id)?.name ?? id;
  console.log(`Registered (${rsvps.data?.length} of 2): ${(rsvps.data ?? []).map(r => nameOf(r.profile_id)).join(', ')}`);
  console.log(`Waiting list, in order: ${(wl.data ?? []).map(r => nameOf(r.profile_id)).join(', ')}`);
  console.log(`\nEvent page: ${BASE}/events/${ledger.slug}`);
  await links(admin, ledger);
  console.log(`\nLedger: ${ledgerPath}`);
  console.log(`New links: npx tsx scripts/seed-p1927-waiting-list.ts --links ${ledgerPath}`);
  console.log(`Clean up:  npx tsx scripts/seed-p1927-waiting-list.ts --cleanup ${ledgerPath}`);
}

main().catch((e) => { console.error(e instanceof Error ? e.message : e); process.exit(1); });
