---
status: in-progress
type: story
rank: 356
workstream: events
created_date: '2026-11-24'
tags: [calls, listening-game, role-card, events]
disclosure: public
delivery_stage: dev
pipeline_ran: [create-spec, dev]
drafted_by: opus
exec_model: opus
exec_effort: high
driver: heuristic
related:
  - p1711
  - p1688
  - p1706
  - p1685
  - p1631
  - p1337
spec_review_hash: 22ac0f1ffee0f780b784bab8b8d829051838165d3f9b76b6eaeb50952107fbce
spec_review_vendors: [codex, gemini, openrouter]
---

# P1725: The Listening Game inside our own call

## Problem

> Founder framing, verbatim, 2026-11-24: *"It needs each person's card on their own video tile (orange "I am speaker" / blue "I am listener" with each side's job wording from docs/events/badges/), flipped by the person with one tap and seen by the partner, a pause state, and the live transcript and points in the same call."* *(Note: Pause state and mid-round card flip were superseded by the 2026-12-02 founder UAT redesign below.)*

> Founder direction, verbatim, 2026-11-19 (recorded in P1711): *"our goal is having video calls like a mixture of how Telegram calls video calls ... and then parallel develop our idea that to integrate listening game"*

**Situation:** P1711 + P1746 now provide audio and video meeting rooms inside event chats (up to 90 participants / 150 minutes). The Listening Game exists as a printed two-sided lanyard card (`docs/events/badges/single.html`, `/game` P1706) with a movable black `II` strap, and its understanding-check UI lives in Clarity Live (`/live`, `src/app/components/partners/`). Nothing brings both together cleanly inside the meeting call.

**Complication:** The change-lead group session runs online as a fishbowl with no breakout rooms (`decisions.md` 2026-11-17 [product]). The initial P1725 build introduced extra stacked top bars, vertical scrolling at 1–3+ tiles, a custom opt-in modal, independent card flips that let two `SPEAKER` cards appear simultaneously, and a parallel sidebar UI instead of reusing `/live`.

**Question:** What does a person in an event call see and press so the pair plays the Listening Game with the lanyard card's exact physical strap metaphor and `/live`'s sealed-check-to-slider flow, while everyone watching sees the roles and zero clutter, and transcript + Clarify points stay in the same call?

## Appetite

Blast radius: medium to high. Adds shared Listening Game state enforced on the server via `SECURITY DEFINER` RPCs + Realtime, reuses `/live` and `EventRoomMeet` components inside `CallScreen`, and streamlines `CallScreen` / `CallStage` / `CallBar` chrome. Call engine and limits remain owned by P1711 / P1746. Reversibility: high for UI chrome and card states; medium for DB migrations (handled via one forward-only upgrade migration on top of the existing P1725 branch migrations). Decision density: low — core mechanics and chrome are settled by the 2026-12-02 UAT rulings; only two wording labels remain flagged `[FOUNDER DECISION]` below.

## Resolved Decisions

Rulings already made that this spec carries, newest first:

