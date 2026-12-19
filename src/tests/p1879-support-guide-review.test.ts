/** P1879: the push check that keeps Support's guide current, run on real small git histories. */
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const SCRIPT = resolve('scripts/support-guide-review.mjs');
const guide = (first = 'Calls', fact = 'old fact') => `# What we put first\n\n1. ${first} [chats]\n2. Groups [groups]\n\n# Facts\n${fact}\n`;
const DECISION = '2026-01-02 [product]: Letters can be signed';
let dir: string;

const git = (...a: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'core.hooksPath=/dev/null', ...a], { cwd: dir, encoding: 'utf8' }).trim();
const write = (file: string, text: string) => { mkdirSync(dirname(join(dir, file)), { recursive: true }); writeFileSync(join(dir, file), text); };
const commit = (subject: string) => { git('add', '--all'); git('commit', '-qm', subject); return git('rev-parse', 'HEAD'); };
const run = () => { const r = spawnSync('node', [SCRIPT], { cwd: dir, encoding: 'utf8' }); return { code: r.status, out: r.stdout + r.stderr }; };
let base: string;
const ledger = (reviewed: object, extra: object = {}) => { write('docs/support-guide-review.json', JSON.stringify({ reviewed_through: base, reviewed, ...extra })); commit('docs: review the guide'); };
const decide = () => { write('docs/decisions.md', `## ${DECISION}\n\n## 2026-01-01 [product]: First\n`); commit('docs: a decision'); };
const why = 'Members do not see this change.';

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'p1879-'));
  git('init', '-q');
  write('docs/decisions.md', '## 2026-01-01 [product]: First\n');
  write('docs/support-guide.md', guide());
  base = commit('start');
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe('work that must pass', () => {
  it('passes when nothing a member sees has changed', () => {
    write('scripts/a.sh', 'x'); write('docs/decisions.md', '## 2026-01-02 [technical]: T\n\n## 2026-01-01 [product]: First\n'); commit('chore: tools');
    ledger({});
    expect(run()).toMatchObject({ code: 0 });
  });
  it('passes answered items, also when the answer is committed after the work', () => {
    decide();
    write('src/app/a.tsx', '1'); const at = commit('feat(p12): a button');
    write('docs/support-guide.md', guide('Calls', 'new fact')); commit('docs: guide');
    ledger({ [DECISION]: { guide: 'changed', why: 'Letters now say how to sign.' }, P12: { at: at.slice(0, 9), guide: 'no change', why } });
    expect(run()).toMatchObject({ code: 0 });
  });
  it('does not count the generated guide modules or tests as new work', () => {
    write('supabase/functions/_shared/support-guide.generated.ts', 'x'); write('src/app/a.test.tsx', 'x'); commit('chore: build');
    ledger({});
    expect(run()).toMatchObject({ code: 0 });
  });
});

describe('what stops a push', () => {
  it('a product decision nobody compared with the guide', () => {
    decide(); ledger({});
    const r = run();
    expect(r.code).toBe(1);
    expect(r.out).toContain(`not reviewed: ${DECISION}`);
  });
  it('a member-visible change, with or without a number', () => {
    write('src/app/a.tsx', '1'); commit('feat(p12): a button');
    write('src/app/b.tsx', '1'); const bare = commit('fix: a label');
    ledger({});
    const r = run();
    expect(r.code).toBe(1);
    expect(r.out).toContain('not reviewed: P12 ');
    expect(r.out).toContain(`not reviewed: ${bare.slice(0, 12)}`);
  });
  it('more work under a number that was already reviewed', () => {
    write('src/app/a.tsx', '1'); const at = commit('feat(p12): a button');
    write('src/app/a.tsx', '2'); commit('feat(p12): another button');
    ledger({ P12: { at, guide: 'no change', why } });
    const r = run();
    expect(r.code).toBe(1);
    expect(r.out).toContain('newer work since its review: P12');
  });
  it('an answer without a reason, and "changed" when the guide did not change', () => {
    decide(); ledger({ [DECISION]: { guide: 'no change', why: 'ok' } });
    expect(run()).toMatchObject({ code: 1 });
    ledger({ [DECISION]: { guide: 'changed', why } });
    expect(run().out).toContain('says the guide changed, but it did not');
  });
  it("a new order without the founder's words, and passes with them", () => {
    write('docs/support-guide.md', guide('Events')); commit('docs: order');
    ledger({});
    expect(run().out).toContain('ask the founder');
    const order = '1. Events [chats]\n2. Groups [groups]';
    ledger({}, { order_approved: { order, founder: 'yes' } });
    expect(run()).toMatchObject({ code: 0 });
    write('docs/support-guide.md', guide('Canvas')); commit('docs: order again');
    expect(run()).toMatchObject({ code: 1 });
  });
  it.each([['no ledger', () => undefined], ['a broken ledger', () => { write('docs/support-guide-review.json', '{'); commit('x'); }], ['an unknown commit', () => { base = 'f'.repeat(40); ledger({}); }]])('%s is never read as reviewed', (_n, prepare) => {
    prepare();
    expect(run()).toMatchObject({ code: 2 });
  });
});
