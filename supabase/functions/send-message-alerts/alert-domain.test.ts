import { assertEquals } from 'https://deno.land/std@0.224.0/assert/mod.ts';
import { alertDomainMissing } from './alert-domain.ts';

const KEY = 'MAILGUN_DOMAIN_NOTIFY';

/** Runs fn with the secret set to value (undefined = unset), then restores the previous state. */
function withNotify(value: string | undefined, fn: () => void): void {
  const prev = Deno.env.get(KEY);
  try {
    if (value === undefined) Deno.env.delete(KEY);
    else Deno.env.set(KEY, value);
    fn();
  } finally {
    if (prev === undefined) Deno.env.delete(KEY);
    else Deno.env.set(KEY, prev);
  }
}

Deno.test('alert domain (P1834): on production, unset or empty skips the pass; set goes ahead', () => {
  withNotify(undefined, () => assertEquals(alertDomainMissing(true), true, 'unset skips'));
  withNotify('', () => assertEquals(alertDomainMissing(true), true, 'empty skips'));
  withNotify('notify.example.test', () => assertEquals(alertDomainMissing(true), false, 'set goes ahead'));
});

Deno.test('alert domain (P1834): outside production the domain never stops the pass', () => {
  withNotify(undefined, () => assertEquals(alertDomainMissing(false), false));
  withNotify('', () => assertEquals(alertDomainMissing(false), false));
  withNotify('notify.example.test', () => assertEquals(alertDomainMissing(false), false));
});