- **Live UAT round 3 (founder, 2026-12-02 night, after testing round 25 with annotated screenshots; all approved in chat).** Supersedes conflicting details below; everything not named stands.
  - **Bugs:** a pair member must always be able to reach 10 (the slider must not flip between the slider and the 10/10 view mid-drag); pulling the card down, minimising and returning restore the side panel the person had before the round (chat open or closed); the chat header offers one join action, not three (no separate transcription-only join).
  - **Ending a round:** the Listener may end the round too once they have submitted their number (before that they must answer); the Speaker may end at any time. Ending asks for confirmation. The end control is visible (not hover-only).
  - **Wording:** the idle cue is **"Request to listen"** (was "Pull up to speak"). The live question is **"How well do you believe you understand the experience or reasoning that led {name} to their position?"** (the Speaker's question unchanged). "No one else has opted in yet" becomes **"Only you opted in so far."**
  - **Speaker's side:** the side panel does not open while the Speaker is choosing a listener; the eligible tiles carry a prominent blue **"Select to listen"** chip. "Add a point or story" appears only after a listener is picked. Actions in the panel sit at the bottom (score, Submit, "Waiting… / Cancel"), never at the top.
  - **Listener's side while requested:** no side panel and no "{name} asks you to listen" label; the pulsing card and a small "Not now" under it are enough.
  - **Speaking badge:** hidden during an active round; otherwise shown on the left next to the name, so it never collides with the card.
  - **Score control:** the 0–10 answer uses the same slider as the live round on every width (no 11 wrapping buttons on phones).
  - **Transcription:** the waveform is grey and quieter; `Clarify` is the blue primary; order Clarify · Stop · Open, each with a desktop hover hint; `Minimise` is no larger than Clarify. In the bottom bar, `Transcribe` is filled blue while nobody transcribes. Starting and stopping transcription posts a system line in the meeting chat.
  - **Principle:** `Review principle` is a labelled button in the same place for everyone (blue before opting in; a quiet outlined "Principle ✓" after). The principle overlay's green call strip carries the same timer, mute and leave controls as the strip on other pages.
  - **Motion and sound:** the card slides up/down with a short (~200 ms) animation and grows as it rises; none under reduced motion. Sound only for a request to listen (the existing bell); no sounds for sliding.
  - **Clarify topic list (P1733 open question, founder 2026-12-02):** one list at a time: when "Topics the Mirror found" is shown, the refusal's suggestion bubbles are hidden; "Make one anyway" stays.

- **Live UAT round 2 — the room acts on the stage, the panel only holds the round (founder, 2026-12-02 evening, after testing round 9 with annotated screenshots).** Supersedes the conflicting details of the earlier 2026-12-02 ruling below; everything not named here stands.
  - **The strap is the only role gesture, for both roles.** Your own idle card is a designed, inviting control on your own tile (larger card, black `II` strap, a small "Pull up to speak" cue), not a muted grey chip. A raised strap is black (never the card's own colour) and animates upward. Pulling it back down cancels (Speaker, any time) or ends (Listener, only after submitting their number; unchanged server rule). The Cancel pill on the card and all Accept buttons are removed.
  - **Listener accepts by pulling their own strap up**, exactly like the Speaker; the 0–10 question then opens. No `Accept` / `Decline` buttons, no `Respond` button, no typed reason. A small `Not now` text link on the pulsing card ends the request at once; the Listener's tile then shows one short line for a few seconds, "Say why out loud", and the Speaker sees "{name}: not now". (Server unchanged: the client sends the reason text `Not now`, which satisfies the existing pair-only `1..200` reason contract.)
  - **Order of a round:** pull strap up → tap the listener's tile → optional point or story (a picker button, never a full list) → your number → `Submit`. `Submit` is always enabled; pressing it with no number pulses the scale and says "Pick a number first" (P955; same ruling as the 2026-11-24 Ready step).
  - **Tiles carry the room actions:** a non-opted-in person's own tile shows `Review principle` where the card would be; with 3+ people, observers (not the speaker or listener) get a small bell on their own tile during an active round (anyone, opted in or not); with only two people there is no bell. If nobody else has opted in, tapping your card says so instead of starting. Your own tile is always first.
  - **Top banner:** live audio waveform instead of the red dot, no outline, plain `Clarify` (no agent picture), `Open room` as an icon, and the transcription stop control lives here. **Bottom bar:** Mute · Camera · Transcribe (only while off) · Chat · Leave. Ring and Review principle leave the bar.
  - **Side panel:** header is `Listening round` + `X` only (X returns to chat; the round continues). One "Journey to understanding" card at the top, built like `/live`'s free mode: starting numbers in black dots, a live row in blue dots that moves as either slider moves. A linked point renders as the real point card with positions below it. Only your own slider at the bottom. At 10 & 10 the slider gives way to the success view with `End round` and an `Adjust` link. The panel returns to chat when the round ends. The waiting Speaker sees a visible `Cancel` right under the waiting line, with no empty space.
  - **Chat and principle page:** a point-linked round shows once in chat (the result on the point, compact: "Listening round · {n}/10"), not also as a separate "started a listening round" line. The principle overlay returns to the call through the same green call strip used everywhere else, not a blue `Back to call` button.
  - Kept as is: the event name in the chat header; the name "Listening round"; no pre-join principle gate.

- **Live UAT redesign (founder, 2026-12-02, after testing the initial build with annotated screenshots):**
  Supersedes the earlier 2026-11-30 start/pause/flip/ask-again/top-bar details and unifies the game around one physical strap + `/live` model:
  - **2 card states only — drop Pause completely.** You are either **in a round** (card full-size, `II` strap parked UP) or **not in a round** (card small and muted gray, `II` strap DOWN). There is no third "Game paused" state and watchers cannot pause.
  - **Always start as Speaker; mid-round flip disabled.** A participant always initiates a round as **Speaker** (never as Listener, and never flipping mid-round — one fixed Speaker + one fixed Listener on one topic). Two `SPEAKER` cards simultaneously on the room state are structurally impossible.
  - **Client-local drafting; Speaker request = Speaker's sealed 0–10 rating.** Lifting your own gray card's strap UP opens a **client-local** draft (your card turns full orange **`I AM SPEAKER`** with **`Cancel`** directly on your card; nobody else sees an orange card until `lg_start_round` commits). Eligible opted-in partner tiles highlight crisply (`Select to listen`), while non-opted-in tiles stay **visually untouched** (no dimming, no label, no mark — preserving the opt-out privacy invariant). Speaker selects **(a)** a partner (tile click or mobile drawer partner chip list), **(b)** an **optional Point or Story** (from this chat's Clarify/published points or visible stories — 0 clicks to skip), and **(c)** their own **sealed 0–10 rating**. Submitting that rating commits `lg_start_round` (`status = 'pending'`).
  - **Listener acknowledges ON THEIR CARD (or declines with a reason).** The Listener's card does **not** auto-slide up without consent. Instead, the Listener's gray card highlights/pulses on their tile so they can **Accept** (lifting their strap ↑ to full blue **`I AM LISTENER`**) OR **Decline with a reason** (Clarity Meeting Principle exception; reason stored pair-only). While `pending`, **Speaker** (on their card) or **Host** can cancel.
  - **Listener must submit Check 1 (0–10) before ending.** Once accepted (`status = 'active'`), the Listener immediately sees only their sealed **0–10 question** in the mini-`/live` panel and the server refuses `lg_end_round` from a non-host Listener until Check 1 is revealed (making gap reveal predictable; Speaker cancel/end, Host override, call disconnect, or explicit `Review principle → Opt out` consent withdrawal still unblock the room). Explaining back remains 100% optional and never prompted.
  - **True mini-`/live` reuse — Sealed Check 1 → `JourneyToUnderstanding` → Unlocked Live Sliders (`FreeModeView`).** The instant Listener submits Check 1, both numbers reveal simultaneously (and sealed rows purge atomically) into `/live`'s **`JourneyToUnderstanding`** at the top of the panel, and **`SliderTrack`** (integer `0..10`, 300 ms debounce) unlocks at the bottom so both pair members can slide their understanding live during optional explain-back (no `"Ask again"` button). When both sliders are `10`, **`FreeModeSuccess`** (call variant with unilateral `End`) displays.
  - **Unilateral end after Check 1 reveal:** Either pair member slides/taps their own card's **`II` strap DOWN** OR taps **`End`** at top-right of the mini-`/live` header (`LiveSessionBanner` pattern) — immediate unilateral exit with a quiet notice (`"{name} ended the round"`). Host can end any round.
  - **Zero extra top bars, zero scrollbar, clean chrome:**
    - Delete `ListeningRoundBar` and delete the top event title + duration header row completely.
    - Top of `CallScreen`: floating top-left **`Minimise`** pill ONLY.
    - **Dark compact Transcribe pill** (shown ONLY while transcribing, replacing `RoomCaptureBar` while `CallScreen` is expanded): dark surface matching the call stage, containing **`🔴 Transcribing`** · primary solid blue **`Clarify`** button · compact **`Open room →`** button (minimises call to strip and opens the transcript room without disconnecting; kept for founder testing/verification). **No `Stop`** (lives in `CallBar`), **no `Pause`**.
    - **Stage (`CallStage`):** `h-full overflow-hidden` dynamic fit so 1–9 tiles **never** produce a vertical scrollbar or clip controls across desktop/tablet/mobile heights, even with the active Transcribe pill open.
    - **Bottom `CallBar`:** `Mute` · `Camera` · `Transcribe` *(toggle start/stop; highlighted when active)* · `Ring` *(only during an active round; remove duplicate per-tile bell buttons)* · **`Review principle`** *(in-place overlay inside `CallScreen` — no route navigation, mic/LiveKit stay live — rendering the reused `EventRoomMeet` Clarity Meeting Principle + Opt in / Opt out + roster view behind `← Back to call`, with NO custom modal and NO 0–10 principle-comprehension rating step)* · `Chat` · `Leave`.
    - **Side panel navigation & visual distinction:** Drop the **`Chat | Points`** tab switcher (`Points` stays in `⋯` menu + in the round's optional topic picker). Give the **Listening Round** panel a distinct tinted mini-`/live` surface (`bg-slate-50/70`) + compact header (`← Chat` top-left, **`End`** top-right when allowed; **no `Event room` button**; **no redundant `"X started a listening round..."` summary card**). Clicking **`Chat`** in `CallBar` during a `pending`/`active` round opens the Listening Round directly; tapping `← Chat` peeks at chat with a pinned **`Active round · Return →`** strip at top.

- **Prior rulings retained from 2026-11-24 / 2026-11-30:**
  - **One round at a time per call; one speaker, one listener.**
  - **Cards only for people who opted in.** Opted-out or undecided participants carry zero card, zero label, and zero mark anywhere in the call, including when they ring and during partner selection.
  - **The ring:** Anyone in the call (including opted-out participants) can press **Ring** in `CallBar` during an active round; everyone sees the ring highlight on the presser's tile, both pair members hear the full ~2.2 s bell sound, and nothing names or marks anyone as opted out.
  - **The result stays on the point.** A round linked to a point persists its verified understanding & history on that point card in the chat after the call.
  - **Clarify is anyone's** (P1631): private Mirror draft → set own position first → share to event chat without leaving or minimising the call.
  - **Card face & wording:** reuses `RoleCards.tsx` (`ROLE_CARDS`, matching `docs/events/badges/single.html`); never creates a third copy of the wording. Design-system note: card orange `#C2410C` is an approved physical-card replica exception (`decisions.md` 2026-11-18); all non-card UI actions remain design-system blue.
  - **No overrun reminders** in the first release; **no explain-back prompt** from the app; **no iPhone/iPad calls** (P1711); **one mic opening per tab** (P1711).

## Solution

Built on P1711 + P1746 inside **event chat calls** (`conversation.kind === 'event'`). The **host** is the event's host. Calls in direct and group chats get no Listening Game. This spec consumes P1746's `CallScreen`, `CallChatPanel`, and `CallStage` (`pinnedParticipantIds`) and cleans up the call chrome so tiles fit without scrolling at every viewport.

1. **A card on your own tile (2 states only), if you opted in.**
   - Everyone whose effective event status is opted in carries a card on their video tile. Effective opt-in precedence: explicit `event_room_members.opted_in` (`true` or `false`) overrides `event_preparations`; if `event_room_members.opted_in IS NULL` (or no row), fall back to `event_preparations` opted-in. Thus opting out in-call immediately overrides an earlier `/prepare` opt-in across both snapshots and Realtime patches.
   - **Idle (strap DOWN):** compact muted gray card at the tile edge with the horizontal black **`II` strap** across it, not covering the face.
   - **Active / Pending Speaker (strap UP):** full-size printed card (`RoleCard` from `RoleCards.tsx`, orange `I AM SPEAKER` or blue `I AM LISTENER`) with the **`II` strap** parked at the top edge.
   - **Opted out / undecided:** nothing — no card, no label, no mark anywhere, and never dimmed during partner selection.
   - **In-place `Review principle` overlay:** tapping `Review principle` in `CallBar` opens an extracted embedded component (`EventRoomPrincipleView`, shared with `EventRoomMeet.tsx` — principle text, Opt in / Opt out buttons, and Opted in / Opted out roster, hiding route header, room-join CTAs, and the 0–10 principle-comprehension rating step) **in-place inside `CallScreen`** (no route change, so LiveKit media & mic stay uninterrupted). Includes `← Back to call` (plus Escape), surfaces a live incoming-request banner if someone requests you while reviewing, restores prior drawer state on close, and auto-closes if the call ends.

2. **Starting a round (Speaker-only local draft → `lg_start_round` with sealed 0–10).**
   - An opted-in participant slides/taps their own gray card's **`II` strap UP**. This starts a **client-local draft** (nobody else sees an orange card yet):
     - Starter's own card expands to orange **`I AM SPEAKER`** with a compact **`Cancel`** action directly on the card.
     - Valid opted-in partner tiles (excluding self) highlight crisply with a blue ring + `Select to listen` badge; non-opted-in tiles remain untouched.
     - The mini-`/live` panel opens (bottom drawer on `≤ 768px`) showing:
       1. **Partner selector chips** (all opted-in participants currently in the call, excluding self, alphabetical — reachable on narrow mobile and when a partner is on another grid page on 90-person calls, synchronized with tapping a highlighted video tile).
      2. Optional **Topic picker** (at most one: a live undeleted **Point** attached to this event chat where the speaker has set a position, OR a live undeleted **Story** that is either attached to this event chat or `visibility = 'public'` — 0 clicks to skip for a free round; pre-selected when launched from `"Start listening round"` on a point card; exact same eligibility rule enforced in both picker and RPC).
       3. Speaker's sealed **0–10 rating** (`ComprehensionRatingCard`).
   - Speaker selects a partner + submits their sealed 0–10 → calls `lg_start_round(...)`.
   - **Simultaneous start arbitration:** Only one open round (`pending` or `active`) may exist per call (enforced under `pg_advisory_xact_lock` + partial unique index on `call_id WHERE call_id IS NOT NULL AND status IN ('pending','active')`). If another user's round commits first, incoming Realtime cancels any competing local draft immediately; if our `lg_start_round` fails with `23505`, our card snaps back to idle gray, draft rating is cleared, and a quiet notice `"{name} started a listening round"` appears.
   - On commit, `lg_start_round` atomically inserts the `listening_round` root message in `chat_messages` (visible to conversation members), the `call_listening_rounds` row (`status = 'pending'`), the `call_listening_checks` row (`check_index = 1, speaker_answered = true, listener_answered = false`), and Speaker's row in `call_listening_sealed_ratings`.
   - While `pending`, **Speaker** (via `Cancel` directly on their orange card or in the round header) or **Host** can cancel.

3. **Listener acknowledges ON THEIR CARD (or declines with a reason).**
   - On the requested Listener's tile, their gray card does **not** auto-expand; it highlights/pulses with direct actions:
     - On desktop (`> 480px`): **`Accept`** (lifts strap ↑ to full blue `I AM LISTENER`) and **`Decline`** right on the pulsing card; clicking `Decline` opens the inline reason input inside the mini-`/live` panel (dismissing the reason input leaves the request `pending`).
     - On narrow mobile (`≤ 480px`): the pulsing card acts as a single `≥ 44px` tap target (`Respond ↑`) AND the mini-`/live` bottom drawer opens automatically with full-size `≥ 44px` **`Accept`** and **`Decline`** buttons + inline reason input so touch targets are never cramped on small tiles.
   - **Accept (`lg_accept_round`):** Listener-only wearer action; slides Listener's card UP to full blue `I AM LISTENER`, transitions `status = 'active'`, pins both pair tiles as largest on every screen, and opens the mini-`/live` panel directly to Listener's sealed **0–10 question** (`ComprehensionRatingCard`). If Speaker cancelled first, `lg_accept_round` returns a typed stale-state error and shows `"Round was cancelled"`.
   - **Decline (`lg_decline_round`):** Listener-only while `pending`; requires trimmed non-empty reason (`1..200` chars). Marks round `declined`, stores reason in pair-only table `call_listening_declines` (RLS: `speaker_id = auth.uid() OR listener_id = auth.uid()`, excluded from `supabase_realtime` — never leaked to watchers), purges Speaker's sealed rating, returns Speaker's card to muted gray, and shows Speaker a quiet notice with the reason.
   - **Pre-reveal lock & escape hatches:** Once `active` and before Check 1 is revealed:
     - Non-host **Listener** cannot call `lg_end_round` (server rejects — guaranteeing predictable gap reveal).
     - **Speaker** (via `Cancel` on their card or `End` top-right — calls `lg_cancel_round` while unrevealed so pre-reveal exits consistently produce `cancelled`) and **Host** (emergency unblock, even if Host is the Listener) can cancel/end at any time.
     - **Explicit consent withdrawal (`Review principle → Opt out`):** triggers opt-out cleanup, ends/cancels the open round, removes the card, and purges sealed rows (consent withdrawal overrides the question lock).
     - **Confirmed call departure:** `chat_call_seen.gone_at` (set on Leave or after P1711's heartbeat departure timeout — NOT on a quick page reload or secondary-tab close while another pass/heartbeat is active) auto-ends the round and purges sealed rows.

4. **Simultaneous sealed reveal → `/live` Unlocked Live Sliders (`FreeModeView`).**
   - Before Listener submits Check 1, **no** actor (not Listener, not Host, not watchers, not Realtime) can read Speaker's sealed number. (Speaker's own client shows `"Answered · hidden"` without displaying the stored row; direct `SELECT` on `call_listening_checks` returns `NULL` ratings until `revealed_at IS NOT NULL`, and `call_listening_sealed_ratings` is `REVOKE`d from direct client `SELECT` — accessed solely inside `SECURITY DEFINER` RPCs — closing even owner-read ambiguity!)
   - When Listener submits Check 1 (`lg_submit_rating(round_id, 1, rating)`):
     - Under shared lock (`status = 'active'`, `revealed_at IS NULL`), reads Speaker's sealed rating, writes both `speaker_rating` and `listener_rating` + `revealed_at = now()` atomically onto `call_listening_checks` (no dead-weight insert of Listener's rating into sealed table), initializes `speaker_slider = speaker_rating` and `listener_slider = listener_rating` on `call_listening_rounds`, sets `verified_10_at = now()` immediately if both are `10`, and **deletes** all `call_listening_sealed_ratings` rows for `round_id` in the same transaction.
     - **Coherent UI snapshot:** Client gates slider unlock, post-reveal `End`, and `10/10` success on having BOTH the updated `round` (`speakerSlider !== null && listenerSlider !== null`) AND revealed Check 1 (`revealedAt !== null`), preventing out-of-order Realtime flicker between `rounds` and `checks`.
    - **Pair view:** Top renders `/live`'s **`JourneyToUnderstanding`** (Check 1 revealed pair, gap in blue, verified shared understanding = lower number). Bottom sticky area renders `/live`'s **`SliderTrack`** (controlled integer `0..10`, 300 ms debounced `lg_update_slider`). Whenever both current sliders equal `10` (`speakerSlider === 10 && listenerSlider === 10`), the call variant of **`FreeModeSuccess`** (with unilateral **`End round`** button) renders cleanly **above** the still-accessible `SliderTrack` so either player can either end or drag back down to `9` (which clears `verified_10_at` while keeping Check 1 immutable in history).
     - **Watcher view:** Watchers opening the Listening Round panel see a clean **read-only** view: before reveal, `"Waiting for {listener} to answer"` (no numbers, no buttons); after reveal, read-only **`JourneyToUnderstanding`** (Speaker & Listener names + Check 1 numbers) + read-only live slider score bars (zero interactive sliders or buttons).
   - The app **never** prompts an explain-back.

5. **Ending a round & slider finalization.**
   - **Unilateral post-reveal end:** Either pair member slides/taps their own card's **`II` strap DOWN** OR taps **`End`** at top-right of the mini-`/live` header (`LiveSessionBanner` pattern). No partner confirmation.
   - **Debounce flush:** Before calling `lg_end_round` (or on `visibilitychange` to hidden), client flushes any pending debounced `lg_update_slider` value (or passes optional `p_final_slider` directly to `lg_end_round`, serialized on the same round row so the user's final slider value is never dropped in an End-vs-debounce race!).
   - **Server authorization before row return:** Every mutation RPC (`lg_end_round`, `lg_cancel_round`, etc.) authorizes the caller **before** returning row data (never leaking terminal rows to unauthorized callers).
   - Both cards slide down to muted gray, the grid returns, partner receives quiet notice `"{name} ended the round"`, and history (Check 1 + final slider ratings + verified understanding) stays in the round thread and on the linked point card (if `point_id` was set).

6. **The Ring (in `CallBar`, active rounds only).**
   - During `status = 'active'`, **`Ring`** appears in bottom `CallBar` for every call participant (zero per-tile bell icons).
   - Global 1 s per-round cooldown (`clock_timestamp()` after row lock); increments `ring_seq` globally per accepted ring; highlights presser's tile for all participants and plays full ~2.2 s bell sound to the pair (skipping bell replay on reconnect/snapshot via `seenRingSeq`). Never reveals opt-out status.

7. **Clean call chrome, dark Transcribe pill, and zero-scroll stage.**
  - **Top of `CallScreen`:** Floating top-left **`Minimise`** pill ONLY (icon-only on `≤ 480px`). No event title/timer header bar, no `ListeningRoundBar`.
  - **Dark compact Transcribe pill (only while transcribing):** Replaces `RoomCaptureBar` while `CallScreen` is expanded (keeping the screen-reader transcription announcer intact). Dark surface matching the call stage containing **`🔴 Transcribing`**, primary solid blue **`Clarify`**, and compact **`Open room →`** (which minimises `CallScreen` cleanly to the strip and navigates to the transcript room while keeping the call live). On `≤ 480px`, collapses to `🔴` · solid blue `Clarify` · `↗` right-aligned on the same top row as `Minimise` so the two pills never collide. No duplicate `Stop` (lives in `CallBar`) and no `Pause`.
  - **Zero-scroll stage (`CallStage`):** `h-full overflow-hidden` flexbox/grid layout that measures real container height (accounting for `CallBar`, top floating pills, and mobile drawer) so 1–9 tiles (and pinned pair + paginated/hidden spectators when mobile drawer opens, plus short landscape and 90-person pagination) fit with `scrollHeight <= clientHeight` and unclipped tiles/controls at `1280×800`, `768×1024`, `390×844`, `375×667`, and `320×640`.
  - **Bottom `CallBar`:** `Mute` · `Camera` · `Transcribe` · `Ring` *(active round only)* · `Review principle` · `Chat` · `Leave`. On `≤ 480px`, buttons are compact `44px` icon-only controls with `aria-label`, and `Review principle` moves into an accessible `⋯` overflow menu so all controls fit cleanly within `320px` without wrapping or clipping.
   - **Mini-`/live` panel & Chat navigation:** Drop `Chat | Points` tabs (`Points` remains in `⋯` menu + optional round topic picker). Distinct tinted surface (`bg-slate-50/70`) + compact header (`← Chat` left, `End` top-right when allowed; no `Event room` button; no redundant `"X started a listening round..."` banner). Clicking `Chat` in `CallBar` during a `pending`/`active` round opens the round directly; `← Chat` shows chat with a compact pinned **`Active round · Return →`** strip at top.

8. **State, Realtime, Lock Order & Forward-Only TEST Upgrade Migration.**
   - **Tables & Realtime publication:**
     - Published to `supabase_realtime`: `call_listening_rounds` (`INSERT`/`UPDATE`), `call_listening_checks` (`INSERT`/`UPDATE`), `chat_messages` (`INSERT` for thread root), `event_room_members` (`INSERT`/`UPDATE` in-memory roster patch — 0 REST reads).
     - **Excluded** from `supabase_realtime`: `call_listening_sealed_ratings` (no client `SELECT` policy — RPC-only access), `call_listening_declines` (pair-only `SELECT` RLS: `speaker_id = auth.uid() OR listener_id = auth.uid()`).
  - **Universal lock ordering (deadlock-free):** Every round-mutating RPC (`lg_start_round`, `lg_accept_round`, `lg_decline_round`, `lg_cancel_round`, `lg_submit_rating`, `lg_update_slider`, `lg_end_round`, `lg_ring_bell`) uses the existing one-argument advisory lock `pg_advisory_xact_lock(hashtext('p1725_lg_conv:' || v_conversation_id::text))`, then acquires `chat_calls FOR SHARE NOWAIT` (catching `lock_not_available` → typed `'listening_game: call ending'` so a concurrent `chat_calls` end/sweep trigger can never deadlock an RPC), then `call_listening_rounds FOR UPDATE`, re-validates status & authorization under lock, and **deletes from `call_listening_sealed_ratings WHERE round_id = v_round.id`** on **every** terminal transition (`declined`, `cancelled`, `ended`, call-end, disconnect, opt-out, sweep).
  - **Topic authorization in `lg_start_round` (identical predicate to picker):**
    - `CHECK (num_nonnulls(point_id, story_id) <= 1)` on `call_listening_rounds`.
    - If `point_id IS NOT NULL`: verify the point is live (`points.deleted_at IS NULL`), exists as an active undeleted attachment in `p_conversation_id`, AND caller has a row in `point_positions` for that `point_id`.
    - If `story_id IS NOT NULL`: verify the story is live (`stories.deleted_at IS NULL`) AND is EITHER attached (undeleted) in `p_conversation_id` OR `visibility = 'public'` — rejecting foreign or caller's own unshared private stories with `42501`.
  - **35-day `chat_calls` sweep safety:** `BEFORE DELETE` trigger on `chat_calls` closes any `pending`/`active` rounds on that call (`status = 'ended'`, purging sealed rows) before `call_id ON DELETE SET NULL` preserves historical rounds/checks/point summaries; partial unique index enforces at most one open round per non-null `call_id`.
  - **Forward-only TEST DB upgrade migration:** Because the feature branch already applied 6 initial P1725 migrations to TEST DB, one forward-only redesign migration must:
    1. Close any existing `pending`/`active` rounds on TEST (`status = 'ended'`), backfill any non-null `call_listening_rounds.decline_reason` into pair-only `call_listening_declines`, `ALTER TABLE public.call_listening_rounds DROP COLUMN IF EXISTS decline_reason`, and purge any orphaned `call_listening_sealed_ratings`.
    2. Drop ALL legacy RPC overloads and retired functions cleanly (`DROP FUNCTION IF EXISTS public.lg_start_round(uuid, uuid, text, uuid)`, `lg_end_round(uuid, text)`, `lg_set_paused(uuid, boolean)`, `lg_flip_card(uuid)`, `lg_ask_again(uuid)`), revoking grants so zero overload ambiguity remains; create canonical `lg_start_round(uuid, uuid, smallint, uuid, uuid)` and `lg_end_round(uuid, text, smallint)`.
    3. Add `story_id uuid REFERENCES public.stories(id) ON DELETE SET NULL`, `speaker_slider smallint CHECK (speaker_slider BETWEEN 0 AND 10)`, `listener_slider smallint CHECK (listener_slider BETWEEN 0 AND 10)`, `verified_10_at timestamptz`, mutual-exclusivity `CHECK (num_nonnulls(point_id, story_id) <= 1)`, and pair-only table `call_listening_declines`; update `_lg_is_opted_in` & `lg_get_opted_in_users` so explicit `event_room_members.opted_in = false` overrides `event_preparations`; revoke direct client `SELECT` on `call_listening_sealed_ratings` (RPC-only); update all lifecycle triggers to use `hashtext('p1725_lg_conv:' || ...)`, stop writing `paused`, and always purge sealed rows.
    4. Preserve completed historical rounds, checks, thread roots, and point summaries across both fresh schemas and upgraded TEST DB schemas.

**Decision 1 answered** (founder, 2026-12-01): use P1711's shipped automatic per-device transcription (`call-auto-transcribe.ts`). Silence gating tracked in P1742.

**Decision 3 answered** (founder, 2026-11-30): recorded and built in P1746 (event meeting runs to scheduled end + 15 min, max 150 min).

**Open founder copy call (placeholder-safe — does not block implementation; signed off before prod ship):**
- `[FOUNDER DECISION: exact question wording when a Point is attached — e.g. "How well do you believe {listener} understands your reasoning on this point?" vs default "intended meaning", and exact CallBar button label "Review principle" vs "Principle".]`

## Visual Specification

1. **Physical card & strap geometry:**
   - Printed card face (`docs/events/badges/single.html` / `RoleCards.tsx`): orange `#C2410C` (`I AM SPEAKER / YOUR JOB: Explain back what I mean. Ask me open questions.`) and blue `#1864AB` (`I AM LISTENER / YOUR JOB: Ask me, “How well do you think you understand me, from 0 to 10?”`). Physical-card replica exception to design-system orange ban (`decisions.md` 2026-11-18).
   - **Idle card (strap DOWN):** compact muted neutral-gray miniature card (`aspect-[54/85]`, low-contrast neutral border, docked at the tile's right edge) with a horizontal matte-black elastic **`II` strap** drawn across the middle/lower band; vertical upward drag or single tap slides the strap UP to activate.
   - **Active / Pending Speaker card (strap UP):** full-size `RoleCard` with the horizontal black **`II` strap** parked cleanly along the top header margin; vertical downward drag or tap slides the strap DOWN to end (once allowed).
2. **Visual hierarchy & layout invariants (from 2026-12-02 UAT screenshots):**
   - **Call stage:** Pure dark full-height canvas (`h-full overflow-hidden`, zero scrollbar at 1, 2, 3, 6, or 9 tiles). Floating top-left `Minimise` pill only; dark compact Transcribe pill (`🔴 Transcribing` · solid blue `Clarify` · `Open room →`) centered at top ONLY when transcribing.
   - **Partner selection state (local to drafting Speaker):** Opted-in partner tiles highlight with a crisp blue ring + `Select to listen` badge; non-opted-in tiles remain visually untouched (zero dimming/labels). Starter's own orange card carries a compact `Cancel` button.
   - **Incoming request state (Listener's tile):** Listener's gray card pulses with direct `Accept` / `Decline` controls on desktop (`> 480px`), and a single `≥ 44px` `Respond ↑` tap target + auto-opened bottom drawer with full-size `Accept` / `Decline` & inline reason input on mobile (`≤ 480px`) — never auto-expanded to blue until Listener acts.
   - **Mini-`/live` panel:** Subtle tinted surface (`bg-slate-50/70`) separating it visually from plain white Chat; compact header (`← Chat` left, `End` top-right when allowed; zero `Event room` button, zero `"X started a listening round..."` banner); optional Point/Story preview + `JourneyToUnderstanding` at top; sticky `ComprehensionRatingCard` (Check 1) → `SliderTrack` (post-reveal) → call-variant `FreeModeSuccess` (10/10) anchored at bottom.
   - **Review principle overlay:** In-place overlay inside `CallScreen` rendering the reused `EventRoomPrincipleView` (principle text + Opt in / Opt out + Opted in / Opted out roster) behind `← Back to call`, with no 0–10 principle rating step.

## Invariants

- The card face reuses `RoleCards.tsx` (`ROLE_CARDS`), matching `docs/events/badges/single.html`; no third copy of the wording.
- Two `SPEAKER` cards or two `LISTENER` cards can never appear simultaneously on room state: drafting is strictly client-local, rounds always start as Speaker under server advisory lock, roles are fixed for the round, and Listener's card only goes up via Listener's own `lg_accept_round` action.
- A person who opted out or did not answer carries no card, no label, no dimming, and no mark on their video tile, on the call stage, or when they ring (the `Review principle` overlay deliberately reuses `/meet`'s existing event roster per founder's 2026-12-02 directive so attendees can review the principle and see who opted in or out, identical to `/meet`).
- Explicit `event_room_members.opted_in = false` always overrides an earlier `event_preparations` opt-in in both snapshots and live updates.
- Neither Check 1 rating is readable by anyone (including partner, host, watchers, direct table `SELECT`, or Realtime) before reveal; `call_listening_sealed_ratings` is purged atomically in the same transaction on reveal AND on every terminal exit path (cancel, decline, end, call-end, disconnect, opt-out, sweep).
- Decline reasons are stored pair-only (`call_listening_declines`) and never exposed to watchers or Realtime fan-out.
- Every `SECURITY DEFINER` RPC authorizes the caller before returning row data and enforces deadlock-free lock ordering (`pg_advisory_xact_lock(hashtext('p1725_lg_conv:' || conv))` → `chat_calls FOR SHARE NOWAIT` → `call_listening_rounds FOR UPDATE`).
- Once accepted, the server refuses `lg_end_round` from a non-host Listener until Check 1 is revealed.
- Only one listening round (`pending` or `active`) can be open per call at any time (server-enforced).
- The 0–10 question and live sliders appear inside the person's own mini-`/live` screen, never over anyone's video; the app never prompts an explain-back.
- The call stage never produces a vertical scrollbar or clips tiles/controls across 1–9 tiles on desktop or mobile, even when the dark Transcribe pill is active.
- P1711's invariants hold: one microphone opening per tab; no call on iPhone or iPad; calls stay founder-only until P1750 ships.

## Risks / Non-Goals

| Risk | Label | Note |
|---|---|---|
| A guest arrives on an iPhone or iPad and cannot join | MITIGATE | P1711 offers no call there; invitation names desktop Chrome / Android Chrome |
| Listener is AFK after Speaker submits a request | MITIGATE | Speaker (on their card) and Host can cancel an unanswered round; confirmed disconnect trigger auto-ends on leave |
| Live slider drags create a write burst or race with `End` | MITIGATE | Controlled `SliderTrack` 300 ms debounce + flush-on-End (`p_final_slider`) and flush-on-tab-hide; Cost Budget models realistic 15 updates/round |
| Card controls clip or stage scrolls at 3+ tiles / mobile 320px | MITIGATE | `overflow-hidden` stage with measured height; narrow-screen partner list + drawer Accept/Decline verified at 1280/768/390/375/320px |
| Listener tries to skip Check 1 after accepting | MITIGATE | Server refuses non-host Listener `lg_end_round` while unrevealed; declining before accepting requires a pair-only reason; opting out withdraws consent and removes the card |
| Caller tries to attach another user's private story/point via RPC | MITIGATE | `SECURITY DEFINER` ownership + conversation-visibility checks and `num_nonnulls(point_id, story_id) <= 1` enforced server-side |
| Per-person transcription multiplies metered cost | MITIGATE | Cost Budget below; silence gating tracked in P1742 |

**Non-Goals**
- Do NOT add a Pause state or mid-round card flipping.
- Do NOT add the game to direct or group chat calls.
- Do NOT add breakout rooms, parallel rounds in one call, or role-swap timers.
- Do NOT change the printed card or its wording (`docs/events/badges/single.html`).
- Do NOT build the observer's own 0–10 calibration; observers ring or give feedback aloud.
- Do NOT add a `Chat | Points` tab switcher to the call side panel.

## Acceptance Criteria

**UAT round 2 (2026-12-02 evening) — these supersede any conflicting wording in the criteria below.**

- [ ] **Own card invites, strap is black and moves:** your own idle card on your own tile is larger than others' idle cards, carries a "Pull up to speak" cue, and pulling or tapping it raises a black `II` strap with an upward animation; pulling it down cancels a draft or pending request. No Cancel pill on the card. If no one else has opted in, the tap shows "No one else has opted in yet" and no draft starts.
- [ ] **Listener pulls up or says Not now:** an incoming request pulses the Listener's own card with "{name} asks you to listen" and a `Not now` text link only (no Accept, Decline, or Respond buttons, no reason field) at every width. Pulling the strap up accepts and opens the 0–10 question; `Not now` declines and shows "Say why out loud" on the Listener's tile for a few seconds and "{name}: not now" to the Speaker.
- [ ] **Draft order and Submit:** after strap up, the panel reads choose-a-tile → optional point/story picker button (search inside, never a full inline list, panel never scrolls at 1280×800) → 0–10 → `Submit`, always enabled; pressing it with no number shows "Pick a number first".
- [ ] **Tile actions:** a non-opted-in own tile shows `Review principle`; an observer's own tile shows a bell during an active round only with 3+ people; neither appears in the bottom bar. The local tile is first in the grid.
- [ ] **Chrome:** the transcribe banner shows a moving waveform (no red dot, no outline), plain `Clarify` without the agent picture, an icon-only Open room, and a stop control; the bottom bar shows Transcribe only while transcription is off.
- [ ] **Panel:** header is `Listening round` + `X` only; one Journey card (black starting dots, blue live row that updates as either slider moves); linked point shown as the real point card with positions; only your own slider; 10 & 10 shows the success view with `End round` and `Adjust`; panel returns to chat when the round ends; waiting Speaker sees `Cancel` directly under the waiting line.
- [ ] **Chat & principle:** a point-linked round shows only its compact result on the point ("Listening round · {n}/10"), not also a separate start line; the principle overlay returns to the call via the green call strip.

- [ ] **Idle, opt-in visibility & zero-scroll chrome:** In an event call with 4 people (3 opted in, 1 opted out), the 3 opted-in tiles show the muted gray card with black `II` strap DOWN; the opted-out tile shows nothing (no card, no label, no mark). No `ListeningRoundBar`, no event title/timer header bar, only floating top-left `Minimise`, and `scrollHeight <= clientHeight` with unclipped tiles/controls at 1, 2, 3, 6, and 9 tiles (plus 90-person pagination and short landscape), including with the dark Transcribe pill active.
- [ ] **In-place `Review principle` overlay & opt-out override:** Tapping `Review principle` in `CallBar` opens the reused `EventRoomPrincipleView` (principle + Opt in/out + roster, `← Back to call`, no 0–10 principle rating, no custom modal) in-place without unmounting `CallScreen` or interrupting LiveKit audio/mic. Opting in immediately shows the user's gray card via in-memory Realtime patch (0 REST fan-out). Opting out overrides any earlier `/prepare` opt-in, removes the card immediately, and closes any open round involving that user while purging sealed rows.
- [ ] **Speaker local draft, partner highlight, topic auth & simultaneous start arbitration:** Sliding/tapping your gray card's strap UP starts a **client-local** draft (orange `I AM SPEAKER` with `Cancel` on card; invisible to others until submitted), highlights opted-in partner tiles (`Select to listen`) without dimming or marking non-opted-in tiles, and opens the mini-`/live` panel with an accessible partner chip list (reaching off-page partners & 320px mobile), optional Point/Story picker, and `ComprehensionRatingCard`. Submitting partner + sealed 0–10 creates one `pending` round. Simultaneous A→B and B→A submits result in exactly 1 round, 1 sealed row, and 1 thread root, with the loser's draft cleanly cleared (`"{name} started a listening round"`). A direct RPC call attaching a foreign private story, foreign room point, or deleted attachment is rejected with `42501`.
- [ ] **Listener card Accept / Decline with pair-only reason (desktop & 320px mobile):** Listener's gray card does NOT auto-expand; on desktop (`> 480px`) it pulses with `Accept` and `Decline`; on mobile (`≤ 480px`) it exposes a `≥ 44px` tap target and auto-opens the bottom drawer with `≥ 44px` `Accept` / `Decline` and inline reason input (dismissing keeps round `pending`). Declining requires a trimmed reason (`1..200` chars), stores it in pair-only `call_listening_declines` (unreadable by watchers/Realtime), purges sealed rows, drops Speaker's card, and notifies Speaker. Accepting slides Listener's card UP to blue `I AM LISTENER`, pins both pair tiles as largest, and opens Listener's sealed 0–10 question. Concurrent Speaker cancel vs Listener accept resolves cleanly under shared lock with exactly one winner and typed stale notice for the loser.
- [ ] **Server-enforced sealing, answer lock & universal sealed-row purge:** Before Listener submits Check 1, direct `SELECT` on `call_listening_checks` and `call_listening_sealed_ratings` by Host, Listener, Speaker, or watcher returns no unrevealed number; direct `lg_end_round` by a non-host Listener is refused; unauthorized terminal calls fail before returning row data. Speaker cancel (`lg_cancel_round`), Host cancel/end, Listener decline, opt-out, confirmed disconnect (`chat_call_seen.gone_at`), and call end/sweep all leave **zero** rows in `call_listening_sealed_ratings` for that round.
- [ ] **Simultaneous reveal → `/live` Live Sliders → 10/10 & Watcher read-only view:** When Listener submits Check 1, both numbers reveal atomically into `JourneyToUnderstanding` and `SliderTrack` (integer `0..10`, 300 ms debounce) unlocks once a coherent round+check snapshot is present (testing check-before-round and round-before-check delivery order). Sliding updates both screens live (rejecting pre-reveal/post-end/other-user slider RPCs); reaching 10 & 10 (either at Check 1 reveal or via sliders) renders call-variant `FreeModeSuccess` with unilateral `End round`; dragging down from 10 clears `verified_10_at` and restores live sliders. Watchers see read-only status before reveal and read-only `JourneyToUnderstanding` + slider bars after reveal (zero interactive buttons). The app never prompts an explain-back.
- [ ] **Unilateral post-reveal end & debounce flush:** Once Check 1 is revealed, either pair member slides their strap DOWN or taps `End` (top-right of mini-`/live` header) with no partner confirmation — flushing any pending debounced slider value into the same round lock so the final score is never lost. Partner sees `"{name} ended the round"`, cards return to muted gray, grid returns, and history stays in the thread (and on the linked point card if `point_id` was set).
- [ ] **Ring in `CallBar`:** During an `active` round, `Ring` appears in `CallBar` for every participant (zero per-tile bell icons). Pressing `Ring` (including by an opted-out participant) highlights the presser's tile, plays the full ~2.2 s bell to the pair, obeys global 1 s cooldown, never replays on reconnect, and never reveals opt-out status. Outside an active round, `Ring` is absent.
- [ ] **Dark compact Transcribe pill & Clarify:** Starting `Transcribe` in `CallBar` replaces `RoomCaptureBar` (while expanded) with a dark compact top pill containing `🔴 Transcribing`, primary solid blue `Clarify`, and `Open room →` (no duplicate `Stop`, no `Pause`). `Open room →` minimises the call to its strip and opens the transcript room without disconnecting. `Clarify` opens private Mirror draft → set position → share to chat without leaving the call.
- [ ] **Mini-`/live` visual distinction & Chat navigation:** Side panel has no `Chat | Points` tabs, no `Event room` button, and no redundant `"X started a listening round..."` banner. Listening Round uses distinct tinted surface (`bg-slate-50/70`). Clicking `Chat` in `CallBar` during a `pending`/`active` round opens the round directly; `← Chat` shows chat with a pinned `Active round · Return →` bar at top.
- [ ] **Reload / mid-round join, upgrade migration & multi-viewport QA:** Reloading mid-round restores current round, roles, sealed-wait state (never exposing unrevealed numbers), revealed Check 1, and slider values without falsely ending the round. Both a fresh schema and an upgraded TEST DB schema (upgrading from the 6 prior P1725 migrations) pass integration tests with zero legacy RPC overloads left behind. At `1280×800`, `768×1024`, `390×844`, `375×667`, and `320×640`, both pair tiles stay visible without scrolling or clipped card text, and mobile drawers never cover the pair tiles.

## Done-When

- [ ] Founder signs off on `[FOUNDER DECISION]` copy items (point-attached question phrasing and `Review principle` vs `Principle` label).
- [ ] Live rehearsal with the founder and two test accounts on separate networks/devices (desktop Chrome + Android Chrome) passes visual & interaction QA with zero scrollbar, zero duplicate chrome, and clean `/live` slider feel. `[post-deploy]` repeat with real guests once P1750 ships.
- [x] Decisions 1 and 3 are answered (Decision 3 built in P1746; Decision 1 uses P1711 auto-transcribe; KDD recorded in `docs/decisions.md`).
- [x] The Cost Budget table is filled with row-level Realtime arithmetic (including debounced live sliders).

## UI Contract

The card face is the printed card's (`docs/events/badges/single.html`), drawn by `RoleCards.tsx` from `ROLE_CARDS`:

| Side | Header | Role | Label | Job (addressed to the partner) | Colour |
|---|---|---|---|---|---|
| Speaker | I AM | SPEAKER | Your job: | Explain back what I mean. / Ask me open questions. | #C2410C |
| Listener | I AM | LISTENER | Your job: | Ask me, “How well do you think you understand me, from 0 to 10?” | #1864AB |

**Reused `/live` & `/meet` component contract:**

| Component | Path | Call mapping / adapter rule |
|---|---|---|
| `ComprehensionRatingCard` | `src/app/components/shared/comprehension-rating-card.tsx` | Used for Check 1 (Speaker draft & Listener answer). Pass `onSelect`, `wrapScale` on narrow widths, omit `onSkip`. |
| `JourneyToUnderstanding` | `src/app/components/partners/live-mode-view.tsx` | Mounted only after Check 1 reveal (`hideUntilBothSubmitted = false`). Map `checkerRating = check1.speakerRating`, `responderRating = check1.listenerRating`, `isChecker = (viewerId === round.speakerId)`, `explainBackRatings = []`, `proverName = undefined`. Watchers see a read-only presentation using the same visual layout with Speaker/Listener names. |
| `SliderTrack` | `src/app/components/partners/slider-track.tsx` | Controlled integer `0..10` post-reveal slider for Speaker & Listener (built-in 300 ms debounced commit → `lg_update_slider`; flushed before `lg_end_round` or tab hide). Hidden for watchers (read-only score bars shown instead). |
| `FreeModeSuccess` | `src/app/components/partners/free-mode-success.tsx` | Call adapter passing single-element Check 1 `rounds`, final slider values, no partner badge props, and **unilateral `End round`** CTA replacing `/live`'s dual-ack `onContinue`. |
| `EventRoomPrincipleView` | Extracted from `src/app/prototypes/events/components/EventRoomMeet.tsx` | Embedded in-place inside `CallScreen` behind `← Back to call`; shows Clarity Meeting Principle + Opt in / Opt out + roster; omits route header, join-call CTAs, and 0–10 principle rating step. |

## Cost Budget

Metered services touched (registry rows in `docs/technical/metered-services.md`):
- **Supabase** (Free plan: 2M realtime messages, 5 GB egress, 500k edge invocations / month; Pro upgrade: $25/mo, 250 GB egress).
- **LiveKit Cloud** (Build free plan: 5,000 participant-minutes, 50 GB egress, 100 concurrent / month; Ship upgrade: $50/mo, 150k min).
- **Transcription / Mirror LLM** (Gemini API paid tier per `docs/technical/metered-services.md`; silence gating tracked in P1742).

**Row-event workload model (1 typical 90 min session = 3 rounds):**
- Per round: `start` (3 row changes: `chat_messages` root insert + `rounds` insert + `checks` insert) + `accept` (1 `rounds` update) + `reveal` (2 row changes: `checks` update + `rounds` slider init) + live slider settles (~15 debounced `rounds` updates across the pair) + `end` (1 `rounds` update) = **22 row changes/round** × 3 rounds = **66 row changes** + 12 rings = **78 total room-broadcast row changes per 90-min session** (52 changes/hr).
- Hidden tabs stay subscribed to the existing chat Realtime channel (no extra connection), defer all REST re-fetches via `HiddenTabDeferredError` until visible, and flush any pending slider debounce before hiding so no background writes fire. Reconnects are bounded to 2 coalesced reads per `SUBSCRIBED` (rounds+checks + roster).

| Measure | Per user (1 typical 90 min / 6-person fishbowl) | Per hour (typical 6-person / 90-person ceiling) | Per test run (E2E) |
|---|---|---|---|
| Requests (RPCs + reads) | Active pair member (in all 3 rounds): `~36 writes + 4 startup reads + 1 leave = 41 req`; watcher: `~4 startup reads + 2 rings = 6 req`; **0 REST reads** per in-call opt-in broadcast via in-memory `payload.new` patch | Typical 6-person (`2×41 + 4×6 = 106 req / 1.5 hr`): **`~71 req/hr`** (`8 rings/hr`). 90-person ceiling (`90×4 = 360` startup reads + `69` pair/ring writes over 1.5 hr = `429 req / 1.5 hr`): **`~286 req/hr`** (or `~422 req` in hour 1 including join burst; reconnects bounded to `2` reads per `SUBSCRIBED`) | `1 test run × ~42 RPC/REST calls + 4 test users created/deleted = ~46 req`, plus the UAT 3 drag check: one read of the stored slider per poll, at most 18 in its 15 s window (an immediate read, then Playwright waits 100, 250, 500 ms and 1 s between reads: 1 + 3 + 14), usually 1 to 2, so **≤ 64 req, typically ~48**. The poll is needed because the screen shows the local value; only the stored row proves the drag's 10 was not overwritten (the UAT 3 defect) |
| Realtime deliveries | `78 row changes × 1 recipient = 78 msg` (`468 msg` total across 6 users per 90-min session) | `52 row changes/hr × 6 = 312 msg/hr` (`52 × 90 = 4,680 msg/hr` or `7,020 msg` per 90-min session at 90-person ceiling) | `~26 row changes × 4 browsers = 104 msg` |
| Egress (bytes) | `~78 events × 0.6 KB + 41 req × 1 KB ≈ 88 KB` (DB/Realtime only; video egress tracked in P1746) | Typical 6-person: `~260 KB/hr`; 90-person ceiling: `~3.2 MB/hr` | `~140 KB`, plus `≤ 18 × <1 KB` for the drag check's reads (`≤ ~158 KB`) |
| Log lines | `41 lines` (pair member) / `6 lines` (watcher) | Typical 6-person: `~71 lines/hr`; 90-person ceiling: `~286 lines/hr` (`~422` in hour 1 with join burst) | `~50 lines`, plus one per drag-check read (`≤ 68 lines`, typically ~52) |
| LiveKit participant-minutes | `1 × 90 = 90 min` (up to `1 × 150 = 150 min` at P1746 ceiling) | `6 × 60 = 360 min/hr` (90-person ceiling: `90 × 60 = 5,400 min/hr`; 150 min max: `90 × 150 = 13,500 min`) | `4 browsers × 2 min = 8 min` |
| Transcription stream-minutes (Decision 1, P1711 auto-transcribe) | `1 × 90 = 90 stream-min` (up to `150` at ceiling; reduced when P1742 silence gating lands) | `6 × 60 = 360 stream-min/hr` (90-person ceiling: `5,400 stream-min/hr`; 150 min max: `13,500 stream-min`) | `2 browsers × 1 min = 2 stream-min` |
| Mirror Clarify LLM calls (P1631) | `~1 draft/session × ~$0.01 = ~$0.01` | `~2 drafts/hr × $0.01 = $0.02/hr` | `1 draft × $0.01 = $0.01` |

**Per test run, the two server integration suites (TEST only; review round 34, counted from call sites, loops included as written):** `p1725-listening-game-server` ≈ `5 users × 3 (create, profile, sign-in) + ~73 RPC/table calls + 6 cleanup calls ≈ 94 requests`; `p1725-listening-server-gaps` ≈ `4 × 3 + ~49 calls in the 7 cases (at least 6 of them deliberately refused RPCs) + ~9 fixture writes + 4 cleanup calls ≈ 74 requests`. Cleanup is one batch per table and one batch user delete per suite (review round 35, metered-services rule 1). Together `≈ 170 requests`, `< 200 KB` egress (each response `< 1 KB`), `≈ 185` API log lines, no Realtime, no LiveKit or transcription minutes. They run by hand (`npm run test:integration -- p1725`), not in CI, so a month of daily runs is `≈ 5,100 requests`, far inside the TEST project's limits. Both refuse to start unless the URL is the TEST project (or local).

1. **Fits the plan limit today?** Yes for Supabase DB/Realtime (typical 6-person fishbowl adds `468` Realtime messages and `~522 KB` egress, `< 0.03%` of 2M messages / 5 GB; even 90-person ceiling adds `7,020` messages, `< 0.36%` of 2M) and for typical 6-person LiveKit/transcription (`6 × 90 = 540` min/session → ~9 sessions/month inside LiveKit's 5,000-min free tier; live account figures kept private in `.private/docs/usage/`).
2. **Fits at 10x?** Supabase DB/Realtime fits at 10x (`4,680` messages/session, `< 0.25%` of 2M). LiveKit Cloud does NOT fit at 10x (or at a single 90-person / 150-min max-capacity meeting of `13,500` participant-minutes) on the Build free plan (5,000 min hard cap).
3. **Upgrade if no:** LiveKit Cloud Ship plan (`$50/month`, 150,000 participant-minutes, 1,000 concurrent, 250 GB egress), already named in P1746 and P1750 before opening calls broadly; transcription cost optimization tracked in P1742.

## Related

- P1711 (calls in the room; excludes the game; its limits, invariants and wording page)
- P1746 (meeting rooms for online events: `CallScreen`, `CallChatPanel`, `pinnedParticipantIds`, 90-person / 150-min limits)
- P1688 (step one; Decision Criteria 4, echo and bleed)
- P1706 (the card on `/game`; `ROLE_CARDS`, `RoleCards.tsx`)
- P1685 (the game in preparation)
- P1631 (Clarify drafts points from a transcript, also mid-recording)
- P1337 (event rounds: roles on each person's own screen, host panel)
- decisions.md 2026-12-02, 2026-11-24, 2026-11-19, 2026-11-18, 2026-11-17, 2026-11-09, 2026-09-28 [product/technical]
