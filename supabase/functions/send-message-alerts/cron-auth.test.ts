import { assertEquals } from 'https://deno.land/std@0.224.0/assert/mod.ts';
import { cronUnauthorized } from './cron-auth.ts';

const req = (h: Record<string, string>) => new Request('https://x.invalid/', { headers: h });

Deno.test('cron auth: either header with the secret passes; anything else is 401', async () => {
  assertEquals(cronUnauthorized(req({ 'x-cron-secret': 's3' }), 's3'), null);
  assertEquals(cronUnauthorized(req({ Authorization: 'Bearer s3' }), 's3'), null);
  assertEquals(cronUnauthorized(req({ 'x-cron-secret': 'no' }), 's3')?.status, 401);
  assertEquals(cronUnauthorized(req({}), 's3')?.status, 401);
  const empty = cronUnauthorized(req({ 'x-cron-secret': '' }), '');
  assertEquals(empty?.status, 401, 'an unset secret never authorizes');
  assertEquals(await empty?.json(), { error: 'Unauthorized' });
});

Deno.test('cron auth: a near miss in either header is 401', () => {
  const secret = `k${crypto.randomUUID()}${crypto.randomUUID()}`; // made up for this run
  for (const h of [
    { 'x-cron-secret': secret.slice(0, -1) },
    { 'x-cron-secret': `${secret}x` },
    { 'x-cron-secret': `Bearer ${secret}` },
    { Authorization: secret },
    { Authorization: `bearer ${secret}` },
    { Authorization: `Bearer ${secret}x` },
    { Authorization: 'Bearer ' },
  ] as Record<string, string>[]) {
    assertEquals(cronUnauthorized(req(h), secret)?.status, 401, JSON.stringify(h));
  }
  // The scheduler's shape: a gateway token in Authorization, the secret in x-cron-secret.
  assertEquals(cronUnauthorized(req({ Authorization: 'Bearer some.gateway.token', 'x-cron-secret': secret }), secret), null);
  assertEquals(cronUnauthorized(req({ Authorization: 'Bearer ' }), '')?.status, 401, 'an unset secret never authorizes');
});
