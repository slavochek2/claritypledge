#!/usr/bin/env node
/**
 * Read emails from ops@claritypledge.com via IMAP
 * Usage:
 *   node scripts/read-ops-email.mjs             # List last 5 emails
 *   node scripts/read-ops-email.mjs --latest    # Show full body of latest email
 *   node scripts/read-ops-email.mjs --unread    # List all unread emails (headers)
 *   node scripts/read-ops-email.mjs --unread --body      # Unread with full bodies
 *   node scripts/read-ops-email.mjs --unread --mark-read       # Unread + mark as read
 *   node scripts/read-ops-email.mjs --unread --body --mark-read # Unread bodies + mark as read
 */

import tls from 'tls';
import { readFileSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';
import { keyringGet } from './lib/keyring.mjs';

const USAGE = `Usage: node scripts/read-ops-email.mjs [options]

Read emails from ops@claritypledge.com via IMAP.

Options:
  --latest     Show full body of latest email
  --unread     List all unread emails (headers)
  --body       Include full bodies (with --unread)
  --mark-read  Mark fetched unread emails as read
  -h, --help   Show this help message and exit
`;

const ALLOWED_FLAGS = new Set(['--latest', '--unread', '--body', '--mark-read', '--help', '-h']);
const args = process.argv.slice(2);

if (args.includes('--help') || args.includes('-h')) {
  process.stdout.write(USAGE);
  process.exit(0);
}

const unknownArgs = args.filter(a => !ALLOWED_FLAGS.has(a));
if (unknownArgs.length > 0) {
  process.stderr.write(`Unknown option: ${unknownArgs[0]}\n\n${USAGE}`);
  process.exit(2);
}

const showLatest = args.includes('--latest');
const showUnread = args.includes('--unread');
const withBody = args.includes('--body');
const markRead = args.includes('--mark-read');

const __dir = dirname(fileURLToPath(import.meta.url));
const envPath = join(__dir, '../.env.local');
let envRaw;
try {
  envRaw = readFileSync(envPath, 'utf8');
} catch (err) {
  process.stderr.write(`Error: cannot read ${envPath} (${err.code || err.message})\n`);
  process.exit(1);
}
const env = Object.fromEntries(
  envRaw.split('\n')
    .filter(l => l && !l.startsWith('#') && l.includes('='))
    .map(l => { const i = l.indexOf('='); return [l.slice(0,i).trim(), l.slice(i+1).trim()]; })
);
const HOST = 'w00dd4f1.kasserver.com';
const PORT = 993;
const USER = env.OPS_EMAIL;
// P1239: the mailbox password is a critical credential. It comes from the
// keychain behind a per-access authorization dialog, never from .env.local —
// and if that read is declined this throws rather than continuing unauthenticated.
const reason = process.env.KEYRING_REASON || 'read ops mailbox via read-ops-email.mjs';
const PASS = keyringGet('OPS_EMAIL_PASSWORD', reason);
async function main() {
  const socket = tls.connect({ host: HOST, port: PORT });
  let buf = '', seq = 0;
  const output = [];
  let unreadIds = [];

  await new Promise((resolve, reject) => {
    socket.setTimeout(15000);

    const send = (cmd) => {
      seq++;
      const tag = `T${seq}`;
      socket.write(`${tag} ${cmd}\r\n`);
      return tag;
    };

    let lastTag = '', state = 'init', fetchData = '';

    socket.on('data', d => {
      buf += d.toString();
      const lines = buf.split('\r\n');
      buf = lines.pop();

      for (const line of lines) {
        if (state === 'init' && line.includes('ready')) {
          lastTag = send(`LOGIN ${USER} "${PASS}"`);
          state = 'login';

        } else if (state === 'login' && line.startsWith(lastTag + ' OK')) {
          lastTag = send('SELECT INBOX');
          state = 'select';

        } else if (state === 'select') {
          const m = line.match(/\* (\d+) EXISTS/);
          if (m) output.push({ exists: parseInt(m[1]) });
          if (line.startsWith(lastTag + ' OK')) {
            const count = output.find(o => o.exists)?.exists || 0;
            if (count === 0) {
              console.log('📭 Inbox is empty');
              lastTag = send('LOGOUT');
              state = 'logout';
            } else if (showUnread) {
              lastTag = send('SEARCH UNSEEN');
              state = 'search';
            } else if (showLatest) {
              lastTag = send(`FETCH ${count} (BODY[HEADER.FIELDS (FROM SUBJECT DATE)] BODY[TEXT])`);
              state = 'fetch';
            } else {
              const from = Math.max(1, count - 4);
              lastTag = send(`FETCH ${from}:${count} (BODY[HEADER.FIELDS (FROM SUBJECT DATE)])`);
              state = 'fetch';
            }
          }

        } else if (state === 'search') {
          // * SEARCH 1 3 5 7  (or * SEARCH with no ids = none unread)
          if (line.startsWith('* SEARCH')) {
            const ids = line.replace('* SEARCH', '').trim().split(/\s+/).filter(Boolean);
            unreadIds = ids;
          }
          if (line.startsWith(lastTag + ' OK')) {
            if (unreadIds.length === 0) {
              console.log('📭 No unread emails');
              lastTag = send('LOGOUT');
              state = 'logout';
            } else {
              const idSet = unreadIds.join(',');
              const fields = withBody
                ? '(BODY[HEADER.FIELDS (FROM SUBJECT DATE)] BODY[TEXT])'
                : '(BODY[HEADER.FIELDS (FROM SUBJECT DATE)])';
              lastTag = send(`FETCH ${idSet} ${fields}`);
              state = 'fetch';
            }
          }

        } else if (state === 'fetch') {
          if (line.startsWith(lastTag + ' OK')) {
            output.push({ fetch: fetchData });
            if (markRead && unreadIds.length > 0) {
              lastTag = send(`STORE ${unreadIds.join(',')} +FLAGS (\\Seen)`);
              state = 'store';
            } else {
              lastTag = send('LOGOUT');
              state = 'logout';
            }
          } else {
            // Capture every response line until the tagged OK, including the
            // message body literal that follows a {N} octet count. The prior
            // `* `-prefix filter dropped that payload, so bodies never printed.
            fetchData += line + '\n';
          }

        } else if (state === 'store') {
          if (line.startsWith(lastTag + ' OK')) {
            lastTag = send('LOGOUT');
            state = 'logout';
          }

        } else if (state === 'logout' && line.includes('BYE')) {
          socket.destroy();
          resolve();
        }

        // Error handling
        if (line.startsWith(lastTag + ' NO') || line.startsWith(lastTag + ' BAD')) {
          socket.destroy();
          reject(new Error(line));
        }
      }
    });

    socket.on('timeout', () => { socket.destroy(); reject(new Error('Timeout')); });
    socket.on('error', reject);
  });

  // Display
  const fetchResult = output.find(o => o.fetch)?.fetch || '';
  if (fetchResult) {
    const label = showUnread
      ? `📬 ops@claritypledge.com — ${unreadIds.length} unread`
      : '📬 ops@claritypledge.com';
    console.log(label + '\n');
    console.log(fetchResult);
    if (markRead && unreadIds.length > 0) {
      console.log(`\n✅ Marked ${unreadIds.length} email(s) as read`);
    }
  }
}

main().catch(console.error);
