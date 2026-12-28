/**
 * @file sd-guard-completeness.test.ts
 * @description Generalized P952-class canary. For every SECURITY DEFINER
 * function defined across supabase/migrations/, the most recent migration
 * that (re)defines it must still contain every guard clause that any earlier
 * version of the function ever had — RAISE EXCEPTION messages and
 * security-critical token patterns (p878_relationship_scope).
 *
 * Motivation: P952 (20260618120000) recreated seal_and_send_letter from a
 * pre-P914 base, silently dropping the relationship-scope gate P914 had added
 * to block an email-harvesting oracle (receiver_profile_id is caller-supplied
 * and the function is SECURITY DEFINER). No test caught the regression. P975
 * restored the gate. This canary prevents the same "CREATE-OR-REPLACE-from-an-
 * old-base drops a guard" class of regression for ALL SECURITY DEFINER functions
 * simultaneously, without hardcoding names.
 *
 * Guard extraction heuristics (per function body):
 *   1. RAISE EXCEPTION 'message' — the message string (with SQL '' unescaped to ')
 *      must persist in the latest definition. Any change to wording is a deliberate
 *      security decision that must be acknowledged via KNOWN_INTENTIONAL_REMOVALS.
 *   2. Token 'p878_relationship_scope' — the scope-check call must persist in any
 *      function that ever used it.
 *   3. CRITICAL_PREDICATES (P980) — function-scoped WHERE-whitelist / JOIN-scope /
 *      RETURN-gate substrings (whitespace-normalized) that must persist if any
 *      version had them. These are the RLS-equivalent guards that heuristics 1–2 are
 *      blind to (no RAISE, reuse local vars present post-drop). Pending-but-detected
 *      drops live in KNOWN_PENDING_FIXES (burned down as each restoration fix lands).
 *
 * Algorithm: iterate CREATE [OR REPLACE] FUNCTION occurrences (both forms — a
 * DROP FUNCTION; CREATE FUNCTION rewrite, e.g. P964, reads as a bare CREATE and an
 * OR-REPLACE-only scan would miss the dropped guard). Not SECURITY DEFINER
 * occurrences (avoids false matches in SQL comments). Within 800 chars of the
 * function header, require SECURITY DEFINER to appear before AS $$.
 *
 * To prove this canary fires (epistemic gate 7): set TEST_MIGRATIONS_DIR to a copy
 * of supabase/migrations/ with a regression applied, then run:
 *   TEST_MIGRATIONS_DIR=/tmp/mig-regressed npx vitest run sd-guard-completeness
 *
 * Mirrors p975-letter-scope-gate.test.ts but iterates over every SECURITY DEFINER
 * function instead of hardcoding one.
 */

import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const MIGRATIONS_DIR =
  process.env.TEST_MIGRATIONS_DIR ??
  join(__dirname, '..', '..', 'supabase', 'migrations');

/**
 * Security-critical call-site tokens (beyond RAISE EXCEPTION). If any earlier
 * version of a SECURITY DEFINER function contained one of these, the latest must too.
 */
const CRITICAL_TOKENS: ReadonlyArray<string> = ['p878_relationship_scope'];

/**
 * Known intentional guard removals — guards that were deliberately dropped because
 * the security mechanism changed (not because the guard was forgotten). Each entry
 * MUST include a comment explaining why the removal is safe.
 *
 * Key format: "<functionName>:<unescapedMessage>" for RAISE EXCEPTION guards,
 *             "<functionName>:token:<tokenString>" for token guards.
 */
