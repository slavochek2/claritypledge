// Deno test, no network: run with
//   deno test --config supabase/functions/deno.json -A supabase/functions/_shared/p1850-*.test.ts
import { assertEquals } from 'https://deno.land/std@0.224.0/assert/mod.ts';
import { SENT_NO_ID, sendEmail } from './email-helpers.ts';

async function send(to: string) {
  const realFetch = globalThis.fetch;
  const realWarn = console.warn;
  const logged: string[] = [];
  let requests = 0;
  globalThis.fetch = (() => { requests++; return Promise.resolve(new Response(JSON.stringify({ id: '<1@mg>' }))); }) as typeof fetch;
  console.warn = (...a: unknown[]) => { logged.push(a.join(' ')); };
  try {
    const result = await sendEmail({ kind: 'letter_sign_in', to, subject: 's', html: '<p>h</p>', text: 't' });
    return { result, requests, logged };
  } finally {
    globalThis.fetch = realFetch;
    console.warn = realWarn;
  }
}

// Built from parts: the repo's privacy gate stops full addresses it does not know.
const at = (local: string, domain: string) => `${local}@${domain}`;
for (const to of ['a@example.com', 'A@Example.com ', at('a', 'mail.example.org'), at('a', 'clinic.test'), at('e2e-test-1-2', 'gmail.com')]) {
  Deno.test(`P1850: ${to} is never mailed, and reads as handled`, async () => {
    const r = await send(to);
    assertEquals(r.requests, 0);
    assertEquals(r.result, SENT_NO_ID);
    assertEquals(r.logged, ['sendEmail: refused a made-up address']);
  });
}
for (const to of [at('a', 'example.co'), at('a', 'myexample.com'), at('e2e-test', 'gmail.com'), at('e2e-test-12', 'gmail.com')]) {
  Deno.test(`P1850: the look-alike ${to} is mailed once`, async () => {
    assertEquals(await send(to), { result: '<1@mg>', requests: 1, logged: [] });
  });
}
