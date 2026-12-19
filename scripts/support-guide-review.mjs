#!/usr/bin/env node
/**
 * P1879: refuses a push while something new has not been compared with docs/support-guide.md.
 *
 *   node scripts/support-guide-review.mjs [--sha SHA] [--pushed REF]   exit 1 and a list when something is open, 2 when it cannot tell
 *
 * What must be reviewed is worked out from git, never typed: since `reviewed_through` in
 * docs/support-guide-review.json, every [product] decision that is new or reads differently, and every P-number (or
 * single commit without one) that changed what a member may see. The session that pushes answers each one in `reviewed`:
 *
 *   "<id>": { "at": "<the state it was reviewed at>", "guide": "changed" | "no change", "why": "<one sentence>" }
 *
 * The list prints each `at`. It stands for the content of all of the item's commits, so it survives a ship's
 * cherry-pick, and any later work under the same number is reviewed again.
 * `reviewed_through` may only name a commit that is already on origin/main: what is there went through this check, so
 * moving it forward can never skip an answer. Answers it covers can then be removed.
 * Facts are fixed in the guide by the agent. "What we put first" is the founder's: a change to that section needs
 * `order_approved` with the section's new text and the founder's words.
 * Limit: it proves that each item was answered, not that the answer is right. /weekly asks Support itself.
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';

const LEDGER = 'docs/support-guide-review.json';
const GUIDE = 'docs/support-guide.md';
const DECISIONS = 'docs/decisions.md';
// Everything a member may see, minus what cannot reach one: the generated guide modules are the guide itself.
const MEMBER_PATHS = [
  'src', 'public', 'supabase/functions', 'supabase/migrations', 'index.html', 'vercel.json', 'api',
  ':!supabase/functions/_shared/support-*.generated.ts', ':!src/app/pages/prototypes', ':!src/tests',
  ':!**/*.test.ts', ':!**/*.test.tsx', ':!**/*_test.ts',
];

class CannotTell extends Error {}
const run = (args, input = '') => {
  try {
    return execFileSync('git', args, { encoding: 'utf8', input, maxBuffer: 1024 * 1024 * 1024, stdio: ['pipe', 'pipe', 'pipe'] });
  } catch (e) {
    throw new CannotTell(`git ${args[0]} failed: ${String(e.stderr || e.message).trim().split('\n')[0]}`);
  }
};

const git = (...args) => run(args);
const digest = (text) => createHash('sha256').update(text).digest('hex').slice(0, 12);

