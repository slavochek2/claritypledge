---
slug: social-hike
# P1675, founder 2026-11-17: events before it are titled "Social Hike: …"
title_prefix: "Clarity Hike"
title_format: "{prefix}: {trail_name}"
cadence: weekly
day_of_week: sunday
time_local: "09:00"
timezone: Asia/Bangkok
duration_minutes: 270
host_id: a99042ef-e740-446a-8734-389c8589cc17
default_location: "{cafe_pin_url}"
short_link: hike
sola_group: 4seas
register_cta: "RSVP:"
# 140-char Eventbrite cap. Measured WITH the resolved {short_url} incl. its ?d= suffix: 135.
# The link used to be hardcoded and bare (132 chars) — which unfurled a cached preview of an
# OLDER hike on any platform that caches by posted URL (observed: Telegram). See promote-all.md § "Short-link cache-buster".
# Only "first" was dropped from the original wording: keeping it measures 141, one char over.
# Do not re-lengthen without re-measuring the RESOLVED string.
# P1675: "Everyone welcome." (17) became "Short intro first." (18): 136 with the resolved link.
promo_summary: "Morning hike near Chiang Mai. Coffee at the meeting point, then a relaxed walk. Short intro first. RSVP: {short_url}"
todo_today_join_type: walk-in
todo_today_exchange: free
todo_today_tags: ["Hiking", "Nature Walk", "Community", "Coffee"]
todo_today_category: "Sports & Fitness"
---

# Operational notes (prose, not parsed)

**This series changes its trail every week.** That makes it unlike the other series docs
here: the frontmatter above is what stays constant, and everything trail-specific
(`{trail_name}`, `{cafe_pin_url}`, distance, climb, quotes) is resolved per occurrence by
`/slava:events:select-hike` and `/slava:events:publish-run`.

## Why this file exists

Before it, the hike had no series doc at all. Two consequences, both real and both measured
on 2026-08-30 and 2026-09-06:

1. The **event description** was rebuilt from a blank template every run, so every wording
   improvement was discarded. The Sept 6 description added AllTrails reviewer quotes and
   star ratings to both the trail and the cafe. The Aug 30 one had neither. Without this
   file, run three starts from the template again and loses both.
2. The **platform promo blurb** had no `## Promo blurb` block to read, so the promotion
   stage fell through to its generated fallback on every single run — while the WhatsApp
   and Telegram group blurbs, which *do* have a saved home, carried over cleanly in four
   languages. One of three copy surfaces had memory.

## Description base — start here, don't start blank

`publish-run` builds the description from this shape, filling the bracketed fields from the
chosen trail and cafe. It is the Sept 6 description generalized — the best version so far,
which is the point.

**No numbers the page already shows** (founder 2026-10-04, after an Opus + Gemini review): on
a Social Hike page the stats row carries distance, climb, walking time and loop type, and the
line under the title carries the difficulty. The description never repeats them; it says what
the stats cannot (where it starts, what you see, how we walk). Not "morning" either: the day
runs into the afternoon. Walking time is the AllTrails estimate; breaks and the cafe walk are
the "Plan for up to …" sentence, not the stats.

