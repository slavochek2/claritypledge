import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const D = 'mg.claritypledge.com';
let dir: string;
beforeAll(() => { dir = mkdtempSync(join(tmpdir(), 'p1815-mh-')); });
afterAll(() => { rmSync(dir, { recursive: true, force: true }); });

type Counts = Record<string, number>;
type Opts = {
  d24?: Counts; d7?: Counts;
  bounces?: number; unsubs?: number; complaints?: number;
  dnsValid?: boolean; dmarc?: boolean;
  /** Domains listed after the first, as mail-counts returns them. */
  others?: unknown[];
};
const m = (o: Counts = {}) => ({ accepted: 0, delivered: 0, permanent_failed: 0, temporary_failed: 0, complained: 0, ...o });
const row = (o: Opts = {}) => ({
  domain: D,
  last_24h: { ...m({ accepted: 12, delivered: 12 }), not_reached: 0, waiting: 0, ...o.d24 },
  last_7d: m(o.d7 ?? { accepted: 80, delivered: 80 }),
  new_suppressions_7d: { bounces: o.bounces ?? 0, unsubscribes: o.unsubs ?? 0, complaints: o.complaints ?? 0 },
  invalid_dns: { TXT: o.dnsValid === false ? 1 : 0, CNAME: 0, MX: 0, other: 0 },
});

function check(reply: unknown, dmarc: boolean | 'SERVFAIL' = true) {
  const file = join(dir, `fx-${Math.random().toString(36).slice(2)}.json`);
  writeFileSync(file, JSON.stringify({ reply, ...(dmarc ? { 'TXT _dmarc.claritypledge.com': dmarc === true ? ['v=DMARC1; p=none'] : dmarc } : {}) }));
  const r = spawnSync('node', ['scripts/mail-health.mjs', '--fixture', file], { encoding: 'utf8', env: { PATH: process.env.PATH } });
  return { code: r.status, lines: r.stdout.trim().split('\n') };
}
const run = (o: Opts = {}) => check({ domains: [row(o), ...(o.others ?? [])] }, o.dmarc !== false);
const unread = (error: string) => ({ domain: 'notify.claritypledge.com', error });

