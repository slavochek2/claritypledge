---
status: in-progress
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
delivery_stage: fix
pipeline_ran: [create-bug, reproduce, fix]
reproduce_artifact:
  test_file: e2e/p1938-reproduce.spec.ts
  root_cause: "The header row holding the avatar and the text column was a flex row without min-w-0, so it never shrank to the card; the name and handle could not wrap"
  confidence: high
  surfaces_in_scope: [profile-header-name, profile-header-handle]
  reproduced_at: 2026-12-27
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

- [ ] At 375 and 320 px, a profile with a long name and a long handle shows both in full, wrapped inside the card, with no part past the card edge and no sideways scroll
- [ ] The copy icon is fully visible and copying the handle still works
- [ ] A profile with a short name looks as before
- [ ] No console errors on the profile page
