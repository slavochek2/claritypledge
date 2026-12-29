---
status: all-done
type: bug
rank: 33
severity: medium
workstream: live
date_reported: '2026-10-13'
created_date: '2026-10-13'
drafted_by: opus
exec_model: opus
exec_effort: high
tags: [live, mic-permission, recording, consent]
disclosure: public
pipeline_ran: [create-bug, reproduce, fix]
completed_at: 2026-12-29
---

# P1477: Reloading a recorded /live session skips the mic gate, because the page forgets the session's recording setting

## Summary

A participant who reloads `/live` in a **recorded** session goes straight back to the live view with
no mic check. The page's `isPrivate` flag is never restored from the session, and it defaults to
private, so the gate treats every reloaded session as private.

## Root Cause

In `src/app/pages/clarity-live-page.tsx`:

- `:484` `const [isPrivate, setIsPrivate] = useState(() => searchParams.get('insights') !== 'on');`.
  This is local UI state that defaults to `true` (private), per P1307 D12 (consent must be an explicit
  opt-in).
- `isPrivate` is only ever written by the pre-creation toggle (`:4282`) and the reset to `true` on exit
  (`:3514`). Verified by `grep -n "setIsPrivate("` on 2026-10-13. **No session-restore path writes it**
  from the session's stored `isPrivate` (`api.ts:955` maps `is_private` onto `session.isPrivate`).
- `gateMicAndGoLive` (`:3896`) returns early with `setView('live')` when `isPrivate` is true
  (`:3901`, P160 Gate D). After a reload, `isPrivate` is `true` unless the reloaded URL happens to carry
  `?insights=on`, so the mic is never requested.

There are several restore paths that call `setSession(…)` and then `setPendingLiveTransition(true)`,
which runs `gateMicAndGoLive`: the reload restore at `:1018-1032`, the rejoin handler at `:3287-3320`,
and others at `:1392`, `:3464`. All of them inherit the stale flag.

**Unverified consequence:** the recording-start effect (`:910-936`) requires
`micStatus === 'granted'` and `!session.isPrivate`. With the gate skipped, `micStatus` may stay
`'unknown'`. If so, a recorded session silently **stops recording** after any participant reloads.
The P511 comment at `:3313` says `gateMicAndGoLive` is what re-acquires the stream after a reload.
Not measured.

## Invariants

- **Consent stays opt-in.** A session whose stored `isPrivate` is `true` must never start recording,
  and the pre-creation default stays private (P1307 D12). The fix may only ever make the gate run
  **more**, never make a private session record.
- **Once a session exists, its stored `isPrivate` is the source of truth** for the mic gate and the
  recording effect. The local toggle state is meaningful only before the session is created ("locked
  after session created", `:478`).
- **The recording effect's own Gate C (`!session.isPrivate`) stays.** It is the second, independent
  check and must not be removed in favour of the restored flag.

## Reproduction Steps

1. As the creator, start a `/live` session with recording on (`?insights=on` or the toggle), and let a
   joiner join, so both are in the live view.
2. On the joiner's tab, deny microphone access in the browser (or use the switchable `getUserMedia`
   mock from `e2e/p1344-live-mic-cancel.spec.ts`, `installSwitchableMic`).
3. Reload the joiner's tab.
4. Observe: the joiner lands back in the live view with no mic dialog.

**Reproduction rate:** 100%. Measured 2026-09-22 while writing P1344's E2E: a joiner reload with
getUserMedia denied went back to the live view, with no dialog.

## Expected Behavior

After a reload of a recorded session, the mic gate runs exactly as on first entry: mic granted means
straight to live (and recording resumes); mic denied means the mic dialog is shown. A private
session's reload is unchanged (no mic check).

## Actual Behavior

The gate is skipped on every reload unless the URL carries `?insights=on`.

## Affected Files

- `src/app/pages/clarity-live-page.tsx`: `isPrivate` state (`:484`), `gateMicAndGoLive` (`:3896-3922`),
  and the restore paths listed above.
- `e2e/p1344-live-mic-cancel.spec.ts`: has the `installSwitchableMic` helper to reuse.

## Severity

**Medium.** The mic consent check is bypassed on reload, and recording probably stops for the rest
of a session whose participants opted in. It does not cause unconsented recording: the failure is
toward recording less, not more.

## Fix Approach

Make the gate read the session's stored setting once a session exists. For example, compute the
effective flag as `session ? session.isPrivate : isPrivate` inside `gateMicAndGoLive` (and anywhere
else that gates on `isPrivate` after creation). The alternative is to `setIsPrivate(session.isPrivate)`
on every restore path. Prefer the single derivation point: the restore-path approach needs one edit
per path, and one missed path is this bug again. Check the creator-side `:974` mic pre-request effect
with the same lens.

## Acceptance Criteria

- [x] E2E (new, e.g. `e2e/p1477-live-reload-mic-gate.spec.ts`): in a **recorded** session, a joiner
      whose mic is denied reloads and sees the mic dialog, not the live view. This test was seen to
      fail on main before the fix.
- [x] Same E2E: in a **private** session, a joiner reload goes straight back to live with no mic
      request (a regression guard on consent opt-in).
- [x] Same E2E: in a recorded session, a joiner whose mic is granted reloads and lands in the live
      view.
