---
status: all-done
type: story
rank: 443
workstream: product
created_date: '2026-12-22'
tags: [android, app, pwa, install]
disclosure: public
pipeline_ran: [create-spec, dev, ship]
drafted_by: opus
exec_model: opus
exec_effort: medium
driver: anomaly
related: [p1593, p1738, p1761, p1816]
spec_review_hash: ef357affb288030088391e027c7c2b98b1a260ac0f2df517867441eae50f8ccc
spec_review_vendors: [codex, gemini, openrouter]
completed_at: 2026-12-23
---

# P1901: The menu leads to the app page, not to the old web install

## Problem

**Situation:** The Android app is public on Google Play and `/app` offers it (P1761).
**Complication:** Nothing on the site links to `/app`. The account menu still says "Install as app" and
installs the web version, on Android too. The phone strip from the second visit does the same.

> Founder, 2026-12-22: *"we relased /app - but in menue its not theere at all .. we still have old
> "install app" - taht installs pwa.."*

## Appetite

- **Blast radius:** low to medium. One menu row, one strip, one card. No data, no sign-in.
- **Reversibility:** git revert.
- **Decision density:** none left. Texts approved by the founder, 2026-12-22.

## Solution

"Public" below means the existing build setting `VITE_ANDROID_APP_PUBLIC` is `true`.

| Place | Now | New |
|---|---|---|
| Account menu row (Me sheet, dropdown, sidebar), every device | "Install as app", installs the web version | "Get the app", opens `/app` |
| Phone strip, Android, app public | "Add Clarity Pledge to your home screen", installs the web version | "Get the app", opens the Google Play page |
| Same, when the browser reports the Android app is already installed | Shown | Not shown |
| Phone strip on iPhone and iPad, or while the app is not public | Home Screen steps or web install | No change |
| Phone strip on `/app` itself, every phone | Shown | Not shown: the page is the offer |
| `/app`, Computer card, on a computer whose browser offers an install | "Use it in your browser", opens the site | "Install on your computer", starts the browser's install |
| `/app`, Computer card, everywhere else | "Use it in your browser" | No change |

When the row and strip show is otherwise unchanged (P1593). The row shows in every browser tab, and hides in the
home-screen web app, inside the Android app, and in a tab right after it installed the web version. A tab still shows it when the Android app is installed; Google Play
then says "Open". The strip starts from the second visit on phones, stays off 30 days after a dismiss, and never covers
today's event. It waits for the browser's answer about the installed app, so it never appears and then vanishes.

"On a computer whose browser offers an install" means not a phone or tablet, and the browser handed the site its
one-time install prompt. A tablet that presents itself as a computer counts as one. After the prompt is used or refused, the card goes back to "Use it in your browser".

**Events:** `pwa_install_prompted` keeps its name. `avatar_menu` now carries `via: app_page` (it means "opened /app"),
the Android strip `via: google_play`, the Computer card `source: app_page, via: browser`.

**Support:** the guide's Home Screen line names "Install as app"; it now names "Get the app". Its
`video-demo` link points to the current 2:57 film (`youtube.com/watch?v=UtzopFd39Qw`), since the older one is unlisted.

## Alternatives Considered

- **Menu row straight to Google Play on Android.** Saves a tap, but needs a different row per device, and
  a person at a computer never learns there is an Android app.
- **Wait for P1816** (one rule for every ask). That spec decides when to ask; this one fixes where an
  existing offer leads.

## Invariants

- Inside the Android app there is no install row and no strip (P1738 Solution 8). `/app` itself, opened there by a link, is unchanged.
- No Google Play link in the strip or on `/app` while the app is not public (P1761). The update notice inside the app is separate.
- No unasked install offer on computers (decisions.md 2026-03-12). The row and card are opened on purpose.

## Risks / Non-Goals

| Risk | Label | Note |
|---|---|---|
| Android phones without Google Play lose our web install, in the row and the strip | ACCEPT | P1738 D12 planned a small "or install the web version" link. The 40 px strip has no room for it, and the browser's own menu still installs. |
| Safari and Firefox on a computer lose the written install steps the old row showed | ACCEPT | `/app` says "Use it in your browser" there. |
| People with the home-screen web app on Android do not learn of the Android app | DEFER | P1816 owns who is asked and when. |
| D12 also planned "Open the app" when it is installed | ACCEPT | The strip hides instead: nothing to install. P1816 may add it. |
| The browser cannot report the installed app (older browsers) | ACCEPT | The strip shows; Google Play then says "Open". |

**Non-Goals:** no change to when we ask (P1816), no new asks, no change to the iPhone steps.

## Acceptance Criteria

- [x] Signed in on a computer, an Android phone and an iPhone, the account menu shows "Get the app" and it opens `/app`. "Install as app" is gone.
- [x] Android, app public, second visit: the strip says "Get the app" and opens the Google Play page.
- [x] Android, app not public: the strip behaves as before, with no Google Play link.
- [x] iPhone: the strip still opens the Home Screen steps.
- [x] Android app reported as installed: no strip.
- [x] `/app` on a computer whose browser offers an install: the card says "Install on your computer" and starts it; otherwise "Use it in your browser" opens the site.
- [x] Inside the Android app and in the home-screen web app: no row and no strip.

## Done-When

- [x] Unit tests cover every row of the Solution table.
- [x] The decision log says what this changes in P1593 and P1738 D12.
- [x] The support guide and its generated copies say "Get the app" and link the current film.
- [x] Menu, strip and `/app` looked at in a browser at 320 px, 375 px and desktop. (2026-12-23, local, Playwright with a test account and staged phone browsers: strip, menu and page as in the table, no sideways scroll, the browser's install prompt was staged. A real phone was not checked.)

## Related

- P1593 (install row and strip), P1738 D12, P1761 (`/app`), P1816 (when we ask).
