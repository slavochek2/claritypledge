---
status: all-done
type: story
rank: 338
workstream: clarity-chat
created_date: '2026-12-08'
tags: [navigation, clarity-chat, p1748]
disclosure: public
depends_on: p1748
pipeline_ran: [create-spec, dev, ship]
drafted_by: opus
exec_model: sonnet
exec_effort: medium
driver: heuristic
spec_review_hash: 6805e965e5a4fce89ac27724586fc1ad8cc6c20446a29ce65ee2a9b91a1b4d8f
spec_review_vendors: [gemini, openrouter]
completed_at: 2026-12-08
---

# P1801: Signed in, Chats is the first tab and where you land; Home becomes Feed, second

## Problem

**Situation:** Since P1545 (decisions.md 2026-10-22, "Feed home again") a signed-in person lands on
the feed. The phone bar is Home · Chats · Events · Artifacts plus the Me sheet, the desktop sidebar
Home · Chats · Events · Artifacts · My Profile, and Home means the feed (`shell-nav.ts`
`PHONE_TAB_IDS`, `SIDEBAR_ENTRY_IDS`). The
reason then: "there are few chats, so the first screen looks empty."

**Complication:** With meetings (P1748) and groups (P1800), chats become the main thing people do.
The founder, 2026-12-08:

> "once we did it, chats now is the main feature, not feed anymore. Feed we kept ... as a starting
> page. And that's fine when the person is not logged in. But when they're logged in, I think chats
> should be the most left ... and then be renamed home to feed and put it as a second ... both
> desktop and mobile." "(and give it feed icon)"

Asked whether a person with no chats should land on the feed instead, the founder found a landing
place that depends on activity "weird"; the agreed answer was option A: always Chats, with an empty
state that is worth landing on.

**Question:** Reorder the signed-in navigation and landing, and give an empty Chats screen something
to do, so the October problem (an empty first screen) does not come back.

## Appetite

Blast radius: medium; it changes the first screen for every signed-in person, but no data. Reversibility:
high; a code revert. Decision density: low; order, landing and name are decided, copy is open.

## Invariants

- **Signed out, nothing changes:** "/" and every signed-out landing still go to the feed (P1392), and
  a signed-out visit to `/chats` still goes to the feed.
- **One landing place for everyone signed in**, whatever their activity. No rule that sends people
  with no chats elsewhere (founder, 2026-12-08).
- **Only "/" changes for signed-in people.** Every other link opens what it opens today: `/feed` stays
  the feed, `/chats/c/:id` opens that chat, `/home...` still redirects to `/chats...`, and the
  `?referrer=` / `?login=` links still go through the landing first.
- The P1545 Inbox rule (which chats enter Inbox, by kind) is unchanged, and Chats keeps its unread
  badge.

## Solution

1. **Order:** phone bar Chats · Feed · Events · Artifacts, Me sheet unchanged; desktop sidebar
   Chats · Feed · Events · Artifacts · My Profile. Both lists and the order the entries are built in
   (`useShellEntries`) change; the entry's id becomes `feed` wherever it names the feed.
2. **Rename** Home to **Feed**, with a newspaper icon instead of the house. It still opens `/feed`.
   The constant that today names the feed as "home" (`HOME_PATH`) gets a name that says feed, and
   every place that reads it is checked: some mean "the feed", one ("/" signed in) now means Chats.
3. **Landing:** a signed-in person opening "/" (also the installed app, whose start URL is "/")
   lands on `/chats`, keeping the query and hash as the redirect does today. While the session
   restores, the loader shows as today; if the profile cannot be read, the error with "Try again"
   shows as today.
4. **Empty Chats:** in the Inbox folder, once the chat list has first loaded and the person has no
   chat except their own agent chat (today's `!hasOtherChat` condition), both "No chats yet" and the
   hint below it ("Message someone from your groups or events…") are replaced by a short line and three actions: **New meeting** (P1748's
   menu, primary, the only full-width button, P955), **Find people** (opens New message, with its
   @handle search and My code) and **See the feed** (`/feed`). The other folders keep their lines.
   Nothing shows before the first load completes, so a returning person never sees it flash; a
   later background refresh does not hide or show it. Whether P1748's menu opens from here or the
   button repeats it is decided at build.
   **Decided at build (P1801 /dev):** the empty state (`ChatsEmptyState.tsx`) takes an optional
   `onNewMeeting`; P1748 passes the same handler its header button opens, so the button repeats the
   menu rather than owning a second one. Until P1748 ships, no New meeting button renders (never a dead
   one) and Find people is the one primary; AC 6's New meeting clause waits on that wiring.

## UI Contract

[FOUNDER DECISION: copy and icon] Placeholders: tab "Feed"; empty state "Your chats will show here",
"New meeting", "Find people", "See the feed". Icon: a newspaper, not RSS (RSS reads as a technical
feed).

## Risks / Non-Goals

| Risk | Label | Note |
|---|---|---|
| A new member's first screen is the empty state, not content | MITIGATE | Solution 4: three actions, one of them the feed. |
| Existing tests and links assume Home = feed first | MITIGATE | Update them (e.g. `p1545-nav-routes.test.ts`); links behave as the third invariant says. |
| P1545 had the founder pick from mock variants before its build | ACCEPT | That was its own build's process; here the order and landing were decided in conversation, and the founder confirms copy and icon in the browser (Done-When). |
| People used to tapping the first tab for the feed tap Chats | ACCEPT | Small user base; the feed is one tab over. |

**Non-Goals**
- Do NOT change the signed-out landing or the feed itself.
- Do NOT change which chats enter the Inbox, or the Chats folders.
- Do NOT move Artifacts, change the Me sheet or My Profile, or add a Meetings tab (P1748 decision 4).

## Acceptance Criteria

- [x] Signed in on a phone, the bar reads Chats · Feed · Events · Artifacts with the newspaper icon on
      Feed, and the Me sheet is unchanged.
- [x] Signed in on desktop, the sidebar reads Chats · Feed · Events · Artifacts · My Profile.
- [x] Signed in, opening "/" lands on Chats, for a person with chats and one with none; a query
      and hash on "/" survive the redirect.
- [x] Signed in, `/feed` shows the feed, `/chats/c/:id` opens that chat, `/home` goes to `/chats`, and a
      `?referrer=` link still reaches the landing (tested in `p1545-nav-routes.test.ts` or its
      successor).
- [x] Signed out, "/" and `/chats` land on the feed, as before.
- [x] A signed-in person with no chats sees, in Inbox, Find people (opens New message) and See the
      feed (opens `/feed`); a person with chats never sees it, even while the list loads. **New
      meeting moved to P1748** (founder, at UAT): it is built there and passes `onNewMeeting` to
      `ChatsEmptyState`, which then makes it the one full-width primary.

## Done-When

- [x] UI Contract copy and icon confirmed by the founder (at UAT, as built).
- [x] Every Acceptance Criterion ticked, checked in the browser at 375px, 320px and desktop.

## Related

- decisions.md 2026-10-22 (P1545) "Feed home again": this spec reverses its Home decision for
  signed-in people; its Inbox rule stands.
- [P1748](../../p1748_ad_hoc_meeting_links_for_guests.md): New meeting, used by the empty state.
- [P1800](../../p1800_new_group_from_chats.md): New group.
- P1392: signed-out "/" goes to the feed.
