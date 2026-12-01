---
status: qa
type: story
rank: 370
workstream: clarity-chat
created_date: '2026-12-01'
tags: [chat, search, discovery, handles]
disclosure: public
delivery_stage: ship
pipeline_ran: [create-spec, dev, ship]
drafted_by: gemini
exec_model: opus
exec_effort: high
driver: anomaly
spec_review_hash: 10260968b7ef138df97597ae2cfd49b107a9535fad416cd88ffdeec655d4ef44
spec_review_vendors: [codex, gemini, openrouter]
---

# P1751: Unified chat search and direct messaging by exact handle (plus admin)

## Problem

**Situation (verified 2026-12-01 against `main`):**
- Clarity Chat shows two search inputs side by side: the main chat-list search (`ChatList.tsx`, placeholder `"Search"`, `aria-label="Search chats and people"`) and the `+` New message dialog (`NewMessageDialog.tsx`, placeholder `"Search people"`).
- Main chat search calls `search_chat_people` (display-name substring across 5 `UNION ALL` arms covering active Clarity Partners, shared groups, and shared events) and `search_my_messages`; it never calls `find_profile_by_handle`, gates all remote reads on `SEARCH_MIN_CHARS = 2`, and never includes the admin (`profiles.is_admin`) unless already connected.
- `+` New message calls both `search_chat_people` and `find_profile_by_handle` (exact handle, P1556 — which currently has no `agent_accounts` filter). When a user types another member's exact `@handle` without an existing shared connection, `+` finds them but shows `"Ask them for their code to message"` and refuses to start a 1:1 (`can_message_profile` and `start_dm` both require a shared connection or existing DM).
- On a member's profile (`/p/<handle>`, `ProfileContactRow`), the **Message** button is gated on `can_message_profile`, so visiting someone's profile link without a shared connection shows no Message button.

**Complication:** Two people who know each other's `@handle` cannot find each other in main chat search at all ("No one and nothing matches"), and even when they find each other behind `+`, they still cannot message or call each other without first discovering that they must open **My code → Copy link** and send that link over another app. Even the founder hit both dead ends in live testing. At pre-PMF scale, blocking handle-based DMs creates friction with no real spam problem.

> Founder framing, verbatim (2026-12-01): "just allow people to connect the message if they know each other handles? ... Nobody's spamming. ... Later we can make it stricter if we want, But right now, it's just not even possible to message each other and call each other."

> Earlier founder ruling (2026-11-26, promoted from the task inbox, 2026-12-01): typing a person's full handle in chat search (list box and new message) finds that one person; partial handles do not browse; every user can find the admin there, as `search_profiles` already allows.

**Question:** How do we make exact `@handle` and admin discovery consistent across both chat searches, and let anyone who knows a human member's exact `@handle` start a 1:1 directly without opening a browsable user directory, breaking already-loaded clients, or weakening existing chat invariants?

## Appetite

Blast radius: **high** — touches chat discovery (`ChatList`, extracted `ChatListSearch`, `NewMessageDialog`), profile contact action (`ProfileContactRow`), server-side DM initiation and discovery RPCs (`start_dm`, new `start_dm_by_handle`, new `can_message_by_handle`, `can_message_profile`, `find_profile_by_handle`, `search_chat_people`, `_chat_dm_for_share`, `block_user`, `unblock_user`), privacy disclosure (`src/app/content/privacy.md`), and reverses P1556's 2026-11-06 ruling that a handle never starts a 1:1.
Reversibility: **high** — one additive, client-safe migration (legacy `can_message_profile` / `find_profile_by_handle.can_message` keep UUID-path semantics so already-loaded clients never render broken buttons) plus UI revert; any 1:1 already created stays usable, matching P1512's existing-DM invariant.
Decision density: **low** — founder settled Option 1 on 2026-12-01 (keep `+`, exact `@handle` in both search boxes starts a 1:1 directly, admin findable by name/handle, keep QR/personal code for in-person scan and non-users, keep partial-name search connection-scoped). Minor copy placeholders are marked below.

## Invariants

