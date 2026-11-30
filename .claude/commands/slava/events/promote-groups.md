---
name: promote-groups
description: "Post an event blurb into the mapped WhatsApp/Telegram group chats via Beeper"
when_to_use: "After the event is published, to share into recurring group chats. Reads group mapping from .private/event-channels.json"
version: 1.8.0
---

# Promote Event into Group Chats

Posts the event blurb into WhatsApp and Telegram group chats configured for the event type. Sibling to `promote-whatsapp` (personal DMs) and `promote-all` (public platforms). Group posting has higher blast radius than DMs — guards are correspondingly stricter.

## Read first (for any model, including a smaller one)

1. **Sending is only done by `scripts/events/send-group-post.py`; checking only by `scripts/events/group-check.py`.** Never by the Beeper MCP, never by a hand-written curl. Both find chats by NAME because stored chat IDs go stale. Run `group-check.py preflight <type>` before the approval ask (Step 5).
2. **A request that says a tool "only sends text" or "cannot attach" is a claim, not a fact.** Read this skill before accepting it. The sender attaches the poster; a first test sent without the poster on 2026-11-28 because that claim was believed unread.
3. **Environment stops are real stops, nothing was sent:** exit 4 lid closed, exit 5 token invalid, exit 3 Beeper down (codes in Step 6). Fix the named cause once. The same failure twice: stop and report, never a third try, never a different send route.
4. **The self-chat, the groups and the poster are all confirmed by name and read-back,** never by a stored chat ID. If the self-chat cannot be found by name, stop: do not guess among similar chats.
5. **The founder's typed group count (6 or more groups) and the `ok` on the self-chat probe are not skippable,** whoever asks.

## Input

Event slug, URL, or title. If not provided, use the most recent upcoming event.

---

## Steps

### 1. Resolve event

Accept slug, URL, or title. **Canonicalize to slug** before any state read/write (run-by-title and run-by-slug must not produce two state files).

If no input provided, query prod for the next upcoming event:

```bash
# Anon key: VITE_SUPABASE_ANON_KEY from .env.prod (public — ships in the site's JS bundle)
ANON_KEY="$(grep VITE_SUPABASE_ANON_KEY .env.prod | cut -d= -f2)"
curl -s "https://besjtuodziykmjidubzw.supabase.co/rest/v1/events?order=datetime.asc&status=eq.upcoming&limit=1" \
  -H "apikey: $ANON_KEY" \
  -H "Authorization: Bearer $ANON_KEY"
```

Extract `slug`, `title`, `datetime`.

Report: "Resolved event: «{title}» ({slug}), {datetime in Asia/Bangkok as 'MMM D, YYYY'}."

### 2. Load and validate config

Read `.private/event-channels.json` (repo-relative, gitignored).

**Config validator (hard refuse — run before any matching):**

Reject the run with a clear error if ANY of these are true:
- Any `match` pattern is empty, equals `"%"`, or contains `%`
- Any `groups` array is empty (nothing to do — stop)
- Any group in `groups` lacks a `verified_name` (the exact chat title is what identifies a group; the stored `chatID` is only a hint, Beeper renumbers chat IDs across updates and the sender finds chats by name)

If the file is absent or the validator fires: report what's wrong and stop. Do not auto-continue to posting.

**Match title against types (first-match-wins, top-to-bottom):**

For each entry in `types` (in order):
- Check each pattern in the entry's `match` array
- A pattern matches iff `title.toLowerCase().startsWith(pattern.toLowerCase())`
- No `%` wildcards, no substring matching, no regex — literal anchored prefix only
- First entry with any matching prefix wins. Stop evaluating further entries.
- Dedup by `chatID` within the matched entry's `groups` only

**If no entry matches:**

Report: "No group mapping found for «{title}». To add one, run this skill again after updating `.private/event-channels.json`."

Offer to show the current config schema and an example entry. **Do not auto-continue** — the operator adds the entry and re-runs.

**Enforce `do_not_post` — this is a hard block, not a note (added 2026-08-31):**

