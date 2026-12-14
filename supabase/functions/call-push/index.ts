import { createClient } from '@supabase/supabase-js';
import { handlePush, type PushDeps } from './handler.ts';
import { makeFcm, parseServiceAccount } from './fcm.ts';
import { makeWebPush, parseVapid } from '../_shared/web-push.ts';

// P1738 Part B: the ring and stop push. Called only by the chat_calls trigger (pg_net), with the gateway JWT
// (vault chat_call_anon_key) and the shared secret (vault chat_call_push_secret). Never in no-verify-jwt-functions.txt.
//
// Secrets: FIREBASE_SERVICE_ACCOUNT_JSON (the Firebase project's service account; server-side only, never logged),
// CALL_PUSH_SECRET (equals the vault's chat_call_push_secret, at least 32 characters).
// P1812 (optional): VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, VAPID_SUBJECT for browser push.

const SUPABASE_URL = Deno.env.get('SUPABASE_URL') ?? '';
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
const CALL_PUSH_SECRET = Deno.env.get('CALL_PUSH_SECRET') ?? '';
const sa = parseServiceAccount(Deno.env.get('FIREBASE_SERVICE_ACCOUNT_JSON') ?? '');

const ready = !!(SUPABASE_URL && SUPABASE_SERVICE_ROLE_KEY && CALL_PUSH_SECRET.length >= 32 && sa);
const fcm = sa ? makeFcm(sa) : null;

// P1812 browser push: VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, VAPID_SUBJECT. All optional by design: without them ring and stop act as
// before and the 'messages' kind answers 503. The fallback is a variable (not a literal '') so scripts/check-edge-function-secrets.sh
// classes them optional; same pattern as send-message-alerts/alert-domain.ts. Never copy it for a secret a function cannot work without.
const NOT_SET = '';
const vapid = parseVapid({
  publicKey: Deno.env.get('VAPID_PUBLIC_KEY') ?? NOT_SET,
  privateKey: Deno.env.get('VAPID_PRIVATE_KEY') ?? NOT_SET,
  subject: Deno.env.get('VAPID_SUBJECT') ?? NOT_SET,
});
const web = vapid ? makeWebPush(vapid) : null;

// eslint-disable-next-line @typescript-eslint/no-explicit-any
let client: ReturnType<typeof createClient<any>> | null = null;
// Built on first use: createClient throws on an empty key, and a missing setting must still answer 503.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const service = () => (client ??= createClient<any>(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } }));

function originOf(url: string): string {
  try {
    return new URL(url).origin;
  } catch {
    return '';
  }
}

const deps: PushDeps = {
  config: ready ? { secret: CALL_PUSH_SECRET, ownOrigin: originOf(SUPABASE_URL) } : null,
  rpc: async (fn, args) => {
    const { data, error } = await service().rpc(fn, args);
    if (error) {
      const e = new Error('rpc');
      e.name = `rpc_${fn}_${error.code ?? 'error'}`;
      throw e;
    }
    return data;
  },
  web,
  send: (token, data, ttl) => (fcm ? fcm.send(token, data, ttl) : Promise.resolve('failed')),
  randomBytes: () => crypto.getRandomValues(new Uint8Array(32)),
  sha256: async (text) => new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))),
  log: (line) => console.log(line),
};

Deno.serve((req: Request) => handlePush(req, deps));
