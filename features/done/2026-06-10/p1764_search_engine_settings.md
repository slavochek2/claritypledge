---
status: all-done
type: task
rank: 372
workstream: foundation
created_date: '2026-12-03'
tags: [seo, sitemap, routing, privacy]
disclosure: public
pipeline_ran: [create-spec, dev]
drafted_by: opus
exec_model: sonnet
exec_effort: high
driver: anomaly
spec_review_hash: b903f08dd8af6a09a1df6c7c5a2c90611c7988411fdb6f4d71a347223bdcbc34
spec_review_vendors: [gemini, openrouter]
completed_at: 2026-12-04
---

# P1764: Our pages give search engines wrong settings

## Problem

Search engines read three settings from us:

- **Canonical:** the page's official address.
- **Sitemap:** our list of pages.
- **Noindex:** a "stay out" flag.

All three are partly wrong. Checked on the live site on 2026-12-03:

- **Every app page first claims to be the homepage.** `index.html` hard-codes it as canonical.
- **`/builders` and the events pages never correct it.**
- **Pricing goes in a circle.** The server sends `/pricing` to `/program`. The app sends it back.
- **The sitemap has 10 pages.** It misses most use cases and `/cm`.
- **Missing pages look real.** They say "index, follow".
- **Private areas have no "stay out" flag:** letters, calls, chats, agreements.
- **The flag sticks.** After a noindex page, the next real page keeps it.
- **`/cm` is described wrongly:** "Upcoming Clarity Pledge events". It is a calendar of many sources.

> Founder: "I guess Clarity Pledge wants to be found, right? SEO is not a small thing."

Founder approved on 2026-12-03: this first, then P1765, as two releases.

## Appetite

- **Blast radius:** normal. A wrong flag hides a page.
- **Reversibility:** git revert.
- **Decision density:** low. One open question, about names, is kept out of this release (below).

## Solution

1. **Canonical.**
   - Remove it from `index.html`. When the app starts, it adds the homepage canonical.
   - From then on, the rules stay as today. A page with a `url` names itself. Any other page names the homepage. So no page with names gets its own address by accident.
   - A page the app marks noindex has no canonical. A private address marked only by the server's header keeps the homepage one, as today.
   - `/builders` names itself. Update its test (`p1671-fable-live-pages.test.tsx`).
   - `seo-canonical.test.tsx` starts from the real `index.html`. Its rule "no `url` means homepage" stays. Update the comments in `seo.tsx`.
2. **Noindex.** One owner, `seo-head.ts`: `SEO` and the missing-page tags all set it there, and the robots tag inside `<Helmet>` goes away. The flag clears when the visitor moves to a real page, including one with no `SEO`.
3. **Pricing.** Remove the `/pricing` redirect from `vercel.json`. The app still sends `/program` and `/offers` to `/pricing`.
4. **Sitemap.** One static file, listing exactly: `/builders`, `/communities`, `/hiring`, `/founder`, `/coach`, `/pricing`, `/manifesto`, `/about`, `/sign-pledge`, `/pledgers`, `/groups`, `/cm`, `/privacy-policy`, `/terms-of-service`.
   `/feed` leaves the list, because its canonical is `/`. `/` stays off it too, because it sends signed-out visitors to `/feed`. `/pledgers` shows names but is on today's list, so it stays.
   `/communities` is in the Use cases menu, so its "unlisted" comment is out of date. Correct the comment.
5. **Stay out.** The server sends `X-Robots-Tag: noindex, nofollow` for the private addresses below. A test reads every route, nested ones included, and marks each public, private or unchanged. It fails on an unmarked one. "X and below" means `/x`, `/x/` and `/x/anything`, in any letter case, and never `/xyz`.
   - **X and below:** `/letter`, `/letters`, `/d`, `/docs`, `/artifacts`, `/explain-back`, `/transcribe`, `/chat`, `/clarity-chat`, `/chats`, `/home`, `/connect`, `/agreements`, `/admin`, `/auth`, `/login`, `/signup`, `/settings`, `/me`, `/sessions`, `/create`, `/co-create`, `/compare`, `/blog-subscribed`
   - **Exact shape:** `/live/:code`, `/sign-pledge/confirm`, `/p/:id/partners`, `/p/:handle/canvas/:projectTag`, `/groups/:slug/join`, `/events/new`
   - **Under `/events/:slug/`:** room, ready, arriving, meet, prepare, close, host, edit, confirm
   - Every other route is public or unchanged. Nothing there changes in this release.
