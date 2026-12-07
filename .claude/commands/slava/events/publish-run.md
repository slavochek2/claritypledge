---
name: publish-run
description: "Publish a Clarity trail event (run, hike, trail walk) to claritypledge.com from an AllTrails link"
when_to_use: "When creating a new trail event — run, hike, walk — from an AllTrails link."
version: 3.0.0
---

# Publish Trail Event (Run / Hike / Walk)

Publishes a Clarity trail event to claritypledge.com from an AllTrails link.

## Steps

### 1. Get the AllTrails link

If the user hasn't provided one, ask: "Paste the AllTrails trail link."

**If the user has no link yet and wants help choosing, invoke `/slava:events:select-hike`
instead of improvising a shortlist in chat.** That skill owns candidate search, the
never-again exclusions, the meeting-cafe choice, and the banner-photo ask, and it opens
every candidate in a Chrome tab rather than describing it. It hands back a link, a cafe,
a date and a photo path — the exact inputs steps 2–5 need. Do not duplicate its logic here.

If it ran, it already supplied the meeting cafe (step 4) and the photo (step 8b); take
those values and skip re-asking for them.

### 2. Fetch trail data via Claude-in-Chrome

Use `mcp__claude-in-chrome__tabs_context_mcp` (createIfEmpty: true) to get a tab, then navigate to the AllTrails URL. Use `mcp__claude-in-chrome__get_page_text` to extract:

- **Trail name** (e.g. "Phaeng Noi Waterfall Loop")
- **Distance** (e.g. "3.1 km")
- **Elevation gain** (e.g. "291m")
- **Type** (Loop / Out & back / Point-to-point)
- **Difficulty** (Easy / Moderate / Hard)
- **Rating** (e.g. "4.6")
- **Park/location name**
- **Location/city** (e.g. "Chiang Mai, Thailand" — from the breadcrumb or address)
- **Estimated time** (e.g. "5.5–6 hr" — used to derive duration)
- **Coordinates** from the schema.org JSON: `"geo":{"latitude":"...","longitude":"..."}` — use `javascript_tool` to extract from `<script type="application/ld+json">`
- **Directions link** — look for `href` containing `google.com/maps/dir` in the interactive elements. If found, use it directly. If not found, construct: `https://www.google.com/maps/dir/Current+Location/LAT,LNG`
- **"Getting there" text** from the trail description (e.g. "Park at Doi Pui Visitor Center area") — used as meeting point fallback
- **Entrance fee** — scan description and reviewer tips for fee mentions (e.g. "100 THB", "200 THB foreigners")
- **Weather warnings** — any seasonal notes (smoky season, rainy season, etc.)
- **Alert / Caution banner** — if AllTrails shows a "Caution · N alert" banner near the title, extract its text (closures, hazards, route changes). Surface it to the user even if you can't fold it into the description.
- **Trail highlights** from description (waterfalls, views, forest, villages, etc.)
- **Activity tags** — check if the trail is tagged for "Trail Running" vs "Hiking" / "Walking" — used to pick activity type

### 3. Determine activity type

Auto-detect from AllTrails activity tags:
- Tags include "Trail Running" → **Run** → title prefix "Clarity Run:", pace note in description
- Tags include "Hiking" / no running tag → **Hike** → title prefix "Clarity Hike:", no pace note (P1675, founder 2026-11-17; earlier hikes are titled "Social Hike:")
- Tags include both → default to **Hike** unless user specified "run" in their request

If ambiguous, ask once: "Is this a run or a hike?"

**The title prefix is load-bearing — do not vary it.** Three things match events
by title prefix, and all three fail SILENTLY when it drifts:
1. `/hike` and `/events/hike` resolve the next upcoming hike by title match.
2. `.private/event-channels.json` maps a title prefix to the WhatsApp/Telegram
   groups `/promote-groups` posts to — a prefix miss posts to **nothing**, with
   no error, and looks like a successful run.
3. The `hike` row in the prod table `series_aliases` (P1649) holds the same mapping for the short links.

Renaming the series from "Clarity Hike" to "Social Hike" on 2026-08-24 broke all
three at once and none of them reported it. If you change a prefix, update those
three in the same change. The 2026-11-17 rename back to "Clarity Hike" (P1675) was checked
against all three: the `hike` alias matches `%Hike%`, and the group mapping already lists both
"Social Hike" and "Clarity Hike".