/** heading -> a digest of the words under it, so a ruling changed in place is seen too (also one of two with the same heading). */
const productDecisions = (text) => {
  const words = new Map();
  for (const entry of text.split(/^(?=## )/m).filter((e) => /^## \d{4}-\d{2}-\d{2} \[product\]/.test(e))) {
    const heading = entry.slice(3).split('\n')[0].trim();
    words.set(heading, `${words.get(heading) ?? ''}${entry.trim()}\n`);
  }
  return new Map([...words].map(([heading, text]) => [heading, digest(text)]));
};

/** The section the founder decides. */
export const priorities = (guide) => {
  const section = guide.match(/^# What we put first$([\s\S]*?)(?=^# |(?![\s\S]))/m)?.[1].trim();
  if (!section || !/^1\. /m.test(section)) throw new CannotTell(`${GUIDE} has no "What we put first" list`);
  return section;
};

/** id -> { at, work }: the state it must be reviewed at, and what there is to read. */
export function itemsSince(base, sha) {
  const items = new Map();
  const now = productDecisions(git('show', `${sha}:${DECISIONS}`));
  if (now.size === 0) throw new CannotTell(`no [product] entry found in ${DECISIONS}`);
  const before = productDecisions(git('show', `${base}:${DECISIONS}`));
  for (const [heading, at] of now) if (before.get(heading) !== at) items.set(heading, { at, work: [before.has(heading) ? 'changed in place' : 'new'] });
  for (const [heading, at] of before) if (!now.has(heading)) items.set(heading, { at: digest(`removed ${at}`), work: ['removed or renamed'] });

  // A patch id is the same before and after a cherry-pick; --full-index gives a picture one too. A merge has none of its
  // own: its commit id stands in. --full-history keeps a merge that took one side's older files.
  const patches = run(['patch-id', '--verbatim'], git('log', '-p', '--full-history', '--full-index', '--no-ext-diff', '--format=commit %H', `${base}..${sha}`, '--', ...MEMBER_PATHS));
  const patchOf = new Map(patches.split('\n').filter(Boolean).map((l) => l.split(' ').reverse()));
  const commits = new Map();
  for (const line of git('log', '--full-history', '--format=%H%x09%s', `${base}..${sha}`, '--', ...MEMBER_PATHS).split('\n').filter(Boolean)) {
    const [commit, subject] = line.split('\t');
    const patch = patchOf.get(commit) ?? commit;
    const ids = [...new Set([...subject.matchAll(/\bp(\d{2,5})\b/gi)].map((m) => `P${m[1]}`))];
    for (const id of ids.length ? ids : [`change ${patch.slice(0, 12)}`]) {
      commits.set(id, [...(commits.get(id) ?? []), { patch, text: `${commit.slice(0, 9)} ${subject}` }]);
    }
  }
  for (const [id, list] of commits) items.set(id, { at: digest(list.map((c) => c.patch).sort().join()), work: list.map((c) => c.text) });
  return items;
}

export function review(sha, pushed) {
  let ledger;
  try {
    ledger = JSON.parse(git('show', `${sha}:${LEDGER}`));
  } catch (e) {
    throw e instanceof CannotTell ? e : new CannotTell(`${LEDGER} is not JSON: ${e.message}`);
  }
  const base = git('rev-parse', '--verify', `${ledger.reviewed_through}^{commit}`).trim();
  try { git('merge-base', '--is-ancestor', base, sha); } catch { throw new CannotTell(`reviewed_through ${base.slice(0, 9)} is not part of this history`); }
  // What is on origin/main went through this check. Anything newer named here would skip it.
  const live = git('rev-parse', '--verify', `${pushed}^{commit}`).trim();
  const problems = [];
  try { git('merge-base', '--is-ancestor', base, live); } catch { problems.push(`reviewed_through ${base.slice(0, 9)} is not on ${pushed} yet: it may only name a commit that is already live`); }
  const guideChanged = git('diff', '--name-only', base, sha, '--', GUIDE).trim() !== '';
  const items = itemsSince(base, sha);
  for (const [id, { at, work }] of items) {
    const r = ledger.reviewed?.[id];
    const what = `${id}  at: ${at}\n    ${work.join('\n    ')}`;
    if (!r) problems.push(`not reviewed: ${what}`);
    else if (!['changed', 'no change'].includes(r.guide) || String(r.why ?? '').trim().length < 15) problems.push(`needs "guide" (changed / no change) and a "why": ${what}`);
    else if (r.at !== at) problems.push(`different from what was reviewed: ${what}`);
    else if (r.guide === 'changed' && !guideChanged) problems.push(`says the guide changed, but it did not: ${what}`);
  }
  const order = priorities(git('show', `${sha}:${GUIDE}`));
  let old = null;
  try { old = priorities(git('show', `${base}:${GUIDE}`)); } catch (e) { if (!(e instanceof CannotTell)) throw e; }
  if (order !== old && (ledger.order_approved?.order !== order || !String(ledger.order_approved?.founder ?? '').trim())) {
    problems.push('"What we put first" changed: ask the founder, then record "order_approved": { "order", "founder" }');
  }
  return { problems, count: items.size, base };
}

if (process.argv[1]?.endsWith('support-guide-review.mjs')) {
  const option = (name, fallback) => (process.argv.includes(name) ? process.argv[process.argv.indexOf(name) + 1] : fallback);
  try {
    const sha = git('rev-parse', '--verify', `${option('--sha', 'HEAD')}^{commit}`).trim();
    const { problems, count, base } = review(sha, option('--pushed', 'refs/remotes/origin/main'));
    if (problems.length) {
      console.error(`support guide review: ${problems.length} open since ${base.slice(0, 9)}\n- ${problems.join('\n- ')}\nCompare each with ${GUIDE}, fix the guide where it is wrong, and answer it in ${LEDGER}.`);
      process.exit(1);
    }
    console.log(`support guide review: ok, ${count} reviewed since ${base.slice(0, 9)}`);
  } catch (e) {
    console.error(`support guide review: cannot tell: ${e.message}`);
    process.exit(2);
  }
}
