---
status: backlog
type: story
rank: 333
workstream: product
created_date: '2026-12-03'
tags: [android, app, pwa, install]
disclosure: public
delivery_stage: create-spec
pipeline_ran: [create-spec]
drafted_by: opus
exec_model: sonnet
exec_effort: medium
driver: heuristic
related: [p1738, p1593]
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

Blast radius: normal (one new public page; it reuses the install hook, whose source type gains one
value). Reversibility: git revert.
Decision density: a few, all wording, plus what Android sees before the app is public.

## Invariants

- P1738 D3: people who use the website are not changed by this page.
- P1738 D12 applies to Android: Google Play first, a small "or install the web version" link under it.
- P1593: the web-app install action is the existing `openInstall`. The Google Play link is a plain link.
- The page never shows a Google Play link to an app that is not public.

## Solution

A public route `/app`, usable signed out, in the visitor layout. The device check in
`src/hooks/use-pwa-install.tsx` decides what it shows:

| Visitor | Main action | Also |
|---|---|---|
| Android, app public, app not installed (or unknown) | Button to the Google Play page of `com.claritypledge.app` | Small link: install the web version |
| Android, app public and installed | "Open the app" (P1738 D12) | Small link: install the web version |
| Android, app not yet public | Install the web version | Nothing about Google Play |
| iPhone or iPad | The existing add-to-home-screen steps | A line saying the steps are for Safari |
| Computer | The browser's install prompt, else the existing steps | A QR code or the plain address (founder decision); once the app is public, the Google Play link |
| Already running as the home-screen app | "Already installed" state | Link to the home page |
| Inside the Android store app | Same "already installed" state | No install offer (P1738 Solution 8) |

0. **Build after P1738.** Its store-app check (`src/lib/store-app.ts`) is only on the P1738 branch. This
   page uses that check, and P1738 D12's "is the app installed" answer, and adds no check of its own.
   Android means "not iPhone or iPad, and not a computer", as the install hook already decides.
1. **A button or an automatic jump is open.** The table and criteria below assume a button, the
   agent's recommendation: the person sees where they are going and can pick the web version. If the
   founder picks the jump, both change.
   `[FOUNDER DECISION: button, or straight to Google Play without a tap?]`
2. **"App is public" is a build setting, off by default.** It is turned on the day Google publishes
   the app. Name: `VITE_ANDROID_APP_PUBLIC`. P1738 D12's browser offer reads the same one.
3. **Wrong-device escape.** An Android phone in "desktop site" mode, and a Chromebook, count as
   computers (P1738 Solution 8), so the computer view also offers the Google Play link once the app is
   public.
4. **Analytics.** Reuse the install events with a new source value, `app_page`.

`[FOUNDER DECISION: all copy: title, one-line reason, each button, the "already installed" line]`
`[FOUNDER DECISION: computer view: QR code, plain address, or neither]`
`[FOUNDER DECISION: is the page linked from the site menu or footer, or only shared by hand?]`

## Risks / Non-Goals

| Risk | Label | Note |
|---|---|---|
| The Play link ships before the app is public and opens an error page | MITIGATE | Build setting off by default; the check is in Done-When |
| iPhone people inside an in-app browser (WhatsApp, Instagram) may not have add to home screen | MITIGATE | The Safari line shows on every iPhone, so no in-app-browser check is needed. Which in-app browsers lack it is UNVERIFIED |
| P1593 rules that the label "Install as app" must not imply an app store | ACCEPT | Only this page's Android button names Google Play; the menu label is P1738 D12's matter |
| Firefox on a computer may have no install option, so the existing steps may not work there (UNVERIFIED) | MITIGATE | Check in Firefox during the build; if so, show the plain address instead of the steps |
| A later App Link claim could send `/app` into the Android app | MITIGATE | P1738 claims sign-in paths only; `/app` is not one |

**Non-Goals**
- Do NOT change the avatar-menu row or the return-visit strip; P1738 D12 owns those.
- Do NOT add an App Store link; the iPhone app is a later spec (P1738 D4).
- Do NOT build a new install mechanism or a new device check.

## Acceptance Criteria

- [ ] Signed out, `/app` opens at 320 px, 375 px and desktop widths with no sideways scroll, one filled
      button at most, and text contrast of at least 4.5:1 in light and dark.
- [ ] Android Chrome, setting off: the web install is offered and no Google Play link is on the page.
- [ ] Android Chrome, setting on: the main button's address is the Play page of `com.claritypledge.app`,
      and the small link under it installs the web version.
- [ ] iPhone Safari: the add-to-home-screen steps open.
- [ ] Desktop Chrome: the browser's install prompt opens when there is one, otherwise the steps open.
- [ ] Desktop Firefox: the page offers only a path that works there.
- [ ] Desktop: the Google Play link is absent with the setting off and present with it on.
- [ ] Android Chrome, setting on, store app installed: the main button opens the app.
- [ ] Running as the home-screen app, and inside the Android store app, the page offers no install.

## Done-When

- [ ] The founder's approval of the copy is recorded here, with its date.
- [ ] Unit tests check what the page shows for each row of the Solution table (device, installed and
      setting are stubbed; real prompts are checked by hand above), and the setting-off test fails when the Play
      link is forced on.
- [ ] The production build with the setting unset contains no Play link in the rendered page.
      `[post-deploy]` re-check on claritypledge.com/app.

## Alternatives Considered

| Option | Verdict |
|---|---|
| Automatic redirect on Android | Open: a founder decision above. It hides the web version and breaks for phones without Google Play |
| Send the Google Play link directly | Rejected by the request: it fails on iPhone and computers |
| Reuse the avatar menu only | Rejected: signed-out people have no avatar menu, and there is nothing to link to |

## Related

- P1738 (Android app; D3, D4, D12, Solution 8), P1593 (install offer and its label).
- decisions.md 2026-10-29 [product] (P1593).