### 4. Get the meeting point name from Google Maps

Navigate to `https://www.google.com/maps?q=LAT,LNG` (using extracted coordinates) via Claude-in-Chrome. Read the page text to extract the place name and address shown at those coordinates.

**If a named place is found:** use it as the meeting point.

**Verify the name Google actually uses, and copy it exactly.** Search the name
on Google Maps and read the `h1` / page title back. On 2026-08-24 the source
data said "Hmong doi family coffee" while Google's own name was "Hmong Doi Pui
Family Coffee" — three words different. Google was forgiving enough to resolve
it anyway, but a name it cannot resolve sends people to the wrong side of a
mountain, and this is the one field where being wrong costs someone their
morning. Use Google's spelling in both the title line and the link.

Build the link as an explicit **pin**: `https://www.google.com/maps/search/?api=1&query=PLACE+NAME` (URL-encoded).
Never `/maps/dir/Current+Location/...` — that is a route from wherever the
reader is sitting, not a place. (The site-side version of this bug was fixed in
`location-utils.ts` on 2026-08-24; do not reintroduce it here.)

**If no named place (raw coordinates only):** fall back to the "Getting there" text from AllTrails (e.g. "Doi Pui Visitor Center"). Use the directions link from step 2: `https://www.google.com/maps/dir/Current+Location/LAT,LNG`.

### 5. Ask the user 3 questions

Ask all in one message, and **skip any part `select-hike` already resolved** — re-asking a
question the founder answered ten minutes ago is the friction this pipeline exists to remove:
1. **Date & time?** (e.g. "Sunday 21 Jun, 9:00 AM") — skip if already provided
2. **WhatsApp group link — not a question for hikes.** Step 8c fills it from the standing hike group; ask only for other event types, and accept only a link or an explicit "no group". Never into the description.
3. **Post-activity idea?** (optional — breakfast topic, discussion theme, or skip)
4. **Banner photo?** — ask ONLY if `select-hike` did not run. A path uploads via step 8b; "skip" means the auto-generated banner stands and the photo is not raised again this run.

### 6. Compute duration

**First, branch on route type.** A **loop** brings you back to the start, so completing it is the plan. A **point-to-point** (and any **out & back** whose one-way estimate is > ~4 hr) does NOT — there's no shuttle, so completing it means doubling the distance to get back to the cars. For those, the group walks out to a self-imposed time cap, turns around wherever it is, and returns the same way — it does NOT reach the official endpoint.

**Loop (or short out & back):** derive from AllTrails estimated time, then apply the group multiplier:
- Parse the upper bound of the range (e.g. "5.5–6 hr" → 6 hrs)
- **Multiply by 1.35.** AllTrails estimates one fit walker moving steadily. This is a group that
  stops for coffee, takes breaks, waits at junctions and leaves nobody behind — it is reliably
  ~35% slower, and the founder asked for that to stop being a surprise (2026-09-07; he revised
  the figure from 1.4 to 1.35 the same day, after seeing it applied to a real trail).
- Add 30 min for the coffee stop at the meeting point, before walking starts
- Round UP to the nearest 30 min. **This is the number the description quotes**, not the event length.
- **Then add an hour of slack and round up to the next full hour — THAT is `duration_minutes`.**

**Compute both numbers from THIS trail. Never carry a previous run's figures.** The example below
uses the Sept 13 hike because that is where the rule came from — it is arithmetic to copy, not
values to reuse. A 3.5–4 hr trail: `4 × 60 × 1.35 = 324`, `+ 30` coffee `= 354` → round up to
**360 min quoted** ("6 hours"); then `360 + 60 = 420` → round up to **420 min stored**, so a 09:00
start ends **16:00**.

**The end time in the description is DERIVED, not a constant.** Print `start + duration_minutes`
for the trail in hand. "17:00" was correct for one hike on one day; a later hike with a shorter
trail that still says 17:00 is simply wrong, and it is wrong in the direction nobody checks —
the copy looks plausible and the calendar blocks an extra hour of someone's Sunday. Founder,
2026-09-07: *"lets not fix for next time 17:00 specifically."*

