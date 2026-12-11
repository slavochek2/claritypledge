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