const KNOWN_INTENTIONAL_REMOVALS = new Set<string>([
  // P1908 (20261227084600_p1908_people_choose_rooms.sql): a second form of the function, with the host's switch as a fifth
  // argument, next to the first one, which is untouched. The new form PERFORMs the first as its first statement, so both
  // refusals still answer. This guard goes by name, not by arguments. Pinned by src/tests/p1908-open-keeps-refusals.test.ts.
  'chat_call_breakout_open:calls: breakout rooms need Premium',
  'chat_call_breakout_open:breakout: rooms are already open',
  // P1865 (20261223162415_p1865_host_call_controls.sql): the whole of chat_call_check_join's old body moved, unchanged, into
  // _chat_call_check_access (tracked by this test from now on), which chat_call_check_join PERFORMs as its first statement
  // and chat_call_offered / _chat_call_may call directly. Not a removal. Pinned by src/tests/p1865-access-rule-moved.test.ts.
  'chat_call_check_join:chat: calls are not available',
  // P1927 (20261225170353_p1927_waiting_list_every_limited_event.sql): the answer checks MOVED, not removed. Registering and
  // joining the waiting list must refuse the same answers, so both RPCs now call one helper: register_for_hike and
  // join_waiting_list call _hike_answers_check, register_with_meeting_answers and join_waiting_list call
  // _meeting_answers_check. Each message is in its helper exactly once. This guard tracks only SECURITY DEFINER functions and
  // _hike_answers_check is IMMUTABLE, so src/tests/p1927-moved-answer-checks.test.ts pins every message in its helper and
  // every caller's call to it.
  'register_for_hike:choose when you will do the introduction',
  'register_for_hike:choose how you are coming',
  'register_for_hike:unknown way to help',
  'register_for_hike:transport lead is for people who need a ride',
  'register_for_hike:free seats must be a whole number from 0 to 20',
  'register_for_hike:say in a few words how you would like to help (up to 280 characters)',
  'register_with_meeting_answers:add your LinkedIn profile',
  'register_with_meeting_answers:enter a LinkedIn profile link (linkedin.com/in/...)',
  'register_with_meeting_answers:choose how often you lead high-stakes meetings',
  'register_with_meeting_answers:choose at least one meeting you lead, or add your own',
  // P1927 /finish review (20261225191138_p1927_review_fixes.sql): the old six-argument join_event_waitlist is now a wrapper
  // that keeps only its sign-in and mastermind-only checks and hands the answers to join_waiting_list, which raises both
  // messages for the sales mastermind. Moved, not removed. This test only compares a function's later definitions with its
  // earlier ones, so the messages in join_waiting_list are pinned by src/tests/p1927-moved-answer-checks.test.ts.
  'join_event_waitlist:accepting transcription is a condition of this event',
  'join_event_waitlist:choose where you will prepare',
  // P1858 (20261216062359_p1858_high_stakes_questions_own_meetings.sql), founder 2026-12-16: the form asks about high-stakes
  // meetings with no limit of three. Both refusals stay, reworded, with the same 22023 code and hints; answers to the earlier
  // question still need one to three meetings (_meeting_answers_fit). Pinned by e2e/p1858-meeting-registration-form.spec.ts.
  'register_with_meeting_answers:choose how often you host meetings',
  'register_with_meeting_answers:choose one to three meetings you lead',
  // P1857 (*_p1857_one_tap_rounds.sql), founder decision D8: either person may end a round at any time. A product rule,
  // not an access guard: only the pair or the host can end, and ending before the reveal deletes the hidden numbers.
  // Pinned by src/tests/integration/p1857-one-tap-rounds.test.ts ("either person can end it at every point").
  'lg_end_round:listening_game: submit your 0 to 10 rating before ending',
  // P1763 review round 9 (20261205161032_p1763_expired_out_of_list.sql), 2026-12-05: round 8's refusal on an
  // expired removal blocked reopening a newer report; Undo on it is now a no-op and it leaves the admin's Undo list.
  // The item stays removed (its row and the edit guards remain); assert_admin still gates the function.
  'admin_restore_item:removed for good: the original was deleted after 12 months',
  // P1762 (20261204091301_p1762_list_clears_password.sql): the sign-in system gives every new account a
  // random password hash, so "has no password" refused every demo account. Listing now wipes the password
  // instead; the admin and other-sign-in-method refusals remain.
  '_demo_list_guard:p1762: a demo account has no password and no other sign-in method',
  // P1725 UAT redesign (20261202040544_p1725_listening_game_redesign.sql), founder 2026-12-02:
  // rounds always start as Speaker (p_starter_role parameter removed so two SPEAKER cards cannot occur).
  // All auth, opt-in, call-presence, topic-visibility, and rating-range guards remain enforced.
  'lg_start_round:listening_game: invalid role',
  // P1725 review hardening (20261202060207_p1725_p952_guard_strings.sql), 2026-12-02:
  // restored original canonical wording from 20261201181407 / 20261202040544 after temporary rewording in 20261202055528.
  'lg_start_round:listening_game: choose at most one topic (point or story)',
  'lg_decline_round:listening_game: decline reason required (1 to 200 characters)',
  // P1529 (20261111180000_p1529_owner_without_canvas_always_allowed.sql), founder 2026-11-11 (decision (b), "the host is never blocked"):
  // a person without a canvas can be the Clarity Canvas owner of a business idea at any canvas count, so the host's role swap always works.
  // A product rule, not an access guard: the registration guard (unregistered people are never seated) is a different function and stays.
  // Pinned by e2e/integration/p1529-db-schema.spec.ts ("seat anyway").
  '_event_round_seats_owner_has_canvas:a Clarity Canvas owner needs a canvas shared with this event',

  // P1529 (20261110153500_p1529_extend_round_after_time_up.sql), founder 2026-11-10: the host may give a round more
  // time after its clock has run out, while the round is still open. A product rule, not an access guard: host-only
  // (42501), the round's own event, an ended round is still refused ('this round is over', 22023), and past the
  // part's 3600 s maximum the extension is refused (54000). Pinned by e2e/integration/p1337-event-rounds-db.spec.ts.
  'host_extend_round:time is up for this round',

  // P1576 (20261027120600_p1576_mirror_voice_and_waveform.sql), founder 2026-10-27: voice notes are
  // allowed in the owner's Mirror chat. A product rule, not an access guard: posting still goes through
  // _chat_assert_can_post (a non-owner gets 42501), private @mirror asks still cannot carry audio
  // (chat_messages_audio_shape requires context_conversation_id IS NULL), and the agent answers only a
  // finished transcript. Pinned by e2e/integration/p1576-chat-voice-notes.spec.ts.
  'chat_voice_check_post:chat: voice notes are not available in this chat',
  'chat_commit_voice_note:chat: voice notes are not available in this chat',
  'chat_voice_reserve_upload:chat: voice notes are not available in this chat',

  // P1546 (20261022160000_p1546_threads_everywhere.sql), founder 2026-10-22: threads in every chat.
  // A product rule, not an access guard: the thread root must still be a live root of THIS
  // conversation the caller can read ('chat: thread not available'), and posting still goes through
  // _chat_assert_can_post. Readers are bounded by the per-conversation RLS, so a 1:1 thread reply is
  // the two people's and a mirror thread reply its owner's. Pinned by e2e/integration/p1546-threads-everywhere.spec.ts.
  'send_chat_message:chat: threads are for channels',

  // P1321 L1 (20261008230000_p1321_letter_delivery_public_only.sql): the existence guard was
  // NARROWED, not dropped. The lookup now also requires status = 'sealed' AND
  // mode = 'one-to-many' and raises 'Letter not accessible' — the same message
  // create_letter_delivery_on_open uses — so a missing letter and a private one are
  // indistinguishable to the caller. Pinned by e2e/integration/p1321-letter-delivery-guard.spec.ts.
  'create_letter_delivery:Letter not found',

  // P1347 (20261001220000_p1347_signed_in_votes.sql), founder 2026-10-01: "it should be only
  // possible to vote for people". rate_topic now requires auth.uid() and keeps one row per
  // (topic, user), so writes are bounded by accounts, not by a script minting device tokens.
  // The global new-rater cap existed only for the retired anonymous path (P1278 ruling).
  'rate_topic:rate limit',

  // P1114 (20260918120000_p1114_opt_in_before_rating.sql), founder 2026-09-18: the room
  // answer is written on the tap and the rating attaches in a second call, so a null rating
  // is now a valid input. This was a product rule ("answer only with a number"), not an
  // access guard: ownership (auth.uid() = profile_id) and the room freeze boundary are
  // unchanged in the new body. The rating is still asked before the answered step, which
  // the client derives from server state.
  'set_room_opt_in:a comprehension rating is required to answer',

  // P699 (20260413110000_p699_inbox_items_no_param.sql) changed get_inbox_items API:
  // removed the p_user_id parameter and replaced it with auth.uid() directly. The
  // IS DISTINCT FROM auth.uid() ownership check and its RAISE EXCEPTION became
  // structurally unnecessary — callers can no longer supply a user_id, so
  // impersonation via this RPC is impossible regardless of the guard.
  "get_inbox_items:Unauthorized: cannot query another user's inbox",

  // P1212 (20260904170000_p1212_enforce_agent_slug_namespace.sql) renamed the reserved
  // agent URL namespace from "machine-" to "agent-". Two RAISE messages disappear; neither
  // is a dropped guard.
  //
  // 1. upsert_my_profile. The machine- refusal was not removed, it was WIDENED: the two
  //    separate ifs became one condition testing BOTH predicates, under a single message
  //    naming both prefixes. "machine-" is still refused — asserted by name in
  //    e2e/integration/p1104-agent-accounts-migration.spec.ts, which passes the full
  //    original reserved-slug table (plain, underscore, full-stop, uppercase, Cyrillic
  //    homoglyph, bare word, three combining-mark forms) through both the RPC and the
  //    direct-UPDATE path, and adds the same table for "agent-". This canary matches on the
  //    message string, so a rewording reads to it as a removal.
  "upsert_my_profile:profile slug may not use the reserved \"machine-\" prefix",

  // 2. create_or_reuse_agent_account. This one IS a real removal, and it is the point of
  //    the change: the positive assertion moved from REQUIRING "machine-" to REQUIRING
  //    "agent-". Requiring both is impossible, and requiring the retired one would freeze
  //    the rename. Nothing is unguarded — an agent account still cannot be created outside
  //    a reserved namespace, and the retired namespace is explicitly asserted to no longer
  //    satisfy the requirement (same spec file, "an agent account may no longer be created
  //    in the RETIRED machine- namespace").
  "create_or_reuse_agent_account:an agent account slug must carry the reserved \"machine-\" prefix; got %",

  // P1536 Design v6 (20261030080000_p1536_v6_engine.sql). The v6 functions are NEW OVERLOADS of the earlier P1536 names
  // (canvas_draft_publish(uuid, integer), canvas_draft_discard(uuid, integer), _canvas_draft_run_complete with ten
  // arguments); this canary matches by name, so the retired forms read as removals. None is a dropped guard:
  //
  // 1-4. A state refusal is now RETURNED as {status:'refused', code} with nothing written (spec section 2, transition table),
  //    not raised, so the request keeps the expire step's writes and the client gets the current revision. The checks are
  //    all still there, one for one: 'a draft run is active' -> busy (publish and discard, S1.2), 'this draft is closed'
  //    -> stale_view, 'nothing to publish' -> draft_empty (S1.18). Pinned by src/tests/integration/p1536-v6-engine.test.ts
  //    (S1.2, S1.18) and by the refusalCodes fact in src/tests/p1536-v6-engine-migration.test.ts. The earlier forms stay
  //    in force on the earlier overloads, which the v6 file restates, each with ONE added guard that refuses a v6 draft
  //    and with all of its existing checks kept.
  'canvas_draft_discard:a draft run is active',
  'canvas_draft_publish:a draft run is active',
  'canvas_draft_publish:this draft is closed',
  'canvas_draft_publish:nothing to publish',

  // 5. _canvas_draft_run_complete: 'decided' is retired. v6 no longer writes canvas_drafts.decided or .tensions (spec section 6,
  //    first S1 row; D13 drops "What I decided on my own"), so there is no p_decided to validate.
  '_canvas_draft_run_complete:canvas draft: decided must be an array of at most 60',

  // 6-7. _canvas_draft_run_complete: the rule "a named point must be a point of the base version" becomes "a named point
  //    must be a point of THIS draft" (v6: the draft starts as its base and a run edits it in place, spec section 2). The
  //    guard is kept, in its v6 wording: 'canvas draft: point is not a point of this draft' (raised; ghost-id test in the v6
  //    integration suite), and 'a point is named twice' is kept verbatim. 'no base version to take a point from' is not
  //    applicable: a first canvas has no base but still has a draft, and naming any point in an empty draft raises the new
  //    message.
  '_canvas_draft_run_complete:canvas draft: point is not on the base version',
  '_canvas_draft_run_complete:canvas draft: no base version to take a point from',
]);

