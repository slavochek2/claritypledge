// Deno test: deno test --config supabase/functions/deno.json supabase/functions/_shared/ghost-newsletter.test.ts
import { assert, assertEquals } from 'https://deno.land/std@0.224.0/assert/mod.ts';
import { getNewsletterStatus, ghostAdminToken, isFilterSafeEmail, setNewsletterSubscribed } from './ghost-newsletter.ts';

const KEY = 'abc123:' + '0f'.repeat(32);

function fakeGhost(members: { id: string; email: string; newsletters: { id: string }[] }[], noDefaults = false) {
  const calls: { method: string; url: string; body?: string }[] = [];
  const fetchFn = (async (url: string, init: RequestInit = {}) => {
    calls.push({ method: init.method ?? 'GET', url, body: init.body as string | undefined });
    const u = new URL(url);
    if (u.pathname.endsWith('/members/') ) {
      const want = /email:'(.*)'/.exec(u.searchParams.get('filter') ?? '')?.[1];
      return new Response(JSON.stringify({ members: members.filter((m) => m.email.toLowerCase() === want) }));
    }
    if (u.pathname.endsWith('/newsletters/')) {
      const defaults = u.searchParams.get('filter') === 'status:active+subscribe_on_signup:true+visibility:members';
      return new Response(JSON.stringify({ newsletters: defaults && !noDefaults ? [{ id: 'n1' }, { id: 'n2' }] : [] }));
    }
    const put = /\/members\/([^/]+)\/$/.exec(u.pathname);
    if (put && init.method === 'PUT') {
      const nl = JSON.parse(init.body as string).members[0].newsletters;
      return new Response(JSON.stringify({ members: [{ id: put[1], email: 'x', newsletters: nl }] }));
    }
    return new Response('nope', { status: 404 });
  }) as typeof fetch;
  return { calls, cfg: { adminUrl: 'https://ghost.test', adminKey: KEY, fetchFn } };
}

Deno.test('token is HS256 with kid and /admin/ audience', async () => {
  const t = await ghostAdminToken(KEY, 1_000_000);
  const [h, p] = t.split('.').slice(0, 2).map((s) => JSON.parse(atob(s.replace(/-/g, '+').replace(/_/g, '/'))));
  assertEquals(h, { alg: 'HS256', typ: 'JWT', kid: 'abc123' });
  assertEquals(p.aud, '/admin/');
  assertEquals(p.exp - p.iat, 300);
});

Deno.test('not a member → member:false, and set never writes', async () => {
  const g = fakeGhost([]);
  assertEquals(await getNewsletterStatus(g.cfg, 'member@example.com'), { member: false });
  assertEquals(await setNewsletterSubscribed(g.cfg, 'member@example.com', true), { member: false });
  assert(g.calls.every((c) => c.method === 'GET'));
});

Deno.test('member status reads newsletters; email matched case-insensitively', async () => {
  const g = fakeGhost([{ id: 'm1', email: 'member@example.com', newsletters: [{ id: 'n1' }] }]);
  assertEquals(await getNewsletterStatus(g.cfg, 'MEMBER@example.com'), { member: true, subscribed: true });
});

Deno.test('unsubscribe empties newsletters on that member only; subscribe adds only the default free newsletters', async () => {
  const g = fakeGhost([{ id: 'm1', email: 'member@example.com', newsletters: [{ id: 'n1' }] }]);
  assertEquals(await setNewsletterSubscribed(g.cfg, 'member@example.com', false), { member: true, subscribed: false });
  const put = g.calls.find((c) => c.method === 'PUT')!;
  assert(put.url.endsWith('/members/m1/'));
  assertEquals(JSON.parse(put.body!), { members: [{ newsletters: [] }] });
  assertEquals(await setNewsletterSubscribed(g.cfg, 'member@example.com', true), { member: true, subscribed: true });
  assertEquals(JSON.parse(g.calls.filter((c) => c.method === 'PUT')[1].body!), { members: [{ newsletters: [{ id: 'n1' }, { id: 'n2' }] }] });
});

Deno.test('an email that could break the filter is never sent to Ghost', async () => {
  assertEquals(isFilterSafeEmail("x'+email:-null@example.com"), false);
  const g = fakeGhost([]);
  assertEquals(await getNewsletterStatus(g.cfg, "x',id:-null@example.com"), { member: false });
  assertEquals(g.calls.length, 0);
});

Deno.test('subscribing when Ghost has no default newsletter throws instead of silently staying off', async () => {
  const g = fakeGhost([{ id: 'm1', email: 'member@example.com', newsletters: [] }], true);
  let threw = false;
  try { await setNewsletterSubscribed(g.cfg, 'member@example.com', true); } catch { threw = true; }
  assert(threw);
  assert(g.calls.every((c) => c.method === 'GET'));
});

Deno.test('a pasted key with a trailing newline still signs', async () => {
  const t = await ghostAdminToken(KEY + '\n', 0);
  assertEquals(t.split('.').length, 3);
});
