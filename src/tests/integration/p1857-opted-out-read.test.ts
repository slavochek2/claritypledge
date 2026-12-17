/**
 * P1857 round 3, D40 (review round 1: Opus HIGH, criteria MEDIUM): who may read an event's no answers, and which.
 * lg_get_opted_out_users returns room members who said no, to anyone with access to the event chat. A preparation's no
 * (P1336, private) is never returned for a person who never entered the room, and a person with no access is refused.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { supabaseAdmin } from '../../../e2e/helpers/supabase-admin';
import { createTestUser, deleteTestUsers, TEST_PASSWORD, type TestUser } from '../../../e2e/helpers/test-user';
import { isLocalSupabaseUrl, isTestProjectUrl } from '../../../e2e/helpers/e2e-namespace';

const URL = process.env.VITE_SUPABASE_URL!;
const ANON = process.env.VITE_SUPABASE_ANON_KEY!;

async function signedIn(user: TestUser): Promise<SupabaseClient> {
  const c = createClient(URL, ANON, { auth: { persistSession: false, autoRefreshToken: false } });
  const { error } = await c.auth.signInWithPassword({ email: user.email, password: TEST_PASSWORD });
  if (error) throw error;
  return c;
}

describe('P1857 D40: an event call reads only room members\' no answers (TEST DB)', () => {
  let host: TestUser;
  let roomYes: TestUser;
  let roomNo: TestUser;
  let prepOnlyNo: TestUser;
  let stranger: TestUser;
  let eventId = '';

  beforeAll(async () => {
    const url = process.env.VITE_SUPABASE_URL;
    if (!isTestProjectUrl(url) && !isLocalSupabaseUrl(url)) throw new Error('refused: VITE_SUPABASE_URL is not the TEST project');
    const tag = Date.now();
    [host, roomYes, roomNo, prepOnlyNo, stranger] = await Promise.all(
      ['Host', 'RoomYes', 'RoomNo', 'PrepOnlyNo', 'Stranger'].map((n) => createTestUser({ name: `P1857 ${n} ${tag}` })),
    );
    const { data: ev, error: evErr } = await supabaseAdmin
      .from('events')
      .insert({
        slug: `p1857-optout-${tag}`,
        title: `P1857 opted-out read ${tag}`,
        description: 'P1857 opted-out read test event',
        datetime: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
        duration_minutes: 90,
        location: 'Online on Clarity Pledge',
        meeting_mode: 'online_cp',
        host_id: host.user.id,
        preparation_enabled: true,
      })
      .select('id')
      .single();
    if (evErr || !ev) throw evErr ?? new Error('event insert failed');
    eventId = ev.id;
    const rsvps = await supabaseAdmin.from('event_rsvps').insert(
      [roomYes, roomNo, prepOnlyNo].map((u) => ({ event_id: eventId, profile_id: u.user.id })),
    );
    if (rsvps.error) throw rsvps.error;
    // The prepared no never entered the room; the room's no prepared a yes first (the room's answer wins).
    const preps = await supabaseAdmin.from('event_preparations').insert([
      { event_id: eventId, profile_id: prepOnlyNo.user.id, opted_in: false },
      { event_id: eventId, profile_id: roomNo.user.id, opted_in: true },
    ]);
    if (preps.error) throw preps.error;
    const room = await supabaseAdmin.from('event_room_members').insert([
      { event_id: eventId, profile_id: host.user.id, display_name: host.name, opted_in: true },
      { event_id: eventId, profile_id: roomYes.user.id, display_name: roomYes.name, opted_in: true },
      { event_id: eventId, profile_id: roomNo.user.id, display_name: roomNo.name, opted_in: false },
    ]);
    if (room.error) throw room.error;
    // The event's chat is created on its host's first chat list read (as in p1725-listening-game-server).
    const { data: chats, error: chatsErr } = await (await signedIn(host)).rpc('get_my_chats');
    if (chatsErr) throw chatsErr;
    if (!(chats as { event_id: string | null }[]).some((c) => c.event_id === eventId)) throw new Error('event chat not created');
  }, 60_000);

  afterAll(async () => {
    if (eventId) await supabaseAdmin.from('events').delete().eq('id', eventId);
    await deleteTestUsers([host, roomYes, roomNo, prepOnlyNo, stranger].flatMap((u) => (u?.user?.id ? [u.user.id] : []))).catch(() => {});
  }, 60_000);

  it('a member reads the room\'s no, never a preparation\'s; a stranger is refused', async () => {
    const member = await signedIn(roomYes);
    const { data, error } = await member.rpc('lg_get_opted_out_users', { p_event_id: eventId });
    expect(error).toBeNull();
    const ids = new Set((data as { user_id: string }[]).map((r) => r.user_id));
    expect(ids.has(roomNo.user.id)).toBe(true);
    expect(ids.has(prepOnlyNo.user.id)).toBe(false);
    expect(ids.has(roomYes.user.id)).toBe(false);
    expect(ids.size).toBe(1);

    const outsider = await signedIn(stranger);
    const refused = await outsider.rpc('lg_get_opted_out_users', { p_event_id: eventId });
    expect(refused.error?.code).toBe('42501');
  });
});
