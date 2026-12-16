// P1850: addresses nobody owns. `sendEmail` refuses them, so a browser test can never bounce on the
// live sending domain. No off switch, in any environment.

/**
 * The browser suite's own address. A copy of E2E_EMAIL in e2e/helpers/e2e-namespace.ts (functions
 * cannot import from e2e/); src/tests/p1850-made-up-address.test.ts fails when the two differ.
 */
export const E2E_EMAIL = /^e2e-test-\d+-\d+@gmail\.com$/;

// RFC 2606 and RFC 6761.
const RESERVED_DOMAINS = ['example.com', 'example.net', 'example.org'];
const RESERVED_TLDS = ['test', 'example', 'invalid', 'localhost'];

function isMadeUp(address: string): boolean {
  const clean = address.toLowerCase().replace(/\.+$/, '');
  const domain = clean.slice(clean.lastIndexOf('@') + 1);
  if (RESERVED_DOMAINS.some((d) => domain === d || domain.endsWith(`.${d}`))) return true;
  if (RESERVED_TLDS.includes(domain.slice(domain.lastIndexOf('.') + 1))) return true;
  return E2E_EMAIL.test(clean);
}

/**
 * The provider accepts `Name <a@b>` and several addresses in one field, so each one is judged. The send is
 * refused only when all are made up: one real person in the field is never left out.
 */
export function isMadeUpAddress(recipient: string): boolean {
  const addresses = recipient.match(/[^\s<>,;]+@[^\s<>,;]+/g) ?? [];
  return addresses.length > 0 && addresses.every(isMadeUp);
}
