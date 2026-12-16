import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { isMadeUpAddress } from '../../supabase/functions/_shared/made-up-address';

/**
 * P1850: no file under e2e/ names an address at a real domain, unless we own it. Stricter than asking
 * which ones reach a form or a function: an address that is only stored today can be mailed tomorrow.
 * It reads text, so an address assembled from pieces ('a' + '@' + domain) is not seen.
 */
const OWNED = [/^e2e-agent@claritypledge\.com$/, /^ops\+e2e-[\w-]+@claritypledge\.com$/];
/** The app's own input placeholder, where a test or a comment names it as one. Typed into a form it counts. */
const PLACEHOLDER = /(?:getByPlaceholder\(|placeholder=|placeholder )['"`]your@email\.com['"`]/g;

/** generateTestEmail()'s own template: both values are digits there, which the sender refuses. */
const SUITE_TEMPLATE = '`e2e-test-${timestamp}-${random}@gmail.com`';

// A local part may hold `${...}`; each becomes "x", so no other template passes as the digits-only suite address.
const ADDRESS = /[\w.+-]*@[\w-]+(?:\.[\w-]+)*\.[a-z]{2,}\b/gi;

export function unowned(source: string): string[] {
  const flat = source.replaceAll(SUITE_TEMPLATE, '').replace(PLACEHOLDER, '').replace(/\$\{[^{}]*(?:\{[^{}]*\}[^{}]*)*\}/g, 'x');
  return (flat.match(ADDRESS) ?? []).filter(
    (a) => !isMadeUpAddress(a.startsWith('@') ? `x${a}` : a) && !OWNED.some((o) => o.test(a)),
  );
}

const files = readdirSync('e2e', { recursive: true, encoding: 'utf8' }).filter((f) => /\.(ts|tsx|mjs|js)$/.test(f));

describe('P1850: addresses in the browser tests', () => {
  it('reads the whole suite, helpers included', () => {
    expect(files.length).toBeGreaterThan(100);
    expect(files).toContain(join('helpers', 'test-user.ts'));
  });
  it('every address is refused by the sender or ours', () => {
    const found = files.flatMap((f) => unowned(readFileSync(join('e2e', f), 'utf8')).map((a) => `${f}: ${a}`));
    expect(found).toEqual([]);
  });
  it.each([
    'fill(`p488-new-${Date.now()}@gmail.com`)', "fill('alice@test.com')", 'email: `${tag}@gmail.com`', "fill('your@email.com')", 'to(`e2e-test-${slug}-${Date.now()}@gmail.com`)',
    "to: 'someone@claritypledge.com'", 'x(`a-${f({ a: 1 })}@person.co`)',
  ])('a planted one is found: %s', (line) => expect(unowned(line)).toHaveLength(1));
  it('the allowed shapes pass', () => {
    expect(unowned('`e2e-test-${timestamp}-${random}@gmail.com` a@example.com `ops+e2e-${tag}-${randomUUID()}@claritypledge.com`')).toEqual([]);
  });
});
