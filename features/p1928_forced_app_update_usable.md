---
status: qa
type: task
rank: 456
workstream: infrastructure
created_date: '2026-12-25'
tags: [android, google-play, push, day]
disclosure: public
delivery_stage: ship
pipeline_ran: [create-spec, dev, finish, ship]
drafted_by: opus
exec_model: opus
exec_effort: high
driver: anomaly
related: [p1738, p1925, p1910]
spec_review_hash: 6f450929fcc6060f59a9c2b88b2cc9825ad215346e923a279a0c8ae29c5e30fa
spec_review_vendors: [codex, gemini, openrouter]
---

# P1928: The Android app's forced update can be used, and never strands anyone

## Problem

**Situation:** Inside the Android app the website can show a full-screen "Update the app" when the app is older than a minimum version (P1738 Solution 7, `store-app-update-gate.tsx`). It has never been switched on: production sets no minimum (checked 2026-12-25).
**Complication:** Every build so far calls itself "1.0", so versions 2 and 3 look the same to the site and the screen cannot tell an old app from a new one. Nothing asks whether an old version may stay, and nothing stops the minimum from being raised before Google has published the new version, which would leave people on a screen with nothing to update to. The screen also hides only once a call is joining: while a call rings it would cover Accept.
**Question:** How can the founder retire an old app version safely, when that is really needed?

> Founder, 2026-12-25: "Make the Android app's forced update usable. [...] raise the minimum only after Google reports the new version as published, never before, or people are stuck on a screen with nothing to update to."

It must be on main before version 4 (P1910) is built, or that version too calls itself "1.0".

## Appetite

- **Blast radius:** high. A wrong minimum locks every app user out of the site; it also edits `/push`.
- **Reversibility:** high for the minimum (a website push lowers it), none for a version name once published.
- **Decision density:** low. The screen's text, and the skill changes before they are applied.

## Invariants

- The minimum is raised only when Google, asked at that moment, says that the live version is published to everyone (not to a percentage), and that version is in our record and has a name that passes the new minimum. An unreadable Google never raises it.
- Only the founder's yes in a session starts a forced update. The default is that older versions stay. That yes is recorded and acts in a later push: a deliberate exception to `/push`'s rule that a yes never comes from a file, because the founder asked for exactly this wait. It names one version.
- Lifting a forced update is never undone by the next push.
- The screen never covers a call: not while one rings in either direction, connects, runs, reconnects or ends, nor its Rejoin or end message.
- An app that reports no version is never blocked (P1738).
- A version name alone is never an app change (it must not make a release owed).
- Google's list of release states is asked at most once per `--check`, and once by `--prepare` only while a forced update waits (this widens P1925's rule; the quota is small, and a refused read only delays the raise).

## Solution

**1. A name per version.** The name is `1.` followed by the version code: version 4 is `1.4`, version 10 is `1.10` (compared number by number, so 1.10 is newer than 1.9). Versions 2 and 3 stay "1.0", older than all of them.
- `--prepare` sets the name together with the code, in the same commit. It also corrects the name when main holds a code raised by hand that is not uploaded yet, as main will once P1910's branch is merged. An unreadable Google does not stop the correction.
- `--upload` refuses a commit whose name does not belong to its code.
- The app-code comparison ignores the `versionName` line, as it ignores `versionCode`.

**2. One committed place for the minimum**, a small file the website is built from, instead of `VITE_STORE_APP_MIN_VERSION`. It holds the minimum, and the version a forced update waits for, if any. A test fails when the minimum is not `1` or the name of an uploaded version. The setting in Vercel goes away: nothing is set there today, and a value there could be raised without any check.

**3. `/push` asks.** The one question of step 7.5 (production, yes or not now) also says whether people on older versions can stay. Default and usual recommendation: yes. Forcing is recommended only for a security problem, or when calls or sign-in no longer work on the old version, with the reason said in plain words. The founder decides.
- "Force it" is recorded with `--force-update <version code>`, committed to main. It changes nothing for anyone yet. It refuses a code that was never uploaded, one built with another name (2 and 3), and one not above the current minimum. A newer one replaces an older waiting one and says so.
- `--force-update none` takes back what is not live yet: a waiting one, and a raise that no push has carried out.
- `--force-update off` lifts a live one: the minimum goes back to 1 and nothing waits, so the same push cannot raise it again.
- The founder can ask for a forced update at any other time too, for example when a security problem is found after the release; the same command records it.

