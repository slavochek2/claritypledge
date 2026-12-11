---
status: in-progress
type: task
rank: 406
workstream: infrastructure
created_date: '2026-12-11'
tags: [mobile, analytics, session-recording, qa]
disclosure: public
delivery_stage: dev
pipeline_ran: [create-spec, dev]
drafted_by: opus
exec_model: opus
exec_effort: high
driver: anomaly
spec_review_hash: 8b01460a9ed08cae2520aa4a04b5826cc7f8adee6802b28b3bcdaf5c282d61c3
spec_review_vendors: [gemini, openrouter]
---

# P1830: Make phone problems visible

## Problem

> Founder framing, verbatim: "we learn about phone UI problems without the founder standing next to the user."

**Situation:** Phone layout bugs on call, meeting and practice screens surface only when the founder watches someone use a phone. Practice sessions (`/live/:code`) have no Mixpanel replay: P1304 turns the recorder off there (`index.html` `p1325NoRecord` → `record_sessions_percent: 0`; `clarity-live-page.tsx:699` stops it on mount) because the recorder sends the raw URL with every replay batch, and that URL holds the room code, which is a join key. Agents check visuals in DevTools emulation.

**Complication:** DevTools emulation does not model browser toolbars. On a real Galaxy S22 Ultra the visible area measured **643 px against 699 px for `100vh`**, while emulation gave **643 against 643**. So a primary button placed at the bottom of a `100vh` layout passes every agent check and sits under the toolbar on a real phone. Nothing tells us when this happens to a user.

**Question:** How do we (1) detect a hidden primary action on users' phones, (2) get replays of practice sessions without leaking the room code, and (3) make a real-device check a normal step before shipping phone-facing screens?

## Appetite

Blast radius: high. Part 2 touches the join path of every practice session and a security ruling (P1304). Reversibility: medium. Recording can be switched off again in `index.html`, but any replay batch already sent with a code cannot be recalled. Decision density: a few (see Open Questions).

## Invariants

- A room code, invite token, or any URL token never reaches Mixpanel (events or replay batches) or Sentry. This applies to every part of this spec (2026-09-14 P1304, P1325).
- Invite links do not change shape. 2026-09-14 rejected changing the join URL because links already shared would break. `/live/:code` and `/transcribe/:code` stay valid entry URLs.
- Recording stays off on a code route unless the code has already left the address bar **before** the recorder starts. If that ordering cannot be guaranteed, the result is recording off, never recording with the code (fail closed).
- A room alias (Part 2b) is never a capability. On its own it lets nobody in: every alias arrival waits for someone already in the room to admit them. If that can't be guaranteed, ship without the alias (address-bar copy then doesn't join), never with an alias that joins by itself. Under this rule the alias may appear in replays and analytics; the code may not.
- Room codes are never rotated or expired (2026-10-14). This spec only records how a code behaves after its session ends. It does not change that behavior.

## Solution

### Part 1: Detector for an off-screen primary action

After a screen renders and settles, check whether its primary action lies inside `window.visualViewport`. If it does not, send one Mixpanel event, e.g. `primary_action_offscreen` `[FOUNDER DECISION: event name, or agent's choice]`, with: device class / UA family, `visualViewport` width×height, `innerHeight`, the route **pattern** taken from the router's matched route definition (`/live/:code`), never derived from the path by regex, a screen identifier, and how far the action sits outside the visible area.
- Null-check `window.visualViewport` (missing in some in-app browsers): no API, no event. "Settled" means a defined trigger the implementer picks and writes down (e.g. two animation frames after mount plus fonts ready). A test fixture proves it.
- Screens mark their primary action explicitly (e.g. a data attribute). Guessing the primary action from the DOM would produce false alarms.
- Send at most one event per screen per page load. Re-check once after a `visualViewport` resize so a toolbar that collapses on its own doesn't produce a false alarm.
- It runs whether recording is on or off. It is a plain `analytics.track` call, so the P1304/P1325 `before_send_events` redaction still covers it, and the route-pattern rule keeps the code out by construction.
- Mark at least the primary actions on call, meeting (P1820/P1825) and practice screens.

### Part 2: Session recording on practice sessions

