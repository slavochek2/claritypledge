#!/usr/bin/env node
// P1975: the commit check's "Opening download" step.
//
// Says how much room the opening download (the entry file and what it statically imports) has under the
// build's limit, from the result the check's OWN build wrote to a path only that check knows
// (src/pwa/entry-size-budget.ts, ENTRY_SIZE_REPORT_PATH). It never looks at the build folder, so it cannot
// print a number from an older build or from another session's build in the same checkout.
//
// Usage: node opening-size-report.mjs <none|failed|nofile|passed> [result-path]
//   none    this check ran no build       -> not measured, no size
//   failed  this check's Build step failed -> no size (the step's own output says why, and holds the size
//                                            when the failure was going over the limit)
//   nofile  the build passed, but the check could not make a file for its result -> not measured, no size
//   passed  this check's build passed     -> the size and the room, or one information line when the
//                                            result is absent or unusable (a branch from before P1975)
// Exit: 0 printed, nothing to count · 3 printed a warning the caller counts. It never exits otherwise
// on purpose: this step must not block a commit.
import { readFileSync, realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

/** Under this much room the step warns. An engineering default for a warning, not a budget. */
export const LOW_ROOM_BYTES = 5 * 1024;

const kb = (bytes) => (bytes / 1024).toFixed(1);
/** Rounded DOWN to 0.1 KB, so the line never shows more room than there is. */
const kbDown = (bytes) => (Math.floor((bytes * 10) / 1024) / 10).toFixed(1);
const wholeBytes = (n) => Number.isInteger(n) && n >= 0;
/** The room as shown. Under 0.1 KB it is given in bytes: "0.0 KB of room" would read as none left. */
const roomShown = (room) => (room > 0 && kbDown(room) === '0.0' ? `${room} ${room === 1 ? 'byte' : 'bytes'}` : `${kbDown(room)} KB`);

/** The total and limit from a result file, or null when it is absent, unreadable or not a complete result. */
export function readResult(path) {
  if (!path) return null;
  try {
    const r = JSON.parse(readFileSync(path, 'utf8'));
    if (!r || !wholeBytes(r.total) || !wholeBytes(r.limit) || r.limit === 0) return null;
    return { total: r.total, limit: r.limit };
  } catch {
    return null;
  }
}

/** What the step prints, and whether one of the lines is a warning. */
export function openingSizeReport(build, path) {
  if (build === 'none') {
    return { lines: ['Opening download: not measured, this check ran no build.'], warn: false };
  }
  if (build === 'failed') {
    return { lines: ['Opening download: no size shown, the Build step failed (its output above says why).'], warn: false };
  }
  if (build === 'nofile') {
    return {
      lines: ["Opening download: not measured, the check could not make a temporary file for the build's result."],
      warn: false,
    };
  }
  if (build !== 'passed') {
    return { lines: [`Opening download: not measured (build state "${build}" is not one this step knows).`], warn: false };
  }
  const result = readResult(path);
  if (!result) {
    return {
      lines: [
        "Opening download: this branch's build recorded no size (a branch from before P1975 records none; otherwise the build could not read its own files or write the result).",
      ],
      warn: false,
    };
  }
  const room = result.limit - result.total;
  if (room < 0) {
    return {
      lines: [
        `Opening download (this branch's build): ${kb(result.total)} KB of ${kb(result.limit)} KB, over the limit by ${(-room).toLocaleString('en-US')} ${room === -1 ? 'byte' : 'bytes'}.`,
        '⚠ The opening is over its limit, so the production build fails and the live site stays on the old version.',
      ],
      warn: true,
    };
  }
  const lines = [
    `Opening download (this branch's build): ${kb(result.total)} KB of ${kb(result.limit)} KB, ${roomShown(room)} of room.`,
  ];
  if (room >= LOW_ROOM_BYTES) return { lines, warn: false };
  lines.push(
    `⚠ Under ${kb(LOW_ROOM_BYTES)} KB of room. The production build has read 1 to 2 KB higher than a local one (P1917),`,
    '  and a build over the limit leaves the live site on the old version. Move code out of the opening (P1854),',
    '  or ask the founder about the limit.',
  );
  return { lines, warn: true };
}

/**
 * True when this file is the script being run. Both sides are resolved to the real path: Node resolves this
 * module's own address through symlinks and leaves argv as typed, so comparing them as given made the step
 * print nothing and exit 0 when it was started through a symlinked folder.
 */
function runAsScript() {
  try {
    return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}

if (runAsScript()) {
  const yellow = process.env.NO_COLOR ? ['', ''] : ['\u001b[1;33m', '\u001b[0m'];
  const { lines, warn } = openingSizeReport(process.argv[2] ?? 'none', process.argv[3]);
  for (const line of lines) console.log(line.startsWith('⚠') || line.startsWith('  ') ? `${yellow[0]}${line}${yellow[1]}` : line);
  process.exit(warn ? 3 : 0);
}
