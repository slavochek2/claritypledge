import { createClient } from '@supabase/supabase-js';
import { buildCorsHeaders } from '../_shared/cors.ts';
import { extractClientIp, hashIp } from '../_shared/hash-ip.ts';
import { SUPABASE_ANON_KEY, SUPABASE_SERVICE_ROLE_KEY, SUPABASE_URL } from '../_shared/supabase-env.ts';
import { type Allowance, callerOf, handleTranslateContent, type Kept, TRANSLATOR } from './handler.ts';
import { type ReaderDb, readSource } from './read.ts';
import { translateWithMicrosoft } from './service.ts';

// P1945 B: "Translate" under a story, a point, a message, a letter or an agreement. handler.ts decides, read.ts reads with the
// reader's own rights, service.ts asks the translation service. The service role is used only for the saved public
// translations and the count of characters. Open to a meeting's guest (_shared/guest-allow-list.ts) and to people signed out.

// Free tier: past 2,000,000 characters a month the service refuses, it never bills. Registered in .private/docs/edge-function-secrets.md.
// Until the key is set the button answers "couldn't translate"; it must not hold back a deploy (deploy-functions.sh reads `?? ''` as required).
const OFF = 'not-configured';
const KEY = Deno.env.get('AZURE_TRANSLATOR_KEY') ?? OFF;
const IP_SALT = Deno.env.get('IP_HASH_SECRET') ?? '';
const REGION = Deno.env.get('AZURE_TRANSLATOR_REGION') ?? OFF;

const service = () => createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });
const log = (line: string) => console.log(line);

async function call(fn: string, args: Record<string, unknown>): Promise<unknown> {
  const { data, error } = await service().rpc(fn, args);
  if (error) throw new Error(`${fn}: ${error.code}`);
  return data;
}

/** The database as the reader: every rule about who may read what is the database's own. A refusal reads as "nothing there". */
function asReader(authorization: string): ReaderDb {
  const db = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, { global: { headers: { Authorization: authorization } }, auth: { persistSession: false } });
  const REFUSED = new Set(['42501', 'PGRST116', 'PGRST301', '22P02']);
  const answer = <T>(r: { data: unknown; error: { code?: string } | null }, none: T): T => {
    if (r.error && !REFUSED.has(r.error.code ?? '')) throw new Error(`read: ${r.error.code}`);
    return (r.error ? none : r.data ?? none) as T;
  };
  return {
    row: async (table, columns, id) => answer(await db.from(table).select(columns).eq('id', id).maybeSingle(), null),
    rows: async (table, columns, where) => answer(await db.from(table).select(columns).match(where).limit(100), []),
    rpc: async (fn, args) => answer(await db.rpc(fn, args), null),
  };
}

const bearer = (req: Request) => req.headers.get('Authorization') || `Bearer ${SUPABASE_ANON_KEY}`;

Deno.serve((req: Request) =>
  handleTranslateContent(req, {
    cors: buildCorsHeaders(req),
    ready: !!(SUPABASE_URL && SUPABASE_ANON_KEY && SUPABASE_SERVICE_ROLE_KEY && IP_SALT),
    caller: async (r) => {
      const token = bearer(r).replace(/^Bearer\s+/i, '');
      // The salt is a secret of the server, so the stored hash cannot be turned back into an address by trying them all.
      const address = () => hashIp(extractClientIp(r), `translate:${IP_SALT}`);
      if (token === SUPABASE_ANON_KEY) return { ip: await address() };
      const { data: { user } } = await createClient(SUPABASE_URL, SUPABASE_ANON_KEY).auth.getUser(token);
      return user ? callerOf(user, async (id) => await call('_held_in_meeting', { p_uid: id }) === true, address) : null;
    },
    read: (r, ask) => readSource(asReader(bearer(r)), ask),
    kept: async (kind, id, hash, target) =>
      (await call('kept_content_translation', { p_kind: kind, p_id: id, p_hash: hash, p_target: target, p_translator: TRANSLATOR }) as Kept[])[0] ?? null,
    keep: async (kind, id, hash, target, kept) => {
      await call('keep_content_translation', {
        p_kind: kind, p_id: id, p_hash: hash, p_target: target, p_translator: TRANSLATOR, p_source_language: kept.source_language, p_body: kept.body,
      });
    },
    take: async (who, characters) => {
      const said = await call('take_translation_allowance', {
        p_profile: 'profile' in who ? who.profile : null, p_ip_hash: 'ip' in who ? who.ip : null, p_characters: characters,
      });
      if (said !== 'ok' && said !== 'day' && said !== 'month') throw new Error('unexpected allowance'); // cannot decide: refuse
      return said satisfies Allowance;
    },
    translate: (text, language) => translateWithMicrosoft({ key: KEY === OFF ? '' : KEY, region: REGION === OFF ? '' : REGION }, text, language, log),
    log,
  }),
);