**4. The minimum is raised later, by itself.** `--prepare` runs early in every `/push`. Before anything else, also when no app code changed: when a forced update waits, it asks Google. If the live version is the one waited for or a newer one, and the first invariant holds, it sets the minimum to the name of the version the founder named, clears the wait, and commits both; that travels in the same push, and `/push` says so in its report. Otherwise it changes nothing and says why. A failure here never stops the version-code step.

**5. `/day` shows it.** The "Android app release" check says "Forced update waiting" from the decision until the raised minimum is on the live `origin/main`, also when Google cannot be read. The decision is read from the main checkout, the live minimum from `origin/main`. If the minimum on `origin/main` is above the name of the version Google, freshly asked, calls live, it says that people are stuck.
- The words come first in the check's one line, before the release news, so a cut-off line still shows them.
- Both read as a problem (exit 1). When no release is owed, `/push` gets the state `force-waiting` or `stuck`: it reports the line, and for `stuck` proposes `--force-update off` and a push at once.

**6. The screen** stays hidden from the first ring, in either direction, until the call screen is closed, including a call accepted on the phone's own screen while the page still loads. It uses a signal of its own: the existing one also steers the chat list, answering and the website's update notice. It is also drawn below the call screens, so a call the page learns about late appears over it. It stays off `/live` and `/transcribe`, as the website's update notice does. A minimised call that drops keeps its end message and Rejoin. A chat under the screen is not being read: its messages stay unread and its notification stays (P1930). In an app that is too old, a chat therefore counts as read only during a call. Its text:
- "Update the app" / "This version no longer works with ClarityPledge. Update it to continue. You won't lose anything." / button "Update in Google Play" (founder, 2026-12-26).

**Not covered by the founder's words, decided here:** a public file says which version is required, never why. If the reason is a security problem, the reason stays out of the commit too.

## Risks / Non-Goals

| Risk | Label | Note |
|---|---|---|
| Google says published, but a phone's Play Store does not offer it yet | ACCEPT | Nothing Google tells us shows when each phone is offered it. The person can type the address in a browser meanwhile (tapped links open the app) |
| The minimum is edited by hand, past the check | MITIGATE | `/day` compares it with Google's live version |
| A page already open keeps the old minimum | ACCEPT | It applies at the next page load |
| The founder says force, then nobody pushes | MITIGATE | `/day` keeps showing it |
| The push after a raise fails, and Google withdraws the version before the next one | MITIGATE | `--prepare` asks Google again while the raise is not on origin/main, and puts the wait back |
| A lifted forced update is never pushed | MITIGATE | `/day` says people are still asked to update |
| A fully released version is halted by hand in Play Console after the minimum is live | ACCEPT | Known limitation: `--check` does not read the rollout percentage, which would cost four more requests every time. Whoever halts it runs `--force-update off` |
| A second forced version replaces the first, which then never applies alone | ACCEPT | The newer one covers it; the command says what it replaced |

**Non-Goals**
- Do NOT build a soft "update available" notice; it is filed in the task inbox for when the app has more users.
- Do NOT use Google's in-app update dialog.
- Do NOT force versions 2 and 3 off as part of this work.
- Do NOT change the website's own new-version prompt (P1416).

## Cost Budget

Google Play Developer API (registry row in [metered-services.md](../docs/technical/metered-services.md)). It costs no money. All calls come from a command somebody runs, never from a user's phone, a timer or a retry.

| Measure | Per user | Per hour | Per script run |
|---|---|---|---|
| Listing releases (own, unpublished limit) | 0 | 0 on its own | `--prepare`: 1 while a force waits or is not pushed yet, else 0. `--check`: 1, as before |
| Other publishing calls | 0 | 0 on its own | `--prepare`: 1 draft + 2 reads + 1 delete = 4 for the raise, and 4 more when the version step asks: 8. `--check`: up to 4, as before |
| Egress, log lines | 0 | 0 | a few kB of JSON; none of our own logs |

