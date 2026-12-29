# Database Schema & Data Layer

## Overview

The Clarity Pledge uses Supabase (PostgreSQL) with Row Level Security (RLS). All database interactions go through the data layer at `src/app/data/api.ts`.

---

## Tables

### profiles

| Column | Type | Description |
|--------|------|-------------|
| id | uuid | Primary key (matches auth.users.id) |
| slug | text NOT NULL | Unique URL-friendly identifier (e.g., `john-doe`). NOT NULL enforced since P736 (2026-04-17). |
| email | text | User's email |
| name | text | User's full name |
| role | text | Job title/role (optional) |
| linkedin_url | text | LinkedIn profile (optional) |
| reason | text | Why they signed the pledge |
| avatar_color | text | Profile color theme |
| avatar_url | text | Photo URL: Google picture, or the user's own upload in the `avatars` bucket (P1418) |
| avatar_provider | text | `google` · `generated` · `gravatar` · `upload`. `upload` is never replaced by Google sign-in (P1418) |
| is_verified | boolean | Email verified status |
| created_at | timestamp | Signup timestamp |
| updated_at | timestamp | Last update timestamp |
| preferred_language | text, nullable | P1945: the app language, a tag from `src/i18n/languages.ts`; NULL reads as English. Not granted to any client role: the person's device goes through `sync_my_language(p_language, p_chosen)`, servers read `languages_of(p_ids)` with the service role |
| banner_credit | jsonb | P1453: `{ url, artist, sig, movement, ink, fidelity }` for an artist-style banner. Written only by the `generate-banner` / `generate-agent-banner` edge functions (service role); the `guard_profile_banner_credit` trigger pins it for anon/authenticated (NULL on INSERT, OLD on UPDATE). `CHECK` limits `ink` to `cream`/`sepia`. Readable via column GRANT and `get_profile_by_id`. The client shows the credit only while `banner_url` equals `banner_credit.url`. Migration `20261012200000` |

### witnesses

| Column | Type | Description |
|--------|------|-------------|
| id | uuid | Primary key |
| profile_id | uuid | Foreign key to profiles |
| witness_name | text | Endorser's name |
| witness_linkedin_url | text | Endorser's LinkedIn (optional) |
| witness_profile_id | uuid | FK if witness is also a user (optional) |
| is_verified | boolean | Endorsement verified status |
| created_at | timestamp | Endorsement timestamp |

### Profile Extensions (P117)

| Column | Type | Description |
|--------|------|-------------|
| ears_count | integer | Successful listener verifications (≥8/10) |
| verification_session_count | integer | Total verification sessions participated in |

Both maintained by database triggers. Calibration averages computed on-read via `AVG()`.

### clarity_sessions (Session Linking)

| Column | Type | Description |
|--------|------|-------------|
| code | text | 6-symbol room code, UNIQUE. **Minted server-side** (P1097): a BEFORE INSERT trigger fills it from `mint_clarity_room_code()` (CSPRNG, alphabet `A-Z` minus `I O` + `2-9`); INSERT on the column is revoked for anon/authenticated (they get 42501 if they send one) and SELECT was revoked by P1057 — the creator reads it back via `get_room_code_for_invite`. service_role may still insert an explicit code (fixtures). |
| creator_profile_id | uuid | FK to profiles (set when authenticated user creates) |
| joiner_profile_id | uuid | FK to profiles (set when authenticated user joins) |
| live_state | jsonb | Shared real-time session state (see below) |

#### live_state mutation contract (P399)

`live_state` is a JSON blob written by both participants concurrently. **Never do a full read-modify-write from local state.** Two write modes are enforced in `updateLiveState()`:

| Mode | When | DB call |
|------|------|---------|
| **Partial merge** | Updates don't include story/content fields | `patch_live_state(id, updates)` — `jsonb \|\|` merge; preserves all other fields |
| **Full overwrite** | Updates intentionally set or clear story fields | `updateClaritySessionLiveState(id, fullState)` — replaces entire column |

**`patch_live_state` RPC** (`supabase/migrations/20260220130000_patch_live_state_rpc.sql`):
```sql
UPDATE clarity_sessions
SET live_state = COALESCE(live_state, '{}') || p_patch
WHERE id = p_session_id;
```

**Why this matters:** `confirmedLiveStateRef.current` (the local "last confirmed" ref) can be stale if a subscription event was skipped while a write was in-flight. A full overwrite from a stale ref silently clears fields written by the partner. The partial merge makes stale-ref writes safe by default.

**Who may write (P1224).** Signed-in participants write by identity (`auth.uid()` is the creator or the seated joiner). An account-less guest writes its session — and leaves its seat — only as the seated guest, by presenting the seat credential `claim_joiner_seat` issued to it (P1269), and only while the seat is occupied; releasing the seat retires the credential. The client custodies it in `src/app/data/seat-secret.ts`, presents it via `src/lib/room-capability.ts`, and restores it whenever a session re-enters the client, so a reload keeps the guest able to act. A guest seat claimed before P1269 holds no credential and accepts no guest write; the guest re-joins through `claim_joiner_seat`, which issues a fresh one. Client side, a refused guest write surfaces as `GuestSeatLostError` (`api.ts` — including a row update that matched zero rows); the live page re-joins once and retries, else returns the guest to the join form. Migration: `20261014093000_p1224_guest_writes_require_seat_secret.sql`.