describe('P1815 mail-health script', () => {
  it('healthy domain is ok, exit 0, with the two fixed lines', () => {
    const r = run();
    expect(r.code).toBe(0);
    expect(r.lines[0]).toMatch(/^MAIL mg\.claritypledge\.com ok · 24h sent 12 delivered 12 failed 0\/0 complaints 0 · 7d sent 80 delivered 80/);
    expect(r.lines[0]).toMatch(/dns ok$/);
    expect(r.lines[1]).toBe('MAIL message-alerts n/a until P1810');
    expect(r.lines[2]).toMatch(/^MAIL signup-provider n\/a/);
  });
  it('4 complaints of 1000 delivered is fail at 0.40%', () => {
    const r = run({ d7: { accepted: 1000, delivered: 1000, complained: 4 } });
    expect(r.code).toBe(1);
    expect(r.lines[0]).toMatch(/^MAIL mg\.claritypledge\.com fail complaint rate 0\.40%/);
    expect(r.lines[0].match(/complaint rate/g), 'a failing rate is named once, not again as a warning').toHaveLength(1);
  });
  it('a fail on one domain is still a fail (exit 1) when another domain could not be read', () => {
    // The real alarm must not be reported as "the check could not run" (exit 2), which opens the wrong issue.
    const r = run({ d7: { accepted: 1000, delivered: 1000, complained: 4 }, others: [unread('provider_http')] });
    expect(r.lines[0]).toMatch(/^MAIL mg\.claritypledge\.com fail complaint rate/);
    expect(r.lines[1]).toMatch(/^MAIL notify\.claritypledge\.com warn could not read statistics/);
    expect(r.code).toBe(1);
  });
  it('a domain that could not be read, with no other problem, is exit 2', () => {
    const r = run({ others: [unread('provider_http')] });
    expect(r.code).toBe(2);
  });
  it('2 complaints of 1500 delivered is warn at 0.13%', () => {
    const r = run({ d7: { accepted: 1500, delivered: 1500, complained: 2 } });
    expect(r.code).toBe(1);
    expect(r.lines[0]).toMatch(/ warn complaint rate 0\.13%/);
  });
  it('1 complaint of 40 delivered is warn', () => {
    const r = run({ d7: { accepted: 40, delivered: 40, complained: 1 } });
    expect(r.code).toBe(1);
    expect(r.lines[0]).toMatch(/ warn /);
  });
  it('an invalid sending DNS record is fail', () => {
    const r = run({ dnsValid: false });
    expect(r.code).toBe(1);
    expect(r.lines[0]).toMatch(/ fail sending DNS not valid/);
  });
  it('a missing DMARC record is fail', () => {
    const r = run({ dmarc: false });
    expect(r.code).toBe(1);
    expect(r.lines[0]).toMatch(/ fail no DMARC record/);
  });
  it('a new unsubscribe suppression is warn', () => {
    const r = run({ unsubs: 1 });
    expect(r.code).toBe(1);
    expect(r.lines[0]).toMatch(/ warn 1 new unsubscribe suppression/);
  });
  it('P1850: the line names the people not reached and waiting', () => {
    expect(run({ d24: { not_reached: 1, waiting: 2 } }).lines[0]).toContain(' · people 24h not reached 1 waiting 2 · ');
  });
  it('nothing configured and no fixture exits 2, on a line /day reads as not run', () => {
    const r = spawnSync('node', ['scripts/mail-health.mjs'], { encoding: 'utf8', env: { PATH: process.env.PATH } });
    expect(r.status).toBe(2);
    expect(r.stdout.trim()).toBe('MAIL - warn the mail-counts address, anon key or secret is not set');
  });
  it('P1850: the function refusing the caller, or answering nonsense, exits 2', () => {
    for (const [reply, code] of [[{ __status: 401 }, 'http 401'], [{}, 'bad_reply'], [{ domains: [] }, 'bad_reply']] as const) {
      expect(check(reply)).toEqual({ code: 2, lines: [`MAIL - warn could not read statistics (${code})`] });
    }
  });
  it.each(['provider_http', 'provider_network', 'provider_timeout', 'provider_page_cap', 'provider_missing_number'])(
    'P1850: %s from the function exits 2 with that reason', (code) => {
      const r = check({ domains: [{ domain: D, error: code }] });
      expect(r.code).toBe(2);
      expect(r.lines[0]).toBe(`MAIL mg.claritypledge.com warn could not read statistics (${code})`);
    },
  );
  it('P1850: any number missing from the reply exits 2, never reads as zero', () => {
    const full = row() as unknown as Record<string, Counts>;
    for (const group of ['last_24h', 'last_7d', 'new_suppressions_7d', 'invalid_dns']) {
      for (const field of Object.keys(full[group])) {
        const r = check({ domains: [{ ...full, [group]: { ...full[group], [field]: undefined } }] });
        expect(r.code, `${group}.${field}`).toBe(2);
        expect(r.lines[0]).toBe('MAIL mg.claritypledge.com warn could not read statistics (missing_number)');
      }
    }
  });
  it('P1850: a failed DMARC lookup exits 2 alone, and never hides a proven alarm', () => {
    expect(check({ domains: [row()] }, 'SERVFAIL')).toMatchObject({ code: 2 });
    const r = check({ domains: [row({ d7: { accepted: 1000, delivered: 1000, complained: 4 } })] }, 'SERVFAIL');
    expect(r.code).toBe(1);
    expect(r.lines[0]).toMatch(/fail complaint rate .* dns unread$/);
  });
  it('every output line is redirect-safe', () => {
    for (const o of [{}, { unsubs: 2, dmarc: false }, { d7: { accepted: 1000, delivered: 1000, complained: 4 } }]) {
      for (const l of run(o).lines) expect(l).toMatch(/^[^<>|]*$/);
    }
  });
});
