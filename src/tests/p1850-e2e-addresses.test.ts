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
/** Not addresses a test mails: the app's own input placeholder, and a third-party address shown in prod data. */
const NOT_MAILED = new Set(['your@email.com']);

// The local part may hold `${...}`; each becomes "1", so generateTestEmail()'s template reads as its output.
const ADDRESS = /[\w.+-]*@[\w-]+(?:\.[\w-]+)*\.[a-z]{2,}\b/gi;

export function unowned(source: string): string[] {
  const flat = source.replace(/\$\{[^{}]*(?:\{[^{}]*\}[^{}]*)*\}/g, '1');
  return (flat.match(ADDRESS) ?? []).filter(
    (a) => !isMadeUpAddress(a) && !NOT_MAILED.has(a) && !OWNED.some((o) => o.test(a)),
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
    'fill(`p488-new-${Date.now()}@gmail.com`)', "fill('alice@test.com')", 'email: `${tag}@gmail.com`',
    "to: 'someone@claritypledge.com'", 'x(`a-${f({ a: 1 })}@person.co`)',
  ])('a planted one is found: %s', (line) => expect(unowned(line)).toHaveLength(1));
  it('the allowed shapes pass', () => {
    expect(unowned('`e2e-test-${timestamp}-${random}@gmail.com` a@example.com `ops+e2e-${tag}-${randomUUID()}@claritypledge.com`')).toEqual([]);
  });
});
