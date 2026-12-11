---
status: all-done
type: story
rank: 363
created_date: '2026-11-26'
tags:
  - calls
  - android
  - app
  - notifications
disclosure: public
pipeline_ran: [create-spec, dev, ship, dev.2]
drafted_by: opus
exec_model: opus
exec_effort: high
driver: heuristic
related:
  - p1688
  - p1711
  - p1593
  - p1325
  - p1380
spec_review_hash: b3f6ecf745dc181f4d4a76a14b16e9cd8d0b85440bbc357d840ef0bac777b35e
spec_review_vendors: [gemini, openrouter]
completed_at: 2026-12-11
---

# P1738: An Android app in Google Play whose calls ring

## Problem

> Founder framing, verbatim, 2026-11-26: *"I think in-app calls have limited power if people don't
> receive them."* And, after the options were laid out: *"people need to ring"*.

**Situation:** Clarity Pledge installs as a home-screen web app (P1593: "Install as app" in the
avatar menu) and sends no notifications of any kind. No code in `src/` or `supabase/functions/`
calls `PushManager` or `showNotification` (grepped 2026-11-26). Calls exist on a development page
(P1688, ready to ship). The call inside a chat, including a direct call that rings the other
person's open browser tab, is built on P1711's branch and not shipped.

**Complication:** Once rooms have calls, only people who already have the room open can join. A
person whose phone is in their pocket cannot be reached from inside the product. A home-screen web
app can show notifications, but it cannot ring the way a phone call does. Ringing means a ringtone
that continues until answered and a full-screen Accept / Decline over the lock screen. On Android
that full-screen alert goes by default only to apps "that provide calling and alarm
functionalities" ([source.android.com](https://source.android.com/docs/core/permissions/fsi-limits),
read 2026-11-26).

**Question:** What does an installable Android app look like that rings a person when someone calls
them in a room, while the website keeps working exactly as before for everyone who never installs
the app?

## Appetite

**Blast radius:** high. It adds a new platform: an Android app published under the project's name
in a public store. It touches every sign-in path, since email links and Google sign-in must work
inside the app. It also adds a table of registered phones, a push step on P1711's ring, a decline-by-token path,
and an external service (Firebase Cloud Messaging), and it exposes native phone functions to the
live website.
**Reversibility:** medium. Website changes revert with git, and the table and functions can be
dropped. A store listing can be unpublished, but installed copies stay on phones until their owners
remove them.
**Decision density:** high, now answered (D1 to D14). What remains is conditional on the shell
proof (Open Questions).

## Resolved Decisions

| # | Date | Decision | Source |
|---|---|---|---|
| D1 | 2026-11-26 | Calls must ring. A notification alone is not enough. | Founder: *"people need to ring"* |
| D2 | 2026-11-26 | The app is the existing website inside an Android shell, plus native parts for ringing and for keeping a call alive. No full native rewrite. Which shell is used is settled by the proof in Solution 0. | Founder: *"i guess fully naitve means rewriign everhing!?! we cant or dont want to do that"* |
| D3 | 2026-11-26 | The website stays as it is. People who never install the app keep using it unchanged. | Founder: *"some peopel might stillw ant to use the website"* |
| D4 | 2026-11-26 | Google Play first. iPhone / App Store is a later, separate spec. | Founder: *"c- yes google first"* |
| D5 | 2026-11-26 | The founder sets up the Google side (developer account, payment, identity check, Firebase project, testers) in a separate session. None of it is build work in this spec. | Founder, same conversation |
| D6 | 2026-11-26 | A locked phone shows the caller's name and photo and the room, like WhatsApp. | Founder chose the recommended option after the spec review |
| D7 | 2026-11-26 | Inside the app, the Stripe membership and donation buttons are hidden. People pay on the website. The partnership package's "Buy for €1,450" button (`offers-section.tsx:473`), found after the question was asked, is the same kind (a card purchase) and is hidden with them, as the agent's reading of this answer. | Founder chose the recommended option after the spec review |
| D8 | 2026-11-26 | Part A and Part B go to Google Play together; Part A is never released alone. | Founder chose the recommended option after the spec review |
| D9 | 2026-11-26 | **Ringing follows P1711's direct call, unchanged.** Only direct chats ring; group and event calls show a Join line and ring no phone. Who may ring is P1711's join check (chat member, calls on, no block either way, founder-only until P1711 requirement 9). It rings for 45 seconds (`ring_until`). P1711's limit applies: a fourth unanswered ring of the same person by the same caller within 15 minutes is refused. No answer ends the call as missed, with a line in both chats and "No answer" and Call again for the caller. Busy, Accept on another device and the rest are P1711's D15 to D23. This spec adds the delivery to a locked phone and nothing to the rules. | Founder, verbatim: *"we already answered it and there is the session P1688 is being is working and it will be shipping shouldn't we go with what we decided there"*; P1711 D15 to D23 on `feature/p1711-calls-in-chats` |
| D10 | 2026-11-26 | A ring reaches a locked phone within 5 seconds in at least 19 of 20 tries on Wi-Fi, and 19 of 20 on mobile data. | Founder: *"yes all recommended"* |
| D11 | 2026-11-26 | App ID `com.claritypledge.app` (permanent once published), name "Clarity Pledge", "Clarity" under the icon, the existing site icon. The name and short name match the web app's manifest. | Founder: *"yes all recommended"* |
| D12 | 2026-11-26 | Once the app is public, the Android browser's install offer goes to Google Play, with a small "or install the web version" link under it for phones without Google Play. If the store app is already installed, the offer reads "Open the app". iPhone, iPad and computers keep the web install unchanged. Before the app is public, the offer stays as it is. | Founder: *"yes all recommended"*, after asking how devices are told apart |
| D13 | 2026-11-26 | The agent drafts the store listing in the site's current voice. The founder approves it on one page, together with P1711's call wording page. | Founder: *"yes all recommended"* |
| D14 | 2026-11-26 | A company developer account, in the name of the founder's company (named in the private account registry, `.private/docs/accounts.md`), not a personal one. The setup session checks three things before paying: the company's business ID number, whether the listing can show "Clarity Pledge" as the developer, and whether the 12-tester rule really does not apply to company accounts. | Founder: *"better company accoutn"* |
| D15 | 2026-11-28 | Inside the app, the pricing page (`/pricing`, and `/program` and `/offers`, which redirect to it) sends people to the home page. With its buy buttons hidden (D7) it showed cards that lead nowhere, an empty "Join" section and refund and tax text. No menu links to it; it is reached only by a typed or shared link. Browsers are unchanged. |
| D16 | 2026-11-30 | The founder approved the A4 drafts: the privacy-policy row, paragraph and retention line as written, the contract legal basis, and the data-safety answers (re-checked against the internal-track build before submitting). The agent drafts the deletion page for approval. The public developer name changes from "ClarityPledge" to "Clarity Pledge". |
| D17 | 2026-12-03 | Play Console answers: category Communication; target age 18 and over in the store, while the site's own terms stay 16 and over; Google's extra "Restrict Minor Access" switch stays off unless Google requires it. Account deletion uses a section of the privacy policy (`/privacy-policy#delete-your-account`), not a separate page. A Report button and a login for Google's reviewers are planned in their own specs and land before submission. | Founder, after the options were laid out: *"ok lets do it all"* |
| D18 | 2026-12-03 | Shell: Capacitor (founder, 2026-12-03, "ok" to "do you choose Capacitor?"). Chosen under the looser criterion 1 rule and the pledge removal above; the TWA had one disturbed failing run on another phone; one unexplained 20 s sound gap is an accepted risk to watch | Founder, in chat; test results in this spec |
| D19 | 2026-12-10 | **Which links the app opens** (its two lists replaced the same day by D20). Rule: links that need you to be signed in to do something open in the app; links for reading or sharing stay in the browser. In the app: events (`/events/:slug` and its room, meet, host, prepare, ready and close pages), chats and calls (`/chat`, `/chats/*`, `/meet`, `/live/:code`), invites (`/groups/:slug/join`, `/agreements/:id/accept`), the signed-in home (`/home/*`, `/me`) and sign-in (`/auth/verify`, `/auth/event-link`, `/auth/app-return`, unchanged). In the browser: `/`, `/about`, `/pricing`, blog, article and feed, `/p/*` profiles, `/letter/*` (for now), docs, donate, privacy, admin. When Chrome, on a phone that has the app, shows a signed-out page from the in-app list, it shows a banner, "You're signed in in the app. Open there.", with a button that opens the app. How it is built: Solution 11. | Founder, 2026-12-10, after testing on a Samsung S25: a sign-in link opened the app and signed in there, but a meeting link (`/events/:slug/room`) opened in Chrome, signed out, and nothing on screen said why |
| D20 | 2026-12-10 | **Every link to the site opens the app** on a phone that has it, as YouTube or Zoom links do, replacing D19's two lists. D19's banner stays. Payment pages are not handed to the browser: Google's payments policy forbids "links, messaging, advertisements, or other calls to action" in an app that lead to payment outside Google Play, and says nothing about forwarding a link the app received, so they stay in the app, which already sends `/pricing`, `/program`, `/offers` and `/donate` to the home page (D7, D15). The agent checked the policy first, as recommended to the founder (support.google.com/googleplay/android-developer/answer/9858738, read 2026-12-10). How it is built: Solution 11. | Founder, 2026-12-10, after asking "if a person has an app why would we open links outside the app" and being shown how other apps do it: *"yes everyhting leerts do it"* |

## The plan, in one place (2026-12-03)

This section tracks the whole Android release across specs. Update it whenever a row changes.

| # | Work | Spec | State 2026-12-03 | Waits for |
|---|---|---|---|---|
| 1 | Shell chosen (Capacitor, D18) | this one | done | |
| 2 | Calls live for everyone | P1711, P1750 | both specs closed; confirm on prod before step 5 | |
| 3 | Report button | P1763 | app code and database saved, on TEST; places, removal, notices, review open | founder: wording, privacy text |
| 4 | Reviewer login | P1762 | designed | 3, for the order only |
| 5 | Real app, sign-in, then ringing | this one (A, B) | proof only | 2 |
| 6 | "Get the app" page | P1761 | backlog | 5 |
| 7 | Automatic Android releases | to be written as its own spec | proposal below | 5 |
| 8 | Internal test, Google review, public | this one | not started | 3 to 7; founder's Console steps |

Each spec keeps its own branch and ships on its own; this spec ships last. P1763 and P1762 may ship first, because
they also work on the website.

**Automatic releases (proposal; the founder asked for no extra steps and no button):** `/push` stays the only
command. Website-only pushes release no Android version. If a push changes Android code, a build starts after it: build,
tests, upload to the internal track, then a staged production rollout, at most one a day with the newest code.
Google may review it. `/day` shows build failures, rollout state, crashes and Google deadlines, and stays silent otherwise.
Unproven: production rollout through Google's API on our account, test coverage of ringing without a phone, and
where the upload key lives. The first production release is made by the founder in the Console.

**Founder's two sittings:** (1) now: the Console checks still open (Store steps 1). (2) When 3 to 6 are built:
wording, privacy text, listing, the phone run and the first release.

## Release order

- **Part 0, the shell proof:** settles which shell is used, before any of Part A is built (Solution
  0). Each criterion runs as soon as its own precondition is met, and the pick waits for all five:
  - criterion 1: P1688's development call page on main, included in the proof build at the test
    host below;
  - every criterion: an https test host on the standard port that the phone can open, accepted by
    the functions' origin check, serving a built deploy and `assetlinks.json` with the
    local signing fingerprint, allowed by the test auth server's redirect list, and for criterion 2
    sending sign-in mail through the release's mail provider and tracking setting;
  - criterion 3 under Capacitor: an Android sign-in client for the proof package and local signing
    fingerprint, from the founder's Google setup session (D5);
  - criterion 5: a Firebase project with the proof app registered (D5).
- **Part A, the app without ringing:** can be built alongside P1711. It covers the shell, sign-in
  inside the app, the phone registering itself, the version handshake, hiding the install offer in
  the app, and the store listing. It does not touch the call code.
- **Part B, ringing:** needs P1711 shipped, including its direct-call ring (P1711 D15 to D23), which
  this part reuses. It covers ringing, Accept / Decline, missed calls, and keeping the call
  alive with the screen locked.
- **Part A's criteria need the founder's developer account** (D5, D14), because they run on a build
  Google Play delivers (Play App Signing changes the fingerprint App Links and the TWA check). An
  internal-track upload is a test, not a release: D8 forbids a closed-test or production release
  of Part A alone, not internal testing.