/**
 * Collapse all whitespace to single spaces so a guard predicate matches across
 * reformatting (newlines, indentation) between migration versions.
 */
function normalizeSql(s: string): string {
  return s.replace(/\s+/g, ' ').trim();
}

/**
 * Function-scoped structural guards (beyond RAISE messages and CRITICAL_TOKENS):
 * RLS-equivalent WHERE-whitelists, JOIN-scopes, and RETURN-gate predicates that
 * have NO distinctive RAISE message and reuse local variable names present in the
 * post-drop body — so the RAISE/token heuristics are structurally blind to them.
 *
 * Rule: if ANY version of `fn` contained `needle` (whitespace-normalized), the
 * latest definition must too — else it is a P952-class silent scope drop.
 *
 * Each entry was added because a real regression slipped past the RAISE/token
 * canary (see the referenced P-number). Needles are matched as normalized
 * substrings, so keep them short and structurally distinctive.
 */
interface CriticalPredicate {
  fn: string;
  needle: string;
  note: string;
}
const CRITICAL_PREDICATES: ReadonlyArray<CriticalPredicate> = [
  {
    fn: 'seal_and_send_letter',
    needle: "'videoUrl', COALESCE(s.video_url, '')",
    note: 'P1141: the sealed-letter snapshot carries the story video reference. The ' +
      'imageUrl key next to it has already been dropped TWICE by a CREATE OR REPLACE from ' +
      'a stale base (P751 added it, P749/P757 dropped it, P819 restored it, P833 again). ' +
      'Without this predicate the same silent drop takes videoUrl with it and letters seal ' +
      'with no video at all — with no error and nothing to notice until a recipient reads one.',
  },
  {
    fn: 'seal_and_send_letter',
    needle: "'videoQuotes', COALESCE(s.video_quotes,",
    note: 'P1141: the quotes and their per-quote timecodes travel in the same snapshot as ' +
      'the video they point at. Dropped separately from videoUrl, a letter renders a player ' +
      'with no quotes under it — the half-broken state that reads as a bug rather than as an ' +
      'absent feature.',
  },
  {
    fn: 'seal_and_send_letter',
    needle: 'WHERE id = p_letter_id FOR UPDATE;',
    note: 'P1915: the seal holds its letter row from its first read, so the letter it checks is ' +
      'the letter it seals. A rebuild from an older base drops the lock with no error.',
  },
  {
    fn: 'seal_and_send_letter',
    needle: 'OR (v_source_owner_id = v_sender_id AND EXISTS (SELECT 1 FROM public.agent_accounts a WHERE a.profile_id = s.author_id))',
    note: 'P1915: a story is copied into a letter only when its sender may read it: a public ' +
      "one, their own, or a registered agent's story in their own doc. Dropped or widened, the " +
      'seal still succeeds and nothing reports it.',
  },
  {
    fn: 'get_letter_position_stories',
    needle: 'author_id IN (v_sender_id, v_receiver_id)',
    note: 'P977: two-participant author whitelist — without it, third-party-authored ' +
      'stories on a shared snapshot point leak to a letter participant (RLS bypassed).',
  },
  {
    fn: 'reveal_prediction_by_token',
    needle: 'letter_story_snapshots lss ON lss.story_id = sv.story_id',
    note: 'P978: per-listener sealed-bid delivery scope — without the snapshot join + ' +
      'listener_id match, any co-recipient rating unlocks the sender prediction reveal.',
  },
  {
    fn: 'update_delivery_status_by_token',
    needle: 'v_new_rank',
    note: 'P979: forward-only monotonic status guard — without the rank comparison a ' +
      'token holder can drive their delivery status backward.',
  },
  {
    // NEEDLE DELIBERATELY INCLUDES THE `IS NOT NULL` CONJUNCT. The shorter form
    // `v_row.joiner_profile_id IS DISTINCT FROM auth.uid()` is ALSO a substring of F2's guard
    // one block above, so it occurs twice in the function body — and this check is
    // `.includes()` over the whole body, not location-aware. With the short needle, deleting
    // F1's entire IF block leaves F2's occurrence behind and the canary stays GREEN. That was
    // the case as first committed, on the one guard in this file that has already regressed
    // this exact way (P1047 part 4). Caught by code review, not by the canary. Verified: the
    // long form occurs once, the short form twice.
    fn: 'claim_joiner_seat',
    needle: 'v_row.joiner_profile_id IS NOT NULL AND v_row.joiner_profile_id IS DISTINCT FROM auth.uid()',
    note: 'P1053 F1: a vacated seat still carries its participant. Without it, a stranger ' +
      'claims a room a signed-in joiner left and inherits their stored transcript while the ' +
      'departed participant loses access to their own. This is the P1047 part-4 shape, which ' +
      'regressed exactly this way — dropped during a CREATE OR REPLACE, unnoticed until the ' +
      'exploit was reproduced.',
  },
  {
    fn: 'claim_joiner_seat',
    needle: 'v_row.joiner_profile_id IS NOT DISTINCT FROM auth.uid()',
    note: 'P1053 F5: NULL-safe occupancy comparison. With plain `=`, a guest-held seat ' +
      '(joiner_profile_id IS NULL) makes the condition NULL for a signed-in caller, and ' +
      'plpgsql SKIPS an IF whose condition is NULL — the refusal guard silently becomes an ' +
      'allow, letting a stranger evict a live guest and become the participant. Reverting this ' +
      'one operator to `=` reopens it with no other visible change, which is why it is pinned.',
  },
  {
    // Needle spans the `OR` joining the two EXISTS. The bare table reference is also a
    // substring of the guest-reclaim arm's deliberate duplicate below, so it occurs twice —
    // same fragility as F1 above. The arm's copy uses `NOT EXISTS ... AND NOT EXISTS ...`,
    // so the `) OR EXISTS (` shape is unique to F2's own block.
    fn: 'claim_joiner_seat',
    needle:
      'EXISTS (SELECT 1 FROM public.session_transcripts t WHERE t.session_id = v_row.id) ' +
      'OR EXISTS (SELECT 1 FROM public.transcription_jobs j WHERE j.session_id = v_row.id)',
    note: 'P1053 F2: a recorded session is not joinable by a newcomer — the guard that closes ' +
      'the anon-release-then-signed-in-claim laundering path, which F1 cannot catch because a ' +
      'guest seat has joiner_profile_id IS NULL.',
  },
  {
    // The guest-reclaim arm's OWN copy of the recording check, pinned separately. It is
    // redundant with F2 by guard ORDER, which is exactly why it needs pinning rather than a
    // test: no e2e test can exercise it while F2 sits above and fires first, so its removal
    // is invisible to the suite. Reported by code review as a vacuous sub-assertion in the
    // "recorded rooms are refused" canary — F2 alone explains that refusal.
    fn: 'claim_joiner_seat',
    needle:
      'AND NOT EXISTS (SELECT 1 FROM public.session_transcripts t WHERE t.session_id = v_row.id) ' +
      'AND NOT EXISTS (SELECT 1 FROM public.transcription_jobs j WHERE j.session_id = v_row.id)',
    note: 'P1053: the guest-reclaim arm carries its own recording check so that moving F2 below ' +
      'the occupancy guard cannot silently widen the arm into "any code-holder may take a ' +
      'recorded guest room by name." Defense against a reorder, unreachable by any test.',
  },
  // P1269 (20260911090000) REMOVED the pinned predicate that used to sit here:
  //   'v_row.joiner_name IS NOT DISTINCT FROM btrim(p_joiner_name)'
  // It was P1053's NULL-safe guest NAME match, pinned so the operator could not revert to a
  // plain `=`. The removal is deliberate and is the entire point of P1269: joiner_name is
  // inside the anon SELECT allowlist and the event-room RPC publishes the code, so the name
  // was a credential anyone could read. Making that comparison NULL-safe hardened a check
  // that should not have existed. It is NOT re-pinned in a weaker form — the name is no
  // longer consulted anywhere in this function's authorization.
  //
  // The two predicates below are what replaced it, and they are pinned in its place so the
  // function cannot silently fall back to authorizing on something readable.
  {
    fn: 'claim_joiner_seat',
    needle: 'p_seat_secret = v_row.joiner_seat_secret',
    note: 'P1269: the seat capability comparison — the ONLY proof of guest seat ownership. ' +
      'Pinned with its two IS NOT NULL companions in mind: writing this as ' +
      '`IS NOT DISTINCT FROM` would make two NULLs EQUAL, so a caller sending no secret would ' +
      'match a seat holding no secret (every legacy seat, and every seat whose guest signed ' +
      'in) — a fail-open reachable by sending nothing at all. The surrounding ' +
      '`p_seat_secret IS NOT NULL AND v_row.joiner_seat_secret IS NOT NULL` is what makes the ' +
      'plain `=` correct here, which is the opposite of the F5 lesson one arm over and is why ' +
      'both shapes are pinned rather than one rule applied everywhere.',
  },
  {
    fn: 'claim_joiner_seat',
    needle: "v_presence < now() - interval '15 minutes'",
    note: 'P1269: the abandonment timer. Without it a guest who loses local storage could ' +
      'never re-enter their own room and the seat would be stranded for the life of the ' +
      'session — the cost the founder decision explicitly bounded. Removing it does not ' +
      'open the forgery, it strands seats, so no RAISE-message canary would notice; it is ' +
      'pinned for the same reason the guest-reclaim recording check above is.',
  },
  {
    fn: 'claim_joiner_seat',
    needle: 'auth.uid() IS DISTINCT FROM v_row.target_listener_id',
    note: 'P1053 F3: addressee binding. SECURITY DEFINER bypasses RLS, so the predicate the ' +
      'clarity_sessions UPDATE policy was enforcing on the old direct-UPDATE path has to be ' +
      're-derived by hand here. Without it a forwarded invite link lets anyone take a seat ' +
      'addressed to a named person.',
  },
];

