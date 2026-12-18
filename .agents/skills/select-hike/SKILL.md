---
name: select-hike
description: "Pick the next hike and its meeting cafe by opening candidates in Chrome for the founder to choose from — never by listing them in chat"
when_to_use: "At the start of a hike run, before /publish-run. Triggered by 'select the hike', 'find a hike for Sunday', '/slava:events:select-hike'. Hands its output to /publish-run."
version: 2.0.0
---

# Select Hike + Meeting Cafe

The front half of the hike pipeline: choose the trail, choose the cafe you meet at,
and collect the founder photo — then hand all three to `/slava:events:publish-run`.

**This skill picks nothing on its own and publishes nothing.** It narrows, opens, and
records; the founder chooses.

---

## The one rule that shapes every step: open it, don't describe it

> *"open in browser all to slect form dont offeer in chat"* — founder, 2026-08-31
> *"open for me the options in google maps all of them so i can confirm"* — same session, about cafes

A trail or a cafe cannot be judged from a paragraph you wrote about it. The founder
judges from the photos, the reviews, and the map. So **every candidate set — trails and
cafes alike — is opened as real Chrome tabs, one tab per candidate, and chat carries only
a numbered index that maps to those tabs.** Never a chat-only comparison table with
descriptions standing in for the pages. Never "here are three options, which do you
prefer?" with no tabs open.

Chat says: `1. Doi Pui — Ban Khun Chang Khian (tab 2) · 7.2 km loop · 469 m`
Chat does not say: a two-paragraph pitch for each trail.

---

## Lessons from the 2026-11-10/11 run (Mon Jing) — read before step 0

Six founder corrections in one selection, each now a rule below or in `hike-preferences.json`: show **Google drive time**, not straight-line km (cap 1 h 30); a trail with **no real cafe at the start is not a candidate** — change the route, never split into two meeting points; a **walk-in must be a nice path**, not a road; **join the loop where it is nearest the cafe** and check the drawn map for doubled sections; **run the dinner step**; **open tabs, never a chat table** — every list in this run that was posted as chat text was re-asked for as tabs.

## Steps

### 0. Read the standing preferences — do not re-interrogate

Read `.private/hike-preferences.json` FIRST. It holds what the founder has already decided and
does not want to be asked again: the day and meet time, the distance band, how far from the city,
the cafe gate's thresholds, the never-re-offer rule, the banner requirement, and what this skill
may do without checking in. Each entry carries the date and the words it came from.

> *"improve the skills so next time the next hike will not need me to repeat and I am less in the
> loop if needed"* — founder, 2026-09-07

**Ask only what the file does not cover**, and ask it in ONE message at a moment he is already
deciding — never as a separate interruption. In a normal week that is zero questions, or one:
the banner photo, if the file's answer has gone stale.

**A contradicted preference is updated here in the same turn.** When he says "too long", "further
out", "not that one again", write it into the file with his words and today's date before
continuing. A preference obeyed for one run and then forgotten is the interrogation rebuilding
itself.

**What the file does not do is remove decisions.** He still picks the trail from open tabs, picks
the cafe from open tabs, approves the description, and clicks Create. What it removes is
everything that used to happen before those four moments.

If a preference looks wrong for this particular week — a public holiday, he is away, he has asked
for something unusual — say so in one line and proceed on the exception. Do not silently override
the file, and do not stop for permission to follow it.

**Record how the last hike went.** If the step 3 script prints `ASK ONCE`, put that question in the
same message as any other, and write his answer and words to
`~/Projects/private/<repo>/data/hike_verdicts.json` (add an entry, same fields, for any hike since the last one).
For a bad stretch, also save its points from the route file as `bad_line`; `hike_route_check.py` then
refuses any new route over it.

### 1. Load the exclusions — before searching, not after

Read `.private/event-exclusions.json` (gitignored; create from the schema below if absent).

```json
{
  "trails": [{ "name": "Wat Pha Lat", "match": ["pha lat", "phalat"],
               "blocked_on": "2026-08-31", "reason": "Too close to Chiang Mai", "hard": false }],
  "venues": [], "areas": []
}
```

