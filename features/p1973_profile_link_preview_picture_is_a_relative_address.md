---
status: week
type: bug
rank: 492
severity: medium
workstream: infra
date_reported: '2026-12-30'
created_date: '2026-12-30'
exec_model: sonnet
exec_effort: medium
tags: [link-preview, og, profile]
disclosure: public
delivery_stage: create-bug
pipeline_ran: [create-bug]
---

# P1973: A profile's link preview gives its picture as a site-relative address, and a role ending in a full stop reads ".."

## Summary

The page that apps read to build a link preview (`api/og.ts`) writes a stored picture path as it is. A path that begins with `/` goes out as `og:image` and `twitter:image` without the site's address in front, so an app building the preview has no full address to fetch. Found on the founder's own profile, the only row stored that way in production. On the same card a role that ends with a full stop gets a second one.

> Founder framing, verbatim (2026-12-30, asking what else an unattended night should improve): *"improving quality, improving code, improving stability, improving performance. if there are like obvious things improving usability"*

The founder did not report this defect. It was found while checking P1201's last open box against the live site.

## Root Cause

**Confirmed by reading the code and the live answer.**

1. `ogForProfile` returns `row.banner_url || row.avatar_url || DEFAULT_IMAGE` (`api/og.ts:340-342`) and the page writes that value into both picture tags (`api/og.ts:370`, `:375`). No step turns a path beginning with `/` into a full address. The event, story and point branches use their stored value the same way (`:165`, `:270`, `:298`).
2. The description is built as `${name} — ${role}. Signed the Clarity Pledge.` (`api/og.ts:326-331`). A role that already ends with a full stop gives two.

Live, as a preview crawler (`curl -A "facebookexternalhit/1.1"`), 2026-12-30:

```
<meta property="og:image" content="/banners/slava-desktop.jpg" />
<meta name="twitter:image" content="/banners/slava-desktop.jpg" />
<meta property="og:description" content="… I help improve cognitive trust in teams.. Signed the Clarity Pledge." />
```

Events on the same day answer with full addresses, because their rows store full addresses. A read-only count on production (anonymous key) of rows whose stored picture path begins with `/`: profiles `banner_url` 1, profiles `avatar_url` 0, events 0 (both banner columns), stories 0, points 0. So one row is affected today, and any later row stored the same way would be too.

Whether each app drops a relative picture was not tested here. The Open Graph examples and the published guides give full addresses and say a relative one fails silently; the fix is right in either case, because a full address is valid everywhere.

## Reproduction Steps

1. From any machine, no sign-in: `curl -s -A "facebookexternalhit/1.1" https://claritypledge.com/p/<the founder's profile slug>`
2. Read the `og:image`, `twitter:image` and `og:description` tags.
3. Observe: both picture tags hold `/banners/…` with no site address; the description holds `..`.

**Reproduction rate:** 100% for a profile whose stored banner path begins with `/`; 100% for a role ending in a full stop.

## Expected Behavior

Every picture address the preview page writes is a full `https://` address. A role ending with a full stop is followed by one full stop, not two.

## Actual Behavior

The picture tags hold a site-relative path, and the description reads "…teams.. Signed the Clarity Pledge."

## Affected Files

- `api/og.ts:340-342` (profile picture pick), `:370` and `:375` (where the picture tags are written), `:326-331` (the description)
- `api/og.ts:165`, `:270`, `:298` use stored paths the same way; no row is affected there today

## Severity

**Medium.** The link most often sent to new people shows without its picture in the apps that need a full address; text and title are right, nothing is lost or exposed.

## Fix Approach

One step where the page writes its picture tags: a value that begins with a single `/` gets the site address in front; a full address, and anything else, is left as it is. Doing it at the one place the tags are written covers all four kinds of page and the fallback cards, now and for any row stored this way later.

For the description: take a trailing full stop (and spaces) off the role before the sentence's own full stop is added.

Surface check done: the app's own page titles and tags (`src/app/components/seo-values.ts`) are built in the browser and are not what a preview crawler reads; they are not changed here. `docs/decisions.md` holds no ruling on full or relative picture addresses (searched: "og:image", "og image", "absolute url", "share card.*image", "banner_url").

Not here: changing the stored row. That is a production data change and the code fix makes it unnecessary.

## Acceptance Criteria

- [ ] A profile whose stored banner path begins with `/` gets `og:image` and `twitter:image` that begin with `https://claritypledge.com/`. A test shows it and fails without the fix.
- [ ] A stored full address (the site's own or a storage address) comes out unchanged, for a profile, an event, a story and a point. A test shows it.
- [ ] A value beginning with `//` is not given the site address in front. A test shows it.
- [ ] A role ending with a full stop gives one full stop before "Signed the Clarity Pledge." and before the end of a non-pledger's line; a role without one reads as before. A test shows it and fails without the fix.
- [ ] The existing preview tests (P1104, P1108, P1141, P1201, P1227) pass with no expectation changed, and the function still loads as the released module (P1201's import check passes). `[post-deploy]` read the three tags again on the live profile.
