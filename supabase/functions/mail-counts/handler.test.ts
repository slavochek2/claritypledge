// Deno test, no network: run with
//   deno test --config supabase/functions/deno.json -A supabase/functions/mail-counts
import { assert, assertEquals } from 'https://deno.land/std@0.224.0/assert/mod.ts';
import { handleMailCounts, type MailCountsDeps } from './handler.ts';

const SECRET = 's'.repeat(64);
const NOW = Date.parse('2026-12-16T07:00:00Z');
const D = 'mg.claritypledge.com';
const metrics = (over: Record<string, unknown> = {}) => ({
  aggregates: { metrics: { accepted_count: 10, delivered_count: 9, permanent_failed_count: 1, temporary_failed_count: 5, complained_count: 0, ...over } },
});
const EVENTS = [
  ...Array(5).fill({ event: 'failed', severity: 'temporary', recipient: 'late@fixture.claritypledge.com' }),
  { event: 'delivered', recipient: 'Late@fixture.claritypledge.com' },
  { event: 'failed', severity: 'permanent', recipient: 'gone@fixture.claritypledge.com' },
  { event: 'failed', severity: 'temporary', recipient: 'waiting@fixture.claritypledge.com' },
];

type Answer = (url: URL, init: RequestInit) => Response | Promise<Response>;
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
/** Links to an empty page, as the provider does after the last item. */
const paged = (url: URL, items: unknown[]) =>
  json(url.searchParams.has('page') ? { items: [] } : { items, paging: { next: `${url.href}${url.search ? '&' : '?'}page=2` } });
const healthy: Answer = (url) => {
  if (url.pathname === '/v1/analytics/metrics') return json(metrics());
  if (url.pathname.endsWith('/events')) return paged(url, EVENTS);
  if (url.pathname.startsWith('/v3/domains/')) {
    return json({ sending_dns_records: [{ record_type: 'TXT', valid: 'valid' }, { record_type: 'CNAME', valid: 'unknown' }, { record_type: 'PTR', valid: 'invalid' }] });
  }
  return paged(url, [
    { address: 'a@fixture.claritypledge.com', created_at: new Date(NOW - 3_600_000).toUTCString() },
    { address: 'b@fixture.claritypledge.com', created_at: new Date(NOW - 30 * 86_400_000).toUTCString() },
  ]);
};

async function call(answer: Answer = healthy, over: Partial<MailCountsDeps> = {}, headers: Record<string, string> = { 'x-mail-counts-secret': SECRET }) {
  const urls: URL[] = [];
  const res = await handleMailCounts(new Request('http://x/mail-counts', { method: 'POST', headers }), {
    secret: SECRET, apiKey: 'key-private', apiHost: 'https://api.provider.co', domains: [D], now: () => NOW,
    fetch: ((input: string, init: RequestInit) => {
      const url = new URL(input);
      urls.push(url);
      return Promise.resolve(answer(url, init));
    }) as typeof fetch,
    ...over,
  });
  const text = await res.text();
  return { status: res.status, text, body: JSON.parse(text), urls };
}

const COUNTS = ['accepted', 'delivered', 'permanent_failed', 'temporary_failed', 'complained'];

Deno.test('P1850: the reply is the fixed list of numbers per domain, and holds no address', async () => {
  const r = await call(healthy, { domains: [D, 'notify.claritypledge.com'] });
  assertEquals(r.status, 200);
  assertEquals(r.body.domains.map((d: { domain: string }) => d.domain), [D, 'notify.claritypledge.com']);
  for (const d of r.body.domains) {
    assertEquals(Object.keys(d).sort(), ['domain', 'invalid_dns', 'last_24h', 'last_7d', 'new_suppressions_7d']);
    assertEquals(Object.keys(d.last_24h).sort(), [...COUNTS, 'not_reached', 'waiting'].sort());
    assertEquals(Object.keys(d.last_7d).sort(), [...COUNTS].sort());
    assertEquals(d.new_suppressions_7d, { bounces: 1, unsubscribes: 1, complaints: 1 });
    assertEquals(d.invalid_dns, { TXT: 0, CNAME: 1, MX: 0, other: 1 });
    for (const g of [d.last_24h, d.last_7d]) for (const v of Object.values(g)) assertEquals(typeof v, 'number');
  }
  assert(!r.text.includes('@'));
  assert(!r.text.includes('key-private'));
});

Deno.test('P1850: people, not events: deferred five times then delivered is nobody', async () => {
  const { body } = await call();
  assertEquals(body.domains[0].last_24h.not_reached, 1);
  assertEquals(body.domains[0].last_24h.waiting, 1);
});

Deno.test('P1850: no secret, a wrong one, an unset and a short configured one are refused before any provider request', async () => {
  for (const [over, headers] of [
    [{}, {}],
    [{}, { 'x-mail-counts-secret': 'wrong' }],
    [{ secret: '' }, { 'x-mail-counts-secret': '' }],
    [{ secret: '' }, {}],
    [{ secret: 'a'.repeat(42) }, { 'x-mail-counts-secret': 'a'.repeat(42) }],
  ] as [Partial<MailCountsDeps>, Record<string, string>][]) {
    const r = await call(healthy, over, headers);
    assertEquals(r.status, 401);
    assertEquals(r.body, { error: 'unauthorized' });
    assertEquals(r.urls.length, 0);
  }
});

const errorOf = async (answer: Answer, over: Partial<MailCountsDeps> = {}) => (await call(answer, over)).body.domains[0];

Deno.test('P1850: a provider error is a fixed code, without the provider text', async () => {
  assertEquals(await errorOf(() => new Response('who@fixture.claritypledge.com is blocked', { status: 403 })), { domain: D, error: 'provider_http' });
  assertEquals(await errorOf(() => { throw new TypeError('connect who@fixture.claritypledge.com'); }), { domain: D, error: 'provider_network' });
});