- `match` is a list of lowercase substrings tested against the candidate's trail name **and** its AllTrails URL.
- A matching candidate is **dropped before it is ever opened in a tab**. It is not shown, ranked, or "offered with a caveat" — the founder already ruled on it, and re-offering it costs him the same decision twice. That is the whole point of the file.
- Report the drops in one line so the list staying short is never mysterious: `Excluded: Wat Pha Lat (too close to Chiang Mai, 2026-08-31)`.
- `hard: true` means never again under any phrasing. `hard: false` (the default) means don't volunteer it — if the founder explicitly names it himself, it is allowed.

**Already walked** is read from prod by the step 3 script, and a walked trail comes back only if the
founder names it.

**Capturing a new exclusion is part of this skill, not a favour.** The moment the founder
rejects a candidate with a reason — *"what pha lat dont offer next time unless i ask for
it, this is because its too close to chiang mai"* — append it to `trails` with his reason
in his own words and today's date, in the same turn, before continuing the selection.
A rejection reason that lives only in a transcript is a decision he will have to make again.

### 1b. Trail status — the world's decisions, not the founder's taste

Step 1 drops trails the founder has ruled out. This step drops trails **someone else** has ruled
out: a national park that is closed for the season, ground that needs a permit or a local guide,
or a route carrying a live safety advisory. Read `.private/trail-status.json` (schema is in the
file; create from it if absent).

**Two files, two different questions. Do not merge them.** `event-exclusions.json` answers "does
the founder want this?" and never expires. `trail-status.json` answers "is this legal, open and
safe right now?" and **always** expires — that is why every entry carries `checked_on` and
`recheck_after`.

- **Test `areas[]` too, not only `trails[]`.** Match a candidate's name, URL **and its park or
  reserve name** against `areas[].match`. An `areas` verdict of `blocked` drops the candidate
  exactly like a trail verdict — that is the only thing standing between a cached park closure and
  a brand-new trail inside the same closed park, which by definition is absent from `trails[]`.
- `verdict: blocked` → drop before opening a tab, exactly like an exclusion.
- `verdict: conditional` → drop unless the named `condition` has been met. Do not offer it "with a
  caveat"; a caveat in chat is not a permit. **Only the founder lifts a `conditional`, in the same
  turn, and the lift is written back as a new `findings` line carrying the date and the source.**
  You cannot satisfy the condition by deciding a forum post counts.
- `verdict: clear` **and** today is before `recheck_after` → only the news search below, every time;
  the rest needs no re-verification. This is the
  whole point of the file: a trail checked in September should not cost five searches in October.
  **Exception: an entry whose `findings` contain an UNVERIFIED or ungraded item is re-checked
  regardless of the date** — otherwise "clear" quietly carries an open question for 90 days.
- `clear` but **past** `recheck_after`, or **absent from the file entirely** → run the check below,
  then write the result back before the candidate is offered.