```
Sunday day hike. Everyone welcome, bring your friends and family. Part of the [Clarity Practice Community](/groups/cm). Everyone does a short introduction before the hike, online or at the cafe.

## The route

[2-3 SENTENCES FROM THE DRAWN TRACK: where it starts, what you pass, the high point and its altitude.]

[ONLY FOR A ROUTE WE DREW OURSELVES: "New route for us, so expect a bit of route finding."]

## Where we meet

**[TIME] at [CAFE NAME]** ([THAI NAME]), [WHERE]. Coffee first, then a [N] minute walk to the trail.

*[CAFE NAME], [RATING]★ over [N] reviews:*

> [BEST CAFE QUOTE]

**Need a ride, or have free seats?** After registering, post it in the Event chat ("Offer seats" or "Find a ride"). Sharing is cheaper.

## What to expect

We aim for the full loop, but the mountain decides. [ONE ACTIONABLE CONDITION, e.g. "It is cool up on the ridge in December."] I have blocked until [END TIME] so nobody has to watch the clock. [SHORTER-WAY OPTION, e.g. "Had enough after Kew Fin? The ridge back to the village is the shorter way home."]

If we are fewer than 15, we walk as one group. If more come, we warm up together, then split into two groups and meet again at [STOP] (marked Break on the map). Prefer your own pace? Go ahead, with the route on your phone, and tell someone.

## [Lunch|Dinner] after the hike

We finish where we started, [WHERE]. Then join us for [lunch|dinner] at [PLACE], [HOW FAR], to talk about the hike, future hikes, the community, or anything else. [Directions]([MAP_URL])

*[PLACE], [RATING]★ over [N] reviews:*

> [BEST QUOTE]

## What to bring

- [x] Before Sunday: Mapy.com with [OFFLINE REGIONS] saved offline ([Android](https://play.google.com/store/apps/details?id=cz.seznam.mapy), [iPhone](https://apps.apple.com/app/id411411020))
- [x] Dog food for the hungry dogs on the way
- [x] Grippy trail shoes
- [x] Long trousers, for the grassy and overgrown stretches
- [x] 2L water and snacks
- [x] [Warm layer — only at altitude]
- [x] Rain jacket, cap, sun cream, mosquito spray
- [x] Cash and a power bank

*Not a commercial or guided hike: nobody charges, and volunteers at the front and back only help keep the group together. We are all adults looking after ourselves. I try to make it a good day for everyone, but I am not responsible for anyone.*

*Photos: share your pictures in the group. I may use group photos to promote future hikes. Tell me if you prefer not to be in them.*
```

**This base is the 2026-12-13 Mae Kampong description as the founder finished it by hand on
2026-12-07.** What he changed, so it is not undone: the community intro line with its link and the
one-sentence introduction (no claim about when or how the intro happens; the product decides that);
the fewer-than-15 group sentence; "blocked until" with no promised return time; "New route for us"
instead of explaining OpenStreetMap; sun cream and long trousers; terms and photos lines last.

**Rules that survived founder edits — do not undo them.**

- **Reviews are ordered by predicted appeal to a newcomer, not by date.** Whenever a quote is added, re-rank all approved quotes and rewrite `series_reviews.sort_order`. Rank first what answers "why this group, and will I fit in?": concrete, warm, specific. Rank later anything abstract or that carries a complaint. This is a judgement, so name the order to the founder; no attendee data backs it yet. Founder, 2026-11-01.
- **Gallery videos carry background music instead of their original audio**, old and new, faded out at the end. Upload under a new file name. Founder, 2026-11-01.
- **Every video gets its own newly generated track that fits its mood, never reused across videos.** Generate it with Lyria (`lyria-3-clip-preview`, Gemini API key, an instrumental prompt describing the clip). Founder, 2026-11-10: *"each time its new track generated that fits ... otherwise boring always hear same part of same track under any video"*.
- **Dog food is on every bring list.** Founder, 2026-11-11: *"dog food always because there are often dogs there"*.
- **The opening is the community line in the base above** (founder 2026-12-07, replacing the 2026-11-17 P1675 opening). It links the Clarity Practice Community and says everyone does a short introduction, online or at the cafe. Never promise what happens after registering beyond that; read the registration flow before describing it.
- **"What to bring" is a tick-box list (`- [x]`), shortest wording, apps first, dog food second, the obvious last.** One app line, not a "Before Sunday, on wifi" paragraph that repeats itself; a power bank, not "a charged phone". Founder, 2026-11-11: *"Redundant, can we shorten to minimum?"*
- **The dinner place gets a quote too**, with its Google rating and review count, exactly like the trail and the cafe. Founder, 2026-11-11: *"for the dinner maybe we should also say stars ... like we did for cafe"*.
- **Few near-duplicates in the gallery.** One or two shots per scene, never several of the same waterfall. Founder, 2026-11-11.
- **Every stop is a meeting point for all groups.** Groups split after the warm-up, meet at the break to hang out together, meet again at any further stop such as a waterfall, then at dinner. Name each stop in the group paragraph and pin it on the map. Founder, 2026-11-01.
- **The closing section is headed "Dinner after the hike"** when there is a dinner.
- **Route maps show walking direction with arrows.** `scripts/hike-route-map.mjs` draws them from the coordinate order, so check that order matches the planned direction. Founder, 2026-11-01.
- **Dinner is an invitation, never "optional".** It closes the day: people talk about the hike, future hikes and the community. Founder, 2026-11-01: "optional" reads as a reason to skip, and it is not about being hungry.
- **The banner photo is also in the gallery, as the last photo of that upload batch.** Founder, 2026-11-01.
- **Gallery photos are at most about 1400 px and 500 KB where the photo allows.** Measured 2026-11-01: a 4032 px, 2.4 MB photo displayed 224 px wide. A new file name is required, because bucket objects are cached for a year.
- **Describe the route from its drawn track, not from AllTrails' label.** See `select-hike` step 5a. On 2026-11-08 "Loop" was really a loop with a 2 km tail, and three descriptions were wrong before the map showed it.