Deno.test('P1850: a provider that hangs is a timeout', async () => {
  const hang: Answer = (_url, init) => new Promise((_, reject) => init.signal!.addEventListener('abort', () => reject(init.signal!.reason)));
  assertEquals(await errorOf(hang, { timeoutMs: 20 }), { domain: D, error: 'provider_timeout' });
});

Deno.test('P1850: a missing number in a 200 reply is an error, never zero', async () => {
  for (const bad of [
    (u: URL) => (u.pathname === '/v1/analytics/metrics' ? json(metrics({ complained_count: undefined })) : null),
    (u: URL) => (u.pathname === '/v1/analytics/metrics' ? json({ items: [] }) : null),
    (u: URL) => (u.pathname.endsWith('/events') ? json({}) : null),
    (u: URL) => (u.pathname.endsWith('/bounces') ? json({ items: [{ address: 'a@fixture.claritypledge.com' }] }) : null),
    (u: URL) => (u.pathname.startsWith('/v3/domains/') ? json({}) : null),
    (u: URL) => (u.pathname.startsWith('/v3/domains/') ? json({ sending_dns_records: [] }) : null),
    (u: URL) => (u.pathname.endsWith('/events') ? json({ items: EVENTS }) : null),
  ]) {
    assertEquals(await errorOf((u, i) => bad(u) ?? healthy(u, i)), { domain: D, error: 'provider_missing_number' });
  }
});

Deno.test('P1850: more than 20 pages is an error, and the key never follows a link to another host', async () => {
  let pages = 0;
  const hosts = new Set<string>();
  const endless: Answer = (u, i) => {
    hosts.add(u.host);
    if (!u.pathname.endsWith('/events')) return healthy(u, i);
    pages++;
    return json({ items: Array(300).fill(EVENTS[1]), paging: { next: `https://elsewhere.co/v3/${D}/events?page=${pages}` } });
  };
  assertEquals(await errorOf(endless), { domain: D, error: 'provider_page_cap' });
  assertEquals(pages, 21);
  assertEquals([...hosts], ['api.provider.co']);
});

Deno.test('P1850: a short page with a next link is not the last page', async () => {
  const pages = [[{ event: 'failed', severity: 'permanent', recipient: 'x@fixture.claritypledge.com' }], [{ event: 'delivered', recipient: 'x@fixture.claritypledge.com' }], []];
  const { body } = await call((u, i) => {
    if (!u.pathname.endsWith('/events')) return healthy(u, i);
    const n = Number(u.searchParams.get('page') ?? 0);
    return json({ items: pages[n], paging: { next: `${u.origin}${u.pathname}?page=${n + 1}` } });
  });
  assertEquals(body.domains[0].last_24h.not_reached, 0);
});

Deno.test('P1850: once one read fails, that domain is not read further', async () => {
  let bouncePages = 0;
  const answer: Answer = async (u, i) => {
    if (u.pathname.endsWith('/events')) return json({}, 500);
    if (!u.pathname.endsWith('/bounces')) return healthy(u, i);
    bouncePages++;
    await new Promise((r) => setTimeout(r, 5));
    i.signal!.throwIfAborted();
    return json({ items: [{ created_at: new Date(NOW).toUTCString() }], paging: { next: u.href } });
  };
  assertEquals(await errorOf(answer), { domain: D, error: 'provider_http' });
  await new Promise((r) => setTimeout(r, 60));
  assertEquals(bouncePages, 1);
});

Deno.test('P1850: the whole reply has its own time limit', async () => {
  const slow: Answer = (_url, init) => new Promise((_, reject) => init.signal!.addEventListener('abort', () => reject(init.signal!.reason)));
  assertEquals(await errorOf(slow, { totalTimeoutMs: 20 }), { domain: D, error: 'provider_timeout' });
});

Deno.test('P1850: one unreadable domain does not hide the other', async () => {
  const r = await call((u, i) => (u.pathname.includes('notify.') ? json({}, 500) : healthy(u, i)), { domains: [D, 'notify.claritypledge.com'] });
  assertEquals(r.body.domains[0].last_7d.accepted, 10);
  assertEquals(r.body.domains[1], { domain: 'notify.claritypledge.com', error: 'provider_http' });
});

Deno.test('an opt-out from campaigns is not a block on service mail; one from everything, a service mail or an unknown kind is', async () => {
  const recent = new Date(NOW - 3_600_000).toUTCString();
  const lists: Record<string, unknown[]> = {
    unsubscribes: [
      { address: 'a@fixture.claritypledge.com', tags: ['event_invitation'], created_at: recent },
      { address: 'b@fixture.claritypledge.com', tags: ['*'], created_at: recent },
      { address: 'c@fixture.claritypledge.com', tags: [], created_at: recent },
      { address: 'e@fixture.claritypledge.com', tags: ['letter_invitation'], created_at: recent },
      { address: 'f@fixture.claritypledge.com', tags: ['event_invitation', 'agreement_sign_in'], created_at: recent },
      { address: 'g@fixture.claritypledge.com', tags: ['a_kind_nobody_registered'], created_at: recent },
    ],
    bounces: [{ address: 'd@fixture.claritypledge.com', tags: ['event_invitation'], created_at: recent }],
  };
  const r = await call((url, init) => {
    const kind = url.pathname.split('/').pop() ?? '';
    return kind in lists ? paged(url, lists[kind]) : healthy(url, init);
  });
  assertEquals(r.body.domains[0].new_suppressions_7d.unsubscribes, 5);
  assertEquals(r.body.domains[0].new_suppressions_7d.bounces, 1);
});