**Do this before you name a trail to the founder, and never hand it to him** ("call the cafe", "ask a
local"). Search Thai news first: district or park name plus `ปิดการท่องเที่ยว` and `เสือโคร่ง`, last 30
days. A closure or warning covering an area goes into `areas` with a `box` `[south, west, north, east]`,
because trail names rarely say which forest they are in. 2026-12-14: a trail was proposed inside a park
closure four days old, and he was asked to phone a cafe about it.

**The check, for any trail not already cleared.** Read the AllTrails description in full — not the
title, not the stats row. Then search in **Thai**, because a Thai park closure is announced in Thai
and the English web will not carry it. Look for four things:

1. **Is it inside a national park or wildlife sanctuary?** Most Thai parks run an annual closure,
   commonly 1 May – 31 Oct, and publish it through DNP. A park name in the description is the
   trigger, not a detail.
2. **Permit, registration, or local guide required?** Phrases like *"contact the National Park for
   a guided tour"* or *"you will need a local guide"* are disqualifying for a free drop-in hike,
   however good the trail is.
3. **Where does access actually start?** Some parks require the trek to begin at park headquarters.
   A trailhead pin that is not that place is not an entrance.
4. **Any safety advisory?** Search the Thai trail name plus `เตือนภัย` (warning), `ถูกคุกคาม`
   (threatened) and `ปิด` (closed), and check the Google Maps trailhead POI for a "Temporarily
   closed" label.

**Read the ALERT panel, not just the description.** AllTrails shows park attribution in the header
and active conditions behind a "Caution / N alert" button — neither appears in the short description
that a plain fetch returns. On 2026-09-07 Mon Cham was seeded into the status file as clean on the
strength of its description, and only a second look showed it is inside Doi Suthep-Pui National Park
AND carries a live partial-closure alert (a fallen tree since July 2026). Neither fact was
disqualifying; both belonged in the record and one belongs in the event description. Open the alert.

**Grade the evidence before it reaches the founder or the description.** An AllTrails alert is a
claim, not a fact: check whether the source it cites actually carries the notice, whether any
official announcement corroborates it, and whether anyone has reviewed the trail since. An
uncorroborated alert is worth recording in the status file and worth a heads-up in the group chat.
It does not belong in the public event description, which by the series rules carries a hazard only
when it changes what someone packs or whether they come.

**A source has to be official.** DNP (`dnp.go.th`, `portal.dnp.go.th`), the park's own page, or a
provincial authority. AllTrails, a blog, and a tour operator are leads, never the verdict — and a
review that says "we did it without a guide" proves someone broke a rule, not that the rule is
absent.

**Write the result back the same turn, pass or fail.** An entry that only lives in the transcript
is a check the next run pays for again. Record `verdict`, `checked_on`, `recheck_after`, the
`authority` and its `authority_contact` (a phone number the founder can use), the official
`sources`, and one `findings` line per independent fact. Set `recheck_after` to whichever comes
first: the end of a known closure period, or 90 days.

**Why this step exists.** 2026-09-07: Doi Langka Noi Loop was recommended to the founder on
distance, rating and a passing cafe check. Its AllTrails description said, unread, *"you will need
a local guide to go with you on the trail."* Its park had been closed since 1 May by DNP
announcement, its access required registration starting at park headquarters 100 km away, and five
weeks earlier the department had published a statement about hikers being threatened on that exact
route. The cafe gate built the same day worked perfectly. Nothing checked the trail.

### 3. Run the shortlist — the database, not a web search

```bash
cd ~/Projects/private/<repo> && python3 scripts/hike_shortlist.py --cafes
```

`<repo>` here and below is the founder's personal repo, the one the shorthand `pp` names.

It holds 300 Chiang Mai routes and applies the rules of steps 0, 1 and 1b as code: distance, drive
time, too close to the city, already walked (read from prod), ruled out (any spelling), access,
closures, and recent reviews that report an overgrown or missing path. **If it errors, fix or report
the error, then stop: no selection by hand.** On 2026-12-07 this skill never opened the database, told the
founder there was none, and offered leftovers from web search.

1. **Pick one favourite and two alternatives**, from `CANDIDATES` **and** `GOOD BUT SHORT` together.
   A 4.8★ 7 km trail with a 1-3 km walk-in beats a 4.2★ 13 km one. `ACCESS NEEDS A FRESH CHECK`
   trails count only after step 1b's check passes. Prefer a regroup point (viewpoint, waterfall,
   lake, or cafe) and name it in the index line with its entry fee status (step 5), or `regroup: none found` (P1571).
2. **Read every quoted complaint before offering.** One walker's "no path for 20% of it" outweighs a
   good star average.