**Why two numbers.** The description says "6.5 hours, likely more" while the event page prints a
single hard end time from `duration_minutes`. If that end time equals the quoted figure exactly,
the page contradicts its own description and the calendar invite tells people they are free at
15:30 when the copy just told them not to count on it. The stored duration is the OUTER bound —
what someone should keep free — and finishing early is the good outcome. Founder caught this on
2026-09-07: *"if its 6.5 hours then end is probably 17:00?"*

**What the page says (founder, 2026-12-07):** the stats row carries one walking time, never a
range (`walk_time_text: "3.5 h"`, not "3-3.5 h"); the description says only *"I have blocked until
[END TIME] so nobody has to watch the clock."* No promised return time. Block generously: the
founder moved 16:00 to 17:00 on a 3.5 h walk.

Never publish the bare AllTrails figure as the event length.

**Point-to-point / long out & back (time-capped turn-around):**
- Ask the user for a walking cap (e.g. "6 hr max walking, then we turn around"). AllTrails' one-way estimate is NOT the trail time here.
- `duration_minutes` = the total event time the user wants (walking cap + breaks + optional after) — ask if unstated; do not derive it from the AllTrails estimate.

For short runs under 2 hr: use 150 min (run + breakfast).

### 7. Generate description — clone the last one, don't start blank

**Read two things first, before writing a word:**

1. `docs/events/series/social-hike.md` — the series memory. Its **Description base** is the
   shape to fill, and its rules section lists what survived founder edits (quotes with star
   ratings, no entrance fee ever, warm-jacket clause only at altitude).
2. **The most recent event in this series, from prod** — the actual last description, which
   is the real reference for tone and for anything the founder improved by hand:

```bash
KEY=$(grep -E '^VITE_SUPABASE_ANON_KEY=' .env.prod | cut -d= -f2- | tr -d '"'"'"'\'')
curl -s "https://besjtuodziykmjidubzw.supabase.co/rest/v1/events?title=ilike.Social*Hike*&select=slug,title,datetime,duration_minutes,location,description&order=datetime.desc&limit=1" \
  -H "apikey: $KEY" -H "Authorization: Bearer $KEY"
```

Write the new description by **swapping the trail-specific facts** in that last one — trail
name, park, distance, climb, walk time, highlights, quotes, cafe, meet time, date, weather —
and keeping everything else. Do not regenerate from scratch.

This is the whole point of the series file. Measured across the first two hikes: Aug 30 had
no reviewer quotes; Sept 6 added a trail quote and a cafe quote with star ratings and review
counts, at the founder's explicit request. Regenerating from a blank template would have
silently dropped that improvement on run three. **If the previous description contains
something the base does not explain, keep it and assume it was deliberate** — the founder
edits these by hand.

**If prod returns a JSON object with a `message` field instead of an array, the key is
rejected** — say so and fall back to the series-doc base alone rather than guessing.

**KISS. Hard ceiling: 150 words.** The founder cut the previous template from
350 words to 113 on 2026-08-24 with the note "cut the bullshit". What he removed,
and what must not come back:

