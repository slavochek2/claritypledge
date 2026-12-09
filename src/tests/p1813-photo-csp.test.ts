/** P1813: signed photo links (thumbnails, full images, local previews) pass prod's CSP; the dev server sends none, so check vercel.json. */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

function sources(directive: string): string[] {
  const vercel = JSON.parse(readFileSync(resolve(process.cwd(), 'vercel.json'), 'utf8')) as { headers: { headers: { key: string; value: string }[] }[] };
  const csp = vercel.headers.flatMap((h) => h.headers).find((h) => h.key === 'Content-Security-Policy')!.value;
  return (csp.split(';').map((d) => d.trim()).find((d) => d.startsWith(`${directive} `)) ?? '').split(/\s+/).slice(1);
}

describe('P1813 photo CSP', () => {
  it('img-src allows the storage host and blob: previews', () => {
    expect(sources('img-src')).toEqual(expect.arrayContaining(['https://storage.googleapis.com', 'blob:']));
  });
  it('connect-src allows the storage host for the PUT uploads', () => {
    expect(sources('connect-src')).toContain('https://storage.googleapis.com');
  });
  it('control: an arbitrary host is not allowed', () => {
    expect(sources('img-src')).not.toContain('https://example.com');
  });
});
