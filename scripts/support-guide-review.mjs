#!/usr/bin/env node
/**
 * P1879: refuses a push while something new has not been compared with docs/support-guide.md.
 *
 *   node scripts/support-guide-review.mjs [--sha SHA]   exit 1 and a list when something is open, 2 when it cannot tell
 *
 * What must be reviewed is worked out from git, never typed: since `reviewed_through` in
 * docs/support-guide-review.json, every new [product] decision, and every P-number (or single commit without one)
 * that changed what a member sees. The session that pushes answers each one in `reviewed`:
 *
 *   "<id>": { "at": "<commit it was reviewed at>", "guide": "changed" | "no change", "why": "<one sentence>" }
 *
 * `at` must be the newest commit of that item, so later work under the same number is reviewed again.
 * Facts are fixed in the guide by the agent. The order under "What we put first" is the founder's: a change to it
 * needs `order_approved` with the new order's text and the founder's words.
 * Limit: it proves that each item was answered, not that the answer is right. /weekly asks Support itself.
 */
import { execFileSync } from 'node:child_process';

const LEDGER = 'docs/support-guide-review.json';
const GUIDE = 'docs/support-guide.md';
const DECISIONS = 'docs/decisions.md';
// The generated guide modules are the guide itself, so they are not new work.
const MEMBER_PATHS = ['src/app', 'src/components', 'supabase/functions', ':!supabase/functions/_shared/support-*.generated.ts', ':!src/app/pages/prototypes', ':!src/app/tree', ':!**/*.test.ts', ':!**/*.test.tsx'];

class CannotTell extends Error {}
const git = (...args) => {
  try {
    return execFileSync('git', args, { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] });
  } catch (e) {
    throw new CannotTell(`git ${args[0]} failed: ${String(e.stderr || e.message).trim().split('\n')[0]}`);
  }
};

const productHeadings = (text) => [...text.matchAll(/^## (\d{4}-\d{2}-\d{2} \[product\]: .+)$/gm)].map((m) => m[1].trim());
export const priorities = (guide) => {
  const list = guide.match(/^# What we put first$([\s\S]*?)(?=^# )/m)?.[1].match(/^\d+\. .+$/gm);
  if (!list) throw new CannotTell(`${GUIDE} has no "What we put first" list`);
  return list.join('\n');
};

/** id -> the newest commit it must be reviewed at. */
export function itemsSince(base, sha) {
  const items = new Map();
  const now = productHeadings(git('show', `${sha}:${DECISIONS}`));
  if (now.length === 0) throw new CannotTell(`no [product] entry found in ${DECISIONS}`);
  const before = new Set(productHeadings(git('show', `${base}:${DECISIONS}`)));
  for (const h of now) if (!before.has(h)) items.set(h, null);
  for (const line of git('log', '--no-merges', '--format=%H%x09%s', `${base}..${sha}`, '--', ...MEMBER_PATHS).split('\n').filter(Boolean)) {
    const [commit, subject] = line.split('\t');
    const ids = [...new Set([...subject.matchAll(/\bp(\d{2,5})\b/gi)].map((m) => `P${m[1]}`))];
    for (const id of ids.length ? ids : [commit.slice(0, 12)]) if (!items.has(id)) items.set(id, { commit, subject });
  }
  return items;
}

export function review(sha) {
  let ledger;
  try {
    ledger = JSON.parse(git('show', `${sha}:${LEDGER}`));
  } catch (e) {
    throw e instanceof CannotTell ? e : new CannotTell(`${LEDGER} is not JSON: ${e.message}`);
  }
  const base = git('rev-parse', '--verify', `${ledger.reviewed_through}^{commit}`).trim();
  try { git('merge-base', '--is-ancestor', base, sha); } catch { throw new CannotTell(`reviewed_through ${base.slice(0, 9)} is not part of this history`); }
  const problems = [];
  const guideChanged = git('diff', '--name-only', base, sha, '--', GUIDE).trim() !== '';
  const items = itemsSince(base, sha);
  for (const [id, newest] of items) {
    const r = ledger.reviewed?.[id];
    const what = newest ? `${id} (${newest.commit.slice(0, 9)} ${newest.subject})` : id;
    if (!r) problems.push(`not reviewed: ${what}`);
    else if (!['changed', 'no change'].includes(r.guide) || String(r.why ?? '').trim().length < 15) problems.push(`needs "guide" (changed / no change) and a "why": ${what}`);
    else if (newest && !newest.commit.startsWith(String(r.at ?? '-').padEnd(7, '-'))) problems.push(`newer work since its review: ${what}`);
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
  const at = process.argv.indexOf('--sha');
  try {
    const sha = git('rev-parse', '--verify', `${at === -1 ? 'HEAD' : process.argv[at + 1]}^{commit}`).trim();
    const { problems, count, base } = review(sha);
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