/**
 * Known PENDING regressions — predicate drops this canary now DETECTS but whose
 * restoration fix has not yet landed. Distinct from KNOWN_INTENTIONAL_REMOVALS:
 * these are NOT safe; each references an open bug spec and MUST be removed by that
 * fix (which re-applies the dropped clause, turning the assertion green for real).
 * This lets the detection capability land (P980) ahead of the migration fixes
 * without leaving the suite red. Burn this list down to empty.
 *
 * Key format: "<functionName>:<needle>"
 */
const KNOWN_PENDING_FIXES = new Set<string>([
  // P977/P978/P979 restored by migration 20260630130000 — the predicate now lives
  // in each function's latest definition, so the entries were removed (the anti-rot
  // guard requires removal once the drop is gone). The structural-predicate test
  // below now asserts these stay present, so a future re-drop fails.
]);

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

type GuardKind = 'raise' | 'token';

interface GuardClause {
  kind: GuardKind;
  /** For 'raise': the RAISE EXCEPTION message (SQL '' unescaped to '). */
  value: string;
  /** Raw text as it appears in SQL (for body lookup). */
  rawValue: string;
  /** Migration file that first introduced this guard. */
  source: string;
}

interface FuncRecord {
  guards: GuardClause[];
  latestFile: string;
  latestBody: string;
  /** CRITICAL_PREDICATES needles this function carried in any version → first source file. */
  predicateHits: Map<string, string>;
}

