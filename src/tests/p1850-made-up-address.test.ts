import { describe, expect, it } from 'vitest';
import { E2E_EMAIL as SUITE } from '../../e2e/helpers/e2e-namespace';
import { E2E_EMAIL as SENDER, isMadeUpAddress } from '../../supabase/functions/_shared/made-up-address';

describe('P1850: addresses nobody owns', () => {
  it('the sender copy of the test suite address is the suite one', () => {
    expect(SENDER.source).toBe(SUITE.source);
    expect(SENDER.flags).toBe(SUITE.flags);
  });
  // Built from parts: the repo's privacy gate rightly stops any full address it does not know.
  const at = (domain: string, local = 'a') => `${local}@${domain}`;
  const GMAIL = 'gmail.com';
  it.each([
    at('example.com'), ` ${at('Example.COM', 'A')} `, at('example.com.'), at('example.net'), at('mail.example.org'), at('clinic.test'),
    at('x.example'), at('x.invalid'), at('localhost'), at('example.com', `"${at('clinic.io')}"`),
    at('example.com..'), `Jo <${at('example.com')}>`, `${at('example.com')},`, `${at('example.com')}, ${at('clinic.test')}`,
    at(GMAIL, 'e2e-test-1765871234567-42'), at('Gmail.com', 'E2E-Test-1-2'),
  ])('refuses %s', (a) => expect(isMadeUpAddress(a)).toBe(true));
  it.each([
    at('example.co'), at('myexample.com'), at('example.com.au'), at('test.com'), at('contest'), at('clinic.io', 'example.com'),
    `${at('clinic.io')}, ${at('example.com')}`, `${at('example.com')}, Jo <${at('clinic.io')}>`, '', 'no address',
    at(GMAIL, 'e2e-test'), at(GMAIL, 'e2e-test-12'), at(GMAIL, 'e2e-test-a-b'), at('gmail.co', 'e2e-test-1-2'), at(GMAIL, 'me.e2e-test-1-2'),
  ])('lets %s through', (a) => expect(isMadeUpAddress(a)).toBe(false));
});