1. **Fits today?** Yes against the published limit: one `/push` is at most 1 + 8 + 1 + 4 = 14 calls, the limit is 3,000 a minute. For listing, `2 x pushes + 1 x /day runs` a month, and the first term is 1 instead of 2 unless a force waits. Google publishes no figure for it, so a refusal is planned for: the raise waits for the next push, and nothing is retried.
2. **Fits at 10x?** The same: 140 calls a minute against 3,000. Listing degrades to waiting longer, never to a wrong raise.
3. **Upgrade:** none needed; Google raises limits on request, free.

## Alternatives Considered

- **Keep the setting in Vercel.** Rejected: raising it is a click nothing can check, and `/day` cannot read it.
- **Compare version codes instead of names.** Rejected: installed apps report only the name, so it needs an app change first and gains nothing.
- **Raise the minimum in the same moment as the yes.** Rejected: Google's review takes hours to days, and people would be stuck for all of it.

## Rollback Strategy

`--force-update off`, then push the website. Everything else is scripts and skill text; revert the commits.

## Done-When

- [x] An app change prepared by the script gets code and name together (4 and 1.4), in one commit; a code raised by hand gets its name corrected; an upload with the wrong name is refused (release suite part c, 94 of 94 passed on 2026-12-26)
- [x] With an app equal to the live one and Google readable, changing only the version name reads as "nothing owed" in `/push` and `/day` (release suite part c)
- [x] The minimum is not raised while the live version is older than the one waited for, whatever state that one is in, is published to a percentage only, is unrecorded or has too old a name, or while Google cannot be read; it is raised once none of these holds, also when no app code changed (release suite part c)
- [x] Recording a forced update is refused for versions 2 and 3 and for one never uploaded; `none` takes back a waiting one and an unpushed raise; after `off`, the next `--prepare` raises nothing (release suite part c)
- [x] `/day` says "Forced update waiting" from the decision until the raised minimum is on the live main, also with Google unreadable, and stops then; a minimum above the live version reads as people being stuck (release suite part c, run through the real `/day` block)
- [x] Each new rule of the release script was seen to fail its test when removed (`scripts/test-p1925-android-release.sh --mutants`), and each rule of the screen likewise in its own test (65 of 65 rules caught, 9 of 9 screen rules caught, 2026-12-25)
- [x] The founder saw and approved the `/push` and `/day` changes before they were applied
- [x] On a real phone, test app on the test site with the minimum raised there: a build named 1.0 gets the screen and its button opens Google Play; a build named 1.4 does not get it (Galaxy S22 Ultra, 2026-12-26: 1.0 got the approved screen and its button opened Google Play; 1.4 did not get it)
- [x] On a real phone, the old test build, started from closed by a ring: the call can be answered and runs without the screen, which comes back after it; the same for an outgoing call (S22 Ultra, 2026-12-26, phone unlocked: answered from the ring banner with the app closed, no screen from Answer to the running call (log and screen recording), back within a second of End; an outgoing call the same, started from the page's code because the screen covers the button; the closed-app answer repeated the same evening on code that includes P1921, with the same result; not tested from a locked phone)
- [x] The founder approved the screen's text, and the draft mark is gone from the code
- [x] The P1910 session was told that version 4 may be built (told; it closed before P1928 landed and wrote that it needs no further message)

## Related

- [P1738](done/2026-06-10/p1738_android_app_with_ringing_calls.md): the screen and the version report (Solution 7)
- [P1925](done/2026-06-10/p1925_android_release_cannot_be_forgotten.md): the release script this extends
- [P1910](done/2026-06-10/p1910_android_floating_call_window.md): the next app version

## Not yet seen on a phone

The phone check of 2026-12-26 came before the last review fixes: a chat under the update screen stays unread, a minimised call that drops keeps Rejoin, and the screen stays away while a group call is being joined. These have tests only. None of it can show while the minimum is `1`. Repeat the phone check before the first forced update is recorded.