- **Server decides DM creation.** A client-side check never grants DM access.
- **Client-safe deploy & rollback.** `can_message_profile(uuid)` and `find_profile_by_handle.can_message` stay strictly tied to `start_dm(uuid)` eligibility (existing DM, shared connection, or admin; non-agent; non-blocked), so already-loaded clients never show a Message action that `start_dm(uuid)` refuses. Handle-based eligibility and creation use dedicated additive RPCs (`can_message_by_handle`, `start_dm_by_handle`).
- **No browsable directory.** Partial handles and non-connected display names never return strangers. Only an exact (case-insensitive, unambiguous) handle match, a shared connection (partner/group/event), or the single admin row (`profiles.is_admin = true`, enforced by partial unique index `unique_admin` in `20260605150000_p878_search_profiles_rpc.sql:43-44`) is discoverable in chat.
- **UUID-only `start_dm(p_other uuid)` keeps its guard.** Calling `start_dm` with an arbitrary non-admin stranger UUID fails closed (`chat: cannot start a conversation with this person`). Handle-based DM creation requires both the exact handle and the expected profile UUID (`start_dm_by_handle(p_handle text, p_expected uuid)`) so a handle reassignment between search and click never messages the wrong person.
- **Ambiguous case-variant handles fail closed.** Because `profiles.slug` currently has case-sensitive uniqueness (`20250101_initial_schema.sql:7`; case-insensitive uniqueness is owned by P1651), handle resolution counts all rows matching `lower(btrim(p.slug)) = lower(v_handle)` before eligibility filters and fails closed unless `count = 1`.
- **Block wins everywhere, in both directions.** Blocked users cannot find each other via `search_chat_people` or `find_profile_by_handle`, receive `false` from `can_message_profile` and `can_message_by_handle`, and cannot start or reopen a 1:1 via `start_dm`, `start_dm_by_handle`, `redeem_contact_code`, or `_chat_dm_for_share`. All DM-creation paths and `block_user`/`unblock_user` serialize on the unordered pair lock and recheck blocking inside the lock. `start_dm_by_handle` returns the identical refusal (`42501`, `'chat: cannot start a conversation with this person'`) for unknown, ambiguous, mismatched-UUID, agent, and blocked handles (residual observability: a user who already knows a public `/p/<handle>` profile exists can still observe chat availability disappearing, which `privacy.md` already discloses).
- **Agent accounts cannot be DM'd or initiate DMs.** Rows in `public.agent_accounts` (caller or recipient) are excluded from `find_profile_by_handle`, `search_chat_people`, `can_message_profile`, `can_message_by_handle`, `start_dm`, `start_dm_by_handle`, and `_chat_dm_for_share` (checked before any existing-DM early return; P1556 previously excluded agents only from contact-code functions, so P1751 adds this guard across all chat discovery and DM paths).
- **Shared daily cap across all DM-creation paths.** `start_dm`, `start_dm_by_handle`, `redeem_contact_code` (already locked at `20261106100100_p1556_review_fixes.sql:120`), and `_chat_dm_for_share` (`20261109100000_p1650_sharing_reaches_people.sql:424`) all use the same caller lock `hashtextextended('chat_start_dm:' || v_uid::text, 0)` and count `chat_conversations` with `kind = 'dm' AND created_by = v_uid AND created_at > now() - interval '24 hours'`. Every insert writes `created_by = v_uid`. Existing-DM recheck runs inside the pair lock before evaluating the 20/24h cap, so reopening or concurrent duplicate starts never consume the cap.
- **Personal contact codes keep working unchanged.** QR / `/connect/<token>` stays intact for in-person scanning and non-users (sign-up → land in 1:1).
- **Hidden tabs make no search dispatches** (`docs/technical/metered-services.md` rule 3).
- **Privacy disclosure stays truthful.** `src/app/content/privacy.md` accurately describes every way a 1:1 can be started and what blocking hides.

## Solution

### 1. Reversals of prior rulings

- **Reverses P1556 (2026-11-06):** *"Do NOT let a handle alone start a 1:1"* and *"Message shows on a profile and in search results only where messaging is allowed (a shared connection, or a 1:1 that already exists)"*. Now an exact `@handle` starts a 1:1 with any non-blocked, non-agent member, and `/p/<handle>` shows **Message** for any non-blocked, non-agent member.
- **Reverses P878 (2026-06-06) `"No handle syntax"` for chat search only:** chat search accepts `@handle` (and plain `handle` / pasted `/p/<handle>` URL). `search_profiles` (letters, agreements, canvas sharing) is untouched.
- **Updates P1651 (open spec `features/p1651_readable_handles.md`):** P1651's invariant *"Handle search stays exact, current-only and grants no messaging"* retains **exact** and **current-only**, while P1751 supersedes *"grants no messaging"*.

### 2. Server contract (one client-safe migration)

Every client-callable function below is `SECURITY DEFINER`, `SET search_path = ''`, triple-revoked (`REVOKE ALL ... FROM PUBLIC, anon, authenticated`) and granted to `authenticated` only. Internal helpers are revoked from `PUBLIC, anon, authenticated`.

1. **New internal helper `public._normalize_chat_handle(p_input text) RETURNS text`** (`IMMUTABLE`, revoked from all client roles):
   - Strips leading/trailing whitespace (`regexp_replace(COALESCE(p_input, ''), '^\s+|\s+$', '', 'g')`), strips leading `@+`, strips whitespace again; returns `NULL` when empty or `char_length > 100`.
   - Percent-decoding and `/p/<handle>` URL extraction stay client-only (`normalizeHandleQuery`); the server normalizes bare or `@`-prefixed handles identically across all three handle RPCs.

2. **Common lock order (deadlock-free, including multi-recipient letters):**
   - **(1) `contact_codes FOR UPDATE`** — `redeem_contact_code` and `reset_my_contact_code` only.
   - **(2) Caller daily-cap lock:** `pg_advisory_xact_lock(hashtextextended('chat_start_dm:' || v_uid::text, 0))` — taken by `start_dm`, `start_dm_by_handle`, `redeem_contact_code`, and `_chat_dm_for_share`.
   - **(3) Unordered pair lock:** `pg_advisory_xact_lock(hashtextextended('chat_pair:' || LEAST(a, b)::text || ':' || GREATEST(a, b)::text, 0))` — taken by `block_user`, `unblock_user`, `start_dm`, `start_dm_by_handle`, `redeem_contact_code`, and `_chat_dm_for_share`.
   - **Expression index:** `CREATE INDEX IF NOT EXISTS idx_profiles_slug_lower_btrim ON public.profiles (lower(btrim(slug)));` (non-unique; P1651 owns uniqueness) so exact-handle lookups avoid sequential scans.