- The "**How this works**" philosophy paragraph ("this is about time on the
  trail, not distance or finishing a route"). One clause does the same job:
  *the group paragraph in the series base (one group up to about 15, a brisk/relaxed split above).*
- Section headers for their own sake — "**The direction**", "the full route, we
  won't necessarily do all of it", "Come if you're up for it".
- **Entrance fees.** Do NOT mention a fee, an amount, or a range, even when
  AllTrails states one. The founder is not confident the fee is real or
  collected and does not want it asserted. "some cash" in the bring-list is
  fine; a number is not.
- Hedged safety trivia that a reader cannot act on (a mistaken no-entry sign,
  "expect mosquitos"). Keep a hazard only if it changes what someone packs or
  whether they come. Rain probability: keep. Real closure: keep.

Facts stay; framing goes.

**There is no template here on purpose.** The description base lives in
`docs/events/series/social-hike.md` and nowhere else — a second copy in this file drifted from it
within one session and silently dropped the reviewer quotes the series doc calls a rule that must
not be undone. Fill the base from that file; do not reconstruct it from memory or from this skill.

**After the hike — propose it, never skip it silently (founder 2026-10-23).** Fill the base's
after-hike line: where everyone waits (the end point), a dinner invitation (wording in the series base, never the word "optional"), and optionally one
evening event. Dinner: use the `Dinner:` line from `select-hike`'s handoff when it names a place
(P1571: a restaurant on the way back). Only when it says `skipped`/`none found`, or the handoff is
absent, fall back to the default: Reform Kafé, Old City (https://maps.app.goo.gl/cbxDYrcWvEE11Skn9),
around 18:30, unless the founder names another place. When the handoff has a `Regroup:` stop, replace
"split at the water break" in the base's group paragraph with "split, and meet again at <stop>".
Change nothing else in that paragraph. Never publish the `Entry:` line. For the evening event, read the private
"CM Events" Google Calendar for the hike date from 18:00 onward (the calendar
`/slava:util:cm-events-update` publishes to; use the Google Calendar MCP, fallback: ask the founder)
and offer at most two options in the review gate. Include one only when the founder picks it. No
RSVP line: the founder runs a WhatsApp poll for dinner.

**The terms line is mandatory and is not editorial.** It ships on every hike, in the founder's own
framing (2026-09-07, revised 2026-10-23): free and unguided; volunteers at the front and back only
coordinate, nobody guides; attendees are responsible for themselves; goodwill is an intention, not
an obligation; no legal or "liable" wording. Keep it to the three short sentences in the base — short enough to read, plain enough not to sound like a waiver
someone must sign. Do not soften it away, do not expand it into a legal notice, and do not let the
150-word ceiling be the reason it gets cut: cut a highlight instead.

**Do not mention the group chat in the description at all** — not the link, not a pointer to it.
The group-chat component renders right below the description and already says, in its locked
state, that registering gets you the WhatsApp invite and what the group is for. A line in the
description repeats it verbatim. End the description with the terms line instead.

**Never put the WhatsApp invite link in the description.** It goes in the registration-gated field
(step 8c) and renders as a button for registered attendees only. A raw link in the public
description hands the group to anyone who opens the page and defeats the gate entirely.

**Prose style:** no em dashes. Commas and full stops. Short sentences.

### 7.5. Review gate — show the draft before publishing

Step 8 writes directly to **prod**. Before that, show the user the assembled draft — title, date/time, meeting point, duration, and the full description — and wait for explicit approval (CLAUDE.md "draft → show → confirm → act"). Do NOT collapse draft + publish into one step. Only proceed to step 8 after the user confirms.

**For a hike, show the draft as a page, not as chat text: a test preview identical to prod, the
first time.** Insert the event row on the active TEST server (`scripts/selfhosted/run-test-sql.sh`),
start the site against test (`npx vite --port <free port>`) and open the event in the founder's
Chrome. Before he looks, make test match what prod will show, because on 2026-12-07 the map, banner
and photos were missing and had to be fixed while he watched:

- **Route map and banner are uploaded to the media bucket first** (`gs://claritypledge-story-images/...`,
  versioned names) and the row holds those URLs. The page refuses data: URLs and silently falls
  back to the bare line. The same URLs then go to prod in step 8.
- **Copy prod's `series_photos` and `series_reviews` for the series onto test** (prod anon read,
  test write), plus any new photos from select-hike 6b.
- Check the stats row against the measured track (distance, climb, walking time).

The founder approves on that page. Copy changes he makes there go to prod with the event.

### 8. Publish to prod Supabase

Read credentials from `.env.prod`:
- `VITE_SUPABASE_URL` → Supabase URL
- `VITE_SUPABASE_ANON_KEY` → for public reads only
- Service key: **only through the per-access lock** (P1239/P1316) — never `.env.local`, and not
  `supabase projects api-keys` (that needed the account-wide CLI login P1214 removed). Every write
  block below reads it in-process and raises one authorization dialog; tell the founder **Allow**,
  never "Always Allow". `scripts/create-event.ts` reads it the same way.

Host ID is always: `a99042ef-e740-446a-8734-389c8589cc17` (Slava)

Generate slug: `[social-hike|clarity-run]-[trail-name-kebab]-[YYYY-MM-DD]-[6-char-random]` — derived from the title prefix above, kebab-cased
Random suffix: `openssl rand -hex 3`

Parse datetime in `Asia/Bangkok` timezone (UTC+7). Store as ISO 8601 UTC.

Location field: **the pin URL itself**, e.g.
`https://www.google.com/maps/search/?api=1&query=Hmong+Doi+Pui+Family+Coffee`.

The event page does NOT treat this field as a label — `classifyLocation`
(`src/app/prototypes/events/location-utils.ts`) hands plain text to Google as a
search query and renders the raw string as the visible link text, which reads as
a database row. A Google Maps URL is matched first and passed through untouched,
labelled "View on Maps". The place name belongs in the description's meeting-point
line, where a human reads it. Never hardcode a city; derive from the trail.

First resolve the community this event belongs to. Use the trail coordinates from
step 2 — the venue's own position is what decides it, never the place name:

```bash
npx tsx scripts/resolve-event-org.ts "$PIN_URL" "$LAT" "$LNG"
```

`ORG_ID=` on stdout → put it in the payload below. A hike anywhere in the Chiang Mai
orbit resolves silently to `cm`; you will not be asked.

**Exit 1 with `ASK:` → stop and ask the founder which community, then pass the slug
they name.** That happens when the trailhead is more than 150 km from Chiang Mai —
i.e. this is not a Chiang Mai hike at all. Never pick one to keep the run moving: an
event filed into the wrong community is silent, and is found weeks later by noticing
a group page looks wrong. Rule and rationale: `docs/events/org-defaults.md`.

POST to `/rest/v1/events` using Python (not shell heredoc — interpolation fails):
```python
import json, subprocess
payload = {
    "slug": "...",
    "title": "[Clarity Hike|Clarity Run]: [TRAIL NAME]",   # prefix per step 3
    "description": "...",
    "datetime": "[ISO 8601 UTC]",
    "duration_minutes": COMPUTED_DURATION,
    "timezone": "Asia/Bangkok",
    "location": PIN_URL,   # the Google Maps pin URL itself — see the note above; never plain text
    "host_id": "a99042ef-e740-446a-8734-389c8589cc17",
    "max_attendees": None,
    "status": "upcoming",
    # Without this the event is "loose": it shows on no group's Events tab. That was
    # missed once, on the 2026-09-13 hike. Use the ORG_ID printed above — never a
    # UUID pasted from memory. See docs/events/org-defaults.md.
    "org_id": "<ORG_ID from the resolver above>",
    # P1403: hikes only — omit these keys for a Clarity Run (it keeps today's layout).
    # series_slug selects the hike layout and attaches the series' reviews + photos.
    # It is a stored key, NOT the title prefix — set it on every Social Hike.
    "series_slug": "social-hike",
    # P1403: the stats strip. Snapshot of step 2 + select-hike's walk, never parsed from
    # the description. Numbers as numbers; omit any key you could not read (that stat hides).
    "hike_details": {
        "distance_km": 11.7,             # step 2 Distance, number in km
        "elevation_gain_m": 539,         # step 2 Elevation gain, number in m
        "route_type": "Loop",            # step 2 Type: Loop / Out & back / Point-to-point
        "walk_time_text": "4–4.5 h",     # step 2 Estimated time, as displayed
        "difficulty": "Moderate",        # step 2 Difficulty
        "meet_walk_minutes": 12,         # select-hike's MEASURED cafe -> trailhead minutes
        "meet_walk_url": "https://www.openstreetmap.org/directions?engine=fossgis_osrm_foot&route=...",  # select-hike's OSM foot-route link
    },
    # P1403: optional route geometry. ONLY from OpenStreetMap ways (e.g. an Overpass query for
    # the trail's relation/ways), as a GeoJSON FeatureCollection of LineStrings, optionally plus
    # Point features with properties {"kind": "meet"} / {"kind": "start"}. NEVER AllTrails
    # geometry (copyright invariant). No OSM data for the trail -> omit the key; the map hides.
    # "route_geojson": {...},
}
subprocess.run(["curl", "-s", "-X", "POST", url, "-H", ..., "-d", json.dumps(payload)], ...)
```

**Hike stats come from structured fields, not prose (P1403).** If `select-hike` did not run,
`meet_walk_minutes` / `meet_walk_url` are omitted rather than estimated — the same "measured,
never estimated" rule select-hike applies. Reviews and past-hike photos are NOT set here: they
live in `series_reviews` / `series_photos` keyed by `series_slug` and appear on every hike
automatically; never paste a review into the description.

**Always use Python `json.dumps()` for the payload** — shell variable interpolation breaks multi-line descriptions.

### 8b. Banner photo (only if one was supplied)

The event page has **no custom-upload control** — its "New banner" UI offers Unsplash search
and AI regenerate only (confirmed 2026-08-31). A supplied photo goes in through storage:

```bash
./scripts/event-photo-prep.sh "$SLUG" "<local photo path>"
```

Capture the `PUBLIC=` URL and PATCH the event row's `banner_url` to it (same prod-patch shape
as `re-create-event` step 9).

