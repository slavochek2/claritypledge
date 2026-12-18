/**
 * @file p1857-one-tap-rounds.test.ts
 * @description Integration tests against TEST Supabase for P1857: a request without the Speaker's number, either person
 * answering first (hidden until both have), asking someone who has not opted in, and either person ending the round.
 *
 * Every "no number leaks" check has a positive control: the same read returns the numbers once both have answered, and
 * the same Realtime subscription has already delivered a message for this round.
 *
 * Run: npm run test:integration -- p1857
 */
import { describe, it, expect, beforeAll, afterAll, afterEach } from 'vitest';
import { createClient, type RealtimeChannel, type SupabaseClient } from '@supabase/supabase-js';
import { supabaseAdmin } from '../../../e2e/helpers/supabase-admin';
import { createTestUser, deleteTestUsers, TEST_PASSWORD, type TestUser } from '../../../e2e/helpers/test-user';
import { isLocalSupabaseUrl, isTestProjectUrl } from '../../../e2e/helpers/e2e-namespace';

const URL = process.env.VITE_SUPABASE_URL!;
const ANON = process.env.VITE_SUPABASE_ANON_KEY!;

interface RoundRow { id: string; status: string; speaker_slider: number | null; listener_slider: number | null; verified_10_at: string | null }
interface CheckRow {
  round_id: string; speaker_answered: boolean; listener_answered: boolean; speaker_rating: number | null; listener_rating: number | null;
  verified_understanding: number | null; rating_gap: number | null; revealed_at: string | null;
}
interface Reply { round: RoundRow; check: CheckRow }

/** Every field that would give a number away before both have answered. */
const NUMBER_FIELDS = ['speaker_rating', 'listener_rating', 'verified_understanding', 'rating_gap', 'speaker_slider', 'listener_slider', 'rating'] as const;
const numbersIn = (row: object) => NUMBER_FIELDS.filter((f) => (row as Record<string, unknown>)[f] != null);

async function signedIn(user: TestUser): Promise<SupabaseClient> {
  const c = createClient(URL, ANON, { auth: { persistSession: false, autoRefreshToken: false } });
  const { error } = await c.auth.signInWithPassword({ email: user.email, password: TEST_PASSWORD });
  if (error) throw error;
  return c;
}

async function until(what: string, ok: () => boolean, ms = 15_000): Promise<void> {
  const deadline = Date.now() + ms;
  while (!ok()) {
    if (Date.now() > deadline) throw new Error(`timed out waiting for: ${what}`);
    await new Promise((r) => setTimeout(r, 150));
  }
}

