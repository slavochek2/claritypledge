/** P1879: the push check that keeps Support's guide current, run on real small git histories. */
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const SCRIPT = resolve('scripts/support-guide-review.mjs');
const guide = (first = 'Calls', fact = 'old fact') => `# What we put first\n\nIn this order.\n\n1. ${first} [chats]\n2. Groups [groups]\n\n# Facts\n${fact}\n`;
const DECISION = '2026-01-02 [product]: Letters can be signed';
let dir: string;

const git = (...a: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'core.hooksPath=/dev/null', ...a], { cwd: dir, encoding: 'utf8' }).trim();
const write = (file: string, text: string | Buffer) => { mkdirSync(dirname(join(dir, file)), { recursive: true }); writeFileSync(join(dir, file), text); };
const commit = (subject: string) => { git('add', '--all'); git('commit', '-qm', subject); return git('rev-parse', 'HEAD'); };
const run = () => { const r = spawnSync('node', [SCRIPT], { cwd: dir, encoding: 'utf8' }); return { code: r.status, out: r.stdout + r.stderr }; };
let base: string;
const ledger = (reviewed: object, extra: object = {}) => { write('docs/support-guide-review.json', JSON.stringify({ reviewed_through: base, reviewed, ...extra })); commit('docs: review the guide'); };
/** What the check itself says each item is reviewed at. */
const at = (id: string) => run().out.split(`${id}  at: `)[1]?.slice(0, 12) ?? 'none';
const decide = () => { write('docs/decisions.md', `## ${DECISION}\n\n## 2026-01-01 [product]: First\n`); commit('docs: a decision'); };
const why = 'Members do not see this change.';

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'p1879-'));
  git('init', '-q');
  write('docs/decisions.md', '## 2026-01-01 [product]: First\n');
  write('docs/support-guide.md', guide());
  base = commit('start');
  git('update-ref', 'refs/remotes/origin/main', base);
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
    write('src/app/a.tsx', '1'); commit('feat(p12): a button');
    write('docs/support-guide.md', guide('Calls', 'new fact')); commit('docs: guide');
    ledger({});
    ledger({ [DECISION]: { at: at(DECISION), guide: 'changed', why: 'Letters now say how to sign.' }, P12: { at: at('P12'), guide: 'no change', why } });
    expect(run()).toMatchObject({ code: 0 });
  });
  it('keeps an answer given on a branch when the work is cherry-picked', () => {
    git('checkout', '-qb', 'work');
    write('src/app/a.tsx', '1'); write('public/a.webp', Buffer.from([0, 1, 2, 0, 255])); const work = commit('feat(p12): a button and its picture');
    ledger({});
    const reviewed = { P12: { at: at('P12'), guide: 'no change', why } };
    git('checkout', '-q', base);
    write('scripts/b.sh', 'x'); commit('chore: other work');
    git('cherry-pick', work);
    ledger(reviewed);
    expect(run()).toMatchObject({ code: 0 });
  });
  it('lets reviewed_through move to what is live, and drop the answers it covers', () => {
    write('src/app/a.tsx', '1'); base = commit('feat(p12): a button');
    git('update-ref', 'refs/remotes/origin/main', base);
    ledger({});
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
    expect(r.out).toContain(`${bare.slice(0, 9)} fix: a label`);
  });
  it('more work under a number that was already reviewed', () => {
    write('src/app/a.tsx', '1'); commit('feat(p12): a button');
    ledger({});
    const first = at('P12');
    write('src/app/a.tsx', '2'); commit('feat(p12): another button');
    ledger({ P12: { at: first, guide: 'no change', why } });
    const r = run();
    expect(r.code).toBe(1);
    expect(r.out).toContain('different from what was reviewed: P12');
    expect(r.out).toMatch(/another button[\s\S]*a button/); // all of its commits are listed, not only the newest
  });
  it('moving reviewed_through past work that is not live', () => {
    write('src/app/a.tsx', '1'); base = commit('feat(p12): a button');
    ledger({});
    const r = run();
    expect(r.code).toBe(1);
    expect(r.out).toContain('may only name a commit that is already live');
  });
  it('a decision changed in place, and one with a status in its heading', () => {
    write('docs/decisions.md', '## 2026-01-02 [product] (Status: proposed): New\n\n## 2026-01-01 [product]: First\nReversed.\n'); commit('docs: a reversal');
    ledger({});
    const r = run();
    expect(r.out).toContain('not reviewed: 2026-01-01 [product]: First');
    expect(r.out).toContain('not reviewed: 2026-01-02 [product] (Status: proposed): New');
  });
  it('a page added inside a merge, and changes in the database or shared code', () => {
    git('checkout', '-qb', 'side'); write('scripts/s.sh', '1'); commit('chore: side');
    git('checkout', '-q', base); write('scripts/t.sh', '1'); commit('chore: main');
    git('merge', '-q', '--no-ff', '--no-commit', 'side'); write('src/app/merged.tsx', '1'); commit('merge side');
    write('supabase/migrations/1.sql', 'x'); commit('fix: who may join');
    write('src/lib/l.ts', 'x'); commit('fix: a limit');
    ledger({});
    const r = run();
    for (const subject of ['merge side', 'fix: who may join', 'fix: a limit']) expect(r.out).toContain(subject);
  });
  it('a merge that takes the older files of one side, and so undoes live work', () => {
    git('checkout', '-qb', 'side'); write('scripts/s.sh', '1'); commit('chore: side');
    git('checkout', '-q', base); write('src/app/a.tsx', '1'); base = commit('feat(p12): a button');
    git('update-ref', 'refs/remotes/origin/main', base);
    git('merge', '-q', '--no-ff', '--no-commit', 'side'); git('rm', '-qf', 'src/app/a.tsx'); commit('merge side');
    ledger({});
    expect(run().out).toContain('merge side');
  });
  it('a label that changed by a space after its review', () => {
    write('src/app/a.tsx', 'AB\n'); commit('feat(p12): a label');
    ledger({});
    const first = at('P12');
    git('reset', '-q', '--hard', base); write('src/app/a.tsx', 'A B\n'); commit('feat(p12): a label');
    ledger({ P12: { at: first, guide: 'no change', why } });
    expect(run().out).toContain('different from what was reviewed: P12');
  });
  it('a removed decision, and a change to one of two with the same heading', () => {
    const two = (first: string) => `## 2026-01-03 [product]: Pricing\n${first}\n\n## 2026-01-03 [product]: Pricing\nSecond.\n`;
    write('docs/decisions.md', two('First.')); commit('docs: pricing');
    ledger({});
    expect(run().out).toMatch(/not reviewed: 2026-01-01 \[product\]: First[^\n]*\n\s+removed or renamed/);
    const before = at('2026-01-03 [product]: Pricing');
    write('docs/decisions.md', two('Changed.')); commit('docs: pricing again');
    expect(at('2026-01-03 [product]: Pricing')).not.toBe(before);
  });
  it('an answer without a reason, and "changed" when the guide did not change', () => {
    decide(); ledger({});
    const now = at(DECISION);
    ledger({ [DECISION]: { at: now, guide: 'no change', why: 'ok' } });
    expect(run().out).toContain('needs "guide"');
    ledger({ [DECISION]: { at: now, guide: 'changed', why } });
    expect(run().out).toContain('says the guide changed, but it did not');
  });
  it("a new order without the founder's words, and passes with them", () => {
    write('docs/support-guide.md', guide('Events')); commit('docs: order');
    ledger({});
    expect(run().out).toContain('ask the founder');
    const order = 'In this order.\n\n1. Events [chats]\n2. Groups [groups]';
    ledger({}, { order_approved: { order, founder: 'yes' } });
    expect(run()).toMatchObject({ code: 0 });
    write('docs/support-guide.md', guide('Canvas')); commit('docs: order again');
    expect(run()).toMatchObject({ code: 1 });
  });
  it.each([['no ledger', () => undefined], ['no origin/main', () => { ledger({}); git('update-ref', '-d', 'refs/remotes/origin/main'); }], ['a broken ledger', () => { write('docs/support-guide-review.json', '{'); commit('x'); }], ['an unknown commit', () => { base = 'f'.repeat(40); ledger({}); }]])('%s is never read as reviewed', (_n, prepare) => {
    prepare();
    expect(run()).toMatchObject({ code: 2 });
  });
});