// ---------------------------------------------------------------------------
// Parsing helpers
// ---------------------------------------------------------------------------

/**
 * Extract SECURITY DEFINER function bodies from migration SQL text.
 *
 * Strategy per CREATE OR REPLACE FUNCTION occurrence:
 *   1. In the next 800 chars (function signature area), check that SECURITY
 *      DEFINER appears before AS $$ (so it is part of the function's options,
 *      not a comment that happens to precede the next function definition).
 *   2. Extract body content between AS $$ and the following $$ terminator.
 *
 * Returns: Map of function name → body text.
 */
function extractFunctionBodies(content: string): Map<string, string> {
  const result = new Map<string, string>();

  // Match BOTH `CREATE OR REPLACE FUNCTION` and bare `CREATE FUNCTION` (the latter
  // is how a `DROP FUNCTION; CREATE FUNCTION` redefinition reads — e.g. P964 — which
  // an OR-REPLACE-only regex is blind to, hiding any guard dropped in that rewrite).
  const fnRe = /CREATE\s+(?:OR\s+REPLACE\s+)?FUNCTION\s+(?:public\.)?(\w+)\s*\(/gi;
  const sdRe = /\bSECURITY DEFINER\b/i;
  const asRe = /\bAS\s+\$\$/i;

  let fnMatch: RegExpExecArray | null;
  while ((fnMatch = fnRe.exec(content)) !== null) {
    const funcName = fnMatch[1];
    const sigWindow = content.slice(fnMatch.index, fnMatch.index + 800);

    const sdInSig = sdRe.exec(sigWindow);
    if (!sdInSig) continue;

    const asInSig = asRe.exec(sigWindow);
    if (!asInSig) continue;

    // SECURITY DEFINER must precede AS $$ — if it appears after, it is in
    // a different function and we should not associate this body with funcName.
    if (sdInSig.index > asInSig.index) continue;

    const bodyStart = fnMatch.index + asInSig.index + asInSig[0].length;
    const bodyEnd = content.indexOf('$$', bodyStart);
    if (bodyEnd === -1) continue;

    result.set(funcName, content.slice(bodyStart, bodyEnd));
  }

  return result;
}

/**
 * Extract guard clauses from a function body.
 *
 * Guards tracked:
 *   - RAISE EXCEPTION messages (SQL '' unescaped to ')
 *   - CRITICAL_TOKENS presence
 */
function extractGuards(body: string, sourceFile: string): GuardClause[] {
  const guards: GuardClause[] = [];

  // RAISE EXCEPTION 'message' — handles SQL-escaped '' and multi-line forms
  const raiseRe = /RAISE\s+EXCEPTION\s+'((?:[^']|'')*)'/gi;
  let m: RegExpExecArray | null;
  while ((m = raiseRe.exec(body)) !== null) {
    const rawValue = m[1]; // as in SQL ('' escaping intact)
    const value = rawValue.replace(/''/g, "'"); // unescape for readability / allowlist
    guards.push({ kind: 'raise', value, rawValue, source: sourceFile });
  }

  // Security-critical call-site tokens
  for (const token of CRITICAL_TOKENS) {
    if (body.includes(token)) {
      guards.push({ kind: 'token', value: token, rawValue: token, source: sourceFile });
    }
  }

  return guards;
}

