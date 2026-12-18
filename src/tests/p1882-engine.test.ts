/**
 * P1882: which LiveKit server a test may talk to, and the switch between them. Every refusal is shown by a real call,
 * and so is every path that must be allowed. The switch's failures are driven through passed-in steps: nothing here
 * reaches a machine.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
// @ts-expect-error plain .mjs without types
import { hostRefusal, p1882Refusal, readEngine, SELF_HOST } from '../../scripts/lib/p1882-engine.mjs';
// @ts-expect-error plain .mjs without types
import { parseArgs, runSwitch } from '../../scripts/selfhosted/livekit-switch.mjs';

const SELF = 'https://136-85-1-126.sslip.io';
const run = ['node', 'playwright', 'test', '-c', 'e2e/live/p1882.config.ts'];
let dir = '';
const write = (name: string, text: string, mode = 0o600) => { fs.writeFileSync(path.join(dir, name), text, { mode }); fs.chmodSync(path.join(dir, name), mode); };
const file = (url: string) => `LIVEKIT_URL=${url}\nLIVEKIT_API_KEY=APIfake\nLIVEKIT_API_SECRET=fake-value\n`;
const env = (engine?: string) => ({ CP_SELFHOSTED_CONF: dir, SELFHOSTED_TEST_ORIGIN: SELF, ...(engine ? { P1882_ENGINE: engine } : {}) });
beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'p1882-')); write('livekit-self.env', file(`wss://${SELF_HOST}`)); });
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

describe('P1882 engine guard', () => {
  it('allows our own server on self-hosted TEST', () => {
    expect(p1882Refusal({ url: SELF, env: env('self'), argv: run })).toBeNull();
    expect(readEngine(env('self'))).toMatchObject({ engine: 'self', host: SELF_HOST, apiKey: 'APIfake' });
  });
  it('has no default engine', () => {
    expect(p1882Refusal({ url: SELF, env: env(), argv: run })).toMatch(/no default/);
    expect(p1882Refusal({ url: SELF, env: env('prod'), argv: run })).toMatch(/no default/);
  });
  it('refuses every LiveKit Cloud host but the TEST project, so the prod project too', () => {
    write('livekit-cloud.env', file('wss://some-other-project.livekit.cloud'));
    expect(p1882Refusal({ url: SELF, env: env('cloud'), argv: run })).toMatch(/not LiveKit Cloud's TEST project/);
  });
  it('refuses swapped files and look-alike addresses', () => {
    write('livekit-cloud.env', file(`wss://${SELF_HOST}`));
    expect(p1882Refusal({ url: SELF, env: env('cloud'), argv: run })).toMatch(/not LiveKit Cloud's TEST project/);
    for (const url of [`wss://${SELF_HOST}.example.com`, `ws://${SELF_HOST}`, `wss://${SELF_HOST}:7880`, `wss://x@${SELF_HOST}`, `wss://${SELF_HOST}/rtc`, `wss://${SELF_HOST}/?a=1`, `wss://${SELF_HOST}/#a`, 'wss://p.livekit.cloud', 'nonsense']) {
      expect(hostRefusal('self', url), url).not.toBeNull();
    }
  });
  it('refuses a missing, readable-by-others or incomplete file, without printing a value', () => {
    expect(p1882Refusal({ url: SELF, env: env('cloud'), argv: run })).toMatch(/livekit-cloud.env is missing/);
    write('livekit-self.env', file(`wss://${SELF_HOST}`), 0o644);
    expect(p1882Refusal({ url: SELF, env: env('self'), argv: run })).toMatch(/mode 600/);
    write('livekit-self.env', `LIVEKIT_URL=wss://${SELF_HOST}\nLIVEKIT_API_SECRET=fake-value\n`);
    const why = p1882Refusal({ url: SELF, env: env('self'), argv: run });
    expect(why).toMatch(/no LIVEKIT_API_KEY/);
    expect(why).not.toContain('fake-value');
  });
  it('refuses retries, a lane, and any database but self-hosted TEST', () => {
    expect(p1882Refusal({ url: SELF, env: env('self'), argv: [...run, '--retries=1'] })).toMatch(/retries/);
    expect(p1882Refusal({ url: SELF, env: env('self'), argv: [...run, '--repeat-each', '2'] })).toMatch(/retries/);
    expect(p1882Refusal({ url: SELF, env: { ...env('self'), CP_TEST_LANE: 'lane1' }, argv: run })).toMatch(/lane/);
    expect(p1882Refusal({ url: 'https://besjtuodziykmjidubzw.supabase.co', env: env('self'), argv: run })).toMatch(/not the self-hosted TEST server/);
  });
  it('lets a listing through (it starts nothing)', () => {
    expect(p1882Refusal({ url: undefined, env: {}, argv: [...run, '--list'] })).toBeNull();
  });
});

describe('P1882 switch', () => {
  /** A fake TEST: `fail` names the steps that fail, `open` the counts read one after another (the last repeats). */
  const world = (o: { from?: string | null; open?: (number | null)[]; switchFails?: string[]; proof?: boolean }) => {
    const did: string[] = []; const said: string[] = []; const open = [...(o.open ?? [0])];
    return {
      did, said,
      deps: {
        engine: async () => (o.from === undefined ? 'cloud' : o.from),
        openCalls: async () => (open.length > 1 ? open.shift()! : open[0]),
        doSwitch: async (to: string) => { did.push(to); return !(o.switchFails ?? []).includes(to); },
        prove: async () => { did.push('prove'); return o.proof ?? true; },
        sleep: async () => {}, log: (t: string) => { said.push(t); },
      },
    };
  };
  it('waits for running calls, switches, proves', async () => {
    const w = world({ open: [2, 1, 0] });
    expect(await runSwitch('self', w.deps)).toBe(0);
    expect(w.did).toEqual(['self', 'prove']);
  });
  it('changes nothing while a call runs, the count is unreadable, or the engine is unknown', async () => {
    for (const o of [{ open: [1] }, { open: [null] }, { from: null }]) {
      const w = world(o);
      expect(await runSwitch('self', w.deps, { drainTries: 3 })).toBe(1);
      expect(w.did).toEqual([]);
    }
  });
  it('goes back when the proof fails, and when the switch fails', async () => {
    const a = world({ proof: false });
    expect(await runSwitch('self', a.deps)).toBe(1);
    expect(a.did).toEqual(['self', 'prove', 'cloud']);
    const b = world({ switchFails: ['self'] });
    expect(await runSwitch('self', b.deps)).toBe(1);
    expect(b.did).toEqual(['self', 'cloud']);
    expect(b.said.at(-1)).toMatch(/back on cloud/);
  });
  it('a stop changes nothing before the switch, and goes back after it', async () => {
    const before = world({ open: [1] });
    expect(await runSwitch('self', { ...before.deps, stopped: () => true })).toBe(1);
    expect(before.did).toEqual([]);
    expect(before.said.at(-1)).toMatch(/nothing was changed/);
    const after = world({});
    expect(await runSwitch('self', { ...after.deps, stopped: () => after.did.length > 0 })).toBe(1);
    expect(after.did).toEqual(['self', 'cloud']);
  });
  it('says so when going back fails too', async () => {
    const w = world({ switchFails: ['self', 'cloud'] });
    expect(await runSwitch('self', w.deps)).toBe(1);
    expect(w.said.at(-1)).toMatch(/GOING BACK FAILED/);
  });
  it('reads its arguments strictly', () => {
    expect(parseArgs(['self', '--wait-min', '5', '--', 'npm', 'run', 'x'])).toEqual({ to: 'self', waitMin: 5, proof: ['npm', 'run', 'x'] });
    for (const bad of [[], ['prod'], ['self', '--force'], ['self', '--wait-min', 'x'], ['self', '--']]) expect(parseArgs(bad).error, bad.join(' ')).toBeTruthy();
  });
});