**Then verify the crop at desktop AND 375 px before any promotion runs.** Faces near the top
of a wide crop get cut, and on 2026-08-31 this was only caught after the banner was live —
adjust the crop offset and re-upload until every face is intact. Fixing it after five
platforms already have the image means re-doing all five.

**If no single crop reads well at both widths** (small faces spread across a wide banner —
the same shape as the 2026-08-31 incident), set a phone-specific variant instead of fighting
the crop offset: `events.banner_mobile_url` (P1354), hand-set via `PATCH
/rest/v1/events?id=eq.<id>` (same shape as the `banner_url` patch above), shown by
`BannerDisplay` only below the 768px breakpoint. `banner_url` and its desktop crop are
unaffected. No generator or upload UI supports it — compose it yourself from the same source
photo/art.

Note `event-photo-prep.sh` skips the upload when an object already exists at that path
(idempotent HEAD check) — when replacing a banner with a new crop, confirm the storage object's
dimensions actually changed rather than trusting the script's success line.

If no photo was supplied, skip this step entirely.

**Resolution gate — check before cropping, upscale when short.** The desktop banner needs a
source at least **2880 px wide** (a 1440 px screen at 2x); the mobile one at least 1600 px. Chat
photos (WhatsApp, Telegram) arrive at ~1536 px, so they fail it and look soft on a laptop; the
2026-10-11 banner shipped that way. When `sips -g pixelWidth` reports less, upscale the source once
with Nano Banana Pro (`gemini-3-pro-image-preview`, the photo as `inline_data`, `imageSize: "4K"`,
the source's own aspect ratio, prompt: *same photo, only more resolution, add or move nothing*),
compare it side by side with the original (same people, same poses), then crop both banners from
the upscaled file. **Upscaling changes the pixels, never the shape:** every event banner uses
the site's standard height (192px on phones, 256px on desktop; founder 2026-10-04, *"retain
standard"*), so crop to that shape and never make a banner taller to fit a photo. Desktop
**2880x512** (5.6:1, a 1440px screen at 2x); mobile **1600x820** (about 2:1). Leave headroom
above the heads; a 5.6:1 strip of a group usually reads heads to chest.

### 8c. Group chat link — the gated field, never the description

**Required. A hike is not published until this row exists or the founder said "no group" in so
many words.** Hikes share one standing WhatsApp group (every hike from 6 Sep to 8 Nov used the
same invite). So: read `group_chat_url` from the most recent earlier hike that has one in
`event_private_info`, check the invite page still loads, say in one line "Using the standing hike
group link from <event>", write it, and read it back (below). For other event types, use the link
the founder gave in step 5. Why: the 6 Dec hike was created early, this step was skipped as
optional, and registered people had no button; one asked after the hike how to join.

**Never say you have a link you have not just read from `event_private_info`.** On 2026-12-07 the
agent told the founder it had the 6 Dec link "in the posting records"; those records list groups
posted into, not invite links.

Write it to `public.event_private_info`, keyed by the new event's `id`:

In-process, so the key never reaches a command's argv (the earlier `subprocess.run(["curl", ...])`
form put it there, visible to every process via `ps`). One authorization dialog — **Allow**, never
"Always Allow"; a declined dialog raises and nothing is written.