// ---------------------------------------------------------------------------
// Migration scanner
// ---------------------------------------------------------------------------

function scanMigrations(): Map<string, FuncRecord> {
  const files = readdirSync(MIGRATIONS_DIR)
    .filter((f) => f.endsWith('.sql'))
    .sort(); // lexicographic = chronological (migration files use datetime prefixes)

  const records = new Map<string, FuncRecord>();

  for (const file of files) {
    const content = readFileSync(join(MIGRATIONS_DIR, file), 'utf8');
    const bodies = extractFunctionBodies(content);

    for (const [funcName, body] of bodies) {
      if (!records.has(funcName)) {
        records.set(funcName, {
          guards: [],
          latestFile: file,
          latestBody: body,
          predicateHits: new Map<string, string>(),
        });
      }

      const rec = records.get(funcName)!;

      // Accumulate new guards, deduplicating by kind + value
      for (const g of extractGuards(body, file)) {
        const key = `${g.kind}:${g.value}`;
        const seen = rec.guards.some((eg) => `${eg.kind}:${eg.value}` === key);
        if (!seen) rec.guards.push(g);
      }

      // Record any CRITICAL_PREDICATES this version of the function carried
      const normBody = normalizeSql(body);
      for (const p of CRITICAL_PREDICATES) {
        if (p.fn === funcName && normBody.includes(normalizeSql(p.needle))) {
          if (!rec.predicateHits.has(p.needle)) rec.predicateHits.set(p.needle, file);
        }
      }

      // Advance to the latest definition
      rec.latestFile = file;
      rec.latestBody = body;
    }
  }

  return records;
}

