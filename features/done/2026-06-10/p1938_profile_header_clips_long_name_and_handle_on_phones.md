---
status: all-done
type: bug
rank: 465
severity: low
date_reported: '2026-12-26'
created_date: '2026-12-26'
drafted_by: opus
exec_model: sonnet
exec_effort: medium
tags: [profile, mobile, layout]
disclosure: public
date_resolved: '2026-12-27'
root_cause: "The header row holding the avatar and the text column was a flex row without min-w-0, so it never shrank to the card, and the name, role and handle could not wrap; the card's overflow-hidden then cut them off"
resolution: "min-w-0 on the header row; overflow-wrap:anywhere on the name and the role; the handle text in its own wrapping span inside a button that may shrink, with the copy icon kept at full size"
pipeline_ran: [create-bug, reproduce, fix]
reproduce_artifact:
  test_file: e2e/p1938-reproduce.spec.ts
  root_cause: "The header row holding the avatar and the text column was a flex row without min-w-0, so it never shrank to the card; the name and handle could not wrap"
  confidence: high
  surfaces_in_scope: [profile-header-name, profile-header-handle]
  reproduced_at: 2026-12-27
completed_at: 2026-12-26
---

# P1938: A profile's name and handle run past the card edge on phones

## Summary

On a profile page at 375 and 320 px wide, a long name and a long handle are cut off at the card's right edge with no wrapping or ellipsis, and the copy icon beside the handle is cut off with them. Found by the visual check of P1937 (a profile opened from a call).

## Root Cause

The name heading (`profile-page-v2.tsx`, the non-agent `<h2 className="text-xl font-bold text-foreground">`) has no `break-words`, so a long unbroken name cannot wrap. The handle is one `inline-flex` button (`profile-contact-row.tsx`, `data-testid="profile-handle"`) holding `@{slug}` and the copy icon, with no `min-w-0` or word breaking, so it cannot shrink below the handle's width. Confirmed by reading the code; not yet confirmed whether a parent clips with `overflow-hidden` or the page scrolls sideways.

## Reproduction Steps

1. Signed in on TEST, open the profile `/p/<slug>` of a person whose name is a long unbroken word and whose handle is long (test accounts made by the e2e suite have both, e.g. a 16-character name and a 38-character handle).
2. View it at 375 px wide, then at 320 px.
3. Observe: the name touches or runs past the card's right edge (at 320 px it is cut mid-word), the handle is cut, and the copy icon is partly or fully hidden.

**Reproduction rate:** 100% for long names and handles. Short real names are not affected.

## Expected Behavior

The name and the handle wrap inside the card at any width down to 320 px; the copy icon stays visible and tappable.

## Actual Behavior

Hard clip at the card edge, no ellipsis; the copy icon is cut off (from the P1937 visual check: "Name 'Hostpmy4mmhb...' is cut mid-word at the card edge ... copy icon fully clipped").

## Affected Files

- `src/app/pages/profile-page-v2.tsx`: the profile header's name `<h2>` (non-agent branch)
- `src/app/components/profile/profile-contact-row.tsx`: the handle button

## Severity

**Low**: only long unbroken names and handles, mostly test accounts; nothing is lost, but the copy button can become unreachable.

## Fix Approach

Let both wrap: `break-words` (or `[overflow-wrap:anywhere]`) on the name heading; on the handle button `min-w-0 max-w-full`, with the handle text in its own span that breaks anywhere and the icon `shrink-0` so it stays visible.

## Cost Budget

`e2e/p1938-reproduce.spec.ts` creates and deletes test users and loads profile pages against TEST, so rule 6 applies
(docs/technical/metered-services.md). The app change itself is CSS only and adds no traffic. Measured on one full run
of the spec (2 tests: 375 and 320 px):

| Measure | Per user | Per hour | Per test run |
|---|---|---|---|
| Requests | n/a (no new app traffic) | n/a | browser: 420 measured (2 tests x about 210 each, each test opening 4 pages) + users: 2 created + 2 deleted + 1 ledger + 2 sweep = about 427 |
| Egress (bytes) | n/a | n/a | 97 KB measured (response bodies + headers of the 420 browser requests) |
| Log lines | n/a | n/a | at most 4 generate-banner 500s (up to one per visit to a new profile, 2 visits per test; the P1565 non-prod refusal) + the requests above |
| Service unit | n/a | n/a | 2 test users (MAU) per run; at most 4 edge function invocations (generate-banner) per run |

1. **Fits the plan limit today?** Yes. Against the Supabase Free row (test organisation): egress 97 KB x runs per month,
   MAU 2 x runs per month against 50,000, edge function invocations 4 x runs per month against 500,000. This spec
   runs only when someone runs it or the e2e suite runs, so runs per month is the e2e suite's run count; each line is
   far below its limit at that count.
2. **Fits at 10x?** Yes: 970 KB, 20 MAU and 40 invocations per 10 runs remain small against each limit.
3. Neither answer is no, so no upgrade is needed.

## Acceptance Criteria

- [x] At 375 and 320 px, a profile with a long name and a long handle shows both in full, wrapped inside the card, with no part past the card edge and no sideways scroll. Evidence: `e2e/p1938-reproduce.spec.ts` measures the name, role, handle, the handle's painted text and the copy icon against the card's right edge, at both widths, on another person's profile and on the long-named person's own profile: all inside (the name 17 px inside the edge, the handle text 43 to 44 px), no sideways scroll. On the old code the same test fails with the name and handle 200 px past the edge and the role 92 px.
- [x] The copy icon is fully visible and copying the handle still works. Evidence: the icon measures 21 px inside the card edge; the test taps the handle and reads `@<handle>` from the clipboard at both widths.
- [x] A profile with a short name looks as before. Evidence: the test measures the short-named viewer's own profile inside the card at both widths; screenshots at 1280, 375 and 320 px checked by a separate visual QA reviewer (two rounds): nothing overflows or is cut off.
- [x] No console errors on the profile page. Evidence: the test fails on any console error and on any 5xx response other than `generate-banner`, which TEST answers with 500 by design (P1565 bars AI image generation off prod); the console 500 lines allowed are capped at that count.

## Resolution

The header row (`flex items-center gap-4`, avatar plus text column) had no `min-w-0`, so as a flex item it could not shrink below its widest word and pushed the text past the card, whose `overflow-hidden` cut it off. It now has `min-w-0`; the name and the role use `overflow-wrap:anywhere` (only `anywhere`, not `break-words`, lowers a flex item's minimum width); the handle text sits in its own wrapping span inside a button with `min-w-0 max-w-full`, and the copy icon is `shrink-0`. The card carries `data-testid="profile-card"` for the test.

## Known Limitations

- An agent's profile truncates a long name with an ellipsis (its byline does so by design, with the full name in the title); unchanged.
- Visual QA notes that predate this fix and are unchanged: the handle sits 4 px right of the name (the button's padding), the name touches the banner's lower edge, and the edit and share buttons on the banner are 32 px.