- [x] The recording-resume question is answered with evidence in the fix notes: after a granted-mic
      reload in a recorded session, does recording restart? (Observable via the dev-recording flag
      `?dev-recording=1` and the chunk upload or the recording indicator.) If it does not, that is
      filed as its own follow-up, not fixed here. (Before the fix it never restarted; now it does, see Evidence.)
- [x] `e2e/p1344-live-mic-cancel.spec.ts` and `e2e/live-meeting-mic-permission.spec.ts` still pass.
- [x] No console errors during the reload flow.
- [x] After a refusal and a reload, Try Again brings a host and a guest back into the live view (added in review).
- [x] Joining a private session by typing its code never asks for the microphone (added in review).

## Non-Goals

- Do NOT change the consent default, the toggle UI, or the `?insights=` URL contract.
- Do NOT change recording, chunk upload, or transcription logic. If recording does not resume, record
  that and file it separately.
- Do NOT refactor the restore paths beyond what the fix needs.

## Related

- P160: private session mode (Gate C / Gate D). P1307 D12: consent default off.
- P1344: the mic-cancel E2E where this was found. P511: session restore and rejoin.
- B48: the mic gate before the live view.

Promoted from the task inbox, 2026-10-13.

## Fix (2026-12-30)

`usePrivateSetting` (`pages/live/live-recording.ts`) gives the page one derived value: `isPrivate` is the session's stored setting once a session exists, and the switch's choice before that. The gate, the waiting host's microphone request and the waiting-room badge all read it, so no restore path needs its own edit.

Found on the way, same cause: a host who reloaded the waiting room of a **recorded** session was told "Private session. AI insights disabled". It now says "Session transcribed for AI insights".

The review showed that putting the gate back was not enough: on the old code nobody met the dialog after a reload, so what follows it had never worked. Fixed with it:

- **Try Again brings the person back.** After a reload it closed the dialog and left most people outside: a host in the lobby or on an endless "Joining", a guest who had typed the code in the lobby. It now goes to the live view whenever somebody else is in the session, and to the waiting room if the guest left in the meantime. Rejoin had the same dead end for a guest whose seat had been cleared; they go in now.
- **No lobby or join form behind the question.** While the microphone is asked for, the page loader shows; after a refusal, the dialog. A host used to see "Your session is still running" instead of the dialog.
- **Asked once.** The gate restarted itself while it was asking, and a signed-in guest also joined a second time.
- **A finished session does not ask.** A host who reloaded after the guest had left was asked for the microphone, then told the partner had left. A reload into an ended session, and a host opening its link, now show the ended screen at once. A guest who no longer has the seat is no longer tied to the old session, which would have locked the lobby's recording switch. Nor do the rounds and the role of a finished session carry over into the lobby.
- **A typed code of a private session does not ask.** The session's setting was looked up only for links, so a guest who typed the code was asked for the microphone, and kept out if they refused. The join now reads the setting itself, which also covers a link join faster than the lookup.
- **The recording switch goes back to private after each session.** After a recorded session, Start new showed the lobby with recording already on (also on the old code; P1307 D12 wants an opt-in for each session).
- **The letter's "Start a clarity session" starts with recording off.** It was on by default, against the founder's decision of 2026-09-15 ("Recording starts OFF everywhere", P1307). The author was not recorded only because of this bug; the listener was. Practice rooms (hidden today) now create the private session their link promises.

**Consequence to know:** Cancel in the dialog after a reload leaves the session. For a host that ends it for both; for a guest the host sees them leave. Same as leaving with End Session, without a further question. [FOUNDER DECISION: should Cancel ask first here?]

## Evidence

- `e2e/p1477-live-reload-mic-gate.spec.ts`, two real people: on the old code 3 of 5 failed (no dialog, recording not restarted, wrong badge) and the 2 private cases passed. All 5 pass with the fix. Four more came from the review: Try Again for a host and for a guest, the typed code of a private session, and a session that ended while the page was away (the ended screen, no question, and the session banner gone).
- Recording after a reload (the open question): on the old code the recorder never started again. With the fix it does. Measured with `?dev-recording=1` and a recorder that counts its starts.
- `e2e/p1477-live-reload-mic-gate.spec.ts`, `live-meeting-mic-permission` and `p1344-live-mic-cancel` together: 26 of 26, each test twice, no retries.
- Broken on purpose, the new tests fail: without the gate's lock the microphone is asked for 3 times instead of once; without the lookup at the join, the typed code asks for the microphone; without the step after Try Again, the host stays out.
- Earlier repeats of the first 5: 25 of 25 without retries. Earlier runs of the two-person tests timed out now and then; the trace showed the shared join helper clicking the guest form, which shows for a moment before the sign-in is restored. The app joined by itself; the test no longer uses that helper.
- `e2e/live-meeting-mic-permission.spec.ts` did **not** pass on main: 2 of its 3 tests failed there. Since P1307 a session is private unless the host opts in, and a private one never asks for the microphone, so the tests had no gate to test; one also never denied the microphone. They now start a recorded session and deny it. Proof that they still bind: with the joiner's gate switched off in the page, the same 2 fail; restored, all pass.
- `e2e/p1344-live-mic-cancel.spec.ts` passes. Unit tests that load the page or its rules: 620 of 620, 1 skipped. New: `p1477-private-setting.test.ts`, `p1477-live-view-rules.test.ts`, `p1477-restore-live-session.test.ts`, and two cases in `p735-start-clarity-session-button.test.tsx`.