3. **New `public.start_dm_by_handle(p_handle text, p_expected uuid) RETURNS uuid`:**
   - Auth guard: `IF v_uid IS NULL THEN RAISE EXCEPTION 'chat: not authenticated' USING ERRCODE = '42501'; END IF;`
   - Normalize `v_handle := public._normalize_chat_handle(p_handle);`. If `v_handle IS NULL OR p_expected IS NULL`, raise `'chat: cannot start a conversation with this person'` (`42501`).
   - Resolve unambiguous target **before** eligibility filters: `SELECT count(*), min(p.id::text)::uuid INTO v_count, v_other FROM public.profiles p WHERE lower(btrim(p.slug)) = lower(v_handle);`.
   - If `v_count <> 1 OR v_other <> p_expected`, raise `'chat: cannot start a conversation with this person'` (`42501`).
   - If `v_other = v_uid`, raise `'chat: choose another person'` (`22023`).
   - Take Lock 1 (unordered pair lock for `v_uid, v_other`).
   - Inside Lock 1, re-verify: target still exists with `lower(btrim(p.slug)) = lower(v_handle)`, neither `v_uid` nor `v_other` is in `public.agent_accounts`, and `NOT public._chat_blocked_either(v_uid, v_other)` — else raise `'chat: cannot start a conversation with this person'` (`42501`).
   - Check existing DM (`kind = 'dm' AND dm_user_a = v_a AND dm_user_b = v_b`); if found, return `v_id` immediately (does not consume daily cap).
   - Take Lock 2 (caller cap lock), count `chat_conversations` (`kind = 'dm' AND created_by = v_uid AND created_at > now() - interval '24 hours'`); if `v_new >= 20`, raise `'chat: too many new conversations today'` (`54000`).
   - `INSERT INTO public.chat_conversations (kind, dm_user_a, dm_user_b, created_by) VALUES ('dm', v_a, v_b, v_uid) ON CONFLICT (dm_user_a, dm_user_b) WHERE kind = 'dm' DO NOTHING RETURNING id INTO v_id;` with fallback select and `EXCEPTION WHEN foreign_key_violation THEN RAISE EXCEPTION 'chat: cannot start a conversation with this person' USING ERRCODE = '42501';`.

4. **New `public.can_message_by_handle(p_handle text, p_expected uuid) RETURNS boolean`:**
   - Returns `true` iff `auth.uid() IS NOT NULL`, `p_expected IS NOT NULL`, `p_expected <> auth.uid()`, `v_handle := public._normalize_chat_handle(p_handle)` is non-null, exactly 1 row in `public.profiles` matches `lower(btrim(p.slug)) = lower(v_handle)` and its `id = p_expected`, neither `auth.uid()` nor `p_expected` is in `public.agent_accounts`, and `NOT public._chat_blocked_either(auth.uid(), p_expected)`.

5. **Update `public.can_message_profile(p_other uuid)` (same signature, UUID-path semantics preserved):**
   - Returns `true` iff authenticated, `p_other IS NOT NULL`, `p_other <> auth.uid()`, neither `auth.uid()` nor `p_other` is in `public.agent_accounts`, not blocked either way, target exists in `public.profiles`, AND (`existing DM` OR `_chat_shared_reason(auth.uid(), p_other) IS NOT NULL` OR `p.is_admin = true`).

6. **Update `public.find_profile_by_handle(p_handle text)` (same signature & return columns):**
   - Uses `public._normalize_chat_handle(p_handle)` (strips leading `@` and whitespace consistently with `start_dm_by_handle`).
   - Resolves exact match **before** eligibility filters: returns 0 rows if `count <> 1`.
   - Excludes self (`p.id <> auth.uid()`), agent callers and agent targets (`NOT EXISTS (SELECT 1 FROM public.agent_accounts a WHERE a.profile_id IN (auth.uid(), p.id))`), and blocks (`NOT public._chat_blocked_either(auth.uid(), p.id)`).
   - Returns `public.can_message_profile(p.id)` as `can_message` (preserves old-client compatibility; new clients know every returned row is a messageable human and call `start_dm_by_handle(hit.slug, hit.id)`).

7. **Update `public.search_chat_people(p_query text)` (same signature & return columns):**
   - Preserves all 5 existing `UNION ALL` arms (priorities 1 partner, 2 group, 3 event) and adds a **6th `UNION ALL` arm with priority `pr = 4`** for the single admin row (`SELECT p.id AS pid, 'Clarity Pledge'::text AS label, 4 AS pr FROM public.profiles p WHERE p.is_admin = true AND p.id <> v_uid`).
   - Deterministic `DISTINCT ON (cand.pid) ORDER BY cand.pid, cand.pr, cand.label`.
   - Outer `WHERE` excludes agent callers/targets (`NOT EXISTS (SELECT 1 FROM public.agent_accounts a WHERE a.profile_id IN (v_uid, p.id))`), blocks (`NOT public._chat_blocked_either(v_uid, p.id)`), and keeps `p.name ILIKE v_pattern ESCAPE '\'` (display-name match only — partial handles do not browse).
   - Guarantees an eligible matching admin is not dropped by `LIMIT 20`: selects up to 1 matching admin row plus up to 19 (or 20 when no matching admin) non-admin rows, then orders the combined 20 rows by `p.name, p.id`.
   - Admin flag grants no caller-side directory bypass in chat.