**Takeover starts a new session (P1494).** When `claim_joiner_seat` is called on a seat that was held, has shown no presence for 15 minutes, and the caller holds no valid credential, it does not re-use the row. In one transaction the old row is ended (`ended_at`, `status = 'completed'`), loses its seat credential and takes a freshly minted, unpublished `code`; a new row takes the room code with the creator's fields (`creator_name`, `creator_note`, `creator_profile_id`, `is_private`, `mode`, `expires_at`, `source_letter_id`, `source_story_id`, `target_listener_id`, `status`), default live state and the caller's seat; and `event_practice_rooms.session_id`, `event_sub_rooms.session_id` and open `clarity_live_invites.session_id` move to the new row. Turns, rounds, ideas, transcripts, badge points, verifications and member rows stay on the old row (the creator's history). `code` stays UNIQUE, so a creator's client sees a different `id` for its code; that is the signal to follow (live page). Migration: `20261102130000_p1494_session_rollover.sql`.

### event_practice_rooms (P406 — Practice Rooms)

Enables participants to signal session readiness on an event page without out-of-band link exchange.

| Column | Type | Description |
|--------|------|-------------|
| id | uuid | Primary key |
| event_id | uuid | FK → events (CASCADE DELETE) |
| creator_id | uuid | FK → profiles |
| session_id | uuid | FK → clarity_sessions (SET NULL on delete) |
| status | text | `waiting` \| `active` \| `closed` |
| created_at | timestamptz | Row creation time |
| expires_at | timestamptz | Default: `NOW() + 30 min`; rooms past this are excluded from polling |

**Constraints:**
- `idx_one_waiting_room_per_creator` — partial unique index on `(event_id, creator_id) WHERE status = 'waiting'`. One open room per person per event.

**RLS:**
- SELECT: public read (anyone can see open rooms)
- INSERT: `auth.uid() = creator_id`
- UPDATE: creator can update (close), joiner can set `status = 'active'`

**Service query pattern:** `getPracticeRooms` pulls the creator profile via a PostgREST FK join, and the session code via a SECURITY DEFINER accessor — **two calls, deliberately**:
```
event_practice_rooms
  *, creator:profiles!event_practice_rooms_creator_id_fkey(name, slug, avatar_color, avatar_url)
WHERE status IN ('waiting', 'active') AND expires_at > NOW()

get_practice_room_codes(p_event_id) -> (room_id, code)   -- same predicate, server-side
```

**Why the session code is no longer embedded (P1057).** The `code` column is the capability
`claim_joiner_seat` accepts, so it was revoked from `anon`/`authenticated` via a column-level
SELECT grant. A PostgREST FK embed compiles to a lateral subquery executed **as the request
role**, so column ACLs apply to `session:clarity_sessions(code)` exactly as they would to a
direct select — the old embed returns 42501, and because this path swallows errors into an
empty list, practice rooms would silently vanish from event pages rather than fail loudly.

Publishing the code to every visitor of a public event page remains intentional for this room
class ([FOUNDER DECISION 2026-08-13, P1057 D-A] — nobody is being excluded, which is the point
of an event). The accessor is a faithful port of that audience, scoped to sessions that have an
`event_practice_rooms` row; every other room's code goes dark.

---

### ready_submissions (P1083 — /ready distribution)

Ephemeral, no-auth submissions backing the always-visible distribution on `/ready`. No owner column, no identity — same anonymous-ephemeral shape as `clarity_feed_ideas`.

| Column | Type | Description |
|--------|------|-------------|
| id | uuid | Primary key |
| value | smallint | 0–10, `CHECK` constraint |
| created_at | timestamptz | Row creation time |

**RLS:**
- INSERT: public, `WITH CHECK (true)`
- SELECT: public, filtered to `created_at > now() - interval '10 minutes'` — this is the retention window's actual enforcement on the read side, independent of query shape
- No UPDATE/DELETE policy for clients

**Column-level INSERT grant (critical, not just RLS):** `anon`/`authenticated` hold `GRANT INSERT (value)` only — `id`/`created_at` keep their table-wide default grant revoked. Row-level `WITH CHECK (true)` says nothing about which *columns* a client may set; without the column-scoped grant, a client could POST `{"value":5,"created_at":"2099-01-01"}` and defeat the retention window permanently — a future date passes the SELECT policy's `>` filter forever and never matches the cron's `<` filter (adversarial review finding, 2026-08-17; reproduced and closed same day). Any future column added to this table needs the same column-grant treatment by default, not table-wide `INSERT`.

**Retention:** a `pg_cron` job (`cleanup_expired_ready_submissions`, every 5 min, gated by `pg_extension` existence check) hard-deletes rows older than 10 minutes. The SELECT policy above means expired rows are unreadable even if the cron job hasn't run yet.

**Migration:** `supabase/migrations/20260816120000_p1083_ready_submissions.sql`

### event_private_info (P1194 — registration-gated event details)

Event details visible only to the host and people holding an RSVP. Currently one field, the
group chat invite link.

| Column | Type | Description |
|--------|------|-------------|
| event_id | uuid | Primary key, FK → `events(id)` `ON DELETE CASCADE` |
| group_chat_url | text | WhatsApp/Telegram/Signal/Discord invite; `NULL` or empty ⇒ no group chat |
| updated_at | timestamptz | Last write |

**Why a side table and not a column on `events`:** `events` is `SELECT USING (true)` and every read
in `events-service-real.ts` runs `select('*', …)`. Protecting a column there would need a
column-level `REVOKE`, and a `REVOKE` makes `SELECT *` fail outright for `anon` — taking the whole
events page down. A separate table with its own RLS leaves every existing query untouched.

**RLS** (all policies `TO authenticated`):
- SELECT: host of the event **OR** holder of an `event_rsvps` row for it. Not `USING (true)`.
- INSERT / UPDATE / DELETE: host only. UPDATE carries a matching `WITH CHECK` so a host cannot
  repoint a row at an event they do not own.

**`events.has_group_chat`** — a public boolean on `events`, maintained by the
`sync_event_has_group_chat()` trigger (`SECURITY DEFINER`, `SET search_path = ''`). The *existence*
of a group chat is public; the URL is not. Without it the UI could not decide whether to show a
"register to join" prompt without leaking whether a link exists. Never written by a client. The
trigger syncs **both** `NEW.event_id` and `OLD.event_id` on UPDATE — a row moved between two events
owned by the same host would otherwise leave the vacated event's flag stuck `TRUE`.

**Client access:** `eventsService.getEventGroupChatUrl(eventId)` only — it returns `null` from the
database for an unauthorized caller rather than fetching-then-hiding. Never join this table onto a
publicly-readable `events` query.

**Migration:** `supabase/migrations/20260831120000_p1193_event_private_info.sql` (filename carries
the pre-renumber P-number; see its header)
**Integration test:** `e2e/integration/p1193-db-schema.spec.ts` (10 cases, live RLS)

### Canvas timing (P1529 E1)

`events.canvas_timing text NOT NULL DEFAULT 'at_event' CHECK (canvas_timing IN ('before','at_event'))`: where the Clarity Canvas is made for a sales mastermind. `at_event` (default): preparation is the communication part only (the two videos, the Clarity Meeting Principle and its points, the misunderstanding statements) and the host guides the canvas at the event; `before`: today's flow, the canvas is a preparation step at home. Read by the sales mastermind flow only; other flows ignore it. The host changes it through the ordinary events UPDATE policy (`updateEvent`, the Edit event form); no function or grant changed. Client: `Event.canvasTiming` (`src/app/types/event-fields.ts`), `eventUpdateColumns`. Edge functions read it to word the confirmation and reminder emails (`send-event-emails`, `dispatch-event-emails`). Migration: `20261112191500_p1529_canvas_timing.sql`. Test: `src/tests/p1529-canvas-timing.test.ts`.

### Canvas setup part (P1529 E5)

`event_canvas_setups(event_id uuid PK -> events ON DELETE CASCADE, started_at timestamptz, ends_at timestamptz)`: one row per event, when the sales mastermind's "Make your Clarity Canvas" part before round 1 ends. RLS on; ALL revoked, SELECT granted to `authenticated`, policy "visible with the rounds" = `can_see_event_rounds(event_id)` (a member of the room, the host); no client write. Written only by `host_start_canvas_setup(p_event uuid, p_seconds int)` (host only `42501`; Sales Mastermind only, `events.canvas_timing` must be `at_event`, 1..7200 seconds, and no round may exist, all `22023`; returns the end) and `host_end_canvas_setup(p_event uuid)` (host only; moves the end to now; idempotent). Nothing else reads the row: time running out blocks nothing. Client: `getCanvasSetupEnd` (read inside `getEventRoundsState` with `withCanvasSetup`, no poll of its own), `hostStartCanvasSetup`, `hostEndCanvasSetup` in `src/app/data/event-canvas-setup-service.ts`. Migrations: `20261112193000_p1529_canvas_setup.sql`, `20261112194500_p1529_canvas_setup_timing_check.sql`. Tests: `src/tests/p1529-canvas-setup.test.tsx`, `src/tests/p1529-canvas-setup-fold.test.ts`, `e2e/integration/p1529-db-schema.spec.ts` ("canvas setup").

### Hidden events (P1603 — "visible only with the link")

`events.is_hidden boolean NOT NULL DEFAULT false`. The database refuses a hidden event to strangers; no screen filters it.

- **`events` SELECT** ("Events are viewable unless hidden"): `NOT is_hidden OR host_id = auth.uid() OR app_private.viewer_has_rsvp(id)`. Only a hidden row reaches the helper.
- **An id is not access.** `event_rsvps` is public-by-id for public events, so the INSERT policy ("Authenticated users can RSVP") also requires `NOT app_private.event_is_hidden(event_id)`: a direct RSVP for a hidden event is refused. Registering for one goes through `rsvp_to_event_by_slug(p_slug) → 'ok' | 'already' | 'full' | 'cancelled' | 'not_found'` (authenticated only; locks the events row; the removed-registration and rsvped_at triggers still fire). The client only calls it for a hidden event (`src/app/data/event-hidden-rsvp.ts`).
- **Rows that carry a hidden event's id** are returned only to its host, the people themselves and the registered: `event_rsvps`, `event_practice_rooms`, `event_room_members` (SELECT policies call `app_private.viewer_sees_event(event_id)`).
- **`get_event_by_slug(p_slug text) RETURNS SETOF events`** (SECURITY DEFINER, anon + authenticated, allowlisted): one event, hidden or not, by EXACT slug. No list, no id lookup. The event page uses it when the table shows no row (`selectEventRowBySlugWith` in `event-slug-and-group-reads.ts`); `api/og.ts` reads every event through it and adds `noindex` for a hidden one.
- **`app_private` schema** holds the three policy helpers (SECURITY DEFINER, `search_path = ''`). It is not in the API's exposed schemas, so they cannot be called from the browser; they exist in a separate schema so they are not `public` RPCs (an exposed `event_is_hidden(id)` would be an oracle). They read `events`/`event_rsvps` as their owner, which is what keeps `events` ↔ `event_rsvps` from recursing.
- **Global discovery filters explicitly** (`.eq('is_hidden', false)`): the upcoming and past lists, org events/participation/summaries, the public tonight's-event candidates, the topic-tag cloud, and `getUpcomingPublicEvents`. The host and the registered can read a hidden row, so the access rule alone would let it displace a public one.
- **Series short links reach hidden events (P1649).** `resolve_series_alias(p_key text) RETURNS text` (SECURITY DEFINER, `search_path = ''`, anon + authenticated, allowlisted): alias key in, one slug out, null when nothing is upcoming. The rule behind each key is a row in `series_aliases` (`title_pattern` XOR `series_slug`, `topic_unset`, at most one `fallback_key`, one hop), which has RLS on, no policy and no anon/authenticated grants, so a caller can never pass a pattern. Order: public before hidden across the whole chain, then the key's own rule before its fallback, then `datetime`, then `id`; `status = 'upcoming'` and a 5-hour grace cutoff are applied inside. `api/series-redirect.ts` calls it. Adding an alias is a reviewed row insert on prod plus a `vercel.json` pair. Migration: `20261106164500_p1649_series_alias_resolution.sql`; behaviour test: `scripts/test-p1649-series-alias.sql` (rolls back).
- **Link:** a hidden event created as hidden gets a 16-character crypto-random slug ending (`event-hidden-slug.ts`); switching an existing event to hidden keeps its slug.
- **Known limit:** a link holder who has not registered sees no attendee names or count on the page (their RSVP reads return nothing), so a capped event shows no "full" until they try; the server still enforces capacity.
- **Operator tools:** a service-role read sees hidden events. `scripts/events/email-audience.py` skips hidden events as past audiences.

Migrations: `20261103030000_p1603_hidden_events.sql` (column, first policy, `get_event_by_slug`), `20261103040000_p1603_hidden_event_ids_private.sql` (helpers, RSVP/room policies, `rsvp_to_event_by_slug`). Tests: `e2e/integration/20261103030000_p1603_hidden_events.spec.ts`, `e2e/p1603-hidden-events.spec.ts`, `src/tests/p1603-*.test.ts*`.

### group_chat_opens (P1542 — "has this person opened this event's group chat?")

One row per person and group chat they tapped: `profile_id` (FK `profiles.id`, `ON DELETE CASCADE`),
`chat_key` (SHA-256 of the normalised invite URL), `first_opened_at`. Primary key `(profile_id, chat_key)`,
so one WhatsApp group shared by many hikes counts once.

- **The key is computed server-side** from `event_private_info`, so the private URL is never copied into
  this table and a client cannot claim an arbitrary key.
- **Reads:** own rows only (`profile_id = auth.uid()`). **Writes:** no insert/update/delete policy at all;
  the only writer is the `SECURITY DEFINER` RPC `mark_group_chat_opened(p_event_id)`, which refuses
  (42501) anyone who is neither registered for the event nor its host.
- **Read RPC:** `group_chat_opened(p_event_id)` returns false for a caller who may not see the chat, so it
  reveals nothing about events they are not registered for.
- **Private helpers** `group_chat_key(text)` and `group_chat_key_for_caller(uuid)` have EXECUTE revoked
  from `PUBLIC`, `anon` and `authenticated`.
- The client keeps a browser-local record first and falls back to it when the RPCs fail.

**Migration:** `supabase/migrations/20261027170000_p1542_group_chat_opens.sql`

### event_rsvps column grants (P1321)

`anon` and `authenticated` may SELECT only `id, event_id, profile_id, rsvped_at`
(`20261008220000_p1321_event_rsvps_column_grants.sql`). The other columns — email-dispatch
bookkeeping — are read by the service role only. Consequences: `select('*')` on `event_rsvps` from
a client fails with a permission error (count with `select('id')`); a **new column is unreadable by
clients until it is added to that grant** — the same default-deny pattern as `profiles` below.

### event_rsvps.mailgun_message_ids (P947, P1380, P1425 — scheduled event emails)

One jsonb object per RSVP: `{ reminder, feedback, starting_soon, starting_soon_for }`. Each kind's
value is absent (never attempted / cleared for re-sending), `'PENDING'` (claimed, being sent), a
Mailgun message id, or `SENT_NO_ID`. The kind's claim token is in `reminder_attempted_at` /
`feedback_attempted_at` / `starting_soon_attempted_at`.

**Write path — the only one:** `public.set_rsvp_message_ids(...)` (service_role only), a per-key
compare-and-set in one UPDATE: applies only if `mailgun_message_ids->>key` equals the expected value
(and, when given, the kind's `*_attempted_at` equals the expected token and the kind's schedule /
the event start equals `p_scheduled_for` with the event not cancelled); changes only the keys in
the patch (string sets, JSON null removes). Edge functions call it through
`supabase/functions/_shared/rsvp-message-ids.ts`. Never `.update({ mailgun_message_ids: ... })` —
`src/tests/p1425-message-ids-writers.test.ts` fails on it.

**`email_send_log.claim_token`** (P1425): the claim token a scheduled send was made under. A claim
stuck past its threshold is repaired from the log only by exact token match.

**Migrations:** `20260223212057_add_mailgun_ids_to_rsvps.sql`,
`20261006120000_p1425_set_rsvp_message_ids.sql`,
`20261006130000_p1425_claim_schedule_check_and_log_token.sql`
**Tests:** `supabase/functions/_shared/p1425-dispatch.test.ts` (Deno, live against the test project,
Mailgun stubbed)

### Email preferences (P1815)

Registry of every kind of email: `supabase/functions/_shared/email-kinds.ts`. The shared sender
`sendEmail` (`_shared/email-helpers.ts`) is the only code that posts to the mail provider and
requires a registered kind.

| Table | Purpose |
|---|---|
| `email_kind_stops` | `(profile_id, preference)` primary key; `preference` is `messages` or `event_reminders`; `stopped_at`. A row = the person stopped that preference. Owner may SELECT and DELETE. Turning a kind back on goes through `email-preferences` (`clearStops`), which also clears the `STOPPED` markers; a raw DELETE of the row leaves them, so that kind stays silent for already-marked registrations (known limit). No INSERT policy: stopping goes through `email-stop` / `email-preferences`, which also cancel queued mail. |
| `chat_alert_mutes` | `(profile_id, conversation_id)` primary key, `muted_at`. A row = alerts muted for that chat. Owner may SELECT, DELETE, and INSERT own rows for chats `chat_my_access()` lists. P1810 reads it. |
| `chat_mentions` | P1521. `(message_id, profile_id)` primary key, `conversation_id`, `thread_root_id` (no FK: the row goes with its message), `created_at` (the message's), `seen_at`. One row per person tagged with @. Written only by triggers on `chat_messages`; owner may SELECT own unseen rows. `chat_messages.mentions` jsonb `[{id, name, at}]` holds who is tagged where (`at` = 0-based character position) |
| `email_stop_tickets` | `token_hash` primary key (sha256 of the opaque ticket in the email), `profile_id`, `chat_ids uuid[]`, `source_kind`, `created_at`, `expires_at` (90 days), `used_at` (single use). RLS on, no policies: service_role only. |

A stop leaves the marker `STOPPED` in `event_rsvps.mailgun_message_ids.<reminder|starting_soon>`
(never an empty key; written only through `set_rsvp_message_ids`, which already supports any
string-to-string compare-and-set). Migration: `20261209102913_p1815_email_preferences.sql`.
**Tests:** `supabase/functions/_shared/p1815-email-stops.test.ts`, `p1815-email-stop-endpoint.test.ts`,
`p1815-email-preferences-endpoint.test.ts` (Deno, no network).

### agent_accounts (P1104 — machine readings of public figures)

A registry, not a flag. An **agent account** is a persistent machine reading of a real public
figure, assembled from quoted sources; it carries positions the subject never took and must never
render as that person. **Row existence — not a column value — answers "is this an agent?"**

| Column | Type | Description |
|--------|------|-------------|
| profile_id | uuid | PK, `REFERENCES profiles(id) ON DELETE CASCADE` |
| subject_key | text | `NOT NULL UNIQUE` — stable identity of the subject across sources |
| operator_name | text | `NOT NULL` — the human answerable for the account; rendered as "Operated by {name}" |
| created_at | timestamptz | Row creation time |

**Why row-existence over a boolean column:** a column outside `p877`'s explicit profile-read grant
list returns `undefined` → falsy → an agent renders as a person. Absence of a row is unambiguous in
the safe direction, and it replaced seven hand-maintained profile-projection lists. See
`decisions.md` 2026-08-19 for why an in-code constant was rejected as *more* dangerous, not less.

**Column-level SELECT grant (critical):** `anon`/`authenticated` hold
`GRANT SELECT (profile_id, operator_name)` only. `subject_key` is deliberately excluded, so
`select('*')` returns `42501` rather than leaking which real person an account reads. Table-wide
grants are revoked. Same pattern as `ready_submissions` above (P877/P886 lineage).

**Creation is service-role only:** `create_or_reuse_agent_account(...)` — `SECURITY DEFINER`,
`EXECUTE` granted to `service_role` alone — commits the `profiles` row and the registry row
together. `profiles.id` is `uuid references auth.users` with **no default**, so the caller mints the
GoTrue user first and passes its id. The function sets `is_verified`/`has_pledged` to `false`
explicitly: `has_pledged` **defaults to TRUE**, so an insert that omits it creates an agent holding
a pledge.

**Reserved name + no self-promotion:** `is_reserved_agent_name()` (NFKC-normalised, invisible-char
and homoglyph folded, first-token test) is enforced inside `guard_profile_trust_columns()` — which
must stay **`SECURITY INVOKER`**; making it `DEFINER` switches `current_user` to the owner and
disables the P880/P878 trust-column pinning wholesale. `mark_self_verified()` and
`set_my_pledge(true)` both consult the registry, so an agent holding a live session cannot verify or
pledge itself. `DELETE`/`TRUNCATE` are revoked from `service_role` and a `BEFORE DELETE` trigger
guards the table.

**Client read is paginated:** PostgREST caps at `max_rows = 1000` and truncates silently, so
`agent-accounts-service.ts` pages with an explicit `ORDER BY` and throws rather than returning a
partial registry — a short read here renders agents as people.

**Migrations:** `20260819120000_p1104_agent_accounts.sql`,
`20260819160000_p1104_reserve_agent_name_at_the_table.sql`,
`20260819170000_p1104_agents_cannot_self_promote.sql`

### contact_codes / contact_code_redemptions (P1556 — personal codes that start a 1:1)

Migrations: `20261106100000_p1556_contact_codes.sql`, `20261106100100_p1556_review_fixes.sql`.

- **`contact_codes`** — one row per person: `profile_id` (PK, cascades), `token` (32 hex characters, 128 bits from
  `gen_random_bytes`, unique), `created_at`, `reset_at`. RLS on with **no policies** and every grant revoked: a token is
  read only through `get_my_contact_code()` by its owner. Agent accounts (`agent_accounts`) get no row.
- **`contact_code_redemptions`** — one row per 1:1 a code started (`owner_id`, `redeemer_id`, `conversation_id`,
  `created_at`). Counts the owner-side limit (20 new chats a day from one person's code, across resets); `start_dm`'s
  own limit counts only the person starting. Same lockdown: no policies, no grants.
- **Functions** (all SECURITY DEFINER, `search_path = ''`): `get_my_contact_code()` and `reset_my_contact_code()`
  (authenticated, own row; reset replaces the token under the row lock redemption also takes);
  `lookup_contact_code(token)` (anon and authenticated: name and photo only; nothing for an invalid token, an agent, or a
  signed-in caller blocked either way); `redeem_contact_code(token)` (authenticated: the only path past
  `_chat_shared_reason`; checks own code, block either way, both daily limits, and returns an existing 1:1 first);
  `can_message_profile(id)` and `find_profile_by_handle(handle)` (exact, case-insensitive slug match; never yourself or
  someone blocked either way).
- The token rides in `/connect/<token>`: redacted like a room code (`url-token-redaction.ts`, `index.html`), and session
  recording is off on that route and while the code sheet is open.

### video_summaries (P1349 — one summary per source video)

One row per source video (`provider` + `video_id`, unique) — the per-video identity that
`stories.video_url` alone never gave. Holds an AI-written, neutral summary of the whole video:
`title`, `channel`, `duration_seconds`, `summary` (prose), `key_points` (1–3), `moments`
(`[{t: seconds, note}]`), plus provenance (`written_by`, `checked_by`, `checked_at`, `confirmed_at`).

`status` is `draft` → `checked` (a different agent verified it against the transcript; a CHECK
forbids `checked_by = written_by`) → `confirmed` (operator checked it against the video).
**RLS exposes `confirmed` rows only** to anon/authenticated; there are no write policies, so writes
are service-role only. The client reads it in `src/app/data/video-summaries-service.ts`: the
"Read video summary" link under a player renders only for ids in the confirmed set.

**Content lock (P1357).** `transcript_sha256` records the caption file the writer read. Trigger
`video_summaries_content_lock` stamps `updated_at` on every UPDATE and, when any published field
(`title`, `channel`, `duration_seconds`, `tldr`, `summary`, `key_points`, `moments`) or the
transcript hash changes, forces `status = 'draft'` and clears `checked_by/_at` and `confirmed_at` —
so a check always describes the content it checked. Rows are written only by the operator tool
`scripts/video-summary.mjs` (draft → check → confirm).

### Stories, Points & Calibration Tables (P117)

Seven tables added by P117. Full schema details in [architecture.md](architecture.md#stories-points-and-calibration-api).

| Table | Purpose |
|-------|---------|
| `stories` | User-created content (content, understood_count; `title` dropped by P701 — see P1227) |
| `story_versions` | Immutable snapshots, auto-created by trigger |
| `points` | Statements users take positions on |
| `story_points` | Many-to-many junction (stories ↔ points); `author_id UUID NOT NULL` + `UNIQUE(author_id, point_id)` since P465 |
| `point_positions` | Current user positions (7-point Likert) |
| `point_position_history` | Audit log of position changes (trigger) |
| `story_verifications` | /live verification records; `story_id`/`version_id` nullable since P413 |

**`system_tags` column (P630):** Both `stories` and `points` have a `system_tags text[] NOT NULL DEFAULT '{}'` column that holds system-controlled tags (`st\d+`, `v\d+`, `understanding`, `misunderstanding`). The `tags` column holds only user-created hashtags. System tags are never writable by clients — only DB triggers, migrations, the service role and SECURITY DEFINER functions modify `system_tags`. The `protect_system_tags()` trigger (P630, extended by P1508) refuses a client INSERT carrying any system tag (`42501`) and silently restores `system_tags` on a client UPDATE. It identifies a client by `current_user` (`authenticated`/`anon`), not `current_setting('role')`, which still reads `authenticated` inside a SECURITY DEFINER function. P1508 adds the twelve Clarity Canvas box tags (`canvas:problem` … `canvas:world-needs`, `src/lib/canvas-boxes.ts`), written only by the service role. The `extract_hashtags_from_content()` trigger writes only user tags to `tags`. The `sync_story_st_tags_to_points()` trigger reads/writes `system_tags`.

**Position movement reads (P1061):** `get_story_movement_rows(uuid[])` (a page of stories, capped at 200 ids) and `get_point_movement_rows(uuid)` return raw rows (live author-rated explain-backs, history and current positions, agent ids; for a point also names, and for a signed-in caller the events and public groups its holders are in) as one jsonb value, so no read stops at the 1000-row page. Both are **SECURITY INVOKER**: every row has passed the caller's own policies, so they show nothing a caller could not select table by table. The counting rules are in `src/lib/position-movement.ts`; `scripts/test-p1061-movement-visibility.sh` probes them on TEST as anon, a stranger, a former holder, a letter speaker and a private-group member (`20261117160000_p1061_position_movement_reads.sql`). They count only where the caller reads every row behind a count: stories that are public or the caller's own, points that are public or validated by the caller; cancelled events are not offered (`20261117190000_p1061_movement_reads_whole_rows_only.sql`). `get_point_movement_rows` applies the same point rule itself: for a point that is neither public nor validated by the caller it returns `point_id` null and every list empty (`20261117200000_p1061_point_movement_whole_history_guard.sql`), a server-side backup to the point page's own gate.

**Calibration reads (P1798):** `_calibration_records(p_profile uuid)` (SECURITY DEFINER, no client grant) returns one row per counted record for a person, in their own role: `/live` rows in `story_verifications` with both ratings set, and finished, revealed first checks of call/meeting-room listening rounds whose Speaker moved the slider off its resting value (watchers never). `get_profile_calibration(p_profile_id)` (anon + authenticated) aggregates it: Listener count and averages for everyone (averages only at 5+ records); Speaker count and averages only when `auth.uid()` is the profile's owner, NULL otherwise. `get_my_listener_calibration_diffs()` (authenticated, own rows) lists the same records, with a round's topic and chat link only while the caller can read that chat. Letter rows store `speaker_rating` NULL ("not rated"); the trigger `trg_p1798_letter_sender_rating_not_rated` turns a client's legacy 0 into NULL before RLS checks it.

**Migrations:** `supabase/migrations/20260204_stories_points_calibration.sql` (initial), `20260222120000_p413_nullable_story_verifications.sql` (nullable FKs + NULL guard on `update_story_understood_count` trigger), `20260403120000_p630_system_tags.sql` (system_tags separation), `20261019120000_p1508_system_tags_write_guard.sql` (guard extended to INSERT).

**Trigger NULL-guard pattern:** Any trigger on `story_verifications` that touches `story_id` must guard against NULL — `IF NEW.story_id IS NULL THEN RETURN NEW; END IF;` — since exchanges without a story are now valid rows.

**`stories.video_url` / `stories.video_quotes` (P1141):** A story may carry a source video instead of an image. `video_url` is the canonical watch URL and is the **only** stored video field — the player, the thumbnail and the open-at-timestamp fallback are all re-derived from it, so no two stored fields can drift apart. It is constrained by `stories_video_url_allowlisted_host`, a CHECK that admits only the allowlisted video hosts; an absent or unparseable value is treated exactly as "this story has no video" and every surface renders as it did before P1141. `video_quotes` is `jsonb` holding the supporting quotes with per-quote timecodes plus the video duration — normalize it through `normalizeVideoQuotes()` rather than reading it raw. Migrations: `20260823120000_p1141_stories_video_reference.sql` (columns + CHECK), `20260823120100_p1141_seal_rpc_video_fields.sql` (carries both fields through `seal_and_send_letter` so a sealed letter snapshots them).

**Reserved account namespaces (P1104):** Two channels are reserved so a machine account can never be mistaken for a person, and a person can never wear a machine's identity. `is_reserved_agent_name(text)` reserves the `Agent · ` display-name prefix; `is_reserved_agent_slug(text)` reserves the `agent-` URL prefix and `is_reserved_machine_slug(text)` still reserves the retired `machine-` one. Both normalise with **NFKD**, strip invisible characters, fold confusables, strip the combining marks NFKD exposes, and then test the first token — the mark strip is load-bearing, because a combining mark is not `[[:alnum:]]` and would otherwise split the very token being tested (a confirmed bypass, closed by `20260824140000_p1104_slug_guard_decompose.sql`). Each is enforced at three points: the `guard_profile_trust_columns` trigger (SECURITY INVOKER, so it sees the client role), `upsert_my_profile` (SECURITY DEFINER, so the trigger's client branch never fires inside it and it keeps its own copy), and a positive assertion in `create_or_reuse_agent_account` — an agent account cannot be created without both markers. Migrations: `20260819160000`, `20260820091000`, `20260820092000` (name), `20260824120000`, `20260824140000` (slug), `20260904140000`/`20260904150000`/`20260904160000` (the `agent-` predicate), `20260904170000` (its call sites).

**P1212, 2026-09-04 — the namespace was renamed and the old one stayed shut.** `create_or_reuse_agent_account` now REQUIRES `agent-`; the trigger and `upsert_my_profile` refuse `agent-` AND `machine-` from clients. The asymmetry is deliberate: reserving both against clients costs nothing, while requiring both of an agent is impossible. A retired namespace is a more attractive impersonation target than a live one, because the links already in circulation point at it.

**Known gap, live since `20260824140000` and inherited by both predicates:** the combining-mark strip keeps `[:alnum:] [:space:] [:punct:]` and drops the rest — and Unicode classifies `~` as Sm (Math Symbol), not punctuation. So `machine~x` and `agent~x` tokenise as one word and are NOT reserved. Same for `+ < = > | $ ^` and backtick. `e2e/integration/p1212-agent-slug-reservation.spec.ts` asserts the current behaviour so a fix fails the test loudly instead of passing silently.

**`stories.current_version` invariant (P833):** `stories.current_version` must always point to a row that exists in `story_versions`. Enforced by `trg_check_story_version_invariant` — a `DEFERRABLE INITIALLY DEFERRED` constraint trigger that fires at COMMIT time (after all AFTER ROW triggers, including `trg_story_initial_version`). Direct `UPDATE stories SET current_version = N` where no matching `story_versions(story_id, version_number = N)` row exists will raise at commit. `seal_and_send_letter` also runs a pre-flight LEFT JOIN IS NULL check and raises before sealing if any story has a missing version row. See `supabase/migrations/20260513000000_p833_seal_rpc_version_desync.sql` and [decisions.md § 2026-05-14](../decisions.md).

**story_versions INSERT RLS pattern (P465):** `story_versions` uses a SECURITY DEFINER trigger (`create_initial_story_version`) for auto-creation. When adding an INSERT policy, use `current_user = 'postgres'` for the trigger-context branch — NOT `auth.uid() IS NULL`. In Supabase, SECURITY DEFINER triggers run as the `postgres` role; `auth.uid() IS NULL` is too broad and also matches anonymous API callers (`anon` role). See `supabase/migrations/20260302130000_story_versions_insert_policy_v2.sql` and [decisions.md § 2026-03-02](../decisions.md).

**Moving a write behind SECURITY DEFINER discards the RLS predicates it replaces (P1053):** a definer function bypasses RLS entirely — not just the policy, but *each condition inside it*. A write that was bound by an RLS UPDATE policy loses every one of those bindings the moment it moves into an RPC, and nothing warns you: the function compiles, the tests pass, and the lost predicate is invisible unless you diff the policy against the new body line by line. **Before moving any write behind SECURITY DEFINER, enumerate the policy's predicates and account for each one explicitly in the new function.** P1053 lost an addressee binding this way and only found it under adversarial review.

**NULL-safety in a definer guard is decided by the CONSTRUCT, not the operator (P1053):** plpgsql **skips an `IF` whose condition evaluates to NULL**, so a refusal guard written as `IF <condition involving a nullable column> THEN RAISE` silently becomes an *allow* whenever that condition is NULL. The identical expression inside a `WHERE` clause excludes the row instead — zero rows updated, exception raised — which is fail-**closed**. Same text, opposite failure direction. **Use `IS DISTINCT FROM` / `IS NOT DISTINCT FROM` for any comparison against a nullable column inside an `IF`;** they never return NULL. A grep for the predicate cannot find this class — the safe and unsafe cases are textually identical. Guards on the seat-claim path are pinned in `src/tests/sd-guard-completeness.test.ts` (`CRITICAL_PREDICATES`) so a future `CREATE OR REPLACE` that drops one fails a test; when adding a needle there, **verify it occurs exactly once in the function body** — a substring that also matches a neighbouring guard provides no protection.

**SECURITY DEFINER stripping risk:** Supabase `db push` or schema diff operations can silently strip `SECURITY DEFINER` from trigger functions. Never rely solely on SECURITY DEFINER to bypass RLS for triggers. Belt-and-suspenders: pair with an RLS policy that also works if the attribute is stripped (e.g., `WITH CHECK (auth.uid() = user_id)` instead of `WITH CHECK (false)`). Verify `prosecdef` in `pg_proc` after deployments. See [decisions.md § 2026-04-09 "SECURITY DEFINER can be silently stripped"](../decisions.md).

**story_points author_id (P465):** `story_points` has `author_id UUID NOT NULL` (FK to `profiles.id`) and a `UNIQUE(author_id, point_id)` constraint since P465. When inserting into `story_points` via test helpers or service layer, always look up `stories.author_id` first — don't assume it from the current session user.

**Services:** Interface-based pattern — see [architecture.md § Service Layer](architecture.md#service-layer-pattern).

**Content conventions (for agents working with stories/points data):**
- **"Latest" content** = `stories.content` or `points.statement` directly. `story_versions` is an immutable audit trail (trigger-created on every edit) — never query it to find current content.
- **Tags live in two places:** `system_tags` column (system-controlled: `st1`–`st9`, `v1`/`v2`, `understanding`/`misunderstanding`) and inline hashtags in content text (`#st8`, `#partners`). The `tags` column holds user-created hashtags extracted by trigger. To find content by topic, search content text (`ilike '%#st8%'`), not the `tags` column (which may be empty for older content).
- **Naming:** `st8` = story 8's point set. `st8-a` = anti-point for story 8 (a point with the opposing framing). Points and anti-points are both rows in `points` — no separate table.
- **Version markers:** `#v1`, `#v2` etc. appear as hashtags in content text and as `v1`, `v2` in `system_tags`. They mark content revisions. The highest version number in `system_tags` is the current version.

### Clarity Letters (P581)

Five tables for async comprehension assessment via letters.

| Table | Purpose |
|-------|---------|
| `clarity_letters` | Letter metadata (source doc, sender, mode, status) |
| `letter_deliveries` | Per-receiver tracking (token, status, progress) |
| `letter_story_snapshots` | Immutable story+version snapshots at seal time |
| `letter_predictions` | Sender's predictions per story (**sealed-bid**: receiver sees only after rating) |
| `letter_point_responses` | Forward-only receiver positions (INSERT only, no UPDATE). UNIQUE constraint `letter_point_responses_unique` on `(delivery_id, point_id)` — first write wins. |

**Column additions:** `story_verifications.source` (TEXT, default 'live'), `.verified` (BOOLEAN, default true), `.sort_order` (INTEGER), `clarity_sessions.source_letter_id` (UUID FK).

**Sealed-bid RLS:** `letter_predictions` SELECT: sender always; receiver only after matching `story_verifications` row with `source='letter'` exists. Per-story reveal, not all-or-nothing.

**Circular RLS pattern:** `_is_letter_sender()` and `_is_letter_receiver()` SECURITY DEFINER helpers break cross-table RLS recursion (letters↔deliveries). See decisions.md 2026-04-04.

**`letter_deliveries` insertion contract:** `WITH CHECK (false)` on all INSERT paths — no direct client insert ever succeeds. Four SECURITY DEFINER write paths: (1) `seal_and_send_letter` (seal-time delivery creation, P757 — lower() email→profile lookup), (2) `add_recipient_to_sealed_letter` (post-seal recipient addition, P731; since P1650 a `lower(email) = lower(p_email)` lookup, like seal), (3) `create_letter_delivery` (already-authenticated one-to-many path, P707 — uses `auth.uid()` directly), (4) `confirm-letter-response` edge function (anon→signup flow). Never add a permissive INSERT policy. **`created_by_sender` (P1650):** `boolean NOT NULL DEFAULT false`, not client-readable or writable (no column grant). Paths (1) and (2) write `true`; every other creator leaves the default `false`. Only a `true` row ever posts a chat card (see "Sharing reaches people"). **`receiver_profile_id` invariant:** every write path must attempt the profile lookup and populate `receiver_profile_id` when a match exists — NULL rows are invisible to `get_inbox_items` Branch 1. See decisions.md 2026-04-18.

**`get_inbox_items()` RPC — return shape contract** (SECURITY DEFINER, returns JSONB array, authoritative as of P755):

| Field | Branch 1 (`received`) | Branch 2 (sender view) |
|---|---|---|
| `type` | `'received'` | `'recipient_in_progress'` / `'link_respondent_in_progress'` / `'recipient_responded'` / `'link_respondent'` |
| `delivery_id` | uuid | uuid |
| `letter_id` | uuid | uuid |
| `title` | string | string |
| `actor_name` | string (sender name) | string (receiver name) |
| `actor_slug` | string (sender slug) | string or null (null for link respondents) |
| `timestamp` | `created_at` | `COALESCE(completed_at, created_at)` |
| `read_at` | timestamptz or null | timestamptz or null |
| `completed_at` | timestamptz or null | timestamptz or null |
| `stories_rated` | integer | — |
| `total_stories` | integer | — |
| `steps_completed` | integer | integer |
| `total_steps` | integer | integer |

Branch 2 WHERE: `cl.sender_id = v_user_id AND (ld.completed_at IS NOT NULL OR ld.status = 'in_progress') AND receiver_profile_id != v_user_id`. LIMIT 20, ORDER BY `(item->>'timestamp')::timestamptz DESC`. **When replacing this RPC, diff every field against this table — P725 silently dropped 5 fields by omission. See decisions.md 2026-04-18.**

**RPCs:** `get_letter_by_token`, `seal_and_send_letter` (atomic seal + content denormalization + public story filter), `reveal_prediction`, `persist_anonymous_completion`, `get_letter_for_reading` (anon-safe, token-validated), `claim_letter_delivery` (sets receiver_profile_id), `submit_point_response_by_token`, `submit_rating_by_token`, `reveal_prediction_by_token`, `update_delivery_status_by_token`.

**Anonymous engagement:** Token-based RPCs bypass RLS for anonymous recipients. Positions work anonymously; rating requires authentication (`story_verifications.listener_id` FK to profiles). `seal_and_send_letter` denormalizes `story_versions.content` + `story_points` + `point_positions` into `letter_story_snapshots.point_config` JSONB at seal time.

**What a letter may hold (P1915):** `seal_and_send_letter` refuses a letter whose source doc its sender neither owns nor can read as a public doc, and copies a story only when the sender may read it: a public story, the sender's own, or a story in the sender's own doc whose author is a registered agent account (an agent's reading placed there by a server write). A story left out does not stop the seal. The seal locks the letter row from its first read. A member creates a letter as a draft only, from their own doc or a public one, and an edit must leave it a draft with such a source (the INSERT and UPDATE policies on `clarity_letters`); only the seal function marks a letter sealed. `doc_stories` rows are client-updatable in `position` and `point_config` only (a column grant, the P1446 pattern); which story and which doc a row links is fixed when the row is created. Migrations `20261225034658_p1915_letter_snapshot_scope.sql`, `20261225043625_p1915_letter_seal_row_lock.sql`, `20261225050225_p1915_letter_source_and_agent_stories.sql`; pinned by `src/tests/sd-guard-completeness.test.ts` and `src/tests/integration/p1915-letter-snapshot-scope.test.ts`.

**`letter_point_responses` conflict handling divergence (P768):** `submit_point_response_by_token` (token RPC) uses `ON CONFLICT ON CONSTRAINT letter_point_responses_unique DO NOTHING` — crash-safe on re-open. `submitPointResponse` in `letters-service.ts` (authenticated path) uses plain `.insert()` with no conflict handling — throws 409 on re-open. Any new write path to this table must use `ON CONFLICT DO NOTHING`. Hooks that drive UI for this table must rehydrate existing rows from the DB on mount (before first render) so the insert is never attempted for already-answered points. See decisions.md 2026-04-20 [technical].

**Migrations:** `supabase/migrations/20260403224331_p581_clarity_letters.sql`, `20260404*_p642_*.sql` (4 files — reading RPC, seal denormalization, claim delivery, anon engagement RPCs)

### P703 — Letter-Sourced /live Sessions

Adds inbox-invite delivery for letter-sourced Clarity Sessions (pre-loaded baseline ratings, phase skip).

**New columns on `clarity_sessions`:**

| Column | Type | Description |
|--------|------|-------------|
| `source_story_id` | uuid FK → stories | Story being verified in this session |
| `target_listener_id` | uuid FK → profiles | Designated recipient; gates session access when set |

(Note: `source_letter_id` was added by P581 — see column additions entry above.)

**New table: `clarity_live_invites`**

| Column | Type | Description |
|--------|------|-------------|
| `id` | uuid PK | Row id |
| `session_id` | uuid FK → clarity_sessions (CASCADE DELETE) | The session the invite points to |
| `target_user_id` | uuid FK → profiles | Recipient of the invite |
| `created_at` | timestamptz | Invite creation time |
| `updated_at` | timestamptz | Bumped by `resendLiveInvite()` to re-ping Realtime |
| `closed_at` | timestamptz | Set by `complete_clarity_session` RPC when session ends |

**Constraints:**
- `clarity_live_invites_open_unique` — partial unique index on `(target_user_id) WHERE closed_at IS NULL`. One open invite per recipient at a time.
- Server trigger: `trg_resend_rate_limit` — rejects `updated_at` bumps more than once per 30s.

**RLS on `clarity_live_invites`:**
- SELECT: recipient (`target_user_id = auth.uid()`) or session creator
- INSERT: session creator only
- UPDATE: session creator only (for resend bump + close)

**RPCs:**
- `complete_clarity_session(p_session_id uuid)` — SECURITY DEFINER; atomically sets `clarity_sessions.status = 'completed'` and `clarity_live_invites.closed_at = now()`. Called on session end for letter-sourced sessions.

**Migrations:** `supabase/migrations/20260414100001_p703_letter_sourced_live.sql`, `20260414100002_p703_live_invites_cron.sql`

### transcribe_rooms / transcribe_room_members / transcribe_messages (P1149, P1207, P1236)

`/transcribe` — a room of signed-in people, each on their own device, transcribing into one shared
attributed chat while their audio lands in the ML bucket.

**`transcribe_rooms`** — `id`, `code` (UNIQUE), `event_id` (nullable — an ad-hoc room has no event),
`created_at`, `ended_at`.

**P1604: a room can belong to a chat.** `transcribe_rooms` gains `conversation_id` (the chat; NULL = a plain
`/transcribe` room, history only), `part_no` (1, or 2, 3... after the 3-hour roll) and `continues_room_id` (the earlier
part). A partial unique index allows ONE open room per conversation. An event's chat maps server-side to its event room
while the event is inside its window and is not a hike (`series_slug = 'social-hike'`); otherwise the chat gets its own
room with no event. `enter_transcribe_room(..., p_event_id, p_conversation_id)` joins the one open room or opens it; with
neither id it opens a NEW plain room each time (others join by code). Enter, join and create require chat access for a
chat's room (`assert_transcribe_chat_access`); the mirror never has one. Every path that fills or ends a room takes the
room row lock first (enter, join, end, the sweep, the roll). The last `end_transcribe_room_capture` closes the room in
the same transaction (no grace period); a start or join anywhere else ends the caller's other open captures (rule 7).
The sweep also ends a room whose open members have all been paused 10 minutes (`transcribe_room_members.paused_since`,
set by the heartbeat, cleared by a slice) and rolls a room at 176 minutes into Part 2 (`_transcribe_roll_room`: the people
still recording are seated, `consent_given_at` copied and `consent_carried_from_room_id` set, each with a new session).
`transcribe_round_clean_jobs.event_id` may be NULL; a room job's place gains `session` (a chat's or plain room), and
`conversation_id` names the chat. `transcribe_clean_texts (job_id, member_id, chunk_ms, text)` keeps every job's cleaned
text for history, separate from `transcribe_room_transcripts`; clients read it only through `get_my_clean_transcript(room)`,
which returns the jobs the caller was a seat of. `transcribe_session_threads (room_id PK, conversation_id, root_message_id)`
is the thread of one room's session; its root has `system_kind = 'outside_rounds'` and body
`session|<start ISO UTC>|<part_no>`, which the client shows as a date and time in the reader's time zone.
`get_chat_live_transcription(conversation)` powers the "{name} is transcribing, join" line. It also returns `recording_ids` (the profiles recording), `stopped_ids` (the profiles whose current end in that room
is their own press of Stop: `capture_stopped_at = capture_ended_at`; a seat ended any other way, by the sweep, End
call, a closed tab or a failed microphone, is in neither list) and `room_created_at`. A call uses these to join and
stop together (P1711).

**Which way a finished session goes (P1861).** A finished session without rounds may post its live text instead of being
cleaned, when every microphone's live text is known complete and the microphones do not repeat each other.
`transcribe_live_pieces (member_id, run_id, sequence, end_ms, audio_ms, is_last, outcome, message_id, received_at, PK (member_id,
run_id, sequence))` has one row per live piece `transcribe-slice` handled, silent ones included (`outcome`: `stored`, `silent`,
`duplicate`, `end`); numbers and codes only, service role only. A run is one recorder start, so a gap in `sequence` is a lost
piece, and no rows at all means "not known". `transcribe_round_clean_jobs` gains `route` (`live` | `cleanup`, NULL until decided),
`route_reason` (a code) and `route_stats` (numbers). `decide_clean_route(job, attempt, route, reason, stats)` saves the route
before anything is posted; the first answer wins, and it turns `live` into `cleanup` itself when the switch is off, the event ever
had rounds (`event_rounds` or `event_round_resets`), or text is already posted. `post_clean_round(..., p_route DEFAULT 'cleanup')`
refuses the route the job was not saved for. The switch is `transcribe_channel_posting.live_route_enabled` (ships false: every job
is cleaned). `get_my_room_transcription_states` and `get_chat_transcription_processing` return `preparing`: true while a processing
session's route is still open and the switch is on.

**`transcribe_room_members`** — one row per participant per room. `id`, `room_id`, `profile_id`,
`display_name`, `session_id` (the participant's own `clarity_sessions` row), `joined_at`, plus P1236:

| Column | Notes |
|---|---|
| `consent_given_at TIMESTAMPTZ` | When this member agreed to be recorded. **Nullable and deliberately NOT backfilled** — rows predating P1236 were written by a client that never told the server anything, and inventing a timestamp would fabricate the consent the column exists to record. Every server path reaching audio treats NULL as REFUSE. |
| `slice_count INTEGER NOT NULL DEFAULT 0` | Live slices transcribed for this member. Advanced only by `record_transcribe_slice()` under the service role; no UPDATE policy exposes it to a client. |
| `capture_ended_at TIMESTAMPTZ` | P1307: when THIS member's capture stopped. Set first-wins by `end_transcribe_room_capture()` (the member) or `transcribe_room_sweep_tick()` (per-person cap, or 10 minutes without a signal). Cleared by `enter_transcribe_room()` when the member re-joins a still-open room. |
| `capture_stopped_at TIMESTAMPTZ` | P1711: the end time of this seat when its owner ended it by pressing Stop (`end_transcribe_room_capture(room, p_stop => true)`), first-wins with `capture_ended_at`. Never set by the sweep or any other end. Equal to `capture_ended_at` exactly while that end is a Stop; a re-join clears `capture_ended_at`, so an old Stop stops matching. |
| `last_seen_at TIMESTAMPTZ` | P1307: last presence signal — every accepted slice (service role) and the paused heartbeat `touch_transcribe_room_capture()`. The sweep measures staleness from this, never from `transcribe_messages.spoken_at` (silent slices write no message; paused members send no slices). |
| `next_chunk_seq INTEGER NOT NULL DEFAULT 0` | P1307: the next archive chunk number, issued by `reserve_room_chunk_number()`. Never reset, so an archived chunk is never overwritten. |

**The 3-hour cap is the ROOM's clock (P1604 rule 8; it replaced P1307 D11's per-person `joined_at` clock).** The same
180 minutes, measured from `transcribe_rooms.created_at`, is enforced in four places that must move together:
`transcribe-slice` (`ROOM_MAX_DURATION_MINUTES`), `gcs-signed-url` (`MEMBER_CAPTURE_MAX_MINUTES`), the client timer
(`CAPTURE_CAP_MINUTES`) and the sweep, which rolls a room at 176 minutes (`c_roll`) so it ends before the cleaner's
3-hour window limit. `gcs-signed-url` also admits audio recorded before a Stop for 2 minutes after the Stop.

**Rooms end on the server only (P1307).** No client UPDATE policy exists on `transcribe_rooms`; the
"room members can end the room" policy was dropped. `transcribe_room_sweep_tick()` (pg_cron, every 2
minutes) ends a room once every member has ended, and creates one `transcribe_room_transcription_jobs`
row per member in the same statement. **`enter_transcribe_room` has no room-age filter any more** — its
liveness depends on that sweep running; unscheduling the sweep without restoring an age bound reopens
the abandoned-room bug.

**`transcribe_room_transcription_jobs`** (P1307) — one row per `(room_id, member_id)` (UNIQUE). `status`
uses `transcription_jobs`' values (`pending|processing|completed|failed`), `attempts`, `error`,
`claimed_at`, `completed_at`. Service-role writes only (write privileges revoked from `authenticated`,
plus `WITH CHECK (false)`); member-scoped SELECT (P1207 shape). An `AFTER INSERT` trigger posts the job
id to `enqueue-room-transcription`; missing Vault config warns and leaves the job pending.

**`transcribe_room_transcripts`** (P1307) — ONE row per room (`room_id` PK): `segments` (member id,
start/end ms, text, `also_heard_by`), `speaker_map` (member id → display name, joined after
transcription), `incomplete_member_ids`, `de_duplication_note`. Written by the `transcribe-room-batch`
Cloud Run service; member-scoped SELECT. Sessions reference it through
`transcribe_room_members.session_id` — never copied into `session_transcripts`.

**`transcribe_messages`** — `room_id`, `member_id`, `text`, `spoken_at` (DEFAULT `now()`),
`is_final BOOLEAN CHECK (is_final = true)`, `created_at`. Indexes: `(room_id, spoken_at)` (P1149)
and `(member_id, spoken_at)` (P1236 — the de-duplication read, ~900 times per member-hour).

**P1592 columns on `transcribe_messages`** (all written only by the service-role path, never by a client;
`INSERT`, `UPDATE` and `DELETE` are revoked from `authenticated`, and the P1149 INSERT policy is dropped):
`dest_kind TEXT` (`channel` / `round` / `none`; NULL only on rows from before P1592), `dest_event_id`,
`dest_round_id` (FK `event_rounds`, `ON DELETE SET NULL`), `dest_table_no` — where the line goes, decided ONCE
in the same INSERT and never recomputed — plus `chat_message_id` (FK `chat_messages`, `SET NULL`), `posted_at`
(idempotency: a row with it set is never posted again) and `post_failed_at` (first failure; logged only on the
NULL to set change). Partial index `transcribe_messages_unposted (spoken_at, id)` serves the retry.

**`spoken_at` is the de-duplication ordering key and is never client-supplied.** The ingest function
validates its payload against an allow-list, so the column cannot be set from a request even by
accident. A client that can set it chooses the merge order.

**RPCs:**

| Function | Grant | Purpose |
|---|---|---|
| `is_transcribe_room_member(uuid, uuid)` | `authenticated` | Breaks the roster SELECT policy's self-recursion (42P17). |
| `get_transcribe_room_by_code(text)` | `authenticated` (**and `anon` — see below**) | P1207: `code` is a bearer credential, so it must be PRESENTED, never listed. Exact equality only — no LIKE, prefix, ordering or paging. |
| `join_transcribe_room(uuid, text, uuid, boolean)` | `authenticated` | P1236: joins a room by id (the `/transcribe/:code` path). Takes consent as a required argument and writes it in the same statement as the row. Derives `profile_id` from `auth.uid()` — **never add a `profile_id` argument**. Also refuses a `clarity_sessions` row the caller does not own. P1307: stamps `last_seen_at`, and a re-join clears `capture_ended_at` (same correction as `enter_transcribe_room`); `joined_at` is never reset. |
| `record_transcribe_slice(uuid, uuid, text)` | `service_role` ONLY | P1236: one transaction for the transcript row and the member's slice counter. A client holding this could write an attributed transcript row with RLS bypassed. |
| `enter_transcribe_room(text, uuid, boolean, text, uuid)` / `create_transcribe_room(text, text, uuid, boolean, uuid)` | `authenticated` | P1307: with an event id, refuse unless the caller has an RSVP for the event or hosts it, and once the event's grace window has passed (`assert_transcribe_event_access`, not client-callable). |
| `end_transcribe_room_capture(uuid, boolean DEFAULT false)` | `authenticated` | P1307: ends the CALLER's own capture (first-wins). Never the room, never another member. P1711: the second argument `p_stop` is true only for a press of Stop, and then also stamps `capture_stopped_at`; a call stops for everyone only on that. |
| `touch_transcribe_room_capture(uuid)` | `authenticated` | P1307: the paused heartbeat — stamps the caller's `last_seen_at`. No audio. |
| `reserve_room_chunk_number(uuid)` | `authenticated` | P1307: reserves and returns the caller's next archive chunk number. |
| `reserve_room_chunk_number_after_gap(uuid, integer)` | `authenticated` | P1529 INBOX-338: leaves `p_skip` numbers unused (chunks lost before upload, so the archive keeps the hole) and reserves the next one, in one call. |
| `transcribe_room_sweep_tick()` | `service_role` ONLY (pg_cron) | P1307: ends stale/capped members, ends fully-ended rooms, creates their jobs. Idempotent. |
| `claim_room_transcription_job(uuid)` | `service_role` ONLY | P1307: atomic `pending → processing` for the Cloud Run worker. |
| `record_transcribe_slice(uuid, uuid, text)` (P1592) | `service_role` ONLY | Same signature and return. Also decides and stores the line's destination and posts it into the event channel / round thread inside a subtransaction with a 2 s `lock_timeout`; a posting failure never loses the row. |
| `transcribe_message_destination(uuid)` (P1592) | `service_role` ONLY | `{kind, label}` for the stored destination (or where the line actually landed); NULL for an unknown id. |
| `apply_transcription_swap(uuid, uuid, jsonb)` (P1592) | `service_role` ONLY | The quiet swap: bodies only, never `edited_at`, never insert/delete; optional `expected_body` per update is a compare-and-swap. |
| `transcribe_post_retry_tick()` / `transcribe_post_retry_run()` (P1592) | `service_role` / cron | The function posts a small batch (tests, manual); the PROCEDURE is the pg_cron job `transcribe_post_retry` (every minute) and COMMITs per row. Both do nothing while the kill switch is off. |
| `get_my_round_threads(uuid)` (P1592) | `authenticated` | The caller's round threads in one event conversation (member AND root created at or after their chat access), newest round first. |
| `_transcribe_*` internals (P1592) | none | `_transcribe_post_line`, `_transcribe_decide_destination`, `_transcribe_retry_one`, `_transcribe_retitle_thread` (the one place a title is built), `_transcribe_round_title`, `_transcribe_thread_roster`, `_transcribe_bare_root_title`, `_transcribe_lock_place`, `_transcribe_seat_joins_thread` (AFTER INSERT and AFTER UPDATE OF table_no triggers on `event_round_seats`). Lock order: transcribe row, speaker, thread, place, message rows. |

**Two live P1065 notes on these functions, both found by reading the catalog rather than the
migration text.** `join_transcribe_room` was `anon`-executable after its own migration ran, because
`REVOKE ALL … FROM PUBLIC` does not remove the role-direct grant that `ALTER DEFAULT PRIVILEGES`
hands every new function; fixed by `20260908170300_p1236_d_revoke_anon_join_rpc.sql`.
`get_transcribe_room_by_code` is **still** `anon`-executable and is not in
`scripts/anon-execute-allowlist.txt` — an open finding, written up in `.private/docs/security-log.md`.

**`SECURITY DEFINER` is why `join_transcribe_room` exists at all.** `.insert(...).select().single()`
compiles to `INSERT … RETURNING`, and RETURNING is evaluated under the SELECT policy for the row
inside the same command as its own INSERT — that policy calls `is_transcribe_room_member()`, which
cannot see the row the INSERT is still writing. Reproduced directly with `SET LOCAL ROLE
authenticated`. Definer rights sidestep it, which is what lets consent and the row be written
atomically.

**Migrations:** `20260823190000_p1149_transcribe_room_tables.sql`,
`20260823200000_p1149_fix_room_members_rls_recursion.sql`,
`20260824000000_p1149_room_end_policy_column_guard.sql`,
`20260901160000_p1207_transcribe_rooms_code_enumeration.sql`,
`20260908170000_p1236_transcribe_consent_and_limits.sql`,
`20260908170200_p1236_c_record_slice_rpc.sql`,
`20260908170300_p1236_d_revoke_anon_join_rpc.sql`,
`20260914120000_p1307_transcribe_member_capture_end.sql`,
`20260914120100_p1307_transcribe_chunk_sequence.sql`,
`20260914120200_p1307_transcribe_member_cap_source.sql`,
`20260914120300_p1307_transcribe_room_jobs_transcripts_sweep.sql`,
`20260914120400_p1307_join_room_starts_new_capture.sql`,
`20261029180000_p1592_event_transcripts_round_threads.sql`.

**P1592 — event transcripts in the event channel.** New columns on `chat_messages`: `system_kind TEXT`
(`round_thread` or `outside_rounds`: a thread's root post, author NULL, body = the title) and `is_transcription BOOLEAN NOT
NULL DEFAULT false`. New tables, no client privileges at all:
`chat_round_threads (id, event_id, round_id FK event_rounds CASCADE, table_no, conversation_id FK, root_message_id FK, created_at, UNIQUE (round_id, table_no))`,
`chat_round_thread_members (thread_id, profile_id, display_name, PK (thread_id, profile_id))` (the thread keeps
its own member list because seating keeps no history),
`chat_outside_round_threads (conversation_id PK FK CASCADE, root_message_id UNIQUE FK CASCADE, created_at)` (the
event channel's single "Outside rounds" thread: where a transcribing attendee who is not seated is posted), and
`transcribe_channel_posting (singleton PK, enabled DEFAULT false, updated_at)` — the **kill switch**: ships
OFF, service role only; while off no destination is decided, nothing is posted and the room page is as before.
No read policy was widened: round-thread messages are ordinary `chat_messages` rows in the event conversation.
`_chat_forward_snapshot` and the forward / clarify snapshots carry `is_transcription` and `system_kind`;
a copied root carries `Round {n}` without names. `get_my_chats()` gained `last_system_kind` and
`last_is_transcription` at the end of its return. `erase_chat_data_for` removes the person from thread members
and re-titles their threads.

---

### e2e test-user functions (P1532, test project only)

Server-side cleanup and reuse of e2e test users, called by `e2e/helpers/test-user.ts`,
`scripts/sweep-e2e-test-users.ts` and `e2e/global-teardown.ts`. They are deployed to both projects
by the normal migration path and **refuse anywhere but test**: each entry function checks that the
caller's JWT carries the test project ref and the service role (`_e2e_purge_allowed`), EXECUTE is
granted to service_role only, and only e2e-namespace emails (`generateTestEmail()`) are touched.

| Function | Does |
|---|---|
| `e2e_purge_test_users(ids \| older_than, limit)` | Deletes up to 200 users and every row that references them, in FK order read from `pg_constraint` per call. Refuses to delete a blocking row that also belongs to a non-e2e user. Returns `deleted`, `refused`, `missing`, `failed`, `deferred` |
| `e2e_release_test_user(id)` | Deletes every public row that references the user, keeps the auth user (worker pool) |
| `e2e_claim_test_user(id, profile, metadata, password, session_id)` | Reuses a released user with a fresh profile, or refuses when its auth state differs from a fresh user's |
| `e2e_test_user_counts(older_than)` | Auth and e2e user counts in one request |

Definitions: `supabase/migrations/*_p1532_*.sql` (the latest one wins:
`20261021174500_p1532_review_fixes.sql`). Cost rules: [metered-services.md](metered-services.md).

---

---

### Clarity Canvas sharing (P1515)

A canvas is its owner's current-version points carrying the reserved `canvas_<name>` system tag plus a box tag (P1508). P1515 adds
who else may read it. **A canvas's audience decides everything inside it**; no existing read policy on `points`, `stories`,
`story_points`, `point_positions`, versions, histories or verifications is widened, so everything below is reachable only through
the functions listed.

| Table | Purpose |
|---|---|
| `canvases` | One record per `(owner_id, name)`, `name` = the part after `canvas_`, lowercase. No record, or no entries, means Private. `general_access` is `restricted` (default) or `link`; `link_token` (32 hex chars, CSPRNG) exists exactly while it is `link` and is what "anyone with the link" must present; `link_generation` counts how many times the link was issued. |
| `canvas_audience` | The entries: `kind` `person`, `event` or `group` with `profile_id` / `event_id` / `org_id` (exactly one; cascade on delete of the person, event, organization or canvas). One entry per person per canvas. |
| `canvas_link_contributors` | `(canvas_id, user_id, generation)`: someone the link ALONE admitted who wrote (position, story) through it. Their rows show to others only while the canvas is open and `generation = canvases.link_generation`: closing or reopening the link hides the old link's contributors. A direct REST write never shows. |
| `canvas_added_stories` | Stories others added through a canvas: a NEW private story of theirs plus this record, never a `story_points` link. Unique `(canvas_id, point_id, author_id)`: one per person per point. |
| `event_removals` | `(event_id, user_id)`: a host removed this person. Every event admission check consults it, and the registration trigger refuses a removed person. P1700 adds `had_registration` (the removal deleted a registration), `scheduled_message_ids` (that registration's scheduled-email ids, copied by the deleting statement so the removal email can cancel them) and `notified_at` (the one-time claim of the removal email, released if the send fails). `my_event_removed(p_event)` returns the caller's own status only (anon false); the table itself stays unreadable by clients. The email is the `removed` action of `send-event-emails`: HTTP answers and copy in `_shared/removal-email.ts`, the claim, cancels and send in `_shared/removal-notice.ts`, logged as `email_send_log.email_type = 'removal'`. |

All four have RLS on, no policy and no client privilege; `service_role` keeps its default grants.

Functions (all `SECURITY DEFINER`, derive the actor from `auth.uid()`, fail closed):
- **Internal, no client may execute** (`_canvas_*`): `_canvas_event_admits` (host, or registered no later than `event_grace_interval()` after the event starts, minus removals), `_canvas_group_admits`, `_canvas_target_admits`, `_canvas_entry_admits` (reader AND owner both still admitted; a person entry admits that person), `_canvas_admitted_via` (events before groups and people), `_canvas_can_read` (the owner or an admitting entry: asked about OTHER people's rows; it says nothing about the link), `_canvas_link_contributor_current`, `_canvas_note_link_contributor` (records a link-only writer), `_canvas_can_write` (owner, entry, or the current token), `_canvas_person_eligible` (the `search_profiles` rule: never the owner; admin, or in `p878_relationship_scope(owner)`), `_canvas_point_in`, `_canvas_box_tags` (mirrors `CANVAS_BOX_TAGS`; a test pins it).
- **Read, signed in or out:** `get_canvas(owner, name, link_token default null)` returns `{points, stories, positions, visibility, access}` for the owner, admitted readers and, while `general_access = 'link'`, anyone who sends the CURRENT token; the same empty shape for everyone else (the page shows not-found). `visibility` is `'shared'` while the link is open, a person entry exists, or an entry admits the OWNER now; else `'private'`. `access` carries `general_access` and `via` (a person entry's `via` names the OWNER). It is the only canvas function anon may execute (allowlisted in `scripts/anon-execute-allowlist.txt`); the writes (which take the same token) admit a signed-in caller holding the current token on a link canvas, never anon.
- **Writes / owner tools, authenticated only:** `canvas_set_position`, `canvas_remove_position`, `canvas_add_story`, `canvas_remove_added_story`, `share_canvas`, `unshare_canvas` (kinds `person`, `event`, `group`), `set_canvas_general_access` (owner only; returns `{general_access, link_token}`; an owner can always CLOSE, opening needs a canvas with no public point; opening issues a new token and generation, closing clears the token, so reopening kills every older link), `get_canvas_audience` (people first; also returns `general_access` and, to the owner only, `link_token`), `get_canvas_share_targets`, `remove_event_attendee`, `list_canvases_shared_with_event`. `share_canvas` refuses a canvas that still holds a public point and a cancelled event.
- **Triggers:** `p1515_refuse_removed_registration` and `p1515_stamp_rsvp_time` on `event_rsvps` (a removed person cannot register; the server decides `rsvped_at` for client roles, on insert and update); `trg_p1515_canvas_points_are_private` on `points` (a public point carrying a `canvas_` tag is refused for every role; a legacy public row stays updatable for other columns).
- **Letters:** `seal_and_send_letter` skips a private point the sender does not own.

Migrations: `20261021100000` (tables, access functions, read, writes, triggers), `20261021100100` (seal filter), `20261021110000` (strangers get nothing, `visibility`, rsvp stamp on update), `20261021150000` (share targets), `20261021170000` (review fixes), `20261021200000` (one person, anyone with the link, cancelled events stop admitting), `20261021210000` (`get_canvas` asks "can this person read it" once per person, not per row; a direct person entry wins the reader line; the link is an unguessable token), `20261021220000` (link contributors: who counts as a reader of an open link canvas; `set_canvas_general_access` returns the token and can always close), `20261021230000` (the token-checked writes read the canvas row FOR SHARE and record the generation they read; close and reopen take FOR UPDATE; `get_canvas` tells the OWNER of a canvas that has a record that it exists, so a canvas with no points keeps its share control), `20261021240000` (`get_canvas_share_targets` offered events of any age: the 90-day cutoff was gone; newest first, cancelled still excluded; P1650 `20261109100000` then limited NEW additions to the D2 window, see "Sharing reaches people"). Tests: `e2e/integration/p1515-artifact-sharing.spec.ts`, `e2e/integration/p1515-people-and-link.spec.ts`, `src/tests/p1515-canvas-sharing-migration.test.ts`, `src/tests/p1515-people-and-link-migration.test.ts`, `src/tests/p1515-canvas-read-per-user-migration.test.ts`, `src/tests/p1515-link-contributors-migration.test.ts`, `src/tests/p1515-link-write-snapshot-migration.test.ts`, `src/tests/p1515-sentry-replay-guard.test.ts` (no Replay on a canvas load carrying `?k=`), `src/tests/p1515-canvas-link-token-store.test.ts` (the token is forgotten at sign-out or a change of person, app-wide), `src/tests/p1515-canvas-link-token-redaction.test.ts` (the token never reaches Mixpanel or Sentry; the first `<head>` script of `index.html` and the page take the `#k=` fragment, or the older `?k=`, into tab storage and replace the address; `api/csp-report.ts` redacts it). Spec and known limitations: `features/p1515_artifact_sharing_events_and_groups.md`.

### Clarity Canvas versions and drafts (P1515 phase 5, P1536)

A canvas has MANY versions; a version is a set of points carrying its `canvas_<name>` system tag. The canvas record keeps the audience, the general
access and the link, so one share reaches every version. P1536 adds the **published state** and the **draft**: an owner revises a draft version in a
thread with the mirror; **Publish** turns it into a version the canvas's audience reads. A published version never changes.

| Table | Purpose |
|---|---|
| `canvas_versions` | `(canvas_id, owner_id, name)`, `name` unique per owner and per canvas, immutable with the canvas and owner. `published_at` / `published_seq`: both NULL (a draft) or both set (published, numbered 1, 2, ... per canvas, unique per canvas, never changed back). A version inserted without them is published at once (BEFORE INSERT trigger) unless the transaction sets `p1536.first_version_draft = 'on'`; only `canvas_draft_open` does. The label "v2 · date" is computed from `published_seq`; `name` is the address (`?v=`) and, for a draft, an internal `<canvas>_d<6 hex>`. A canvas opened by a draft has no version of its own name. RLS on, no policy, no client privilege. |
| `canvas_drafts` | One per draft version: `version_id`, `canvas_id`, `owner_id`, `base_version_id` (the published version it started from, NULL for a first canvas), `conversation_id` + `thread_root_id` (the mirror thread; the root is an owner message with no text that attaches the version), `canvas_name` + `version_name` (the draft's address, `/p/<slug>/canvas/<canvas_name>?v=<version_name>`; owner-readable with the row), `state` (`open`, `published`, `discarded`), `run_count` and `tension_count` (revision caps: 5 each), `pending_links` (`[{old, new, relation, why}]`, applied at Publish only), `skipped_links` (links Publish had to skip), `questions` (`{canvas box tag: question}`, owner only), `decided`, `tensions`, `created_story_ids` (the stories the engine wrote; only those are deleted by a revision or discard). Unique open draft per canvas (partial index). Owner SELECT by column grant; `tension_refs` (erasure provenance of the stored tensions, unioned into the refs of every later draft run). `pending_links`, `created_story_ids` and `tension_refs` are not granted. |
| `canvas_draft_runs` | One model call: `kind` (`tensions`, `draft`, `extract`), `speed`, `state` (`queued`, `running`, `done`, `failed`, `capped`, `cancelled` by erasure), `spend_id` (FK to `mirror_ai_spend`, SET NULL), `derived_refs` (erasure provenance), `error_code`. Unique active run per owner (partial index). A run `running` for over 5 minutes is dead: failed `abandoned`, its reservation charged in full. Owner SELECT by column grant (not `spend_id`, not `derived_refs`). |
| `canvas_draft_material` | The extracted text of an upload or a link, kept with the draft: `kind` (`file`, `link`), `label` (<= 200), `text` (<= 200,000), `chars`. At most 10 per draft. Deleted at Publish and at Discard by `_canvas_draft_material_retention` (founder decision pending: keep after Publish?). Owner SELECT by column grant (never `text`). The original file is never stored. |

All four have RLS on and no write privilege for any client role; `service_role` keeps its default grants.

Functions:
- **Owner, authenticated only:** `canvas_draft_open(p_from_version default null)` returns `{status: 'opened' | 'open_elsewhere', draft_id, conversation_id, thread_root_id, canvas_name, version_name, from_seq}` (a new canvas gets an automatic name `canvas`, `canvas_2`, ...; a second open draft of a canvas is returned, never started; at most 10 open drafts); `canvas_draft_discard(p_draft)` (deletes the points the draft created and its orphaned private stories, takes the draft's tag off reused points, never deletes a reused point; refused while a run is active); `canvas_draft_publish(p_draft)` returns `{seq, skipped_links}` (needs a point and no active run; under the per-owner lock writes each pending supersede only if the old point is still a head, otherwise records the skip); `list_my_canvas_versions()` (published versions, for the paperclip).
- **Read, signed in or out:** `get_canvas(owner, name, link_token, version)` as before, plus: a version shows exactly the points tagged with it (superseded or not); a reader resolves only PUBLISHED versions and a draft asked for by name gives the empty answer a stranger gets; the owner also resolves the open draft, and with no version named gets the newest published one, else the draft. `access.versions` is `[{name, seq, published_at, created_at, draft?}]`; `access.published_none` is true while nothing is published (an admitted reader then gets an answer with no points, not not-found); the owner alone gets `access.draft` (`{id, version, questions, thread_root_id, conversation_id, base_seq, run_count, tension_count}`).
- **Writes:** `canvas_set_position`, `canvas_add_story`, `canvas_remove_position` accept a point of any version for the owner and of a PUBLISHED version for everyone else. `share_canvas` and `set_canvas_general_access` need a point on a published version.
- **Service role only, the LEGACY engine** (kept for the old client and edge function until they move; each is guarded against a v6 draft, see below) (`_canvas_draft_*`; no client may execute): `_canvas_draft_run_begin(owner, draft, kind, speed)` returns `{status: run | busy | capped | cap_reached | denied, ...}` and reserves the spend (the mirror's `canvas` bucket); `_canvas_draft_run_complete(run, actions, questions, decided, reply, usd)` is one transaction (clears the draft's own points, applies `keep` / `reword` / `move` / `new`, records pending links only for a head, posts the agent reply in the thread, settles the spend); `_canvas_draft_tensions_complete`, `_canvas_draft_run_fail`, `_canvas_draft_add_material`, `_canvas_draft_extract_complete`. Internal helpers with no grant: `_canvas_draft_post`, `_canvas_draft_clear_points`, `_canvas_draft_material_retention`, `_canvas_next_version_seq`, `_canvas_version_default_publish`, `_canvas_owner_has_points`, `_canvas_has_public_point`.
- **Reuse overturns the P1515 single-version rule:** an unchanged point carries the tag of every version it is in, so its positions and stories carry over; the two integrity triggers (`trg_p1515_point_one_version`, `trg_p1515_version_points_single`) are gone. A reworded or moved point is a NEW point that supersedes the old one at Publish (P800: only a head can be superseded; one successor per point).
- **Chat:** `chat_messages.attachment_kind` accepts `canvas_version` (a `canvas_versions.id`) beside P1545's `canvas` and `letter`: the 4-argument `_chat_can_attach` (it receives the conversation) is true only for the version's owner and only inside the owner's own mirror. `mirror_request_reply` returns no job for any message in a canvas draft's thread (or its root), whatever the draft's state: the canvas engine posts its own replies. Ordinary mirror threads are unchanged.
- **Artifacts lists (P1545, rebuilt by P1536):** `list_my_artifacts_canvases` folds every `canvas_<version>` tag onto the canvas that version belongs to, so a draft version (`<canvas>_d<hex>`) is never its own row; a discarded draft's version lends nothing; a canvas whose only version is an open draft is listed for its owner. `list_canvases_shared_with_me`, `get_chat_artifact_attachment` and (P1515) `list_canvases_shared_with_event` show a reader only a canvas with a published version. `get_canvas` gives anyone but the owner each point's `system_tags` without the tag of any version that is not published (a kept point carries an open draft's tag).
- **Spend:** `mirror_ai_spend.bucket` accepts `canvas`; `_mirror_limits` has `canvas_max_usd` 0.27, `extract_max_usd` 0.35, `person_canvas_daily_usd` 6.00, `person_canvas_daily_count` 60, `global_canvas_daily_usd` 45.00 (Design v6, D18; they were 3.00 / 20 / 15.00), `global_reply_daily_usd` 5.00 unchanged. `global_total_daily_usd` rises from 10.00 to 50.00 (founder decision: $50/day across all mirror and canvas AI).

Migrations: `20261022170000` (versions), `20261022180000`, `20261022190000` (integrity, since reversed), `20261029100000` (published state, drafts, read, publish, chat; the mirror stays quiet in canvas draft threads, P1576 voice path included), `20261029100100` (runs, material, spend, engine functions), `20261029100200` (a reword keeps the owner's stories); renamed from `20261027100000` / `20261027100100` / `20261028110000` so they run after P1576. Tests: `src/tests/p1536-draft-versions-migration.test.ts` (source contract), `src/tests/integration/p1536-canvas-draft-write.test.ts` (test database), `e2e/integration/p1515-canvas-versions.spec.ts`. Spec: `features/p1536_canvas_first_draft_from_owner_material.md`.

#### Design v6 (P1536 S1 + S5): one update at a time

Spec: `features/p1536_canvas_first_draft_from_owner_material.md`, "Design v6" (the model in §2, the changes in §6). Migration `20261030080000`. Every owner message is applied by ONE queued run that edits the draft in place; the older clear-and-reinsert completion above is the legacy engine.

- **New columns:** `canvas_drafts.revision` / `focus` / `material_until` / `source_draft_id`; `canvas_versions.from_seq` (the published version it was drafted from, public to readers); `canvas_draft_runs.trigger_message_id` / `scope` / `target_offer_id` / `client_id` (unique per owner) / `reply_message_id` / `input_kind` / `created_revision`, kinds `message` / `focus` / `fork_first`, state `undone`; `canvas_draft_material.message_id` / `source_material_id` / `origin` (`message` | `fork_seed`), kind `messages`; `chat_messages.box_refs` (CHECK: a subset of the nine box tags) and `canvas_run_id`.
- **New tables (RLS on, no client privilege; the owner reads them only through `get_canvas_draft_state`):** `canvas_draft_steps` (the undo record of an applied run), `canvas_draft_points` (the ledger of every point and engine story a draft made, `copied_from` for the private copy of a legacy public point; cleaned at Publish and Discard), `canvas_draft_offers` (`offered` | `focused` | `started` | `dismissed`, a durable relation, one row per business per draft by `_canvas_offer_key`).
- **Revision protocol:** every successful mutation, and every worker step that changes what the owner sees (begin, add_material, complete, fail, lease expiry), bumps `canvas_drafts.revision`. A client mutation passes `p_expected_revision`. A refusal about the state of things is RETURNED as `{status:'refused', code, revision}` with nothing written: `busy`, `busy_elsewhere`, `cap_reached` (30 used runs), `stale_view`, `not_retryable`, `not_offered`, `expired`, `draft_empty`, `no_changes`. Authorization failures raise `42501`, malformed input `22023`. A repeat with the same `p_client_id` returns the first result with the current revision.
- **Client RPCs (authenticated only, verified profile):** `canvas_workspace_send`, `canvas_draft_retry`, `canvas_draft_switch_focus`, `canvas_draft_fork`, `canvas_draft_offer_dismiss`, `canvas_draft_undo`, `canvas_draft_publish(draft, revision)`, `canvas_draft_discard(draft, revision)`, `get_canvas_draft_state(canvas)`, and (P1614) `canvas_draft_edit_point(draft, point, statement, expected_revision)`. Lock order everywhere: the per-owner advisory lock (`p1515:canvas_versions:<owner>`), the expire step, the canvas row, the draft row, the run row.
- **`canvas_draft_add_point` (P1621, migration `20261106000000`):** the owner adds a point to one of the nine boxes of their open draft by hand, with no model call and no run. Signature `(draft, box, statement, expected_revision, client_id) -> jsonb`, authenticated only. Same protocol as `canvas_draft_edit_point` (verified check, per-owner lock, expire, owner `FOR UPDATE`, `busy` / `stale_view` refusals, `42501` for a non-owner, `22023` for a bad box or text outside 1 to 300 trimmed characters), plus: `client_id` is required, and a ledger row of this draft that already carries it answers `{ok, changed:false, point_id, revision}` **before** the state, busy and revision checks (retry-safe). A box already holding 3 of the draft's points refuses with `code:'box_full'`, the same trimmed words already in the box with `code:'duplicate'`; the count runs under the per-owner lock and the draft row lock, so simultaneous saves serialize. The new point is private, owner first validator, `system_tags [box, canvas_<version>]`, no stance, a `canvas_draft_points` row with `run_id NULL`, `story_ids '{}'` and the client id; the draft's `canvas_draft_steps` are deleted (closes Undo). New column `canvas_draft_points.client_id uuid NULL` with a partial unique index on `(draft_id, client_id)`; all other writers name their columns and leave it NULL. Covered by `src/tests/integration/p1621-add-point.test.ts`.
- **`canvas_draft_edit_point` (P1614, migrations `20261105143000` and `20261105150000`):** the owner edits one point's text on their open draft, with no model call and no run. It **follows the engine's `reword` branch by hand, it does not call it**: a NEW point (the old point is never changed), the draft's tag off the old one, a pending supersede link for a reused private head point, the chain for a point this draft made (a point in the `canvas_draft_points` ledger passes nothing on and gets no link, which includes a private copy with `copied_from`), the owner's private stories carried over, a ledger row. Differences from a reword: the owner's stance on the old point is copied to the new one; the new point keeps the old point's place in its box (`created_at` carried, id drawn beside the old id, since `get_canvas` orders by `(created_at, id)`); typing the chain's original words back returns to the original point when it is still a private head (no new point, no link); it deletes the draft's `canvas_draft_steps`, so no earlier run can be undone over the edit (the state read then offers no Undo). Same revision protocol as the other client RPCs: `{status:'refused', code:'busy' | 'stale_view', revision}`, `42501` for anyone but the owner, `22023` for text outside 1 to 300 characters; an unchanged text answers `changed:false` and writes nothing. **Any change to the reword branch of `_canvas_draft_run_complete` (point creation, links, ledger, stories, stance) must be checked against this function**, which is covered by `src/tests/integration/p1614-edit-point.test.ts`.
- **`canvas_draft_choices` (P1646, migrations `20261106125500` (table, close trigger), `20261106131500`, `20261106134500`, `20261106141500`, `20261106151500`, `20261106163500`; live bodies: `_canvas_draft_run_complete_choice` and `_canvas_draft_choice_latest` in `163500`, `_canvas_draft_choices_on_erase` in `141500`, `_canvas_draft_choices_on_message_change` and its trigger in `151500`, `_canvas_draft_choices_on_close` in `125500`):** when a message contradicts a current point, the run offers a choice instead of writing: up to two change options (replace or add) plus an implicit keep, stored on this service-role-only table (RLS on, no policy, no grant). `_canvas_draft_run_complete_choice(run, owner, questions, note, reply, usd, choice)` wraps the 10-argument `_canvas_draft_run_complete` (never redefined) in three modes: `offer` stores the choice and applies nothing, `apply` builds the actions from the STORED option (never from the caller) and answers `{status:'stale'}` without calling the inner function when the choice is not open, the canvas point ids differ from the offer's fingerprint, the letter is unknown or the message is tagged without the option's box (a tagged pick that includes the box applies, scope from the tags; a replace option must replace exactly the conflicting points of its box), `hold` applies nothing and posts the reply. `_canvas_draft_choice_latest(run, owner)` reads the latest choice with a stale flag. A choice holds the owner's words, so it is deleted when the draft leaves `open` (trigger on `canvas_drafts`), when the draft is deleted (cascade), and when `erase_chat_data_for` nulls `derived_refs` on the agent reply of any run of the draft (trigger on `chat_messages`; it deletes EVERY choice of that draft, since a re-offer copies the earlier request into a new choice on another run; `erase_chat_data_for` itself is unchanged). Migration `20261106151500` (live bodies of both functions): an offer requires `request_message_id` (a live message of the draft's conversation, FK ON DELETE CASCADE; `163500` reads it FOR SHARE and requires its current text, cut and trimmed as the stored request, to equal the request, else 22023; `_canvas_draft_choice_latest` never returns a superseded choice) and a trigger on `chat_messages` deletes the choices of a message that is deleted or whose body changes; the wrapper raises 22023 for any run that is not a `message` run. Covered by `src/tests/integration/p1646-canvas-choices.test.ts`.
- **Workers (service role only), all taking `p_owner` (the verified user id; another owner's run is `gone`):** `_canvas_draft_run_begin(run, owner, has_file, cap_reply)`, `_canvas_draft_add_material(run, owner, kind, label, text, message)`, `_canvas_draft_run_complete(run, owner, actions, questions, scope, focus, other_canvases, note, reply, usd)` (enforces the scope on source and destination box; a focus run rebuilds the six customer-facing boxes), `_canvas_draft_run_fail(run, owner, code, reply, actual_usd)`. One selector, `_canvas_draft_effective_input`, decides what a run and a fork may read.
- **Legacy overloads:** `canvas_draft_publish(uuid)`, `canvas_draft_discard(uuid)`, the 4-argument `_canvas_draft_run_begin` and the 6-argument `_canvas_draft_run_complete` are restated with one added guard that refuses a v6 draft (`_canvas_draft_is_v6`); a legacy draft keeps working through them. `canvas_draft_open(uuid)` and the 4-argument `_canvas_draft_run_fail` are untouched.
- **Retention:** Publish deletes the extracted text, unless an offer is still `offered`: then `material_until = now() + 719 hours` and the text is kept until the last offer is started or dismissed (deleted in that transaction) or the time passes. Expiry is enforced by time on every read and fork; the hourly pg_cron job `canvas_draft_material_expire` (`_canvas_draft_material_expire`, under the per-owner lock) deletes the rows.
- **Caps:** `_mirror_limits` above (60 runs and $6.00 a day per person, $45.00 for the canvas bucket); 30 used runs per draft (`done` or `undone`; failed runs do not count); at most 10 live material items per draft and 12 seed rows per forked draft.
- **Reads:** `get_canvas` gains `from_seq` on every version entry and, for the owner, `revision`, `focus` and `changed_boxes` (computed, never stored). `trg_points_updated_at` has a `WHEN` clause so tag-only changes (a point entering or leaving a draft, a supersede link at Publish) do not move `updated_at`.
- **Tests:** `src/tests/p1536-v6-engine-migration.test.ts` (source contract), `src/tests/integration/p1536-v6-engine.test.ts` (test database).

### The sales mastermind (P1529)

An event's flow is `events.flow` (`clarity-night` | `social-hike` | `sales-mastermind`, NULL = its series decides), read by `_event_flow(event)` on the server and `recipeForEvent` in the client, and fixed once the first counted round starts. `events.previous_session_event_id` links a session 2 to its session 1, for seating only.

| Table | Purpose |
|-------|---------|
| `event_registration_answers` | `(event_id, profile_id)`: participation (`canvas_before` \| `canvas_at_doors` \| `observer`), phone (`usbc` \| `lightning` \| `other`), optional hope, `recording_accepted_at`, and `observer_prep` (`home` \| `doors`, an observer's second answer; NULL for everyone else). Written only by `register_for_event`, which refuses an observer without `observer_prep`; read by the person and the host. A flow with questions has no seat without these. |
| `event_waitlist` | `(event_id, profile_id)`: the waiting list of any full event with a limit (P1927; mastermind-only before, P1529 D24), ordered by `joined_at`, then `id`. Mastermind answers in their own columns; meeting and hike answers in `answers` (jsonb, checked by the same `_meeting_answers_check` / `_hike_answers_check` as registration), plus `own_meetings` and `help_other`; none for one tap. `skip_reason` / `skipped_at`: why a promotion passed the person over (host only). Own row and host read; written only by `join_waiting_list` (the old `join_event_waitlist` wraps it) and `leave_event_waitlist`; cascades on delete. Not a seat. A registration on any path removes the entry (`event_rsvps_clear_waitlist`). When a place frees up (cancellation, removal, limit raised or removed, event reinstated) `_event_promote` registers the first eligible person in line in the same transaction, under the event row lock. |
| `event_promotion_emails` | P1927: one owed "you got a place" email per promotion (`pending` → `sending` → `sent` \| `void` \| `failed`), unique per person while owed. Service role only: `claim_promotion_emails` (one row at a time; voids rows for someone no longer registered, a cancelled or started event; closes a claim older than an hour as sent) and `finish_promotion_email`. Sent by `send-event-emails` (action `promotions`): a page's poke for one event, or `send_promotion_emails_tick` every 5 minutes, which calls out only when a row is owed. At most one email per promotion. |
| `event_canvases` | One canvas per attendee per event. Changing it is one transaction, refused after the first counted round; a first canvas may arrive at any round (D17). No client privilege. |
| `event_observer_overrides` | The host's per-person override. Kept when the flow is switched away, so a switch back restores it. |
| `event_canvas_opens` | Evidence: each open of an owner's canvas from the round screen (round, owner, reader, version, time). Kept outside the seat rows, which `host_set_round_seats` replaces. No client privilege; read by `scripts/event-mastermind-results.sh`. |
| `event_canvas_update_steps` | The host's canvas-update step, one row per event, `after_round_id` names the round it follows. On while that round is the newest. |
| `event_next_version_taps` | `(round_id, profile_id, draft_id, auto_publish)`: `auto_publish` is the tap's intent ("Create next version" publishes when the run is done, "Preview first" does not; default false). Which draft a tap on "Make my next version" opened. `_canvas_run_is_round_update` reads it: the tap's run, and a retry with the same trigger message, run in the round-update mode (D23); the owner's later messages keep the strict rule. |

**Client RPCs (authenticated):** `make_my_next_version(round, auto_publish)` (refused while any round runs, and once a later owned round has its run; `auto_publish` defaults to false), `get_my_next_version_offer(event)` and `get_my_update_state(event)` for the owner; `get_my_round_canvas(round)` for anyone seated at that table (the canvas name only while it is still shared with the event; `had_canvas` says a canvas was chosen for the event); `record_event_canvas_open(round, owner)`; `get_my_event_canvas`, `set_event_canvas`; host only: `host_set_event_flow`, `host_set_observer`, `host_start_canvas_update`, `get_mastermind_host_state`, `get_mastermind_update_states`, `get_previous_session_partners`.

**Removal marks the person out of the room (P1703).** `remove_event_attendee` also sets `event_round_presence.left_at` on the removed person's room member row while the event's room is open (`now() < datetime + event_grace_interval()`); a person with no room row, or a closed room, gets no presence write; an existing `left_at` and `sits_out_round` are kept; the presence trigger logs a seat move if they were seated in an open round. A one-off backfill applied the same to earlier removals in open rooms. Migrations: `20261117193700_p1703_removal_leaves_room.sql`, `20261117193800_p1703_backfill_removed_out_of_room.sql`.

**Reset of the rounds (P1699).** `host_reset_rounds(p_event_id) RETURNS integer` (rounds deleted; host only, `42501` otherwise; takes the `p1337_round` lock). One transaction deletes the round threads' replies then roots (roots locked first, since `chat_messages.thread_root_id` is `SET NULL`), the "Before round 1"/"After the last round" threads, transcript lines routed to the rounds, the room-level `before`/`end` clean jobs, the rounds (cascading seats, tables, round threads, round clean jobs, next-version taps, canvas opens), `event_evening_ends` and `event_canvas_update_steps`, and clears `event_round_presence.sits_out_round`. It keeps registrations, the waiting list, room members, canvases, feedback and the rest of the event chat. `event_round_resets(event_id PK, reset_at)` (RLS on, no client grants) records the last reset; `_transcribe_round_one_start_job` and `_transcribe_room_end_segments` start their windows at the later of the room's creation and that reset, so speech from the deleted rounds is never posted. Migrations: `20261117170000_p1699_host_reset_rounds.sql`, `20261117172000_p1699_reset_transcript_boundary.sql`, `20261117173000_p1699_end_segments_from_latest.sql` (rebuilds `_transcribe_room_end_segments` from its latest P1604 body; 172000 had used an older one).

**Reading part.** `event_rounds.reading_s` (0..3600, default 0 = none): silent reading after seating and before the talk. `host_start_round` has an 11-argument form with `p_reading_s`; it stores 0 outside the sales mastermind. `host_extend_round` and `host_shorten_round` count it. `host_set_round_seats` refuses an ended round in the sales mastermind.

**Round material.** `make_my_next_version` copies the round thread's lines the owner can read into the draft's thread as owner-authored `forward` copies. `forward_author_id` keeps the original author, so account erasure reaches the copy. One copy per line: a 24-minute round is about 192 rows.

### Hikes ask before the seat (P1675, migration `20261117120000`)

| Table / function | Purpose |
|-------|---------|
| `event_hike_answers` | `(event_id, profile_id)`: `when_choice` (`now` \| `later` \| `event`; `event` = at the meeting point, the person comes 15 minutes early), `transport` (`car` \| `motorbike` \| `bike_or_foot` \| `need_ride` \| NULL; NULL exactly when the event's `hike_registration` preset does not ask (`when`), and then `free_seats` is NULL too; P1675 R6), `free_seats` (0..20, only for car and motorbike), `help` (`lead` \| `sweep` \| `welcomer` \| `transport_lead` \| `other` \| NULL; transport lead only with `need_ride`), `asked_help` (boolean NOT NULL DEFAULT true; whether the event asked the help question when the person registered, written by the RPC from the preset (true only for `all`); needed because help NULL means both "Participant" (R16; was "Just attend") and "not asked"; P1675 R6), `help_other` (1..280 trimmed characters, only with `other`). Read by the person and the event's host; no client writes. Deleted when the registration is deleted (trigger `event_rsvps_clear_hike_answers`), so registering again asks again. |
| `register_for_hike(p_slug, p_when, p_transport, p_free_seats, p_help, p_help_other)` | The only writer. Hike flow only; returns `ok` \| `already` (answers unchanged) \| `full` \| `cancelled` \| `not_found` \| `optional` (the hike's preset is one tap; checked after `cancelled` and before `already`, before any write; P1675 R18) \| `now_only` ("later" is valid only while now is strictly before the start minus 24 hours 30 minutes, so the 30-minute reminder cron still picks the reminder up). Already registered is answered before the answers are checked. No waiting list. |
| `_event_rsvps_need_answers` | Also refuses a hike registration without an answers row, on every insert path, when the hike's `hike_registration` preset is not `optional` (an optional hike seats in one tap; P1675 R18); the event's host is exempt. P1819: on a clarity-night event with `asks_meeting_questions` on, refuses any registration without an `event_meeting_answers` row (host exempt); only `register_with_meeting_answers` writes one. |
| `get_event_room_counts(p_event)` | Signed-in caller who can see the event (`app_private.viewer_sees_event`, migration `20261117130000`): `not_here` (registered, no room member row, host excluded). The host also gets `in` / `out` / `undecided` over registered people and room members, each once (room answer, then preparation answer). Numbers only. |

### Hike questions per event (P1675 R6)

`events.hike_registration text NOT NULL DEFAULT 'all'` (P1675 R18; CHECK `optional` \| `when` \| `when_transport` \| `all`): what a hike asks before the seat. `optional` is one tap (no form, no answers row, no 24-hour rule); `when` asks the when question only; `when_transport` adds how they are coming; `all` asks every question. Replaces R6's `hike_asks_transport` and `hike_asks_help` (dropped; backfill: both on to `all`, transport only to `when_transport`, neither to `when`, help only to `all`). An ordinary public event setting written by the host through the events UPDATE path; ignored for events that are not hikes. `register_for_hike` reads it: `optional` returns the code `'optional'` before any write; `when` stores transport, free seats, help and Other NULL; `when_transport` stores help and Other NULL; whatever the client sends. The seat trigger `_event_rsvps_need_answers` requires an answers row for a hike only when the preset is not `optional`. A host changing the preset later never alters stored answers or seats (see `event_hike_answers`). Migration: `20261118200000_p1675_hike_registration_preset.sql`. Test: `src/tests/p1675-r18-preset.test.ts`.

**Rides in the event chat (P1811, migration `20261214161046_p1811_rides_in_the_hike_chat.sql`).** There is no switch and no `events` column (founder R1, 2026-12-15): rides are on for every social-hike whose `hike_registration` is `when_transport` or `all` (the client rule is `ridesOn` in `rides/ride-offer.ts`; the confirmation email applies the same rule to that one column). `event_hike_answers.ride_offer text` (CHECK `posted` \| `dismissed`, NULL = not answered): what the person did with the offer to post their ride; cancelling deletes the answers row, so registering again offers again. `_event_takes_ride_posts(p_event)` (no client grant): the event is a social-hike whose form asks transport, is not cancelled and has not started. `post_ride_offer(p_event, p_body)` (authenticated) returns the event's conversation id: locks the caller's answers row, returns the chat without sending when already `posted`, otherwise refuses (22023) unless `_event_takes_ride_posts` holds and the answers call for an offer (`need_ride`, or `car`/`motorbike` with 1+ free seats), then sends `p_body` as the caller through `send_chat_message` and marks `posted` in the same transaction. `dismiss_ride_offer(p_event)` (authenticated) marks `dismissed` on the caller's own unanswered row and otherwise does nothing. No registration path posts anything; RLS on `event_hike_answers` is unchanged.

**P1819 event-page extras and meeting questions.** `events.demo_film text` (CHECK `short` \| `full`, NULL for none: a key, never a URL), `events.shows_meeting_kinds bool DEFAULT false`, `events.asks_meeting_questions bool DEFAULT false` (honoured only when `_event_flow()` is `clarity-night`). Table `event_meeting_answers (event_id, profile_id, linkedin_url, hosting_frequency, meeting_kinds text[], own_meetings text[])`: one row per registrant. P1858: `hosting_frequency` `hs_daily` \| `hs_weekly` \| `hs_monthly` \| `hs_few_yearly` \| `hs_never` answers "How often do you lead high-stakes meetings?"; `daily` \| `several_weekly` \| `weekly` \| `monthly_or_less` answers P1819's earlier question about all meetings (no longer asked, still accepted from an old open page). `meeting_kinds` are `_meeting_kind_keys()`; `own_meetings` are the person's own words, at most 5 of 60 characters (`_own_meetings_valid`); how many go with each frequency is `_meeting_answers_fit` (old: 1 to 3 listed; never: none; other new: at least one, listed or own); `linkedin_url` CHECKed by `_is_linkedin_profile_url()`; RLS select for the row's owner and the event's host only, no client writes; deleted when the registration is (trigger). RPCs: `my_profile_has_linkedin()` (own row, a boolean, true only for a valid profile URL) and `register_with_meeting_answers(p_slug, p_linkedin, p_frequency, p_kinds, p_own_meetings DEFAULT '{}')` returning `ok` \| `already` \| `full` \| `cancelled` \| `not_found`, or raising 22023 with HINT `linkedin_required` \| `linkedin_invalid` \| `frequency` \| `kinds` \| `not_asked`. It fills `profiles.linkedin_url` only when empty; an on-file value that is not a valid profile URL counts as none (the person is asked, the profile keeps its value). The host does not count toward the limit. Migrations: `20261209155145_p1819_event_meeting_questions.sql`, `20261209164619_p1819_linkedin_on_file_must_be_valid.sql`, `20261216062359_p1858_high_stakes_questions_own_meetings.sql`. Tests: `src/tests/p1819-meeting-questions.test.tsx`, `e2e/p1858-meeting-registration-form.spec.ts`, `e2e/p1819-register-hidden-online-event.spec.ts`.

### call_listening_round_canvases (P1779, migration `20261206100000`)

A listening round about a Clarity Canvas point: `round_id` (PK, FK `call_listening_rounds`, `CASCADE`), `canvas_id` (nullable FK `canvases`, `SET NULL`: a deleted canvas leaves the round a canvas round with no canvas, so accept refuses and the words show to nobody unless the point is public; migration `20261206110000`). RLS on, no policy, no client privilege: the canvas id never reaches a watcher (`call_listening_rounds` is granted whole and published to Realtime, so the link is not a column there). Rounds and chat lines carry only the point id.

- **`lg_list_canvas_round_points(p_conversation_id, p_listener_id, p_query, p_box_tags, p_offset)`** (authenticated): `{items: [{point_id, statement, box, canvas_id, canvas_name, canvas_title, owner_id, owner_name, owner_slug, has_position, created_at}], has_more}`, 50 at a time, newest published canvas first. Only canvases both people can open (`_canvas_can_read` for each: owner or an audience entry; a link alone never counts and the token is never read), only the newest PUBLISHED version's current points. Candidates are canvases owned by one of the two or with an entry that could admit the caller (the caller in person, a group they belong to, an event they host or registered for), so the access check runs per such canvas, never per point or per shared canvas on the platform. Each item also carries `visibility`. `p_box_tags`: the box tags whose client-side title matches the search (titles live in `CANVAS_BOXES`). Anything not allowed (not a member, not opted in, blocked) answers the empty list.
- **`lg_start_round`** gains `p_canvas_id` (the 5-argument form is dropped). With a canvas: `_lg_canvas_pick_ok(canvas, point, starter, partner)`, else the same refusal as a made-up point. Access is checked before the position for every point, so a refusal never tells a stranger that a point exists. **`lg_accept_round`** checks it again (`point is no longer available`).
- **`lg_get_round_topic_preview`**: a canvas round's words go only to a viewer who can open the canvas now (or when the point is public); the client treats an empty answer as final and reads the point table only when the call fails.
- **Switch:** `_lg_canvas_points_on()` (STABLE true); false stops listing, starting and accepting canvas rounds. Tests: `src/tests/integration/p1779-canvas-round-points.test.ts`, `src/tests/p1779-canvas-round-picker.test.tsx`.

### chat_circle_members, chat_circle_links, chat_circle_requests, chat_circle_invites (P1748, migrations `20261208135956`, `20261209070940`; P1820, `20261209161925`, `20261209170223`)

Meeting chats: `chat_conversations.kind = 'circle'`, made by people (`circle_create`), any number of members (P1892: `_circle_cap()` answers a number no group reaches, for tabs still open on the old page; only a call has a size). One Create or Add names at most 20 people (`_circle_people_check`). All four tables are closed: RLS on, no grants, no policies; clients use the `circle_*` RPCs, and the `meeting-invite` edge function uses the three `circle_invite_*` RPCs as `service_role`.

- `chat_circle_members`: `(conversation_id, profile_id)` PK, `joined_at`, `left_at` (null while in), `removed_at` (P1809: when a host last took them out; a removal, not a leave, while `>= joined_at`), `way` (`host`, `link`, `email`, `added`), `added_by` (the host who added them with `circle_add_person`, P1820; may stay set after a later rejoin by link, harmless since the daily count reads `way = 'added'`). The host is not stored: `_circle_host` derives it as the creator while a member, else the earliest joiner; null once nobody is left (the chat is then closed).
- Name (P1947, `20261228172409`): `chat_conversations.title` holds a typed name only. With none, `_chat_circle_title(p_conversation, p_viewer)` works out the default on every read, the same for every member ("Slava's meeting", "Anna, Ben, Chris +24 & Slava", host last). Never store it, and never give it to someone who is not in the chat: they get the typed name or "Meeting".
- P1820 Add people: `circle_add_person(p_conversation, p_profile)` returns `ok`, `member`, `left`, `full`, `too_many` or `not_allowed` (host only, else 42501). It refuses a restricted or agent host, the admin, agents, restricted accounts, anyone the host could not message (`can_message_profile`), a block with any member (answered `not_allowed`, so no block is told apart), and someone who once was a member. Each added person with no direct chat counts toward the host's 20 new chats a day under the `chat_start_dm:<uid>` lock; the 1:1 paths do not count adds (known limitation, P1820). `circle_members(p_conversation)` returns member ids to members only; `circle_never_added()` returns the admin's id, whom Add people leaves out.
- P1964 who left: `circle_left(p_conversation)` returns `(profile_id, is_guest)` for the 100 people most recently out of the chat, most recent first, whether they left, their call ended or the host removed them (it says neither which nor when). `authenticated` only, and only a current member gets rows: anyone else gets none, and a guest is refused (42501, not in `_held_functions()`).
- `chat_circle_links`: one per meeting, `conversation_id` PK, `code` (22 URL-safe characters, served at `/m/{code}`). `circle_new_link` replaces it and clears every request.
- `chat_circle_requests`: `(conversation_id, profile_id)` PK, `status` (`waiting`, `declined`). At most 20 waiting that the host can see.
- `chat_circle_invites`: `token_hash` PK (sha256 of the emailed ticket; the ticket is never stored), `conversation_id`, `email` (lower case), `invited_by`, `created_at`, `expires_at` (7 days), `used_at`, `pending_uid` (an account whose press spent the ticket before it had a profile; `circle_peek` seats it on its first load, even under a code a new link has replaced, answering `member` only if it got in), `pending_code` (the exact code that press sent the account to: a replaced code takes the kept seat only if it is this one), `link_code` (the link when the invite was sent; a used or expired ticket shows the link only while it is still this one). Skipped sends (member, block either way, agent, restricted) are stored already spent, so the limits (20 a day per inviter, 3 an hour per address) count them like sent ones. Rows are deleted a day after they expire (`circle_invite_prepare`).

### chat_listening_optins (P1776, migrations `20261204060808`, `20261204081340`)

A person's yes to the Listening Game in one dm or group chat. Columns: `id uuid` PK (generated), `conversation_id` (FK `chat_conversations`, `CASCADE`), `user_id` (FK `profiles`, `CASCADE`), `opted_in boolean`, `updated_at`. `UNIQUE (conversation_id, user_id)`.

- **Surrogate key on purpose** (as `chat_message_reactions`): Realtime sends a DELETE's primary key to every subscriber without RLS; a (conversation, user) key would leak who is in which dm. In the `supabase_realtime` publication.
- **RLS:** select for current members of the chat (`chat_my_access()`); `authenticated` has SELECT only. Written only by `lg_set_chat_optin(p_conversation_id, p_opted_in)`; the members list with answers, 50 a page, by `lg_get_chat_optins(p_conversation_id, p_after, p_limit)`. Mirror and event chats are refused (events keep `event_room_members.opted_in`).
- **The no answers (P1857 D40):** a call reads its members' `opted_in = false` rows directly, so a picture can say "Opted out". An event call reads them through `lg_get_opted_out_users(p_event_id)` (migrations `20261217152924`, `20261217180415`): room members who said no, for anyone with access to the event chat; a preparation's answer is never returned (P1336), since only the room roster is public (P1114).
- **Triggers:** a no ends the person's open round in that chat; leaving the organisation (`membership` delete) sets the yes to false and ends rounds (`end_reason 'left'`); a dm block ends the pair's round (`'blocked'`).
- **Rounds outside events:** `call_listening_rounds.event_id` is NULL for dm and group rounds (no host); `end_reason` also allows `'blocked'`. Server switch: `_lg_chat_game_on()` (STABLE; replace with `SELECT false` to turn the game off outside events).

### chat_message_reactions (P1652, migration `20261109120000`)

One emoji reaction per (message, person, emoji). Columns: `id uuid` PK (generated), `message_id` (FK `chat_messages`, `CASCADE`), `profile_id` (FK `profiles`, `CASCADE`, so account erasure removes a person's reactions), `emoji text` (CHECK: one of `👍 ❤️ 😂 😮 😢 🙏`; the client constant is `REACTION_EMOJI`), `created_at`. `UNIQUE (message_id, profile_id, emoji)`; index on `profile_id`.

- **Surrogate key on purpose:** Realtime sends a DELETE's primary key to every subscriber without applying RLS, so a natural key would leak who reacted to what. `REPLICA IDENTITY` stays DEFAULT. The table is in the `supabase_realtime` publication.
- **RLS:** on. `authenticated` has SELECT only (no client writes). The select policy is true when the reader can see the message (it asks `chat_messages`, so conversation access and the late-joiner `since` rule are inherited).
- **`add_chat_reaction(p_message uuid, p_emoji text)` returns the row** (`SECURITY DEFINER`, `authenticated` only): person from `auth.uid()`, idempotent (never a toggle), refuses an emoji outside the set (22023), a deleted or unreadable message (42501), any message of a `mirror` conversation (42501, so private mirror rows shown in a channel are covered), and a blocked 1:1 or a person with no posting right (`_chat_assert_can_post`). Locks the message `FOR SHARE`.
- **`remove_chat_reaction(p_message uuid, p_emoji text)` returns void** (`SECURITY DEFINER`, `authenticated` only): deletes only the caller's own row, needs no access check, repeating it changes nothing.
- **Trigger `chat_messages_clear_reactions`** (function `_chat_reactions_clear_on_delete`, no client EXECUTE): after `deleted_at` goes from NULL to set on a message, deletes its reactions. Covers every soft-delete path without redefining `delete_chat_message` or `erase_chat_data_for` (neither is touched).
- Reactions never touch `chat_messages`, `chat_member_state` or `last_message_at`: no unread count, list order or notification changes. Covered by `e2e/integration/20261109120000_p1652_chat_reactions.spec.ts`.

### The sales mastermind (P1529)

An event's flow is `events.flow` (`clarity-night` | `social-hike` | `sales-mastermind`, NULL = its series decides), read by `_event_flow(event)` on the server and `recipeForEvent` in the client, and fixed once the first counted round starts. `events.previous_session_event_id` links a session 2 to its session 1, for seating only.

| Table | Purpose |
|-------|---------|
| `event_registration_answers` | `(event_id, profile_id)`: participation (`canvas_before` \| `canvas_at_doors` \| `observer`), phone (`usbc` \| `lightning` \| `other`), optional hope, `recording_accepted_at`, and `observer_prep` (`home` \| `doors`, an observer's second answer; NULL for everyone else). Written only by `register_for_event`, which refuses an observer without `observer_prep`; read by the person and the host. A flow with questions has no seat without these. |
| `event_waitlist` | `(event_id, profile_id)`: the waiting list of any full event with a limit (P1927; mastermind-only before, P1529 D24), ordered by `joined_at`, then `id`. Mastermind answers in their own columns; meeting and hike answers in `answers` (jsonb, checked by the same `_meeting_answers_check` / `_hike_answers_check` as registration), plus `own_meetings` and `help_other`; none for one tap. `skip_reason` / `skipped_at`: why a promotion passed the person over (host only). Own row and host read; written only by `join_waiting_list` (the old `join_event_waitlist` wraps it) and `leave_event_waitlist`; cascades on delete. Not a seat. A registration on any path removes the entry (`event_rsvps_clear_waitlist`). When a place frees up (cancellation, removal, limit raised or removed, event reinstated) `_event_promote` registers the first eligible person in line in the same transaction, under the event row lock. |
| `event_promotion_emails` | P1927: one owed "you got a place" email per promotion (`pending` → `sending` → `sent` \| `void` \| `failed`), unique per person while owed. Service role only: `claim_promotion_emails` (one row at a time; voids rows for someone no longer registered, a cancelled or started event; closes a claim older than an hour as sent) and `finish_promotion_email`. Sent by `send-event-emails` (action `promotions`): a page's poke for one event, or `send_promotion_emails_tick` every 5 minutes, which calls out only when a row is owed. At most one email per promotion. |
| `event_canvases` | One canvas per attendee per event. Changing it is one transaction, refused after the first counted round; a first canvas may arrive at any round (D17). No client privilege. |
| `event_observer_overrides` | The host's per-person override. Kept when the flow is switched away, so a switch back restores it. |
| `event_canvas_opens` | Evidence: each open of an owner's canvas from the round screen (round, owner, reader, version, time). Kept outside the seat rows, which `host_set_round_seats` replaces. No client privilege; read by `scripts/event-mastermind-results.sh`. |
| `event_canvas_update_steps` | The host's canvas-update step, one row per event, `after_round_id` names the round it follows. On while that round is the newest. |
| `event_next_version_taps` | `(round_id, profile_id, draft_id)`: which draft a tap on "Make my next version" opened. `_canvas_run_is_round_update` reads it: the tap's run, and a retry with the same trigger message, run in the round-update mode (D23); the owner's later messages keep the strict rule. |

**Client RPCs (authenticated):** `make_my_next_version(round)`, `get_my_next_version_offer(event)` and `get_my_update_state(event)` for the owner; `get_my_round_canvas(round)` for anyone seated at that table (the canvas name only while it is still shared with the event); `record_event_canvas_open(round, owner)`; `get_my_event_canvas`, `set_event_canvas`; host only: `host_set_event_flow`, `host_set_observer`, `host_start_canvas_update`, `get_mastermind_host_state`, `get_mastermind_update_states`, `get_previous_session_partners`.

**Round material.** `make_my_next_version` copies the round thread's lines the owner can read into the draft's thread as owner-authored `forward` copies. `forward_author_id` keeps the original author, so account erasure reaches the copy. One copy per line: a 24-minute round is about 192 rows.

### point_chat_shares (P1631 A9, migrations `20261112150000` and `20261112170000`)

A private Clarify point published into a chat. The point stays `visibility = 'private'` (no tags, no link); the card is an ordinary chat message (`attachment_kind = 'point'`) and the point is readable and positionable by exactly the people who can read that live card under the chat's history rule (`chat_my_access`, `created_at >= since`).

- **Table:** `message_id uuid` PK (FK `chat_messages`, `CASCADE`), `point_id` (FK `points`, `CASCADE`), `conversation_id` (FK `chat_conversations`, `CASCADE`), `shared_by` (FK `profiles`, nullable, `SET NULL` since `20261113130000`: the share outlives an erased publisher when the point is kept), `draft_id` (FK `clarify_drafts`, `SET NULL`), `created_at`. Closed like `clarify_threads`: RLS on, no grants, no policies. A row outlives its card's deletion and means "was published once" (wording frozen).
- **Reads (permissive, `TO authenticated`):** `points_select_chat_shared`, `point_positions_select_chat_shared`, `point_position_history_select_chat_shared`, all through `_my_chat_shared_point_ids()` since `20261112190000` (`SECURITY DEFINER`, one set per statement; the first version used `chat_shared_point_ids()`). Existing policies are untouched, so anon readers see no change. Internal twins without client grant: `_chat_point_readable(point, uid)`, `_point_has_live_share(point)`.
- **Writes (RESTRICTIVE):** `point_positions_insert_chat_shared`, `point_positions_update_chat_shared` and `story_points_insert_chat_shared` all call `_point_position_write_ok(point)` (granted to `authenticated`): true for a point never published that is not a Clarify draft (since `20261112200000` an unpublished Clarify draft takes writes from its owner only), for its owner, and for a reader of the live card. The story policy exists because `enforce_story_point_visibility_constraint` is `SECURITY INVOKER` and cannot see a private point the caller cannot read.
- **`point_position_history`:** `INSERT, UPDATE, DELETE, TRUNCATE` are revoked from `anon` and `authenticated`; only the definer trigger `log_position_change` and `erase_my_account` write it. SELECT is unchanged.
- **RPCs (`authenticated`):** `clarify_publish(draft, client_id)` (statuses `published`, `already`, `refused` with `no_point`, `no_position`, `earlier_version`, `needs_target`, `not_available`, `client_id_reused`), `list_chat_points(conversation)`, `point_chat_shared(point)` (true when the caller can read the point and a live card exists; the details page hides Share and Add a story on it). `_point_chat_publish` and `_point_chat_erase_author` have no client grant.
- **`point_share_to_chat`:** dropped in `20261113150000` (founder, 2026-11-13: a private point is not forwarded or re-shared by anyone, the author included; it lives in the one chat it was published to). `forward_chat_message` still refuses a private point.
- **Changed functions:** `clarify_draft_edit` (refused `published` once any share row exists), `clarify_draft_delete` (refused `published` while a card is live), `_clarify_draft_drop_point` (keeps a point with a live card), `get_clarify_thread` (adds `source_kind`, `published`), `forward_chat_message` (a private point is never forwarded), `erase_chat_data_for` (deletes the private points the person published).
- **Read cost (`20261112180000`, `20261112190000`):** `180000` adds `_point_chat_readable_by_me(point)` (`SECURITY DEFINER`, `authenticated`; answers only for `auth.uid()`) and re-creates the three read policies on it; it was too slow on the public feed (the function ran once per private row the scan passed). `190000` replaces that with `_my_chat_shared_point_ids()` (`SETOF uuid`, `SECURITY DEFINER`, `search_path ''`, `authenticated` only), one hashed set per statement built from `point_chat_shares` and checked with `_chat_access_since` (since P1817 it returns -infinity for any current member, so members read the whole history; the join time lives in `_chat_joined_at`, used for unread counts and alerts); the three policies are re-created `TO authenticated` on it. `_point_chat_readable_by_me` stays for single-point checks.
- **Clarify scope (`20261112200000`):** `clarify_threads.scope` (`'message'` default, `'thread'`, `'chat'`; CHECK). `clarify_start` writes `'thread'` when the pressed message is a thread's first message with a live reply the presser can read (never an outside-rounds line that is not a session thread), else `'message'`, and returns `scope`. New `clarify_start_chat(conversation, draft default true)` (`SECURITY DEFINER`, `authenticated` only): refuses a Mirror (22023), answers `busy`, `empty` (no readable top-level message), or `started`; it copies the chat's newest readable top-level message to the Mirror and rewrites the copy's `forward_snapshot` to `{scope: 'chat', new_point, conversation_kind, conversation_title, created_at}` with no attachment; with `draft` false it writes no draft. `_clarify_begin` returns `scope` and drops `pressed_author` outside `'message'`. `point_chat_shared` now asks `_point_chat_readable_by_me` about the one point. In `'chat'` scope `_clarify_begin` also reads replies in ordinary threads, never a thread whose root has a `system_kind` or is a `transcribe_session_threads` root. `_point_position_write_ok` is no longer true for a point named by a `clarify_drafts` row that has no share row: an unpublished Clarify draft takes positions (and story links) from its owner only (new partial index `clarify_drafts_point`).
- **Letter path (`20261112210000`):** a point with any `point_chat_shares` row is left out of a letter's snapshot by `seal_and_send_letter` (the letter still seals), and `submit_point_response_by_token` refuses it (returns false, writes nothing), also for letters sealed before the publish. Both runs write as the table owner and would skip the chat's position policy.
- **Chat scope fixes (`20261112220000`):** `clarify_start_chat` anchors only on a top-level row with `system_kind IS NULL` (never a round-thread or session root). In chat scope `_clarify_begin` sends no row with a `system_kind` and no thread of a round or session root, and re-anchors on the newest eligible top-level row when the anchor was deleted or its author erased (it updates the queued draft's `source_message_id`; the Mirror copy still names the first anchor).
- **Review fixes (`20261112230000`):** `replay_letter_positions()` skips any point with a `point_chat_shares` row, so a staged letter answer cannot land on a point published afterwards (the staged row is kept). `_clarify_begin` also adds the `derived_refs` of the drafts behind the published points it shows in `already_drafted`, so erasing one of their authors reaches the new draft.
- **Adversary fixes (`20261112240000`):** a transcribed line (`is_transcription`) is never a chat-scope anchor or re-anchor target, and is never surrounding chat in any scope. A Clarify point (any point named by a `clarify_drafts` row, published or not) is left out of a letter snapshot, refused by `submit_point_response_by_token` and skipped by `replay_letter_positions`; the sealed snapshot's `order` and `hidden` keep only ids that are in its `points`. `replay_letter_positions` copies only answers for points in that delivery's sealed letter (this gap predates P1631: the staging policy checks only the delivery). `already_drafted` and its `derived_refs` skip a published card inside a round, outside-rounds or session thread, and add the publisher's own ref.
- **Event-only exclusion (`20261112250000`):** the table-privacy exclusions (transcribed lines, round, outside-rounds and session threads and their roots, round-thread cards in `already_drafted`) apply only when the source conversation is an event; in a DM or group a recording is read. At an event the presser's own transcribed lines are kept. The replay's snapshot join has the P705 type guard.
- **Point card (`20261112260000`):** `_clarify_row_text` returns `'Point: <statement>'` for a live point card with no text, when the point is public or the card is its published share, so Clarify on a card (and cards in the surrounding chat) reaches the model as the statement.
- **New point with nothing typed (`20261204100000`, P1775):** `clarify_threads.source_conversation_id uuid` (nullable, no FK on purpose: a deleted chat leaves the thread readable and Publish answers `needs_target`). `clarify_start_chat(conv, false)` outside the Mirror, with no typed top-level message (a transcribed line is never a New point anchor there), makes the root in the owner's Mirror with no copied message and writes this column; nothing reaches the pressed chat. Internal `_clarify_newpoint_source(root, uid)` reads it from the thread row alone. For such a thread `clarify_message`/`clarify_another` check access to the recorded chat and refuse once the root is deleted; `_clarify_begin` reads only the owner's reply (no thread or surrounding rows of the source chat) and skips the source chat's join-date check. A thread whose root is deleted never re-anchors (`20261204130000`); a New point thread never re-anchors on a transcribed line outside the Mirror (`20261204120000`).
- **Recording Clarify (`20261113100000`):** `clarify_threads.scope` also allows `'recording'`, with `recording_room_id` (FK `transcribe_rooms`, `SET NULL`; unique per owner and room while set). `clarify_drafts` gains `rec_kind` (`'round'`, `'own'`, `'room'`), `rec_round_id`, `rec_table_no`, `rec_until`. New RPC `clarify_start_recording(room)` (`authenticated`): the presser must hold a seat in the room and be able to read its chat; the read set is decided at the press (at an event the presser's round and table from `_transcribe_decide_destination`, else only the presser's own lines; in a DM or group the whole room) and stored on the draft with `rec_until`; a later press in the same room reuses the thread. `_clarify_begin` dispatches `'recording'` to the internal `_clarify_begin_recording(draft)`, which reads `transcribe_messages` (never chat rows) up to `rec_until`; follow-up drafts in the thread take the first draft's read set. `get_clarify_thread` reads cited recording rows through `_clarify_cited_recording_rows` (a seat in the room is required).
- **Stories on a shared card (`20261113110000`):** `point_chat_stories(story_id PK → stories CASCADE, point_id → points CASCADE)`, closed (RLS on, no policies, no client grants). RPC `point_chat_add_story(point, content, tags)` (`authenticated`) creates a private story, its link and the binding in one transaction, only for a reader of a live card of that private point. Permissive SELECT policies on `stories`, `story_versions`, `story_points` and `story_point_history` admit exactly the bound (story, point) pairs the caller may read (`_my_chat_story_points()`, definer, one set per statement; keyed on the bound card since `20261113200000`, below). A RESTRICTIVE insert policy on `story_points` (`_chat_story_link_ok`) stops a bound story being linked to any other point. Stories not created this way are unchanged (a private story on a public point stays author-only).
- **Erasure keeps held points (`20261113130000`):** erasing a person whose words a Clarify draft read never deletes that draft's point: their ref and their cited rows are removed (an in-flight draft is still failed). Erasing a point's publisher keeps a private point someone else holds a position on: the share's `shared_by` becomes NULL, and the card message keeps its point attachment and stays live with its text and author cleared. A point only its publisher holds a position on is deleted as before. Public points are unchanged (deleting a public point would fail on `letter_point_responses`, FK without cascade; founder decision pending).
- **Review fixes (`20261113190000`, `20261113200000`, `20261113210000`):** a reused recording thread moves its root's `recording_until` to the new press; a follow-up draft takes the read set of the thread's newest press; `already_drafted` and the publisher refs stop at `rec_until`. `point_chat_stories.message_id` (FK `chat_messages`, `CASCADE`) binds a story to the card it was written on: `point_chat_add_story(point, message, content, tags)` needs a live card of that point the caller can read, and `_my_chat_story_points()` admits a pair only while that card is live and inside the reader's history window, so a re-published point does not carry old stories to later joiners; a deleted card makes its stories author-only. A trigger on `doc_stories` refuses a bound story, so it cannot reach a letter. Since `20261113240000` the binding is a permanent marker: `message_id` and `point_id` are nullable `SET NULL`, so a physically deleted card or point leaves the row and its refusals in place while readers lose the story; the read helper also requires the card's `point_chat_shares` row; a trigger on `clarity_sessions` refuses a bound story as `source_story_id` or in `live_state` (the live session copies story text to the partner), and `my_chat_bound_story_ids()` lets the live picker leave the caller's bound stories out. `_chat_story_link_ok` answers true for anyone but the story's author, so it reveals no binding. The erasure sweeps act only on points the person erasing held when the erasure began (`_erase_held_points`, recorded by the first `_erase_lock_canvas_owners` call in the transaction), and a refused draft that read the erased person loses its suggestions.
- **Thread point into its thread (`20261113140000`):** `clarify_publish` posts a thread-scope draft into the pressed thread (the root must be live, top-level, in the source chat and readable by the caller), otherwise into the main chat as before.
- **Topic list (P1733, `20261127052608` and fix rounds `053428`, `054316`, `055044`, `060504`, `061843`, `062709`, `063309`, `063957`, `075110`, `075747`, `083218`, `085554`, `090024`, `092014`):** a Clarify press also stores the other topics the model found. `clarify_drafts` gains `is_press` (set by the BEFORE INSERT trigger `clarify_drafts_mark_press`: no instruction, and a recording press or the thread's first draft) and `topic_pick` (written only by `clarify_topic_pick`; routes a pick to `_clarify_begin_topic` even after its topic is gone, and a pick is never a press). `clarify_topic_sets` (one per press: owner, thread root, `press_draft_id` UNIQUE `SET NULL`, scope, the stored read set `read_ids` and `rec_start`, `derived_refs`, `partial_minutes`/`partial_messages` for the "Read the last…" line, and the "Show 5 more" state `more_runs` 0–3, `more_state`, `more_spend_id`, `more_started_at`, `more_error`, and since `090024` `press_created_at`/`press_id`: the press's `created_at` and id, copied rather than referenced so they survive the press card's deletion and a retry of the press) and `clarify_topics` (`set_id` CASCADE, `position`, `label` 1–80 chars with no `#`, `row_ids` 1–20, `quote` ≤300, `anchor_minute`, `run`, `draft_id` UNIQUE) are closed like `clarify_threads`: RLS on, no client grants, no policies; every foreign key of `clarify_topic_sets` is indexed (`mirror_conversation_id` since `063957`). RPCs (`authenticated`): `get_clarify_topics(thread_root)` (owner only; only the thread's newest press may show its set: a set is hidden while a newer press of its owner exists or a newer set does, both compared by `(press_created_at, press_id)`; a quote is returned only while a row the owner can read now holds it) and `clarify_topic_pick(topic)` (`started`, `open`, `busy`; one draft per topic). Worker functions (`service_role`): `_clarify_begin_run` (routes a pick, a press with `want_topics`, or an ordinary draft; then settles the owner's abandoned "Show 5 more", skipping any set another transaction holds, so a begin never waits on a set), `_clarify_complete_run` (stores the press's topics bound to the rows actually sent; a store failure keeps the draft and returns `topics_error`), `_clarify_more_begin`/`_complete`/`_fail` (begin answers `gone` for a set the read no longer shows, before reserving; a failure counts toward the 3 only when it was charged; a refusal that cost nothing, the provider's cap included, does not). Every topic operation reads only its set's stored read set, re-checked for access and deletion. Every writer takes drafts, then sets, then spend rows, in that order. Erasure locks the person's drafts, then the matching sets, then their spend rows, and deletes every set that read the erased person's words or that they own (topics cascade); an in-flight "Show 5 more" is charged in full.
- **Stories in Clarify (P1632, `20261203163100`, `163111`, `163122`, `163133`):** a `clarify_drafts` row may be a story (`kind = 'story'`). New owner-readable columns: `kind`, `story_text`, `story_tags`, `link_point_id`, `link_story_id`, `doc_id` (plain ids, so a deleted partner reads as gone), `published_story_id`, `story_published_at`, `cited_line_ids`, `ticked_line_ids`, `offer_state`, `offer_kind`, `reply_text` (up to 10,000 characters; the posted message holds 4,000), `story_plan`, `waiting`, `visibility_locked`. Server-only: `source_file_id`, `reason_line_ids`, `plan_lines`, `owner_line_ids`, `basis_draft_id`, `prior_draft_id`, `plan_group`. New states `ticks` and `ask`. `clarify_topics.reason_ids`; `clarify_topic_sets` scope `file` and `source_id`.
  - **Tables (owner SELECT only, no client writes):** `clarify_sources` (an uploaded file or a pasted conversation; 30-day `expires_at`; `owner_label`, `speakers`, `message_id`, `text_hash` not granted), `clarify_source_lines` (numbered lines; `speaker` not granted), `clarify_thread_starts` (which story button started the thread).
  - **RPCs (`authenticated`):** `clarify_start_story`, `clarify_start_file`, `clarify_tick_lines`, `clarify_story_edit`, `clarify_story_publish`. Service role: `_clarify_begin_file`, `_clarify_story_begin`, `_clarify_story_complete`, reached through `_clarify_begin_run` and `_clarify_complete_run`.
  - **Point that already has the owner's story (`20261204040321`):** `clarify_start_story` answers `existing_story` with a Mirror thread that drafts nothing (used again on the next press). Its `mode` is `existing_story`, and a typed message is refused with that code before anything is posted. `get_clarify_thread` returns `start` (owner only), with `existing_story_id`. If the story is deleted, a press starts normally.
  - **Whose words:** a story run gets only lines `_clarify_line_text` proves are the owner's. For a line of a file or a paste the only proof is the owner's tick: a name in it picks nothing (`clarify_sources.mode` is always `tick`; `owner_label` only puts likely lines first when the list is cut to 8). A message with two or more turn-like lines (`_clarify_may_direct`) is left out of `owner_instruction` and `owner_messages`; it may be numbered rows. A pasted conversation is split into lines before any run. Which lines count as speaker labels, and which labels may be taken off, is decided only in `_clarify_text_labels`. Labels are removed only when `_clarify_parse_speakers` calls the text clear (and then only from its split lines), or from lines that carry a chat-export time (two or more such lines); otherwise every word stays. A line that no counted speaker starts and that has a colon in its first 60 characters makes a text unclear, so the owner ticks their lines ("://" and a colon between two digits do not count); in such a text every non-empty line is its own candidate. Two lines with such a colon make a text a pasted conversation, whatever stands before the colon. An edited answer is read again only as plain text, also when it was a paste before: with any such line, or deleted, its words are left out and nothing is split. With no words left, the question is open again (`ask`), also for "What did you take from it?". `previous_story` is not sent once a message or paste behind it was edited or deleted. A refusal from the story writer opens the question too. Publish, Edit and the thread read share one test for the newest version, `_clarify_story_is_latest`: any later story of the thread counts, finished or not, except one that failed, met the limit or was abandoned. "None of these" on a tick list uses no line of that list's source or of an earlier story, except lines ticked in another source; the owner's typed corrections stay. A question that holds typed words stays as a hidden version when it is answered (`waiting`, `failed` / `erased`); it goes with the last card made on it.
  - **Publish:** `clarify_story_publish` and `clarify_publish` make the content, link, card and the offer of the other half in one transaction. Both answer `already` to a retry. Since `20261203170908`, a partner that is gone is answered `refused` / `partner_gone`: nothing is published, the draft is unlinked (`partner_lost`) and, if locked, set to private; the next Publish works unlinked and returns `link_code = 'partner_gone'`. Any other failed link publishes nothing. A private story goes on a chat card only when that card is the live, readable share of its own basis draft; otherwise it is a private story with its point link and no card. A story deleted after Publish answers `story_deleted`.
  - **Expiry and erase:** the hourly `_canvas_draft_material_expire` also calls `_clarify_source_expire`. Since `20261203170908` it finds drafts by `clarify_drafts.source_ids` (server-only; the trigger `clarify_drafts_sources` keeps every source a draft or its parent drafts used), deletes the unpublished ones with their private points, and works one owner at a time (owner lock, topic sets, lines, drafts, sources; `lock_timeout` 500 ms): an owner who is busy is skipped until the next hour. A published draft loses only what the expired source gave it. A queued takeaway answer is untied from the expired file and runs on the owner's words alone. A run in another thread is not sent statements made from a file (`_clarify_may_repeat`). Other server-only columns of that migration: `clarify_drafts.reply_message_id`, `clarify_drafts.owes_takeaway` (a story whose press found no claim; every version carries it), `clarify_source_lines.end_pos` (where a line ends in its file, for the partial-read count), `clarify_topic_sets.has_reasons` (a press plans the other half only when its run returned reasons). `_clarify_erase_person` deletes the person's sources and starts. Since `20261216153917` deleting the thread's first message, or the message a conversation was pasted in, ends the stored text: the trigger `chat_messages_clarify_source_expire` moves `expires_at` to the past (a chat delete is soft, so the cascade never fires) and the next hourly run removes it. That run leaves a deleted message row alone (`chat_messages_deleted_is_empty`).
  - **File reading spend (`20261204024854`):** `_clarify_file_reserve` / `_clarify_file_settle` (service role) reserve and settle the reading call for a PDF, image, Word or PowerPoint file against the owner's daily limit.
  - **Guesses (`20261204130002` to `130007`):** when the Mirror would ask a question and has context, a guess run (`clarify_drafts.run_kind = 'guess'`, place `guess_place` A to D, `guess_for`) offers up to 3 one-line intentions in `guesses`; new state `guesses`. The row's `state` stays the question's (`ask`) while the run is in `guess_state` (`queued`/`running`), so nothing that waits for a running draft waits on a guess. Client-readable: `run_kind`, `guess_for`, `guess_place`, `guesses`, `guess_picked`, `guess_state`. Server-only: `guess_context` (the row ids the run read). `_clarify_guess_context` builds what the run may read (every row checked again); `_clarify_guess_begin` / `_clarify_guess_complete` / `_clarify_guess_end` run it; the trigger `clarify_drafts_zguess` (`_clarify_drafts_guess`) queues it. RPC `clarify_guess_pick` (`authenticated`) takes a guess: the story run gets it as `owner_topic` with the owner's lines from the context, and a story that cites none of the owner's own lines is not saved (the run ends as the question). `_clarify_topics_no_more` (`130005`, service role) ends topic offers.
  - **Story on a chat point card (`20261204130008`):** `clarify_start_story` takes `p_card` (5 arguments); `clarify_thread_starts.card_message_id` keeps the card, checked with `_clarify_card_ok` (live card of this private point, in a chat the caller can still read) at start and again at Publish. Publish binds the story to that card in `point_chat_stories`, so every reader of the card can read it; the draft JSON carries `to_chat`.
  - **Message limits (`20261204130009`, `130010`):** `_clarify_message_limit` is 500 characters for a point and 10,000 for an answer or a story correction; `_clarify_instruction` gives the run up to 10,000 characters of an answer (500 of a typed point instruction).
  - **Guess sweep and card refusal (`20261204130011`):** a guess run running over 5 minutes is ended as the question and its reservation charged in full; a capped guess run carries `error_code = 'capped'`. Publish to chat when the card is gone or unreadable is refused `partner_gone` and the thread forgets the card. `to_chat` is `_clarify_card_ok` before Publish, and true after Publish whenever the story has a `point_chat_stories` row. A second press of "+ Add a story" on the same point and card reopens the newest thread of it with no published story (`reopened: true`).
  - **Round 12 (`20261204130012`):** the card-gone refusal also sets `partner_lost`; the reopen comes after the verified check; place B reads the owner's messages within an hour either side of the card (the 60 closest); `_clarify_guess_complete` drops a guess of more than 14 words and cuts a line to 120 characters.
  - **Round 13 (`20261204130013`):** when only the chat card is gone, Publish to chat answers `refused` / `card_gone`: the card is forgotten, the point link kept, the visibility switch unlocked (`partner_gone` stays for a gone point). A guess is dropped when the whole trimmed text has more than 14 words, before the 120-character cut. Place B reads only the owner's typed lines (`_clarify_owner_line_ok`).
  - **Round 14 (`20261204130014`):** `card_gone` keeps the visibility lock: a story linked to a private point is always published private.
  - **Picked runs (`20261204130015`):** `_clarify_begin_run` says `picked` when the draft came from a tapped guess, so the edge function never ends a picked point or story as the open question or a refusal (one firmer retry, then a failure with Retry).
  - **Choose first (`20261207120000`, decision 34):** `clarify_topic_sets.press_hidden` is set when a press found two or more points (a message press counts the topics citing the pressed message). The press's own draft is kept but not drawn; `get_clarify_topics` returns the flag, and `clarify_topic_pick` on the press's own topic clears it (no model call). Threads opened by a story or point button never hide.
  - **Story posted in the chat (`20261207120001`, decision 35):** `clarify_story_publish`, on the chat-card path, also posts the story as its own `story` attachment message in the card's chat and thread (`send_chat_message`, same transaction, same client id). Readers open it through the `point_chat_stories` read policy.
  - **Review round 1 of decisions 34 and 35 (`20261207120002`):** `get_clarify_thread` gives each draft `press_hidden`, so the drafts read alone keeps a waiting press draft out of sight. `clarify_topic_pick` drafts the press's topic afresh when a later card has replaced the waiting draft (showing it would show an earlier version). `clarify_story_publish` catches `insufficient_privilege` from the post (the owner may no longer post in that chat) and publishes the story under its card with no message, `message_id` null.
  - **Round 2 of decision 34 (`20261208012000`):** `clarify_topic_sets.press_chosen` (boolean, default false) is set when the owner taps the waiting press draft's own topic, which also clears `press_hidden`; `get_clarify_thread` gives each draft `press_chosen`. The client then leaves out "I found 1 point" for a point chosen from several (founder, 2026-12-08).
  - **Round 3 (`20261208013000`, after review):** `get_clarify_thread` also gives each draft `topic_pick` (the existing `clarify_drafts.topic_pick`). The client reads the choice per draft, `topic_pick OR press_chosen`, never for the whole thread: a recording thread holds several presses, and a card deleted and picked again keeps no set flag. `press_chosen` covers only the press's own draft shown by a tap; a fresh draft of the same topic is a `topic_pick`.
  - **P1857 round 7, D98 (`20261221191908`, `20261221192401`):** `get_clarify_thread` gives each draft `story_cards`, the owner's own live chat messages whose attachment is the draft's published story (empty when the story has none: not published, a refused post, or deleted), and every card in `published` and `story_cards` gains `thread_root_id`. "Open meeting chat" after a publish in a call opens Meeting chat on that exact card, or its thread; where a story's card goes is decided by `clarify_story_publish`, so the client reads it instead of working it out.
  - **Tests:** `supabase/tests/p1632_*.sql` (run in a rolled-back transaction, `p1632_helpers.sql` first), `e2e/integration/p1632-db-schema.spec.ts`.
- **Tests:** `src/tests/p1631-clarify-drafts-migration.test.ts` (source contract), `src/tests/p1631-publish-read-set-migration.test.ts`, `src/tests/p1631-clarify-scope.test.ts` and `src/tests/integration/p1631-clarify-scope.test.ts`, `src/tests/p1631-letter-path-migration.test.ts` and `src/tests/integration/p1631-letter-path.test.ts`, `src/tests/integration/p1631-publish.test.ts` (test database, includes a group fixture).

### Room calls in chats (P1711, migrations `20261124031404`, `20261124035050`, `20261124054233`, `20261124060810`, `20261124063113`, `20261124082651` and `20261124204941`)

Sound and video calls inside a chat, held in an engine room named `<env>-call-<call id>`. The database decides every join; the `call-pass` function only asks it (`chat_call_issue_pass`) and then mints a short engine pass. A minute-by-minute sweep (the same function, called by `pg_cron` through `pg_net` with a shared secret) reports who is in each room, and the database decides who is removed and when a call ends.

- **Tables (RLS on in all; only `chat_calls` is readable by a client):**
  - `chat_calls`: one row per call. `conversation_id` (FK `chat_conversations`, nullable, `SET NULL` since round 3: a deleted chat leaves its call unlinked so its records survive and the sweep ends it), `started_at`, `ends_at` (start + 60 minutes), `ended_at`, `end_reason` (`hour`, `alone`, `empty`, `budget`; set together with `ended_at`). Unique partial index `chat_calls_one_running` (one running call per chat). In the `supabase_realtime` publication; SELECT policy: a reader of the chat (`chat_my_access`) who is not DM-blocked.
  - `chat_call_passes`: every pass issued (`call_id` CASCADE, `user_id`, `session_id`, `issued_at`). Read for the rate rule and to keep a just-joining person in the size count; kept 2 days.
  - `chat_call_seen`: each engine connection the sweep saw (`call_id`, `sid`, `user_id`, `joined_at`, `last_seen`, `camera`, `gone_at`). Source of the size count and of the data estimate.
  - `chat_call_watch`: per call, `alone_since` and `empty_since`, for the alone and empty ends; P1892: `counted_at` (up to when the host's hours were counted), `heard_at` (the attached transcription last stored a line of text) and `resumed_until` (the deadline a restarted call keeps).
  - `chat_call_meter`: the month's minutes and estimated data (UTC calendar month).
  - `chat_call_sweep_state`: one row; the sweep lease (`lease_id`, `lease_until`, 55 seconds), `last_run_at`, `last_ok_at` (a run that reached the engine with no error), `last_tick_at` (round 4: the scheduler's own last call of the function, read only by `chat_call_sweep_tick`).
  - `chat_call_settings` (one row, `founder_only`) and `chat_call_allow` (the people let in while `founder_only` is on).
- **Limits** live in one function, `_chat_call_limits()`: 14 people a call, chat call or event meeting (P1892; 30 before), 90 places across all calls (a person in two calls counts twice, since round 4), 4,500 minutes and an estimated 45,000 MB a month (asked only when a call starts, P1892), 6 different calls per person per 5 minutes (P1805: was 6 passes), 180 minutes a call (P1787), sweep stale after 3 minutes (20 when idle).
- **Too many (`CC007`, P1805, since `20261209071914`, `20261209083823` and `20261209090118`):** counted by `_chat_call_rate_retry(uid, conversation, call, ring)` with the numbers in `_chat_call_rate_limits()`, both callable only by the two functions below (which hold the pass lock).
  - Different calls: 6 in 5 minutes (`passes_per_5min`): the calls the person holds a pass for, leaving out the call being joined, so a rejoin is free. A ring, and a pass that starts a call, also count the calls the person started (since `20261209090118`); a pass that joins a running call does not, so answering a call-back is never refused for them.
  - Every pass: 12 in 5 minutes, rejoins included.
  - Ring only: 5 of the caller's unanswered rings in this chat (any end without an answer), counted since the later of 15 minutes ago and the chat's latest answered call (`chat_calls_answered_in_chat` index). Only an answered call resets it.
  - The ring's `CC007` carries, as DETAIL, the whole seconds until every tripped count is back under its line. The client counts down to it, then offers Call again. `call-pass` reads only the code.
- **Refusals** (SQLSTATE → reason the client shows): `CC001` not_open, `CC002` month_used, `CC003` sweep_down, `CC004` call_full, `CC005` busy (account line), `CC006` share_used (P1892: the caller's own meeting hours), `CC031` host_hours_used (the host's, told to anyone else), `CC007` too_many, `CC008` call_over; `42501`/`55000` from `chat_call_check_join` → refused.
- **Pass decision (`chat_call_issue_pass(uid, conversation, session)`, `service_role` only):** join check, founder list, then one global advisory lock (`p1711:chat_call_pass`; per chat before round 3) so the per-person, rate and account checks cannot be overshot by simultaneous passes in different chats; the sweep takes the same lock at its first call of a request and holds it until that request commits, so passes wait for one sweep request of at most 50 calls (since `20261124204941`). Returns `call_id`, `started_at`, `ends_at`, `pass_id`.
- **Failed pass (`chat_call_refund_pass(pass, uid)`, `service_role`):** when anything after the pass fails (room, name, engine pass), the function reports it; while the pass is under 5 minutes old, a running call nobody else holds a pass for and nobody was seen in ends `empty` at once. Since round 4 the pass row is kept, so the rate rule still counts it, and the function answers 503 `engine`, which the client does not retry.
- **Sweep (`chat_call_sweep_begin`, `chat_call_sweep_running`, `chat_call_sweep_calls`, `chat_call_sweep_complete`, all `service_role`):** begin takes the lease, ends any call 2 minutes past its hour without the engine, and says whether the engine is needed (`_chat_call_has_work()`, read before the run stamps `last_run_at`). One request per 50 running calls decides them (`chat_call_sweep_calls`, since `20261124204941`: it runs `chat_call_sweep_call` for each, each in its own subtransaction, so one call's error is answered for that call alone; a request that hits the API role's statement time limit is undone whole, which is why a request carries at most 50). Per call (taking the pass lock before re-checking the lease against the wall clock, `clock_timestamp()`, since `20261124063113`), the database removes a connection with a malformed identity, a refused join check, no founder-list entry, or a login session that no longer exists; credits minutes and estimated data; and ends the call on its deadline, 2 minutes empty, or 5 minutes alone (a fresh pass for someone else holds the alone end off). `chat_call_sweep_complete` records `last_ok_at` only when the run reached the engine with no error and its lease is still live (`clock_timestamp()`, since `20261124082651`), prunes passes (2 days) and ended calls (35 days), and returns the success time it wrote, or null (since `20261124204941`; the sweep answers ok only on a time). `chat_call_sweep_finish` stays as a wrapper with no return value.
- **Scheduler (`chat_call_sweep_tick()`, `pg_cron` every minute):** calls the function every minute while busy (`_chat_call_busy()`: a running call, a call ended or a pass issued in the last 15 minutes); while idle, only when `_chat_call_idle_due()` (last success over 14 minutes old, no run started in 3) and its own last call is over 3 minutes old, so a function failing before its first database step is retried about every 4 minutes, not every minute.
- **P1787 (`20261209160914`):** every call runs up to 180 minutes (`ends_at` = start + 180; an event meeting ends at the event's end + 15 minutes, capped at start + 180, and opens 45 minutes before the start). `chat_call_share_exempt` (`user_id`, RLS on, no client access, rows inserted by hand on prod) skips the per-person month share. Meetings end after 22 minutes alone (21 before P1965, `20261229143600`) unless someone presses Stay (the page asks at 20 minutes and gives 2 to answer, `alone-clock.ts`, so this limit is never below those two together): `chat_call_still_here(conversation)` (`service_role`, via `call-pass`) sets `chat_call_watch.alone_ack_at`, accepted only from a pass holder who is connected now or got a pass in the last 3 minutes; the sweep clears `alone_ack_at` when anyone else is present. Chat calls keep 5 minutes alone (group) and, before P1793, 60 seconds (direct).
- **P1793 (`20261210094729`):** an answered one-on-one (direct) call also ends after 5 minutes alone, not 60 seconds, still with end reason `hung_up`; the alone clock starts at the first sweep run that sees one person, so the end lands 5 to 6 minutes after the other person goes. Pressing Leave in a one-on-one no longer hangs it up (the client stops sending `hang_up`); the last one out still does.
- **Client read:** `chat_call_offered(conversation)` (`authenticated`, caller-scoped): whether the caller may start or join a call in that chat; it grants nothing. It answers false for the join check's refusals (`42501`, `55000`) only; any other error reaches the caller.
- **Grants:** every call function except `chat_call_offered` and `chat_call_dm_blocked_for_me` is closed to `anon` and `authenticated`; the round-3 and round-4 migrations assert this at deploy time, and round 4 asserts every foreign key on `chat_calls.conversation_id` is `ON DELETE SET NULL`.
- **P1908, breakout rooms (`20261226161039`, `20261226162135`, `20261226164244`, `20261226165127`, `20261227014230`, `20261227022315`, `20261227061500`, `20261227084600`, `20261227084700`, `20261228030700`, `20261228040325`, `20261228162516`):** a call's host splits it into 2 to 15 rooms; each is a child engine room of the one running call.
  - **Tables (RLS on, no client access):** `chat_breakout_sessions` (one opening of the rooms; at most one open per call), `chat_breakout_rooms` (name, position, thread root), `chat_breakout_people` (`assigned`, `current`, whether the invitation waits, `passes`), `chat_breakout_stays` (who was in which room from when to when; what the transcript cleanup splits words by).
  - **What the browser reads:** `chat_calls.breakout`, a copy of the above written by `_chat_breakout_publish` with a rising `rev`. It reaches people on the chat's existing realtime channel; nothing polls. `people[uid].seat` is `passes`: each pass handed out while rooms are open has its own number, so a page can tell that another device of the same person took over (a higher number than its own) from the host having moved them (its own number, another place).
  - **When rooms close:** at the earliest of the timer, a pressed close and 30 seconds after the host left (a pressed Leave at once; a lost connection after two sweep runs that miss them). The time is computed whenever it is asked (`_chat_breakout_deadline`), so closing does not wait for a job; the sweep only tidies up.
  - **Host actions (`authenticated`, the call's host only):** `chat_call_breakout_open`, `_edit` (only the people who moved are sent), `_close`. **Everyone in the call:** `_prompt` (Not now), `chat_call_leave(p_call, p_seat)` (a Leave from an older pass changes nothing). In an organisation chat the host is whoever started the call, until they lose the chat (`chat_calls.host_revoked_at`). `chat_call_host_view` adds `breakout`: `ok`, or `upgrade` when the call is held to a Free plan. Refusals: `42501` not the host, `CC030` plan, `CC041` already open, `CC040` closed, `CC042` people may not choose a room, `22023` bad input. Ask for help was removed in `20261228162516`.
  - **People choose their room (`20261227084600`):** `chat_breakout_sessions.people_choose` (default true) lets anyone in the call enter any open room, checked in `chat_call_issue_pass` through `_chat_breakout_may_choose`. The host turns it off with `chat_call_breakout_choose(p_call, p_choose)` or at opening with the five-argument `chat_call_breakout_open`; the host, a person given that room and a person already in it still get in. The browser reads it as `breakout.choose`.
  - **Passes:** `chat_call_issue_pass(..., p_room)` takes a room's id, or the call's own id for its main room, which never starts another call and, while rooms are open or closed under 2 minutes ago, is not refused for a late sweep. Without `p_room` it is a join that names no place: the main room, and an invitation to the person's own room if they have one. While rooms are open, and for 2 minutes after, every pass of someone already in the call counts as a move: 60 in 5 minutes (120 for the way back), apart from the join limits above. A page that could not enter a room and falls back to the main room says so (`missed`), and `chat_call_issue_pass_missed` keeps the host's assignment and asks again, unless the person had said Not now and was in no room (`20261228030700`).
  - **Clarify reads one place (`20261227084700`):** a press on a recording keeps its place in `clarify_drafts.rec_breakout_id` (NULL: the main room), and a topic set in `clarify_topic_sets.rec_breakout_id` and `rec_until`. `_clarify_lines_in_place` drops every line spoken elsewhere: `transcribe_live_pieces.place` is what the device says (one place for the whole piece, or NULL), and `chat_breakout_stays` must agree; without it, time alone decides and every doubt drops the line. A recording with no breakout rooms is read as before (`_clarify_has_places`). A follow-up reads the place of the draft it is about, also after its press's card is deleted (`20261228040325`).
  - **Threads:** opening posts one root per room (`chat_messages.system_kind = 'breakout_room'`, no author). Words are posted there by the cleanup, after the round or call, not live.
  - **Tests:** `scripts/test-p1908-breakouts.sh` (rolled back), `e2e/integration/p1908-db-schema.spec.ts`, `e2e/p1908-breakout-rooms.spec.ts` and `e2e/p1908-breakout-sound-and-host.spec.ts` (opt-in, real engine rooms).
- **Tests:** `e2e/integration/p1711-room-calls.spec.ts` (deployed function and the scheduled sweep against TEST), `supabase/functions/call-pass/*.test.ts` (Deno).

### push_registrations (P1738 Part A, migrations `20261128070425`, `20261128071832`, `20261128072752` and `20261128073637`)

The push token of a phone running the store app, so a ring can reach it (Part B sends; Part A only registers).

- **Table:** `token text` PK (20 to 1024 characters of `A-Za-z0-9_:.-`), `user_id` (FK `auth.users`, `CASCADE`), `session_id uuid` (the access token's `session_id` claim at registration; no FK, sessions are checked live), `shell` (`'twa'` or `'capacitor'`), `app_version` (null or 1 to 4 dot-separated numbers), `created_at`, `updated_at`; index on `user_id`. RLS on, no policies; `anon` and `authenticated` have no table grants; `service_role` has `SELECT` and `DELETE` only (`20261128071832` revoked the default `INSERT`/`UPDATE`, so no row is written without the session check).
- **`register_push_token(token, shell, app_version default null)`** (`SECURITY DEFINER`, `search_path ''`, `authenticated` only): refuses (42501) a caller without `sub` or `session_id`, an anonymous account (`is_anonymous` claim), and a session that is gone, belongs to someone else or has passed `not_after` in `auth.sessions`; refuses (22023) a bad token, shell or version. Runs one call per account at a time (an advisory lock per account, `20261128072752`), taken before the session check (`20261128073637`) so a call that waited sees a sign-out that happened meanwhile. Upserts on the token, so a token registered by another account moves to it (a shared phone rings only for the account signed in now); a move gives the row a fresh `created_at`. Then deletes the caller's rows whose session has ended, and keeps the registering phone plus the caller's 9 other most recently registered phones.
- **`unregister_push_token(token)`** (`SECURITY DEFINER`, `authenticated` only): refuses (42501) a caller without `sub` or `session_id`; deletes the row only when it belongs to the caller **and** to the caller's session (since `20261128072752`), so a late call from a session that has ended cannot remove the row a newer sign-in on the same phone registered.
- **Senders** read with the server role and must re-check that the row's session is still live, since an access token outlives a sign-out until it expires. Retention beyond these rules (send-time deletes and a 90-day sweep on `updated_at`) belongs to Part B; see the P1738 spec, Solution 3.
- **Tests:** `e2e/integration/20261128070425_p1738_push_registrations.spec.ts` (test database: 10 cases by default, including a bystander account whose rows must survive and, inside the move case, a forged-claims check that unregister needs the account as well as the session; plus 1 opt-in case, `P1592_INTERLEAVING=1`, that holds the account lock over psql and checks a queued registration whose session ends while it waits is refused. The 10-phone cap under concurrent calls has no test).

### Phone alerts (P1812, migration `20261214161348_p1812_phone_alerts.sql`)

- **`push_registrations` holds two kinds:** `kind = 'fcm'` (the Android app's Firebase token) and `'webpush'` (a browser: `token` is the push endpoint, with `p256dh`, `auth_secret`, `platform android|ios|desktop`, `shell = 'browser'`). One CHECK ties each kind to its columns. Anything that reads tokens for Firebase must filter `kind = 'fcm'`.
- **`register_web_push(endpoint, p256dh, auth, platform)`** (authenticated): same lock, session binding and takeover as `register_push_token`; ten per account per kind; the endpoint's host must be a known push service (`_push_endpoint_ok`), because our server posts to it. Removal is `unregister_push_token(endpoint)`.
- **`message_alert_settings`** gains `push_enabled` (kill switch, default false), `push_since`, `push_grace_seconds` 30, `push_window_minutes` 10, `push_event_hours` 24, `push_lookback_minutes` 60.
- **`message_push_sends` / `message_push_items`** (no client access): one row per push (person and chat), one per message in it (`PK (profile_id, message_id)`). Written before sending, never undone. Swept after 2 days. Separate from `message_alert_items`, which stays email's.
- **The rule** is P1810's `_message_alert_candidates('push', now, profile)`; `_message_push_due(now)` adds the grace and the 10 minutes; `message_push_claim(limit, now)` (service role) claims and returns what to send. `call-push` claims 10 at a time for at most 20 seconds a run; `web_push_drop(endpoints)` (service role) removes addresses a push service reported gone, in one statement.
- **Schedule:** `message_push_tick()`, `pg_cron` every minute; posts `{kind:'messages'}` to `call-push` only when something is due, with P1738's three vault entries.
- **Calls:** `chat_call_push_ring` and `chat_call_push_stop` also return `web` (the browsers; empty while the switch is off; without Android browsers when the person has the app; after an uninstall that phone's browser misses one call, whose refused send removes the app's row) and, on stop, `web_unnamed`.
- **Operating the switch:** `SELECT * FROM public.message_push_set_enabled(true);` needs `call-push` already working for phones (`FIREBASE_SERVICE_ACCOUNT_JSON`, `CALL_PUSH_SECRET`: without them it answers 503 to everything) and the function secrets `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` and the client's `VITE_VAPID_PUBLIC_KEY` (the same public key) first. `(false)` stops message pushes and browser call pushes, not the Android app's ring.
- **Tests:** `scripts/test-p1812-phone-alerts.sh` (rolled back; `--with-migration` before it is applied).

### Message notifications in the Android app (P1930, migration `20261225171349_p1930_app_message_notifications.sql`)

- **`push_registrations.rings`** (default true) and **`.messages`** (default false) say what an app's phone takes; a CHECK requires one of them on `fcm` rows and forbids `messages` on browsers (`rings` means nothing there). Read phones to ring with `_chat_call_push_tokens(user)` (`rings`), phones to message with `_push_message_phones(user)` (`messages`).
- **`register_push_token(token, shell, app_version, p_rings default true, p_messages default false)`** replaced the three-argument function; the three-argument call still works and means "rings, no messages" (every app version released before P1930).
- **`message_push_claim`** also returns `for` (the account) and `phones`; with a phone that takes messages, the person's Android browsers are left out. `message_push_drop_phones(tokens)` (service role) removes the phones Google no longer knows, one request per run. P1812's switch, wait, ten minutes and at-most-once record apply to both.
- **Tests:** `scripts/test-p1930-app-message-notifications.sh` (rolled back; `--with-migration` before it is applied).

### Message alerts by email (P1810, migration `20261209101815`)

Unread chat messages reach a person by email. Four tables, all RLS on with no policies and no client grants (written only by `SECURITY DEFINER` functions):

- **`message_alert_settings`** (one row, `id = true`): `enabled` (the kill switch, default false), `alerts_since` (stamped every time alerts go from off to on; nothing older ever alerts, so an off period is never emailed afterwards), `grace_minutes` 30, `chatter_days_before` 7, `fast_hours_before` 3, `fast_grace_minutes` 5, `ladder_days` `{1,3,7,14}`, `fast_cooldown_minutes` 60, `fast_max_per_window` 3, `daily_ceiling` 60 (NULL makes every claim raise), `lookback_days` 30, `max_attempts` 3, `last_pass_at` (heartbeat).
- **`message_alert_state`** (per person): `last_visit_at`, `last_normal_sent_at`, `ignored_streak`, `paused_at`, `first_alert_at`. Drives the 1/3/7/14-day gap and the paused email.
- **`message_alert_emails`**: one row per alert email; `cadence normal|fast`, `status claimed|sending|sent|retry|failed|unknown|cancelled`, `attempts`, `is_first`, `is_paused_notice`, `provider_id`. `unknown` (the request may have reached the provider) is never retried and its items are never released.
- **`message_alert_items`** (`PK (profile_id, message_id)`): which message went in which email. The key is what makes a message appear in at most one email per person; a `cancelled` or `failed` email deletes its items so they can go later, and undoes the pause and the first-email flag it set; a `cancelled` normal email also gives back the ladder step and cool-down it took, from the `prev_last_normal_sent_at` / `prev_ignored_streak` it recorded at claim (a `failed` one keeps them). Phone alerts (P1812) keep their own table, `message_push_items`.
- **Index on an existing table:** `chat_messages_created_at` on `chat_messages (created_at)`, for the rule's time scan.

It reads P1815's `email_kind_stops` (preference `messages`) and `chat_alert_mutes` from plpgsql bodies only, so it applies before or after P1815's migration.

- **The rule** (`_message_alert_candidates(channel, now, profile DEFAULT NULL)`; the profile argument plans one person): a DM to its other member, a reply or thread message to the author of the replied-to or root message, and event-chat messages to the host and registered people from `chatter_days_before` the start until the event's grace window ends. A plain message in a group chat never alerts (only replies and thread messages there do). Excluded: chats other than `dm`, `group`, `event` (so Mirror chats), deleted, `system_kind`, transcription lines, authorless rows (Mirror answers), cancelled events, people with no email address, messages older than `lookback_days`, before the person joined (`_message_alert_joined_at`, separate from P1817's history rule) or before `alerts_since`, blocked pairs, archived or muted chats, read messages (`last_read_at`; `manual_unread` never alerts), a Stop for `messages`, and messages already in an email.
- **Helpers** (no grants): `_message_alert_ladder` (the 1/3/7/14 gap and the pause, read by both the plan and the due list), `_message_alert_plan_for`, `_message_alert_release`, `_message_alert_joined_at`, `_message_alert_event_participant`.
- **Sender functions** (`service_role` only): `message_alerts_pass_start`, `message_alerts_due(now, only_emails DEFAULT NULL)` (leaves out people the ladder holds back unless a fast item waits; `only_emails` is the non-production allowlist), `message_alert_claim` (takes the settings row lock, checks the rolling-24h ceiling, plans one email), `message_alert_email_envelope`, `message_alert_begin_send` (re-checks switch, Stop, address and live items at hand-over), `message_alert_email_items_live` (re-checks access, join time, block, deletion, read, archive and mute per item), `message_alert_cancel` (claimed or retry only; the database enforces this), `message_alert_finish(sent|rejected|unknown|not_sent)` (`not_sent` = the provider was never called; a late `sent` also settles an `unknown` email; NULL = nothing recorded), `message_alerts_health`, `message_alerts_set_enabled`.
- **Operating the switch** (service role, on purpose): `SELECT * FROM public.message_alerts_set_enabled(true);` turns alerts on and stamps `alerts_since`; `(false)` turns them off. `SELECT * FROM public.message_alerts_health();` shows the heartbeat and the last day's counts.
- **Client function:** `note_clarity_visit()` (`authenticated`): records a visit at most every 5 minutes and resets the gap. The app calls it on sign-in, when a tab becomes visible and when the window gains focus (at most every 2 minutes per person in the browser).
- **Schedule:** `send_message_alerts_tick()`, `pg_cron` every 5 minutes; makes no request while `enabled` is false. Reads three vault secrets: `send_message_alerts_url` (new; create it on each environment before turning alerts on) and the existing `dispatch_event_emails_cron_secret` and `dispatch_event_emails_anon_key`. A missing one logs a warning and skips the tick, which `message_alerts_health().stale` shows after 30 minutes.
- **Deploy-time check:** the migration ends by raising if `anon` or `authenticated` can execute any `message_alert*` function (except `note_clarity_visit` for `authenticated`) or touch the four tables.
- **Tests:** `scripts/test-p1810-message-alerts.sql` (one rolled-back transaction, injected clock): `scripts/selfhosted/run-test-sql.sh < scripts/test-p1810-message-alerts.sql`.

### Call requests and call emails (P1946, migration `20261228172710_p1946_request_a_call.sql`)

- **`chat_messages.call_request`** (default false): the newest request of its author in that one-to-one chat; the other person sees a Call button. One per author and chat (`chat_messages_one_call_request`). Written only by **`request_chat_call(conversation, line, client_id)`** (authenticated): an ordinary message "Can you call me? <line>" (line up to 200 characters), one in 7 days per person and chat, only in a `dm` with no agent. The mark stays on a deleted row, so deleting does not reset the 7 days. `edit_chat_message` keeps the fixed words of a marked message.
- **`chat_call_request_state(conversation)`** (authenticated, reads only): `offered`, `last_id`, `next_at`, what rings the caller with the app closed (`phone`, `browsers`, `browsers_not_ios`), `emailed` (a call email with the last request in it went out to the other person, made within 2 hours of the request; a normal alert is not counted, and false never says why).
- **`message_alert_settings`** gains `missed_call_enabled` (default false), `missed_call_since`, `missed_call_daily_ceiling` 20 (NULL makes the claim raise). **`message_alert_emails.cadence`** gains `missed_call` and `call_request`, which share `missed_call_enabled` and `missed_call_daily_ceiling` and do not count towards P1810's `daily_ceiling`.
- **`message_alert_calls`** (`PK call_id`, no client access): every missed one-to-one call once decided: the email it is in, or `dropped_reason`.
- **The rule** is `_message_alert_call_refusal(call, now)`, asked at the claim and again at hand-over. `message_alert_claim_missed_calls(now, only_emails)` (service role) runs in the alert job before the normal claims: calls 5 minutes to an hour old, one email per chat an hour. It takes the caller's unread messages of that chat with it as ordinary `message_alert_items`, so they are not mailed again; a failed or cancelled email gives them back. A call whose caller asked for a call back afterwards, with that email handed over, is dropped (`asked since`). A person whose message emails are paused (P1810) gets the call without the messages. Age and "opened the chat" count from when it stopped ringing (`LEAST(ended_at, ring_until)`), not from a late sweep.
- **`chat_call_request_links`** (migrations `*_p1946_call_request_sign_in.sql`, `*_p1946_call_link_asker_photo.sql`, RLS on, server role only through its functions): the hashed sign-in ticket behind the request email's button, one per email, 7 days, used once. `chat_call_request_link_add(email, hash)` files it while that email is being sent; `chat_call_request_link_read(hash)` answers `ok`, `used`, `expired`, `gone` or `restricted` and spends nothing; `chat_call_request_link_spend(hash)` uses it up and returns whom to sign in, or NULL.
- **The request's email goes out at once:** while `missed_call_enabled` is on, `request_chat_call` calls `_message_alerts_post(10)` (no client access; the 5-minute tick uses the same function with 0), and `send-message-alerts` waits those 10 seconds before it looks. Without the vault secrets it only warns, and the request stands either way.
- **The request's email:** `message_alert_claim_requests(now, only_emails)` (service role) runs after the missed calls: a request 5 seconds to 2 hours old that no alert has listed yet, one email per request (`message_alert_emails.request_id`, unique). `_message_alert_request_refusal(request)` is asked at the claim and at hand-over (opened, called or wrote back since, muted, archived, blocked, message emails off or paused, no address, deleted). While the asker rings that person, and until that call is decided, the request waits, so the missed-call email can take it along. It takes that chat's unread messages along like a missed-call email does (`_message_alert_take_unread`). A cancelled or failed one is not made again; the request goes back to the normal alert.
- **Operating the switch** (service role): `SELECT * FROM public.message_alerts_set_missed_calls(true);` stamps the start, so no earlier call is mailed; `(false)` stops it, also for emails already claimed. Deploy `send-message-alerts` first.
- **Tests:** `scripts/test-p1946-request-a-call.sh` (rolled back; `--with-migration` before it is applied).

### Studio recordings of calls (P1799, migrations `20261208162235`, `20261208164038`, `20261209075822`, `20261209082412`, `20261209093802`, `20261209140339`, `20261211095311`, `20261211100000`, `20261212155622`, `20261212165000`, `20261212173000`)

A recorded group or event call always keeps its line in the chat (`_chat_call_write_line`, `20261212173000`), also when it ended before the minute sweep saw anyone: the downloads hang on that line. Each person's browser records itself; the video goes to a private GCS bucket (never Supabase Storage), signed by the `call-recording` edge function. The tables hold who recorded what and when; the bytes are only in the bucket.

- **Tables (RLS on; SELECT only, through `_call_recording_visible`: present while it recorded, not deleted, purged, expired or discarded):**
  - `call_recordings`: one row per start. `conversation_id` (FK `chat_conversations`, `SET NULL`), `call_id` (no foreign key since review round 3: it keeps the call's id after the ended call row is swept at 35 days, so the call line still finds a recording kept 90 days; indexed), `started_by`/`stopped_by` (FK `profiles`, `SET NULL`), `started_at`, `stopped_at`, `expires_at` (stop + 90 days; set together with `stopped_at` by a CHECK), `deleted_at`, `purged_at`, `combine_state` (`recording`, `waiting`, `running`, `done`, `failed`, `discarded`), `combine_run` (the running job's credential: not granted to `authenticated`, whose SELECT is column by column), `combine_attempts`, `combine_reruns` (re-runs for late devices, at most 3), `combined_at`, `combined_upto`, `combined_first_frame_at` (the combined file's first frame in server time, for P1807), `outputs` (jsonb: kind, object, bytes and, for a track, user_id, device_id, label).
  - `call_recording_devices`: PK `(recording_id, user_id, device_id)`. `label`, `container` (`webm`/`mp4`), `joined_at`, `reported` (the finish report's spans), `reported_at`, `verify_checked_at`, `finished_at` (set only once every reported segment is listed in the bucket). At most 3 per person per recording (`call_recording_join` answers `too_many_devices`).
  - `call_recording_spans`: PK `(recording_id, user_id, device_id, track, span)`, `track` `av` or `audio`, `started_server`, `segments` (at most 400 a span and 1000 a track per device, checked by `call_recording_report_finish`).
  - `call_recording_people`: PK `(recording_id, user_id)`, `first_seen_at`, `on_phone`. Everyone in the call while it recorded, phones included: the read and download right.
  - `call_recording_erasures` (RLS on, no policy: server only): PK `(recording_id, user_id)`, `erased_at`, `files_deleted_at`. A deleted account whose files are owed a deletion; `user_id` has no foreign key. The trigger `trg_p1799_erase_recordings_of` (BEFORE DELETE on `profiles`, so every way an account goes) writes it, takes the combined video and that person's tracks off `outputs`, and sends the recording back to `waiting` (a running combine is marked `combine_rebuild` and its result thrown away); a recording nobody else recorded gets `deleted_at`. The tick deletes the files (`call_recording_erasures_due`, `call_recording_erasure_done`, service role only), again 8 days later, and no combine starts before the first deletion.
- **Functions (SECURITY DEFINER, `search_path = ''`):** client: `recording_server_now` (the server clock the devices sample, spec P1799 §9), `get_call_recording_live`, `call_recording_start`, `call_recording_join`, `call_recording_span_start`, `call_recording_present`, `call_recording_stop`, `call_recording_delete` (starter only), `call_recording_report_finish`, `get_call_recordings` (the call line's list, without object paths; the download signer resolves an index), `call_recording_upload_check` (the signer's caller-scoped check). Service role only: `call_recording_tick`, `call_recording_devices_to_verify`, `call_recording_device_checked`, `call_recordings_due_combine`, `call_recording_combine_claim`, `call_recording_combine_done`, `call_recordings_expired`, `call_recording_mark_purged`, `call_recording_purge`, `call_recording_stop_for_call`. Triggers on `chat_calls` (`trg_p1799_stop_recording_on_call_end`, `trg_p1799_stop_recording_on_call_delete`) stop a call's running recording when the call ends or its row goes. A partial unique index `call_recordings_one_running` allows one running recording per call.
- **Scheduled:** pg_cron `call_recording_tick` every minute; the SQL gate `_call_recording_has_work` makes pg_net call the edge function's `tick` only when there is something to verify, combine or expire. A device is re-checked against the bucket every 10 minutes for 24 hours after its report. Expiry (`call_recordings_expired`) takes recordings past `expires_at`, deleted ones, discarded ones a day after their stop, never-stopped ones 90 days after their start, and those whose chat is gone; it is two steps: mark purged (rows hidden, objects deleted), then the rows are purged 8 days later.
- **Edge function `call-recording`** (`supabase/functions/call-recording/`: `handler.ts` the modes, `model.ts` the request checks, `tick.ts` the minute's work, `gcs.ts` the bucket): `sign-upload` (caller's JWT; a create-only resumable session for one named segment, its size fixed), `sign-download` (caller's JWT; a six-hour signed GET of one output), `tick` (cron secret; verify, expire, start combines; `as_of` only off production), `combine-done` (the run id as credential). **Combine job** `services/recording-combine/` (Cloud Run job, TEST only so far): reads the segments through a read-only mount, places each span by its arrival times, writes `combined.mp4` and one track per device, and reports the first frame's server time.
- **Tests:** `src/tests/p1799-recording-migration.test.ts` (static), `e2e/integration/p1799-db-schema.spec.ts` (TEST), `supabase/functions/call-recording/handler.test.ts` (Deno).

## Row Level Security (RLS)

### Start every RLS audit with the live drift check (P1048)

```bash
python3 scripts/rls-drift-check.py     # read-only; exit 1 = drift, exit 2 = could not run
```

Run this **before** grepping migrations, and before trusting anything below. It queries
`pg_policies` on live prod and live test and compares both against the policy names this
repo's migrations create, reporting four directions in this order: `prod-only`,
`not-in-files`, `test-only`, `differs`. The first two gate the exit code.

**Why it comes first.** P1038's Decision 1 held that grepping migration files was the
primary and sufficient method for RLS audit. P1046 falsified that twice in one pass — once
via a migration the deploy manifest recorded as applied to prod but prod never reflected,
and once via a policy that existed in no migration at all. Neither the manifest nor a
migration file is evidence of live state, and no file-based method can see an object that
exists live and nowhere in the repo. Full account in the script's own module docstring and
in `features/done/` P1048; do not restate it here a third time.

**Reading the output.** `prod-only` and `not-in-files` are the security-relevant
directions and fail the run. `test-only` is usually expected (dev-support tooling).
`differs` is reported for review and never fails. Divergence that is genuinely expected
goes in `scripts/rls-drift-allowlist.txt` with a reason and a date — never to quiet a
finding you have not investigated. A red check is the check working.

**What it does not cover:** authoritative list is the `NOT_COVERED` constant in
`scripts/rls-drift-check.py`, which the check prints on every run — read it there rather
than trusting this paragraph, which has already drifted from it once. In summary: RLS
policies on `public` only (not GRANTs, role memberships, RPCs, or `SECURITY DEFINER`
bodies); the migrations leg is a membership test, not a replay, so a policy that *is* in
the files is not thereby confirmed current; and a policy renamed by `ALTER POLICY ...
RENAME` reads as absent from migrations. Green means those three queries agreed — it is
not a clean bill of health for prod.

`scripts/test-rls-drift-check.py` replays the pre-P1046 state offline and asserts the
checker catches all four policies and distinguishes both origins. Run it after any change
to the checker.

### Sharing reaches people (P1650)

Migrations `20261109100000` (the feature), `20261109110000` (skipped payload carries no identity), `20261109133000` (review fixes). Spec: `features/p1650_sharing_reaches_people.md`. Tests: `src/tests/integration/p1650-sharing-reaches-people.test.ts`.

- **New client functions (authenticated only):** `get_canvas_share_people()` (up to 8 people from the caller's own relationship scope, newest relationship first: letter sent or received, accepted agreement, witness, or last chat message; the same list for the admin; same display-safe columns as `search_profiles`), `list_attachable_canvases(p_conversation)` (rows `canvas_id, name, title`: the caller's own PUBLISHED canvases with a DIRECT audience entry for that chat; link-only and unpublished are excluded; `_chat_can_attach` is unchanged).
- **New internal (no client role):** `_canvas_event_in_window(datetime, duration_minutes)`, `_chat_post_letter_delivery(delivery)` (returns `posted`, `skipped` or `none`).
- **Event window (D2):** a NEW event addition must be upcoming, running (`now()` before start plus `duration_minutes`) or started within the last 7 days. `get_canvas_share_targets` and `share_canvas` use the one helper; an event already on the canvas still admits and can be re-shared (`_canvas_event_admits` is untouched). `get_canvas_audience` event entries carry `datetime`. This reverses P1515's "events of any age" for new additions.
- **`search_profiles`:** matches the start of the whole name, of the handle, or of any word of the name, read off the unsplit name at every position after a space, hyphen, apostrophe (straight or curly) or period, so `o'brien` and `jean-luc` match. Literal (`starts_with`). Whole-name and handle prefixes rank first. Scope, admin branch, 3-character minimum, rate limit and the 8-row cap are unchanged.
- **Return types changed to jsonb** (callers read keys; a deployed client ignored the old value): `share_canvas` -> `{shared, skipped:[{kind, id, name}]}`; `seal_and_send_letter` -> `{sealed, skipped:[{delivery_id, name}]}`; `add_recipient_to_sealed_letter` -> `{delivery_id, skipped:[{delivery_id, name}]}`. `skipped` names only what the sender chose or typed (typed name, else typed email, else the picked person's profile name, else a plain label); it never carries a profile id or a server-resolved email, and is never stored.
- **Chat delivery:** the P1545 trigger `p1545_chat_post_letter` and `_chat_post_letter_on_delivery()` are DROPPED. `seal_and_send_letter` and `add_recipient_to_sealed_letter` post the card themselves after the letter is sealed, for one-to-one AND one-to-many letters, each post wrapped in `EXCEPTION WHEN OTHERS` (a warning, reported as skipped). Reader enrolment (`create_letter_delivery`, `create_letter_delivery_on_open`) never posts. `_chat_post_artifact` and `_chat_post_canvas_share` now return boolean (true = a message was written).
- **A share opens the 1:1:** `_chat_dm_for_share` (used only by a sender's own share or invitation) no longer needs a shared reason; blocks, an existing 1:1 and the 20-new-1:1s-a-day limit still apply. `start_dm`, `_chat_shared_reason` and contact codes are unchanged. Founder-accepted in the spec (2026-11-07).

### Function EXECUTE grants are a separate surface (P1065)

```bash
python3 scripts/function-grant-drift-check.py   # read-only; exit 1 = drift, exit 2 = could not run
```

The RLS check above covers **policies**. It reads nothing about who may EXECUTE a function,
and that is a distinct hole: P1063 found four RPCs executable by unauthenticated callers on
prod, each already carrying a lockdown in its own migration that had never taken effect.
Grepping for the lockdown is worse than useless — the ineffective revoke form and the
working one are textually near-identical, and the ineffective one raises no error.

This check reads `has_function_privilege()` on live prod and live test and diffs against
`scripts/anon-execute-allowlist.txt` (P1064). Two gating directions: `anon-unlisted` (an
anonymous caller can reach a function nobody has justified) and `grant-differs` (test
grants EXECUTE to a role prod does not). `grant-narrower-on-test`, `fn-env-only` and
`allowlist-stale` report only.

**A grant test has revoked and prod still holds is presumed an in-flight security fix
(P1102).** Fixes land on test first, so until the prod deploy every one of them looks like
test having *lost* a privilege — and the remedy that framing suggests, restoring prod's grant
on test, reverts the fix. A restore migration is also timestamped after the fix, so it undoes
it on every ordered apply, prod deploy included (P1093 → P1102, `docs/decisions.md`
2026-08-18). Never answer a `grant-narrower-on-test` finding with a migration that widens the
grant; find the fix and ship it, and treat any widening as a human decision.

`scripts/check-migration-grant-order.py` enforces the migration-text half at commit time
(pre-commit 14.97, reading the git index rather than the working tree, with a function's
identity taken as schema + name + canonicalised argument types): a staged migration that
GRANTs anon/authenticated/PUBLIC back what an
earlier migration revoked is refused unless it carries
`-- widens-revoked-grant: <revoking version> <reason>`, and one that REVOKEs what a
later-sorting migration grants back is refused outright (re-assert the revoke in a migration
ordered last). `--tree` lists every revoke-then-grant transition in the corpus and exits 0.
It cannot see a contradiction that only appears when a branch is merged (cherry-picks run no
pre-commit hook), and neither can the live drift check once both environments have replayed
the same wrong order — run `--tree` after shipping a branch whose migrations sort before ones
already on `main`; an `UNACKNOWLEDGED` line whose final state is `grant` is that hazard.

**It also answers the second half of the question.** A finding only exists in the
*conjunction* of a live anon grant and a guard that fails to refuse an anonymous caller —
either alone is not a vulnerability. So the check invokes each unlisted anon-executable
function on **test** with `SET LOCAL ROLE anon` inside a transaction that ends in
`ROLLBACK`, and reports which ones did not refuse. Those findings are `guard-permits-anon`
and are **report-only**: the probe passes NULL arguments and so under-reports, and letting
a heuristic carry the exit code would drag the reliable leg toward suppression. The probe
runs two controls first and declares itself blind rather than clean if either fails.

**Both revoke forms are required.** These functions typically carry a PUBLIC grant *and* a
role-direct grant. `REVOKE ... FROM anon` alone leaves PUBLIC; `REVOKE ... FROM PUBLIC`
alone leaves the role-direct grant. `has_function_privilege()` cannot tell them apart, so a
half-revoke leaves this check green and the hole open — see the `NOT_COVERED` constant the
script prints on every run, which is authoritative over this paragraph.

**This applies to functions you create correctly from scratch, not only to ones being locked
down after the fact** — which is the case nobody checks. Supabase's `ALTER DEFAULT PRIVILEGES`
on the `public` schema grants EXECUTE on every **newly created** function to `anon`,
`authenticated` and `service_role` role-directly, so a brand-new function written with
`REVOKE ALL … FROM PUBLIC` + `GRANT EXECUTE … TO authenticated` is still anon-executable the
moment its migration applies. P1236 hit this and it was the fifth instance here after P1063's
four. **Read the grant back from the live catalog after applying** — never from the migration
text — and put a known anon-executable function in the same query as a control, so a
uniformly-false result cannot be a blind probe.

`scripts/test-function-grant-drift-check.py` asserts each shape offline against synthetic
fixtures, including that the blindness controls fire. Run it after any change to the
checker. The known-open backlog lives in `.private/function-grant-baseline.json`
(gitignored — it names live unpatched functions); it is a backlog, not an allowlist.

### avatars storage bucket (P1418)

Public bucket, 2 MB, webp/jpeg/png. The first bucket the browser writes to: `authenticated` may INSERT, SELECT and DELETE only where `(storage.foldername(name))[1] = auth.uid()::text`. Every other bucket is service_role-write only. Tested in `e2e/integration/p1418-avatars-storage-rls.spec.ts`.

### profiles policies

| Policy | Who | What |
|--------|-----|------|
| Select | Anyone | RLS `using(true)` (all rows), BUT column grants restrict columns (see P877 below) |
| Insert | Authenticated | Create own profile only (`auth.uid() = id`) |
| Update | Authenticated | Update own profile only (`auth.uid() = id`) |
| Delete | — | No client DELETE (P1137: policy dropped, privilege revoked from anon/authenticated). Removal is server-side only: `erase_my_account()`, `migrate_live_profile()`, service_role |

**P877 — column-level PII gate (email, linkedin_url, reason):** RLS is row-level only; it does not gate columns. `anon`+`authenticated` have a column-scoped `GRANT SELECT` on the non-sensitive columns only — `email`/`linkedin_url`/`reason` are **not** directly selectable (or filterable in a WHERE) by either role (returns `42501`). Read/write them via the `SECURITY DEFINER` accessors instead:
- `get_profile_by_id(uuid)` / `get_profile_by_slug(text)` — display fields always; `email` → owner only; `linkedin_url`/`reason` → verified+pledged (public-by-design) or owner
- `get_featured_profiles(int)` — verified+pledged list for the public wall (no email)
- `get_pledgers_page(p_limit int, p_offset int)` — one paginated page of that same verified+pledged
  list plus the total, for `/pledgers` (no email). Same row shape, eligibility filter and ordering as
  `get_featured_profiles`; `p_limit` is clamped server-side to 1..100 so a client cannot re-create the
  unbounded fetch P1229 removed.
- `get_my_profile_by_email(text)` — own row by email (`/live` migration); rejects other emails
- `lookup_party_by_email(text)` — resolve an invitee to a party (no email out); authenticated only
- `email_exists(text)` — login email check (boolean only). The login form goes through the per-IP-limited `check-login-email` edge function (P1511); the direct anon/authenticated grant is revoked in a follow-up migration, after the frontend has been live 24 hours (already revoked on TEST)
- `upsert_my_profile(jsonb)` — own-row write (forces `id = auth.uid()`); needed because `.upsert()` reads `EXCLUDED.email` which requires the revoked SELECT privilege
- `_own_is_test_account()` — the caller's own `is_test_account`, for the "Users can update own profile" rule (P1896). A rule on a table must never read that same table directly: it works until any SELECT rule on the table contains a sub-select, then every write fails with 42P17. Put the look-up in a SECURITY DEFINER function.
- `migrate_live_profile(jsonb)` — the `/live` migration's write (P1137): in one transaction, removes the caller's legacy row (a profile owned by an anonymous auth user whose email matches the caller's confirmed email case-insensitively; refused if ambiguous or if the owner is a regular account), creates the caller's row insert-only and fills it via `upsert_my_profile`, and carries `is_test_account`. Takes no flag argument; authenticated only
- `admin_list_users()` — every non-test profile with `email`, `linkedin_url` and `auth.users.last_sign_in_at`, for `/admin/users` (P1381). Admin-only via `assert_admin()`.

**Admin-only RPCs (P1381) — the pattern for every founder/admin surface.** The repo is public, so the gate can never be a client check. It is `profiles.is_admin`, which clients can neither read (not in any column GRANT) nor write (pinned by `guard_profile_trust_columns` for anon/authenticated). `unique_admin` (P878) allows **one** `is_admin = true` row; granting a second admin means relaxing that index deliberately. Every admin-only function must:
1. be `SECURITY DEFINER`, `SET search_path = ''`, and call `PERFORM public.assert_admin();` as its **first statement** (RAISEs `42501` unless `is_admin` for `auth.uid()`; NULL uid = not admin);
2. `RETURNS TABLE` with an explicit column list, never `SETOF profiles` / `auth.users`;
3. `REVOKE EXECUTE ... FROM PUBLIC` **and `FROM anon` by name**, then `GRANT ... TO authenticated`;
4. ship an integration test in `src/tests/integration/` asserting anon and a signed-in non-admin get `42501` (template: `p1381-admin-list-users.test.ts`).
The page renders `NotFoundPage` on any RPC error. That conceals **content only**: the route and RPC name are in the public source and bundle, so never treat route obscurity as a security property. `assert_admin()` itself is not client-executable. Return the auth email (`auth.users.email`), never `profiles.email` (client-written via `upsert_my_profile`). Admin pages also stop Mixpanel session recording (`analytics.stopSessionRecording()` on mount, plus the `/admin` clause in `index.html`).

A **new** profiles column is not readable by anon/authenticated until added to the column GRANT in `20260602160000_p877_profiles_pii_column_grants.sql` (intentional default-deny). See decisions.md 2026-06-04 [technical].

### witnesses policies

| Policy | Who | What |
|--------|-----|------|
| Select | Anyone | Read all witnesses (public) |
| Insert | `authenticated` | `WITH CHECK (auth.uid() = profile_id)` — **binds ownership** |
| Update | — | **No policy exists** (implicit deny) |
| Delete | — | **No policy exists** (implicit deny) |

**Corrected 2026-08-11 (P1038).** This table previously documented the insert policy as intentionally open ("any authenticated user can add a witness to any profile") and described UPDATE/DELETE policies scoped to "own witness records." Neither was true: `20260404120000_security_backlog_rls.sql` replaced the open insert policy with an ownership-binding one, and no UPDATE or DELETE policy has ever existed for this table. The stale entry was load-bearing — P1038's spec cited it as its canonical example of an intentionally-open table, and reasoned from it. Verified against the live migration and live `pg_policies`, not from this file's prior prose.

### INSERT ownership-binding audit (P1038, 2026-08-11)

Every table with a `UUID REFERENCES profiles(id)` / `auth.users(id)` column was checked for one
specific question: **does the INSERT policy's `WITH CHECK` bind the row's own owner column to
`auth.uid()`?** Read the scope limits below before treating any row as a safety statement.

**The buckets are not a partition — a table can appear in two.** `witnesses`, `badge_points` and
`point_position_history` are BOUND (their INSERT does bind the owner column) *and* NO COMPARISON
BASIS (no UPDATE/DELETE policy exists to compare against). Both facts are worth recording: the
first says the write path is guarded, the second says this audit had no second signal to check it
against.

| Status | Tables |
|---|---|
| **BOUND** — INSERT binds the owner column | `stories`, `chat_alert_mutes` (P1815), `points` (P1032), `clarity_sessions` (P1038), `events`, `event_rsvps`, `event_sub_rooms`, `event_practice_rooms`, `clarity_docs`, `doc_stories`, `clarity_agreements`, `clarity_letters`, `letter_deliveries`, `letter_point_responses`, `story_verifications`, `membership`, `story_explain_backs`, `point_positions`, `point_position_history`, `clarity_live_invites`, `witnesses`, `badge_points` |
| **NO OWNER COLUMN — NOT EXAMINED** — a client-reachable INSERT policy exists, but the table has no FK to `profiles`/`auth.users`, so this audit's question was never asked of it. **This is not a safety statement.** (Split from NOT APPLICABLE by P1045, from live catalogs on both environments, 2026-10-14.) | `clarity_demo_rounds`, `clarity_ideas`, `clarity_live_turns`, `clarity_verifications`, `story_versions`, `terms_acceptances`, `session_consents`, `ml_training_sessions` (its INSERT checks nothing; kept on purpose, see [decisions.md](../decisions.md) 2026-10-14 P1045) |
| **NOT APPLICABLE** — no client-reachable INSERT (no INSERT policy, `WITH CHECK (false)`, or `TO service_role` only) | `organization`, `ai_rate_limits`, `email_send_log`, `email_kind_stops` (P1815), `email_stop_tickets` (P1815), `letter_response_pending`, `letter_story_snapshots`, `letter_predictions`, `story_point_history`, `session_transcripts`, `transcription_jobs`, `user_voice_profiles`, `search_rate_limits`, `clarity_chat_messages`, `clarity_feed_ideas`, `clarity_idea_comments`, `clarity_idea_votes` |
| **NO COMPARISON BASIS** — owner column bound at INSERT but no UPDATE/DELETE policy to compare against | `witnesses`, `point_position_history`, `badge_points` |
| **GAP FOUND** | `clarity_sessions` — fixed (P1038). `story_points` — fixed independently (P1034, `20260811140000`). |

> **The comparison basis in this table was itself unsound, and P1047 proved it.** Every row
> above answers one question — *does INSERT bind the owner column?* — using the table's own
> UPDATE policy as the reference implementation. That assumes the UPDATE policy is correct.
> On `clarity_sessions` it was not: its predicate led with a branch true for ~94% of rows, so
> the OR short-circuited before any `auth.uid()` comparison. A table can therefore read as
> **BOUND** here while its UPDATE side is wide open. Re-auditing this class means reading
> *both* commands' live predicates, not comparing one against the other.
>
> P1047 also established that a policy predicate is the wrong lever when a caller
> legitimately writes some columns of a row it does not own — ownership binds at the
> **privilege** layer (revoke table-level UPDATE, re-grant the non-ownership columns), which
> no permissive OR can defeat. `clarity_sessions` now carries that shape plus a BEFORE UPDATE
> trigger; see [decisions.md](../decisions.md) 2026-08-12 [technical]. Note the trigger only
> works for a column with a single meaning — one open case remains, tracked in P1053.

**Multi-actor tables** carry both a creator column and a beneficiary/target column. Only the
creating party can be bound at INSERT time; the other party has not acted yet. `badge_points` is
the clearest case — a certifier awards a badge to someone else, so `user_id != auth.uid()` is
correct and binding it would break the flow. `event_sub_rooms` and `clarity_sessions` bind only
their creator column, deliberately.

**Tables also written by a `SECURITY DEFINER` function** (queried from live prod `pg_proc`, not
grepped): `clarity_agreements`, `clarity_letters`, `clarity_live_invites`, `clarity_sessions`,
`event_sub_rooms`, `letter_deliveries`, `letter_point_responses`, `letter_predictions`,
`letter_story_snapshots`, `point_position_history`, `point_positions`, `profiles`,
`search_rate_limits`, `story_explain_backs`, `story_point_history`, `story_verifications`,
`story_versions`, `transcription_jobs`.

Definer-rights functions run with the owner's privileges and **do not evaluate these INSERT
policies at all**. For every table on that list, a BOUND status describes the direct-client write
path only. Three edge functions additionally write with the service-role key, bypassing RLS the
same way. Whether those paths re-validate ownership in application code was not audited — tracked
in P1045.

**Permissive-OR check:** run against both environments. Only `ml_training_sessions` returns more
than one permissive INSERT policy, identically on prod and test (so not drift) — both check
nothing, and one reaches anonymous callers. It has no owner column, hence the NO OWNER COLUMN
status above. P1138 later dropped the anonymous policy. As of 2026-10-14 only the
`TO authenticated` one remains, kept on purpose ([decisions.md](../decisions.md) 2026-10-14, P1045).

**What this audit does NOT establish** — read this before citing the table above:

- It asked about **INSERT only**. UPDATE-side ownership is a separate question and at least one
  open gap exists there (P1047).
- It asked about **RLS policies only**. Rows written by a `SECURITY DEFINER` function or by an
  edge function using the service-role key never evaluate these policies at all.
- **Tables with no owner column carry their own status, NO OWNER COLUMN — NOT EXAMINED**, which
  is not the same as "safe." The writes those tables accept from callers who are not signed in
  were inventoried separately (P1045, [decisions.md](../decisions.md) 2026-10-14).
- A `DEFAULT auth.uid()` on the owner column does **not** count as binding: a default only fires
  when the client omits the column, and a forged insert supplies it explicitly.

**Method note (P1046).** Classification used live `pg_policies` on both environments, not
migration files. Files and `deploy-manifest.json` were both proven unreliable during this work —
see [decisions.md](../decisions.md) 2026-08-11 [technical]. Start any re-audit with a three-way
diff (live prod vs live test vs files). That tooling now exists — `scripts/rls-drift-check.py`,
documented in § "Start every RLS audit with the live drift check" at the top of this section.

### P117 table policies

See [architecture.md § RLS Policies](architecture.md#rls-policies) for the full matrix covering stories, points, positions, verifications, and related tables.

### stories visibility policy (P424)

The `stories` SELECT policy enforces three branches based on the `visibility` column (type `story_visibility` enum: `'public'`, `'shared'`, `'private'`):

```sql
CREATE POLICY "Stories readable by visibility"
  ON stories FOR SELECT USING (
    visibility = 'public'
    OR author_id = auth.uid()
    OR (
      visibility = 'shared'
      AND auth.uid() IS NOT NULL
      AND EXISTS (
        SELECT 1 FROM event_rsvps reader_rsvp
        WHERE reader_rsvp.profile_id = auth.uid()
          AND EXISTS (
            SELECT 1 FROM event_rsvps author_rsvp
            WHERE author_rsvp.event_id = reader_rsvp.event_id
              AND author_rsvp.profile_id = stories.author_id
            UNION ALL
            SELECT 1 FROM events hosted
            WHERE hosted.id = reader_rsvp.event_id
              AND hosted.host_id = stories.author_id
          )
      )
    )
  );
```

**`shared` access logic:** A reader can see a `shared` story if both the reader and the author attended (or hosted) the same event. The UNION ALL handles the case where the author is the event host — hosts may not have an `event_rsvps` row.

**Column default:** `visibility` column defaults to `'private'` (changed from `'public'` in P424 migration `20260224120000_p424_visibility_model.sql`).

**Client-side gate rule:** Remove any `if (story.visibility !== 'public') continue` guards once RLS is the enforcement layer. `getStory()` returning null = unauthorized — no need to distinguish "not found" from "forbidden" (enumeration prevention). Any consumer filtering by `visibility` in application code is a bug.

**Feed vs. contextual queries:** `getStoriesFeed()` has an explicit `.eq('visibility','public')` filter — shared stories are intentionally excluded from global discovery. `getStoriesForPoints()` trusts RLS — shared stories surface in point context for co-registrants.

---

## Guests' held accounts (P1809)

`profiles.email` may be NULL, for held accounts only (trigger `zz_p1809_email_required`); code that mails people must skip a NULL
email. Every table with row security outside `_held_tables()` carries the restrictive policy `p1809_no_held_accounts`; a new table
needs it too. Rules and lists: [authentication.md](authentication.md#held-accounts-meeting-guests-p1809).

## Reports: Remove and Restrict (P1763)

Migrations `20261204015718_p1763_report_remove.sql` and `20261204015720_p1763_report_restrict.sql`. The admin decides a report with `admin_decide_report(id, status)`; that calls the steps below. Only the admin may call them (`assert_admin()`).

- **Remove** (`admin_remove_item(kind, id)`): the item's words become "Removed by ClarityPledge" for everyone, its author included. The original goes into `report_removals`, which only the admin's functions read. Copies the database can still link to the item are hidden too: story versions, sent letters (`report_removed_letter_copies`) and forwards and quoted threads (`report_removed_forwards`). A copy whose link is gone is not found (decision 2026-12-04). Twelve months after the last Remove decision, `reports_daily` seals every copy with the notice and keeps a stub row (`original` holds only `expired`, `doc`, `at`, `ref`, no words), so the guards still hold; it leaves `admin_list_removed` and Undo on it does nothing.
- **Undo** (`admin_restore_item`, or reopening the report): puts the original back, including text added to the item while it was removed. It is refused while another decided report still asks for the removal.
- **Restrict** (`admin_restrict_person`): one row in `account_restrictions`. A trigger, `_restrict_guard`, on every table a person can write words to refuses a new or changed word, and making something visible. It allows reading, export, hiding things and deleting the account. `am_i_restricted()` answers only about the caller. An admin cannot be restricted.
- **When the author deletes** a removed item, or their account, the kept original is deleted with it.
- **Lists**: `admin_list_removed()` and `admin_list_restricted()`, 500 rows each.
- **Two spellings of the notice (P1944)**: until 2026-12-27 it read "Removed by Clarity Pledge", and saved rows keep what they have. `_report_heal_forward_base`, `_report_heal_letter_base` and `_report_new_copy` compare saved text with the notice to restore the original, so each must recognise both spellings.
- **Tests**: `e2e/integration/p1763-report-decisions.spec.ts` (TEST database), `e2e/p1763-report-screens.spec.ts` (screens). `scripts/test-p1944-brand-marker.sh`: content removed under the old notice comes back on Undo.

## Data Layer (api.ts)

Location: [src/app/data/api.ts](../../src/app/data/api.ts)

All Supabase interactions go through this file.

### Key Functions

| Function | Purpose |
|----------|---------|
| `createProfile()` | Sends magic link only. Does NOT write to database. |
| `getProfile(id)` | Fetch profile by UUID |
| `getProfileBySlug(slug)` | Fetch profile by URL slug |
| `updateProfile()` | Update profile data |
| `getWitnesses(profileId)` | Fetch witnesses for a profile |
| `addWitness()` | Add endorsement to a profile |

### Critical Pattern: Separate Fetching

Always fetch profiles and witnesses separately:

```typescript
// Good - separate queries
const profile = await getProfileBySlug(slug);
const witnesses = await getWitnesses(profile.id);

// Bad - nested select (unreliable with Supabase PostgREST)
const { data } = await supabase
  .from('profiles')
  .select('*, witnesses(*)');  // Don't do this
```

---

## Type Definitions

Location: [src/app/types/index.ts](../../src/app/types/index.ts)

### Profile

```typescript
interface Profile {
  id: string;           // UUID from auth.users
  slug: string;         // URL-friendly identifier (used in routes)
  name: string;
  email: string;
  role?: string;
  linkedinUrl?: string;
  reason?: string;
  signedAt: string;
  isVerified: boolean;
  witnesses: Witness[];
  reciprocations: number;
  avatarColor?: string;
}
```

### Witness

```typescript
interface Witness {
  id: string;
  name: string;
  linkedinUrl?: string;
  timestamp: string;
  isVerified: boolean;
}
```

### Database ↔ Frontend Mapping

Database uses snake_case, frontend uses camelCase. The `mapProfileFromDb()` function handles conversion:

| Database | Frontend |
|----------|----------|
| `linkedin_url` | `linkedinUrl` |
| `created_at` | `signedAt` |
| `avatar_color` | `avatarColor` |
| `is_verified` | `isVerified` |

---

## Slug Generation

Slugs are URL-friendly identifiers generated from names:
- `John Doe` → `john-doe`
- Must be unique in the database

### Conflict Resolution

The `generateSlug()` function in api.ts creates slugs. Conflict handling happens in AuthCallbackPage.tsx:

1. Try `john-doe`
2. If taken, try `john-doe-2`, `john-doe-3`
3. After 3 retries, fall back to timestamp: `john-doe-1733270400000`

### Client-Side Trade-off

The slug conflict resolution runs in the browser, not in a database function. This is deliberate:

**Why not server-side:**
- Supabase doesn't support custom server functions without Edge Functions
- Edge Functions add deployment complexity for a simple operation

**Safety guarantees:**
- Retry loop (up to 3 attempts) ensures eventual success
- Timestamp fallback guarantees uniqueness
- Worst case: user gets `john-doe-1733270400000` instead of `john-doe-2`

**Risk accepted:**
- If browser closes mid-transaction, user can re-verify via magic link
- No data corruption possible (profile just won't exist)

---

## Plans and limits (P1822)

- `user_plans`: one row per paying person (owner may read). Written only by `_plan_apply_subscription` (service role: the `stripe-webhook` function and its daily reconcile), always to the state Stripe reports now. The person comes only from `metadata.profile_id` that `stripe-checkout` writes; a Payment Link's `client_reference_id` alone is never trusted.
- `plan_unmatched`: checkouts that could not be placed, reported, never applied. `plan_settings.enforce`: the emergency off for every limit (default on). `plan_exempt`: the only exception list, rows added by hand per environment.
- `plan_usage` (per person per UTC month: `meeting_seconds`, the hours limit; `transcription_seconds`, stored and refusing nothing since P1892), `plan_room_minutes` (the last clock minute a transcription room without a call counted) and `plan_call_grace` (a third person's 5 minutes in a Free host's call). Mirror replies are counted from `mirror_jobs`.
- **Meeting hours (P1892):** 5 hours a month Free, 30 Premium, the host's only (`_plan_call_host`). The sweep adds a call's elapsed time once, however many people, while two different people are connected or its transcription stored a line of text since the last look (`_plan_count_call`); a transcription without a running call adds each clock minute in which a line was stored, once per chat or event (`_plan_transcribe_heard`, called by `record_transcribe_slice`). Silence adds nothing. An event counts from its scheduled start or the host's own join, at the latest 45 minutes after the call began, so moving the event's time does not stop the count; a Free event call's 45 minutes follow the same bound. Asked only where something starts: `chat_call_issue_pass`, `chat_call_ring`, `enter_transcribe_room`, `create_transcribe_room`, `_transcribe_roll_room`. A running call is never ended or refused for it, and after a call the same chat may start again until that call's deadline. `chat_call_share_exempt` lifts this limit, `plan_exempt` lifts all.
- **A call's end** is `_chat_call_end_target(call)`: 180 minutes or the event's schedule, a limited host's 45 minutes (from the scheduled start when that is later; calls begun before `plan_settings.free_length_from` keep 90), and a restarted call's kept deadline.
- `scripts/test-p1892-meeting-hours.sh` runs all of this on the real functions in a transaction that is rolled back.
- Limits live in `_plan_limits()`; every check asks `_plan_limited(uid)`. Client reads: `my_plan()`, `chat_call_plan_state(conversation)`.

## ClarityPledge Support (P1555)

- `support_chats` (one per member, CASCADE with the profile) and `support_messages` (`role` member, agent or sent; an answer's `reply_to_id` is a plain uuid, not a foreign key, so the e2e purge has no cycle; one answer per question). The owner reads their own rows; nobody writes from a client. Both carry P1809's `p1809_no_held_accounts`.
- `support_settings` (one row: `visibility` off, testers or everyone; `ai_enabled`; both start off) and `support_testers`: service role only, changed by hand. `_support_visible(uid)` decides; a shared demo account never sees Support. Clients ask `support_my_access()`.
- `support_spend` (reservation per answer) and `support_sends` (one row per "Ask the team" send, idempotent on the client id): limits in `_support_limits()`; owner set to NULL when the account goes.
- `support_reads`: who on the team opened whose chat (`admin_support_chat` writes it before returning anything); kept 12 months by the daily `support_daily` cron job. `admin_support_chats()` lists chats without message text.
- The edge function `support-agent` is the only writer, through `_support_begin`, `_support_finish`, `_support_fail`, `_support_send_begin` and `_support_send_finish` (service role).

## Translations of what people write (P1945)

- `content_translations`: machine translations of **public** stories and points, used for 30 days so the next reader costs nothing (older rows go when the next one is saved, no timer). `body` NULL means the text already is in that language. `keep_content_translation` stores one only while the row is public and its text still has the hash that was translated; triggers on `stories` and `points` remove them when the text changes or the row is deleted. Letters, chat, private stories and agreements are never stored here: their translation stays on the reader's device.
- `translation_usage`: characters sent to the translation service per person (or salted address hash: signed out, or a guest outside a meeting) and UTC day, 35 days (older rows go when the next text is sent, no timer). `take_translation_allowance` checks and adds in one step: 10,000 a text, 20,000 a day per person, 10,000 per signed-out address, 20,000 for all signed-out readers together, 1.9 million a month for everyone (the free tier ends at 2 million). A negative number gives back.
- No client reaches either table or function. The edge function `translate-content` is the only caller: it takes the name of a row, never a text, and reads the row with the reader's own token. Behaviour on TEST: `e2e/integration/p1945-translate-content.spec.ts`.

## No Database Trigger

**Important:** There is NO database trigger for profile creation.

The old `handle_new_user()` trigger was removed (2025-12-04) because it created profiles with NULL slugs. Profile creation now happens ONLY in AuthCallbackPage.tsx after email verification.

This means:
- You cannot rely on a trigger to create profiles
- Profile creation is explicit and controlled
- Slug is always set correctly

---

## Common Queries

### Profile by slug (for routes)

```typescript
import { getProfileBySlug } from '@/app/data/api';

// Routes use slug: /p/john-doe
const profile = await getProfileBySlug('john-doe');
```

### Profile by UUID (when you have the ID)

```typescript
import { getProfile } from '@/app/data/api';

const profile = await getProfile(userId);
```

### Witnesses for a profile

```typescript
import { getWitnesses } from '@/app/data/api';

const witnesses = await getWitnesses(profile.id);
```

---

## Profile Deletion — FK-aware pre-flight required

Deleting a profile is not a one-call cascade. `profiles.id REFERENCES auth.users(id) ON DELETE CASCADE` only deletes the `profiles` row itself. Children of `profiles` have their own ON DELETE clauses, and **most are NO ACTION or RESTRICT** — they will block the delete with an FK violation if any row exists.

Before any code path deletes a profile (`auth.users` DELETE, admin tool, GDPR erasure flow, test-data cleanup), classify the profile children:

**BLOCKING** (NO ACTION / RESTRICT — non-zero row count blocks the delete):

| Table | Column | Clause | Source |
|---|---|---|---|
| `clarity_sessions` | `creator_profile_id` | NO ACTION | `20260204_stories_points_calibration.sql:152` |
| `clarity_sessions` | `joiner_profile_id` | NO ACTION | `20260204_stories_points_calibration.sql:153` |
| `clarity_sessions` | `target_listener_id` | NO ACTION | `20260414100001_p703_letter_sourced_live.sql:24` |
| `clarity_letters` | `sender_id` | NO ACTION | `20260403224331_p581_clarity_letters.sql:18` |
| `letter_deliveries` | `receiver_profile_id` | NO ACTION | `20260403224331_p581_clarity_letters.sql:36` |
| `clarity_docs` | `owner_id` | NO ACTION | `20260326100454_p551_clarity_docs.sql:15` |
| `clarity_agreements` | `creator_profile_id` | RESTRICT | `20260224150000_p422_clarity_agreements.sql:12` |
| `clarity_agreements` | `partner_profile_id` | RESTRICT | `20260224150000_p422_clarity_agreements.sql:13` |
| `email_send_log` | `profile_id` | NO ACTION | `20260314123817_add_email_send_log.sql:8` |
| `story_verifications` | `speaker_id` | NO ACTION | `20260204_stories_points_calibration.sql:121` |
| `story_verifications` | `listener_id` | NO ACTION | `20260204_stories_points_calibration.sql:122` |

CASCADE/SET NULL children (e.g., `event_rsvps.profile_id`, `event_practice_rooms.creator_id`, `event_sub_rooms.initiator_id`/`target_id`, `stories.author_id`, `point_ratings.user_id`, `point_user_status.user_id`, `badge_points.user_id`, `witnesses.profile_id`; SET NULL since P520: `points.first_validator_id`, `events.host_id`, `badge_points.verified_by`, plus the older `clarity_agreements.terminated_by`) handle themselves and do not block.

**Self-serve erasure (P520):** `erase_my_account()` — `SECURITY DEFINER`, `EXECUTE` granted to `authenticated` only, **no target parameter** (acts on `auth.uid()`) — is the one sanctioned path that walks this whole table in one transaction and then deletes the `auth.users` row itself. Its header (`supabase/migrations/20260901213000_p520_erase_my_account.sql`) is the authoritative erase-vs-anonymise table; when a new profile FK lands, add the table to that function or the erasure raises for the next user who has a row there — `e2e/integration/p520-account-deletion.spec.ts` is the canary. The three P520 FK rewrites were added `NOT VALID` because the test project already held orphaned `points.first_validator_id` values (the prior constraint was not enforcing); `ON DELETE` actions still apply.

Hardening (`20260902090000_p520_erasure_hardening.sql`): every INSERT policy that gated only on `auth.uid() IS NOT NULL` (`terms_acceptances`, `session_consents`, `clarity_demo_rounds`, `clarity_ideas`, `clarity_live_turns`, `clarity_verifications`) now also requires the caller's `profiles` row to exist — a stale access JWT (≤1 h after erasure; refresh tokens die with `auth.users`) can read but not write. Shared sessions of an erased user are set to `status = 'cancelled'`, a state nothing else writes; `patch_live_state`, the `clarity_sessions_creator_update` policy and the three live INSERT policies refuse it. `public.erased_subjects(user_id, erased_at, same_name_sessions)` records each erasure (ids only; service_role read); `same_name_sessions` lists sessions whose counterparty shared the leaver's display name, where the name-only rows were deliberately left in place.

P1245 (`20261014090000_p1245_verifications_client_write_revoke.sql`): `clarity_verifications` (legacy clarity-chat paraphrases; its only client page was removed in P803 and no client code writes or reads it) is now read-only to client roles — `anon`/`authenticated` hold `SELECT` only and the table carries no INSERT/UPDATE/DELETE policy. Its only writers are `erase_my_account()` (SECURITY DEFINER) and `service_role`. This closes the P520 residual that the table lacked the cancelled-session clause. Schema drift worth knowing: prod carries a nullable `session_id` column (`20251221`) and no `on_verification_created` trigger; the test project has the trigger and no `session_id` column.

Hardening round 2 (`20260903090000_p520_erasure_hardening_2.sql`): `erase_my_account()` and `_p520_scrub_live_state()` run with `SET search_path = ''` and fully schema-qualified references — the RPC deletes from `auth.users`, so it is the strongest privilege bridge in the API schema and must not be shadowable. Two GoTrue tables do **not** cascade from `auth.users` and are now deleted explicitly inside the RPC: `auth.refresh_tokens` (its `user_id` is a `varchar` with no FK; rows are otherwise reached only via `refresh_tokens_session_id_fkey`) and `auth.flow_state` (PKCE, no FK). The three P520 FK rewrites are no longer `NOT VALID`: the legacy orphans that blocked validation are copied into `public.p520_legacy_fk_orphans(table_name, column_name, row_id, orphan_value)` (service_role only), the column is nulled, and `points_first_validator_id_fkey`, `events_host_id_fkey` and `badge_points_verified_by_fkey` are `VALIDATE`d — so the paragraph above's "added NOT VALID" is the historical reason, not the current state. The migration also asserts at deploy time that exactly one `erase_my_account` overload exists, that it is owned by the migration role, and that neither `anon` nor `PUBLIC` holds `EXECUTE`.

**Pre-flight pattern (re-derive each run — snapshot drifts):**
```bash
grep -nE "REFERENCES (public\.)?(profiles|auth\.users)" supabase/migrations/*.sql
```
For each match, read the `CREATE TABLE` block (not just the line) to attribute the column to the correct table — multi-table migrations make line-grep misleading. Then classify by the ON DELETE clause and probe row counts for each candidate via REST `?<col>=eq.<uid>&select=id` with `Prefer: count=exact`.

If any BLOCKING row exists: deletion requires either explicit DELETE/NULL of those rows first under approval, or rejecting the operation. See `.claude/commands/slava/maintain/clean-test-users.md` for the canonical workflow.

---

## Database Extensions

| Extension | Environments | Used by |
|-----------|--------------|---------|
| `pg_net` | prod + test | `tx_jobs_enqueue()` only |
| `supabase_vault` | prod + test | endpoint + shared secret for the above |

**`pg_net`** lets the database make outbound HTTP calls. Exactly one function uses it:
`tx_jobs_enqueue()`, an `AFTER INSERT` trigger on `transcription_jobs` that POSTs the new job id to
the `enqueue-transcription` edge function.

*Reachability (verified 2026-08-13):* the `net` schema is **not** exposed by PostgREST — the API
serves `public` and `graphql_public` only, and a request naming another schema is refused with
`PGRST106`. So `net.*` is not callable from the API even though the extension ships its functions
with Postgres's default `EXECUTE` to `PUBLIC`. That default is deliberately left as the vendor set
it: revoking it closes nothing reachable, and deviating from an extension's shipped grants without
cause is its own maintenance risk. The only `public` function that reaches `pg_net` builds its URL
from Vault rather than from any caller-supplied value, and is not anon-executable.

**`supabase_vault`** holds two per-environment secrets that `tx_jobs_enqueue()` reads at call time:
`transcription_webhook_secret` (must equal the `enqueue-transcription` function's `WEBHOOK_SECRET`)
and `transcription_webhook_url` (that environment's endpoint). Keeping both in Vault is what lets a
single migration run unchanged in prod and test with no project ref in this repo, and makes rotation
a Vault update rather than a code change.

> **Seeding a fresh environment.** Both Vault entries must exist or the trigger logs a warning and
> skips the enqueue — deliberately, because raising inside an `AFTER INSERT` trigger would roll back
> the caller's insert and turn a misconfigured webhook into lost job rows. Creation SQL is in the
> header of `supabase/migrations/20260813120000_p1064_tx_jobs_enqueue_from_vault.sql`.

*History (P1064):* `pg_net` was installed on prod and absent from test, and `tx_jobs_enqueue()`
existed on prod while appearing in no migration file — it was created out-of-band, with its endpoint
and secret as literals in the function body. Both are now declared in that migration. This is the
same failure mode as the **P417 caveat** below: what a database actually contains, and what the
migration history says it contains, are separate facts that have to be checked separately.

---

## Schema Files

| File | Purpose |
|------|---------|
| [supabase/schema.sql](../../supabase/schema.sql) | Base schema (profiles, witnesses) |
| [supabase/migrations/20260204_stories_points_calibration.sql](../../supabase/migrations/20260204_stories_points_calibration.sql) | P117: Stories, Points, Calibration tables + triggers |
| [supabase/migrations/20261201181407_p1725_listening_game.sql](../../supabase/migrations/20261201181407_p1725_listening_game.sql) (+ `20261201194028`, `20261201195226`, `20261201200936`, `20261201202652`, `20261201204158`, `20261202040544`, `20261202042608`, `20261202043022`, `20261202055528`, `20261202060207`, `20261202062100`, `20261202072744`, `20261202080849`) | P1725: Listening Game inside event calls (`call_listening_rounds`, `call_listening_checks`, `call_listening_sealed_ratings` RPC-only with `round_id NOT NULL`, pair-only `call_listening_declines`; monotonic `state_version`, `speaker_slider`/`listener_slider`/`verified_10_at`; RLS honoring `chat_my_access().since`; canonical `lg_*` SECURITY DEFINER RPCs with history-cutoff anti-oracle + advisory -> `chat_calls FOR SHARE NOWAIT` -> `rounds FOR UPDATE` lock order + confirmed `chat_call_seen.gone_at` departure + live-visibility `lg_get_round_topic_preview` + universal sealed-row purge; lifecycle triggers on `chat_calls`, `chat_call_seen`, `event_room_members`, `chat_messages`) |
| [supabase/migrations/20261216055408_p1857_one_tap_rounds.sql](../../supabase/migrations/20261216055408_p1857_one_tap_rounds.sql) | P1857: one-tap rounds, signatures unchanged. `lg_start_round` takes a NULL `p_speaker_rating` (nobody has answered yet) and asks only the asker's opt-in, through the new `_lg_assert_chat_pair_may_meet` (membership, block, switch); `_lg_assert_chat_pair` adds both opt-ins and still guards accepting, rating and the sliders. `lg_submit_rating` takes either person first, once: the first number goes to `call_listening_sealed_ratings` and the reply and published row say only `speaker_answered`/`listener_answered`; the second answer reveals both in one transaction. `lg_end_round` lets either person end at any time; before the reveal that cancels and deletes the hidden numbers. (+ `20261216153000`: `lg_accept_round` checks a block again in every kind of call) |
| [supabase/migrations/20261218161000_p1857_public_points_in_rounds.sql](../../supabase/migrations/20261218161000_p1857_public_points_in_rounds.sql) | P1857 D76: `lg_start_round` accepts a current public point that is not shared in the chat; the asker's own position is still required. A private point still has to be in the chat or on a canvas both can open |
| [supabase/migrations/20261206124531_p1778_round_badges_and_history.sql](../../supabase/migrations/20261206124531_p1778_round_badges_and_history.sql) (+ `20261207134524`, `20261207141004`, `20261207144427`) | P1778: a listening round at 10/10 awards a badge point (`badge_points.round_id`, `session_id` nullable, `badge_points_one_source` CHECK: exactly one of the two); `lg_get_my_round_history` (Session History rows); `lg_get_round_badge(p_round_id)` returns `{earned, count, reason, point_id}` to the round's two players only, `reason` (`no_position`, `disagrees`, `already_earned`, `none`) and `point_id` (Listener only) after 10/10 only; `call_listening_rounds.badge_agreed_at` (set when the Listener's agree at 10/10 earned the badge; clients re-read on change); trigger `trg_p1778_award_on_agree` on `point_positions` (agree saved by the round's Listener on its understanding point while the round is active at 10/10 earns it; locks the round first; a failure is caught and logged, never blocks the save); partial index `call_listening_rounds_listener_active`; internal `_lg_can_read_point(point, uid)` (the points read policies written out) gates both award triggers and the `none` reason, so a position on a point the Listener cannot read earns nothing |
**Migration workflow:** Create a `.sql` file in `supabase/migrations/` with a unique timestamp name, then run:
```bash
./scripts/migrate.sh
```
**Which TEST server (P1591):** plain `./scripts/migrate.sh` (and `--env test|local`) applies to the **active TEST server only**. The active server is the flip state of the main checkout's `.env.test.local`, read by `python3 scripts/selfhosted/flip-test-env.py active` (wrapped by `scripts/lib/active-test.sh`, `active_test_target`). `selfhosted` hands over to `scripts/selfhosted/migrate.sh` (hosted TEST is not contacted); `hosted` runs the hosted path below. A missing file or unknown state is an error before any network call, never a fallback to hosted. `--env hosted-test` reaches the hosted TEST project explicitly; `--env selfhosted` is unchanged. `--only` is refused while self-hosted is active (use `--env hosted-test --only ...`). `scripts/supabase-readonly-sql.py --env test` follows the same resolver (self-hosted: read-only psql over IAP ssh; `--env hosted-test` for the Management API path). `scripts/check-test-drift.sh` lists prod migrations missing from the active TEST ledger; `git-ops.sh ship`, `push-docs` and `ship-to-prod` print it as a non-blocking warning. `scripts/check-hosted-test-readers.sh` (pre-commit) stops new files from reading the hosted TEST ref or its variables. Canary: `scripts/test-p1591-active-test.sh`.

Primary path: `supabase db push`. Automatic fallback: Supabase Management API (used when the CLI fails due to branch divergence from main). The fallback reads the PAT from the macOS keychain and applies unapplied migrations directly.

**Prod gates (P887, after the P886 auth outage):** `./scripts/migrate.sh --env prod` enumerates every pending migration upfront and refuses without explicit ack (interactive `y/N`, or `--yes` for non-interactive runs). A pending migration carrying `-- requires-frontend: <commit-sha>` hard-blocks the apply — `--yes` does not bypass — until that commit is an ancestor of `origin/main` (fail-safe: malformed marker or git failure also blocks). After any successful prod run the script auto-runs `node scripts/prod-smoke-test.mjs` and exits non-zero on failure. **Authoring rule:** a new migration containing client-breaking shapes (REVOKE from `anon`/`authenticated`, `DROP POLICY`, `DROP COLUMN`, column type change, `DROP FUNCTION`, or REVOKE from `PUBLIC` in a file that does not itself create a function — P1473) must carry `-- requires-frontend: <sha>` or `-- client-safe: <reason>` — enforced by pre-commit via `scripts/check-migration-client-safety.sh`. Regression canaries: `src/tests/p887-reproduce.test.ts`, `scripts/test-p1473-migration-client-safety.sh` (real-migration controls + corpus census).

**RLS scoping rule (P1039, after the P1035 unscoped-service-role-bypass incident; hardened P1041):** a new or modified migration's `CREATE POLICY` for a non-SELECT command (`INSERT`/`UPDATE`/`DELETE`/`ALL`, or `FOR` omitted) whose `USING`/`WITH CHECK` clause is a literal `true` or a role-identity function (`current_setting('role')`, `auth.role()`, `auth.jwt() ->> 'role'`) must carry an explicit, non-`PUBLIC` `TO <role>` clause — omitting it, or including `PUBLIC` in the role list, silently defaults to every role including unauthenticated. `ALTER POLICY ... TO PUBLIC` (widening an existing policy) is also flagged. Public SELECT policies are never flagged (normal, common pattern). Exempt with `-- intentionally-public: <reason>` when the policy is deliberately open to all roles. Enforced by pre-commit via `scripts/check-rls-scope.py` against a tokenizer that blanks single/double-quoted content, `/* */` comments, and `$$...$$` dollar-quoting before matching (P1041 fixed false negatives where a policy's own quoted name, or an apostrophe in an unmodeled construct elsewhere in the file, defeated detection). Regression canaries: `src/tests/p1039-reproduce.test.ts`, `src/tests/p1041-reproduce.test.ts`.

**P417 caveat — migration history ≠ schema truth:** The Supabase Management API can return HTTP 200 with a JSON error body (`{"message":...,"code":...}`) when SQL fails. Before P417 fix, this caused `apply_via_api()` to record a migration as applied even when the schema change never executed. Fixed in `scripts/migrate.sh` — `_check_api_success()` now validates the response body, not just HTTP status. If you suspect silent drift, verify the column/index actually exists:
```bash
curl -s "https://<project-ref>.supabase.co/rest/v1/<table>?select=<column>&limit=1" \
  -H "apikey: <anon-key>" -H "Authorization: Bearer <anon-key>"
# Error 42703 = column missing despite migration showing "applied"
```

**Rule:** a full 14-digit version generated from the current UTC time, per [.claude/rules/database.md](../../.claude/rules/database.md) (Migration Naming). All migration SQL must be idempotent (`CREATE OR REPLACE`, `IF NOT EXISTS`, `ON CONFLICT DO NOTHING`).

**`RETURNS TABLE` column name gotcha — `position` is reserved.** When writing a `RETURNS TABLE (...)` signature in a PostgreSQL function, `position` is a reserved keyword and causes a parse error if used as a column name. Use an alias: e.g., `response_position TEXT` instead of `position TEXT`. The alias must then be referenced consistently in the `SELECT` clause (`SELECT lpr.position::TEXT AS response_position`). Confirmed in P768 migration `20260420120000_p768_get_letter_point_responses_by_token.sql`.