On load of `/live/:code`, keep the code in memory and in `sessionStorage`, then call `history.replaceState` to a URL without the code. This happens **before** Mixpanel init decides whether to record. Then allow recording on the codeless URL with today's masking.
- **Refresh:** the codeless URL restores the room from `sessionStorage`. On `/live/r/<alias>` with nothing stored, go into the knock flow (Part 2b). Only bare `/live/r` with nothing stored (a refresh before the alias was added) shows a clear "open your invite link again" state, never a blank screen or an error.
- **Shared link:** the in-app share/invite controls keep producing the full `/live/:code` link. The address bar shows the alias URL from Part 2b. Founder decision 2026-12-11: a copied address must still get a partner to the room, but only through host admission.
- **Code after the session ends:** test it (join an ended session's code as a second user) and record the answer in this spec and in decisions.md. Report only, no behavior change.
- **Verification is the outgoing payload, not code reading.** Mixpanel does not load on `localhost`/`127.0.0.1` (`index.html:122`) and tags webdriver traffic (P1628/P1669), so run this on a deployed preview build in a real browser driven by hand (or with `window.__p1628KeepRecorderForSmoke`, `index.html:205-211`). Webdriver/Playwright-launched traffic is never recorded, so an automated run would make the check and its control both empty. Recorder batches may be compressed: decode them before searching. Capture the recorder's network requests (`/record` batches) during a real session and grep them for the code and for `/live/` followed by a code. Run a control: a deliberate build that skips `replaceState` must show the code in the same capture. If the control finds nothing, the method is blind and the result does not count.
- **Route collision:** `/live` already renders its own page (`App.tsx:892`, separate from `/live/:code` at `:904`), and the page already restores a guest session from `sessionStorage` (`clarity-live-page.tsx:974`). The codeless URL must not land on the `/live` page, and the restore must reuse the existing storage rather than add a second key. The router must still receive the code on first render, so it reads it from memory and not from `useParams`. The codeless path is `/live/r` (Part 2b). The strip runs in `index.html` before React mounts, so the page reads the code from memory or `sessionStorage` on first render, never from the URL.
- **Mount-time stop:** `clarity-live-page.tsx:698-700` calls `stopSessionRecording()` on every mount, which would kill the replay on a stripped direct load. Make it conditional: stop only when the current path still carries a code (in-app navigation to `/live/:code`). On `/live/r` and `/live/r/<alias>`, don't stop.
- **Ordering is one place:** the strip runs in the inline script in `index.html` that computes `p1304IsCodeRoute`, before the Mixpanel snippet. `p1325NoRecord` is then computed from the stripped path.
- **In-app navigation into a code route keeps today's behavior: recording off.** The mount-time `stopSessionRecording` (`clarity-live-page.tsx:699`, `transcribe-room-page.tsx:65`) has no matching restart. No code calls `start_session_recording` (verified by grep 2026-12-11), and React Router has already put the code in the URL before any effect runs. So this spec turns recording on only for direct loads. Turning it on for in-app navigation would need a strip-then-restart path. That is a follow-up, not this spec. (The `index.html` comment that names a `RoomCodeRecordingGuard` points at nothing. Correct it.)
- **Code on screen:** the share/invite control renders the full invite link in the DOM. Mask that element (and any visible code) so the recorder's DOM snapshot does not capture it.
- **Sign-in detour:** (`clarity-live-page.tsx:874-878` builds `/login?redirect=…` from the path, which is now `/live/r`) a signed-out visitor on an invite link still has to land back in the room after login, magic link or OAuth. A magic link opens a new tab with empty `sessionStorage`, so the redirect must carry the full `/live/:code` built from the in-memory code, not from the path. The return then lands as a direct load and is stripped again. `/login` with a `redirect` that contains a code goes on the no-record list in `index.html`, and the payload check covers it.
- **Other places the URL survives:** `performance.getEntriesByType('navigation')[0].name` and outgoing `Referer` keep the original URL after `replaceState`. Include both in the payload check. Sentry's replay-on-error (`src/main.tsx:54-66`, guarded) is covered by the same Invariant and gets the same check.
- **`sessionStorage` lifecycle:** clear the stored code when the user leaves the room or the session ends. It is tab-scoped, so a new tab falls back to the knock flow or the invite link.

### Part 2b: Address-bar alias with host admission (founder decision 2026-12-11)

After the strip, the address bar shows `/live/r/<alias>`. The alias is random, readable and not derived from the code (e.g. `blue-otter-42`). Someone who opens a copied alias URL sees "Waiting for someone in the room to let you in". A participant already in the room sees a "<name> wants to join · Let in" control. Only after Let in does the server hand the newcomer the room (code or session membership, whichever the existing join path needs).
- **Founder framing, verbatim choice:** "Nickname + host admits", chosen over share-button-only and over an alias that joins directly. The direct-join alias was rejected because it would carry a working room key into replays.
- **Storage:** a new alias table (alias → session), written with a migration and RLS under `.claude/rules/database.md`. No client can read the mapping. A SECURITY DEFINER RPC files a knock (alias + display name) and returns a fresh high-entropy knock token, kept only in that tab's memory/`sessionStorage`. Polling takes the knock token, never the alias, and returns only `pending`, `admitted` (with join material) or `unavailable`. An unknown alias, an ended session and a declined knock all return the same `unavailable`, so a knock tells an outsider nothing about whether a room is live. No pre-admission response carries participant names. Admission is a separate RPC, callable only by a current participant of that session, and it binds to one knock token. Delivery is by poll only: no realtime channel is opened for a knocker before admission.
- **Lifetime:** the alias is created when the room page first mounts with its code, and it is valid only while the session is open. After the session ends a knock gets `unavailable` (shown as "This invite link isn't active. Ask for a new one"), while the code keeps today's never-expire behavior (Invariant).
- **Ordering:** the inline script strips to a fixed codeless placeholder first (e.g. `/live/r`), before Mixpanel init. The alias is added with a second `replaceState` once the page has fetched or created it. `/live/r` and `/live/r/:alias` need their own routes ahead of `/live/:code`, and the `p1304IsCodeRoute` regex in `index.html` must no longer count `/live/r/...` as a code route, otherwise alias loads stay unrecorded. Room codes are 6 characters from `A-Z` (no I/O) plus `2-9` (`transcribe-service.ts:136`), so `r` can never be a code. Also update the two regexes next to it: `p1304IsCodeRoute` and `p1304RoomCode` (`index.html:134-135`) must treat `/live/r` and `/live/r/<alias>` as code-free, so an alias load records and the alias isn't rewritten to `/live/[code]/…`. Make the same change in `ROOM_CODE_IN_URL` (`src/lib/url-token-redaction.ts`), whose parity test (`src/tests/p1304-mixpanel-url-redaction.test.ts`) keeps the two identical. Add a test: `/live/ABC234` still matches and gets redacted, while `/live/r` and `/live/r/blue-otter-42` don't.
- **Refresh:** on `/live/r/<alias>`, restore from `sessionStorage` first. With nothing stored, go into the knock flow instead of the "open your invite link again" state.
- **Abuse:** knocks are rate-limited per alias on the server (e.g. at most N pending knocks per alias; the implementer picks N and tests it). A participant can ignore or decline a knock. The knock display name renders as React text, never as HTML, and a test feeds it `<img onerror>` markup.
- **`/transcribe` is out of Part 2b.** It gets no alias, so stripping it would break address-bar copy against the founder decision. `/transcribe/:code` keeps recording off, with no strip, in this spec.
- **Admission screen:** reuse the P1748/P1825 meeting admission wording and pattern where it fits. Do not share code with the meeting admission unless it applies as-is.

### Part 3: Real-device check before ship

Add a required check for call, meeting and practice screens before ship. Document it in `docs/technical/browser-tools.md` and `.claude/rules/visual-qa.md` (through the `/slava:maintain:claude-md` gate), so every agent knows when DevTools emulation is not enough.
- **State plainly in both files:** DevTools emulation does not model browser toolbars (S22 Ultra: 643 vs 699 real, 643 vs 643 emulated). An emulated screenshot does not count as a phone check for anything anchored to the bottom of the viewport.
- **Android first:** the adb + CDP method already in `browser-tools.md` (P1297): `adb reverse`, `adb forward … chrome_devtools_remote`, screencap. Add a ready-to-run check: open the screen, read `visualViewport.height` against `innerHeight`, confirm every marked primary action is inside the visible area, and capture a screenshot.
- **iPhone:** Xcode iOS Simulator, which runs real Mobile Safari with its toolbars. The founder installs Xcode from the App Store. This spec covers: `xcode-select`, first-launch setup, downloading the iOS runtime (`xcodebuild -downloadPlatform iOS`, or Xcode → Settings → Components), creating and booting a simulator with `simctl`, opening the dev server URL (`xcrun simctl openurl booted http://localhost:<port>/…`), and taking a screenshot (`xcrun simctl io booted screenshot`). Xcode was still downloading on 2026-12-11. Do the Android parts first and the iOS parts once `xcrun simctl` works.
- Downloading the iOS runtime counts as an install. **Founder approved the download on 2026-12-11.** Xcode is installed.

### Part 4: Add the check to open phone specs

Add an unticked `- [ ] Checked on a real phone before ship` box to P1825 (open, under Acceptance Criteria). P1820 has already shipped (`features/done/2026-06-10/`), so editing its record would suggest a check that never happened. Instead, run the Part 3 check on P1820's meeting screens as part of this spec, and record the result in P1820 as a dated post-ship note.

## Risks / Non-Goals

| Risk | Label | Note |
|---|---|---|
| The recorder starts before `replaceState` and one batch carries the code | MITIGATE | Strip the code in the same inline script, before Mixpanel init. The payload capture plus a control proves the order |
| Recorder's first DOM snapshot contains the code as page text (e.g. room code displayed on screen) | MITIGATE | Check the capture for the bare code string, not only the URL. Mask any element that shows the code |
| Refresh in a new tab or after `sessionStorage` is cleared loses the room | MITIGATE | Alias URL falls into the knock flow; the invite link still works |
| An alias is treated as a join key somewhere (an RPC returns room data before admission) | MITIGATE | Test: an unadmitted knocker gets no code, session id or participant list from any RPC or realtime channel |
| Nobody is in the room when a partner knocks | ACCEPT | Knock stays `pending` (no separate "empty room" state, so presence doesn't leak). The invite link still joins directly |
| Detector has false alarms from toolbars that collapse on their own or keyboard open | MITIGATE | Re-check after a resize, and skip while an input is focused |
| Detector event volume | ACCEPT | One event per screen per load, only when it fires |
| `/transcribe` differs (code read via `urlCode`, `transcribe-room-page.tsx:65`) | ACCEPT | Out of scope: no strip, recording stays off (Part 2b) |

**Non-Goals**
- Do NOT change the invite link format, or `/live/:code` as an entry URL. Adding the codeless `/live/r` and `/live/r/<alias>` states is in scope.
- Do NOT change room-code lifetime, rotation, or expiry.
- Do NOT change global masking settings. Masking the single element that displays the room code, if one exists, is in scope (Risks row 2).
- Do NOT turn recording on for `/connect`, `/m`, `/auth/*`, admin or chat routes.
- Do NOT build automated device-farm CI. This is a manual-but-scripted pre-ship step.

## Done-When

- [ ] A unit test with a mocked `visualViewport` (action inside → no event; outside → one event; resize back in → no event). On a real Android phone, a screen with its primary action pushed below the visible area sends exactly one detector event, with device, viewport, route pattern and screen, and with no code or token in any property (verified in Mixpanel live events). An unmodified screen sends none.
- [ ] The detector fires with recording off (verified on a route where recording is off).
- [ ] A practice session on prod-like build: decoded `/record` payloads, navigation timing entries and outgoing `Referer` headers contain no room code. This includes the sign-in detour. The control build without the strip shows the code in the same capture.
- [ ] A replay of a practice session is viewable in Mixpanel.
- [ ] Opening an invite link joins; refreshing the codeless page restores the room; the in-app share link is the full `/live/:code`.
- [ ] The address bar shows `/live/r/<alias>`. Opening that URL in a second browser shows the waiting state, the participant sees Let in, and after Let in the second browser is in the room. DB tests on the knock and poll RPCs: before admission, no response contains the code, session id or participant names. An unknown alias, an ended session and a declined knock return identical responses. Polling with someone else's alias, without their knock token, returns nothing after they're admitted. Network capture during the two-browser run confirms the same, with no realtime subscription before admission. The rate limit and the display-name escaping are covered by tests.
- [ ] Alias URLs are recorded (no code-route block), and the payload check finds the alias but no code.
- [ ] `/transcribe/:code` is unchanged: no strip, recording off.
- [ ] Whether a code still joins after its session ends is recorded in this spec and in decisions.md.
- [ ] `browser-tools.md` and `visual-qa.md` carry the real-device step, the emulation-toolbar statement with the S22 numbers, the Android script, and the iOS Simulator setup.
- [ ] iOS Simulator boots, opens the dev server in Mobile Safari and saves a screenshot showing the toolbar.
- [ ] P1825 carries the unticked real-phone box. P1820's meeting screens have been checked on a real Android phone, and the result is noted in P1820 with its date.

## Open Questions

1. ~~Address-bar copy~~: decided 2026-12-11. Alias plus host admission (Part 2b).
2. Detector event name and which screens get marked first beyond call/meeting/practice. `[FOUNDER DECISION: or agent's choice]`

## Related

- P1304 — the room-code telemetry fix this partly undoes for replays; decisions.md 2026-09-14
- decisions.md 2026-10-14 — code is never rotated or expired
- P1325 — sign-in tokens in URLs, same recording rule
- P1297 — the adb method; P1240 — mobile session loss
- P1820 (done), P1825 — meeting screens that get the real-device line