- **Hard ceiling 150 words.** The founder cut the template from 350 to 113 words on
  2026-08-24 with the note "cut the bullshit."
- **Quotes are the improvement of 2026-09-06 and are now part of the base.** One for the
  trail, one for the cafe, each with its star rating and review count, each pulled from
  AllTrails / Google Maps reviews. Founder's own instruction: *"take some great descriptions
  from all trails, some quotes, best quotes... so people have a taste for where we meet and
  also the trail. Exclude things that make it sound too hard or too shitty."* Pick genuinely
  positive, concrete quotes; never a hedged or discouraging one.
- **Never state an entrance fee** — no amount, no range, even when AllTrails gives one.
  "some cash" in the bring-list is the only permitted form.
- **Warm jacket only when the trail gains real altitude** (founder added it for Doi Pui:
  *"bring warm jacket because on higher altitude its usually a bit colder"*). Drop the
  clause on low trails.
- **The photo line ships on every hike, right after the terms line.** Founder, 2026-10-04: *"people are welcome to take photos and videos and then send it in the group ... by participating in the hike, they allow for use of the photos for next hike promotion. And if they don't want it, they can let me know and I will opt them out."* It is the notice that makes using identifiable group photos in promotion (P1403) fair. Never ship a photo with an identifiable child, notice or not.
- **The terms line ships on every hike and is not optional.** Free, unguided; volunteers at the
  front and back coordinate, nobody guides (founder 2026-10-23, after groups reached 27 sign-ups:
  split into brisk and relaxed above 15, a lead and a sweep each); attendees responsible for
  themselves; goodwill stated as an intention rather than an obligation. No legal or "liable"
  wording: a page line is not a waiver, and it breaks the tone below. Founder's framing, 2026-09-07: *"out of goodwill I try to make sure people
  feel happy, but this is my personal ambition and not an official responsibility"* and
  *"I'm one of them, equal. We are all adults taking care of ourselves."* The equality clause
  is the load-bearing half — the line must read as a participant describing a walk, never as an
  organiser disclaiming liability. Three short sentences,
  no more — it must read as a plain statement, not a waiver. If the 150-word ceiling bites, cut a
  highlight, never the terms.
- **The WhatsApp invite link never appears in the description.** It is written to the
  registration-gated field (`event_private_info.group_chat_url`, P1194) and renders as a
  "Join WhatsApp group" button for registered attendees only. A raw link in the public description
  hands the group to every visitor and defeats the gate. The description carries only the one-line
  pointer above, which is also a reason to register. That line is not invented here — it is the
  wording the founder shipped by hand on the 2026-09-06 event; keep it.
