import { assertEquals } from 'https://deno.land/std@0.224.0/assert/mod.ts';
import { base64 } from './gcs.ts';

Deno.test('base64 (review r3): a 200 KB manifest encodes, and matches atob round trip', () => {
  const bytes = new Uint8Array(200_000).map((_, i) => (i * 31) % 256);
  const out = base64(bytes);
  const back = Uint8Array.from(atob(out), (c) => c.charCodeAt(0));
  assertEquals(back.length, bytes.length);
  assertEquals(back, bytes);
  assertEquals(base64(new TextEncoder().encode('hi')), 'aGk=');
});