```python
import json, sys, urllib.request
sys.path.insert(0, "scripts/lib"); from keyring import require
K = require("PROD_SUPABASE_SERVICE_ROLE_KEY", reason=f"publish-run: group chat link for event {EVENT_ID}")
payload = {"event_id": EVENT_ID, "group_chat_url": GROUP_CHAT_URL}
req = urllib.request.Request(
    f"{URL}/rest/v1/event_private_info",
    data=json.dumps(payload).encode(),
    headers={"apikey": K, "Authorization": f"Bearer {K}", "Content-Type": "application/json",
             "Prefer": "resolution=merge-duplicates"},
    method="POST",
)
urllib.request.urlopen(req).read()
```

`event_id` is the table's primary key, so `merge-duplicates` makes a re-run an update rather than
a duplicate-key error.

**Why a side table and not a column.** `public.events` is world-readable and every read runs
`select('*')`, so a link stored there ships to every visitor's browser whether the UI renders it or
not. `event_private_info` has its own RLS: it returns zero rows to anyone who is not the host or a
registered attendee. **The gate is the database, not the UI** — which is exactly why the link must
not also appear in the public description.

**What the attendee sees.** After registering, the event page shows a branded button — "Join
WhatsApp group", coloured and labelled per provider, derived from the link's host. Before
registering they see a locked state that says the link exists and why to register, never the link
itself.