- **Two duration numbers (wording superseded 2026-12-07: the stats row shows one walking time and the description says only "I have blocked until [END TIME]"; the computation below still sets the end time).** The description quotes AllTrails'
  walk time × 1.35 plus 30 min for coffee, rounded up. The event's stored duration is that plus an
  hour of slack, rounded up to the next full hour — the OUTER bound, what someone should keep
  free. A hard end time equal to a figure the copy calls "likely more" contradicts itself, and the
  calendar invite is the version people actually plan around (founder, 2026-09-07: *"if its 6.5
  hours then end is probably 17:00?"*). Name both in one sentence and let finishing early be the
  good outcome. **Say which number is which:** "the hike takes about X, plan for up to Y". The
  old "Plan for X of hiking, likely more" was read as ambiguous (founder, 2026-09-14: *"maybe
  better say the hike is supposed to take X, but plan up to 7.5"*).
- **Recompute both numbers every run; never reuse last week's.** The multiplier is 1.35 (revised
  down from 1.4 on 2026-09-07) and the end time is `start + duration_minutes` for the trail in
  hand. The Sept 13 hike's "6.5 hours" and "17:00" belong to that trail alone. A shorter trail
  that still quotes them reads perfectly plausibly and is silently wrong — nobody re-derives a
  number that looks right, which is exactly why it has to be derived rather than carried. Founder,
  2026-09-07: *"lets not fix for next time 17:00 specifically."*
- **Flexibility is the promise, not a fixed route.** Replace any "we turn back whenever people have
  had enough" phrasing with the adapt-to-the-mountain framing above, and always name the
  shorter-walk option explicitly. Founder, 2026-09-07: *"we try to walk around the distance we
  want. If there are sections that are not working well we just take a slightly different path.
  There are many paths, so expect to be flexible. We adapt to the environment."* And: *"if there
  are people who want to make a shorter hike that's totally ok with me, they can cut it short any
  time if tired."* Frame it as a feature of the walk, never as an apology or a warning.
- **Keep the two promises separate — they are about different people.** "We wait" applies to
  whoever wants to keep walking; "leave early" is a free choice for whoever doesn't. Collapsing
  them into one line like *"turn back whenever you like, nobody is left behind"* contradicts
  itself: it offers you the exit and then calls taking it abandonment (founder, 2026-09-07 — *"we
  dont leave behind those who want to walk, not those who want to make shorter path"*). Two
  sentences, one per promise, and let leaving read as a decision rather than a failure.
- **Write it the way Pinker's *The Sense of Style* asks: classic prose, a window onto the thing.**
  Point at the mountain, not at the writing. Cut every "come expecting to", "it is worth noting",
  "we stay flexible" — metadiscourse about the walk instead of the walk. Prefer the concrete
  subject doing the acting ("the mountain decides") over the abstraction ("adapt to the
  environment"). Cut hedges that add no information. Shorter is the test: the 2026-09-07 rewrite
  said more in 65 words than its predecessor did in 95.
  The commonest offender is a sentence whose only subject is the sentence before it. *"Turn back
  whenever you like. That is a choice, not a problem."* — the second adds no fact and quietly
  implies someone might have thought it was a problem. Founder, 2026-09-07: *"not sure what is its
  value."* Give the permission once, plainly, and stop.
- **The description does NOT mention the group chat at all. The terms line ends it.** `EventDetail`
  renders the group-chat block immediately after the description and before the RSVP block, and
  that block ships its own copy in both states — the locked one reads *"Register and you'll get an
  invitation to our private WhatsApp group, right here. Last-minute changes, questions, and
  getting there. If you need a lift, just ask."* (One line for every in-person event since
  2026-09-11. Since P1811 the hike's rides go to the Event chat, not WhatsApp; WhatsApp is a small link for last-minute news.) A pointer line in the description is that same sentence
  twice, back to back, which is how it read on 2026-09-07 before it was removed. Let the component
  speak; end the description with the terms.
- No em dashes in the prose. Short sentences. Facts stay, framing goes.

**Roles and messages for hikes above 15 people** (co-organizer, welcomer, lead, sweep, transport
lead) live in [social-hike-roles.md](social-hike-roles.md). They are sent by hand in WhatsApp,
never published in the description.

## Social Hike skin — the event page format (P1403)

Every Social Hike publishes in this skin; `publish-run` step 8d sets it. The founder named it on
2026-10-04: *"use this latest format ... let's call it social hike skin."* The page reads like an
AllTrails trail page but stays a community event: who organises it, real photos from our hikes,
then the trail facts.

**Top to bottom:** banner → title → `Organized by <org>` → swipeable
photos from past hikes (the route map is the second tile) → stats row (big number, small unit:
distance, climb, time, loop/out-and-back icon) → date, `Meet at <cafe>` → description, with the
route map and the **Reviews** row inside its "The route" section, before "Where we meet".
Every photo, the map, and any image in a description open full size on tap.

**What a run writes (all on the event row, nothing in the description):**

| Field | Value |
|---|---|
| `series_slug` | `social-hike` (selects the skin; never inferred from the title) |
| `hike_details.distance_km` · `elevation_gain_m` · `route_type` · `walk_time_text` · `difficulty` | from the trail DB / AllTrails page |
| `hike_details.meet_name` | the cafe name **in Latin script**, shown as "Meet at …" (see the cafe-name rule below) |
| `hike_details.meet_walk_minutes` · `meet_walk_url` | the cafe→trailhead walk (OSM directions link) |
| `hike_details.route_map_url` | `node scripts/hike-route-map.mjs route.geojson out.jpg`, uploaded to `gs://claritypledge-story-images/hikes/<slug>/route-map.jpg` |
| `route_geojson` | the trail line plus `Point` features with `properties.kind` = `start` / `meet`. **The line is the AllTrails track itself:** on the trail page (founder's logged-in Chrome) open ⋯ → *Export map file* → *GPX Track* → *Export*; the file lands in `~/Downloads` on the first click even though the dialog then shows its menu again. Convert `<trkpt>` points to a LineString; `start` = first point, `meet` = the cafe pin. Never draw a stand-in route (2026-10-04: the first live map used one and the founder caught it). |

**Cafe name in Latin script, always** (founder 2026-10-04: *"nobody can read"* a Thai-only name).
Use the cafe's own English or romanised name from its Google Maps, Wongnai or social listing
(e.g. "Por Huay Lake View Cafe" for ร้านกาแฟผ่อห้วย). If it has none, romanise it and add what it
is ("Por Huay, the lakeside cafe"). The Thai name appears once, in brackets, after the first
mention in the description, so a taxi driver can be shown it; `meet_name`, `{cafe_name}` in the
blurb and every other mention use the Latin form. The Google Maps link may keep the Thai query.

**Series content, not per event:** reviews (`series_reviews`) and photos (`series_photos`) belong
to the series and show on every hike. Add a review as a row linked to the reviewer's profile
(`author_profile_id`) so the card shows their avatar and links to them; never paste reviews into
the description (the old "From a regular" block is retired). New photos: strip metadata
(`ffmpeg -map_metadata -1`), upload under `hikes/social-hike/`, add a row with an `alt`; social
shots first. Faces of people who have not agreed are the founder's call, never the agent's; no
children. Pick what makes a stranger want to come: groups, smiles, views, friendly animals
(the elephants stayed). Nothing that could put someone off: the founder removed a snake photo
on 2026-10-04.

**Videos (P1517):** a `series_photos` row with `media_type = 'video'` shows as a tap-to-play tile
(`storage_url` = the mp4, `poster_url` = a jpg poster, both required and both on the bucket). Per clip:
at most 8 MB, 30 s, 720p; `ffmpeg -map_metadata -1`, H.264/AAC, `-movflags +faststart`; extract a
stripped jpg poster from a real frame, never the first (phone clips often open on a black frame): `ffmpeg -ss 2 -i clip.mp4 -map_metadata -1 -frames:v 1 -vf thumbnail=60 poster.jpg`, then look at it before uploading. Upload by hand to `hikes/social-hike/<name>-vN.mp4` and
`<name>-vN-poster.jpg` with the P1336 convention (versioned names, one-year `cache-control`, confirm an
HTTP 206 on a range request; see `features/done/2026-06-10/p1336_registration_carries_opt_in_prep_and_survey.md`),
then insert the row with an `alt`. Order: the gallery starts with photos and videos are mixed in after the first few (founder 2026-10-20), so give a video a `sort_order` after the first photos; the page also moves the first photo ahead of any leading video. A tap opens the clip full-screen with sound. The same face and consent rules apply.

## Banner from a group photo — the recipe, so it is not re-derived

The event page renders the banner at about **5.85:1** on desktop (1497x256) and **1.95:1** on
mobile (375x192), `object-fit: cover`, centred. A portrait group photo cannot fill either without
cutting people: a naive upload on 2026-09-07 sliced everyone at chest height and removed the
kneeling person from the frame entirely.

**What works:** crop a horizontal band that contains every face with headroom, then pad left and
right with a blurred copy of the same photo out to the desktop ratio. Faces survive both widths;
only the blurred fill is lost on mobile.

```bash
# SRC is the prepped photo. Adjust the crop Y offset until every face has headroom.
ffmpeg -y -i "$SRC" -filter_complex "\
[0:v]crop=1440:560:0:915[fg];\
[0:v]scale=3276:-1,crop=3276:560:0:ih/2-280,boxblur=34:2,eq=brightness=-0.04[bg];\
[bg][fg]overlay=(W-w)/2:0[out]" -map "[out]" -frames:v 1 -q:v 2 banner.jpg
```

Upload with `x-upsert: true` — `event-photo-prep.sh` skips an object that already exists, so a
re-crop uploaded through it silently does nothing.

**Wide landscape photo, people spread across it (2026-12-27 hike):** use the photo's full width and
a band tall enough to show the seated people to the waist, not only their faces. When that band is
too narrow for 2880x512, extend **one** side by mirroring a strip of plain scenery (hills, sky).
Mirroring the side with trees shows as an obvious double. In that photo: 4032 px wide, an 800 px
band, 468 px mirrored on the right. Founder on the tighter crop: *"faces on banner a bit cut"*.

The phone banner is also the picture on the event card and in shared links (decisions.md 2026-12-14),
so compose it with everyone in it.

**Then look at it at both widths before promoting.** The founder's requirement is that no face and
no person is cropped out; a successful upload is not evidence of that.

## Promo blurb (external platforms)

<!--
Single source of truth for todo.today / Facebook / Luma descriptions. promote-all reads this
block, resolves placeholders, and passes the result to each platform sub-skill, which applies
ONLY platform formatting. Edit here to change all platforms at once. Placeholders:
  {short_url}     → claritypledge.com/hike?d=<YYMMDD event date>  (bare-domain form; auto-redirects to
                    the latest hike; the ?d= cache-buster is MANDATORY — a bare short link
                    unfurls a cached preview of an older hike on Telegram/WhatsApp/FB/Sola.
                    Canonical rule: promote-all.md § "Short-link cache-buster")
  {register_cta}  → the register_cta frontmatter value
  {trail_name} {park} {distance} {type} {elevation} {walk_time} {highlights}
  {cafe_name} {area} {meet_time} {date} {duration}
  {after_hike_line} → the event page's dinner line as plain text, e.g. "Then join us for dinner,
                    18:30 at Reform Kafé in the Old City." Omit the line if the page has none.
Keep it plain text (no markdown) — the most restrictive platform wins.
Founder, 2026-11-28: the link appears ONCE, at the bottom; no packing list (the event page has it);
dinner is one line.
-->

```
Morning hike this Sunday, {date}. For people who do a short introduction first, no hiking experience needed.

{trail_name}, in {park}
Meet {meet_time} at {cafe_name}, {area}. Coffee first, then we walk to the trailhead. Plan for about {duration} total.
{distance} {type}, {elevation}m of climb, about {walk_time} of walking. One group up to about 15 people, a brisk and a relaxed group if more come. Cut it short whenever you like.
{highlights}
{after_hike_line}

{register_cta} {short_url}
```

**Freshness guard (mechanical, not a judgement call).** Before this blurb goes to any
platform, assert the resolved text contains the current event's date string and the current
`{cafe_name}`. If either is missing, stop — the text is carried over from a past hike. This
mirrors the staleness check the group blurbs already run, and exists for the same reason:
saved copy is the thing that compounds, and also the thing that can silently describe last
month's trail. A stale blurb has zero unresolved placeholders and passes every other check.

## Link discipline

`{short_url}` (which resolves to `claritypledge.com/hike?d=<YYMMDD>`) is the only
destination, and it appears twice — once at the top,
once as the closing CTA. The short link auto-redirects to the newest hike, so never hardcode
a per-event slug in saved copy. Since P1649, `/hike` and the short-link redirect resolve through
`resolve_series_alias`, whose hike rule is `%Hike%`, so they survive a prefix change; the
group-chat mapping (`.private/event-channels.json`) and `promote-all` match both "Social Hike" and
"Clarity Hike", and `publish-run` and `re-create-event` carry the prefix themselves (P1675, the
2026-11-17 rename back to "Clarity Hike"). Before P1649, three things matched this series by its
exact title prefix (`/hike` resolution, the group-chat mapping, and the short-link redirect) and all
three failed silently if the prefix drifted. Renaming "Clarity Hike" to "Social Hike" on 2026-08-24 broke
all three at once with no error.

## Cancellation playbook

1. Set `status = 'cancelled'` on the event row (UPDATE, not DELETE — state env per `.claude/rules/db-access.md`).
2. Post in the coordination WhatsApp group.
3. The event page renders the cancellation banner automatically.
