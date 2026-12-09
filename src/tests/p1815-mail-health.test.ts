import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const D = 'mg.claritypledge.com';
let dir: string;
beforeAll(() => { dir = mkdtempSync(join(tmpdir(), 'p1815-mh-')); });
afterAll(() => { rmSync(dir, { recursive: true, force: true }); });

type Opts = {
  d24?: Record<string, number>; d7?: Record<string, number>;
  bounces?: number; unsubs?: number; complaints?: number;
  dnsValid?: boolean; dmarc?: boolean;
};
const m = (o: Record<string, number> = {}) => ({
  aggregates: { metrics: { accepted_count: 0, delivered_count: 0, permanent_failed_count: 0, temporary_failed_count: 0, complained_count: 0, ...o } },
});
const recent = (n: number) => Array.from({ length: n }, (_, i) => ({ address: `a${i}@example.com`, created_at: new Date().toUTCString() }));

function run(o: Opts = {}, extraEnv: Record<string, string> = {}) {
  const fx: Record<string, unknown> = {
    'POST /v1/analytics/metrics#24h': m(o.d24 ?? { accepted_count: 12, delivered_count: 12 }),
    'POST /v1/analytics/metrics#7d': m(o.d7 ?? { accepted_count: 80, delivered_count: 80 }),
    [`GET /v3/${D}/bounces`]: { items: recent(o.bounces ?? 0) },
    [`GET /v3/${D}/unsubscribes`]: { items: recent(o.unsubs ?? 0) },
    [`GET /v3/${D}/complaints`]: { items: recent(o.complaints ?? 0) },
    [`GET /v3/domains/${D}`]: { sending_dns_records: [
      { record_type: 'TXT', valid: 'valid' },
      { record_type: 'TXT', valid: o.dnsValid === false ? 'unknown' : 'valid' },
    ] },
  };
  if (o.dmarc !== false) fx['TXT _dmarc.claritypledge.com'] = ['v=DMARC1; p=none'];
  const file = join(dir, `fx-${Math.random().toString(36).slice(2)}.json`);
  writeFileSync(file, JSON.stringify(fx));
  const r = spawnSync('node', ['scripts/mail-health.mjs', '--fixture', file], { encoding: 'utf8', env: { PATH: process.env.PATH, ...extraEnv } });
  return { code: r.status, lines: r.stdout.trim().split('\n') };
}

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
    const r = run({ d7: { accepted_count: 1000, delivered_count: 1000, complained_count: 4 } });
    expect(r.code).toBe(1);
    expect(r.lines[0]).toMatch(/^MAIL mg\.claritypledge\.com fail complaint rate 0\.40%/);
    expect(r.lines[0].match(/complaint rate/g), 'a failing rate is named once, not again as a warning').toHaveLength(1);
  });
  it('a fail on one domain is still a fail (exit 1) when another domain could not be read', () => {
    // The second domain has no fixture answers, so its reads error. The real alarm must not be
    // reported as "the check could not run" (exit 2), which opens the wrong issue.
    const r = run(
      { d7: { accepted_count: 1000, delivered_count: 1000, complained_count: 4 } },
      { MAIL_HEALTH_DOMAINS: 'mg.claritypledge.com,notify.claritypledge.com' },
    );
    expect(r.lines[0]).toMatch(/^MAIL mg\.claritypledge\.com fail complaint rate/);
    expect(r.lines[1]).toMatch(/^MAIL notify\.claritypledge\.com warn could not read statistics/);
    expect(r.code).toBe(1);
  });
  it('a domain that could not be read, with no other problem, is exit 2', () => {
    const r = run({}, { MAIL_HEALTH_DOMAINS: 'mg.claritypledge.com,notify.claritypledge.com' });
    expect(r.code).toBe(2);
  });
  it('2 complaints of 1500 delivered is warn at 0.13%', () => {
    const r = run({ d7: { accepted_count: 1500, delivered_count: 1500, complained_count: 2 } });
    expect(r.code).toBe(1);
    expect(r.lines[0]).toMatch(/ warn complaint rate 0\.13%/);
  });
  it('1 complaint of 40 delivered is warn', () => {
    const r = run({ d7: { accepted_count: 40, delivered_count: 40, complained_count: 1 } });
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
  it('no key and no fixture exits 2 with the no-key line', () => {
    const r = spawnSync('node', ['scripts/mail-health.mjs'], { encoding: 'utf8', env: { PATH: process.env.PATH } });
    expect(r.status).toBe(2);
    expect(r.stdout.trim()).toBe('MAIL - warn no read-only statistics key');
  });
  it('an API error exits 2 with the could-not-read line', () => {
    const file = join(dir, 'err.json');
    writeFileSync(file, JSON.stringify({ 'POST /v1/analytics/metrics#24h': { __status: 401 } }));
    const r = spawnSync('node', ['scripts/mail-health.mjs', '--fixture', file], { encoding: 'utf8', env: { PATH: process.env.PATH } });
    expect(r.status).toBe(2);
    expect(r.stdout).toContain('MAIL mg.claritypledge.com warn could not read statistics (401)');
  });
  it('every output line is redirect-safe', () => {
    for (const o of [{}, { unsubs: 2, dmarc: false }, { d7: { accepted_count: 1000, delivered_count: 1000, complained_count: 4 } }]) {
      for (const l of run(o).lines) expect(l).toMatch(/^[^<>|]*$/);
    }
  });
});
