# Authentication Architecture

> **Last verified against code: 2026-09-01** (P742). Every statement below was checked against
> `src/auth/`, `src/app/data/api.ts`, `src/App.tsx`, `src/app/pages/clarity-live-page.tsx` and
> `supabase/migrations/` on that date. Sections marked *(infra — not code-verifiable)* describe
> dashboard/SMTP configuration that cannot be confirmed from the repo.

## Overview

The Clarity Pledge uses magic link authentication and Google OAuth via Supabase Auth. Email delivery is handled by Brevo SMTP (configured in the Supabase dashboard).

**Key principle:** The auth system uses a **Reader-Writer pattern** to prevent race conditions that plagued earlier implementations.

**Two user states, not three (P396, 2026-02-19):** a person is either a **verified account** (Supabase auth session + `profiles` row, `is_verified = true`) or an **anonymous guest** (no auth session, no `profiles` row). The former "unverified profile" middle state is no longer reachable — see [Guests](#guests-live-participants-without-an-account).

---

## Reader-Writer Pattern (CRITICAL)

### The Problem

Early implementations had race conditions where:
- Multiple components tried to create profiles simultaneously
- Auth state observers triggered database writes
- "Profile Not Found" errors appeared during signup

### The Solution

Strict separation between reading and writing auth state:

| Role | Component | Responsibilities |
|------|-----------|------------------|
| **Reader** | `AuthContext.tsx` (`AuthProvider` + `useAuth`) | Observe auth state, fetch profiles. NEVER writes to `profiles`. |
| **Writer** | `AuthCallbackPage.tsx` | Handle magic link / OAuth callback, create profiles, run post-auth actions, manage redirects. |

`useAuth.ts` is a one-line re-export of `useAuth` from `AuthContext.tsx`, kept for backward compatibility.

---

## Components

### Reader: AuthProvider / useAuth

Location: [src/auth/AuthContext.tsx](../../src/auth/AuthContext.tsx) (re-exported by [src/auth/useAuth.ts](../../src/auth/useAuth.ts))

```typescript
import { useAuth } from '@/auth';

const { user, session, isLoading, sessionChecked, signOut, refreshProfile } = useAuth();
```

**Responsibilities:**
- `initSession()` calls `supabase.auth.getSession()` once, sets `session` and `sessionChecked = true`
- `onAuthStateChange` only updates `session` (and clears `user` on sign-out) — it never fetches
- A second effect keyed on `session.user.id` (a primitive, so repeated `SIGNED_IN` events don't refetch) fetches the profile
- Provides `isLoading` / `sessionChecked` to route guards

**Rules:**
- Read-only — never writes to the `profiles` table (`signOut` does write live-session cleanup, see below)
- Never handles redirects (that's the Writer's job)
- Import via `@/auth`, never from internal files

**Resilience:** `fetchProfileForUser` uses `getProfileResult()` (discriminated union) to distinguish `not_found` from `server_error`. The cold-load restore lives in `src/auth/profile-restore.ts` (P1297). While a token is stored and nothing has definitely refused it, a failed read (network, 5xx, timeout) never settles as "no user": the provider stays loading and retries with backoff (1 s doubling to 60 s for 12 rounds, then every 5 min, +/-20 % jitter), only from a visible tab, woken early by `online` or the tab being shown. A session ends only on a definite refusal (PGRST301/303 → one refresh → `getUser()` 401/403/404); it is then signed out locally and `/login` shows a one-time "session expired" notice (`setSessionExpiredNotice` in `src/auth/stored-session.ts`). On `not_found` the read returns `null` at once. The `previousUserRef` guard keeps a profile already on screen for the same user. See `decisions.md` 2026-11-27 "A failed profile read on a cold load keeps the stored session; only a definite refusal ends it" and the P1297 spec's Cost Budget.

`getProfileResult` reads through the `get_profile_by_id` SECURITY DEFINER RPC (P877) — `profiles.email` / `linkedin_url` / `reason` are revoked from the `anon`/`authenticated` roles, so a direct column select would fail.

### Writer: AuthCallbackPage

Location: [src/auth/AuthCallbackPage.tsx](../../src/auth/AuthCallbackPage.tsx)

This is the **critical transaction handler** that runs after both magic link verification and Google OAuth. Route: `/auth/callback` (`src/App.tsx`).

**Flow:**
1. User authenticates (magic link click or Google OAuth) → redirected to `/auth/callback?...`
2. Wait for `sessionChecked && !isLoading`. If there is still no session, the page discriminates the failure (P1011): a bare `access_denied` / `otp_expired` is the expected expired-link case; anything else is reported to Sentry (`Auth callback: no session, unexplained`) with the callback URL. Either way `auth_callback_failed` is tracked and the error UI is shown.
3. Read `source` param from URL to determine context
4. Fetch existing profile by auth user ID via `getProfile()` (the context `user` may still be null on a transient failure — P895)
5. **Magic link login (`source=login`) + no profile:** pre-guarded in `LoginForm` via `checkLoginEmail` (P1511); when that check is limited or unavailable the link is sent with `shouldCreateUser: false`, so no account is created and it does not reach here
6. **Google OAuth (`source=login`) + no profile:** create account (Option B — Google = sign in or sign up)
7. **New user:** generate a romanized slug (P985), then upsert the profile through the `upsert_my_profile` RPC
8. **Existing user:** same RPC; preserves existing slug, `pledge_version` and `accepted_terms_version` (P832)
9. **Trust columns are set server-side, not in the upsert (P880):** `markSelfVerified()` → `mark_self_verified()` RPC (flips `is_verified` only when `auth.users.email_confirmed_at` is set), then `setMyPledge(hasPledged)` → `set_my_pledge()` RPC (pledging requires the caller to already be verified). Both are non-fatal; a later login re-runs them.
10. `replayLetterPositions()` → `replay_letter_positions()` RPC lifts any letter positions staged while unverified (P1093). Non-fatal.
11. `refreshProfile()`, analytics identify/track, clear `pendingVerificationEmail` from `sessionStorage`
12. **Post-auth actions**, in this order (the pledge, `rsvp`, `join-org` and `set-position` need a started sign-in, see [below](#a-started-sign-in-p1923)): `action=rsvp` (P61) · `action=join-org` (P1076/P1193) · batch-restore anonymous positions from `localStorage` (P502) · link anonymous letter completions from `sessionStorage` (P581) · `action=set-position` (P458) · `action=start-story` / `open-chat` (P458)
13. Redirect to `redirect` param if it passes the allowlist, otherwise **`/feed`**

**Email links do not arrive here directly (P1325).** They open `/auth/verify?token_hash=…`
(`AuthVerifyPage.tsx`), which redeems the token and hands off to this page with the session in
place. The raw `action_link` from `supabaseAdmin.auth.admin.generateLink()` is different: it returns
an implicit `#access_token=…` address, which the `flowType: 'pkce'` client refuses, so step 2 never
resolves. Never send or open that one; build the `/auth/verify` address from `hashed_token` (tests:
`e2e/helpers/email-link.ts`, P1086). `letter-reading-page.tsx` handles the hash itself ("Pattern B",
`decisions.md` 2026-04-15 [technical]).

**A guest in a meeting is asked first (P1955).** Every tab shares one login, so redeeming a link replaces a guest session.
When that session is in use in a meeting (`guest-session-in-use.ts`), `/auth/verify` shows `GuestInMeeting.tsx` and spends
the token only on the press. `type=email_change` never asks: it adds an address to the guest's own account.
A sign-in that did not finish leads back to `/m/{code}` itself when that was its destination (`recovery-href.ts`).

**`source` parameter routing:**

| `source` | Entry point | `has_pledged` for new users |
|----------|------------|----------------------------|
| `pledge` | `/sign-pledge` (`createProfile()` in `use-pledge-form.ts`) | `true` — overrides an existing `false`; without a started sign-in (P1923) the pledge is left as it is |
| `signup` | `/signup` | `false` |
| `login` | `/login` (Google or magic link) | `false` — Google creates the account (Option B) |
| `live` | **No caller sends this.** `signInWithEmail`/`signInWithGoogle` type `source` as `'signup' \| 'pledge' \| 'login'`. The branch (and the by-email profile migration it gates) is retained for any historical pre-P396 guest profile only. | `false` |
| _(none)_ | Legacy / returning (`/me` re-send, `pledge-confirmation-page` resend) | preserves existing, or `false` for new |

**Profile Creation:**
- Generates a unique slug from the (romanized) name at creation time — never before verification, so two simultaneous signups with the same name cannot collide
- Writes through the `upsert_my_profile(p_data jsonb)` SECURITY DEFINER RPC (P877) — the server forces `id = auth.uid()`; the RPC does **not** accept `is_verified` / `has_pledged` (P880) and rejects reserved agent names / `machine-` slugs (P1104)
- Retries up to `MAX_SLUG_RETRIES = 3` on a `23505` slug conflict (querying `slug LIKE base-%` to pick the next number), then falls back to `${base}-${Date.now()}`

---

## Authentication Flows

### Magic link (pledge / signup)
```
1. User fills pledge/signup form
   ↓
2. createProfile() (pledge) or signInWithEmail(email, 'signup') sends magic link
   via supabase.auth.signInWithOtp — NO database write yet; name/role/etc ride in user_metadata
   ↓
3. User clicks email link (?code=... PKCE)
   ↓
4. /auth/callback?source=pledge|signup
   ↓
5. AuthCallbackPage: profile exists? → upsert_my_profile, redirect
                     no profile?    → slug + upsert_my_profile + mark_self_verified + set_my_pledge, redirect
```

### Google OAuth
```
1. User clicks "Continue with Google" (google-auth-button.tsx) on /login or /signup
   ↓
2. signInWithGoogle(source) → redirect to Google
   ↓
3. Google redirects to /auth/callback?source=login|signup
   ↓
4. AuthCallbackPage: profile exists? → upsert (login)
                     no profile?    → create account (Option B), redirect
```
Every way out to Google goes through `leaveForGoogle(url)` (`src/lib/google-return.ts`, P1913). On the way back, a script at the
top of `index.html` returns to the page that started the sign-in, and that entry becomes `/auth/callback`, so Back never shows Google.
In the Android app Google opens in a Custom Tab (`MainActivity.java`), which closes on return.

Google avatar (`user_metadata.picture`) is captured as `avatar_url` with `avatar_provider = 'google'` on every Google login (P63).

### Magic link login guard (login page only)
```
LoginForm: checkLoginEmail(email)           ← check-login-email edge function (P1511: 10 per 10 min per IP,
   │                                            then email_exists() with the service role; boolean only, P877)
   ├── found       → signInWithEmail(email, 'login', { redirect, action, extraParams })
   ├── absent      → "No account found with this email. Sign up instead." (never reaches /auth/callback)
   └── limited / unavailable → signInWithEmail(..., { shouldCreateUser: false }) and the normal
                               "Check your email" screen whatever it answers — no message, no new account
```

---

## Guests: `/live` participants without an account

Since P396 (2026-02-19) there is **no unverified-profile state**. `getOrCreateGuestUser()` no longer exists (`grep -rn getOrCreateGuestUser src/` → 0 hits).

### Two user types

| Type | Supabase auth session | `profiles` row | `is_verified` | `slug` | Created by |
|------|----------------------|----------------|---------------|--------|-----------|
| Verified account | yes | yes | `true` | non-null (`NOT NULL` since P736) | `/sign-pledge`, `/signup`, `/login` (Google) → `AuthCallbackPage` |
| Anonymous guest | **no** | **no** | — | — | `/live/:code` join form — display name only |

`has_pledged` distinguishes pledger from non-pledger *within* the verified type; it is not a separate auth state.

### Guest join flow (`handleJoin` in `clarity-live-page.tsx`)

1. Guest opens an invite link (`/live/:code`) or enters a 6-character code on `/live`
2. **Not logged in:** `validateName(name)` then `completeJoin(code, name)` — no email field, no `signInAnonymously`, no `profiles` write. The name is written to `clarity_sessions.joiner_name` only.
3. **Logged in:** terms check (`needsTermsAcceptance`), `recordSessionConsent`, then `completeJoin(code, user.name)`. Authenticated users arriving via an invite link are auto-joined without clicking (P396, relaxed to any authenticated user by P406).
4. Consent for guests is a UI-only checkbox — `session_consents` / `terms_acceptances` require `auth.uid()`, which a guest does not have (P396 Decision 1).

### Host gate

`handleCreate` (`clarity-live-page.tsx`): `if (!user) navigate('/signup')` — only an authenticated (therefore verified) user can create/host a session. The same rule is enforced server-side by `20260223_p396_host_rls_and_session_constraints.sql` (`is_verified = true` on session insert). A guest who lands on `/live` with no code and no stored session is also redirected to `/signup`.

### What guests can and cannot do

**Can:**
- Join and participate in a `/live` session; positions taken during the session live in the `clarity_live_turns.point_positions` JSONB column (P275), not in `point_positions`
- Rejoin after a refresh (per-tab `sessionStorage`) or after closing the tab (`localStorage` active-session record, which also pre-fills the last guest display name)
- See public pages

**Cannot:**
- Write to `point_positions`, `stories`, `points`, `session_consents` — all require an authenticated, verified caller (RLS)
- Host a session
- Have a profile URL or appear in the user nav

### Legacy remnants (harmless, but don't build on them)

- `AuthCallbackPage` still contains the `source=live` by-email migration branch (old anonymous-ID profile → recreated under the new auth ID, server-side and atomically via `migrate_live_profile` since P1137, which also carries `is_test_account`). Nothing sends `source=live` anymore; it exists for any pre-P396 guest profile.
- `clarity-live-page.tsx` comments around `handlePositionSelectInLive` still say "Unverified guests (is_verified=false) skip DB sync" — post-P396 the skipped case is simply `!user`.
- `/me` (`me-page.tsx`) still renders a "Verify Your Email" prompt for a user **with no slug**. Since P736 made `profiles.slug NOT NULL`, this branch is unreachable for new accounts; logged-in users are redirected to `/p/{slug}`, logged-out users to `/login`.
- `src/app/hooks/useVerificationGate.ts` still exists and is imported by `doc-detail-page.tsx`.

### Session persistence (guests)

- Per-tab: `sessionStorage` keys `clarity_live_session_code`, `clarity_live_session_id`, `clarity_live_user_name`, `clarity_live_is_creator`
- Cross-tab on the same device: `localStorage` active-session record (`src/app/contexts/live-session-context.tsx`) drives the rejoin prompt and the name pre-fill
- No email is collected or stored; no cross-device persistence

---

## Held accounts: meeting guests (P1809)

The first screen of a meeting link (`/m/:code`) offers Google, then email (asked on the page itself; the same link `/signup` sends), then "Join as guest" (P1955). A signed-out person who picks "Join as guest" gets a **held account**: a Supabase
anonymous user (`is_anonymous` in the token, role `authenticated`) with a `profiles` row, no email, and the accepted terms version.
This is the one exception to "two user states" above.

- **Making one:** `enterAsGuest` (`src/app/data/guest-account.ts`): `signInAnonymously`, then the RPC `guest_enter`.
- **Claiming it:** `linkIdentity` (Google) or `updateUser({ email })`. Both keep the same user id, so everything stays theirs. Never
  `signInWithOtp`, `signUp` or `signInWithOAuth` from a held session: each makes a second account. A trigger on `auth.users` copies
  the confirmed email to the profile; `/auth/callback?source=signup` then gives it a real handle in place of `guest-<hex>`.
  The moment it stops being a guest, every session opened as a guest ends (`zz_p1809_held_claim_ends_sessions`): someone could have
  typed another person's address into their own guest account. The mailed link opens the new session.
  The same trigger gives back the seats they had left by themselves or with the call's end (`_held_restore_seats`), never one a host
  took away (`chat_circle_members.removed_at`).
- **Only while in a meeting:** messages and AI spend by a guest who sits in no meeting are refused by triggers, and leaving or being
  removed ends their recording and hides its transcript.
- **What it may reach is an allow list, denied by default.** `_held_gate()` runs before every REST request (`pgrst.db_pre_request`
  on the `authenticator` role) and lets a held account through only to `_held_tables()` (reads) and `_held_functions()`. A
  restrictive policy `p1809_no_held_accounts` refuses it on every other table (this also covers Realtime and Storage; GraphQL is refused by the gate),
  and server functions refuse it unless listed in `supabase/functions/_shared/guest-allow-list.ts`.
- **A new function or table is closed to guests** until it is added to those lists. A new table needs the policy too:
  `e2e/integration/p1809-held-accounts.spec.ts` fails and names any table that lacks it.
- **In the app:** `HeldSessionGate` shows "Sign up to continue" outside the meeting; on `/` a guest who is out of the meeting is
  signed out instead and sees the normal page (`LeftoverGuestHome`); a press the server refuses (hint
  `p1809_guest`) opens the same offer (`src/lib/guest-refusal.ts`).
- **Emergency off switch:** turn anonymous sign-in off in the Auth settings. To remove only the request check:
  `ALTER ROLE authenticator RESET pgrst.db_pre_request; NOTIFY pgrst, 'reload config';` (the policies stay).

## Which sessions a log-out ends (P1912)

`signOut()` ends this device's session only. Never call `supabase.auth.signOut()` without a scope: auth-js defaults to `global`, which ends the session on every device. Settings has "Log out everywhere", which uses `endOtherSessions()` in `src/app/data/sign-out.ts`. Another device notices at its next token refresh, within an hour.

## Live Session Cleanup on Sign-Out

`AuthContext.signOut()` cleans up an active live session before calling `supabase.auth.signOut()`.

**How it works:**
- Reads `clarity_live_session_id` and `clarity_live_is_creator` from `sessionStorage`
- If session ID present: calls `patchClaritySessionLiveState(id, { sessionEnded, sessionEndedAt })` (creator) or `clearSessionJoiner(id)` (joiner)
- Failure is caught and swallowed — sign-out proceeds regardless
- After sign-out: `clearActiveSessionFromStorage()` (localStorage rejoin record) and `analytics.reset()`, then `user`/`session` state is cleared

**Why single-call RPC (`patchClaritySessionLiveState`) not `endClaritySession`:**
`endClaritySession` does SELECT + UPDATE (2 round-trips). `patchClaritySessionLiveState` uses the `patch_live_state` Supabase RPC which merges atomically server-side (1 round-trip). Preferred for latency-sensitive paths like logout.

**Session ID persistence:**
`clarity_live_session_id` is written to `sessionStorage` whenever `session.id` changes (inside the ref-sync `useEffect` in `clarity-live-page.tsx`). It is cleared by `clearStoredSession()` on normal session exit. This ensures `AuthContext` can always read the current session ID independently of React state.

---

## Event-email sign-in (P1380)

Event emails never carry a magic link. Each button carries an opaque single-use ticket (sha256 in
`event_email_links`, service_role only) and opens `/auth/event-link?ticket=…` (`src/auth/EventLinkPage.tsx`).
The page peeks (`event-email-link` with `peek: true`, spends nothing) to show "Continue as {name}"; the press
spends the ticket and gets `/auth/verify?token_hash=…`, which signs in via `verifyOtp` and opens the page
fixed by the ticket's purpose. Admin and event-host accounts are refused (normal sign-in). Why:
[decisions.md](../decisions.md) 2026-10-02 [technical].

The "call me back" email (P1946) does the same through `/auth/call-link` (`src/auth/CallLinkPage.tsx`) and `call-request-link`; the
logic is shared (`src/auth/use-email-link.ts`), the look is not: the page has the call's dark ground and its "Call now" is the press.
What was pressed is kept in the tab's memory (`src/lib/call-back-press.ts`), so the call starts after the sign-in and no address can
ring anybody. Its ticket is in `chat_call_request_links`, opens only that request's call page, works once within
7 days, and dies when the request is withdrawn, replaced or blocked. Somebody already signed in as that person skips the page.

## Post-Auth Action Handlers

`AuthCallbackPage` supports `action=` params to auto-execute an action after signup:

| `action` value | Required params | What it does |
|----------------|-----------------|--------------|
| `rsvp` | `redirect=/events/{slug}` | Auto-RSVPs user to the event, lands on `/events/{slug}/confirm` (P61) |
| `join-org` | `redirect=/groups/{slug}/join` or legacy `/org/{slug}/join` (optional `?from={uuid}`) | Auto-joins the group, lands on `/groups/{slug}` (P1076, P1193) |
| `set-position` | `pointId` (UUID), `position=agree\|disagree\|neutral`, `redirect` | Auto-saves position on the point (P458) |
| `start-story` | `pointId` | Redirects to `/chat?from=position&pointId={id}` (P458) |
| `open-chat` | `pointId` | Same as `start-story` (P458) |

### A started sign-in (P1923)

The address only says *what* to do. The pledge, `rsvp`, `join-org` and `set-position` are done only when a one-time record in this browser (`src/auth/sign-in-intent.ts`) says the person started the sign-in that asked for exactly this:

- **Google:** `signInWithGoogle` writes the record when the button is pressed; it counts only for an `oauth` sign-in newer than the one the browser already had. Both times come from the server, so the device clock does not matter.
- **Email:** `AuthVerifyPage` writes it once the server has accepted the link's token, for the account it signed in. Nothing is needed from the browser that asked for the email.

Without a matching record the page still finishes the profile, terms and redirect, and opens the page the address names. **A new way to reach the callback with one of these actions must write a record**, and a test must arrive through `e2e/helpers/email-link.ts`, not by opening the callback with a session.

A stored letter reply follows the same rule: `confirm-letter-response` saves it only with the one-time token from its own email (`email-proof.ts`).

`parseAuthGateIntent` also recognises `join-session` (`roomId`) and `create-story`, but `AuthCallbackPage` has no handler for them — they fall through to the generic redirect.

Two param-less handlers also run on every callback: P502 restores all anonymous positions held in `localStorage`, and P581 links `letterCompletion_*` entries in `sessionStorage` to the new profile.

**Pattern:** Redirect target + action intent are encoded in the auth callback URL. Both `signInWithEmail` and `signInWithGoogle` accept `extraParams: Record<string, string>` to forward action-specific params (pointId, position, pointTitle) through the auth round-trip. After auth completes, `AuthCallbackPage` reads `action` param, executes it, then redirects to `redirect` target.

**Security:**
- `ALLOWED_REDIRECT_PREFIXES` in `AuthCallbackPage.tsx` validates all redirect destinations — including `intent.redirect` from `parseAuthGateIntent`. A redirect must start with `/`, not `//`, and match a prefix exactly or as `prefix/…` / `prefix?…`.
- `pointId` must pass `isValidPointId()` (UUID format) before any DB call or URL interpolation.
- Current allowlist: `/events`, `/settings`, `/me`, `/p/`, `/about`, `/pledgers`, `/manifesto`, `/live`, `/agreements`, `/create`, `/point/`, `/chat`, `/letter`, `/org`, `/groups`. `/org` is kept deliberately alongside `/groups` — already-shared invite links still arrive on the old path (P1193).
- Fallback when the redirect fails the allowlist: `/feed`.

**Utility module:** `src/lib/auth-gate-utils.ts` — `buildAuthGateUrl`, `parseAuthGateIntent`, `isValidPosition`, `isValidPointId`, `isValidUUID` (alias), `toAuthGatePosition`, `fromAuthGatePosition`, `getPositionVerb`.

---

## Critical Warnings

### DO NOT move profile creation to hooks or context

The profile creation logic MUST stay in `AuthCallbackPage.tsx`. Moving it elsewhere causes:
- Race conditions with auth state observers
- Duplicate profile creation attempts
- "Profile Not Found" errors

### Profile creation happens ONLY after email verification

- `createProfile()` in api.ts sends the magic link only (`signInWithOtp` with `emailRedirectTo=/auth/callback?source=pledge`)
- It does NOT write to the database
- The database write happens in AuthCallbackPage AFTER the user verifies their email

### Trust columns are server-controlled (P880)

`profiles.is_verified` and `profiles.has_pledged` cannot be written by the client role. The `guard_profile_trust_columns` BEFORE INSERT/UPDATE trigger neutralises any client-role write to them, and `upsert_my_profile` ignores them in `p_data`. The only writers are `mark_self_verified()` and `set_my_pledge()`, and `mark_self_verified()` checks `auth.users.email_confirmed_at` itself — a client cannot self-promote. Agent accounts (P1104) can never become verified.

### No database trigger for profile creation

The old `handle_new_user()` trigger was removed (2025-12-04) because it created profiles with NULL slugs. `grep -rn handle_new_user supabase/` returns nothing. Profile creation is now handled entirely in AuthCallbackPage.tsx. (The P880 guard trigger above is a *write guard*, not a creation trigger.)

---

## Slug Generation

Slugs are URL-friendly identifiers generated from user names:
- `John Doe` → `john-doe`
- Non-ASCII names are romanized first (`slugifyName`, P985): `李明` → `li-ming`; a name with no romanizable characters gets `user-{timestamp}`
- Must be unique in the database; `NOT NULL` since P736

**Conflict resolution:**
1. Try `john-doe`
2. If taken, query existing `john-doe-%` slugs and try the next number (`john-doe-2`, `john-doe-3`)
3. After `MAX_SLUG_RETRIES = 3`, fall back to timestamp: `john-doe-1733270400000`

This logic runs client-side in AuthCallbackPage.tsx. See [database.md](database.md) for the trade-off explanation.

---

## Module Structure

The auth module is self-contained:

```
src/auth/
├── index.ts               # Public API - import from here
├── AuthContext.tsx        # AuthProvider + useAuth (Reader, single source of truth)
├── useAuth.ts             # Re-export of useAuth (backward compatibility)
└── AuthCallbackPage.tsx   # Writer component
```

**Always import from `@/auth`:**
```typescript
// Good
import { useAuth, AuthProvider } from '@/auth';

// Bad - importing internal file
import { useAuth } from '@/auth/useAuth';
```

---

## Email Provider: Brevo *(infra — not code-verifiable)*

Magic link emails are sent via Brevo SMTP (`smtp-relay.brevo.com:587`), configured in Supabase Auth settings.

**DNS authentication:** Brevo domain `claritypledge.com` is fully authenticated — Brevo code TXT verified, two DKIM CNAMEs (`brevo1._domainkey`, `brevo2._domainkey`) resolving correctly, DMARC in place. SPF include is NOT needed — Brevo uses its own Envelope From domain on shared IPs, so SPF checks happen against Brevo's domain, not ours.

**Known issue — silent SMTP failures:** Supabase GoTrue sends emails via a background goroutine and sets `confirmation_sent_at` before confirming SMTP delivery. If the SMTP handoff fails, the error is logged server-side but not propagated to the API or database ([supabase/supabase#39691](https://github.com/supabase/supabase/issues/39691)). Brevo logs will show zero records for the recipient. P608 (done 2026-03-30) added the mitigation (PKCE + resend + monitoring).

> **The PKCE choice is a live trade-off, not a settled fact (P1240, 2026-09-03).** PKCE buys prefetch resistance and costs cross-browser link opening — P608's own acceptance criteria say "Same browser works, different browser fails gracefully". The repo ships *both* sides: `request-letter-response-signin` emails a non-PKCE `?token_hash=` link specifically because PKCE broke it cross-browser. An untested hypothesis would resolve it: a `/auth/v1/verify?token=` URL is consumed by a plain GET, whereas a `?token_hash=` URL is redeemed only when JS runs `verifyOtp`, which a prefetcher never does. Falsifier: send a token_hash link to a Microsoft 365 mailbox and see whether it is consumed pre-click. See `docs/decisions.md` 2026-09-03.

**Known issue — Microsoft ATP token consumption:** Corporate email systems (Microsoft 365, Google Workspace) pre-fetch magic link URLs for malware scanning, consuming single-use OTP tokens before the user clicks ([supabase/auth#713](https://github.com/supabase/auth/issues/713)). P608 enabled the PKCE flow (`src/lib/supabase.ts:15`) to prevent this.

If emails aren't arriving:
1. Check Brevo transactional logs (Transactional → Email → Logs) — if zero records, the email never reached Brevo (GoTrue SMTP failure)
2. If Brevo shows "Sent" but user didn't receive — check bounce/block status and recipient's email provider
3. Verify Brevo SMTP credentials in Supabase dashboard (Auth → Email → SMTP Settings)
4. Check Supabase Auth logs for `apitask: error running "mailer.signup"` entries

---

## Redirect URLs *(infra — dashboard side not code-verifiable)*

Magic links need correct redirect URLs configured in Supabase dashboard:
- Development: `http://localhost:5001/auth/callback` (main checkout; worktrees w1–w7 use 5100–5700 — `vite.config.ts`)
- Production: `https://claritypledge.com/auth/callback`

If magic links redirect to the wrong place, check these settings.

---

## `sessionChecked` vs hash token timing

`AuthContext.initSession()` calls `getSession()` (reads localStorage) and sets `sessionChecked=true` immediately. When a page loads via magic link redirect with `#access_token=...` in the URL, `sessionChecked` can become `true` with `session=null` before the hash is processed.

**Important: PKCE `flowType` does NOT auto-process hash tokens.**

`supabase.ts` uses `flowType: 'pkce'`. This means `detectSessionInUrl` only handles PKCE code-exchange params (`?code=...`) — it ignores `#access_token=...` hash tokens entirely. Pages that receive a user via a Supabase admin magic link (which produces implicit-flow hash tokens) must call `supabase.auth.setSession()` manually.

**Pattern A — `onAuthStateChange` with a hash guard (RETIRED).** Under the old implicit flow, pages checked `window.location.hash.includes('access_token')` and kept showing a spinner until `onAuthStateChange` fired. No page in `src/` uses this any more (`grep -rn "hash.includes('access_token')" src/` → 0 hits). `letter-response-confirm-page.tsx` now arrives with `?token_hash=...` and exchanges it via `verifyOtp` (same as create-and-sign, P527/P684), precisely to avoid the implicit-grant hash race.

**Pattern B — pages that must be auth-gated before loading data (PKCE + admin magic links):**

When a page's load effect requires an authenticated user (e.g., letter reading page with RLS-gated fetch), use a `magicLinkProcessing` state gate to block the load until `setSession()` propagates:

```typescript
// Synchronously detect hash in useState initializer so the load effect is blocked immediately.
const [magicLinkProcessing, setMagicLinkProcessing] = useState(() => {
  const hash = window.location.hash;
  return hash.includes('access_token=') && hash.includes('type=magiclink');
});

// Extract tokens from hash and call setSession — clears hash on completion.
useEffect(() => {
  if (!magicLinkProcessing) return;
  const params = new URLSearchParams(window.location.hash.substring(1));
  const accessToken = params.get('access_token');
  const refreshToken = params.get('refresh_token');
  const cleanup = () => {
    window.history.replaceState(null, '', window.location.pathname + window.location.search);
    setMagicLinkProcessing(false);
  };
  if (accessToken && refreshToken) {
    supabase.auth.setSession({ access_token: accessToken, refresh_token: refreshToken })
      .then(cleanup).catch(cleanup);
  } else {
    cleanup();
  }
}, []); // eslint-disable-line react-hooks/exhaustive-deps

// Load effect: gate on magicLinkProcessing so it doesn't run as anon during hash processing.
useEffect(() => {
  if (!sessionChecked || authLoading || magicLinkProcessing) return;
  // ... fetch data ...
}, [sessionChecked, authLoading, magicLinkProcessing, ...]);
```

After `setSession()`, `onAuthStateChange` fires → profile fetch → `currentUser` populated → `authLoading = false` → load effect runs as authenticated user. See `letter-reading-page.tsx` (P710).

---

## Mobile in-app WebView — localStorage is not shared across spawns

The Supabase JS client persists the session in **`localStorage`** (`sb-<ref>-auth-token`), not in cookies — `src/lib/supabase.ts` passes no custom `storage`, so the supabase-js default applies. No Set-Cookie is involved in client-side auth — `confirm-letter-response` and similar edge functions return JSON; the session lives in localStorage from the `verifyOtp`/`setSession` call.

Mobile in-app browsers (Gmail, Twitter, Instagram, LinkedIn) typically spawn a **fresh WebView instance per link tap** with an **isolated/ephemeral storage partition**.

> **Gmail on Android is UNVERIFIED and may not belong in that list (P1240, 2026-09-03).** Gmail routes link taps through Chrome Custom Tabs by default, and a Custom Tab shares Chrome's storage partition — if that is what happens, this mechanism does not fire for Gmail at all and applies only to the true-WebView apps. Nobody has checked. The check is one tap on an app link inside Gmail while watching `adb shell cat /proc/net/unix | grep devtools_remote`: a new `@webview_devtools_remote` socket means isolated WebView; the tab appearing in Chrome's own target list means Custom Tab. Do not act on either reading until it is run.
 The localStorage written during one link tap is **not readable** from the WebView spawned by the next link tap — even on the same device, same session, same email client.

Symptom: user signs up via email link 1, lands authenticated inside the WebView. Taps email link 2 minutes later → lands **anonymous** on the same origin. `currentUser` is null. There is no broken code; the storage simply isn't there.

**Diagnostic:** long-press the link in the email client → "Open in Safari/Chrome." The system browser shares its own localStorage with prior visits to the origin. If the user is authenticated in the system browser but not in the in-app WebView, this gotcha is the cause.

**Implications:**
- Public-share routes that rely on `currentUser` being populated will run the anon branch for every email-referred mobile user.
- Magic-link returns work *within* a single WebView spawn (one tap → one session) but not *across* spawns.
- Cookie-based fallback is not available without re-architecting the auth flow.

Mitigations are product-level, not bug fixes: encode identity in the share URL (delivery_id, server-resolved), surface a re-auth banner when the URL was email-referred, or nudge PWA install to escape the WebView entirely.