6. **Missing pages.** The 404 page sets noindex. An unknown address below `/events/` shows nothing today; it now shows that 404 page. "Not found" views of events, groups, profiles, points and stories set it only when the database confirms there is no such thing. A failed request never does. Groups use their page's own read, which reports errors. A private thing whose page already says "not found" to a signed-out reader counts as missing, because the database answers both the same way. Where today's code cannot tell the two apart, use the read that reports errors.
7. **`/cm` description**, approved by the founder: "Events in Chiang Mai, collected from 75 sources in one calendar." Put 75 in one shared constant, used by the events card too. The card's words stay the same.

## Risks / Non-Goals

| Risk | Label | Note |
|---|---|---|
| Removing the fixed canonical lets Google list pages with names | MITIGATE | The app adds the homepage one to every page without its own address (step 1) |
| Event pages show names to everyone | DEFER | Waits for the founder's decision on names |
| A short outage tells Google to drop real pages | MITIGATE | Step 6 |
| A pattern hides a public page (`/me` also starts `/meet`) | MITIGATE | Exact patterns. Tests cover child pages, trailing slash, capitals and public neighbors |
| A browser remembers the old pricing redirect | MITIGATE | Never send `/program` or `/offers` back on the server. A test checks |
| Missing pages still answer 200 before the app runs | ACCEPT | Real 404s need a server function |

**Non-Goals**
- Do NOT list the events list, or event, group, profile, point or story pages. Do NOT change whether Google may list them. They can show names, and the founder has not decided.
- Do NOT give event pages or the events list their own canonical in this release. Hidden events keep noindex and have none.
- Do NOT turn feed cards into links.
- Do NOT change noindex on `/hospitals`, `/change-managers` or `/intro`.
- Do NOT block pages in `robots.txt`. Google cannot read a flag on a page it may not open.
- Do NOT change visible text, layout or who may open a page, except the 404 page in step 6.

## Invariants

- Private addresses say "stay out" in the server's response. **One exception:** a hidden event has the same kind of address as a public one, so the app sets its flag (P1603).
- The sitemap never lists a page that redirects (decisions.md 2026-02-25 [technical]).
- A page has at most one canonical (decisions.md 2026-07-15 [technical]). That entry kept the canonical in `index.html`. This spec reverses only that part, because Google says a canonical set by JavaScript should match the first HTML or be missing from it.

## Done-When

- [x] The built `index.html` has no canonical
- [x] `/builders` names itself. A group page still names itself on its Events tab
- [x] `/feed`, `/events/list`, a visible event page and a page with no `SEO` each show exactly one canonical: the homepage. Their other tags match today's
- [x] A page the app marks noindex has no canonical. Moving between pages with a `url`, without one, and with noindex always leaves the right one
- [x] Tests start from the real `index.html` head: noindex appears, then clears on the next real page
- [x] A hidden event still opens by link and stays noindex
- [x] `vercel.json` has no redirect from `/pricing`, `/program` or `/offers`. In a browser, `/program` and `/offers` land on `/pricing`
- [x] The sitemap matches the list above. Every entry opens without redirecting, is not noindex, and names itself
- [x] Every route is marked, and headers match. Tests cover child pages, trailing slash, capitals, and public neighbors such as `/meet`. The test fails on an unmarked route. `[post-deploy]` fetch one real address for each pattern: each has the header, and `/meet` does not
- [x] For events, groups, profiles, points and stories: a missing one is noindex, and a simulated 500 error is not
- [x] `/cm` has the approved description, and the card shows the same number

## Related

P21 (2025 SEO list), P184 (paused Next.js move), P1603 (hidden events), P1765 (next release). After release, the founder resubmits the sitemap in Search Console.
