import { assertEquals } from 'https://deno.land/std@0.224.0/assert/mod.ts';
import { mapSendResult } from './message-alert-send.ts';

const STOPPED = Symbol('stopped');
const UNKNOWN = Symbol('stop-unknown');
const map = (r: unknown) => mapSendResult(r, { stopped: STOPPED, stopUnknown: UNKNOWN });

Deno.test('null or undefined from the provider is unknown, never retried', () => {
  assertEquals(map(null), { outcome: 'unknown', error: 'provider did not confirm the send' });
  assertEquals(map(undefined), { outcome: 'unknown', error: 'provider did not confirm the send' });
});

Deno.test('stop sentinels and ids map as before', () => {
  assertEquals(map(STOPPED), { outcome: 'stopped' });
  assertEquals(map(UNKNOWN), { outcome: 'rejected', error: 'stop state unknown' });
  assertEquals(map('<id@mg>'), { outcome: 'sent', providerId: '<id@mg>' });
  assertEquals(map(42), { outcome: 'rejected', error: 'unexpected send result' });
});
