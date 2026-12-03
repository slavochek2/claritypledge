---
status: in-progress
type: task
rank: 373
workstream: foundation
created_date: '2026-12-03'
tags: [seo, vercel, public-pages]
disclosure: public
delivery_stage: dev
pipeline_ran: [create-spec, dev]
drafted_by: opus
exec_model: opus
exec_effort: high
driver: anomaly
spec_review_hash: f54eb3af989e944d858c8911dfa7674185610c6fa2cdf1481b3da5e9328c656d
spec_review_vendors: [codex, gemini, openrouter]
---

# P1765: Public pages arrive already filled in

## Problem

The server sends the same empty frame for every address, and the app fills it in. Google can run the app. AI assistants' crawlers reportedly cannot (vendor studies, not their own documents). To them, our public pages have no text of their own.

> Founder: "why not going immediately for B? Or A and then B, you know?"

**Informal test, 2026-12-03.** Three live pages, changed only in a local browser. Without JavaScript, the added text appeared on all three. With JavaScript, the app replaced it with no errors. Not tested: the real server, a signed-in visitor, speed, flicker.

**Review, 2026-12-03.** Four reviewers found the first version too broad. Event and group pages can hold names, hidden events and meeting links. The calendar needs rules of its own. This spec now covers pages that change only with a release, and `/cm`.

## Appetite

- **Blast radius:** high. It changes the HTML of every covered page.
- **Reversibility:** see Undo under Part 1.
- **Decision density:** low.

## Solution

### Part 1: fixed pages

When we build the site, also make a filled copy of each static page. No server function runs for these.

**Covered:** `/builders`, `/communities`, `/hiring`, `/founder`, `/coach`, `/manifesto`, `/about`, `/pricing`.

- **Text:** the build renders the same React component the app shows, to plain HTML, with no browser. There is no second copy of the words.
- **Tags:** `SEO` sets its tags only in the browser today. It must also hand the same values to the build.
- **File:** the built `index.html`, with that page's title, description, canonical, preview tags and site data, and the text inside `#root`. Text is inserted as plain data, never as a replacement pattern (`$&`).
- **Undo:** remove the build step, the nine rewrites and the `/filled/` redirect together.
- **Address:** filled files go in their own folder, after the offline app's file list is made. One rewrite for each page in `vercel.json`, before the catch-all, sends its exact address to its file. No redirect.
- **Start:** the app replaces the text as it does today. No hydration.
- **Loading screen:** with JavaScript on, the text stays hidden and the loading screen shows until the app draws. With JavaScript off, a `<noscript>` style shows the text. No head script changes.
- **If a page cannot be rendered:** the build fails. Dropping a page needs the founder's OK.

### Part 2: `/cm`

Founder approved on 2026-12-03: show only title, time, place and link. Skip chat events with no public page.

The build reads the calendar once and fills `/cm` the same way. No server function. The list is as fresh as the last release. Visitors still see the live calendar.

- **Which events:** starting on one of the next 14 Bangkok dates, today included. An event that began before today is left out. The text has the line `Source: Todo.Today`, alone or after the 📰 sign the calendar puts there. Any other line that labels a source (the word "source" or "originally", or a "via:" or "from:" label) leaves the event out. Naming a listed platform (Facebook, WhatsApp, LINE, Signal, Meetup and others) in the description, title or place also leaves it out, in any wording. The event's own Todo.Today link is not counted. Some good events are lost this way; an unlisted platform cannot be caught. It also has an `https` link to `todo.today` or `www.todo.today` shaped `/chiang-mai/YYYY/MM/DD/name`, with no user name or port. Other sources can hold unlisted events, so each needs its own check before joining.
- **Left out:** cancelled events, repeating events, events marked anything but public, events that give a length instead of an end, events with an unknown field, and anything not parsed cleanly.
- **Text:** links, email addresses and phone numbers are removed from title and place. A word with a dot in it may go too. Title, time, place and link are all escaped.
- **If the calendar fails, is broken, has no event that qualifies, or takes over 20 seconds:** `/cm` keeps the plain frame, and the release goes on.

