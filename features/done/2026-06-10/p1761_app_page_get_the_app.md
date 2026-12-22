---
status: all-done
type: story
rank: 333
workstream: product
created_date: '2026-12-03'
tags: [android, app, pwa, install]
disclosure: public
pipeline_ran: [create-spec, dev]
drafted_by: opus
exec_model: sonnet
exec_effort: medium
driver: heuristic
related: [p1738, p1593]
completed_at: 2026-12-22
---

# P1761: One page, claritypledge.com/app, that gets anyone the app

## Problem

**Situation:** The only way to install Clarity Pledge is the "Install as app" row in the avatar menu
and, on phones, a strip from the second visit (P1593). The Android app (P1738) will be on Google Play.
**Complication:** There is no link to send someone. On 2026-12-03 `/app` had no route in `src/App.tsx`.
**Question:** What one address works for an Android phone, an iPhone and a computer?

> Founder, 2026-12-03: *"a claritypledge.com/app page: Android goes to Google Play; iPhone and desktop
> get "add to home screen" (PWA). It must work on mobile and desktop. Copy is my decision."*

## Appetite

Blast radius: normal (one new public page). Reversibility: git revert.

## Invariants

- P1738 D3: people who use the website are not changed by this page.
- The page never shows a Google Play link to an app that is not public.

## Solution

**Founder, 2026-12-22 (replaces the 2026-12-03 and 2026-12-09 versions):** *"show everything to
everyone"*. A public route `/app`, the same on every device: app icon, "Clarity Pledge", the line
"Keep your high-stakes meetings from getting stuck. Make sure everyone is understood the way they mean
it.", three matching cards, and one short credit.

| Card | Does |
|---|---|
| Android | "Get it on Google Play" (Play page of `com.claritypledge.app`); "Coming soon", not tappable, while `VITE_ANDROID_APP_PUBLIC` is not `true` |
| iPhone | "Add to your Home Screen": opens the existing Safari steps |
| Computer | "Use it in your browser": links to the site |

Founder, same day: no Google Play logo; keep the Android robot; small print as short as possible
("Android robot: Google, CC BY 3.0."). Accepted risk: the credit is shorter than Google's requested
wording, and there is no trademark sentence.

## Risks / Non-Goals

- The Play link is behind a build setting, off by default.
- Do NOT add an App Store link; the iPhone app is a later spec (P1738 D4).

## Acceptance Criteria

- [x] Signed out, `/app` opens at 320 px, 375 px and desktop widths with no sideways scroll.
- [x] Setting off: the Android card says "Coming soon" and the page has no Google Play link.
- [x] Setting on: the Android card links to the Play page of `com.claritypledge.app`.
- [x] The iPhone card opens the steps and they close; the computer card links to `/`.

## Done-When

- [x] The founder's approval of the page is recorded here, with its date. (2026-12-22: after reviewing the page on a local server, the founder said "ok lets ship".)
- [x] Unit tests cover both setting states (`src/tests/p1761-app-page.test.tsx`).
- [x] `Browser check owed:` render at 320 px, 375 px and desktop, both settings. Looked 2026-12-22: Playwright at 1280, 375, 320 with the setting on and off: no sideways scroll, Play link only when on, iPhone steps open and close. Dark mode and a real phone not checked.

## Related

- P1738 (Android app), P1593 (install offer).