A matched type entry may carry a `do_not_post` array, each entry `{platform, name, chatID, lang, blocked_on, reason}`. These are groups that asked us to stop, or that the founder ruled out. The array existed as a written record from 2026-08-31 but **nothing read it** — a block recorded in one session was invisible to the next run, and any group re-discovery pass could have silently re-added it. That gap is what this step closes.

1. Build the blocked set: every `name` (and `chatID`) in the matched entry's `do_not_post`. The sender and preflight match by NAME, so a stale ID cannot hide a block.
2. **Refuse the run** if any group appears (by name or `chatID`) in BOTH `groups` and `do_not_post`. Report: "`{name}` ({chatID}) is in `do_not_post` (blocked {blocked_on}: {reason}) but is also listed in `groups`. Remove it from `groups` in `.private/event-channels.json` before re-running." Do not send to anything — a config this contradictory means the operator's intent is unknown, and sending to a group that asked us to stop is not a recoverable mistake.
3. Never send to, verify, count, or display a blocked `chatID` as eligible. It does not appear in the eligible list.
4. Report the blocks explicitly so they stay visible: "Blocked (do_not_post): {name} ({lang}) — {reason}". Silence here would make a shrinking group list look like an accident.

**Capturing a new block.** When the founder says a group should not be posted to again ("remove X from promotions", "they asked us not to post"), append it to that type's `do_not_post` **and remove it from `groups`, in the same edit, before the next send** — with `blocked_on` and the reason in the founder's own terms. Deleting it from `groups` alone leaves no reason on record and it can be re-added by the next discovery pass. This has already happened once: the "Gemrena" group was dropped on 2026-08-31 with no record of why.

**If matched:**

- Filter out groups with `status: "declined"` — hard skip, no override, not shown in eligible list
- Filter out any `chatID` in `do_not_post` (per the block above)
- Report: "Matched type `{type}` → {N} eligible group(s): {name1} ({platform1}, {lang1}), {name2} ({platform2}, {lang2}), ..."

### 3. Resolve blurbs — one per language present

Each group carries a `lang` field (`en`/`es`/`ru`/`de`, default `en` if absent). Collect the **distinct set of langs** across the eligible groups, and resolve one blurb per lang.

**The post earns the click; the event page carries the logistics.** If a detail helps someone decide whether to come, keep it. If it only helps once they are coming, leave it to the page. Founder, 2026-11-02, after about ten test rounds on one post: both a story-style rewrite and a bare teaser were rejected, and details stayed because a full Sunday out of town is a big ask.

**Current standard (founder, 2026-11-28, replaces the 2026-11-02 emoji-per-line version).** Hike blurbs only (other event types keep the same click-earning rule and voice, without the hike lines). Layout: a friendly opener, then one short paragraph per topic with a **blank line between paragraphs** (readability in a chat), each starting with one emoji, then the link once as the very last line. Paragraph order: when and where we meet (with what makes the place special), the trail and what is on it, the lengths or options, group size and what kind of hike it is, dinner as ONE optional line.

- **Opener:** friendly, in the founder's voice: "Hello! I'd like to invite you to a morning hike this Sunday, December 6 👋 Everyone is welcome, no hiking experience needed." No story style. **No em/en dashes** (founder-voice rule); hyphens in ranges ("5-6") are fine.
- **No packing list.** The "bring" paragraph is gone from group posts (the event page has it).
- **Link once, at the bottom,** as `RSVP: <short_url>`. Never at the top, never twice, no footer line before it.
- **Kind-of-hike wording:** "Not a commercial or guided hike. Cut it short whenever you like". Do not describe how the group walks beyond the facts on the event page: a summary here is easy to get wrong.
- **Reviews:** optional now. Quote only if short and true, with the rating. Lead with the most attractive true detail of the place.
- **Before the first test,** reread for repeats and check every number against the event page.

Pull the facts from the event's `description`, `duration_minutes`, `location`, and `datetime` (query the events REST API by slug, same call as Step 1 with `select=description,duration_minutes,location,datetime`). If a hike entry's config `blurbs` do not meet this standard, rewrite them (all languages) before the self-chat probe; the staleness and link checks below run on the rewritten text.