8. **Update `public.start_dm(p_other uuid)` (same signature, all historical `RAISE EXCEPTION` strings intact for `sd-guard-completeness.test.ts`):**
   - Takes Lock 1 (pair lock) after auth/self checks; verifies target exists, neither caller nor target is in `public.agent_accounts`, and `NOT public._chat_blocked_either(v_uid, p_other)` **before** the existing-DM early return.
   - Allows the single admin target alongside `_chat_shared_reason`: `IF public._chat_shared_reason(v_uid, p_other) IS NULL AND NOT EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = p_other AND p.is_admin = true) THEN RAISE EXCEPTION 'chat: cannot start a conversation with this person' USING ERRCODE = '42501'; END IF;`. Non-admin stranger UUIDs (including when called by the admin) remain refused.
   - Takes Lock 2 (caller cap lock) before counting/inserting; catches `foreign_key_violation`.

9. **Update `public._chat_dm_for_share(p_from uuid, p_to uuid)`, `public.redeem_contact_code(p_token text)`, `public.block_user(p_other uuid)`, and `public.unblock_user(p_other uuid)`:**
   - `block_user` and `unblock_user` take Lock 1 (pair lock) before mutating `chat_blocks`.
   - `_chat_dm_for_share` takes Lock 1, excludes `agent_accounts` (caller or target), rechecks block and existing DM before Lock 2 / cap check, and preserves its NULL-on-refusal contract.
   - `redeem_contact_code` takes Lock 1 after `contact_codes FOR UPDATE`, rechecks agent-caller, agent-owner, block, and existing DM before Lock 2 / cap checks, preserving every existing refusal string and `sd-guard-completeness.test.ts` guard.

### 3. Client UI & service layer

1. **`src/app/data/contact-code-service.ts`:**
   - Add `startDmByHandle(handle: string, expectedProfileId: string): Promise<string>` calling `start_dm_by_handle` with `p_handle: handle.trim(), p_expected: expectedProfileId` (trims stored slugs without rejecting valid legacy characters via the interactive URL regex; rejects cleanly if blank or missing id).
   - Add `canMessageByHandle(handle: string, expectedProfileId: string): Promise<boolean>` calling `can_message_by_handle` with `p_handle: handle.trim(), p_expected: expectedProfileId`.
