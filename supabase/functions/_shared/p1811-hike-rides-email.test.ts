// Deno test: run with `deno test --config supabase/functions/deno.json --allow-env supabase/functions/_shared/p1811-hike-rides-email.test.ts`
// @file p1811-hike-rides-email.test.ts
// @description P1811: on a hike whose rides are arranged in the hike chat, the confirmation's driver, rider and Transport lead lines
// point to the hike chat; with the switch off, or a preset that does not ask transport, the output is exactly today's.
import { assert, assertEquals, assertFalse } from 'https://deno.land/std@0.224.0/assert/mod.ts';
import type { EventRow } from './email-helpers.ts';
import {
  HIKE_CHAT_FREE_SEATS_LINE,
  HIKE_CHAT_NEED_RIDE_LINE,
  HIKE_CHAT_ROLE_TRANSPORT_LEAD,
  HIKE_NEED_RIDE_LINE,
  HIKE_ROLE_TRANSPORT_LEAD,
  HIKE_WHATSAPP_FREE_SEATS_LINE,
} from './hike-copy.ts';
import { withHikeBlock } from './series-email-block.ts';

const base: EventRow = { id: 'e', title: 'Clarity Hike: Trail', datetime: '2026-11-30T03:00:00+00:00', duration_minutes: 240, timezone: 'Asia/Bangkok', location: 'L', description: null, slug: 'trail', host_id: 'h', preparation_enabled: false };
const hike = { ...base, series_slug: 'social-hike' };
const email = { subject: 'S', html: '<table><tr><td>body</td></tr><!-- Footer --><tr><td>foot</td></tr></table>', text: 'body' };
const WHATSAPP = [HIKE_NEED_RIDE_LINE, HIKE_WHATSAPP_FREE_SEATS_LINE, HIKE_ROLE_TRANSPORT_LEAD];

const rider = { transport: 'need_ride', free_seats: null, help: 'transport_lead' };
const driver = { transport: 'car', free_seats: 2, help: null };

Deno.test('switch on with a preset that asks transport: the three chat lines and none of the WhatsApp ones', () => {
  for (const hike_registration of ['when_transport', 'all']) {
    const e = { ...hike, rides_in_chat: true, hike_registration };
    const r = withHikeBlock(email, e, rider);
    const d = withHikeBlock(email, e, driver);
    for (const out of [r.text, r.html]) {
      assert(out.includes(HIKE_CHAT_NEED_RIDE_LINE));
      assert(out.includes(HIKE_CHAT_ROLE_TRANSPORT_LEAD));
    }
    assert(d.text.includes(HIKE_CHAT_FREE_SEATS_LINE) && d.html.includes(HIKE_CHAT_FREE_SEATS_LINE));
    for (const out of [r.text, r.html, d.text, d.html]) for (const old of WHATSAPP) assertFalse(out.includes(old));
  }
});

Deno.test('switch off, or on with a preset that does not ask transport: exactly today\'s output', () => {
  for (const answers of [rider, driver]) {
    const today = withHikeBlock(email, hike, answers);
    assertEquals(withHikeBlock(email, { ...hike, rides_in_chat: false, hike_registration: 'all' }, answers), today);
    assertEquals(withHikeBlock(email, { ...hike, rides_in_chat: null, hike_registration: 'all' }, answers), today);
    for (const hike_registration of ['when', 'optional']) {
      assertEquals(withHikeBlock(email, { ...hike, rides_in_chat: true, hike_registration }, answers), today);
    }
  }
  // control: today's output really carries the WhatsApp lines
  assert(withHikeBlock(email, hike, rider).text.includes(HIKE_ROLE_TRANSPORT_LEAD));
});

Deno.test('switch on, not a hike: returned as is', () => {
  const night = { ...base, series_slug: 'clarity-night', rides_in_chat: true, hike_registration: 'all' };
  assert(withHikeBlock(email, night, rider) === email);
});
