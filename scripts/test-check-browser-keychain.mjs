#!/usr/bin/env node
// Tests for check-browser-keychain.mjs. Run: node scripts/test-check-browser-keychain.mjs
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { needsFlag, refuseKeychainLaunch } from './check-browser-keychain.mjs';

const launch = (extra = '') => `const p = spawn(exe, ['--headless=new', '--remote-debugging-port=0'${extra}]);\n`;
const cases = [
  ['the incident shape', 'e2e/helpers/a.ts', launch(), true],
  ['the same with the flag', 'e2e/helpers/a.ts', launch(", '--use-mock-keychain'"), false],
  ['flag only in a comment', 'e2e/a.ts', `// needs --use-mock-keychain\n${launch()}`, true],
  ['exempt with a reason', 'scripts/a.mjs', `// keychain-ok: reads saved logins\n${launch()}`, false],
  ['exempt without a reason', 'scripts/a.mjs', `// keychain-ok:\n${launch()}`, true],
  ['Playwright launch with a debugging port', 'e2e/a.ts', "await chromium.launch({ args: ['--remote-debugging-port=9222'] });", false],
  ['Playwright launch beside an unrelated command', 'e2e/a.ts', "execSync('git status'); await chromium.launch({ args: ['--remote-debugging-port=1'] });", false],
  ['regular expression exec', 'scripts/a.ts', "const m = /--user-data-dir=(.*)/.exec(argv);", false],
  ['flag only in a trailing comment', 'e2e/a.ts', `${launch().trimEnd()} // TODO --use-mock-keychain`, true],
  ['flag only in a comment without a space', 'e2e/a.ts', `${launch().trimEnd()} //--use-mock-keychain`, true],
  ['flag only in a block comment', 'e2e/a.ts', `/* --use-mock-keychain */ ${launch()}`, true],
  ['headless soffice from python', 'scripts/a.py', "subprocess.run(['soffice', '--headless'])", false],
  ['headless chrome only', 'scripts/a.mjs', "spawn(chromePath, ['--headless=new', url])", true],
  ['python launch', 'scripts/a.py', "subprocess.Popen([exe, '--user-data-dir=/tmp/x'])", true],
  ['shell launch', 'scripts/a.sh', '"$CHROME" --headless --user-data-dir="$TMP" "$URL"', true],
  ['shell, playwright-mcp setup', 'scripts/a.sh', 'claude mcp add playwright -- npx @playwright/mcp@latest --headless', false],
  ['shell, another tool', 'scripts/a.sh', 'soffice --headless --convert-to pdf x.docx', false],
  ['spawn of something else', 'scripts/a.mjs', "spawn('git', ['status'])", false],
  ['markdown is not code', 'docs/a.md', launch(), false],
];
for (const [name, file, text, want] of cases) assert.equal(needsFlag(file, text), want, name);

// End to end, in a throwaway repository: exit codes for the tree scan and for --staged.
const script = fileURLToPath(new URL('./check-browser-keychain.mjs', import.meta.url));
const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'keychain-check-'));
// A git hook exports GIT_DIR and GIT_INDEX_FILE; without this the test would write to the real index.
const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('GIT_')));
env.GIT_CEILING_DIRECTORIES = fs.realpathSync(os.tmpdir());
const git = (...a) => execFileSync('git', a, { cwd: repo, env });
const run = (cwd, ...a) => spawnSync(process.execPath, [script, ...a], { cwd, env, encoding: 'utf8' });
try {
  assert.equal(run(repo).status, 2, 'outside a repository it says it could not check');
  git('init', '-q');
  fs.mkdirSync(path.join(repo, 'e2e'));
  const file = path.join(repo, 'e2e', 'a b.ts');
  fs.writeFileSync(file, launch());
  const tree = run(repo);
  assert.equal(tree.status, 1, 'an untracked bad file is refused');
  assert.match(tree.stderr, /e2e\/a b\.ts/);
  const mac = { platform: 'darwin', env: {} };
  assert.throws(() => refuseKeychainLaunch(repo, mac), /use-mock-keychain/, 'the Playwright hook refuses');
  refuseKeychainLaunch(repo, { ...mac, platform: 'linux' });
  refuseKeychainLaunch(repo, { ...mac, env: { TEST_WORKER_INDEX: '0' } });
  fs.symlinkSync(os.tmpdir(), path.join(repo, 'e2e', 'dir.ts'));
  assert.equal(run(repo).status, 1, 'a link to a directory does not stop the scan');
  fs.rmSync(path.join(repo, 'e2e', 'dir.ts'));
  assert.equal(run(repo, '--staged').status, 0, 'nothing staged');
  git('add', '--', 'e2e/a b.ts');
  fs.writeFileSync(file, launch(", '--use-mock-keychain'"));
  assert.equal(run(repo, '--staged').status, 1, '--staged reads the index, not the fixed working file');
  assert.equal(run(repo).status, 0, 'the fixed working file passes');
  fs.rmSync(file);
  assert.equal(run(repo).status, 0, 'a deleted tracked file is skipped');
} finally {
  fs.rmSync(repo, { recursive: true, force: true });
}
console.log(`check-browser-keychain: all checks passed (${cases.length} shapes, plus end to end)`);
