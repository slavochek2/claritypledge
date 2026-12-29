---
status: all-done
type: story
rank: 469
workstream: clarity-chat
created_date: '2026-12-29'
tags: [chat, groups, meetings]
disclosure: public
pipeline_ran: [create-spec, dev, ship]
drafted_by: opus
exec_model: sonnet
exec_effort: medium
driver: heuristic
completed_at: 2026-12-29
---

# P1952: Tap a group's name to see who is in it

## Problem

In a one-to-one chat the title opens the person's profile, in a channel the group's page, in an event chat the event's page.
In a group or meeting it does nothing: Members is only behind the three dots. A meeting with one other person also looks
almost like a one-to-one chat, because its title is that person's name. The founder mixed the two up on 2026-12-28 and told
them apart only by the small people icon.

> Founder, verbatim: "maybe the click on the here in the screenshot shouldn't it open members [...] isn't it how whatsapp
> does it"

## Appetite

One screen, reversible with a revert, no open decision except wording.

## Solution

Groups and meetings only (the same kind of chat, P1748 and P1800):

1. **The whole title** (icon, name and the new line) opens the existing Members list.
2. **A second line under the name:** "3 members", or "1 member". It counts what the Members list counts, me included. Until
   the number is known, or if it cannot be read, the line is absent and the title still opens the list.
3. **"Add people" at the top of the Members list**, for the host only. It opens the existing Add people box; closing that
   returns to the list with the new people in it. The three-dots menu keeps its items.
4. The number follows joins, leaves, adds and removals the open chat already hears about. No timer.

## Risks / Non-Goals

| Risk | Label | Note |
|---|---|---|
| One more small read each time a group is opened | ACCEPT | See Cost Budget. The existing meeting-info read already returns the count |
| P1947 changes the name in the same header | MITIGATE | Whichever ships second keeps both: P1947 owns the name, this the line under it |

**Non-Goals:** no change to one-to-one, channel, event or agent chat titles. Do NOT add group descriptions, media, search or
settings. Do NOT rename "Invite link". Do NOT change who may add, remove or see members.

## Acceptance Criteria

- [x] In a group and in a meeting, clicking the icon, the name or the line opens Members. (browser: group at 1280/390/320; icon, name and line at 375)
- [x] A meeting with one other person shows their name with "2 members" under it. (browser: host admits a guest, "Gina & Hana", "2 members"; the name is P1947's default)
- [x] As host I see "Add people" in that list, add someone, and see them in it. Others do not see the button. (browser: host adds; a member sees no button)
- [x] When someone joins, leaves or is removed while I have the chat open, the number changes. (browser: add, leave, removal, host admit. A join through the link writes no chat line, so other members see it when they next open the chat, per Solution 4)
- [x] One-to-one, channel, event and agent chat titles do what they did before. (only the group branch of the header changed; full unit suite passed on the first build)

> Dropped (founder, 2026-12-29): "A guest in a meeting (P1809) can open the list". P1809 D11 gives a guest no chat page, only
> the call screen, so a guest has no title to tap.

## Done-When

- [x] The title is a button with a name a screen reader says, works with Enter and Space, and gets focus back when the list closes.
- [x] Moving to another group with the list open never shows the first group's people (2026-12-12, P1837). (unit test)
- [x] With the read failing, the title still opens Members and no wrong number shows. (unit test)
- [x] At 320 px, 375 px and desktop, a 60-character name is cut with "…" and pushes no header button off the screen. (browser; below 360 px the icon is smaller so the count is not cut)

## UI Contract

[FOUNDER DECISION: copy. Placeholders.] "3 members" / "1 member" · "Add people" (the wording already used in the menu).

## Founder Decisions

1. **The label next to the group's maker says "Admin"** (2026-12-29), not "Creator". It still marks who made the group;
   labelling whoever manages it after they leave is filed as a follow-up (it needs a server change).
   Known limitation, run on TEST 2026-12-29: a maker who leaves and comes back by the link has no host rights but is still
   labelled "Admin". The same follow-up fixes both.
2. **The guest criterion is dropped** (2026-12-29).

## Cost Budget

| Measure | Per user | Per hour | Per test run |
|---|---|---|---|
| Requests | 1 per group chat opened: 20 a day = 20 | 0 while idle | about 10 |
| Egress (bytes) | 20 x about 0.5 KB = 10 KB a day | 0 | 5 KB |
| Log lines | 20 a day | 0 | 10 |
| Service unit | none | none | none |

- **Fits the plan limit today?** Requests have no cap on the Supabase plan; egress is 10 KB x active users x 30 days, 0.3 MB a
  month each. Fits.
- **Fits at 10x?** Yes, 3 MB a month each. No upgrade.

## Related

P1748 meetings · P1800 groups · P1820 Add people · P1837 dialogs per chat · P1857 members list · P1947 meeting names · P1946
request a call