// ---------------------------------------------------------------------------
// Test
// ---------------------------------------------------------------------------

describe('P952-class: SECURITY DEFINER functions preserve all historical guard clauses', () => {
  it('every SECURITY DEFINER function retains every guard clause from all prior definitions', () => {
    const records = scanMigrations();

    expect(
      records.size,
      `No SECURITY DEFINER functions found in ${MIGRATIONS_DIR} — check path`,
    ).toBeGreaterThan(0);

    const failures: string[] = [];

    for (const [funcName, rec] of records) {
      for (const guard of rec.guards) {
        // Check known intentional removals allowlist
        const allowlistKey =
          guard.kind === 'raise'
            ? `${funcName}:${guard.value}`
            : `${funcName}:token:${guard.value}`;
        if (KNOWN_INTENTIONAL_REMOVALS.has(allowlistKey)) continue;

        // Check body for presence — use raw SQL form (with '' escaping) for matching
        const rawInBody =
          guard.kind === 'raise'
            ? rec.latestBody.includes(`'${guard.rawValue}'`)
            : rec.latestBody.includes(guard.value);

        if (!rawInBody) {
          const what =
            guard.kind === 'raise'
              ? `RAISE EXCEPTION '${guard.value}'`
              : `token '${guard.value}'`;
          failures.push(
            `  • ${funcName} (latest: ${rec.latestFile})\n` +
              `    missing guard first seen in ${guard.source}:\n` +
              `    ${what}\n` +
              `    → Either re-apply the guard, or add an entry to KNOWN_INTENTIONAL_REMOVALS.`,
          );
        }
      }
    }

    expect(
      failures.length,
      `SECURITY DEFINER guard regression(s) detected.\n` +
        `A function was redefined without preserving guard clauses from a prior version.\n` +
        `This is the P952 pattern: CREATE OR REPLACE from an older base silently drops guards.\n\n` +
        failures.join('\n\n'),
    ).toBe(0);
  });

  it('every SECURITY DEFINER function retains every structural scope predicate (P977/P978/P979 class)', () => {
    const records = scanMigrations();

    const failures: string[] = [];
    const stalePending: string[] = [];
    const liveDrops = new Set<string>();

    for (const [funcName, rec] of records) {
      for (const [needle, source] of rec.predicateHits) {
        const key = `${funcName}:${needle}`;
        if (normalizeSql(rec.latestBody).includes(normalizeSql(needle))) continue; // still present

        liveDrops.add(key);
        if (KNOWN_PENDING_FIXES.has(key)) continue; // detected; restoration fix tracked + pending

        const note =
          CRITICAL_PREDICATES.find((p) => p.fn === funcName && p.needle === needle)?.note ?? '';
        failures.push(
          `  • ${funcName} (latest: ${rec.latestFile})\n` +
            `    dropped scope predicate first seen in ${source}:\n` +
            `    ${needle}\n` +
            (note ? `    ${note}\n` : '') +
            `    → Re-apply the predicate, or (if truly intentional) move it to ` +
            `KNOWN_INTENTIONAL_REMOVALS with a rationale.`,
        );
      }
    }

    // Anti-rot: a KNOWN_PENDING_FIXES entry whose drop is no longer present means the
    // restoration fix landed — the entry must be removed, or it silently masks a future re-drop.
    for (const key of KNOWN_PENDING_FIXES) {
      if (!liveDrops.has(key)) {
        stalePending.push(
          `  • ${key}\n` +
            `    → predicate is restored (fix landed); remove this KNOWN_PENDING_FIXES entry so a future re-drop fails.`,
        );
      }
    }

    expect(
      failures.length,
      `SECURITY DEFINER scope-predicate regression(s) detected (P977/P978/P979 class).\n` +
        `A function dropped a WHERE-whitelist / JOIN-scope / RETURN-gate that a prior version had —\n` +
        `the guard shape the RAISE/token canary is structurally blind to.\n\n` +
        failures.join('\n\n'),
    ).toBe(0);

    expect(
      stalePending.length,
      `Stale KNOWN_PENDING_FIXES entr(ies) — the drop is gone, so the entry now masks future re-drops:\n\n` +
        stalePending.join('\n\n'),
    ).toBe(0);
  });
});
