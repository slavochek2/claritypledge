// Deno test: run with `deno test --config supabase/functions/deno.json --allow-env supabase/functions/_shared/p1811-hike-rides-email.test.ts`
// @file p1811-hike-rides-email.test.ts
// @description P1811: on a hike whose form asks transport (automatic, no switch), the confirmation's driver, rider and Transport lead lines
// point to the event chat; a preset that does not ask transport gets exactly today's output.
import { assert, assertFalse } from 'https://deno.land/std@0.224.0/assert/mod.ts';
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

Deno.test('a preset that asks transport: the three chat lines and none of the WhatsApp ones', () => {
  for (const hike_registration of ['when_transport', 'all']) {
    const e = { ...hike, hike_registration };
    const r = withHikeBlock(email, e, rider);
    const d = withHikeBlock(email, e, driver);
    for (const out of [r.text, r.html]) {
      assert(out.includes(HIKE_CHAT_NEED_RIDE_LINE));
      assert(out.includes(HIKE_CHAT_ROLE_TRANSPORT_LEAD));
    }
    assert(d.text.includes(HIKE_CHAT_FREE_SEATS_LINE) && d.html.includes(HIKE_CHAT_FREE_SEATS_LINE));
    assert(r.text.includes('event chat') && !r.text.includes('hike chat'));
    for (const out of [r.text, r.html, d.text, d.html]) for (const old of WHATSAPP) assertFalse(out.includes(old));
  }
});

Deno.test('a preset that does not ask transport: the WhatsApp lines, and the chat lines never appear', () => {
  for (const answers of [rider, driver]) {
    for (const hike_registration of ['when', 'optional']) {
      const out = withHikeBlock(email, { ...hike, hike_registration }, answers);
      for (const chatLine of [HIKE_CHAT_NEED_RIDE_LINE, HIKE_CHAT_FREE_SEATS_LINE, HIKE_CHAT_ROLE_TRANSPORT_LEAD]) {
        assertFalse(out.text.includes(chatLine));
        assertFalse(out.html.includes(chatLine));
      }
    }
  }
  // control: that output really carries the WhatsApp lines
  assert(withHikeBlock(email, { ...hike, hike_registration: 'when' }, rider).text.includes(HIKE_ROLE_TRANSPORT_LEAD));
});

Deno.test('not a hike: returned as is', () => {
  const night = { ...base, series_slug: 'clarity-night', hike_registration: 'all' };
  assert(withHikeBlock(email, night, rider) === email);
});