describe('P1857 one-tap listening rounds (TEST DB)', () => {
  let A: TestUser, B: TestUser, HOST: TestUser, W: TestUser, D: TestUser;
  let cA: SupabaseClient, cB: SupabaseClient, cHost: SupabaseClient, cW: SupabaseClient, cD: SupabaseClient;
  let eventId = '';
  let eventConv = '';
  let dmAB = '';
  let dmAD = '';
  const callIds: string[] = [];
  const convIds: string[] = [];
  const pointIds: string[] = [];

  async function dmOf(a: TestUser, b: TestUser): Promise<string> {
    const [lo, hi] = [a.user.id, b.user.id].sort();
    const { data, error } = await supabaseAdmin
      .from('chat_conversations')
      .insert({ kind: 'dm', dm_user_a: lo, dm_user_b: hi, created_by: a.user.id, last_message_at: new Date().toISOString() })
      .select('id').single();
    if (error || !data) throw error ?? new Error('dm insert failed');
    convIds.push(data.id);
    return data.id;
  }

  async function mkCall(convId: string, people: TestUser[]): Promise<void> {
    const { data, error } = await supabaseAdmin
      .from('chat_calls')
      // Answered, as a running call is: the server's sweep closes a one-on-one call nobody answered, within the minute.
      .insert({ conversation_id: convId, started_by: people[0]!.user.id, answered_at: convId === eventConv ? null : new Date().toISOString(), ends_at: new Date(Date.now() + 60 * 60 * 1000).toISOString() })
      .select('id').single();
    if (error || !data) throw error ?? new Error('call insert failed');
    callIds.push(data.id);
    const { error: pErr } = await supabaseAdmin.from('chat_call_passes').insert(people.map((p) => ({ call_id: data.id, user_id: p.user.id })));
    if (pErr) throw pErr;
  }

  const optIn = async (c: SupabaseClient, conv: string, v = true) => {
    const r = await c.rpc('lg_set_chat_optin', { p_conversation_id: conv, p_opted_in: v });
    expect(r.error).toBeNull();
  };
  /** The server's sweep holds the call's row for a moment each minute; a press in that moment is refused and made again. */
  const pressed = async <R extends { error: { code?: string } | null }>(go: () => PromiseLike<R>): Promise<R> => {
    let r = await go();
    for (let i = 0; i < 5 && r.error?.code === '55P03'; i += 1) { await new Promise((ok) => setTimeout(ok, 300)); r = await go(); }
    return r;
  };
  const ask = (c: SupabaseClient, conv: string, partner: TestUser, rating: number | null = null) =>
    pressed(() => c.rpc('lg_start_round', { p_conversation_id: conv, p_partner_id: partner.user.id, p_speaker_rating: rating }));
  const accept = (c: SupabaseClient, id: string) => pressed(() => c.rpc('lg_accept_round', { p_round_id: id }));
  const rate = (c: SupabaseClient, id: string, n: number) => pressed(() => c.rpc('lg_submit_rating', { p_round_id: id, p_check_index: 1, p_rating: n }));
  const end = (c: SupabaseClient, id: string) => pressed(() => c.rpc('lg_end_round', { p_round_id: id, p_reason: 'ended' }));
  const reply = (r: { data: unknown; error: { message: string } | null }): Reply => { expect(r.error).toBeNull(); return r.data as Reply; };
  const sealedCount = async (id: string) => {
    const { count } = await supabaseAdmin.from('call_listening_sealed_ratings').select('check_id', { count: 'exact', head: true }).eq('round_id', id);
    return count;
  };
  const eventOptIn = (who: TestUser, v: boolean | null) =>
    supabaseAdmin.from('event_room_members').update({ opted_in: v }).eq('event_id', eventId).eq('profile_id', who.user.id);

  /** What this person can read about the round: the round, its check, and the hidden numbers' own table. */
  async function readAs(c: SupabaseClient, id: string) {
    const [round, check, sealed] = await Promise.all([
      c.from('call_listening_rounds').select('*').eq('id', id),
      c.from('call_listening_checks').select('*').eq('round_id', id),
      c.from('call_listening_sealed_ratings').select('*').eq('round_id', id),
    ]);
    return { rounds: (round.data ?? []) as RoundRow[], checks: (check.data ?? []) as CheckRow[], sealed: (sealed.data ?? []) as object[], sealedRefused: sealed.error !== null };
  }

  beforeAll(async () => {
    if (!isTestProjectUrl(URL) && !isLocalSupabaseUrl(URL)) throw new Error('refused: VITE_SUPABASE_URL is not the TEST project');
    const tag = Date.now();
    [A, B, HOST, W, D] = (await Promise.all(['A', 'B', 'Host', 'W', 'D'].map((n) => createTestUser({ name: `P1857 ${n} ${tag}` })))) as [TestUser, TestUser, TestUser, TestUser, TestUser];
    [cA, cB, cHost, cW, cD] = (await Promise.all([A, B, HOST, W, D].map(signedIn))) as [SupabaseClient, SupabaseClient, SupabaseClient, SupabaseClient, SupabaseClient];

    dmAB = await dmOf(A, B);
    dmAD = await dmOf(A, D);
    await mkCall(dmAB, [A, B]);
    await mkCall(dmAD, [A, D]);

    const { data: ev, error: evErr } = await supabaseAdmin.from('events').insert({
      slug: `p1857-it-${tag}`, title: `P1857 event ${tag}`, description: 'P1857 one-tap rounds', datetime: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
      duration_minutes: 90, location: 'Online on Clarity Pledge', meeting_mode: 'online_cp', host_id: HOST.user.id, preparation_enabled: true,
    }).select('id').single();
    if (evErr || !ev) throw evErr ?? new Error('event insert failed');
    eventId = ev.id;
    const people = [A, B, W];
    await supabaseAdmin.from('event_rsvps').insert(people.map((p) => ({ event_id: eventId, profile_id: p.user.id })));
    const { error: mErr } = await supabaseAdmin.from('event_room_members').insert(
      [...people, HOST].map((p) => ({ event_id: eventId, profile_id: p.user.id, display_name: p.name, opted_in: p === A })),
    );
    if (mErr) throw mErr;
    const { data: chats } = await cHost.rpc('get_my_chats');
    const evChat = (chats as { conversation_id: string; event_id: string | null }[]).find((c) => c.event_id === eventId);
    if (!evChat) throw new Error('event conversation not created');
    eventConv = evChat.conversation_id;
    await mkCall(eventConv, [HOST, A, B, W]);
  }, 120_000);

  afterEach(async () => {
    // One open round per call: a failed test must not refuse the next one's request.
    await supabaseAdmin.from('call_listening_rounds').update({ status: 'cancelled', end_reason: 'cancelled', ended_at: new Date().toISOString() })
      .in('conversation_id', [eventConv, dmAB, dmAD]).in('status', ['pending', 'active']);
  });

  afterAll(async () => {
    if (callIds.length) await supabaseAdmin.from('chat_calls').delete().in('id', callIds);
    if (eventId) await supabaseAdmin.from('events').delete().eq('id', eventId);
    if (convIds.length) await supabaseAdmin.from('chat_conversations').delete().in('id', convIds);
    if (pointIds.length) await supabaseAdmin.from('points').delete().in('id', pointIds);
    await deleteTestUsers([A, B, HOST, W, D].flatMap((u) => (u?.user?.id ? [u.user.id] : []))).catch(() => {});
  }, 60_000);

  for (const first of ['speaker', 'listener'] as const) {
    it(`event: ${first} answers first; nobody can read that number until the second answer`, async () => {
      await eventOptIn(B, true);
      const viewers = [['the other person', first === 'speaker' ? cB : cA], ['the host', cHost], ['a watcher', cW]] as const;
      const seen = new Map<string, { table: string; row: Record<string, unknown> }[]>();
      const channels: [SupabaseClient, RealtimeChannel][] = [];
      try {
        for (const [who, c] of viewers) {
          const got: { table: string; row: Record<string, unknown> }[] = [];
          seen.set(who, got);
          const ch = c.channel(`p1857-${first}-${who.replace(/ /g, '-')}`);
          for (const table of ['call_listening_rounds', 'call_listening_checks']) {
            ch.on('postgres_changes', { event: '*', schema: 'public', table, filter: `conversation_id=eq.${eventConv}` }, (p) => { got.push({ table, row: p.new as Record<string, unknown> }); });
          }
          channels.push([c, ch]);
          // The hidden numbers' own table, on its own channel: it is not published, so nothing may ever arrive.
          const hidden = c.channel(`p1857-sealed-${first}-${who.replace(/ /g, '-')}`);
          hidden.on('postgres_changes', { event: '*', schema: 'public', table: 'call_listening_sealed_ratings' }, (p) => { got.push({ table: 'sealed', row: p.new as Record<string, unknown> }); });
          channels.push([c, hidden]);
          hidden.subscribe();
          await new Promise<void>((resolve, reject) => {
            const t = setTimeout(() => reject(new Error(`${who}: channel did not join`)), 15_000);
            ch.subscribe((s) => { if (s === 'SUBSCRIBED') { clearTimeout(t); resolve(); } });
          });
        }

        // SUBSCRIBED only means joined: ask again until every viewer has really received a message for the round.
        let id = '';
        for (let attempt = 0; ; attempt += 1) {
          id = reply(await ask(cA, eventConv, B)).round.id;
          const everyone = () => viewers.every(([who]) => seen.get(who)!.some((m) => m.row.id === id || m.row.round_id === id));
          try { await until('every viewer to receive the request', everyone, 6_000); break; } catch (e) {
            if (attempt >= 3) throw e;
            expect((await end(cA, id)).error).toBeNull();
          }
        }
        expect((await accept(cB, id)).error).toBeNull();

        const [firstClient, secondClient] = first === 'speaker' ? [cA, cB] : [cB, cA];
        const one = reply(await rate(firstClient, id, 3));
        expect(one.check.speaker_answered).toBe(first === 'speaker');
        expect(one.check.listener_answered).toBe(first === 'listener');
        expect(numbersIn(one.check)).toEqual([]);
        expect(numbersIn(one.round)).toEqual([]);
        expect(await sealedCount(id)).toBe(1); // control: the number exists, so "cannot read it" means hidden, not absent

        const answered = first === 'speaker' ? 'speaker_answered' : 'listener_answered';
        await until('every viewer to see that the first person answered', () => viewers.every(([who]) => seen.get(who)!.some((m) => m.row.round_id === id && m.row[answered] === true)));
        for (const [who, c] of viewers) {
          const r = await readAs(c, id);
          expect(r.rounds.length, `${who} sees the round`).toBe(1);
          expect(r.checks.length, `${who} sees the check`).toBe(1);
          expect(r.checks[0]![answered]).toBe(true);
          expect([...r.rounds, ...r.checks].flatMap(numbersIn), `${who} reads no number`).toEqual([]);
          expect(r.sealed, `${who} reads no hidden number`).toEqual([]);
          expect(r.sealedRefused, `${who} is refused the hidden numbers' table`).toBe(true);
          const mine = seen.get(who)!.filter((m) => m.row.id === id || m.row.round_id === id || m.table === 'sealed');
          expect(mine.flatMap((m) => numbersIn(m.row)), `${who} received no number over Realtime`).toEqual([]);
        }

        const twice = await rate(firstClient, id, 8);
        expect(twice.error?.message).toMatch(/already answered/i);

        const two = reply(await rate(secondClient, id, 9));
        const want = first === 'speaker' ? { speaker_rating: 3, listener_rating: 9 } : { speaker_rating: 9, listener_rating: 3 };
        expect(two.check).toMatchObject({ ...want, speaker_answered: true, listener_answered: true, verified_understanding: 3, rating_gap: 6 });
        expect(two.round).toMatchObject({ speaker_slider: want.speaker_rating, listener_slider: want.listener_rating, verified_10_at: null });
        expect(await sealedCount(id)).toBe(0);

        // Control: the same reads and the same subscriptions do carry the numbers now.
        await until('every viewer to receive the numbers', () => viewers.every(([who]) => seen.get(who)!.some((m) => m.row.round_id === id && m.row.speaker_rating === want.speaker_rating && m.row.listener_rating === want.listener_rating)));
        for (const [, c] of viewers) expect((await readAs(c, id)).checks[0]).toMatchObject(want);
        expect((await end(cB, id)).error).toBeNull();
      } finally {
        for (const [c, ch] of channels) await c.removeChannel(ch);
      }
    }, 120_000);
  }

  it('10 and 10 at once is the good news, whoever answers last', async () => {
    await optIn(cA, dmAB); await optIn(cB, dmAB);
    for (const [c1, c2] of [[cA, cB], [cB, cA]] as const) {
      const id = reply(await ask(cA, dmAB, B)).round.id;
      expect((await accept(cB, id)).error).toBeNull();
      expect((await rate(c1, id, 10)).error).toBeNull();
      expect(reply(await rate(c2, id, 10)).round.verified_10_at).not.toBeNull();
      expect((await end(c2, id)).error).toBeNull();
    }
  });

  it('a request WITH a number (a page loaded before the deploy) works as before', async () => {
    await optIn(cA, dmAB); await optIn(cB, dmAB);
    const started = reply(await ask(cA, dmAB, B, 7));
    expect(started.check).toMatchObject({ speaker_answered: true, listener_answered: false });
    expect(numbersIn(started.check)).toEqual([]);
    expect(await sealedCount(started.round.id)).toBe(1);
    expect((await accept(cB, started.round.id)).error).toBeNull();
    expect((await rate(cA, started.round.id, 2)).error?.message).toMatch(/already answered/i);
    expect(reply(await rate(cB, started.round.id, 4)).check).toMatchObject({ speaker_rating: 7, listener_rating: 4, verified_understanding: 4 });
    expect((await end(cA, started.round.id)).error).toBeNull();
    for (const bad of [-1, 11]) expect((await ask(cA, dmAB, B, bad)).error?.message).toMatch(/between 0 and 10/);
  });

  it('one-on-one: someone who has not opted in can be asked, cannot accept until they do, and the asker must have', async () => {
    await optIn(cA, dmAD, false);
    expect((await ask(cA, dmAD, D)).error?.message).toContain('you must be opted in to ask');
    await optIn(cA, dmAD);
    const asked = reply(await ask(cA, dmAD, D));
    expect(asked.round.status).toBe('pending');
    expect(asked.check).toMatchObject({ speaker_answered: false, listener_answered: false });
    expect(await sealedCount(asked.round.id)).toBe(0);
    expect((await accept(cD, asked.round.id)).error?.message).toContain('both participants must be opted in');
    await optIn(cD, dmAD);
    expect(reply(await accept(cD, asked.round.id)).round.status).toBe('active');
    expect((await end(cD, asked.round.id)).error).toBeNull();
  });

  it('event: someone who has not opted in can be asked, cannot accept until they do, and the asker must have', async () => {
    await eventOptIn(B, null);
    expect((await ask(cB, eventConv, A)).error?.message).toContain('you must be opted in to ask');
    const id = reply(await ask(cA, eventConv, B)).round.id;
    expect((await accept(cB, id)).error?.message).toContain('both participants must be opted in');
    await eventOptIn(B, true);
    expect(reply(await accept(cB, id)).round.status).toBe('active');
    expect((await end(cA, id)).error).toBeNull();
  });

  it('nobody can rate before the yes, and a watcher never can', async () => {
    await eventOptIn(B, true);
    const id = reply(await ask(cA, eventConv, B)).round.id;
    for (const c of [cA, cB]) expect((await rate(c, id, 5)).error?.message).toMatch(/not active/i);
    expect((await accept(cB, id)).error).toBeNull();
    for (const c of [cW, cHost]) expect((await rate(c, id, 5)).error?.message).toMatch(/only the pair/i);
    expect((await end(cW, id)).error?.message).toMatch(/only a pair member or the host/i);
    expect((await end(cHost, id)).error).toBeNull(); // the host can still end any round
  });

  it('either person can end it at every point; before the numbers are shown that cancels and deletes them', async () => {
    await optIn(cA, dmAB); await optIn(cB, dmAB);
    const points: [string, (id: string) => Promise<void>, string][] = [
      ['asked', async () => {}, 'cancelled'],
      ['accepted', async (id) => { expect((await accept(cB, id)).error).toBeNull(); }, 'cancelled'],
      ['speaker answered', async (id) => { await accept(cB, id); expect((await rate(cA, id, 6)).error).toBeNull(); }, 'cancelled'],
      ['listener answered', async (id) => { await accept(cB, id); expect((await rate(cB, id, 6)).error).toBeNull(); }, 'cancelled'],
      ['both answered', async (id) => { await accept(cB, id); await rate(cB, id, 6); expect((await rate(cA, id, 8)).error).toBeNull(); }, 'ended'],
    ];
    for (const [name, reach, status] of points) {
      for (const [who, c] of [['speaker', cA], ['listener', cB]] as const) {
        const id = reply(await ask(cA, dmAB, B)).round.id;
        await reach(id);
        const r = await end(c, id);
        expect(r.error, `${who} ends when ${name}`).toBeNull();
        expect((r.data as RoundRow).status, `${who} ends when ${name}`).toBe(status);
        expect(await sealedCount(id)).toBe(0);
        if (status === 'cancelled') expect((await readAs(cA, id)).checks.flatMap(numbersIn)).toEqual([]);
      }
    }
  }, 120_000);

  it('a blocked person still cannot be asked; the control pair can', async () => {
    await optIn(cA, dmAD);
    const ok = reply(await ask(cA, dmAD, D)); // control: without the block this exact request goes through
    expect((await end(cA, ok.round.id)).error).toBeNull();
    expect((await cD.rpc('block_user', { p_other: A.user.id })).error).toBeNull();
    const r = await ask(cA, dmAD, D);
    expect(r.error?.message).toContain('cannot play with this person');
  });

  it('a block counts in an event call too, whoever blocked: asking no longer needs the other person to have opted in', async () => {
    const ok = reply(await ask(cA, eventConv, W)); // control: without the block this exact request goes through
    expect((await end(cA, ok.round.id)).error).toBeNull();
    expect((await cW.rpc('block_user', { p_other: A.user.id })).error).toBeNull();
    expect((await ask(cA, eventConv, W)).error?.message).toContain('cannot play with this person');
    const other = reply(await ask(cA, eventConv, B)).round; // others in the same call are not affected
    expect(other.status).toBe('pending');
    expect((await end(cA, other.id)).error).toBeNull();
  });

  it('a block made while the request waits stops the yes in an event call too', async () => {
    expect((await eventOptIn(A, true)).error).toBeNull();
    expect((await eventOptIn(B, true)).error).toBeNull();
    const ok = reply(await ask(cA, eventConv, B)).round.id; // control: without the block this exact yes goes through
    expect((await accept(cB, ok)).error).toBeNull();
    expect((await end(cB, ok)).error).toBeNull();
    const id = reply(await ask(cA, eventConv, B)).round.id;
    expect((await cB.rpc('block_user', { p_other: A.user.id })).error).toBeNull();
    try {
      expect((await accept(cB, id)).error?.message).toContain('cannot play with this person');
      expect((await end(cA, id)).error).toBeNull(); // the waiting request can still be taken back
    } finally {
      expect((await cB.rpc('unblock_user', { p_other: A.user.id })).error).toBeNull();
    }
  });

  it('the second answer and End sent together: either the numbers are shown and kept, or nothing is', async () => {
    await optIn(cA, dmAB); await optIn(cB, dmAB);
    for (let i = 0; i < 6; i += 1) {
      const id = reply(await ask(cA, dmAB, B)).round.id;
      expect((await accept(cB, id)).error).toBeNull();
      expect((await rate(cA, id, 7)).error).toBeNull();
      const pair = [() => rate(cB, id, 6), () => end(cA, id)];
      if (i % 2) pair.reverse();
      const replies = await Promise.all(pair.map((go) => go()));
      const [answer, ended] = i % 2 ? [replies[1]!, replies[0]!] : [replies[0]!, replies[1]!];
      expect(ended.error).toBeNull();
      const { rounds, checks } = await readAs(cA, id);
      const shown = checks.some((k) => numbersIn(k).length > 0);
      expect(rounds[0]!.status).toBe(shown ? 'ended' : 'cancelled');
      expect(answer.error === null).toBe(shown);
      // All or nothing: both numbers and what follows from them, or none.
      if (shown) expect(checks[0]).toMatchObject({ speaker_rating: 7, listener_rating: 6, verified_understanding: 6, rating_gap: 1 });
      expect(checks[0]!.revealed_at !== null).toBe(shown);
      expect(await sealedCount(id)).toBe(0);
    }
  }, 120_000);

  it('D76: a public point you took a position on needs no sharing, and the other person can read it; a private, replaced or unpositioned one is refused', async () => {
    await optIn(cA, dmAB); await optIn(cB, dmAB);
    const point = async (name: string, visibility: 'public' | 'private', position: 'agree' | 'disagree' | null) => {
      const { data, error } = await supabaseAdmin.from('points').insert({ statement: `P1857 D76 ${name}`, first_validator_id: A.user.id, visibility }).select('id').single();
      if (error || !data) throw error ?? new Error('point insert failed');
      pointIds.push(data.id);
      if (position) expect((await supabaseAdmin.from('point_positions').insert({ point_id: data.id, user_id: A.user.id, position })).error).toBeNull();
      return data.id as string;
    };
    const about = (id: string) => pressed(() => cA.rpc('lg_start_round', { p_conversation_id: dmAB, p_partner_id: B.user.id, p_speaker_rating: null, p_point_id: id }));
    for (const position of ['agree', 'disagree'] as const) {
      const id = await point(position, 'public', position);
      const { round } = reply(await about(id));
      const seen = await cB.rpc('lg_get_round_topic_preview', { p_round_id: round.id });
      expect(seen.data).toMatchObject({ kind: 'point', id, text: `P1857 D76 ${position}` });
      reply(await accept(cB, round.id));
      expect((await end(cA, round.id)).error).toBeNull();
    }
    const replaced = await point('replaced', 'public', 'agree');
    const newer = await point('newer', 'public', null);
    expect((await supabaseAdmin.from('points').update({ superseded_by: newer }).eq('id', replaced)).error).toBeNull();
    for (const [id, says] of [[await point('private', 'private', 'agree'), /not shared/], [replaced, /not shared/], [newer, /set your position/]] as const) {
      const r = await about(id);
      expect(r.error?.code).toBe('42501');
      expect(r.error?.message).toMatch(says);
    }
  }, 60_000);

  it('there is exactly one lg_start_round: three, five and six named arguments all resolve', async () => {
    await optIn(cA, dmAB); await optIn(cB, dmAB);
    const base = { p_conversation_id: dmAB, p_partner_id: B.user.id, p_speaker_rating: null };
    for (const extra of [{}, { p_point_id: null, p_story_id: null }, { p_point_id: null, p_story_id: null, p_canvas_id: null }]) {
      const r = await cA.rpc('lg_start_round', { ...base, ...extra }); // a second version answers PGRST203 here (P1748)
      expect((await end(cA, reply(r).round.id)).error).toBeNull();
    }
  });
});