A dead invite (rotated or revoked) gives registered attendees a broken button, which is why the
invite page is loaded before the write. If it is dead, ask the founder for the new one.

**Verify before promoting.** Read the row back and confirm `group_chat_url` is set:

A read, so it holds no write credential — the read-only helper (P1316):

```bash
python3 scripts/supabase-readonly-sql.py --env prod \
  "SELECT event_id, (group_chat_url IS NOT NULL) AS has_link FROM public.event_private_info WHERE event_id = '$EVENT_ID'"
```

An empty array means the write silently failed and the button will not render — a successful curl
exit code is not evidence the row exists.

### 8d. Social Hike skin (hikes only)

For a Social Hike, set the skin fields on the event row — `series_slug`, `hike_details`, `route_geojson`, and the rendered route map. What each one is and where it comes from lives in [social-hike.md § Social Hike skin](../../../../docs/events/series/social-hike.md#social-hike-skin--the-event-page-format-p1403); follow it rather than restating it here. Prod patch shape is the same as step 8b.

**Checklist — each line is a mistake the 2026-10-11 hike made before the founder caught it:**

- [ ] **Route = the AllTrails GPX**, exported in the founder's Chrome (⋯ → *Export map file* → *GPX Track* → *Export*; it lands in `~/Downloads` on the first click). Always through Claude in Chrome in the founder's own Chrome (founder, 2026-11-11). **If the export shows a paid-plan wall** (2026-11-10: "Start your free trial, THB 800/year"), never start a trial: say so, then rebuild the loop over OpenStreetMap paths with brouter, following the AllTrails map shape, and show the founder the rendered map before it goes on the page. Never a stand-in or hand-drawn line. Render it with `node scripts/hike-route-map.mjs`, then compare the shape with the AllTrails map thumbnail (spurs and side trips included) before publishing.
- [ ] **Cafe name in Latin script** everywhere (`meet_name`, description, blurb); the Thai name once, in brackets, in "Where we meet".
- [ ] **Description repeats no number the page shows** (distance, climb, walking time, loop, difficulty) and does not call the day a "morning" hike.
- [ ] **Banner at the standard height**, cropped 2880x512 / 1600x820, upscaled first if the source is under 2880px wide (step 8b).
- [ ] **No reviews or photo blocks in the description** — they live in `series_reviews` / `series_photos` and show on every hike.

Then open the page at 375px and desktop and confirm the stats row, the map tile, the route map (real shape) and the reviews render — a missing field hides its section silently.

**Keep the founder out of the loop where nothing needs him:** do every prod write for the hike
(event row, skin fields, banner, series rows) in **one** script with **one** keyring read, so he
answers one Allow dialog per run, not one per field (2026-10-04 cost him seven). Show him the
finished page once, after the checklist passes, not intermediate states. Ask only for what is
his: copy he wrote, the photo set, and the publish click.

### 9. Open the event page

Navigate the Chrome tab to: `https://claritypledge.com/events/[SLUG]`

Take a screenshot and report the URL to the user.

---

## Notes

- **Directions link priority:** AllTrails directions link → `Current+Location/LAT,LNG` → raw Maps coords. Never just `?q=LAT,LNG` (that shows the pin but doesn't route from the user's location).
- **Duration** is derived from AllTrails estimated time, not hardcoded.
- **Timezone** is `Asia/Bangkok` for all Thailand events.
- **Location field** is derived from the trail — never hardcoded to a city.
- **Activity type** drives title prefix, description language, and what-to-bring list. The prefix is also what the short links and group-promotion config match on — see step 3.
- **Entrance fee** — do NOT publish one. See step 7: the founder does not want a fee amount asserted, even when AllTrails states one.
- **Payload encoding** — always use `json.dumps()` in Python; shell heredocs silently fail with multi-line descriptions.
- **Duplicate check** after publish: query prod for events with the same title created in the last 5 min.
- Reference `docs/events/process.md` for event type context.