**Reference example (English, hike; this exact text went to 7 groups on 2026-11-28):**

```
Hello! I'd like to invite you to a morning hike this Sunday, December 6 👋 Everyone is welcome, no hiking experience needed.

🕘 We meet at 9:00 at A Tale 900, a hikers' cafe in On Tai village. Coffee first, then a 13 minute walk to the loop.

🥾 Mon Jing Loop, in Mae Takhrai National Park (Mae On). A steep forest climb to a Buddha statue and an old volcanic crater, then a ridge with long views and back down to the reservoir.

📏 Two lengths, one start: we all walk the loop together, then choose at the reservoir. Short, about 9 km, back at the cafe around 14:00. Long, about 14 km along the lake and stream valley, back around 15:30.

🚶 Up to about 15 people in one group, a second group if more come. Not a commercial or guided hike. Cut it short whenever you like.

🍜 Dinner around 16:30 at Baanpong Lodge, a 10 minute drive away.

RSVP: claritypledge.com/hike?d=261206&utm_source=whatsapp&utm_medium=community-group&utm_campaign=hike
```

(The `?d=` carries THIS event's date and is mandatory: never copy the suffix from a previous post. See the `{short_url}` rule below.)

Because route, meeting point, duration, and difficulty change every event, the hike `blurbs` are **hand-written per event** in all four languages (translations, not one auto-translated from another — the operator writes/approves each). The `_note` field in the config records this.

**Source per lang (first that provides a non-empty resolved text wins):**

1. **`blurbs[lang]` in the matched config entry** — the map keyed by language. This is the canonical source for multi-language event types (e.g. the hike).
2. **Legacy `blurb` field** (single-string, no `blurbs` map) — used only for `lang: "en"`; back-compat for entries not yet migrated.
3. **Series-doc `## WhatsApp blurb`** — the fenced block from the series doc auto-detected via `promote-all`'s title-prefix table (English only).
4. **Ask the operator** — if a needed lang has no source, stop and ask for that language's blurb text.

**Missing-language hard stop:** if any eligible group's `lang` has no resolvable blurb, STOP before the probe. Report: "Group «{name}» is `lang: {lang}` but no `{lang}` blurb exists. Add `blurbs.{lang}` to the config or remove the group. Not posting." Never fall back to another language — posting English into a Spanish/Russian/German group is a defect, not a degrade.

**Standing PS: off by default.** Do not append `ps[lang]` from the config unless the founder asks for it on this send: a second link competes with RSVP (founder, 2026-11-02, reversing the 2026-09-15 default). When asked for, append it verbatim before placeholder resolution and the guards below; never fall back to another language's `ps`.

**Resolve placeholders (in order), per blurb:**

- `{date}` → event date in `Asia/Bangkok`, formatted **per the blurb's language** (an English "Jul 5" reading inside a Russian/German sentence is the wrong-language defect the per-lang split exists to avoid): `en` → "MMM D" ("Jul 5"); `es`/`ru`/`de` → language-neutral numeric day-dot-month ("5.7") to avoid an English month name. If a localized month name is preferred over numeric, provide it explicitly.
- `{n}` → `#N` parsed from the event title via regex `/#(\d+)/` (e.g., `AI Running Club #7` → `7`)
- `{short_url}` → the series short link plus this event's cache-buster, e.g. `claritypledge.com/hike?d=260913`.
  `short_link` comes from the series-doc frontmatter; with no series doc, fall back to the event slug
  (a per-event slug is already unique and needs no `?d=`).
  **URL form:** bare-domain `claritypledge.com/<short_link>` when `vercel.json` defines that bare
  source (currently `/hike`, `/ai-run`), else `claritypledge.com/events/<short_link>`. Grep
  `vercel.json` rather than guessing — the group blurbs have always used the bare form and
  silently lengthening them is an unrequested copy change.
  **Date:** the event's date in `Asia/Bangkok` as `YYMMDD` — the same timezone `{date}` above uses,
  not the raw UTC date.
  **Channel tag (P1669):** then append, per target group, `utm_source=<the target's platform:
  whatsapp|telegram>&utm_medium=community-group&utm_campaign=<short_link or event slug>`, after `?d=`
  (or as the query when there is no `?d=`), e.g. `claritypledge.com/hike?d=260913&utm_source=telegram&utm_medium=community-group&utm_campaign=hike`.
  A WhatsApp group and a Telegram group posted from the same blurb therefore get different links.
  The same applies to any claritypledge.com link hardcoded in a config blurb. Rule:
  `promote-all.md` § "Channel tag (UTM)". The `?d=` token checks below are unaffected: the tag
  comes after it.

  The `?d=` cache-buster is mandatory on every series short link — canonical rule and rationale in
  `promote-all.md` § "Short-link cache-buster". **A config blurb that hardcodes a short link
  without `?d=` (in either URL form) is NOT exempt** — rewrite it to `{short_url}` in
  `.private/event-channels.json` so it resolves like everything else. A hardcoded bare short link
  is precisely how the 2026-09-07 stale-preview bug happened.

**Placeholder leak guard (hard stop):** After resolution, scan **each** blurb with `/\{[a-z_]+\}/`. If any unresolved token survives in any language:
- STOP. Do NOT proceed to probe, approval, or sending.
- Report: "Unresolved placeholder(s) in {lang}: {list}. Resolve before re-running."

(Group posting has no human paste-filter unlike `promote-all`. This guard is mandatory.)

**Staleness check (hard stop) — a deterministic token test, not a judgment call:**

After placeholders are resolved, assert **each** resolved blurb text contains the current event's date string, formatted the way step 3's `{date}` resolution produced it for that language (e.g. `en` → "Jul 5"; `es`/`ru`/`de` → "5.7" or the explicit localized form). If the matched type entry in `.private/event-channels.json` also defines a `venue_token` (optional field — see schema note below), assert that token is present too. This is a plain substring test, run for every language, not an LLM read of "does this sound current."

**Hand-written dates in other languages:** when a language's blurb writes the date in words ("8 de noviembre"), put that exact wording in the type entry's optional `date_tokens` map, e.g. `{"es": "8 de noviembre"}`. The check uses `date_tokens[lang]` when present and the `{date}` format otherwise. Update it for every event, or it fails as stale, which is the safe direction.

**Third mandatory token — the cache-buster.** Assert each resolved blurb contains the literal
string `?d=<this event's date as YYMMDD>`. This is the same plain substring test, and it is
what makes a **stale** `?d=` a hard stop rather than a judgment call: a blurb copied from last
week carries `?d=260906`, which is a live, resolvable, correctly-shaped URL and therefore
passes the link-liveness check below — only this token comparison catches it. Note the localized
`{date}` token above (`"Jul 5"` / `"5.7"`) does NOT cover this: it is a different format and a
different string, so matching it says nothing about the URL.

If any language's blurb is **missing** the required date/venue/`?d=` token(s): **STOP.** Do NOT proceed to the link-liveness check, probe, or approval. Report: "Staleness check failed for {lang}: expected date token `{token}` not found in the resolved blurb. This blurb may be reused from a past event — rewrite `blurbs.{lang}` in `.private/event-channels.json` before re-running." A stale hand-written blurb (correct format, wrong event — the July 5 failure) has zero unresolved `{placeholder}` tokens and would otherwise pass every other guard in this step.

**Schema note (no data change):** `.private/event-channels.json` type entries may optionally carry a `venue_token` string (e.g. a trail or venue name that must appear in every blurb for that type). This spec does not populate it — it only defines the field the check above reads if present.

### 3b. Link-liveness check (hard stop)

Before the probe, extract every URL from every resolved blurb (pattern `https?://\S+` and bare `claritypledge.com/\S+`). Check each distinct URL. **Important: claritypledge.com is a SPA — it returns HTTP `200` for every path, including nonexistent routes. A bare `200` proves nothing.** Check by URL shape:

- **Series short link — BOTH forms**: `claritypledge.com/events/<series>` **and the bare-domain
  form `claritypledge.com/<series>`** (e.g. `claritypledge.com/hike?d=260913`). `vercel.json`
  routes both to `api/series-redirect`, and the bare form is the one actually used in the group
  blurbs — match `claritypledge\.com/(events/)?<series>`. Classifying a bare-domain short link as
  "any other URL" (the last bullet below) skips every assertion here and lets it pass on a plain
  `200`, which is how the 2026-09-07 stale-preview post got through. Two assertions, both hard stops.

  1. **Cache-buster present.** The URL must carry `?d=<this event's date as YYMMDD>`. A bare
     series short link FAILS here — it will unfurl a cached preview of an older event on every
     platform that caches by URL. Rationale: `promote-all.md` § "Short-link cache-buster".
  2. **Resolves to a specific event.** Resolve via the redirect API and confirm it points at a
     *specific event*, not the empty listing:
     ```bash
     curl -s --max-time 10 -o /dev/null -w "%{redirect_url}" "https://claritypledge.com/api/series-redirect?series=<series>"
     ```
     PASS only if the redirect target matches `…/events/<slug>` with a non-empty slug segment. FAIL if it is bare `…/events` (no upcoming event for that series) or empty/timeout.

  **Then verify the preview a human will actually see** — the redirect landing correctly does not
  prove the OG card is right, and the card is what readers judge. Fetch as a crawler and assert the
  title carries this event's name:
  ```bash
  curl -sSL --max-time 15 -A "TelegramBot (like TwitterBot)" "https://claritypledge.com/events/<series>?d=<date>" \
    | grep -iE 'og:(title|image)'
  ```
  FAIL if `og:title` names a different event than the one being promoted, or if `og:image` is the
  generic `clarity-pledge-icon.png` fallback (the event has no banner yet — fix the banner, don't
  post).
- **Direct event slug `claritypledge.com/events/<slug>`**: query the events REST API for that slug (see Step 1's curl) and PASS only if a row is returned. A `200` from the SPA route is NOT sufficient.
- **Any other URL**: follow redirects, require final `200` **and** non-empty body (`--max-time 10`).

If any URL fails: **STOP.** Report: "Link check failed: {url} → {reason}. Fix the link before posting." Do not probe or send. Runs once per distinct URL, not per group.

### 3c. Post image — gen-poster JPEG first, messenger card as fallback

**Use the gen-poster WhatsApp JPEG when it exists** — `~/Downloads/<slug>-posters/poster-whatsapp.jpg`
(passed in by `/slava:events:run` stage 4, or found at that path). It is the image attached to every
group post, sent the same way as the card below (asset upload + `attachment`), and included in the
self-chat probe. Founder, 2026-10-20: *"yes improve .. yes to rest"* — the poster carries a real hike
photo and a QR to the series link.

**Fallback only when no poster JPEG exists:** if `.private/campaigns/<campaign>/invite-card.jpg` does not exist for this event, offer
`/slava:events:messenger-card` now and build it before the probe — the founder wants it shown at the
start of every group/DM promotion (2026-10-02). Once approved, **every group post carries it**:
send it with `send-group-post.py --poster <card>` (the script uploads and attaches it). Include the card in the self-chat probe so the founder sees the
exact message as it will land.

**Moderation check before a group's first event post with an image.** On 2026-10-02 two groups
removed the post within seconds or hours: one Telegram group's AI anti-spam bot deleted it and blocked
the founder, and a WhatsApp group's admins deleted it. Before posting, read the last ~50 messages: a
moderation bot posting ban notices, or recent event posts that are gone, means skip and ask the
founder. Never assume a group that accepted a text post last month accepts an image post with a
registration link now.

### 4. Transport probe

Send **each distinct-language blurb** to the founder's self-chat with `python3 scripts/events/send-group-post.py <slug> <type> --text-file <file> --probe-only` (one run per language). The self-chat is the `self_chat` entry in the config, found by NAME (`My Czech`, WhatsApp, 1:1). The stored `chatID` is never used: on 2026-11-28 the old one pointed at a stranger's chat. The script attaches the poster and reads the message back.

**This test post is the founder's copy review.** Send it with the poster attached, show the text in chat as well, and revise from his replies (founder, 2026-11-02). This covers group blurbs only; platform copy is still reviewed in the filled forms.

Show: "Probe sent to your self-chat — {N} language variant(s). Reply `ok` to continue, or abort."

Wait for `ok`. (Group posting is higher-stakes than DMs — the probe is required, not optional.)

**The probe is required on every style/tone revision, not only once at the top.** If, at any point later in this run (approval-gate edits, a re-run after `abort`, an operator-requested rewrite), any language's blurb text changes from what was probed here, re-run this probe for the revised language variant(s) and get a fresh `ok` before that text is sent to any group. Three copy-style iterations going straight into three different live community groups in one session is the failure this closes — the probe binds to the *text actually about to be sent*, not to "a probe happened earlier this run."

### 5. Approval gate

**Verifying "invoked by the orchestrator" — never trust self-report alone.** As in `promote-all.md` step 3b: the skip below is gated on a fact that must be checked against an artifact, not recalled from conversation memory. The invocation must have passed both the resolved group blurbs **and** the run-record path `~/.private/event-state/<slug>.run.json`. Read it now — the skip is valid only if the file exists, its `updated_at` is from earlier in *this same session*, and `"promote_groups"` appears in its `stages_in_scope`. If any of that fails, treat this as a standalone invocation and show the full copy display (item 1) below, even if the caller claims the text was already resolved upstream.

**If invoked by the events orchestrator (`slava:events:run`) with resolved group blurbs passed in, and the run-record check above passes:** **skip item 1 below**: the step 4 test post already was the wording review.

**Everything that is not a wording approval still runs, always, under every caller:** the staleness check, the link-liveness check, the transport probe, the `do_not_post` enforcement, and the blast-radius group-count confirmation (item 2 + the ask). Those check facts and send scope, not wording. Under the orchestrator, the blast-radius ask is presented as part of its Stage 7 combined confirmation alongside the Facebook groups — one confirmation, same scope check, not a weaker one.

**Otherwise (standalone invocation), show, in this order:**

1. **Full copy for EVERY language, copy-paste ready.** For each distinct language present, print a clearly demarcated block the operator can copy verbatim into a chat — even if only one language is being posted, show all resolved languages. Format per language:
   - A header line: `### <LANGUAGE NAME> — posts to N group(s)`
   - The exact message text on its own lines, bounded above and below by a `---` separator so it copies clean (no blockquote `>` prefixes, no surrounding prose on the text lines).
   - This is mandatory and never abbreviated: it is the final check of the text the test post showed. If any language's copy is missing here, that is a skill defect: STOP and fix before asking for approval.
2. The full target group list, each row: **name**, **platform**, **lang**, **verified_name** — so the operator sees which language each group receives.

**A scheduled send needs a live machine.** A send set for a later time happens only if this session and Beeper are running and the laptop is awake. Say so when agreeing the time, and rerun the preflight just before sending.

**Blast-radius cap (always runs, orchestrated or standalone):** If the eligible group list contains **6 or more groups**, require the operator to type the exact count as confirmation (e.g., "7") rather than a one-click approval. No bulk gate for large fan-outs.

**One message settles the whole send.** Run `scripts/events/group-check.py preflight <type>` first; it reopens Beeper if needed and reports identity plus deleted messages and moderation words for each group. Put the group names, the count, and every flagged group with a recommendation into this one ask, so one reply decides both scope and risky groups. A general "go" is not the count: ask once more, with nothing sent.

**Name the groups in the same message as the count.** If the founder's number differs from the eligible list, stop and ask which is right; never send to a subset on a mismatched count (2026-11-02: "10 confirmed" against a list of 7).

Ask: "Post to the above groups? Reply with the group count to confirm, or `abort`." (For ≤5 groups: "Reply `post` to confirm, or `abort`.")

Wait for explicit confirmation. Do not proceed on any other reply.

### 6. Per-group send — fail-closed verify, immediate status write

**Concurrency lock (mandatory before the send loop below).** This step sends live messages with no per-message human click — the earlier approval and blast-radius gates are the only human checkpoint, so two concurrent invocations for the same slug (a hung session plus a retry, or two operators) could both read "pending" before either has written a status update, and both send — a duplicate post to a live group. Before starting the loop:

1. Check for `~/.private/event-state/{slug}.groups.json.lock`. If it exists and is less than 10 minutes old, **STOP**: "Another `promote-groups` run for this event may be in progress (lock file from {timestamp}). If that run has actually ended, delete the lock file and re-run." Do not proceed.
2. `send-group-post.py` takes the lock itself, atomically. **Any existing lock stops it, even an old one** (replacing a stale lock is a race): if the founder confirms the earlier run ended, delete the lock file and re-run.
3. Delete the lock file when the loop completes (success, or explicit `abort`) — in a `finally`-equivalent: if the run is interrupted, the next invocation's staleness check (step 1 above) is the recovery path, not a guaranteed cleanup.

State file: `~/.private/event-state/{slug}.groups.json` (separate from `{slug}.json` owned by `promote-all` — never clobber).

Schema:

```json
{
  "slug": "<event-slug>",
  "type": "<matched type key>",
  "groups": [
    {
      "chatID": "<beeper-chatID>",
      "name": "<config name>",
      "platform": "<whatsapp|telegram>",
      "lang": "<group's lang, resolved in Step 3>",
      "status": "sent|unconfirmed|skipped_declined|verify_needed|failed",
      "posted_at": "<ISO timestamp or null>",
      "blurb_hash": "<first 8 chars of blurb sha256 — detects same group, different text>",
      "verify_method": "content_confirmed",
      "sent_message_id": "<id of the landed message, set by send-group-post.py from the read-back — null when status != sent>"
    }
  ],
  "updated_at": "<ISO timestamp>"
}
```

**Idempotency key: `{type, chatID, blurb_hash}`.** Before sending to any group, read the state file (if it exists) and compare against the blurb about to be sent (compute its `blurb_hash`):
- **Same `{type, chatID}` AND same `blurb_hash`** → already posted, identical text. Skip: "Already posted to {name} on {posted_at} — skipping." A rescheduled event (different slug, same type/chatID/text) is recognized and not re-posted.
- **Same `{type, chatID}` but DIFFERENT `blurb_hash`** → the text changed since last post (a correction — fixed date, broken link, etc.). Do NOT silently skip. Warn: "Text changed since {posted_at} for {name}. Re-post the corrected version? (yes/skip)" and act on the reply. (Silent skip here means a correction never reaches the group that saw the wrong post.)

**The sender script does steps a to d. Do not send any other way.** Not the Beeper MCP `send_message`, not `focus_app` drafts, not a hand-written curl. Write the approved text of one language to a file in the scratchpad, then run:

```bash
python3 scripts/events/send-group-post.py <slug> <type> --text-file <file> --lang <en|es|ru|de> [--poster <jpg>]
```

**One run per language.** A text file is one language and `--lang` sends only to groups of that language, so the English text can never reach a Russian group. Run it once per distinct language approved in Step 5.

**`unconfirmed` is not `failed`.** `failed` means nothing was sent. `unconfirmed` means the send may have landed and the read-back did not see it: read that chat yourself, tell the founder, and never re-run for it blind (the script will not repeat it either).

The script holds the checks that used to be prose here, in this order: lid open, Beeper API up, token valid, poster is a real JPEG, lock free. Then per group: find the chat BY NAME (stored chat IDs are never trusted, Beeper renumbers them), require `type=group`, the platform prefix, the exact `verified_name` and not in `do_not_post`; skip a group already sent with the same text; upload the poster; send; read the chat back for the text; write that group's state row immediately. A group that fails any check is skipped and marked, never sent to. It never resends blind: an unconfirmed send says to read the chat first.

`--only "<exact group name>" ...` retries named groups. `--probe-only` sends to your self-chat and touches no group (Step 4). The script does not ask for approval; Step 5 does, before you call it. A changed text for a group already posted needs the "Re-post the corrected version?" question from the idempotency block above, asked before you run it.

**Exit codes:** 0 done · 1 a group failed or is unconfirmed (read the output, report, do not loop) · 2 bad input or a lock is held · 3 Beeper unreachable · 4 lid closed (open the lid, keep it open until the run ends; a launchd agent quits Beeper every 30 seconds in clamshell mode) · 5 token invalid (tell the founder to recreate it: Beeper Desktop, Settings, Integrations, Beeper Desktop API, Approved connections, the plus; the new token goes on the `BEEPER_TOKEN` line of the env file named in the config). On exits 3, 4 and 5 nothing was sent. Fix the cause once and re-run; the same error twice means stop and report, never a third try.

**In a worktree** the gitignored `.private/` is absent: set `EVENT_CHANNELS_FILE` to the main checkout's `.private/event-channels.json`.

The idempotency key in practice is `{type, group name, blurb_hash}`, because chat IDs change. The `chatID` written to the state row is the one found by name on that run.

**d. State is written by the script**, one row per group, immediately after that group. `sent_message_id` is the id of the landed message found in the read-back (the newest of your own messages containing the distinctive text).

### 7. Summary

Print:

```
Posted:                  N
Skipped (declined):      N
Skipped (verify failed): N
Failed:                  N
```

For each `verify_unavailable` or `verify_needed` group, note: "Re-trigger required — these are never auto-retried." (A transient auth drop must not become a delayed wrong-post on the next run.)

### 8. Deletion re-check (same day, and next run)

"Sent and verified" is a snapshot. Admins and bots delete later (2026-10-02: a large WhatsApp group deleted
the post hours after a clean verify). A few hours after posting, and again at the start of the next
promote run, run `scripts/events/group-check.py recheck <slug>` (exit 1 means a post was deleted; "unknown" means it has scrolled out of the messages read, not that it survived). A deleted post → report it, and set that group's entry in
`.private/event-channels.json` to `excluded` with the date and evidence, so the next event skips it.

---

## Conventions

- **Never batch status writes** — write per group immediately after send or skip. Interrupted runs resume cleanly.
- **Declined groups are never sent to** — `status: "declined"` is a hard skip, no override (mirrors `promote-whatsapp`'s convention).
- **Fail-closed verify** — no send unless verification positively confirmed group identity, platform, and display name. Absence of failure ≠ confirmation.
- **verify_needed / verify_unavailable are never auto-retried** — require explicit operator re-trigger.
- **Transport probe is mandatory** — always proves Beeper is live before any real group post.
- **Verbatim text always shown** — the exact string posted is displayed at approval; no paraphrasing.
- **Group posting is "DMs but irreversible and to hundreds"** — its guards must be stricter than the DM path, not inherited loose.
- **State is isolated from `promote-all`** — `{slug}.groups.json` is separate from `{slug}.json`.
- **Language is per-group, never inferred** — each group receives its `lang` blurb only. A missing `blurbs[lang]` is a hard stop, never a fall-back to English.
- **Links are verified live before posting** — every URL in every blurb must resolve to a final `200` (Step 3b). Group posting has no human paste-filter, so a dead RSVP link would reach hundreds silently.
- **Staleness is a token test, never a judgment call** — every resolved blurb must contain the current event's date (and venue token, if the type defines one). A reused blurb with zero unresolved placeholders is exactly the shape that must fail this check.
- **Probe binds to the text being sent, not to "a probe happened this run"** — any mid-run copy revision needs its own fresh self-chat probe before it reaches a group.
- **Verify-by-content, never by timestamp, and never resend blind** — a send is confirmed by finding the actual text in the chat, not by a moved last-activity timestamp; a connection error triggers re-verification before any retry.
- **The landed message's own id is persisted, not just "sent after X"** — `sent_message_id` (taken by `send-group-post.py` from the JSON message listing, never from a search hit's link) lets `check_event_replies.py` match replies to the specific announcement instead of to any message Slava sent in that chat afterward. Most-recent-match-at-or-after-send-time wins, so a correction re-post never anchors to a superseded post. `null` when content verification fell back to timestamp-only or no confident candidate was found.
