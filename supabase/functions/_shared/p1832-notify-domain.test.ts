// Deno test, no network: run with
//   deno test --config supabase/functions/deno.json -A supabase/functions/_shared/p1832-*.test.ts
//
// P1832. The notify sending domain is optional by design (P1815 Resolved Decision 9): unset or empty
// means today's domain. The reads were rewritten so the deploy guard sees their real default; these
// cases pin that the domain picked is exactly what it was before, for unset, empty and set.
// cancelDomainFor receives the provider id with its angle brackets already stripped
// (cancelScheduledEmail in email-helpers.ts), so the ids below are bare.
import { assertEquals } from 'https://deno.land/std@0.224.0/assert/mod.ts';
import { cancelDomainFor, domainForClass } from './email-stop-link.ts';

const KEY = 'MAILGUN_DOMAIN_NOTIFY';
const TODAY = 'mg.p1832.example.com';
const NOTIFY = 'notify.p1832.example.com';

/** Runs `fn` with the notify secret unset (undefined), empty, or set, then restores what was there. */
function withNotify(value: string | undefined, fn: () => void) {
  const before = Deno.env.get(KEY);
  if (value === undefined) Deno.env.delete(KEY);
  else Deno.env.set(KEY, value);
  try {
    fn();
  } finally {
    if (before === undefined) Deno.env.delete(KEY);
    else Deno.env.set(KEY, before);
  }
}

Deno.test('domainForClass: a notification sends from today\'s domain when the notify secret is unset', () => {
  withNotify(undefined, () => assertEquals(domainForClass('notification', TODAY), TODAY));
});

Deno.test('domainForClass: an empty notify secret counts as unset, never as the domain', () => {
  withNotify('', () => assertEquals(domainForClass('notification', TODAY), TODAY));
});

Deno.test('domainForClass: a set notify secret is the notification domain', () => {
  withNotify(NOTIFY, () => assertEquals(domainForClass('notification', TODAY), NOTIFY));
});

Deno.test('domainForClass: service and newsletter mail always use today\'s domain, even with the notify secret set', () => {
  withNotify(NOTIFY, () => {
    assertEquals(domainForClass('service', TODAY), TODAY);
    assertEquals(domainForClass('newsletter', TODAY), TODAY);
  });
});

Deno.test('cancelDomainFor: with the notify secret unset, every id cancels on today\'s domain', () => {
  withNotify(undefined, () => {
    assertEquals(cancelDomainFor(`a@${TODAY}`, TODAY), TODAY);
    assertEquals(cancelDomainFor(`a@${NOTIFY}`, TODAY), TODAY);
    assertEquals(cancelDomainFor('no-at-sign', TODAY), TODAY);
  });
});

Deno.test('cancelDomainFor: an empty notify secret is not a configured domain', () => {
  withNotify('', () => {
    assertEquals(cancelDomainFor(`a@${NOTIFY}`, TODAY), TODAY);
    assertEquals(cancelDomainFor('a@', TODAY), TODAY);
  });
});

Deno.test('cancelDomainFor: with the notify secret set, an id from either domain cancels on its own domain', () => {
  withNotify(NOTIFY, () => {
    assertEquals(cancelDomainFor(`a@${NOTIFY}`, TODAY), NOTIFY);
    assertEquals(cancelDomainFor(`a@${TODAY}`, TODAY), TODAY);
    assertEquals(cancelDomainFor('a@elsewhere.example.com', TODAY), TODAY);
  });
});