2. **Main chat-list search (extract `src/app/pages/chat/ChatListSearch.tsx` to keep `ChatList.tsx` under the 80-line/fn & 400-line/file quality ratchet):**
   - `useRemoteSearch` runs `findProfileByHandle(query)` whenever `normalizeHandleQuery(query)` is non-empty (including bare 1-char handles like `d`), independent of `SEARCH_MIN_CHARS = 2`, while keeping `SEARCH_MIN_CHARS = 2` for `searchPeople` and `searchMessages`. Multi-word searches (`normalizeHandleQuery === ''`) make zero handle RPCs.
   - Hidden-tab guard: if `document.visibilityState === 'hidden'`, cancel pending debounced search and defer until `visibilitychange` returns to `'visible'` (zero hidden-tab dispatches).
   - Stale-result hygiene: on query change (`!same`), clear `handleHit: null` immediately and ignore late completions from superseded queries.
   - Atomic single-query state: `people`, `messages`, `handleHit`, and `failed` commit together; handle-lookup failures set `failed = true` so a transient error never presents as "No one matches".
   - Precedence & deduplication: **Chats** → **Exact handle** → **People** → **Messages**. If `handleHit.id` is already in `remote.people` or matches a DM in `matches`, suppress the duplicate row (keeping the surviving row's appropriate server RPC and showing `@handle` when matched by exact handle). `nothing` is `false` whenever `handleHit` is present or any source is pending/failed.
   - Single-flight click & navigation lifecycle: `starting !== null` disables all start buttons; every discovery click calls its server RPC (`startDmByHandle(hit.slug, hit.id)` for exact handle; `startDm(person.id)` for People — never bypassing via cached `dmConversationId` so fresh blocks fail closed), checks mounted ref, ensures chat is in `chats` (via `refresh()`), clears search (`onClearSearch()`), navigates to `chatPath(id)`, and focuses the composer (`requestComposerFocus(id)` / `focusOpenComposer()`).
   - Placeholder (`[FOUNDER DECISION: copy, proposed]`): `"Search or @handle"` (verified at 320px beside `[QR]` and `[+]`).
3. **`+` New message dialog (`src/app/pages/chat/NewMessageDialog.tsx` + `src/app/pages/chat/new-message-rows.tsx`):**
   - Keep `+` as is (A–Z contact list, `My code`, `Invite a Clarity Partner`, exact-handle lookup).
   - Track `handleState: { status: 'idle' | 'loading' | 'ready' | 'error'; hit: HandleMatch | null; forQuery: string }` with hidden-tab guard and Retry rerunning both `searchPeople` and `findProfileByHandle`. Never show `"No one matches"` while `handleState.status === 'loading'` or `'error'` (show `<InlineError>` on failure).
   - Deduplicate only against current-query `people` (`state.status === 'ready' && state.forQuery === q`).
   - Clicking `HandleHitRow` calls `startDmByHandle(hit.slug, hit.id)` through the single-flight `pick` lifecycle (also remove the cached `person.dmConversationId` bypass in `pick` so a freshly blocked user fails closed via `startDm(person.id)`).
   - `HandleHitRow` always displays `@${hit.slug}`; remove unused `COPY.askForCode` and unused `profilePath` import. Update `NewMessageDialog` docstring, `sr-only` `DialogDescription`, and empty-state copy.
4. **Profile page (`src/app/components/profile/profile-contact-row.tsx`):**
   - Key the eligibility effect on `viewerId = session?.user?.id ?? null` (not bare `signedIn` boolean).
   - Call `slug?.trim() ? canMessageByHandle(slug, profileId) : canMessageProfile(profileId)`.
   - On click, call `slug?.trim() ? startDmByHandle(slug, profileId) : startDm(profileId)`, guard unmount with a ref, navigate to `chatPath(id)` (with `requestComposerFocus(id)`), and on error surface `toast.error(chatErrorText(e, COPY.messageFailed))`.
5. **Privacy policy (`src/app/content/privacy.md`):**
   - Update **Direct messages** under **Who can read a chat** to state all paths accurately: shared group/event/partnership, personal contact code, exact `@handle` (noting that typing your exact `@handle` shows your name and photo and starts a 1:1), the Clarity Pledge admin, or an eligible canvas/letter share (P1650), with the 20-new-DMs/24h cap across all paths.
   - Update **Blocking** to note that blocking also removes the **Message** button on profiles and stops personal contact codes and exact-handle lookup/DMs in both directions.
6. **Tests & guardrails:**
   - Verify `src/tests/sd-guard-completeness.test.ts` passes (covers `start_dm_by_handle` and all updated `SECURITY DEFINER` functions).
   - Update unit tests referencing old placeholders/copy (`src/tests/p1512-chat-ui.test.tsx`, `src/tests/p1556-*.test.*`, profile contact row tests) and add unit tests for `ChatListSearch`, `NewMessageDialog` handle errors/1-char handles/dedupe, hidden-tab guard, and `ProfileContactRow`.
   - Extend `e2e/integration/p1556-contact-code.spec.ts` and `e2e/p1556-find-connect.spec.ts` using **isolated user pairs** so P1556's contact-code control tests stay genuine (never reopening a DM already created by a handle test).

### 4. Copy placeholders

- `[FOUNDER DECISION: copy, proposed]` Main search placeholder: `"Search, @handle"` (shortened from `"Search or @handle"`, which clipped to `"Search or @hand"` at 320px in VQA round 1).
- `[FOUNDER DECISION: copy, proposed]` Admin subtitle in `search_chat_people`: `"Clarity Pledge"`.
- `[FOUNDER DECISION: copy, proposed]` `NewMessageDialog` empty states: `"No one matches. Type someone's exact @handle, or message people from your groups, events or partnerships."` / `"No one to message yet. Type someone's exact @handle, or share your code."` (reachable when caller is the admin with no connections or has blocked the admin).
- `[FOUNDER DECISION: copy, proposed]` `ChatList` no-DM hint: `"Message someone from your groups or events, or search an exact @handle"`.

## UX Notes

- **Happy path (main Search):** User types `@karl-deutsch`, `karl-deutsch`, bare 1-char `d`, or pastes `claritypledge.com/p/karl-deutsch` → after 250ms debounce, the person appears under **Exact handle** with `@handle` and a **Message** button → click calls `startDmByHandle(slug, id)`, clears search, opens the 1:1, and focuses the composer.
- **Happy path (`+` New message):** Same input shows the person under **Exact handle** with `@handle` → click calls `startDmByHandle(slug, id)`, opens the 1:1 with composer focused, and closes the dialog.
- **Happy path (admin):** Typing the admin's name in either main Search or `+` New message returns the admin under **People** with subtitle `Clarity Pledge` (or the stronger partner/group/event label if connected) → click calls `startDm(adminId)` and opens/starts the 1:1.
- **Happy path (profile `/p/<handle>`):** Signed-in user visits a non-blocked human profile → **Message** button appears → click calls `startDmByHandle(slug, profileId)` and opens/starts the 1:1. Agent profiles and blocked profiles show no **Message** button.
- **Empty / partial handle:** Typing a partial handle that is neither a full handle nor a connected display name shows no stranger; empty state appears only after all applicable searches succeed with zero rows.
- **Error / rate-limit:** Network error during handle lookup shows `"Search could not finish..."` (`ChatList`) or `<InlineError>` with Retry (`NewMessageDialog`) — never a false "No one matches". Hitting 20 new DMs/24h or a block race shows `chatErrorText` across all three surfaces (`ChatList`, `NewMessageDialog`, `ProfileContactRow`).
- **Loading:** 250ms debounce; `ChatList` renders `"Searching…"` status text (clearing stale `Exact handle` immediately on query change), while `NewMessageDialog` shows `"Loading…"` / top pulse bar.

## Risks / Non-Goals

| Risk | Label | Note |
|---|---|---|
| Guessing a person's handle (derived from name) or using multiple throwaway accounts to send unsolicited DMs | ACCEPT | Founder decision 2026-12-01 (pre-PMF): friction blocks real use more than spam exists. Existing 20-new-DMs/24h per-caller limit + two-way Block remain active; per-recipient limits, message requests, and report button wait until unsolicited DMs appear. |
| Residual block observability: because public `/p/<handle>` exists and every non-blocked human handle is messageable, a blocked user can infer they were blocked | ACCEPT | Already disclosed in `src/app/content/privacy.md:250` ("The blocked person can tell that their messages are refused"). `start_dm_by_handle` still returns identical errors for unknown/blocked/agent handles so unverified handles cannot be probed via the write RPC alone. |
| Calling `start_dm` with an arbitrary stranger UUID bypasses handle knowledge | MITIGATE | `start_dm(p_other uuid)` stays restricted to existing DM, shared connection, or admin; handle DMs go through `start_dm_by_handle(p_handle, p_expected)`. |
| Deploy skew breaks already-loaded clients if `can_message_profile` widens before the new JS bundle loads | MITIGATE | Keep `can_message_profile` and `find_profile_by_handle.can_message` tied to UUID-path eligibility; new UI uses additive `can_message_by_handle` and `start_dm_by_handle`. |
| Case-variant slugs (`Karl` vs `karl`) or handle reassignment between lookup and click messages the wrong person | MITIGATE | Fail closed if `count(*) <> 1` on `lower(btrim(slug))`; bind write to `p_expected uuid`. |
| Users accidentally DMing a read-only agent account | MITIGATE | Exclude `public.agent_accounts` (caller & recipient) across all 7 chat discovery/DM functions before any existing-DM early return. |
| Extra RPC per keystroke in main chat search | MITIGATE | Only call `find_profile_by_handle` when `normalizeHandleQuery(query)` is non-empty, debounced at 250ms, and tab is visible. Multi-word searches make 0 handle RPCs. |
| Existing P1556 tests assert the old refusal (`Ask them for their code`, `can_message_profile === false` on strangers) | MITIGATE | Update superseded handle-messaging assertions in `e2e/p1556-find-connect.spec.ts`, `e2e/integration/p1556-contact-code.spec.ts`, and chat unit tests using isolated pairs so the contact-code control remains valid. |
| `search_chat_people` showing the admin on empty query in `+` New message | ACCEPT | Helpful onboarding path bounded to the single `unique_admin` row (a user who blocks or is blocked by the admin loses this path per the block invariant). |
| Long search placeholder truncates on 320px mobile screens | MITIGATE | Use `"Search, @handle"` and verify at 320px, 375px, and 1280px via visual QA. |
| Three or more users simultaneously sending overlapping multi-recipient letters in a cycle can deadlock on pair locks inside `_chat_dm_for_share` | ACCEPT | Known limitation: `seal_and_send_letter` already catches `EXCEPTION WHEN OTHERS` (P1650) and reports skipped cards without failing the seal; batch pair-lock sorting in `seal_and_send_letter` is out of scope for P1751. |

**Non-Goals**
- Do NOT make partial display names or partial handles search across strangers (directory browsing stays off).
- Do NOT remove or weaken the `+` New message dialog or the `My code` QR / `/connect/<token>` flow.
- Do NOT change `search_profiles` (letters / agreements / canvas share people picker) — stays P878/P1650 scoped.
- Do NOT build message requests, per-recipient inbound DM caps, spam reporting, or handle-privacy toggles (deferred until unsolicited DMs occur).
- Do NOT add handle editing or a `lower(slug)` unique index (owned by P1651).

## Cost Budget

Touches Supabase RPCs (no timers, no polling, no loops, no hidden-tab traffic, no edge functions, no AI calls, no storage writes). Registry rows (`docs/technical/metered-services.md`, read 2026-10-21):
- **Production lane:** Supabase Free plan — 5 GB egress, 5 GB cached egress, 500 MB DB, 50,000 MAU, API/DB logs kept 1 day (current baseline checked privately in `.private/docs/usage/p1530-2026-10-21.md`, reading 2026-11-25).
- **TEST lane:** Self-hosted TEST server on Compute Engine VM (`e2e-testing-guide.md`), paid from GCP credits; does not consume prod's Supabase Free quota.

Log-line convention used across every column: **1 PostgREST access log line per RPC** + **1 additional Postgres error log line per expected refusal** (`2` lines per refusal).

| Measure | Production — Per user (typical session) | Production — Per hour (marginal) | TEST — Per full changed test run |
|---|---|---|---|
| Requests | Main-search handle lookup (250ms debounce, ~2 pauses): `2 x 1 = 2` `find_profile_by_handle` RPCs (`0` for multi-word text searches). Profile view: `1` `can_message_by_handle` (replaces `can_message_profile`, net `0`). New handle-started DM (where stranger previously stopped): `1` `start_dm_by_handle` + `1` `get_my_chats` refresh + `1` `get_chat_messages` load = `3` RPCs. Reopening an existing DM via `+` New message picker: `+1` `start_dm` RPC (fail-closed block check). Admin in `search_chat_people`: `0` extra RPCs. Total per handle-DM flow: `2 + 3 = 5` marginal RPCs. | `searches_per_hr x 2` + `new_handle_dms_per_hr x 3` + `picker_reopens_per_hr x 1` (no background or hidden-tab traffic). | Extended `p1556-contact-code.spec.ts` (integration): `12` test users (`12` create + `12` sign-in + `12` delete = `36` auth-admin/auth calls) + `~75` RPCs (includes `~28` expected refusals). Extended `p1556-find-connect.spec.ts` (browser): `4` test users (`12` auth calls) + `~25` app RPCs. Unit tests: `0` DB RPCs (Supabase mocked). |
| Egress (bytes) | Lookup: `2 x 500 B` (headers + ~300 B JSON) = `1,000 B`. New handle DM + refresh + empty thread: `3 x 1,200 B` = `3,600 B`. Picker reopen: `500 B`. Admin row in `search_chat_people`: `+~150 B`. Total: `~4,750 B` (`~4.8 KB`) per handle-DM flow. | `(searches_per_hr x 1,000 B) + (new_handle_dms_per_hr x 3,600 B) + (picker_reopens_per_hr x 500 B)`. | Integration: `75 x 500 B = ~37.5 KB` + `36 x 1,000 B = ~36 KB` ≈ `73.5 KB`. Browser: `25 x 1,000 B = ~25 KB` + page assets. Total API egress ≈ `98.5 KB` on self-hosted TEST VM. |
| Log lines | Happy path: `5` access lines + `0` error lines = `5` lines (`1` access line per picker reopen). Failed start (rare): `1` access + `1` error = `2` lines. | `(searches_per_hr x 2) + (new_handle_dms_per_hr x 3) + (picker_reopens_per_hr x 1)` access lines. | Integration: `75` access + `28` refusal error lines + `36` auth lines = `139` lines. Browser: `25` access + `12` auth lines = `37` lines. Total: `176` lines on self-hosted TEST VM. |
| DB growth & Service unit x price | `1` row in `chat_conversations` (`~200 B`) per new DM. `$0` (Supabase Free plan). | `new_handle_dms_per_hr x 200 B`. `$0`. | `0` net DB rows (all test users & chats purged in `afterAll`). `$0` marginal (TEST VM already running). |

1. **Fits the plan limit today?** **Fits.** Baseline prod usage (checked in `.private/docs/usage/p1530-2026-10-21.md`, reading 2026-11-25) is well below every Supabase Free plan cap (egress, cached egress, DB size, MAU, and log ingestion). Monthly marginal prod formula: `baseline_prod + (active_users x handle_dm_flows_per_month x 4,750 B) + (active_users x picker_reopens_per_month x 500 B)` (equivalently `hourly_marginal x 730`). Even at `100` active users x `10` flows/month = `4.75 MB/month` egress (`<0.1%` of 5 GB) and `200 KB/month` DB growth (`<0.04%` of 500 MB), leaving prod comfortably within Free plan headroom. TEST runs hit the self-hosted TEST VM (`runs_per_month x 98.5 KB`, negligible against VM egress).
2. **Fits at 10x?** **Fits.** At `10x` (`1,000` active users x `10` flows/month = `47.5 MB/month` egress, `2 MB/month` DB growth, `50,000` log lines/month ≈ `~25 MB/month`), marginal load remains `<1%` of the 5 GB egress cap and `<3%` of the 1 GB log-ingestion reference.
3. **If either answer is no:** N/A (fits today and at 10x; upgrade path if overall prod usage grows is Supabase Pro at $25/month for 250 GB egress).

## Acceptance Criteria

- [x] **Main Search exact handle (including 1-char handle):** In main chat Search (`ChatListSearch`), typing another human user's exact handle (`@handle`, `handle`, bare 1-char handle, or pasted `/p/handle` URL, any case) shows that person with a **Message** action and never shows "No one and nothing matches"; clicking **Message** calls `start_dm_by_handle(slug, id)`, clears search, opens the 1:1, and focuses the composer. — *Verified: `src/tests/p1751-chat-handle-search.test.tsx` (12/12 pass, incl. bare 1-char `d`, search clear, `requestComposerFocus`) + `e2e/p1556-find-connect.spec.ts` (6/6 pass, live TEST browser, `toBeFocused()` composer check).*
- [x] **`+` New message exact handle:** In `+` New message (`NewMessageDialog`), typing another human user's exact handle (including 1-char) shows that person with `@handle` (never `"Ask them for their code to message"`); clicking calls `start_dm_by_handle(slug, id)`, opens the 1:1 with composer focused, and closes the dialog. — *Verified: `src/tests/p1751-chat-handle-search.test.tsx` + `e2e/p1556-find-connect.spec.ts`.*
- [x] **No partial-handle browsing:** In both main chat Search and `+` New message, typing a partial handle (with a fixture whose display name is disjoint from the prefix and where the prefix is not another user's full handle) does NOT return a stranger. — *Verified: `e2e/integration/p1556-contact-code.spec.ts` (partial handle returns 0 rows) + `e2e/p1556-find-connect.spec.ts` (real prefix `C.slug.slice(0, -3)` renders `search-empty`).*
- [x] **Admin discovery & edge cases:** Any non-blocked non-admin user with no shared group/event/partnership finds the admin (`is_admin = true`) by display name in both search boxes (even when >20 other matches exist) with subtitle `"Clarity Pledge"` and can start a 1:1 via `start_dm`; when also a Clarity Partner, subtitle is `"Clarity Partner"` (priority 1 beats 4); when the caller IS the admin, self is excluded and calling `start_dm(stranger_uuid)` still fails closed; when blocked either way, the admin is hidden and refused. — *Verified: `e2e/integration/p1556-contact-code.spec.ts` (live TEST DB: `'Clarity Pledge'` label, `start_dm` succeeds, active Clarity Partner upgrades to `'Clarity Partner'`, block hides & refuses admin; `p.id <> v_uid` & reserved admin slot in `20261201091603_p1751_chat_search_and_handle_dm.sql`).*
- [x] **Profile page Message button:** Visiting a non-blocked human profile (`/p/<handle>`) while signed in shows **Message** (via `can_message_by_handle`), and clicking it calls `start_dm_by_handle(slug, profileId)` and opens the 1:1 (rate-limit errors surface `chatErrorText`); agent profiles and blocked profiles show no **Message** button. — *Verified: `src/tests/p1751-chat-handle-search.test.tsx` (`canMessageByHandle`, `startDmByHandle`, `chatErrorText` rate-limit toast, blank-slug fallback) + `e2e/p1556-find-connect.spec.ts` (live `/p/<slug>` check & click).*
- [x] **Client-safe legacy compatibility & TOCTOU / collision safety:** `can_message_profile(stranger_uuid)` still returns `false` for non-admin strangers (old clients never see a broken Message button); `start_dm_by_handle` refuses mismatched `p_expected`, unknown handle, self (`22023`), and case-variant slug collisions (`count > 1`). — *Verified: `e2e/integration/p1556-contact-code.spec.ts` (legacy `can_message_profile === false`, mismatched UUID, unknown handle, self `22023`, and real case-variant collision across both T1 & T2).*
- [x] **Block symmetry & race safety:** Blocking in either direction hides both users from `find_profile_by_handle` and `search_chat_people`, returns `false` from `can_message_profile` and `can_message_by_handle`, causes `start_dm_by_handle` to return the same `42501` message as an unknown handle, and prevents reopening even an existing DM via discovery clicks. — *Verified: `e2e/integration/p1556-contact-code.spec.ts` (both directions, uniform error message, post-DM block reopen refusal) + `src/tests/p1751-chat-handle-search.test.tsx` (`NewMessageDialog` calls `startDm` even on cached `dmConversationId`).*
- [x] **Agent exclusion everywhere:** An `agent_accounts` row (as target or as caller) is excluded from `find_profile_by_handle` and `search_chat_people`, returns `false` from `can_message_profile` and `can_message_by_handle`, and is refused by `start_dm`, `start_dm_by_handle`, `redeem_contact_code`, and `_chat_dm_for_share` (including when an existing DM or shared group exists). — *Verified: `e2e/integration/p1556-contact-code.spec.ts` (agent target & agent caller with existing DM refused across all RPCs).*
- [x] **UUID guard & shared 20/24h cap:** `start_dm(non_admin_stranger_uuid)` fails closed; `start_dm_by_handle` writes `created_by = v_uid` and shares the 20-new-DMs/24h cap with `start_dm` and `redeem_contact_code` (mixed calls cap at 20, reopening an existing DM succeeds past 20); `sd-guard-completeness.test.ts` and ACL/grant checks pass. — *Verified: `e2e/integration/p1556-contact-code.spec.ts` + `e2e/integration/p1512-chat-write-canary.spec.ts` (26/26 pass) + `src/tests/sd-guard-completeness.test.ts` (2/2 pass).*
- [x] **Error states & hidden-tab discipline:** When `find_profile_by_handle` rejects in either main Search or `+` New message, an error/Retry state is shown (never false "No one matches"); stale results from an earlier query are not actionable; debounced search dispatches do not fire while `document.visibilityState === 'hidden'`. — *Verified: `src/tests/p1751-chat-handle-search.test.tsx` (Retry in both boxes, hidden-tab + no-refetch on refocus in both hooks).*
- [x] **P1556 contact-code control intact:** Existing P1556 personal contact code flow (`My code` sheet, QR, `/connect/<token>`, reset, block, owner limit) continues to pass with an isolated user pair (asserting no DM existed before code redemption). — *Verified: `e2e/integration/p1556-contact-code.spec.ts` (12/12 pass) + `e2e/p1556-find-connect.spec.ts` (`beforeCount === 0` control passes).*
- [x] **Privacy disclosure truthful:** `src/app/content/privacy.md` accurately states all DM initiation paths (shared connection, contact code, exact `@handle` with name/photo lookup, admin, eligible canvas/letter shares) and all blocking effects. — *Verified: `src/app/content/privacy.md` updated and reviewed across 4 reviewers.*
- [x] **Visual QA passes:** Verified at 320px, 375px, and 1280px desktop on main chat Search (idle `"Search, @handle"` placeholder, exact handle hit, admin hit, error/empty state) and `+` New message (exact handle hit, admin hit), with zero overflow, clipping, or truncation regressions. — *Verified: independent Claude Sonnet vision QA (`PASS` on round 3 screenshots at 320px, 375px, 1280px in `/tmp/p1751-shots-r3/`).*

## Related

- [P1556](done/2026-06-10/p1556_find_and_message_a_person.md) (personal contact codes and exact-handle search — handle-messaging non-goal reversed here; contact codes kept intact)
- [P1512](done/2026-06-10/p1512_clarity_chat_v1_real_release.md) (Clarity Chat D1 shared-connection rule, D2 block & 20/day rate limit)
- [P1651](p1651_readable_handles.md) (readable/changeable handles — exact & current-only handle search preserved; "grants no messaging" superseded here)
- [P878](done/2026-04-22/p878_relationship_scoped_people_picker.md) & [P1650](done/2026-06-10/p1650_sharing_reaches_people.md) (`search_profiles` single-admin `unique_admin` pattern; `_chat_dm_for_share`; `decisions.md` 2026-06-06)
- `decisions.md` 2026-11-06 (P1556) · `decisions.md` 2026-06-06 (P878) · `decisions.md` 2026-06-30 (`sd-guard-completeness`)
