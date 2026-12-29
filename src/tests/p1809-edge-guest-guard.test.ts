// P1809: every edge function that accepts a user token refuses a held account (guest) unless the meeting needs it.
// The list of functions is DERIVED from supabase/functions at run time; nothing here names the functions that must be guarded.
import { describe, it, expect } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { GUEST_ALLOWED } from '../../supabase/functions/_shared/guest-allow-list'
import { claimsHeldAccount, denyHeldAccount, guestNotAllowed, isHeldAccount } from '../../supabase/functions/_shared/guest'

const FUNCTIONS_DIR = path.resolve(__dirname, '../../supabase/functions')

/** Every directory under supabase/functions that holds an index.ts, minus the shared folder. */
function functionNames(): string[] {
  return fs
    .readdirSync(FUNCTIONS_DIR, { withFileTypes: true })
    .filter((e) => e.isDirectory() && e.name !== '_shared' && fs.existsSync(path.join(FUNCTIONS_DIR, e.name, 'index.ts')))
    .map((e) => e.name)
}

/** The non-test source of one function (every .ts file in its folder, tests excluded). */
function sourceOf(name: string): string {
  const dir = path.join(FUNCTIONS_DIR, name)
  return fs
    .readdirSync(dir)
    .filter((f) => f.endsWith('.ts') && !/\.test\.ts$/.test(f) && !f.endsWith('.test-util.ts'))
    .map((f) => fs.readFileSync(path.join(dir, f), 'utf8'))
    .join('\n')
}

// The ways a function takes a user token. Each is a separate recognition path; each has a known member below.
const TOKEN_WAYS: Record<string, RegExp> = {
  'auth.getUser(': /\bauth\.getUser\(/,
  getUserId: /\bgetUserId\b/,
  authUser: /\bauthUser\b|\bauthUserOrResponse\b/,
  'bearer helper': /\bbearerUserId\b|\brunUserMode\b/,
}
const acceptsUserToken = (src: string) => Object.values(TOKEN_WAYS).some((re) => re.test(src))
// Either it checks the verified user itself, or its one entry point is the members-only `serve` (and no other entry point exists).
const callsGuard = (src: string) =>
  (/_shared\/guest\.ts/.test(src) && /\b(isHeldAccount|denyHeldAccount)\(/.test(src)) ||
  (/import \{[^}]*\bserve\b[^}]*\} from '\.\.\/_shared\/members-only-serve\.ts'/.test(src) && /^serve\(/m.test(src) && !/\bDeno\.serve\(/.test(src))

describe('P1809 edge functions deny guests by default', () => {
  const names = functionNames()

  it('finds the functions (a parser that finds nothing cannot pass)', () => {
    expect(names.length).toBeGreaterThan(20)
    for (const known of ['call-pass', 'generate-banner', 'meeting-invite', 'clarify-draft', 'chat-media']) expect(names).toContain(known)
  })

  it('recognises a known member for every way a function takes a user token', () => {
    const known: Record<string, string> = {
      'auth.getUser(': 'generate-banner',
      getUserId: 'meeting-invite',
      authUser: 'clarify-draft',
      'bearer helper': 'chat-media',
    }
    for (const [way, fn] of Object.entries(known)) expect(TOKEN_WAYS[way]!.test(sourceOf(fn)), `${way} in ${fn}`).toBe(true)
  })

  it('does not take public or secret-only functions for user-token functions', () => {
    for (const fn of ['stripe-webhook', 'email-stop', 'event-email-link', 'call-request-link', 'dispatch-event-emails', 'generate-agent-banner']) {
      expect(names).toContain(fn)
      expect(acceptsUserToken(sourceOf(fn)), fn).toBe(false)
    }
  })

  it('every function that accepts a user token calls the guard or is on the allow-list', () => {
    const offenders = names.filter((n) => {
      const src = sourceOf(n)
      return acceptsUserToken(src) && !callsGuard(src) && !(n in GUEST_ALLOWED)
    })
    expect(offenders, `no guest guard and not on the allow-list: ${offenders.join(', ')}`).toEqual([])
  })

  it('an allow-listed function really accepts a user token, does not also call the guard, and gives a reason', () => {
    for (const [fn, reason] of Object.entries(GUEST_ALLOWED)) {
      expect(names, `${fn} is on the allow-list but is not a function`).toContain(fn)
      const src = sourceOf(fn)
      expect(acceptsUserToken(src), `${fn} does not accept a user token: remove it from the allow-list`).toBe(true)
      expect(callsGuard(src), `${fn} is on the allow-list and also calls the guard`).toBe(false)
      expect(reason.length).toBeGreaterThan(40)
    }
  })

  it('known members of each side: guarded and allowed', () => {
    for (const fn of ['generate-banner', 'meeting-invite', 'send-event-emails', 'stripe-checkout']) expect(callsGuard(sourceOf(fn)), fn).toBe(true)
    for (const fn of ['call-pass', 'chat-media', 'chat-voice', 'transcribe-slice']) expect(fn in GUEST_ALLOWED, fn).toBe(true)
  })
})

describe('P1809 guest helpers', () => {
  const cors = { 'Access-Control-Allow-Origin': '*' }
  const req = (auth?: string) => new Request('https://x.test/fn', { method: 'POST', headers: auth ? { Authorization: auth } : {} })

  it('isHeldAccount only trusts is_anonymous === true', () => {
    expect(isHeldAccount({ is_anonymous: true })).toBe(true)
    expect(isHeldAccount({ is_anonymous: false })).toBe(false)
    expect(isHeldAccount({})).toBe(false)
    expect(isHeldAccount(null)).toBe(false)
  })

  it('guestNotAllowed is a 403 guest_not_allowed with the cors headers', async () => {
    const r = guestNotAllowed(cors)
    expect(r.status).toBe(403)
    expect(await r.json()).toEqual({ error: 'guest_not_allowed' })
    expect(r.headers.get('Access-Control-Allow-Origin')).toBe('*')
  })

  it('denyHeldAccount answers 403 for a verified held account and null for everyone else', async () => {
    expect((await denyHeldAccount(req('Bearer t'), cors, async () => ({ is_anonymous: true })))?.status).toBe(403)
    expect(await denyHeldAccount(req('Bearer t'), cors, async () => ({ is_anonymous: false }))).toBeNull()
    expect(await denyHeldAccount(req('Bearer t'), cors, async () => null)).toBeNull() // invalid token: the function's own 401
    expect(await denyHeldAccount(req(), cors, async () => ({ is_anonymous: true }))).toBeNull() // no token: nothing to verify
  })

  it('does not decide from the token text: only the verifier decides', async () => {
    const claimsLookAnonymous = 'Bearer eyJhbGciOiJIUzI1NiJ9.' + btoa(JSON.stringify({ is_anonymous: true })) + '.sig' // gitleaks:allow
    expect(await denyHeldAccount(req(claimsLookAnonymous), cors, async () => ({ is_anonymous: false }))).toBeNull()
  })

  it('claimsHeldAccount reads the claim, and answers false for anything it cannot read', () => {
    const jwt = (claims: unknown) => `Bearer h.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.s`
    expect(claimsHeldAccount(req(jwt({ is_anonymous: true, name: 'Анна ✓' })))).toBe(true)
    for (const other of [jwt({ is_anonymous: false }), jwt({ role: 'service_role' }), jwt(null), 'Bearer not-a-token', 'Bearer a.%%%.c', undefined]) {
      expect(claimsHeldAccount(req(other)), String(other)).toBe(false)
    }
  })
})