3. **Check what the script cannot**, for those three only: drive time in Google Maps from Tha Phae
   Gate (the script's estimate runs fast on mountain roads; over 1 h 30 is out); step 1b unless the
   `access:` line says `clear until` (its news search runs for all three even then: a closure can be days old); the real access point (1b question 3) if none is recorded; and
   step 5's cafe gate from that point. A `GOOD BUT SHORT` trail also needs its walk-in measured and
   on a nice path, not a road. Drop a failure and take the next one. `--cafes`
   gives leads only; `not checked` is not `none`.
4. **`OVER A YEAR OLD` means nobody has reported on it lately.** Prefer a fresher trail. If it is still
   one of the three, open its printed Strava link with the tabs and ask in the index line whether the
   trail shows a line. One message for all three, never a separate question.
5. Fewer than three survive? Offer fewer and say which single rule removed the most (the script
   prints it). Never relax a rule silently; `--max-drive N` is for a limit the founder lifted himself.

`--why "<name>"` answers "why not X?". A trail the founder names that is not in the database: read its
numbers from the trail page, never from a search snippet. AllTrails blocks the automated browser
after a few pages, and the block can hit his normal Chrome too: do not retry or work around it. Tell
him the block is ours and temporary, and that the link may still open for him in another window.
Candidates are direct trail links only, never area or search pages (founder, 2026-12-07).

**Changed a rule or a weight in the script?** Run `--self-test` and `--backtest` (hikes he walked
against trails he rejected) and report both. Never tune weights to raise the backtest score.

### 3b. Our own route, or an extension: every stretch must be walked

Draw it only when nothing above fits. A path on the map is not a path on the ground: the 2026-12-13
route went over mapped paths nobody had checked, and part of it was overgrown.

1. Start from a good short trail and extend it over OpenStreetMap paths with BRouter
   (`profile=hiking-mountain`, the step 5 curl with more `lonlats` separated by `|`; `format=geojson`
   for numbers, `format=gpx` for the file). Distance is `track-length`, climb is `filtered ascend`
   (satellite data, about ±100 m). Check the start altitude, the road share, and that the high
   point is on a mapped path.
2. Check it: `python3 ~/Projects/private/<repo>/scripts/hike_route_check.py <route.gpx>`. It marks
   each stretch road, BAD (from an earlier hike), OLD TRACK or **NO PROOF**, and writes a map. An old
   track is not proof: the 2026-12-13 overgrown return was mostly covered by such tracks.
3. For the OLD TRACK and NO PROOF stretches, open the map and the printed Strava links in the founder's Chrome and
   ask in one message which stretches show a line. Free login; the map covers the past year. **He looks,
   you never read or screenshot Strava** (its robots.txt disallows Claude). If a
   stretch has no line, or he does not log in, keep the published trail as the plan and offer the
   extension only after someone has walked it.
4. Re-run with what he confirmed, e.g. `--ok 1.0-2.9:strava` (also `walked`, or `review` for a review
   naming that stretch, both only from the last 12 months). **Only exit 0 is offerable.** Otherwise re-route, or someone walks it first.
   Never pass `--ok` for something nobody looked at.
5. Show it in the BRouter web map (`https://brouter.de/brouter-web/#map=14/<lat>/<lon>/standard&lonlats=<lon>,<lat>;<lon>,<lat>&profile=hiking-mountain`).
   Keep the GPX in `~/Downloads/`, hand the GeoJSON to `publish-run` step 8d, and label it "our own".

If BRouter does not answer, say so and stop: no estimated routes.

### 4. Open every trail candidate in its own tab

One `tabs_create_mcp` per candidate, all opened before you write anything in chat. Then post
the numbered index — tab number, name, and the three or four numbers that distinguish them
(distance, climb, type, drive time). One line each. No pitch.

Then stop and wait. The founder picks by number or by name.

**If he rejects one with a reason, go straight to step 1's capture rule** before moving on.

### 5. Find the meeting cafe — and gate it on walking distance and opening hours

Once the trail is chosen, find where the group meets. The cafe is a real operational
decision: it is the meeting point printed in the description, in the group blurbs, and on
every platform, and a wrong or closed one strands people on a mountain.

**The gate — both halves, or the cafe does not count.**

1. **Within 15 minutes on foot of the trailhead.** Measured, never estimated, and never from
   straight-line distance — mountain roads switchback and the climb slows walking to a crawl.
   Use OSM foot routing:

   ```bash
   curl -s "https://brouter.de/brouter?lonlats=<cafeLon>,<cafeLat>|<headLon>,<headLat>&profile=hiking-mountain&alternativeidx=0&format=geojson"
   ```

   Read `total-time` (seconds) from the response. **≤ 900 s passes.** `track-length` gives metres
   for the description.

   **No `total-time` in the response — empty body, an error object, a timeout — means the cafe
   FAILS**, and say plainly that the router was unreachable. Never fall back to straight-line
   distance or an estimate; that is the measurement this gate exists to replace.

   **Reject any result with `track-length` > 3000 m even if the time passes.** The argument order
   is lon,lat, and a reversed pair returns a *successful* route through the wrong country — so the
   warning alone catches nothing. A walk of 15 minutes cannot cover 3 km; a continent-scale
   track-length is the reversed-coordinate signature.

2. **Open at the meet time, on the event's weekday, per Google.** Open the place page and read the
   day's `aria-label` (e.g. `"Sunday, 8 AM to 5 PM"`). **A cafe with no published hours fails**,
   however good its rating — "probably open" is not a meeting point. **And check the place page for
   a "Temporarily closed" or "Permanently closed" label: either fails regardless of the hours row**,
   which a closed business keeps publishing. Step 1b already demands this of the trailhead POI;
   the meeting point earns it more, because it is the address printed on five platforms. OpenStreetMap's
   `opening_hours` tag is a lead for finding candidates, never the verdict.

**Prove the gate both ways before trusting it.** Run one cafe you expect to pass and one you
expect to fail through the identical command. If both score alike, the probe is blind and the
verdict means nothing.

Then:

1. Get the coordinate people actually start from. **This is the access point identified in step
   1b question 3, not the AllTrails geo point** — they differ, and the difference is the whole
   failure: the status file already records a trail whose treks must begin at park headquarters
   while its AllTrails pin sits a valley away. Fall back to the schema.org geo (`publish-run` step
   2 has the extraction) only when 1b found no separate access point, and **print which one you
   used** next to the measured minutes.
2. Search Google Maps for cafes **and restaurants** near those coordinates, biased to the **start**
   of the route unless the founder asked for one at the **end** (a one-way hike ending at a cafe was
   an explicit ask on 2026-08-31 — honour which end he named). **Search radius is ~1.5 km
   straight-line** — the most a 15-minute walk can cover. Never start wider: on 2026-09-14 the
   search began at 2.5–3 km and the founder had to cut it to 1.5 km by hand. Widen only if nothing
   passes, and say that you widened.
3. Drop anything in `venues` in the exclusions file.
4. Apply the two-part gate above. **Open only survivors as tabs** — one Google Maps tab each, never
   a chat list of cafe names.
5. Post the numbered index: name, rating, review count, **measured walking minutes**, and the
   day's opening hours. **Order by Google rating, highest first.**
6. **Always surface the best-rated place nearby, even if it fails the gate.** Open its tab too,
   mark it `FAILS GATE: <reason>` (e.g. `24 min walk, opens at meet time`), and let the founder
   override. Founder, 2026-10-04, picking ร้านกาแฟผ่อห้วย (4.6★, 48) over two gate-passers
   rated lower: *"next time make sure you show the one with higher stars if any nearby"*. The
   gate filters what is offered as a default, never what the founder is allowed to see.
7. **Show the walk, don't just state it.** For each offered place, open an OpenStreetMap foot
   route tab (`https://www.openstreetmap.org/directions?engine=fossgis_osrm_foot&route=<cafeLat>%2C<cafeLon>%3B<headLat>%2C<headLon>`)
   so the founder sees the path, not only the minutes. Founder, same day: *"can you show on open
   street way from cafe to trail head"*.

Then stop. The founder picks.

**Report the failures in one line too**, the way step 1 reports exclusions — otherwise a short list
reads as a thin area rather than as a gate doing its job: `Rejected: Lake View Cafe (22 min walk),
ร้านกาแฟผ่อห้วย (opens 10:00 Sunday)`.

**Why this gate exists.** The 2026-08-31 hike met at Cafe Leng Doi Pui, which measures **46 minutes**
on foot from its own trailhead — nobody had measured it. Asked to add the rule on 2026-09-07, the
first pass of it rejected five of nine candidate trails outright, including two whose only nearby
cafe opened at 09:30 for a 09:00 meet.

**Verify the chosen cafe's name the way Google spells it** — read the `h1` back from its
Maps page and use that exact string. `publish-run` step 4 explains why: a name Google cannot
resolve sends people to the wrong side of a mountain, and this is the one field where being
wrong costs someone their morning.

**Paid-entry check — for the founder's eyes only (P1571).** Run it on **every cafe you offer,
before the index is posted**, and on each trail's regroup stop before step 4's index, so the founder
sees it while choosing: append `· PAID ENTRY <amount> (<source>)`, `· free (<source>)` or
`· entry unknown` to that place's index line. For each place, read its Google Maps reviews and AllTrails comments for an entry fee
(`entrance`, `ticket`, `fee`, `baht`, `ค่าเข้า`). Report one of `PAID ENTRY: <amount if stated> —
<source>`, `free — <source>`, or `unknown`. Unknown is not free. This informs the founder's choice
only: **the description still never states a fee** (series base rule, unchanged by P1571). Found
because a 25-person hike met at a farm with a 100 THB entry and people stood at the gate unsure
whether to go in.

### 5a. Draw the route and test the way from the cafe — before any route claim

Once the cafe and GPX exist, and before the description is written:

1. **Draw the track with `scripts/hike-route-map.mjs` and look at it.** Find repeated sections: AllTrails' "Loop" can be a loop with a tail. Use the track's measured distance, not the listed one.
2. **Check every named place against the track:** a break spot, waterfall or camp goes in the description only if it is on or beside the track, at a stated km. Review text alone does not place it.
3. **Measure the shortest foot route from the cafe to the nearest track point** (the brouter command in step 5), and to the official start. If the nearest point saves real walking, offer joining there as the default. Label it unconfirmed until someone has walked it, and put a fallback in the description.
4. **Check the arrows on the drawn map match the planned direction, and pin every stop where the groups meet.**
5. **Compare finish options:** where does the route end, what repeats, and how far is the walk back to the cafe? Prefer the effort first and the reward last. Draw any non-track link as a dashed `connector` with a `join` pin.

Founder, 2026-11-01: *"of course we will not walk the trailhead"*.

**Then re-order the loop to start at the join point, and look for doubled sections before showing the map.** If the drawn loop overlaps the cafe walk (the group would walk to the official start and back up the same path), rotate the coordinates so the loop begins at the point nearest the cafe, join there with a `join` pin, and let the official start be just a point the loop passes. Founder, 2026-11-11, on a Mon Jing map that sent the group to the reservoir and straight back: *"we go and start the cafe and then left, or we go forward and the other way around. But right now it's just wrong."* Found only when he read the map, and it cut about 40 minutes of road walking.

### 5b. Dinner on the way back — open it like the cafes

**Never skip this step and never hand `Dinner: skipped` to publish-run unless the founder said skip.** On 2026-11-10 it was skipped silently, the event went live with no dinner section, and the founder caught it the next day. He wants a *chilled* place (garden, countryside lodge, resort restaurant) on the way back, open well past the finish time, offered as tabs with Sunday hours and its Google rating; the chosen place gets a rating + quote in the description like the cafe.

The founder closes the hike with a dinner invitation. Prefer a restaurant **on the drive back to the
city, or near the trailhead**, open at the expected finish time plus about 30 minutes (from the
walking time `publish-run` computes). Search Google Maps along that corridor, open 2–4 candidates as tabs (one tab
each, never a chat list), and post a numbered index: name, rating, review count, hours that day,
and minutes off the route. The founder picks or skips. If nothing fits, say so; `publish-run`
then proposes its city default.

### 6. Photo for the banner — ask here, once

> *"next time i guess i can be asked automatically for a photo — or reminded, to upload one?"* — founder, 2026-08-31

The event banner is auto-generated at creation, and **the event page has no custom-upload
control** (confirmed 2026-08-31 — the "New banner" UI offers Unsplash search and AI regenerate
only). A real photo from a past hike therefore has to go in through the storage path, and on
2026-08-31 that turned into an unplanned mid-run detour: crop, upload, PATCH `banner_url`,
then verify at two viewport widths.

So ask for it **now**, at selection time, while the founder is already making choices:

> "Photo for the banner? Drop a path or say skip — a shot from a past hike works well. If you
> skip, the event gets the auto-generated banner and we don't revisit it."

- **Path given:** record it in the handoff. `publish-run` uploads it via `./scripts/event-photo-prep.sh <slug> <path>` after the event row exists, then verifies the crop at desktop and 375 px before anything is promoted.
- **The banner photo also goes in the gallery, as the last photo of this upload batch** (founder, 2026-11-01) If that puts two nature-only photos next to each other, move it to the nearest slot that does not (step 6b).
- **Skipped:** the auto-generated banner stands, and the photo is **not raised again this run**. A reminder the founder already declined is just a second interruption.

Faces near the top of a wide crop get cut. When a photo is supplied, check the rendered
banner at both widths and adjust the crop offset before promotion — not after the event is
already on five platforms.

### 6b. New media from the last hike? — ask once

> *"yes improve .. yes on sharing images on the events we upload ... yes to rest"* — founder, 2026-10-20

The series gallery (`series_photos`) is what every hike page shows and what the promote skills now
upload after each platform cover, so fresh media from the last hike pays off five times. Ask once,
in the same turn as step 6:

> "New photos or videos from the last hike? Drop them in ~/Downloads and give the names, or say skip."

- **Skipped:** not raised again this run.
- **Given:** follow `docs/events/series/social-hike.md` § "Series content, not per event" and
  § "Videos (P1517)" — the recipe (metadata strip, `hikes/social-hike/` upload, versioned names,
  `alt`, consent and no-children rules, video limits and poster) lives there; do not restate it here.
  Ordering for this skill: **photos with people go to the front, newest first** (lowest
  `sort_order`); **nature-only photos are few and placed between people photos**, never two in a
  row; drop extra nature shots rather than append them (founder 2026-12-07: *"put the photos with
  people more in front ... people between nature pictures ... nature pictures must be also
  reduced"*). Videos are mixed in **after the first few photos, never first**. Read back the
  whole gallery ordered by `sort_order` and check that pattern before handing off. The founder's face and
  consent calls stay his.

### 7. Hand off

Print the resolved selection and pass it straight into `/slava:events:publish-run`:

```
Trail:   <name> — <alltrails url | "our own" + GPX/GeoJSON path (step 3b)>
Shape:   <distance> <type>, <elevation>m climb, ~<time>
Meet:    <cafe name in Latin script, Thai original in brackets if any> — <maps pin url>, <time>
         (cafe-name rule: docs/events/series/social-hike.md § Social Hike skin)
Date:    <date, time, Asia/Bangkok>
Photo:   <local path | skipped>
Gallery: <N photos, M videos added to series_photos | skipped>
Status:  <trail-status verdict, checked_on, and any finding publish-run must disclose>
Walk:    <measured minutes cafe → access point, and which coordinate was used>
Hours:   <the cafe's hours on the event's weekday, as Google states them>
Regroup: <mid-route stop name and rough km | none found>
Entry:   <per venue: PAID ENTRY <amount> — <source> | free — <source> | unknown>  (founder only, never published)
Dinner:  <restaurant name — maps pin url, hours that day | skipped | none found>
Excluded this run: <name (reason)>, ...
```

`publish-run` owns everything downstream — description, duration, prod write, review gate.
Do not draft the description here. It builds the description by cloning the **previous** hike
from prod and swapping the trail facts, using `docs/events/series/social-hike.md` as the base
and rule set (150-word ceiling, reviewer quotes with star ratings, never an entrance fee).
That is how each run keeps the improvements of the last one.

**Collect the quote material here, though, while the tabs are open** — the best trail review
and the best cafe review, each with its star rating and review count. They are part of the
description base now, and the tabs you already opened in steps 4 and 5 are where they live.
