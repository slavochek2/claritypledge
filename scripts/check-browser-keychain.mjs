/**
 * @file check-browser-keychain.mjs (no shebang: the Vite config loader cannot bundle one, P1480 test)
 * Refuses code that starts a Chromium by hand without `--use-mock-keychain`. On macOS such a browser
 * opens a "Safe Storage" password dialog on the founder's screen, with nothing saying who asked.
 * Playwright's own launch adds the flag; a spawn() does not (2026-12-14: three dialogs from one e2e helper).
 *
 *   node scripts/check-browser-keychain.mjs            every code file under e2e/ and scripts/, untracked too
 *   node scripts/check-browser-keychain.mjs --staged   staged content only (pre-commit)
 *
 * Exit 0 clean, 1 refused, 2 could not check. The Playwright configs call refuseKeychainLaunch() before any
 * browser starts. Escape hatch for a launch that needs the real keychain, such as the installed Google
 * Chrome with its saved logins: a comment `keychain-ok: <reason>` in the file.
 *
 * Text heuristic, per file, tuned to miss rather than to block good work. Missed: a file that also holds a
 * Playwright launch or a second launch with the flag, switches and spawn in different files, a shell launch
 * that passes only --headless.
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const CODE = /\.(ts|tsx|mts|cts|js|mjs|cjs|jsx|py|sh)$/;
const SHELL = /\.sh$/;
// Switches only a hand-started browser needs. `--headless` belongs to other tools too (soffice,
// playwright-mcp), so it counts only in a file that names the browser, and never in shell.
const SWITCH = /--(remote-debugging-(port|pipe)|user-data-dir)\b/;
const HEADLESS = /--headless\b/;
const BROWSER = /chrom(e|ium)/i;
// Not `.exec(`: that is nearly always a regular expression.
const STARTS_PROCESS = /\b(spawn|spawnSync|execSync|execFile|execFileSync|execa|Popen|subprocess|create_subprocess_exec)\b|(?<!\.)\bexec\(|\bos\.system\(/;
// Playwright adds the flag itself.
const PLAYWRIGHT_LAUNCH = /\bchromium\.launch|\blaunchPersistentContext\b/;
const FLAG = /--use-mock-keychain\b/;
const EXEMPT = /keychain-ok:[ \t]*\S/;
// This checker and its test spell out the bad shape on purpose.
const SELF = new Set(['scripts/check-browser-keychain.mjs', 'scripts/test-check-browser-keychain.mjs']);

/** Drops comments, so a comment that names the flag cannot stand in for passing it. */
function withoutComments(text) {
  return text.split('\n')
    .map((line) => line.replace(/\/\*.*?\*\//g, ''))
    .filter((line) => !/^\s*(\/\/|\/?\*|#)/.test(line))
    .map((line) => line.replace(/\s(\/\/|#\s).*$/, ''))
    .join('\n');
}

export function needsFlag(file, text) {
  if (!CODE.test(file) || EXEMPT.test(text)) return false;
  const code = withoutComments(text);
  if (FLAG.test(code)) return false;
  if (SHELL.test(file)) return SWITCH.test(code);
  return (SWITCH.test(code) || (HEADLESS.test(code) && BROWSER.test(code)))
    && STARTS_PROCESS.test(code) && !PLAYWRIGHT_LAUNCH.test(code);
}

function git(root, args) {
  return execFileSync('git', args, { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
}

export function findLaunches(root, { staged = false } = {}) {
  const args = staged
    ? ['diff', '--cached', '--name-only', '-z', '--diff-filter=du']
    : ['ls-files', '-z', '--cached', '--others', '--exclude-standard', '--', 'e2e', 'scripts'];
  const bad = [];
  for (const file of new Set(git(root, args).split('\0'))) {
    if (!CODE.test(file) || SELF.has(file)) continue;
    let text;
    if (staged) text = git(root, ['show', `:${file}`]);
    else {
      const full = path.join(root, file);
      if (!fs.statSync(full, { throwIfNoEntry: false })?.isFile()) continue; // deleted, or a link to a directory
      text = fs.readFileSync(full, 'utf8');
    }
    if (needsFlag(file, text)) bad.push(file);
  }
  return bad;
}

export function refusal(files) {
  return [
    'These files start a browser without --use-mock-keychain. On macOS that opens a password dialog on the founder\'s screen:',
    ...files.map((f) => `  ${f}`),
    "Add '--use-mock-keychain' to the browser's arguments, or launch it through Playwright.",
    'If it must read the real keychain (the installed Google Chrome), add a comment: keychain-ok: <reason>',
  ].join('\n');
}

/**
 * For the Playwright configs. Only macOS shows the dialog; workers load the config again, so they skip it.
 * If the scan itself fails (no git), it warns and lets the tests run: a miss costs one dialog.
 */
export function refuseKeychainLaunch(root = fileURLToPath(new URL('..', import.meta.url)), { platform = process.platform, env = process.env } = {}) {
  if (platform !== 'darwin' || env.TEST_WORKER_INDEX !== undefined) return;
  let bad;
  try { bad = findLaunches(root); } catch (error) {
    console.warn(`check-browser-keychain: not checked: ${error.message}`);
    return;
  }
  if (bad.length) throw new Error(refusal(bad));
}

if (process.argv[1] && fs.existsSync(process.argv[1]) && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const root = git(process.cwd(), ['rev-parse', '--show-toplevel']).trim();
    const bad = findLaunches(root, { staged: process.argv.includes('--staged') });
    if (bad.length) { console.error(refusal(bad)); process.exitCode = 1; }
  } catch (error) {
    console.error(`check-browser-keychain: could not check: ${error.message}`);
    process.exitCode = 2;
  }
}