- **No closed test is needed** (D14 checked in the founder's setup session, 2026-11-28): the Play
  account is an organization account, and Google's 12-tester rule covers only personal accounts
  created after 2023-11-13. Production access is requested once Part A and Part B pass on the
  internal track. P1711 requirement 9 (privacy) still gates any ring between people other than the
  founder's own test accounts (Invariants).

**Shipping:** one spec ships at once, so Part A, built early, waits on its branch for Part B (D8).
A Part A build without ringing is the "website in a box" that Google's minimum-functionality policy
is most likely to reject (Risks).

## Solution

0. **The shell proof (Part 0).** Two candidates. Both wrap the live website, and neither is a
   rewrite (D2):
   - **A Trusted Web Activity with native services.** The page runs in Chrome. The app package adds
     a native push receiver, the call screen and a call service, so ringing is native and never
     needs the page. It shares Chrome's storage, so an email link opened in Chrome lands in the same
     session. Google sign-in works because it is Chrome. A TWA opens without the browser bar only
     when the site's `assetlinks.json` vouches for the app, so that file is required for a TWA
     whether or not App Links are used; if it fails, the app falls back to a Chrome tab with the
     address bar showing. Unknown: whether a call running in Chrome stays connected with the screen
     locked, since the app's own call service does not protect Chrome's process. Also unknown: how
     the page learns it is inside the store app, and how the push token the native part holds
     reaches the server under the person's session. A TWA has no script bridge like Capacitor's,
     so this is tested in the proof (Decision Criteria 5), not assumed.
   - **A Capacitor shell loading the live site.** The page runs inside the app, so a native call
     service can keep it alive. But Capacitor's own documentation says loading a remote URL "is not
     intended for use in production"
     ([capacitorjs.com](https://capacitorjs.com/docs/config), read 2026-11-26). Google sign-in
     needs a native sign-in path, and the native bridge is exposed to the live site (Solution 9).

   Built on one Android phone against P1688's development call page, with a prod-shaped email, as a
   locally signed build. App Links and the TWA check are verified again on a Play-delivered build
   in Part A's criteria, since Play re-signs the app. The choice follows Decision Criteria below. Until the proof runs, the promise that "website changes
   reach the app without a store release" holds only for whichever shell passes criterion 4.

1. **The app.** ID, name and icon as D11. Built as a signed app
   bundle with Play App Signing, targeting the Android version Play requires of new apps at
   submission time (read then; Play raises it yearly). If the site cannot be reached, the app shows
   its own "can't reach Clarity Pledge, retry" screen.

2. **Signing in inside the app.** Three paths, each with a different problem:
   - **Email links** (`signInWithEmail` `src/app/data/api.ts:457`, `createProfile` `api.ts:371`,
     the /live verification `src/app/pages/me-page.tsx:38`) **finish in any browser.** The
     templates point at `/auth/verify` with a `token_hash`, which needs no PKCE code verifier
     (decisions.md 2026-09-16 [technical], P1325; `src/auth/AuthVerifyPage.tsx:17-19`). The
     problem is where the link opens. A link that opens in Chrome signs the person in in Chrome
     while the app stays signed out. Every auth link is also wrapped in the email provider's
     click-tracking redirect (same P1325 entry), so the link the phone receives is not a
     claritypledge.com address and Android App Links may never fire. The fix must work with
     prod-shaped email: either turn off click tracking for auth mail, or show that the redirect
     still hands off to the app. A typed code is not a free fallback. P1325 rejected it ("it adds a
     credential form to three screens"), and it would reverse that ruling.
   - **Event-email links** (`/auth/event-link`, P1380) open a peek-then-press ticket page and end
     at `/auth/verify`. They keep their confirmation step and their admin and host exclusion, so a
     test needs a non-admin account.
   - **Google sign-in** (`signInWithGoogle`, `api.ts:493`; the button appears on four screens).
     This is the only path where PKCE binds the sign-in to where it started. Google refuses sign-in
     inside an embedded browser. Under a Capacitor shell it needs native Google sign-in followed by
     a token sign-in from the page. Under a TWA it works unchanged.
     `[FOUNDER DECISION, only if the shell is Capacitor and native Google sign-in fails the proof:
     hide the Google button inside the app?]`.
   - **App Links** claim the whole host (D20), so on a phone with the app every link to the site
     opens the app, except the pages an outside service returns people to, such as `/auth/callback`,
     which the app hands back to the browser (Solution 11).
     Until 2026-12-10 they claimed only the three sign-in paths, so a meeting link opened in Chrome,
     signed out, while the app was signed in (D19). The host is the apex
     only, since `www` redirects (`vercel.json`) and verification does not follow redirects.
     `assetlinks.json` lists the Play App Signing fingerprint, not only the upload key.
   - **Sign-in started in Chrome, with the app installed.** Under a TWA, Chrome and the app share
     one session, so it is signed in in both. Under Capacitor, App Links open the email link in the
     app, which signs in there and leaves Chrome signed out. Without App Links, the link signs in
     Chrome only, and the app stays signed out until the person signs in from inside it. Capacitor
     was picked (D18), so Chrome stays signed out. That is why every link to the site opens the app
     when tapped from another app (D20), and why Chrome shows Solution 11's banner when it ends up
     on a page signed out.
   - **The host is a build setting.** The test build trusts the named test host (Done-When); the
     store build trusts the apex only. That covers App Links, `assetlinks.json` and Solution 9's
     bridge origin, so one build never trusts both.

3. **The phone registers itself.** A signed-in app stores its push token. The token is unique, and
   registering re-points it to the current person, so on a shared phone only the account signed in
   now rings. Each registration is bound to the person's auth session, and the push step sends
   only to registrations whose session still exists. That covers sign-out on this phone, a global
   sign-out from another device, an expired session and an offline sign-out, none of which runs a
   client hook. The session is the `session_id` claim of the person's access token at
   registration; the push step checks with the server role that this session still exists and has
   not passed its `not_after`, the same check P1711's respond function makes (P1711 D16). A sign-out made offline cannot reach the server, so until the phone
   reconnects that session stays live; the phone-side check in Solution 5 covers that window. A token is registered only once notification permission is granted and "receive
   calls" is on, since Android issues a push token even without permission. Registrations are
   deleted with the account (a foreign key to the account with
   cascade, covered by an integration test). A token Firebase reports as unregistered is deleted.
   Tokens are written only by their own session and read only by the server role that sends. Built in Part A as `push_registrations` with `register_push_token` and `unregister_push_token`
   (migrations `20261128070425`, `20261128071832`, `20261128072752` and `20261128073637`): an account keeps at most 10 phones (an 11th
   registration drops the least recently registered, never the phone registering), registering also
   removes the account's rows whose session has ended, an anonymous account cannot register, and only the
   session that registered a row can unregister it.
   **Retention (decided in `/dev`, 2026-11-28; the founder may change the figure):** a registration is
   kept until its phone unregisters, its account is deleted, another account takes the token, it falls out of
   the 10-phone cap, or its session ends (removed at the account's next registration). Part B adds the rest:
   its send deletes a row whose session has ended or that Firebase reports unregistered, and a daily sweep
   deletes rows not refreshed for 90 days. The app re-registers at every open, so that is 90 days after the
   phone last opened the app. Part A has no sweep; nothing sends before Part B.

4. **Ringing is P1711's direct call** *(Part B, D9)*. No new ring record and no new rule: the ring
   is the `chat_calls` row that P1711's `chat_call_ring` creates, with its `ring_until` deadline,
   and its outcome is the row's end reason. This spec adds one thing to that step. When the row is
   created, the server sends a high-priority Firebase Cloud Messaging message to each phone
   registered to the person called (Solution 3). It uses a service-account credential and an access
   token it caches. The push is sent only when `chat_call_ring` returns `ringing` for a row it
   created in that same call, so a ring P1711's rules refuse sends nothing. That excludes three
   paths that are not new rings: busy (the function creates the row, then ends it as `busy` at
   once), a repeated Call that returns the row already ringing, and a call answered at once because
   the other person was calling too. Group and event calls create no ringing row and push nothing. The
   message carries the call id, the caller's name and photo and the chat (D6), the deadline, and a
   ring token (Solution 5). A failed send never fails the ring: the browser tabs still ring as P1711
   designs.

5. **The incoming call** *(Part B)*.
   - **Permissions.** The app asks for notification permission when the person turns on
     "receive calls", not at install. It checks whether it may use the full-screen alert, and if
     not, it sends the person to the setting. When either is off, the app says calls cannot ring.
     The caller needs no new message: P1711's caller sees "Calling…" until a device reports it is
     ringing, then "Ringing…", so a phone that cannot ring leaves the caller on "Calling…", as an
     iPhone does today (P1711 D21, D22).
   - **The ring.** A ringtone that continues until the call is answered, declined, cancelled or
     past its deadline, and the full call screen on the lock screen, showing the caller's name,
     photo and chat (D6). The phone reports `ringing` once, as P1711's ringing tabs do, so the
     caller's screen moves to "Ringing…".
   - **Accept** opens the app in that chat, and the page then runs P1711's Accept (microphone first,
     then `accept`, D21). Join is authorised again at that moment by P1711's rules.
   - **Decline from the lock screen** works without the page, so it has no signed-in session to
     send. The push carries a ring token for that call, and the native screen posts it with the
     project's anon key, which is a signed project token on this server, so the functions gateway
     accepts it (`isValidJWT`, `supabase/selfhosted/functions-main/index.ts:96-98`; a new-style
     publishable key is not a token and would not pass). This is a token path into P1711's respond
     logic, for two actions only, each usable once: one `ringing` report and one `decline`, so the
     `ringing` report does not use up the Decline. The token is never stored on `chat_calls`,
     because that table is in the realtime feed the caller's page reads. It takes the same locks as
     `chat_call_respond`, so it cannot race an Accept or a cancel, and it returns the row as it now
     stands. The token is the authority for that call only and dies when the ring ends. It is never
     added to `supabase/no-verify-jwt-functions.txt`.
   - **No answer** is P1711's: the call ends as missed at `ring_until` (45 seconds), the caller sees
     "No answer" with Call again, and both chats get the missed-call line. The phone stops itself at
     the deadline and shows "Missed call from {name}".
   - **Permissions turned off later.** If the person turns notifications or the full-screen alert
     off in Android settings while the app is closed, nothing runs to tell the server. The app
     re-checks at every open and unregisters if either is off. Until that next open, a ring can be
     sent and silently not shown. The caller then stays on "Calling…", the same as for an iPhone
     (Risks).
   - **Stopping.** When the call stops ringing for any reason (cancelled, declined, answered in a
     browser tab or on another phone, missed), the server sends that person's phones a second
     message. It replaces the call screen with a visible notice: "Missed call from {name}"
     (cancelled or missed), "Answered on another device", or nothing after this phone's own Decline.
     It is never a silent high-priority message. Delivery is best effort, so the deadline is the
     backstop: a phone whose stop message is lost still stops at `ring_until`. A phone ignores a
     ring that arrives after its deadline or after its stop message. Before it rings, it checks that
     the ring is addressed to the person signed in on it now, so a message queued before a sign-out
     or account switch shows nothing. The stop message is sent from where P1711 ends a ring
     (`_chat_call_end`) and from where it sets `answered_at` (Accept, and both people pressing Call),
     not only from `chat_call_respond`.
   - **One ring inside the app.** P1711 rings an open page with its own notification and in-page
     ringtone (`src/lib/calls/call-notify.ts` on P1711's branch). Inside the store app the native
     call screen rings instead, and the page's own ring is switched off behind the store-app check,
     so the person never hears two ringtones or sees two Accept buttons. Browsers keep P1711's ring
     unchanged (D3).

6. **Keeping the call alive** *(Part B)*. While a call runs, the app keeps a foreground call
   service with an ongoing-call notification. It is started from the foreground after Accept,
   because Android refuses a microphone service started from the background. It uses the call
   service type, which needs Android's own-calls permission and the self-managed calling
   framework, so an incoming phone call during a Clarity call is handled the way calls handle each
   other: answering the phone call puts the Clarity call on hold (microphone and sound off, still
   in the room), and ending it resumes the Clarity call. Under Capacitor the page runs in the app's own process, so the app also holds the
   microphone permission and adds the microphone service type. Under a TWA the microphone is
   Chrome's, and the app's service does not cover it. The proof settles whether either keeps the
   page's audio running with the screen locked. With the screen locked the page is hidden, so
   P1711's hidden-tab decision applies inside the app too, and the app must not fall below it.

7. **Older app versions.** The first release already reports its version to the page. The website
   shows "please update" with the store link to a shell too old for it, and never while a call is
   on. The website's own new-version prompt (`src/lib/app-update-check.ts`, P1416) also stays
   quiet during a call. Whether the site's service worker runs inside the shell is decided in the
   proof, and the native bridge must be present after a page load the service worker controlled.

8. **The install offer.** Inside the app, no "Install as app" row and no install nudge.
   `getIsInstalled()` (`src/hooks/use-pwa-install.tsx:66-73`) checks only for standalone display
   mode, so without a change an embedded shell would offer to install the app it already is.
   **The store-app check is not that check.** The home-screen web app is also standalone, so
   reusing it to hide payments (Solution 10) would hide them from people who installed the web app
   too, which D3 forbids. The store-app check must be true only in the store app: the native
   bridge under Capacitor, or a launch marker the app sets under a TWA that survives a reload and
   in-app navigation. In a
   browser, P1593 named the offer "Install as app" because it "does not imply an app store"
   (decisions.md 2026-10-29 [product]). Once the app is public, D12 changes it on Android only:
   the offer goes to Google Play, with a small "or install the web version" link under it, and
   reads "Open the app" when the store app is installed. Whether the store app is installed is
   asked of Chrome, which answers only once the site and the app vouch for each other: the web
   manifest names the app under `related_applications` (absent from `vite.config.ts` today), and the
   app names the site back (an `asset_statements` entry in the app's own manifest; the site's
   `assetlinks.json` covers only the other direction, Solution 11). When that answer is unavailable, the offer goes to the Play page, which shows
   "Open" itself. The site's existing device check decides who counts as Android
   (`use-pwa-install.tsx:50-63`). Its known edges: an Android phone without Google Play gets the
   fallback link, while a phone set to "desktop site" and a Chromebook count as computers and keep
   the web install. This is the stated exception to D3.

9. **The native bridge's boundary** (Capacitor only). Native functions answer only pages loaded
   from the top-level origin `https://claritypledge.com`, never frames and never other hosts. The
   functions the page can reach are listed in the code and kept to the minimum (register token,
   report version, call state). The site's script policy allows inline script
   (`'unsafe-inline'` in `vercel.json`). So any script injection on the site could reach those
   functions, and tightening that policy later must be checked against the shell.

10. **The store.** The steps:
    - **Listing** text and screenshots, drafted by the agent and approved by the founder with P1711's
      call wording page (D13).
    - **Declarations** for the full-screen alert and the call service, with the demo video Play
      requires.
    - **Reviewer access:** two of the founder's own test accounts on the ring allowlist, so a
      reviewer can make a call between them without the invariant being broken. No submission
      asks a reviewer to call anyone else before P1711 requirement 9 is done.
    - **Data form:** a full inventory drawn from `src/app/content/privacy.md`. That means name,
      email and photo, messages and stories, audio and transcripts, app activity (Mixpanel),
      diagnostics (Sentry), and device identifiers (the push token), checked against what the chosen
      shell and the Firebase library actually send, plus how long ring and registration records
      are kept (call rows are P1711's `chat_calls` under D9, so their retention is P1711's; this
      spec decides only how long a registration outlives its last use, in `/dev`). The privacy policy gains a
      line naming Firebase. The account-deletion web address for the listing is a public page that
      explains the steps and what is deleted, linking to the Settings page
      (`src/app/pages/settings-page.tsx:170`, behind sign-in). Whether Play accepts a page behind
      sign-in alone is UNVERIFIED, so the public page avoids the question.
    - **Payments:** the site sells a membership and takes donations through Stripe
      (`src/app/components/landing/offers-section.tsx`, `src/lib/donate-links.ts`). Play's payments
      policy limits purchases inside an app that bypass Play billing. Inside the app these buttons are
      hidden (D7), behind the store-app check in Solution 8.
    - **Known gaps:** buttons that download a generated file (share images, badge, calendar file)
      may do nothing in the app. List them, and fix or accept each (Acceptance Criteria).

11. **Every link to the site opens the app (D20; the banner is D19's).** On a phone with the store
    app, a link to the build's host tapped in another app (a mail app, a chat app, a calendar) opens
    the app at that page, whatever the page. Inside the app nothing changes: the site's own links
    keep loading in the app.
    - **The manifest.** The App Links filter keeps its scheme and host and drops its three paths, so
      it matches every path on the build's one trusted host. Android verifies App Links per host, so
      `assetlinks.json` does not change. A phone without the app, an iPhone and a computer open
      links as before. If verification fails, Android opens the links in the browser, so a failed
      verification costs the app, never the link. The manifest also declares a `<queries>` entry for
      browsable `https` links, which Android 11 and later require before an app can see which
      browsers are installed (the hand-back below needs it).
    - **Pages an outside service sends people back to go back to the browser.** A flow that starts in
      a browser and leaves for another site must finish in that browser. With the whole host
      claimed, Chrome hands the return to the app instead; Part 0 saw exactly this with
      `/auth/app-return`. The website's Google sign-in is the case that breaks: it returns to
      `/auth/callback` with a one-time code that only the browser where it started can use (PKCE),
      so in the app it would fail. The hand-back list therefore holds `/auth/callback`,
      `/blog-subscribed` (the newsletter's return), and the site addresses that Stripe returns
      payers to, which are set in Stripe's dashboard, not in the repo. Read there at `/dev`
      (2026-12-10): four active payment links return to `/pricing?subscribed=1` (two), `/intro` and
      `/signup`; the rest end on Stripe's own confirmation page. `/intro` and `/signup` are handed
      back whole; `/pricing` only when it carries `subscribed`, so a plain `/pricing` link still
      opens the app (D20). A payment link added later must be checked the same way. Email sign-in is not affected: its links land on `/auth/verify` (P1325), which signs in
      and then moves to `/auth/callback` inside the same page, never through Android. The list also
      holds what is not a page of the site (spec review 2026-12-10): `/api/*`, `/basket` and
      `/basketball` (`vercel.json` redirects them through `/api/join-redirect` to an outside chat
      invite, which in the app would leave a blank screen on a cold start), and any path whose last
      segment ends in a known static extension, listed in the rules file (the static decks,
      `/filled/*.html`, downloads); a dotted slug such as `/p/jane.doe` is a page and stays in the
      app (code review, `/dev`). A new kind of download gets its extension added there.
    - **How the hand-back works.** "A browser" means an app other than this one that answers a
      plain link to a host this app does not claim (`queryIntentActivities`, which is why the
      manifest declares `<queries>`); Android's chooser (package `android`) is not one. The app
      opens the address in the browser that sent it: the package Chrome-family browsers put in
      `com.android.browser.application_id`, else the launch's referrer when it is an
      `android-app://` package, each used only if it is a browser by that definition. Otherwise the
      default browser (`resolveActivity` on such a link, when it names a browser), otherwise
      Android's chooser with this app left out (never a browser picked for the person: any app can
      declare itself a browser, and the address may carry a one-time code; security review, `/dev`).
      Which source decided is logged, so the S25 run shows it. A confirmed browser is named by
      package, so the link cannot come back to the app. If no browser is found, the app
      opens `/login` instead. It hands back the rebuilt, checked address, never the raw one it
      received. Links enter through `LinkActivity`, which owns the App Links filter and shows
      nothing (no window, not in Recents): it hands back, or passes the link to `MainActivity`. So
      a hand-back never starts Capacitor or shows the app, on a cold start or not, and a running
      app's page stays as it was. (Built this way at `/dev` instead of deciding inside
      `MainActivity.onCreate`, where Capacitor's `super.onCreate` already starts loading the page.)
      `MainActivity.loadAppLink` checks the same rules again, since it is exported too, and
      ignores a hand-back path. The hand-back is decided before anything else, including the
      in-call check below, so a sign-in
      started in Chrome during a call still finishes in Chrome and the call is untouched. Dynamic
      App Links could leave these pages out on Android 15 and later; not used, so one mechanism
      covers every version.
    - **Payment pages stay in the app** (D20). Inside the app `/pricing`, `/program`, `/offers`,
      `/donate` and `/donate/:amount` already go to the home page (D7, D15,
      `src/app/pages/donate-page.tsx`). Stripe's own payment links are on Stripe's host, so they
      never open the app.
    - **What `loadAppLink` keeps, drops and adds.** It keeps its backslash refusal and its
      `/auth/app-return` rule (a code or an error is required); its host check stays exact apart
      from letter case. Its `LINK_PATHS` allowlist goes: every path on the host loads, except the
      hand-back list. It refuses any path holding an encoded `/`, `\` or `%` (`%2f`, `%5c`, `%25`,
      any case). For the comparison it decodes every other percent-escape, collapses repeated `/`,
      resolves dot segments, drops a trailing `/` and lowercases, since the site's router matches
      without regard to case. So `/events/../auth/callback`, `/events/%2e%2e/auth/callback`,
      `/auth/callback/`, `//auth/callback`, `/auth/%63allback` and `/Auth/Callback` are all handed
      back. It loads the path with dot segments resolved, the one the WebView would show anyway.
      Capacitor's App plugin is not installed, so `loadAppLink` is the only reader of the link.
    - **During a call, a tapped link only brings the app forward.** Loading it would reload the page
      and drop the call. The ongoing-call notice already follows this rule (`openCallChat` checks
      `OngoingCallService.isRunning()`), and `loadAppLink` gets the same check, after the hand-back.
      That check covers every call the page can be in, in a direct chat, a group chat or an event
      room, so it rests on the page's own report that a call is connected (`reportCallState`). On
      this branch (2026-12-10) the hook that sends that report (`useStoreAppCall`) has no caller
      outside tests, so the service never starts. Wiring it for all three kinds of call is part of
      this work. The link is not kept for later.
    - **The banner in the browser (D19).** With every link opening the app, Chrome shows a site page
      on a phone with the app only when the address is typed, a link is tapped on a page already
      open in Chrome, or the link was not verified. For that case the website shows "You're signed
      in in the app. Open there." with a button that opens the app, labelled "Open the app"; a
      close button dismisses it. It shows only when all four hold:
      the person is signed out in this browser; the page is not inside the store app
      (`isStoreApp()`); it is a browser tab, not the home-screen web app (`getIsInstalled()` false),
      so the home-screen web app stays as it was (D3); and the browser reports the store app
      installed (`navigator.getInstalledRelatedApps()`).
      It is decided from the address the browser first opened, before the site's own forwarding,
      because some pages forward a signed-out visitor elsewhere (`/chats/*` and `/home/*` to
      `/feed`, `/me` to `/login`, `/chat` to `/create`). The button opens the app at that first
      address, and the banner shows on the page the person lands on, `/login` included when they
      arrived from `/me`. It lasts until the person moves to another page inside the site (a
      navigation they chose, not the site's own forwarding on arrival), then it is gone for that
      tab. It does not show when the first address is one of these (founder-confirmed,
      Open Questions 4): the sign-in pages `/login`, `/signup`, `/auth/*`, `/sign-pledge`,
      `/sign-pledge/confirm` and `/agreements/confirm-email`, where a person is signing in to this
      browser on purpose; the payment pages `/pricing`, `/program`, `/offers`, `/donate` and
      `/donate/:amount`, which the app does not offer; and the hand-back pages.
      The installed-app report needs Solution 8's two-way association: `related_applications` in the
      web manifest naming the build's package, from `VITE_STORE_APP_PACKAGE`
      (`com.claritypledge.app`, or `com.claritypledge.app.test` on the test host;
      `src/lib/store-app.ts`), and the app naming the site back through an `asset_statements`
      meta-data entry in its own manifest pointing to a string resource
      (`android:resource="@string/asset_statements"`, set per build flavor; a placeholder in
      `android:value` is not read) (absent today; web.dev's "Get
      installed related apps" guide, read 2026-12-10). `prefer_related_applications` stays unset,
      so Chrome keeps offering the web install as before (D12 changes that only at the public
      release). Part A builds the association, together with the banner, before the app is public.
      The button is a Chrome intent link,
      `intent://<host><path>?<query>#Intent;scheme=https;package=<package>;S.browser_fallback_url=<this page, percent-encoded>;end`.
      The intent syntax uses the address's `#`, so the page's own fragment is dropped. The fallback
      keeps the person on this page if the app cannot take the link. Where the browser cannot answer
      (another browser, an iPhone, a computer, or the association missing), no banner shows, so
      those browsers see no change. The banner knows only that the app is installed, not whether it
      is signed in (Risks).
    - **The hand-back list and the banner's exclusions are tested.** One unit test runs a fixed set
      of addresses through the app's check and the banner's check. `/auth/callback` (with and
      without a code, as `/auth/callback/`, `/events/../auth/callback` and
      `/events/%2e%2e/auth/callback`, `//auth/callback`, `/auth/%63allback`, `/Auth/Callback`),
      `/blog-subscribed`, an `/api/` path, `/basket` and a file path are handed back;
      `/chats/%2f..` and `/chats/%252e` are refused; every other address loads in the app; the banner skips exactly the listed first
      addresses and still shows on `/login` reached from `/me`. Its failing control removes an entry
      from the real files, not a fixture (`.claude/rules/epistemic.md` gate 7d).
    - **D19's list, for the record.** D19 named the pages one by one. Written for Android 8, that
      list needed path prefixes that took extra pages with them (`/events/list`, `/events/new`), a
      separate claim for the room's short address `/m/<code>` that calendar files use, and a test
      keeping three copies of the list in step. D20 replaced it the same day.

## Decision Criteria

Pre-registered for Solution 0, before the proof runs. Each candidate is scored on one Android phone.

1. **The call survives the lock.** Two people join P1688's development call. The phone's screen is
   then locked for 5 minutes, and both still hear each other in every 30-second spot check. That
   page leaves a call after 2 minutes hidden (P1688 Solution 6), so for the proof run that limit is
   switched off (the page is development-only), and the page logs its visibility. A run counts
   only if the log shows the page hidden for the whole lock.
2. **Email sign-in lands in the app.** A sign-in email sent through the same mail provider and
   click-tracking setting the release will use, to the test host, ends with the person signed in
   inside the app. If the fix is turning tracking off for auth mail, the run uses tracking off and
   the release ships that setting; otherwise it uses tracking on, as prod has it today. This is checked both when
   sign-in is started in the app and when it is started in Chrome on the same phone.
3. **Google sign-in works in the app**, including sign-up (the pledge was removed from this rule by the founder on 2026-12-03: it is optional and separate from sign-up) and return-to-page steps
   that follow it, or the founder accepts hiding the button (Open Questions).
4. **Website changes need no store release.** A change deployed to the site appears in the
   installed app on its next open.
5. **One ring end to end.** The page can tell it is inside the store app (the home-screen web app
   cannot pass for it) and learns the app's version. The app's push token reaches the server
   registered to the signed-in person's session. A test message to that token rings the locked
   phone natively, and Accept opens the app signed in as the same person.

**How each run is made, so a pass cannot be a false one:**
- Both shells load a built deploy of the site from an https test host on the standard port, never
  a development server. A development server has no service worker (`vite.config.ts`,
  `devOptions.enabled: false`), so criterion 4 could not fail there, and a TWA cannot be verified
  on `http://localhost`. P1688's call page is included in that build by a build setting that is off
  in production.
- A TWA run counts only when the app opens without the address bar. A run in the fallback Chrome
  tab measures Chrome, not the shell. The record names the phone's default browser and mail app,
  since a TWA opens in the default browser when it supports TWAs (Samsung Internet does).
- Criterion 1: three runs per shell, and all three must pass. The phone runs on battery during the
  lock, not charging over USB, because charging holds off Android's power saving. The other person
  is on a computer. The page's 2-minute hidden limit is switched off by a development-only setting
  whose default stays as P1688 ships it (P1711 D7 keeps the page's own limits). Each shell carries a
  minimal ongoing-call service started after joining, as Solution 6 would ship. If a shell never
  reports the page hidden while the screen is locked, the run is scored on sound alone and the
  record says so.
- Criterion 2: each leg starts signed out in both the app and Chrome, and the record says where the
  session ended.
- Criterion 4: the shell opens version A of the site, showing a visible marker. Version B is then
  deployed at the same address, and the record notes whether the site's service worker controlled
  the reopen.
- Criterion 5: plain Chrome and the home-screen web app are run as controls and must fail the
  store-app check. The token reaches the server through the page under the session, never copied
  by hand; a throwaway registration on TEST that Part A replaces is enough. The test message is a
  data message sent through Firebase's server API with the service-account credential, because a
  console test message is shown by the system without running the app's code. The record names
  the phone's Android version and its notification and full-screen settings. A locally installed
  build may hold the full-screen permission that Play would withhold, so a local pass says nothing
  about that setting; Part B tests both states.
- A criterion that could not be run counts as not passed.

**Pick,** in this order:
1. Exactly one candidate passes all five: it wins.
2. Both pass all five: the TWA wins, because it carries fewer native parts: no bridge to secure and
   no separate Google sign-in.
3. Neither passes criterion 1: stop and bring the result to the founder. Neither shell can ring
   usefully if the call drops when the phone locks.
4. Anything else (at least one passes criterion 1, and none passes all five): bring the scored table
   and a recommendation to the founder. Hiding the Google button (Open Questions 3) is one of the
   answers the founder can give here.

If the pick is Capacitor, the vendor's "not intended for production" warning goes to the founder
with the result, as a risk to accept or a reason to stop, before Part A starts.

### Part 0 results

**Score on 2026-11-28, so no pick yet:**

| Criterion | TWA | Capacitor |
|---|---|---|
| 1. The call survives the lock | failed 1 run of 1 (2026-12-03, S22; disturbed, see below) | passes under the founder's looser rule (2026-12-03, S25): 3 charging runs and 1 of 2 cable-out runs clean; see below |
| 2. Email sign-in lands in the app | passes (2026-12-02): a Brevo click-tracked link tapped in Gmail opened inside the app, signed in (TEST mail now relays via Brevo; template fixed to link back to app-test) | passes: started in the app (2026-12-02), and started in Chrome from signed out in both (2026-12-03, below) |
| 3. Google sign-in | passes | sign-in, sign-up and the return pass (2026-12-03, S25); pledge signed, see below |
| 4. Website changes need no store release | passes | passes |
| 5. One ring end to end | passes | passes |

**Criterion 2, started in Chrome (2026-12-02):** sign-in requested in Chrome on the phone, link
tapped in Gmail, opened in the Capacitor app: the server logged the link verified (200). The
site's `/auth/verify` uses the email's token hash, not a code saved by the requesting browser, so
where sign-in started does not matter. TWA, same run with links routed to it (Capacitor link
handling off, then restored), a new link, Chrome and the TWA signed out before: the Gmail tap
opened the TWA with no address bar, signed in. The Capacitor leg started with the app already
signed in from the earlier run; the server's 200 shows the link was accepted there, not that a
signed-out app signed in. A second verify 10 s later got `otp_expired` (harmless, the first had signed in).

**Risk found on the phone:** with many test-site tabs open in Chrome, one tab held the sign-in lock
and "Send Me a Magic Link" hung on "Sending…" (Web Locks: 1 held, 8 queued). This is the known
auth-js lock with no timeout, left in place on purpose (`docs/decisions.md`, OfflineStrip entry).
The TWA runs inside Chrome and shares that lock, so a stale Chrome tab can freeze sign-in inside
the app too; the Capacitor app has its own storage and lock. Closing the tabs cleared it.

**Capacitor, started in Chrome, from signed out (2026-12-03):** extra test-host tabs closed first (no
lock held or queued). Signed out through the menu in the app and in Chrome; each page's storage then
held no session. TWA link handling off, Capacitor on. Link requested in Chrome 01:37:43Z, tapped in
Gmail 01:38:38Z. The Capacitor app came to the front, signed in (last sign-in 01:38:40Z, native bridge
present). Chrome stayed signed out, as Solution 2 says. Link handling was switched back on for both.

Criterion 2 now passes in both shells. Still not run: criterion 1 (both shells), and Capacitor's
sign-up and pledge under criterion 3. **The pick rule could not be applied then (resolved by D18)** (an unrun criterion
counts as not passed).

**Criterion 1 runs (2026-12-03, Galaxy S22 Ultra, Android 16, build K):** the second person was a scripted
caller on the Mac, sound was measured rather than heard, and USB stayed in with battery state simulated, so these
runs do not yet meet the rule's "on battery" and "a person" conditions.
- TWA, 1 run: Android silenced Chrome's microphone about 5 s after the screen went off (system log), and the Mac
  measured silence whenever the screen was off in later checks. The call was lost after about 3.5 minutes. The
  call service was still running at the end. The screen woke during the run and the page was hidden for 20 of 26
  samples, so the run was not clean.
- Capacitor, 3 attempts, none counted: the power button woke the phone each time it was checked (attempts 2 and 3,
  system log; attempt 1 by the founder's account). Attempt 3 had sound from the phone in the first 4 checks (2 minutes)
  with the screen off. Attempt 2 ended with about 10 s of no sound both ways, cause not checked.

**Criterion 1 practice runs, Capacitor on the Galaxy S25 Ultra (2026-12-03, build K):** same limits as above (charging,
battery state simulated, scripted caller, sound measured). Three undisturbed 5-minute runs: locked at the end, screen
off and speech received by the Mac in all 10 checks, page hidden in all 30 samples, phone received sound
throughout, call connected at the end. Not counted: three runs ended early when the phone was woken (power button
twice, a tap once); one of them was also nearly silent from before the lock, cause not found; one more attempt
stopped before the call on a script clash, since fixed. The TWA has not been run on the S25.

**Looser rule (founder, 2026-12-03):** one clean run with the cable really out and the scripted caller replaces three runs
with a real person. Accepted risk: a fault seen only in repeat runs or with a real caller is missed.
- Cable-out run 1, S25 on mobile data with a VPN: sound both ways for about 4.5 minutes, then about 20 s of no
  sound both ways, then sound returned; the call stayed connected. Cause not found.
- 10-minute charging run on the same connection: sound both ways throughout, locked, no gap.
- Cable-out run 2: 5 minutes, page hidden in all 30 samples, sound both ways in all 10 checks, call connected at the end.
  The screen lit for 5 s when the cable came out, before the checks began.

**Criterion 3, Capacitor (2026-12-03, S25, TWA link handling off):** Google sign-in returned to the app; Google
sign-up made a new TEST account and stayed signed in. The founder then signed the pledge in the app; the founder
notes the pledge is optional and is not part of standard sign-up. With both proof apps handling the same links, Google's
return opened the TWA instead and the sign-in did not finish, so the two must not share a host.
The sign-up also showed a terms-acceptance defect in shared site code, tracked separately.

**What each criterion 1 result would mean (the pick rule, worked out 2026-12-03):** TWA passes 1 and
Capacitor does not: the TWA passes all five and wins (rule 1). Both pass 1: the TWA wins (rule 1 as
things stand, rule 2 if Capacitor's criterion 3 is finished). Only Capacitor passes 1: rule 4 goes to
the founder, or Capacitor wins under rule 1 once its sign-up and pledge pass. Neither: rule 3, stop.
So Capacitor's unrun sign-up and pledge matter only in the third case.

**Criterion 1 setup (2026-12-03, ready except the deploy):** both proof apps were rebuilt and
installed with an ongoing-call service that only adb can start (TWA: call type; Capacitor: call and
microphone types, plus the microphone permission). Each was started once and reported
`isForeground=true`. The proof build now carries P1688's call page at `/tree/calls` with the 2-minute
hidden limit off, and logs visibility to the page's `p1738_vis` storage key. The changes live in
`vite.proof.config.ts`; the site's sources are not edited. Build K was deployed to the test
project on 2026-12-03 (founder approved) and the call page opened in both shells; the TWA without an
address bar. The TWA is signed out, the Capacitor app signed in. TEST accepts calls for all accounts, and answered a request from this host.

**Build inputs, checked 2026-11-27 before any download** (registry and advisory reads only; nothing
installed):

| Input | Publisher, licence | Version | Known advisories | Notes |
|---|---|---|---|---|
| Android Browser Helper (TWA) | Google, Apache-2.0, Google's Maven | 2.8.0 (2026-11-24) | none in GitHub's database | Depends only on AndroidX, Kotlin and Guava. 2.8.0 hardens the fallback browser view (no local files, trusted origins only) |
| Capacitor core, CLI, Android | Ionic/OutSystems, MIT, npm with build provenance | 8.6.3 (2026-11-25) | three, all fixed in 8.6.3 (Risks) | The CLI has 18 direct dependencies; none of the three packages runs an install script |
| Google sign-in for Capacitor, criterion 3 only | Capgo, MPL-2.0, npm with build provenance | 8.7.13 | none | Chosen over the Firebase-based plugin, which also needs the Firebase web SDK, and over the Codetrix plugin, unmaintained since 2024. Facebook's SDK is excluded by a build setting |
| Firebase Messaging, criterion 5 only | Google | current at the time | n/a | Google's own library |

Both shells also need Android platform 36 and a newer Android build plugin than this Mac has:
AndroidX core 1.17.0 and browser 1.10.0 declare `minCompileSdk=36` and need build plugin 8.9.1 or
later, and Capacitor 8.6.3 builds with plugin 8.13.0. Platform 37 is also available; the proof uses
36, the level both libraries are built against. Capacitor 8 compiles its Java at release 21, so its
build runs on JDK 21 (the TWA builds on JDK 17). Using JDK 27 as the compiler for release 21 failed
in the build plugin's JDK image step.

**Run environment** (2026-11-27):
- Phone: Samsung S25 Ultra (SM-S938B), Android 17, USB debugging. Default browser: Chrome
  (`com.android.chrome`, read from the browser role), Chrome 158. Mail app: not yet recorded.
- Test host: `https://app-test.claritypledge.com`, a separate Vercel project (production protection
  does not cover it), certificate valid to 2027-02-25. It serves a `vite build --mode test` of the
  branch against the self-hosted TEST server, with a visible "proof build X" label
  (`android/proof/build-test-host.sh`), no analytics keys, and `/.well-known/assetlinks.json` for
  both proof packages. Google's Digital Asset Links API lists both statements.
- Apps: `android/proof/twa` (package `com.claritypledge.app.proof.twa`) and
  `android/proof/capacitor` (`com.claritypledge.app.proof.cap`), debug builds signed with the debug
  key named in `assetlinks.json`. `pm get-app-links` reports `app-test.claritypledge.com: verified`
  for both after a re-verify against the live host.
- The TWA opens without the address bar: Chrome's own `CustomTabActivity` is on top, the page reports
  `display-mode: standalone`, and Chrome shows its "Running in Chrome" notice. The first build
  crashed at launch because `ManageDataLauncherActivity` was left out of the manifest; Google's
  `twa-basic` demo declares it, and the library enables it at every launch.
- Readings come from the phone's DevTools sockets (`chrome_devtools_remote`, and
  `webview_devtools_remote_<pid>` for the debug WebView), using a probe that reads the label,
  `navigator.serviceWorker.controller`, the page's load time and its navigation type.

**Criterion 4: website changes need no store release. Both pass.**

| Shell | Before (version A, second open) | Version deployed | Reopen after a force-stop | Reading 10 s after the reopen |
|---|---|---|---|---|
| TWA | label A, service worker controlling | B, 05:42:12Z | 05:42:27Z | label B, controlling; the same at +30 s |
| Capacitor | label A, service worker controlling | B, 05:42:12Z | 05:42:58Z | label B, controlling, but read late (after +30 s) because the probe hung on a stale socket; replaced by the C run |
| TWA | label B | C, 05:46:27Z | 05:46:35Z | label C, controlling, page loaded 05:46:35.528Z by a plain `navigate`, so no reload after the open |
| Capacitor | label B | C, 05:46:27Z | 05:46:46Z | label C, controlling, page loaded 05:46:46.143Z by a plain `navigate` |

The site's service worker runs inside both shells and controls the reopen (Solution 7's open
question): the new version arrives on the first load after the open, with no extra reload. The
force-stop stands in for swiping the app away. Screenshots: Capacitor shows "proof build C"; in the
TWA, Chrome's first-run notice covers the label on screen, and the page text reads "proof build C".

**Criterion 3: Google sign-in. TWA passes; Capacitor passes sign-in and the return to the page,
and sign-up and the pledge in it are not yet run.** TEST's auth server has Google switched on. The
founder's second Google account had no TEST account before the run (checked against TEST's user
list, 428 users), so the TWA run was a first-time sign-up.

| Step | TWA | Capacitor (no native Google plugin) |
|---|---|---|
| "Continue with Google" | Google's account chooser opens in a Chrome tab over the app | The chooser opens in full Chrome (`ChromeTabbedActivity`), outside the app |
| Pick the account | Back in the app, full-screen, signed in at `/feed`, new-user terms screen shown | The return link opens the app (App Link): the app is on top, signed in, at the starting page. A spare Chrome tab with the chooser is left behind |
| Sign-up | Passed: first-time account created | Not run: no unused Google account remained on the phone |
| Pledge | Passed: `/sign-pledge` signed in the app, landed on `/p/<slug>/pledge` | Not run (the account had already pledged in the TWA) |
| Return to the starting page | Passed: signed out, `/login?redirect=/events/list`, Google, landed on `/events/list` signed in, still standalone | Passed: same start, the app came back at `/events/list` with a session in the WebView's storage |

The Capacitor result rests on the App Link: the sign-in is started in the WebView, so the code
verifier is in the WebView's storage, and the callback returns there because the phone hands the
test host's link to the app. It would not work for a link the App Link check refuses, and Google
leaves a Chrome tab open each time.

Caveat for the real app: both proof shells claim every path on the test host, and the Google
callback returns to the page the sign-in started from (`/events/list` here). The design above
says the real app claims only the sign-in paths. Under that rule the Capacitor flow passes only
if Google's return address is a dedicated sign-in path that then forwards to the starting page.
The proof did not test that shape. The TWA does not depend on it, since its sign-in stays in
Chrome's storage. (Update 2026-12-10: since D20 the real app claims every path, as the proof
shells did, and hands only the website's `/auth/callback` back to the browser; the app's own Google
sign-in returns through `/auth/app-return`.)

**Criterion 5: one ring end to end. Both pass.** Every observed step passed in both shells, and
the founder confirmed on 2026-11-28 that the phone rang out loud for both rings, which they saw and
accepted. Run 2026-11-27
on test-host build F, with both apps rebuilt from this branch's uncommitted work at 12:05Z. The artifacts
that rang, read back after the run (SHA-256): TWA app `9726e3ea…ec18f7`, Capacitor app `a496d04c…ba93bddf`
(both read from the phone and equal to the local build files dated 12:05Z, before either ring), and
build F's `proof-push.js` as served `698978bc…806d22`; the full digests are in `artifact-digests.txt`
in the private evidence folder named below. The run covers those artifacts only: every later edit to
the page, the call screens, the plugin and the sender (the end-of-build review fixes) is untested on
the phone.

Settings recorded before the rings: Android 17, Chrome 158 as the default browser. Notifications
were granted to each app over USB (`pm grant ... POST_NOTIFICATIONS`) after each install. The app
logged `fullScreenAllowed=true` and the call channel at importance 4 (high) when it posted each
ring. Do Not Disturb was off. The ring volume was muted at first; the founder turned it on before
the run. A local install holds the full-screen permission by default (`appops` reports the default
mode), so this says nothing about a Play install (Part B).

| Step | TWA | Capacitor |
|---|---|---|
| Store-app check on `/proof-push.html` | `twa`, version `0.1-proof`, referrer `android-app://com.claritypledge.app.proof.twa/`, no address bar on screen | `capacitor`, version `1.0`, through the app's plugin, which the hosted page reaches |
| Token registered by the page, under the session, to the founder's TEST account | 12:07:27Z, token `…o2QChk` | 12:08:27Z, token `…svR5GQ` |
| Phone locked before the send | lock screen showing, phone dozing | lock screen showing |
| Ring (`send-ring.mjs`, data message) | call `5bef6938…` sent 12:16:49Z | call `ddaf2bea…` sent 12:17:26Z |
| On the phone (app log) | received, notification posted, and the call screen's start logged within 0.3 s of arrival (the log line comes before the screen is drawn, so this is not a measured draw time; the screen was over the lock screen when the founder looked); arrival matched the send to within the two clocks' difference (about a second) | the same, 0.3 s from arrival to the call screen's start log |
| Accept | pressed 12 s after the ring; the founder unlocked; the app opened at the proof page 2 s later | pressed 7 s after the ring; opened 2 s later |
| Page after Accept | call id matches the sender's, rang for the signed-in account, token matches; the screenshot after Accept shows no address bar | the same |

The page's verdict alone is not the evidence: an answer address opened by hand would show the same
text. Each pass rests on the app's log, read over USB during the run, matching the page. The log
names the call id on arrival and on Accept; "notification posted", "call screen shown" and "opened
app" carry no id and belong to the call by order and time (one ring per app, each log cleared
before its ring). Screenshots and logs are kept privately in `.private/p1738-evidence/2026-11-27-criterion5/`
(they show the test account's id): `c5-twa-registered.png`, `c5-twa-answered.png` (after Accept, no
address bar), `c5-cap-answered.png`, `c5-webapk-control.png`, `c5-twa-logcat.txt`, `c5-cap-logcat.txt`.

In both apps the first open of the proof page found the saved session expired, so the page sent
nothing to TEST (the app had still asked Firebase for its token, as on every open). Opening the
app's home page once refreshed it. The proof page in build F read the session without
refreshing it; a later edit, not on the phone, refreshes it itself (see the known limits). The real
app uses the site's own client, which refreshes.

Controls, both refused:
- Plain Chrome on the same phone: "not the store app", nothing registered.
- The home-screen web app. With the TWA installed, Chrome would not install the test site at all.
  It offered only "This app is already installed" (open the app instead) or a shortcut that opens
  in Chrome. With the TWA removed for the check, the site installed as a home-screen app. Opened at
  the proof page with a forged copy of the TWA's hand-off in the address, it showed "not the store
  app", with no referrer, and registered nothing. The TWA was reinstalled afterwards, from the same
  build file. A reinstall can give the app a new push token while TEST still holds the old one, so
  before any further TWA ring (the audible check included) open the proof page in the TWA until it
  shows "Registered this app's push token" (the first launch after a reinstall can open the page
  before the token arrives, and then registers nothing); a ring to the old token does not reach the
  phone.

Not run, and therefore not proven:
- A TWA whose site association fails falls back to a Chrome tab, which also sends the app's referrer.
  So the page alone cannot tell that tab from the trusted view. For purchases this is accepted (Part A, 2026-11-28): that tab is opened by
  the app, so hiding the Stripe buttons there too is the cautious reading of Play's payments policy, and
  the stored flag lives only in that tab's session storage. This run rests on the screenshots
  showing no address bar. In Part A, which phone may receive rings must not depend on the page's
  check.
- How loud the ring was, or whether it rang through Do Not Disturb: the founder's confirmation
  (2026-11-28) covers an audible ring with Do Not Disturb off, as recorded above.

Known limits of the proof code (from the end-of-build review, not fixed; some are shapes the proof
never produces, others the proof does produce and accepts, as each entry says; the real app should
handle each):

- A second ring arriving while the first call screen is still shown reuses the notification and
  its actions, so a tap on the first screen can cancel the second ring. While the first call is
  being answered (the unlock prompt is open), the call screen ignores a second ring, but its
  notification still rings and its buttons do nothing. The proof sends one ring at a time. The
  real app keys each call screen to its call.
- The pre-commit word scan skips `send-ring.mjs` and `proof-push.js` when gitleaks ran clean
  (founder decision 2026-11-27), because their code names keys by role. Checked with made-up values
  on 2026-11-27: gitleaks caught a service-role token, a hex API key, a Google API key and a
  private key in both files; it missed an `sb_secret_` key and a literal bearer token, and the word
  scan's own pattern misses those two as well (its one catch, a value named `apikey`, gitleaks also
  catches). So the skip loses no coverage for these shapes, and neither layer catches the last two.
- The test-host build reads the TEST settings: the address once for the proof page, then the
  address and key the site build would resolve (env files, exported values and the P1672 TEST lane);
  the two addresses must match and the key must be a public one. The site build is then handed both
  checked values as exported variables, which Vite ranks above every env file, so editing the
  settings mid-build cannot reach the bundle. Before anything is published every file the build
  produced, the proof page included, is scanned (the output folder's existing `.vercel` link, copied
  in afterwards, is not): a secret-style key, a private key or Google
  service-account key file, any compact JWT (header and payload each starting `eyJ`, the shape Supabase issues) other than the checked key (another anon key included), a publishable key other than the
  checked key (only these formats are recognised; an opaque token, or a JWT whose JSON is not compact, would pass), or no file
  carrying the checked address and key together (the proof page aside) stops the build. The scan does not read code, so it
  cannot tell which address a file hands the client; the exported values are what decide that. Still open: a TEST lane switched on in this worktree
  during the build would override the handed values; no lane is used for this proof. Do not change
  the TEST settings or lanes while a build runs.
- Accept opens the proof page with the TEST user's id and the call id in the address query (every
  Accept in the proof does this), so the
  test host's request log on Vercel records the TEST account's id, the phone's browser history keeps
  it, and the page's own script request carries it as its referrer.
- Accept on a locked phone, with the unlock finished after the 45-second window: the call screen
  closes and only the app log says the call expired; nothing on screen explains it, and another
  ring is needed. The proof produces this if the unlock is slow; the run's unlocks were well inside
  the window. No test asserts this branch, in either app.
- Accept with the phone offline, or the network slower than the site's 4-second navigation timeout:
  the site's offline cache answers the proof address with the app's own page instead of the proof
  page, so no proof verdict or recovery message shows, and another ring is needed once online. The
  proof can produce this; the run's Accepts were online. Not fixed here because the fix is in the
  site's shared offline cache, which Part A changes anyway.
- The phone's push token can change (Firebase rotates it): both apps save the new token on the
  phone but do not update the TEST account, so the next ring goes to the old token and does not
  arrive. Open the proof link in the app again to re-register, after a rotation as after a reinstall.
  The proof can produce this over time; the run registered just before ringing.
- Android recreating the call screen while the unlock prompt is open (a rotation, for example):
  the ring has already stopped, and the new screen has no pending answer, so no proof page opens
  and another ring is needed. The proof does not produce this in normal use; no test asserts it.
- A TEST settings file that names the self-hosted server without its origin setting: the test-host
  build accepts it, the page registers, and the sender then refuses to send, naming the setting.
  The failure is loud and costs nothing; the run's settings had both.
- Back on the call screen closes it while the ring continues: the ringing notification stays until
  the 45-second timeout, and stopping it means declining from the notification. The proof can
  produce this if the tester presses Back; the run's rings were answered. No test asserts it.
- A second phone running the same app, signed in to the same TEST account, registering while the
  first phone rings: the sender read the first phone's token, but the answer page compares with the
  slot as it is now, so the first phone's correct answer shows a failure. The proof uses one phone
  per app; no test asserts it.
- Signing out and back in to the same account while the answer read is still waiting: the page
  checks only that the account is the same, so it can show a pass from the earlier sign-in's read.
  It needs a sign-out and a new sign-in to that account, in the app or another tab, while the read
  waits (up to 20 seconds), which no step of the proof does; the read's duration was not measured,
  and no test asserts this.
- The phone's 45-second answer window starts when the ring arrives, not when it was sent. Firebase
  keeps an undelivered ring for 30 seconds, so a late delivery can be answered up to about 75
  seconds after sending. The run did not measure delivery delay.
- Both proof apps now need Android 8 or later (minimum raised from 7 after the run): below 8 the
  ring had no sound and no 45-second timeout. The run's phone is Android 17, unaffected.
- If the TEST session expires after the app registered, the page now refreshes it once shown
  (1 TEST auth request) and saves the new session where the site reads it, unless the saved
  session changed during the request (a sign-out or another sign-in wins and the page stops, unless it
  lands in the instant between the page's last check and its write; if
  another tab of the site saved a valid session for the same account meanwhile, the page uses it,
  whether its own refresh worked or was refused); the run's phone builds
  predate this and the run refreshed both sessions from the app home before ringing, so the refresh
  path is checked only against a mocked server. The page assumes a refresh returns a session lasting
  well over 50 seconds (its 30-second margin plus the 20-second request limit) and sends whatever
  the server returns: the repo's session length is one hour (`jwt_expiry = 3600`, and the
  self-hosted lane's `JWT_EXPIRY` defaults to the same; the TEST server's own value was not read).
  If the refresh is refused (a revoked or reused
  refresh token, or a sign-out elsewhere), Accept still lands on a page asking to sign in again, and
  that call's answer is checked again with a new ring (in the Capacitor app a reload of the same page
  after signing in can also pass; the TWA loses its handed-over values on reload). Part A answers in the app, not on a web page. Only test accounts ring in this
  proof; Part A must keep user ids out of addresses (the fragment, or nothing).
- The sender takes the push token from the person's own metadata, which they can edit. It checks
  the token's shape only. Part A registers phones through the server, bound to the session.

- The Capacitor shell checks the link before loading it, but `BridgeActivity` hands the raw
  intent to plugins first. The proof installs no plugin that listens for links. A real app with
  the App plugin must validate in that listener too, or a refused link still reaches the page.
- A percent-encoded backslash (`%5C`) in a link's path is passed through. The host is fixed, so
  the page sees what a browser opening the same link would see.
- The test-host build script assumes one person runs it at a time, carries an output folder's
  `.vercel` link only when it names the test project (by name: a same-named project in another
  Vercel account would pass), copies that link without checking whether it is a symlink, and strips the content policy's report directives with a
  pattern that would also eat a host whose name contains `report-to`. None of these shapes
  exists here.

## Invariants

- **Browsers are unchanged** (D3). App-only code is gated by a shell check that is false in every
  browser, and the room call in a browser behaves exactly as P1711 ships it. Two exceptions, both
  the founder's: (1) Solution 8's browser install offer (D12). (2) **Founder exceptions,
  2026-12-10 (D19, D20):** on an Android phone with the store app installed, every link to the
  site, tapped outside the browser, opens the app instead of the browser, except the pages an
  outside service returns people to (`/auth/callback` and the others in Solution 11), which the app
  hands back to the browser. Chrome on that phone also shows Solution 11's banner
  when signed out. A phone without the app, an iPhone and a computer see no change.
- **Who may ring is decided in the database** by one rule, including blocks, with no copy of it in
  the functions or the app. This mirrors P1688's invariant for who may join.
- **No ring reaches anyone but the founder's own test accounts** until P1711 requirement 9
  (privacy) is done. This extends the P1688 / P1711 invariant on whose media reaches the call
  engine. It is enforced by an allowlist the ring rule reads, not by convention.
- **The Firebase service-account credential stays server-side.** No build-time variable carries it,
  and no log prints it. Push tokens and ring tokens are kept out of analytics, error reports and
  URLs.
- **One microphone opening per tab** (decisions.md 2026-11-17 [technical], P1688). The native part
  never opens the microphone itself. The page does, exactly as in a browser.
- **A phone is rung only for the account whose session is live on it** (Solution 3).
- **Who may ring, and the ring's outcomes, are P1711's alone** (D9). This spec adds no rule, no
  second ring record and no second deadline. A push is sent only for a new ring: P1711's ring
  function returned `ringing` for a row it created in that call (Solution 4).
- **The ring-token path accepts only the call's own token, for `ringing` and `decline` only**
  (Solution 5). It is never added to `supabase/no-verify-jwt-functions.txt`. The token dies when
  the ring ends.

## Risks / Non-Goals

| Risk | Label | Note |
|---|---|---|
| Google rejects the app under its minimum-functionality policy | MITIGATE | Ship with ringing, never as a Part A shell alone (Release order); the declarations and demo video show the native call functions |
| Google does not accept the "calling app" declaration, so the full-screen alert is off by default | MITIGATE | The app detects it and sends the person to the setting (Solution 5); the criteria test both states |
| The call drops when the phone locks, under either shell | MITIGATE | Solution 0 tests it first; failure stops the work and goes to the founder |
| Phone makers' battery savers delay or drop the wake-up message | MITIGATE | The Part B device runs, and the closed test if one is needed, record each missed ring with its phone model |
| The email provider's tracking redirect keeps links from opening the app | MITIGATE | Solution 2; Decision Criteria 2 uses prod-shaped email, because test mail has no tracking redirect and would pass falsely |
| A test build signed with the upload key verifies App Links while the store build does not | MITIGATE | `assetlinks.json` carries the Play App Signing fingerprint; Part 0 runs on a local build, so Part A's criteria re-run sign-in on a Play-delivered build |
| Permissions turned off in Android settings while the app is closed: a ring is sent and not shown, and the caller is not told | ACCEPT | Nothing runs on the phone to report it; the app re-checks and unregisters at its next open (Solution 5). The caller sees an unanswered ring, as with a phone on silent |
| People run an old app version after a native change | MITIGATE | Solution 7 |
| Ringing is used to pester people | MITIGATE | P1711's rules (D9): one database rule including blocks, a per-caller rate, and at most 3 unanswered rings of one person by one caller per 15 minutes |
| A late stop message leaves a phone ringing | MITIGATE | The ring's expiry is enforced on the phone too (Solution 5) |
| If a closed test is needed (D14): it is judged too thin and production access is refused | ACCEPT | Recruit 14 to 15 testers for the required 12; a refusal costs another test window and a resubmission |
| The company account cannot show "Clarity Pledge" as the developer, or still needs the tester period | MITIGATE | The setup session checks both before paying (D14); a tester period would add about two weeks before production |
| Capacitor's bridge lets content inside the app reach native functions. Three advisories in three months concern exactly that: GHSA-rvm3-566m-v7fv (critical, 2026-08-31), GHSA-jjx3-p5hf-mvvc (high, 2026-11-25) and GHSA-2wpp-cw6c-mj9q (medium, 2026-11-25). The first two let a link in user content, such as a chat message, run script at the app's origin | MITIGATE | Part 0 uses 8.6.3 or later, the first version with all three fixed, and loads only the test site. If Capacitor is picked, the founder weighs this record together with the vendor's remote-loading warning (pick rule), and the app tracks Capacitor's security releases |
| A push token that leaks lets another signed-in account register it, so that phone rings for the other account's calls and not its owner's. Registering moves a token to whoever registers it, by design for a shared phone (Solution 3) | DEFER | A token is known only to the phone and the server's own table. Part B decides before its first ring whether a move needs a secret held by the app, as the end-of-build review proposed (2026-11-28) |
| The app version must be numbers and dots (`1.2.3`); a version name such as `1.0-beta` makes registration fail, so the phone never rings | MITIGATE | The app build sets a numeric version name; Part B's criteria register a Play-delivered build |
| A sign-out that lands while a registration is in flight leaves a row bound to the ended session | ACCEPT | Narrowed by migration `20261128073637`: a registration that waited on the account lock checks the session only after the wait and is refused, which the opt-in held-lock test proves (it failed before that migration). What remains is a sign-out inside the registration's own few milliseconds after the check, or during another account's concurrent registration of the same token (the swap case below, or the deferred leaked-token case above): the row is then removed, the phone does not ring until the app next opens and re-registers, and the push step sends only to live sessions (Solution 3) |
| Two accounts each moving a token the other holds, in the same second, can deadlock one registration (Postgres aborts it) | ACCEPT | Needs a phone swap timed to the second or the deferred leaked-token case; one failed call, which the app repeats at its next open, and no wrong data (review 2026-11-28) |
| The anonymous-account refusal reads the access token's `is_anonymous` claim, not the account row as two older functions do | ACCEPT | The auth server sets the claim on every token it issues; a claim of the wrong type is refused with a different error code, still a refusal (review 2026-11-28) |
| A registration that waits on the account lock compares the session's expiry (`not_after`) with the time its call started, not the time the wait ended | ACCEPT | The wait is one other registration's few milliseconds, and a timed session would have to expire inside it; a sign-out deletes the session row, which the check after the lock does see (review round 4, 2026-11-28) |
| The opt-in held-lock test's cleanup cannot fully prove the queued registration stopped: if the test already failed before the sign-out and the SSH connection also drops, that call can still commit after cleanup deletes the rows | ACCEPT | Needs a failing run plus a lost connection, and touches only a throwaway test account whose rows go when cleanup deletes the account (foreign-key cascade, tested); review rounds 7 to 10, 2026-11-28, each narrowed it (queued call stopped first, 150 s statement limit, cleanup waits for the call) |
| The 10-phone cap under concurrent registrations has no test | ACCEPT | The lock is proven to block by the opt-in held-lock test (which runs only with `P1592_INTERLEAVING=1`, as the erasure interleaving tests do); the cap itself is tested one call at a time |
| Unregister removes a row only for the session it is bound to. After a sign-out the server never saw (the phone was offline), the row stays bound to that old session, which is still live on the server; if the person then signs in with "receive calls" off or notifications refused, the open-time action is the unregister (Solution 3), it does nothing, and the old session's account keeps sending ring pushes to the phone | DEFER | When the person signed in to another account, the phone-side check stops the ring (the Part B criterion that a ring message arriving after the phone switched to another account shows nothing). When they signed back in to the same account with "receive calls" off, nothing stops it today. Part B decides before its first ring whether a live session of the same account may also remove the token it presents (review rounds 3 and 4, 2026-11-28) |
| Firebase ties ringing to Google's services | ACCEPT | D4 chose Google Play; another build could use another transport later |
| A return address that must finish in the browser is missing from the hand-back list, so a sign-in, payment or subscription started in a browser lands in the app halfway | MITIGATE | The list holds `/auth/callback`, `/blog-subscribed` and Stripe's return addresses, read from Stripe's dashboard in `/dev`. The Done-When run completes a Google sign-in, a test donation and a newsletter sign-up in the browser and requires each to finish there |
| A Google sign-in started in a browser that did not send the return link to the app, and is not the default, cannot finish, since only that browser holds the code's verifier | ACCEPT | The app hands back to the browser named as the launch's referrer first; the Done-When run checks Chrome and Samsung Internet. A failed attempt leaves the person on the sign-in page to try again |
| A link tapped during a call in the app reloads the page and drops the call. Every link to the site reaches the app now | MITIGATE | `loadAppLink` only brings the app forward while the page reports a call connected, for direct, group and event-room calls, as `openCallChat` already does; the report is not wired yet on this branch (Solution 11) |
| A person who prefers the browser for some links cannot choose per link | ACCEPT | Android's per-app "Open supported links" switch sends every link to the browser; the Done-When run checks it |
| The banner says "You're signed in in the app", but the browser cannot know whether the app is signed in, only that it is installed | ACCEPT | Founder's wording (D19). If the app is signed out, it opens that address and the site treats it as it treats any signed-out visitor: an event page asks for sign-in, while `/chats/*` goes to the feed and `/me` to the sign-in page. That is no worse than today |
| A `www.claritypledge.com` link still opens Chrome, signed out: `vercel.json` redirects every `www` path to the apex, so `www` cannot serve its own `assetlinks.json` and Android will not verify it | ACCEPT | Chrome follows the redirect to the apex page, where the banner shows (spec review 2026-12-10) |
| A link tapped during a call is not opened, and nothing says so | ACCEPT | The ongoing-call notice already behaves this way (`openCallChat`). A notice would need founder wording; a sign-in link is unlikely mid-call, since the person is already signed in |
| Another app on the phone can send the app an explicit link to any page without the person tapping one, because the main screen is exported. `/live/:code` joins a signed-in person on arrival (`clarity-live-page.tsx`, P396), and inside the app the microphone permission is the app's, not a per-site prompt | ACCEPT, checked in Done-When | A signed-in Chrome with a remembered microphone permission behaves the same for a tapped `/live` link. Android 10 and later stop a background app from opening another app's screen. Whether the microphone starts without a prompt in the app is unverified, and the Done-When run records it; if it does, auto-join inside the app goes to the founder |
| A link typed into Chrome, or tapped on a page already open in Chrome, may stay in Chrome. Android's App Links pages read 2026-12-10 do not say | MITIGATE | The banner covers that case. The Done-When run records what the S25 does for both |
| Samsung Internet or another browser is the phone's default and cannot report the installed app, so it shows no banner | ACCEPT | Those browsers show the page as before. App Links still open the app from other apps whatever the default browser is |
| Any link can now open the signed-in app at any page of the site, with any query string, where before only the three sign-in pages were reachable this way | ACCEPT | The same pages were already reachable by navigating inside the app, and the bridge's functions stay minimal (Solution 9). The invite and confirmation pages do not act on load (read 2026-12-10): the event confirmation page only reads, the group join page waits for a press, and the agreement page accepts on load only when the same storage holds the person's own pending accept from a sign-in link they asked for |
| `related_applications` in the web manifest may change what Chrome offers people who already have the store app when they try the web install. In Part 0, with the TWA installed, Chrome offered "This app is already installed" instead | ACCEPT | Affects only people who have the store app; `prefer_related_applications` stays unset so everyone else keeps the web install (Solution 11) |

**Non-Goals**
- Do NOT build an iPhone app or anything for the App Store (D4).
- Do NOT rewrite any screen natively (D2). Native code is limited to ringing, the call service, the
  version handshake, Google sign-in if Capacitor needs it, and what the shell itself needs.
- Do NOT change how browser users start or join calls (D3). D19's banner, and D20's links opening
  the app on a phone that has it (Invariants), are the exceptions: the banner can show above a call
  page in Chrome on such a phone, and neither changes how a call is started or joined in a browser.
- Do NOT add notifications to the home-screen web app. That would be a separate spec.
- Do NOT add notifications for anything other than calls (messages, events, reminders).

## Acceptance Criteria

Part 0:

Part A, on a build delivered by Google Play's internal track:

Part B, with the screen locked, each criterion run with the app in the background **and** again
with it swiped away (not force-stopped). The runs cover at least two named phones from different
makers on two Android versions, one of them the newest Play requires, with each phone's model,
Android version, notification and full-screen settings, and Do Not Disturb state recorded here:

## Done-When

- [x] Firebase Cloud Messaging has a sourced row in the registry in
      `docs/technical/metered-services.md`, added in the same change that first calls it (the
      Part 0 proof, read 2026-11-27).

**Every link opens the app (D20; the banner is D19's).** Each item runs on a Play-delivered internal-track build on
the Samsung S25, with the app signed in and Chrome signed out. Each link is tapped in a mail app
and in a chat app. The record names which app came to the front, the page, and whether it was
signed in. `adb shell am start -W -a android.intent.action.VIEW -c android.intent.category.BROWSABLE
-d <url>` names the activity that took each link, as supporting evidence.
- [x] **The test:** the unit test of the hand-back list and the banner's exclusions passes, and
      fails when `/auth/callback` is removed from the real hand-back list, and again when a page is
      removed from the real banner exclusions. The failing exit code is
      pasted here. 2026-12-11, `scripts/test-p1738-link-rules.sh`: real file app and web exit=0;
      `/auth/callback` removed from handBack, app test exit=1 and web test exit=1; `/pricing` removed
      from bannerSkip, web test exit=1; result PASS.

**Rehearsal, 2026-12-11 (does not tick the boxes above: USB-installed apptest debug build, links fired
with adb or tapped in Chrome and Samsung Calendar, not a Play build, not a mail or chat app).** Test
host proof build N.
- Found and fixed: Chrome's `getInstalledRelatedApps()` returned `[]` because the app's
  `asset_statements` used the `include` form; with a direct `web` site statement it returns the app,
  so the banner can show (store flavour fixed the same way). The banner painted under the top nav
  (both z-50); now above it. `/pricing` in the app showed the P1794 pricing page; it now opens home.
- Seen working: banner on `/events` (text, "Open the app", close), its button opens the app at
  `/events` signed in; closed banner stays closed after reload; no banner on `/pricing`, `/login`;
  a `/chats` link shows it on `/feed`. `/m/<code>` tapped in Samsung Calendar opens the app at the
  room, signed in (hand-made event with the site's link format, not the exported file). `/`, an event
  page, `/chats`, `/live/:code`, `/groups/:slug/join`, `/about`, `/p/...`, `/letter/...` open the app
  at that page (`/` and `/donate` land on home). `/pricing?subscribed`, `/blog-subscribed`,
  `/auth/callback`, `/%2e%2e/auth/callback` go to Chrome; an encoded slash is refused. Blog host and a
  Stripe link open Chrome. With supported links off, links open Chrome. A Google sign-in started in
  Chrome ends signed in in Chrome (log: `hand-back /auth/callback to com.android.chrome`). With the app
  force-stopped, `/events/%2e%2e/auth/callback` lands in Chrome and leaves no LinkActivity task in recents.
- Not yet run: Samsung Internet, a test donation and newsletter end to end, `/auth/verify` and
  `/auth/app-return` from a real mail, the stuck case on an old build, links during a call, the web
  install offer before/after.

## Store steps (outside the repo, founder-owned)

These are not checkboxes, because no merge can tick them. They are recorded so nobody forgets them.

1. **Developer account and Firebase project.** Payment, identity check and device check are done
   in the founder's setup session (D5). State on 2026-11-28: the organization account exists; the
   company already held a D-U-N-S number, so there was no 30-day wait; an organization account
   shows its legal name, registered address and D-U-N-S number publicly next to the developer name
   "Clarity Pledge" (the D14 question, answered). Still open before publishing: the identity
   document, the EU trader declaration, verification of claritypledge.com, and phone verification.
   A Firebase project for the store app ID `com.claritypledge.app` exists with Cloud Messaging V1
   enabled (named in the private account registry). The proof's separate throwaway project is not
   used for the real app; its service-account key was deleted on 2026-11-28.
2. **Internal test track.** Available as soon as a build exists, with no waiting period.
3. **Closed test: not needed (D14, checked 2026-11-28).** The rule that at least 12 testers stay
   opted in for 14 days in a row before production access applies only to personal accounts
   created after 2023-11-13, and this is an organization account
   ([Google](https://support.google.com/googleplay/android-developer/answer/14151465), read
   2026-11-26).
4. **Production access request, then Google's review.** How long the review takes was not checked.
5. **After the push,** `https://claritypledge.com/.well-known/assetlinks.json` returns the Play
   App Signing fingerprint with no redirect, an email sign-in on the store build lands in the app,
   a ring between two founder test accounts on the prod build rings the founder's phone, and Sentry
   shows no new errors in the first 10 minutes.

### Part A drafts for the store and the privacy policy (A4, 2026-11-28)

The store forms and the deletion page are drafts, nothing there is live. The privacy text below is NOT in the live policy: it publishes with Part B (see the note below). This
branch only drops "We use no push service" from the calls paragraph ("A call can only reach you
while a Clarity page is open." stays true until Part B, which updates it); no store form is
filled in. The founder approved these drafts on 2026-11-30 (decision D16); the deletion page draft below awaits approval. The listing text itself
waits on P1711's call wording page, because D13 approves the two together.

**Privacy policy: a row for "Who Processes Your Data"** (founder approved as written, 2026-11-30)

| Provider | What for | Data | Where |
|---|---|---|---|
| Google Firebase Cloud Messaging | Rings the Android app when someone calls you | The app's push token for your phone, and a ring message (an opaque call id and the caller's display name and photo address) | Google's global infrastructure |

The "Where" column follows the table's other Google rows. Whether Google offers an EU-only region
for Cloud Messaging was not checked; the row says "global" until it is.

**Privacy policy: a new paragraph under "Technical data"** (founder approved as written, 2026-11-30)

> **The Android app.** If you install our Android app and sign in, the app registers a push token
> for your phone with your account, so that a call to you can ring the phone. We store the token,
> which version of the app you use, and which sign-in session it belongs to. Signing out on the phone
> removes it, and so does deleting your account. A token also stops being used when your sign-in
> session ends or another account signs in on that phone. We delete tokens not refreshed for 90 days.
> The token is sent to Google's Firebase Cloud Messaging only to ring that phone.

Notes for the founder:
- The 90-day sweep is Part B's (Solution 3, retention), so this sentence is true only once Part B
  ships. Part A sends nothing, so the paragraph is published with Part B, not before. Before it
  publishes: name the legal basis for ringing (review 2026-12-03 suggested adding "including ringing
  your Android phone" to the contract row), and settle the offline sign-out row (DEFER, Part B),
  since "signing out removes it" is not true after an offline sign-out until then. Part B checks
  that the server row is gone after an offline sign-out and reconnect, not only that the phone stays
  silent. The deletion page's 35-day line follows the policy ("once 35 days have passed since the call ended").
  Founder decision 2026-12-03: the collection part of the paragraph (token, app version, session,
  removal, 90 days once the sweep exists) publishes the day the first app version saves a token for
  a real account, not with ringing. The ringing sentence and the Firebase row follow with Part B.
- The ring message's fields are P1711's (D6: caller's name, photo, chat); the line lists them so the
  policy does not promise less than is sent.
- A matching line in "Data Retention": *"Push tokens of the Android app: until you sign out on that
  phone, delete your account, or 90 days after the app last opened."* (founder approved, 2026-11-30)
- Legal basis: contract, Art. 6(1)(b), on the row that already lists Clarity Chat (ringing is how a
  call reaches you). (founder confirmed, 2026-11-30)

**Play data-safety form: inventory** (from `src/app/content/privacy.md` and the code; every answer
founder approved 2026-11-30; the agent re-checks it against the internal-track build before submitting)

| Play category | Collected | Shared (Play's meaning: sent to a third party that is not a processor) | Purpose | Optional? |
|---|---|---|---|---|
| Personal info: name, email address | Yes | No | Account management, app functionality | Required for an account |
| Photos (profile picture) | Yes, if added | No | App functionality | Optional |
| Messages (chat messages, stories, points) | Yes | No | App functionality | Optional |
| Audio (voice recordings, voice messages) | Yes, when recording is switched on | No | App functionality | Optional |
| App activity (product events, session replays: Mixpanel) | Yes | No | Analytics | Required today: there is no in-app switch (privacy.md, Analytics) |
| App info and performance (crash and error logs: Sentry) | Yes | No | Analytics, app functionality | Required today, same reason |
| Device or other IDs (push token: Firebase Cloud Messaging) | Yes | No | App functionality (ringing) | Collected only after sign-in in the app |
| Financial info | No inside the app | | | Purchases are hidden in the app (D7); Stripe acts as its own controller on the website |

Other answers the form asks for:
- **Encrypted in transit:** yes (HTTPS throughout). Not end-to-end encrypted (privacy.md, Clarity
  Chat), which the form does not ask about.
- **Deletion:** people can ask for deletion. The deletion web address is the public page Solution 10
  calls for, which does not exist yet. The agent drafts it; the founder approves the text (2026-11-30).
- **Checked against what the shell sends:** not yet. The Firebase library and the chosen shell's own
  traffic are read on the internal-track build, before the form is submitted (Solution 10).

**Public account-deletion page: draft for founder approval (2026-12-02)**

Checked against the code by the agent: the button labels (`settings-page.tsx:445-514`), the erasure
deleting the sign-in row so phone registrations cascade (`DELETE FROM auth.users`, erasure
migrations; `push_registrations.user_id` CASCADE), the kept and not-reached items
(`privacy.md:611-627`), the contact and the 30-day answer (`privacy.md:19`, `:646`). Where it is
served from is not decided yet. The privacy policy's "We use no push service" line is dropped on this branch; the D16 additions publish with Part B (2026-12-03).

> # Delete your Clarity Pledge account
>
> In the app or on claritypledge.com, open **Settings**, tap **Delete my account**, type your
> name, and tap **Delete my account** again. It happens at once and cannot be undone.
>
> Can't sign in? Email privacy AT claritypledge DOT com from your account's address. We answer
> within 30 days.
>
> **Deleted:** your profile and sign-in, stories, letters, explain-back recordings, transcripts, voice profile,
> consent records, the words of your messages, and your phones' push tokens.
>
> **Kept without your name:** points and events other people use, sessions and direct messages
> shared with someone (direct messages until they delete their account too), public points, your
> agent's portrait image, and one record that the deletion happened.
>
> **Deleted when you ask by email:** the stored audio files of recordings, and our analytics and error-tracking data about
> you. Call connection records are deleted once 35 days have passed since the call ended.
>
> Details: [privacy policy](https://claritypledge.com/privacy-policy).

**Play Console checklist (2026-12-03).** Sources: Google's help pages 9859455 (review preparation),
13327111 (account deletion), 13392821 (service and full-screen declarations), 9866151 (graphics),
11926878 (target version), read as search extracts, so re-check each in the Console. Account setup is
done (Store steps 1); the app entry itself is not created.

| Item | State |
|---|---|
| App entry (name, language, app, free) | Founder creates it in the Console |
| Signed bundle, target Android 16 (36) or later | Not built; waits for the pick |
| Listing text | Draft below |
| Icon 512x512 PNG; feature graphic 1024x500; at least 2 phone screenshots | Not made. Screenshots need the final app |
| Category, contact email, website | Communication (D17) |
| Privacy policy link | Exists; the Android paragraph waits (founder decision 2026-12-03) |
| Data safety form | Approved (D16); re-check on the internal-track build |
| Deletion web address | D17: `/privacy-policy#delete-your-account`, written on this branch. Push tokens join its list when the Android paragraph publishes. Set the policy date on release |
| App access for reviewers | Reviewer login planned in its own spec; demo accounts not created |
| Ads | Draft answer: none |
| Content rating | Draft answers below |
| Target audience | 18 and over (D17) |
| Full-screen alert declaration | Draft below |
| Call service declaration, with a demo video | Draft below; the video waits for Part B |
| Government, financial, health features, news | Draft answer: none apply |

*Reviewer access:* Google asks for working demo credentials. An emailed link goes to our mailbox, not
the reviewer's, and the app has no password sign-in screen (check before relying on it). The
founder approved planning a reviewer login (D17); it has its own spec and security review.

*Listing, draft for approval with the call wording (D13).* Name: Clarity Pledge. Short: "Chat, call
and check that you understood each other." Full: "Clarity Pledge helps two people check that they
understand each other. Chat and call, share a story or a point, then say back what you heard until
the other person agrees you got it. Your phone rings when someone calls you, even when it is
locked. You need a free account." (The ringing sentence is true only with Part B.)

*Full-screen alert:* "Clarity Pledge lets people receive voice and video calls. The permission shows
the incoming call screen on a locked phone. It is used for nothing else."

*Call service:* "Keeps a voice or video call connected while the phone is locked or another app is in
front. The person starts it by answering or placing a call, and it ends with the call. If it were
stopped, the call would drop."

*Content rating:* people can talk to each other and share text they write: yes. Location sharing: no.
Purchases in the app: no (D7). Violence, sexual content, drugs, gambling: none supplied by us. Blocking
exists; a Report button does not (searched 2026-12-03) and is planned in its own spec. Google requires
both for public posts.

*Data safety, extra lines to check:* the approved table lists audio only for recordings and voice
messages. Calls also send live voice and video, which may need their own answer (video is absent).

*Privacy note, corrected:* the 2026-12-03 founder decision replaces "published with Part B" above for
the collection part: it goes live the day the first token is saved for a real account.

## Cost Budget

The services are Supabase (a push step on P1711's ring, a token path, and a table of registered
phones) and Firebase Cloud Messaging (new). Call
minutes are P1711's budget and are not counted here.

| Measure | Per user | Per hour | Per test run |
|---|---|---|---|
| Requests | Registration: 1 upsert per install, token change or sign-in, plus 1 delete per unregistered token, plus 1 refresh per signed-in phone per day it is opened (at most about 30 a month per phone; review round 5, 2026-12-04). Every open also asks the phone for its token. Firebase keeps the token on the phone and contacts Google only when it has none or Google changed it (at install, and on Google's rare token refresh), so lookups that reach Google are about one per phone per install plus refreshes, at any scale; free, and no Supabase call. During an outage with no saved token, each phone tries at most 10 times in the first day and at most 5 times a day after that (the failure wait), so 1,000 affected phones make at most 10,000 lookups on the first day and 5,000 a day after. After a failed call or a failed token lookup, nothing more for five minutes, doubling with each further failure up to six hours, kept across reloads (in memory when storage is unavailable). Ringing: P1711's ring call (P1711's budget), plus `phones` sends for the ring and `phones` sends for the stop, so `2 × phones` sends per ring. Lock-screen Decline: 1 token call, plus 1 `ringing` report per phone. The caller's screen already follows the call row (P1711) | Bounded by P1711's limits: at most 3 unanswered rings of one person by one caller per 15 minutes, so `12 × 2 × phones` sends per caller-person pair per hour, under P1711 D3's per-person rate. Refused requests are not capped by the limit, since a refusal still costs one function call; each costs 1 call and 1 counter update, no sends. Firebase retries are not ours (no extra request) Access-token mint: about `1 per function instance per hour` (cached) | The e2e for both functions: `N cases × 1 call`, with N set by `/dev`. Firebase is stubbed in e2e. The registration integration test (Part A, 10 cases by default) makes per run: 13 sign-ins (1 anonymous), 3 sign-outs, 37 calls to the two registration functions (8 of them refused by design), 22 table reads (1 refused by design), 6 cleanup deletes, 2 refused server-role writes and 1 raw SQL request, plus the creation and deletion of 3 test users and 1 anonymous user. Its opt-in held-lock case (`P1592_INTERLEAVING=1`) adds 2 sign-ins, 1 sign-out, 1 registration call, 1 table read, 1 cleanup delete, and at most 25 short psql sessions over SSH to the TEST server (the held lock, the queued call, up to 15 lock polls, 2 session checks, 3 lock releases and up to 3 cleanup checks), all on a server whose cost does not grow with requests; no Firebase traffic. Real sends happen only in manual phone tests: `20 + 20` tries for the ring-delay criterion = 40 rings, each with its stop, so `40 × 2 × phones` sends: 80 with one phone per tester, 160 with two |
| Egress (bytes) | One small payload per send (opaque ring id, display fields) | Negligible next to the call | Negligible |
| Log lines | 1 per ring, 1 per failed send; refusals are counted, not logged one per request, so a flood of refused calls cannot flood the logs | Bounded by the rate limits | 1 per case |
| Service unit × registry price | Firebase quota: 600,000 messages a minute per project, and 240 a minute or 5,000 an hour to one Android phone (registry row, read 2026-11-27). Price: no-cost on the Spark plan (registry row); the Blaze column states no FCM price | Per pair: `12 × 2 × phones` an hour. The 600,000 quota is per project per minute, so it is compared with every send in the project in one minute: the sum, over the rings and stops sent in that minute, of the phones each one reaches (a stop can fall in the minute after its ring, and reach a different number of phones). An upper bound is `maxPhones × (R + S)` for `R` rings and `S` stops sent in that minute. P1711's limits are per pair, so they do not bound `R`; Part A states the expected peak sends a minute before sign-off. One phone is checked on both of its limits: ring and stop sends to it in any minute under 240, and in any hour under 5,000 (42 rings and 42 stops a minute is under 240 a minute but 5,040 an hour) | `40 × 2 × phones`: 80 with one phone per tester |

The limits are P1711's (D9). This spec adds none, so a change there moves these numbers.

**Part 0 criterion 5 proof traffic (TEST and the throwaway Firebase proof project, counted under rules 5 and 6).** One registration per app is 1 write on the TEST auth server. Each ring then costs 4: the sender's admin read of the token, 1 Google token exchange, 1 Firebase send, and the answer read on Accept. Each `--check-key` run costs 1 token exchange and 1 validate-only Firebase request that is **meant to fail** (one refused request; any log line is Google's, we write none). Planned: 2 registrations, up to 3 rings per app (`6 × 4 = 24`) and about 3 key checks (`3 × 2 = 6`), so 32, plus one browser preflight for each registration and answer read the page makes (up to 8): about 40 of our requests, before any sign-in refresh (each refresh of an expired session is 1 TEST auth request, plus a preflight in the browser). The apps also ask Firebase for their token: the Capacitor app on each proof-page open, the TWA on each launch. How many of those lookups reached Google was not measured.

Run on 2026-11-27, counted from this session's commands. Proof-page opens in the apps: 6 (per app, one that found the saved session expired and sent nothing to TEST, one registration, one answer), plus 2 home-screen launches to refresh the session. TEST auth requests: 2 registrations, 2 answer reads and 2 refreshes, each with a browser preflight: at most 12. Sender runs naming a user: 7, of which 2 were the rings (3 sender requests each: the admin read, the Google token exchange and the send: 6; the answer read is counted above) and the rest stopped at a check or got a 404 for a made-up user (at most 5 admin reads on TEST). Key checks: **11 runs, not the planned 3**, each at most 2 Google requests with one refused on purpose (at most 22). The 2 home-screen launches also each read the person's profile from TEST while restoring the session: at most 4 more with preflights. Total counted: at most `12 + 4 + 6 + 5 + 22 = 49`. Not in it: the apps' Firebase token lookups (the Capacitor app on each visible proof-page open, 3 in the run; the TWA on each launch, 4 in the run, made by its launcher screen, which is in the foreground because the person opened the app, so not a hidden-page request), whose network traffic was not measured, and the two browser controls, which registered nothing. Log lines from the deliberate failures: up to 11 refusals in Firebase's own request logs (Google's, not read by us) and up to 5 entries in the self-hosted TEST server's access log (its own disk, not metered); the terminal output (a few lines per run) is not stored. Cost and limits, checked 2026-11-27 against the proof project's own plan and quotas (readings kept privately in `.private/docs/usage/p1738-firebase-proof-2026-11-27.md`): the proof project cannot be charged, at this traffic or at ten times it, so a limit that is exceeded refuses requests instead of billing them. Ten times this run (20 rings, 110 key checks, 70 explicit token lookups across a session) is far under the project-wide send and installation quotas. Two parts are not bounded by a count: the 110 key checks all go to one made-up token, and if Google counts them against its per-registration-token minute quota (the proof project's reading is private; 110 exceeds it), not the separate 240-a-minute per-device limit, running them all within one minute could have the last few refused; whether validate-only requests count against it at all is unverified; and the Firebase SDK's own installation and registration traffic was not measured. Either way the result is refused requests, not cost. Egress, as an estimate (response sizes were not measured): the self-hosted TEST server's machine cost does not grow with requests, but its internet egress is priced per gigabyte (registry row: Compute Engine). Assuming at most 10 KB per TEST response (a sign-in answer with its tokens and user record is the largest), the TEST traffic is at most `(12 + 4 + 7) x 10 KB = 230 KB` per run, and 2.3 MB at ten times it. Priced at the highest premium-tier rate out of the server's region, $0.23 per GiB (to China; to Europe it is $0.12; registry row), that is about $0.00005 per run and $0.0005 at ten times it, on the 10 KB assumption, which is an estimate and not a bound read from the server. Per month, as the registry asks: `23 responses x average response size x 10 x runs per month x $0.23 per GiB`, so 3 runs a month at ten times this traffic is about $0.0015 at 10 KB a response, and about $0.15 even if every response were 1 MB. Verdict: fits, on either figure, inside the egress line already accepted for the TEST server, which is paid from Google credits (that budget and the credit balance are kept privately in `.private/docs/usage/`). The Google requests (`2 x 2 + 22 = 26`: each ring's token exchange and send, and the key checks) leave from this laptop and the phone, not from a metered server of ours. The site and the proof page come from the test host on Vercel (registry row: Vercel). Opens in the run: 6 proof-page opens and 2 home launches in the apps, plus the 2 browser controls, so 10. An estimate, not a measured bound: with nothing cached, each built file fetched at most twice per open, once by the page and once more by the offline cache as it installs, so `10 x 2 x 2.66 MB = 53.2 MB` per run, 532 MB at ten times it, against Hobby's 100 GB a month, the smaller of the two plans' allowances; requests `10 x 2 x 849 = 16,980` per run, 169,800 at ten times it, against Hobby's 1M a month. Per month, as the registry asks: `532 MB x runs per month + the account's other usage` against 100 GB, and `169,800 x runs per month + the account's other requests` against 1M (both inputs read in the Vercel dashboard, Usage). Verdict: not established, because the account's other usage was not read in this run. What it depends on: at 3 runs a month at ten times this traffic, the estimate adds `3 x 169,800 = 509,400` requests and `3 x 532 MB = 1.6 GB`, so it fits if the account's other traffic stays under about 490,600 requests and 98.4 GB that month; a number of opens or refetches beyond the estimate moves these thresholds, which is why the dashboard reading is the check. Reading the Vercel dashboard before running the proof often is the founder's check. While hidden, the proof page makes no TEST request and asks the app for nothing; it waits until shown. On a locked phone, Accept asks for the page only from the unlock's success callback (`onDismissSucceeded` in both apps' `IncomingCallActivity`), and on an unlocked phone straight away, so the request is made as the app the person just answered comes to the front. That ordering does not prove the browser or WebView was visible when the HTML request started: whether the HTML can be requested while hidden in the hand-over is **unverified** (the run did not record the page's visibility at load; the run table above records the page opening 2 s after each Accept). If it is, that is one HTML request per Accept, a load the person started; the script, and every TEST request, wait until the page is shown (the script gate is a change made after the run: the run's page fetched it at once).

## Part B build notes (/dev, 2026-12-08)

- **The ring token goes through a database function, not the functions gateway.** The phone posts
  `chat_call_ring_token_act(call, token, action)` over the REST API with the anon key (granted to
  anon and authenticated). The token is 32 random bytes; only its SHA-256 is stored, in
  `chat_call_ring_tokens`, never on `chat_calls`. It takes the same advisory lock and row lock as
  `chat_call_respond`, and every refusal is the same error (CC020). Solution 5's gateway reasoning
  (`isValidJWT`) is moot for this path: PostgREST checks the anon key the same way.
- **The push is sent by the database, after commit.** AFTER INSERT/UPDATE triggers on `chat_calls`
  queue `net.http_post` to the `call-push` function: ring when a row is inserted ringing, stop when a
  ringing row gets `ended_at` or `answered_at`. A busy row is inserted already ended, so it never
  rings. Any failure only warns; the ring itself never fails.
- **P1711 requirement 9 is closed** (P1750 lifted founder-only), so no extra allowlist was added.
- **Native rings only when the app is not on screen, or the phone is locked**; otherwise the page's
  own card rings. In the store app the page's ringtone plays only while visible and it shows no web
  notice, so the two never ring together.
- **Placeholder copy:** the receive-calls card (`store-app-calls-copy.ts`) is marked
  `[FOUNDER DECISION]` for its wording and placement.

## Pre-deploy Checklist

### Secrets to provision
- [x] The Firebase service-account credential set as a Supabase secret on the active test server
      and on prod. The founder provides it from the setup session (D5) by filling a placeholder,
      never through the clipboard or chat (`.claude/rules/credentials.md`).
      2026-12-11: set on prod (founder approved); `supabase secrets list` shows FIREBASE_SERVICE_ACCOUNT_JSON.

### Deploy commands
- [x] The migration adding the registered-phones table and the push step on P1711's ring applied to the active test server;
      prod is applied by `/push` step 2.5 for the pushed commit (P1211: `/ship` never migrates prod)
      Seen 2026-12-11: `register_push_token` and `_chat_call_push_notify` exist on the self-hosted TEST server.
- [x] The push sender and the ring-token function deployed to test; prod is deployed by `/push` step 7
      for the pushed commit
      Seen 2026-12-11: `call-push` redeployed to TEST from this branch; a screen-off ring answered `{"ok":true,"phones":1,"sent":1}`.
      TEST loses it whenever a main landing redeploys functions from main, until this ships.
- [x] `assetlinks.json` (required for a TWA, and for App Links if used) served from the test host's
      `/.well-known/` path and present in the prod build output, with the Play App Signing
      fingerprint
      Seen 2026-12-11: served 200 as JSON on app-test; `public/.well-known/assetlinks.json` names `com.claritypledge.app`,
      and its first fingerprint (F4:35:C4…E9:67) equals the signature of the Play-installed app on the S25.

Post-deploy verification is in Store steps 5, as prose, because no box can be ticked before the push.

## Alternatives Considered

| Option | Verdict |
|---|---|
| **TWA with native services** | A candidate in Solution 0. It can ring, because ringing is native. Its open question is whether the call survives the lock. |
| **Capacitor shell loading the live site** | A candidate in Solution 0. The call service can protect the page, but the vendor documents remote loading as not for production, and Google sign-in and the bridge boundary need work. |
| Capacitor shell with a bundled copy of the site | Rejected. Every website change would need a store release or a third-party live-update service. A bundled shell runs at `https://localhost`, which the functions' origin check refuses (`supabase/functions/_shared/cors.ts:19-22`). Sign-in links built from `window.location.origin` would also point at localhost. |
| Full native rewrite (like the founder's separate TalkBridge app) | Rejected by the founder (D2): every screen would be built twice, and the two would drift apart. |
| Notifications from the home-screen web app only | Rejected for this spec by D1: it cannot ring. It could be a later, separate spec for people who don't install the app. |
| Sideloading or alternative stores first | Rejected (D4). Since 2026-09-30, Google requires developer verification even for sideloaded apps in four countries, with a global rollout announced for 2027 ([Google](https://support.google.com/android-developer-console/answer/16561738), read 2026-11-26). |

## Open Questions

Items 1 to 3 were written before the shell proof, for the case it picked Capacitor, which D18 did.
Item 4 is new with D19.

1. Accept the vendor's "not intended for production" warning, or stop (Decision Criteria pick rule).
2. Answered 2026-12-10 (D19, D20): every link to the site opens the app, sign-in links included
   (Invariants, browsers, exception 2).
3. Hide the Google button in the app, if native Google sign-in fails the proof (Solution 2).
4. Answered 2026-12-10: the button says "Open the app", the banner can be dismissed, and the
   pages without the banner are Solution 11's list (founder: *"thats fine"*, to the agent's three
   suggestions).

## Related

- P1688: the call core, on a development page; Part 0's proof uses it. P1711: the call in the chat;
  Part B reuses its direct-call ring (P1711 D15 to D23) and needs its requirement 9 and hidden-tab rule (D7).
- P1593: the install offer and its label.
- P1325: email sign-in links redeem in any browser; the click-tracking redirect; the typed code was rejected.
- P1380: event-email sign-in tickets.

## Spec review, 2026-11-26

Reviewers: Gemini ok · GLM ok · Codex ok · Opus ok · 4 of 4 received. The load-bearing claims were
checked by command before being folded in:

- Email links finish in any browser (decisions.md 2026-09-16 [technical], P1325).
- The click-tracking redirect wraps auth links (same entry).
- Google sign-in exists (`api.ts:493`).
- Capacitor says remote loading is not for production (vendor docs).
- The functions' origin check (`cors.ts:19-22`).
- `chat_blocks` exists.
- Inline script is allowed (`vercel.json`).
- The standalone-only install check (`use-pwa-install.tsx:69`).
- Gate 3.5 counts every box under the checklist heading, including sub-headings
  (`scripts/ship-gates.sh:819-850`).
- Stripe checkout links are on the site.

Not folded in:

- Gemini's claim that the default Supabase email link goes through supabase.co was superseded by
  the P1325 templates.
- Gemini's "paid tier" payments claim misread P1711, where the paid tier is the call vendor's plan
  and not something sold to users. The real payments question comes from the Stripe links.
- GLM's "FCM quota figure is stale" is contradicted by Firebase's page, read today.
- The first draft's claim that the PKCE flow binds email sign-in was the drafter's own error,
  corrected above.

### Round two (the one re-review)

Reviewers: Gemini ok · GLM ok · Codex ok · 3 of 3 received (Opus reviewed round one only, by the
skill's re-review roster). Verified by command and folded in:

- A lock-screen Decline has no session. The functions gateway accepts any signed, unexpired
  project token (`supabase/selfhosted/functions-main/index.ts:96-98`), so the ring token is the
  authority. Applies to Solution 5 and Invariants.
- Standalone display mode is true for the home-screen web app too, so it cannot be the store-app
  check (Solution 8).
- A TWA needs `assetlinks.json` regardless of App Links (Solution 0, Pre-deploy Checklist).
- A third Stripe purchase button exists, "Buy for €1,450" (`offers-section.tsx:473`; D7).
- P1688's development page leaves a call after 2 minutes hidden (P1688 Solution 6; Decision
  Criteria 1).
- Shipped specs tick "applied to test; prod by `/push`" before the ship (P1402, P1594), so the
  prod steps belong to `/push` and not to a pre-ship box.
- Other folds, design rather than claims:
  - per-person ring outcomes
  - a derived expiry instead of a server timer
  - phone-side checks for late and wrong-account messages
  - a stop deadline with an expiry backstop
  - criterion 5, an end-to-end ring
  - device coverage for Part B
  - hold and resume during a phone call
  - the test host's mail setup
  - the reviewer path

Not folded in:

- Gemini: name the exact Android manifest permissions. That is `/dev`'s call, and the spec
  names each permission's purpose.
- Gemini: sub-minute expiry needs a scheduler. This is moot, because expiry is derived from the
  record.
- GLM: the cascade delete conflicts with "written only by its own session". It does not, because
  the database owner's cascade is not a client write.
- Codex counted gate 3.5's four unticked boxes as a deadlock. Unticked boxes before `/dev` are
  expected. The deadlock class was a box that can only be ticked after the push, and none remain.


### Round three (after D9 to D14, at `/dev` entry)

Reviewers: Gemini ok · GLM ok · Codex ok · Opus ok · 4 of 4 received. Verified by command and
folded in:

- Part 0 had no runnable environment. Test auth mail goes to a local mail catcher, not Brevo (the
  test auth container's mail host, read 2026-11-26). The call page exists only in development builds
  (`tree-routes.tsx` on P1688's branch). A development server runs no service worker
  (`vite.config.ts`, `devOptions.enabled: false`). Applies to the Release order preconditions and
  to the run method.
- The pick rule left both-pass-1-but-neither-passes-all-five unassigned, and it overlapped with the
  all-five winner. Rewritten as four ordered steps; a run that could not be made counts as not
  passed.
- The hidden-page limit is not passed by P1688's page (`CallProofPage.tsx`, `HIDDEN_MAX_MS` in
  `call-engine.ts`), and no visibility log exists. Both are proof work.
- Busy rings create a row and end it at once (`chat_call_ring` on P1711's branch), so "a row it
  created" would push for busy. Applies to Solution 4 and Invariants.
- A single-use token cannot serve both `ringing` and `decline`; now each once.
- The gateway accepts a signed token (`isValidJWT`); the test anon key is one, a publishable key is
  not.
- `related_applications` is absent from the web manifest (`vite.config.ts`). Applies to Solution 8.
- `chat_calls` is in the realtime publication (P1711's room-calls migration), so the ring token
  cannot live there.
- The page rings too inside the app (`call-notify.ts` on P1711's branch). Applies to Solution 5.
- Other folds, wording: call-row retention is P1711's; Part A's two-account check covers registration
  only; Done-When's internal-track rule covers Parts A and B; the stale per-recipient limit.

Not folded in, or left for a later `/dev`:

- GLM: a prod-shaped email must link to the apex. "Prod-shaped" means provider and tracking; the
  criterion already names the test host.
- GLM: criterion 2 cannot fail under a TWA. It can: the link may open in a mail app's own tab or in
  a browser that does not share the TWA's storage, so the record names both.
- GLM: P1711's internals are cited before it ships. That is the stated Part B dependency.
- Gemini: the origin check does not "refuse". It names prod for any other origin, so the browser
  refuses the response; the wording stands.
- Gemini and Codex: no criterion tests D12's browser offer. D12 applies only once the app is public;
  Part A's `/dev` adds the check.
- Codex, GLM and Opus: the 5-second clock and D10's denominator. Part B's measurement, set in Part
  B's `/dev`; D10's numbers are the founder's and are unchanged.
- Opus: Part B on the newest Android may need a newer SDK platform than the installed 35. That is an
  install, asked when Part B starts.


## Checked after the push


After the push, 2026-12-11: `call-push` had never been deployed to prod, and the pre-deploy checklist above missed two
settings it needs: the function secret CALL_PUSH_SECRET, and the vault entries `chat_call_push_secret` (the same value)
and `chat_call_push_url`. All three were set and the function deployed; an unauthenticated call now gets
`{"error":"secret"}` 401 instead of 404. The manifest stamp for it lands with the next `/push`.

Founder decision 2026-12-11: ship first, then run these on the Play-delivered build against the live
site, ticking each as it passes. They were moved here unticked from Acceptance Criteria and
Done-When because the store build points at claritypledge.com, which has none of this until the push
(the test-host rehearsal is recorded under Done-When). A failure here is a `/fix` on the shipped feature.

From Acceptance Criteria:
- [ ] Both shells are scored against the five Decision Criteria, the results are recorded in this
      spec, and the choice follows the pick rule.
- [ ] The app opens the site. With the site unreachable, it shows its retry screen.
      Practice run 2026-12-08, apptest debug build on the S25 by USB (not yet a Play-delivered build, so not ticked): the app opened app-test signed in; with Wi-Fi off it showed "Can't reach Clarity Pledge" with Retry; Retry after Wi-Fi returned loaded the site.
- [ ] Email sign-in, started in the app, ends signed in inside the app, using a prod-shaped email.
- [ ] Email sign-in started in Chrome on the same phone, with the app installed, behaves as
      designed in Solution 2.
- [ ] Google sign-in works inside the app, or is hidden, as the founder decided.
- [ ] An event email's "Continue as …" link, for a non-admin account, ends signed in inside the app. Verified 2026-12-02 on the TWA proof shell with a hand-minted ticket on TEST (no event mail on TEST); still to repeat from a real event email.
- [ ] Inside the app there is no "Install as app" row, no install nudge, and no membership or
      donation button (D7), and the pricing page goes to the home page (D15). In Chrome on the same phone, and in the home-screen web app, the site
      looks and behaves as before, apart from the browser install offer if the founder changes it
      (Solution 8) and, in a Chrome tab only, D19's banner (Solution 11). Links to the site tapped in
      other apps open the app instead (D20), except the pages Solution 11 hands back.
- [ ] Each button that downloads a generated file (share image, badge, calendar file) works in the
      app, or its gap is listed in this spec and accepted by the founder.
- [ ] A shell older than the site supports shows "please update" with the store link. That screen
      never appears during a call.
- [ ] Two accounts used in turn on one phone: only the account signed in now is registered. (That
      only that account rings is Part B's sign-out criterion.)
- [ ] Under Capacitor only: a page in a frame, or on any host other than the build's trusted one,
      cannot reach any native function, including after a reload.
- [ ] A direct call rings the person's phone with the ringtone and the full call screen showing the
      caller's name, photo and chat (D6), within 5 seconds in at least 19 of 20 tries on Wi-Fi and
      19 of 20 on mobile data (D10), and the caller's screen moves to "Ringing…".
- [ ] A call started in a group or event chat rings no phone.
- [ ] With the full-screen alert or notifications turned off, the app says calls cannot ring, and
      the caller stays on "Calling…".
- [ ] Accept opens the chat with the call joining, and both people hear each other.
- [ ] Decline from the lock screen ends the call as declined (the caller sees "Call declined"); no
      answer ends it as missed at 45 seconds ("No answer" for the caller, a missed-call line in both
      chats, "Missed call from {name}" on the phone).
- [ ] The caller cancelling while it rings stops every connected phone of the person called within
      5 seconds, showing "Missed call from {name}". A phone whose stop message is withheld in the
      test stops at the deadline. Answering in a browser tab or on another phone stops this phone,
      showing "Answered on another device".
- [ ] A Decline token used twice, used after the ring ended, or used for another call changes
      nothing.
- [ ] A ring message delivered late (after its expiry, after its stop message, or after the phone
      switched to another account) shows nothing.
- [ ] A ring P1711 refuses (a block either way, calls off, not yet allowed in the founder-only
      period, a fourth unanswered ring within 15 minutes, busy) sends no push, and the phone does
      nothing.
- [ ] After signing out on the phone, and after a sign-out of all devices from another phone,
      ringing that account does not ring that phone.
- [ ] After an offline sign-out on the phone and a reconnect, that phone's registration is gone on
      the server: note the row before going offline, then read it within 5 minutes of reconnecting, still
      signed out, before any other registration or sweep (not only the phone staying silent).
- [ ] With the screen locked for 5 minutes, the call behaves as P1711's hidden-tab decision
      defines for a hidden page. Part B already waits on P1711, so that decision exists before this
      runs; if it keeps the call connected, both still hear each other.
- [ ] Answering an incoming phone call during a Clarity call puts the Clarity call on hold, and
      ending the phone call resumes it, with both people hearing each other again.

From Done-When:
- [ ] The conditional founder decisions in Open Questions are answered and recorded here if the
      shell proof makes them apply.
- [ ] Every Part A and Part B Acceptance Criterion passes (Part 0 runs on a local build by design)
      on an internal-track build pointed at a named, stable test
      host. That host serves `assetlinks.json`, is not behind deployment protection, sends sign-in
      mail through the release's mail setup (Decision Criteria 2), and its name is written here.
      Whether the apex domain serves the same association correctly can only be seen after the
      push, and is checked in Store steps 5.
- [ ] **The stuck case, before and after.** Reproduced first on a build without this change: an
      `/events/:slug/room` link opens Chrome, signed out (the 2026-12-10 report). Then, on the new
      build, the same tap opens the app at that room, signed in.
- [ ] **The calendar:** a `/m/<code>` room link, tapped in the phone's calendar app from the
      calendar file the site exports, opens the app at the room, signed in.
- [ ] **Across the site:** `/`, an event page, a `/chats/...` link, a `/live/:code` link, a
      `/groups/:slug/join` invite, `/about`, a `/p/...` profile and a `/letter/...` link each open
      the app at that page. For `/live/:code`: if the app joins and the microphone starts with no
      press and no prompt, this item stays unticked until the founder decides on auto-join inside the
      app.
- [ ] **Sign-in links, unchanged:** `/auth/verify`, `/auth/event-link` and `/auth/app-return` open
      the app and sign in there.
- [ ] **Flows started in a browser finish there:** a Google sign-in started in Chrome, and again in
      Samsung Internet, ends signed in in that browser, and the return never stays in the app. A test
      donation through Stripe and a newsletter sign-up, each started in Chrome, end on their
      confirmation page in Chrome. `/events/../auth/callback` and `/events/%2e%2e/auth/callback`,
      fired at the app with adb, go to the browser. A hand-back on a cold start leaves no app screen
      behind.
- [ ] **Payment links:** a `/donate` and a `/pricing` link open the app at the home page, and a
      Stripe payment link opens in the browser.
- [ ] **Other hosts and the off switch:** a `blog.claritypledge.com` article opens in Chrome. With
      Android's "Open supported links" switched off for the app, every link opens in Chrome.
- [ ] **During a call:** with a direct call running in the app, and again with an event-room call,
      tapping an `/events/:slug/room` link brings the app forward, and the call continues with both
      people hearing each other.
- [ ] **The banner:** Chrome on the S25, signed out, on a typed `/events/:slug/room` shows "You're
      signed in in the app. Open there.", and its button opens the app at that room. A `/chats/c/<id>`
      address and `/me`, typed in Chrome signed out, show the banner on the page they forward to,
      and its button opens the app at the address first opened. No banner shows on `/login` or
      `/pricing` opened directly, in Chrome signed in, in the home-screen web app, on a phone without
      the app, or on a computer. A link to the room tapped on a page already open in Chrome is
      recorded (app or banner); it fails only if it does neither. The banner is gone after a
      navigation inside the site from the page it showed on.
- [ ] **The web install offer:** with the store app installed, Chrome's existing "Install as app"
      offer is recorded before and after the association ships. If it changed, the change goes to
      the founder as a D12 exception before Part A is released.