**Order:** prove `/manifesto` first, on the built site, signed out and signed in. Then the other fixed pages. Then `/cm`. Check the addresses on a preview deployment before going live.

## Risks / Non-Goals

| Risk | Label | Note |
|---|---|---|
| People see raw text before the app draws | MITIGATE | Keep the loading screen. Check with a slow-network recording |
| A page uses browser code and fails in the build | MITIGATE | The build fails loudly if a listed page is empty or too short |
| Tags from the build stay on the next page | MITIGATE | `SEO` owns them, as in P1764. A test moves between pages |
| The update prompt or offline app picks a filled page | MITIGATE | Both must keep using the plain `index.html`. Tests check |
| A filled page points to files of an older release | MITIGATE | Both are built together |
| `/cm` shows a private invite or an unlisted event | MITIGATE | Two conditions for every event. Tests below |
| A slow or broken calendar blocks a release | MITIGATE | 20 seconds, then the plain frame |
| The `/cm` list is old when we do not release | ACCEPT | It covers 14 days. The live calendar is on the page |
| A removed event stays until the next release | ACCEPT | Only public Todo.Today listings are shown |

**Non-Goals**
- Do NOT cover events, groups, profiles, points, stories, `/feed` or `/`.
- Do NOT add a framework or hydration. Do NOT add a server function.
- Do NOT treat visitors differently by browser.

**Later, in its own spec:** the events list, event pages and group pages, after the founder decides about names.

## Invariants

- Everyone gets the same HTML. Nothing is read from a cookie or session.
- Every script that runs in the head and the `app-build` tag stay unchanged, byte for byte. Site data may differ (P1416, P1515, P1304, P1325).
- A filled page has the same security headers as today's frame.
- Only public words already shown to signed-out visitors appear in a filled page.

## Cost Budget

| Service | Calls | Note |
|---|---|---|
| Google Calendar public feed | 1 per production build | About 2.4 MB. Previews and local builds use a saved sample |
| Vercel functions, AI models | 0 | |
| Supabase | 0 in production | The browser test run signs in on the TEST server only |

## Alternatives Considered

- **A server function for every page:** rejected for now. Review found risks with names, hidden events, caches and slow calendars. A stored `/cm` list would also need a new service.
- **Next.js or React Router framework:** rejected. Earlier tries stalled (P184), and about 270 source files now use the router.
- **Special pages for search bots only:** rejected. People and bots should get the same page.

## Done-When

- [ ] JavaScript off, built site: each covered page shows its own title, canonical and main text. `[post-deploy]` fetch each live
- [ ] JavaScript on, signed out and signed in: each looks as before at 320, 375 and desktop widths, with no console errors or leftover text
- [ ] A slow-network recording shows no raw text before the app
- [ ] Running head scripts and `app-build` match the plain built `index.html` byte for byte. Text with `$&` is inserted unchanged
- [ ] Moving from a filled page to another page leaves no old title, description, canonical, preview tag, site data or noindex, including a page with no `SEO`
- [ ] The build fails when one of the eight fixed pages has under 300 characters of text or cannot be rendered
- [ ] The offline app and the update prompt still use the plain `index.html`. No filled file is in the offline app's file list
- [ ] `/cm`, JavaScript off: lists a Todo.Today event. Leaves out an event with no link, a chat invite, another source, `http://`, `javascript:`, `todo.today.evil.com`, a `todo.today` link with a user name in front of the host, the bare `todo.today` page, a short link, a cancelled event, a repeating event, and a link only in the place text. Each test fails when its rules are removed. No link and `javascript:` have no rule to remove: without a web link there is nothing to list. This uses a known calendar; a live calendar with no qualifying event shows the plain frame
- [ ] Titles with script tags, quotes, closing tags, Thai text and `$&` are shown as text. Links split across lines stay whole
- [ ] A calendar that hangs, errors or is broken: the build succeeds and `/cm` is the plain frame
- [ ] Each covered page still opens at its exact address, with no redirect, on a preview deployment. `[post-deploy]` check headers against the plain frame

## Related

P1764 (ships first), P184, P21, P1416, P1539 (loading screen). decisions.md 2026-03-06 [technical] (link previews).
