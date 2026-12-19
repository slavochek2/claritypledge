---
status: qa
type: task
rank: 435
workstream: infrastructure
created_date: '2026-12-18'
tags: [calls, livekit, testing, infrastructure]
disclosure: public
delivery_stage: ship
pipeline_ran: [create-spec, dev, ship]
drafted_by: opus
exec_model: opus
exec_effort: high
driver: anomaly
spec_review_hash: e60a0e94fac91898334517e9b5a618a29752516911c96d7a8c9247dc2499bb9f
spec_review_vendors: [codex, gemini, openrouter]
---

# P1882: Test calls run on our own LiveKit server

## Problem

**Situation:** Calls run on LiveKit Cloud's free plan: 5,000 participant-minutes a month, a hard cap, shared by every free project of one LiveKit user. Our test project and our prod project both belong to one user, so they share one allowance. (P1688 recorded a separate live account; the dashboard on 2026-12-18 shows both projects under one user.)

**Complication:** Most of the allowance goes to our own testing, not to real calls (figures kept private: `.private/docs/usage/livekit-2026-12-18.md`). When it runs out, new calls fail for real users. The app's own monthly stop cannot prevent that: each database counts only its own minutes, so test and prod together can pass the cap while both stops read "fine". The daily LiveKit check gives no all-clear either: with two free projects its instructions record `not-run`.

**Question:** How do we keep every call test and stop spending real users' minutes on them?

> Founder, 2026-12-18: "cutting test is a problem of quality because that means something might break again"

> Founder, 2026-12-18: "I think LiveKit is open source, right? So we can spin up our own server locally or in cloud like we do with Superbase and all. What makes most sense? What is KISS?"

> Founder, 2026-12-18: "we also need in slash day something to check the health of LiveKit and if needed to apply updates and so on. I guess we do the same for Superbase."

## Appetite

Blast radius: normal. It changes the shared TEST server that every session uses; prod's code, keys and database are not touched. Reversibility: high. Three settings point TEST back at LiveKit Cloud. Decision density: low. The founder chose the direction on 2026-12-18.

## Decisions already made (founder, 2026-12-18)

- **D1.** No tests are cut. They move to our own server.
- **D2.** Prod stays on LiveKit Cloud's free plan. The paid plan is postponed.
- **D3.** Our own server is the default for all test calls. LiveKit Cloud is the exception, for one short check before a change to calls is released (the rule hosted TEST Supabase already follows).
- **D4.** LiveKit's health and updates are checked the way self-hosted Supabase's are, and surface in `/day`.

## Invariants

- **Prod is never touched.** No prod key, setting, function or row changes in this spec.
- **No LiveKit Cloud key is used by the self-hosted server, and no self-hosted key by LiveKit Cloud.** The self-hosted server gets its own new key pair.
- **The database keeps priority on the machine.** LiveKit's container has a CPU and a memory limit, so a busy call cannot starve TEST's database.
- **No silent fallback.** If the self-hosted server is down, test calls fail. They never move to LiveKit Cloud by themselves.

## Solution

### 1. The server: one more container on the existing TEST machine

Run LiveKit's open-source server on the machine that already runs self-hosted TEST Supabase (P1557). No new machine: measured on 2026-12-18 it has ample free CPU and memory (readings in the private note).

- **Container:** in the same compose override as the other additions, pinned to an exact version and digest (v1.14.1 was the latest stable on 2026-12-18; v1.14.0 was a security release), with CPU and memory limits. One node needs no Redis. It runs on Docker's bridge network with published ports, **not** on the host network: the machine blocks bridged containers from Google's metadata server (which holds the machine's own credentials), and host-network containers bypass that block.
- **Lanes:** the parallel TEST lanes compare themselves with the main setup and fail on anything unclassified (`lanectl.py`). The new container is listed there as "main only", so lanes neither start it nor fail on it.
- **Address:** its own hostname under the machine's existing wildcard-style address, with the certificate handled by the existing Caddy, which forwards the **whole** hostname: the browser's websocket and the server's room calls (`/twirp/...`) use the same address. LiveKit's docs do not describe a setup behind an existing Caddy (UNVERIFIED until step 2's trial).
- **Media ports:** one UDP port for all media (7882), one TCP fallback port (7881) and the built-in relay on UDP 3478. One new firewall rule opens exactly these three for this machine's tag. The signalling port (7880) is published to the machine itself only. The machine sits behind Google's address translation, so the server must be told its public address, or browsers are sent a private one.
- **Relay over TLS (port 443) is not offered**, because Caddy holds 443.

### 2. Trial before the switch

A small test helper gives two real browsers a pass for a chosen engine: it answers the page's `call-pass` request itself, with a pass signed by that engine's test key. The app's own call code then runs unchanged against that engine, and nothing on shared TEST changes.

The helper's room name does not start with the prefix our sweep owns, because the sweep deletes rooms it does not know. The helper blocks service workers, fails if the real `call-pass` was reached, and checks which engine address the browser really connected to.

Use it first against the new server. Two gates, both before step 3:

1. **Media:** two people join, each hears the other (inbound audio energy grows, the P1688 measure), both cameras arrive, a forced-relay call works, both leave.
2. **Room calls:** all seven calls in `call-pass`'s `engine.ts` (create, list and delete a room; list, mute, restrict and remove a person) succeed against the new server, sent from TEST's own functions container.

The helper proves the engine, not our `call-pass` path. Step 3 proves that.

### 3. The switch

Hold every TEST slot so no other session starts a call, and let the sweep close the remaining rooms on LiveKit Cloud: after the switch it can no longer see them. Then change TEST's three LiveKit settings (address, key, secret) together and recreate the functions container, because a plain restart keeps the old values. Before releasing the slots, one real call must work and one sweep run must succeed and close its room. If either fails, go back.

The app needs no code change: it receives the engine's address inside the pass. Keep the LiveKit Cloud test values in the private credential store for step 4 and for undoing the switch.

Pages served with the production security headers only allow call connections to `*.livekit.cloud`. Local dev servers do not send those headers. The installed-app test site does, and its build script adds exactly one extra host today, so it must add the LiveKit address too. The production header list does not change.

Then run every real-call spec once against the new server, and compare with its last result on LiveKit Cloud. A failure that does not also occur on LiveKit Cloud is fixed, or listed here with its reason.

### 4. The one check that still uses LiveKit Cloud

The step 2 helper, pointed at LiveKit Cloud's **test** project: two people, join, hear each other, forced relay, leave, plus the same seven room calls. It runs only behind an explicit switch, without retries, refuses any engine address other than the LiveKit Cloud test project's, and deletes its room at the end even when it fails. Target: 3 minutes, so about 6 participant-minutes.

It is required before shipping a change to the call client code, `call-pass`'s engine code, or the `livekit-client` version. It does not cover our sweep's own rules; TEST covers those. That rule goes in the e2e testing guide beside the hosted TEST rule.

### 5. The monthly stop protects real users again

- **Prod's stop needs no code change.** After step 3 the only users of the shared allowance are prod and step 4's check. Prod's stop, at 4,500 of 5,000, then leaves 500 minutes for the check and for counting differences. Prod's counter is an estimate taken once a minute; the billed figure in the daily check is the authority.
- **The daily check reads every free project.** Step `cp.w2l` and `livekit-usage-parse.py` change: they read the Billing page of each free project in the switcher and add the figures up before comparing with the limit (the page shows each project's own figures, verified 2026-12-18: the two pages differ). It reports `ok` only if every project was read; a partial sum already over the line is still a `problem`. It already warns at 80%, which leaves 1,000 minutes: the reserve the founder asked for, enough for 12 people for an hour (720).
- **TEST has its own copy of the stop**, which would now block test calls at 4,500 minutes, or its data limit, for no reason. That would cut tests (D1). So the hourly check warns when either of TEST's counters passes 80%, `/day` shows it, and the warning names the command that resets TEST's counter. The limit itself stays the same in both databases, so tests still exercise the prod rule.

### 6. Health and updates, for LiveKit and Supabase alike

| | Supabase (exists) | LiveKit (this spec) |
|---|---|---|
| Is it healthy? | Hourly check; `/day` reads it (`cp.selfhosted`) and shows a problem | The same hourly check also covers LiveKit: container running (already counted, same compose project), its address answering, its certificate's days left, and the age of the last successful call sweep |
| Is TEST using it? | n/a | The machine's own reporter publishes which host the running functions container uses (host name only, no key); the check warns if it is LiveKit Cloud, and says `unknown` if the reading is missing |
| Are updates waiting? | Weekly report `upkeep.sh`, run by `/weekly`, which `/day` starts when it is overdue | One more line in the same report: pinned version against LiveKit's latest stable release, with a note to read the release text for security fixes |
| Who applies them? | An agent proposes, the founder approves, then it is rehearsed on a disk clone (P1790) | An agent proposes, the founder approves. LiveKit keeps no data, so no clone: pin the new version, restart, run step 2's trial, and go back to the previous version if it fails |

Supabase's checks need no change. Nothing updates itself automatically.

## Risks / Non-Goals

| Risk | Label | Note |
|---|---|---|
| A fault appears only on LiveKit Cloud and our server hides it | MITIGATE | Step 4's check before every call release |
| The two servers run different versions | ACCEPT | LiveKit Cloud does not publish its version; step 4 covers the difference |
| TEST's counters reach the stop and block tests | MITIGATE | Hourly warning at 80% with the reset command |
| Calls slow the shared TEST database | MITIGATE | Container limits; Done-When measures the machine during the heaviest call specs |
| Restarting Caddy or the stack interrupts other sessions' tests | MITIGATE | Reload Caddy instead of restarting it; add the container without recreating the others; hold every e2e slot during the switch |
| Media ports are open to the internet | ACCEPT | A pass signed with the server's own key is needed to join; test data only; no database port opens |
| A network that blocks UDP and port 7881 cannot join test calls | ACCEPT | Test only. Real users stay on LiveKit Cloud, which offers relay over TLS |
| Our tests run from far away, so timings differ from LiveKit Cloud's nearest entry point | MITIGATE | Step 3 compares every spec; a timing limit is changed only with a reason written down |
| A 12-person call is cut when prod's counter reaches 4,500 mid-call | ACCEPT | The 80% warning comes first; after the switch prod alone is far below it |
| Parallel TEST lanes have no calls | ACCEPT | Already so today: lanes drop the LiveKit settings (P1790) |

**Non-Goals**
- Do NOT move prod calls to our own server, and do NOT buy the paid plan.
- Do NOT delete, skip or shorten any call test.
- Do NOT change any call limit, in either database.
- Do NOT add a counter shared between the two databases.
- Do NOT create a second LiveKit Cloud account.
- Do NOT enlarge or add a machine. If the measurement fails, stop and ask.

## Alternatives Considered

- **LiveKit on the Mac.** Rejected: TEST's `call-pass` function and its one-minute sweep run in the cloud and must reach the engine to admit and remove people.
- **A separate small machine.** Not needed at today's load. It is the next step if Done-When's load measurement fails.
- **A second free LiveKit Cloud account.** Rejected: LiveKit's terms forbid circumventing plan limits and do not say whether a second account counts.
- **The paid plan.** Postponed by the founder (D2).
- **Fewer test runs.** Rejected by the founder (D1). Of the 166 runs that could be traced in December, 5 repeated a passed run with nothing changed.

## Rollback Strategy

Put TEST's three LiveKit settings back to the LiveKit Cloud test project, with step 3's procedure in reverse (hold the slots, let the sweep close rooms, recreate the functions container, prove one call). To remove the server: stop the container, remove its Caddy block and delete the firewall rule. No data is stored, so nothing is lost.

## Cost Budget

Per `docs/technical/metered-services.md`.

| Measure | Per user | Per hour | Per test run |
|---|---|---|---|
| LiveKit Cloud participant-minutes, test calls | 0 | 0 | 0 after the switch |
| LiveKit Cloud participant-minutes, release check | n/a | n/a | at most 2 people x 3 min = 6 |
| TEST machine egress (list price: Compute Engine registry row) | up to 5.6 MB per received stream-minute (P1750) | 2 people, cameras on: 2 x 60 x 5.6 = 672 MB | 2 people x 5 min x 5.6 = 56 MB |
| New machine, disk or address | 0 | 0 | 0 |
| Hourly health check | 1 more HTTPS request per run | at most 1 | 0 |

**Monthly:** 5,000 test participant-minutes x 5.6 MB = 28 GB, if every one had a camera on. At the registry's list price this is a small amount with no new fixed cost (figure in `.private/docs/usage/livekit-2026-12-18.md`).
**Verdict today:** covered by the existing machine. **At 10x:** 280 GB of traffic, and the machine's load is measured again first.

## Pre-deploy Checklist

TEST only. Nothing is set on prod.

- [x] New LiveKit key pair created on the TEST machine and recorded in the private credential registry (agent)
- [x] LiveKit Cloud test project's three values saved for the release check and for rollback (agent)
- [x] Firewall rule for UDP 7882, UDP 3478 and TCP 7881, limited to the TEST machine's tag (agent)
- [x] The installed-app test site's build allows the LiveKit address (agent)
- [x] TEST's three LiveKit settings changed together and the functions container recreated (agent)

## Done-When

- [x] Trial: two browsers on the new server join, hear each other, see each other, work with forced relay, and leave; all seven room calls succeed from TEST's functions container; output pasted
      Evidence: `npm run test:e2e:engine`, 2026-12-18, 2 passed, functions trusted. Direct call: each side received about 150 sound packets and 60 video frames in the window; forced relay the same (path `relay`). Room calls from the functions container: CreateRoom, ListRooms, ListParticipants, UpdateParticipant, MutePublishedTrack, RemoveParticipant, DeleteRoom, all ok in 6 to 30 ms; 0 rooms left. 0.5 participant-minutes.
- [x] From inside the LiveKit container, Google's metadata server does not answer
      Evidence: 2026-12-18: the request from `cp-test-livekit` timed out. Controls: the same request from the host answered, and the container reached its own server.
- [x] A parallel TEST lane still provisions and passes its own check with the new container present
      Evidence: 2026-12-18: lane1 provisioned with `cp-test-livekit` running; `lane1: parity with the main lane: pass`; released. `scripts/test-p1724-lane-parity.py`: 135 passed.
- [x] TEST hands out the new server's address, shown by one real pass request, and a scheduled sweep closes that call's room
      Evidence: `switch-self` run, 2026-12-18: the pass named our host, both people heard each other, the scheduled sweep deleted an unowned room after 47 s and ended the call as empty with its room gone. The same proof failed, as it must, while TEST was still on LiveKit Cloud.
- [x] Every real-call spec has been run against the new server, with its result beside its last LiveKit Cloud result; each difference is fixed or explained here
      Evidence: the table "Real-call specs: our server beside LiveKit Cloud" below. 27 of 28 pass; p1847 fails one case the same way on both engines (note 2). The phone spec is a 29th, run in part for the Android box. The edited tests were shown to fail when the app is broken: without the playback of the other person's sound, "the other person's sound arrives" fails; with an extra error line while offline, the error check fails.
- [x] LiveKit Cloud's test project shows no new rooms (its Sessions page keeps closed rooms) and no added minutes (its Billing page) after the full set of real-call specs has run, other than the release check's
      Evidence: 2026-12-18, read in the dashboard at 23:52. After the switch at 17:06 the Sessions page shows only the rollback rehearsal (3 rooms), the release checks (4) and four empty rooms made to measure the room list's delay. None of the call specs run on our server made a room there. Billing: the added minutes match the runs before the switch, the rehearsal and the release checks (figures private).
- [x] A person joins a TEST call from a real Android phone and is heard
      Evidence: 2026-12-19, a Samsung S22 Ultra (Android 16, Chrome 159) on USB, `p1688-android` "Order 2: call first", 1 passed, functions trusted. Three calls of three minutes with TEST on our server. The Mac spoke a script aloud, the phone's microphone heard it, and the other person's received sound grew at every sample in all three calls. The transcript from the phone held 111 of 111 script words each time. Run from a copy of the spec with another debugging port, because the Mac's own Chrome uses 9222. Not run: "Order 1", the call-on/call-off comparison and the two-networks check, which this box does not ask for.
- [x] During the heaviest call specs run at once, as many as the three TEST slots allow, the machine stays under 70% CPU and the median time of one fixed read-only database query stays within 20% of its median under the same load against LiveKit Cloud, recorded before the switch
      Evidence: 2026-12-18, three `p1688-calls` runs at once (six cases each), the fixed query read every few seconds. On LiveKit Cloud before the switch: CPU median 33%, max 66%, query median 38.8 ms (44 samples). On our server: CPU median 28%, max 65%, query median 32.3 ms (46 samples), so 17% faster, not slower. LiveKit itself used at most 34% of one core. On both engines the same sixth case failed, a test that had fallen behind the app (fixed on this branch). The CPU-heavy recording checks (`p1799-machine-checks`) are marked to run alone, so they cannot add to this peak; alone they reach a median of 14% and a max of 51% (197 samples).
- [x] The release check passes against LiveKit Cloud, fails when given a wrong key, and refuses the prod project's address
      Evidence: 2026-12-18. Right key: 2 passed, a direct call and a forced-relay call with sound and picture both ways, all seven room calls ok, no room left, functions trusted. Wrong key: 1 failed, call status "failed". Another project's address: refused before anything started, exit 1 (a stand-in host; every host but the TEST project's is refused, also in `src/tests/p1882-engine.test.ts`). The first right-key run failed: LiveKit Cloud lists a new room about 3.5 s late (4 of 4 measured; our server under 0.05 s). The check now waits up to 15 s for the list.
- [x] The hourly check reports a problem when the LiveKit container is stopped, when TEST's address points to LiveKit Cloud, and when a TEST counter is over 80%; `/day` shows it
      Evidence: seen on the real machine, 2026-12-18, with TEST on LiveKit Cloud and the container stopped: `calls-server: warn: ... answered HTTP 502`, `services: warn: not running or unhealthy: livekit`, `calls-engine: warn: TEST calls use LiveKit Cloud`. After the start the first two returned to ok; after the switch back TEST is on our server. The counter line reads the real counters (63% and 11%, ok); its warning at 80% with the reset command, and `/day` reading the hourly check, are covered by `scripts/test-p1584-selfhosted.sh` (85 passed), not by filling the real counter.
- [x] The weekly report names an available update when the pinned version is set one release back, and reports `unknown` when the release list cannot be read
      Evidence: a real run of `upkeep.sh` on 2026-12-18 reads the pinned version and LiveKit's latest release (`livekit: ok: pinned 1.14.1 is the latest stable release`). `scripts/test-p1584-selfhosted.sh` (85 passed) runs the same script with the pin at 1.14.0 (warns and names 1.14.1) and with an unreadable release list (`unknown`).
- [x] `cp.livekit` reports the sum of both projects, and does not report `ok` when one project's page cannot be read
      Evidence: on main since 871ff1d85: both projects' Billing pages were read and summed on 2026-12-18 (figures private); the parser's tests, 155 passed, include a missing project page, which is never `ok`.
- [x] Rollback rehearsed once: TEST pointed back to LiveKit Cloud, one call made, and returned
      Evidence: 2026-12-18, `livekit-switch.mjs cloud`, then `self`, each with `test:e2e:switch-proof` inside the hold: a real pass, both people hearing each other, and the sweep closing both rooms, on LiveKit Cloud and again on our server. Both exit 0.
- [x] The registry row in `metered-services.md`, the e2e testing guide and the private server recipe describe the new setup
      Evidence: `metered-services.md` (two rows), `e2e-testing-guide.md`, and step 13 of the private server recipe (committed in the private repo).

## Real-call specs: our server beside LiveKit Cloud

Whole spec files, no retries, 2026-12-18. "Last on LiveKit Cloud" is the last run found in the work logs before the switch.

| Spec | On our server | Last on LiveKit Cloud |
|---|---|---|
| p1688-calls | 19 passed | same day: the load run's cases, 5 passed, 1 failed (note 1) |
| p1688-call-pass | 11 passed | 25 Nov: 6 passed, 1 failed (note 1) |
| p1711-chat-calls | 18 passed | 18 Dec: 18 passed |
| p1711-room-calls | 18 passed | 10 Dec: 12 passed, 1 failed (note 1) |
| p1725-listening-game | 5 passed | 16 Dec: ran in a mixed batch that had failures |
| p1750-calls-go-live | 5 passed | 3 Dec: 5 passed |
| p1767-listening-polish | 100 passed | 18 Dec: ran in a mixed batch that had failures |
| p1776-listening-chat-calls | 32 passed | 18 Dec: 31 passed, 1 passed on retry |
| p1777-call-devices-people-left | 5 passed | 18 Dec: 5 passed |
| p1777-lobby-mic | 2 passed | 16 Dec: ran in a mixed batch that had failures |
| p1778-uat1-round | 3 passed | 8 Dec: 3 passed |
| p1796-floating-call-window | 9 passed | 18 Dec: passed |
| p1798-calibration-visual | 4 passed | not found |
| p1799-machine-checks | 10 passed | 16 Dec: run in parts |
| p1799-studio-recording | 3 passed | 18 Dec: 1 passed (one case) |
| p1805-call-rate-limits | 6 passed | not found |
| p1805-call-too-many | 1 passed | 14 Dec: 1 passed |
| p1809-meeting-guest | 9 passed | 18 Dec: passed |
| p1822-call-prompts | 6 passed | 18 Dec: 6 passed |
| p1825-meeting-admission | 7 passed | 18 Dec: 7 passed |
| p1825-meeting-alone | 3 passed | 11 Dec: 3 passed |
| p1843-round-point-readable | 16 passed | 18 Dec: passed |
| p1846-clarify-in-call | 6 passed | 18 Dec: passed |
| p1847-hidden-window-call | 11 passed, 1 failed | 18 Dec: 11 passed, 1 failed, the same case (note 2) |
| p1849-app-turns-calls-on | 2 passed | 14 Dec: 2 passed |
| p1852-meeting-first | 3 passed | 16 Dec: passed |
| p1853-processing-row | 1 passed | 15 Dec: 1 passed |
| p1862-connection-bars | 2 passed | 18 Dec: 2 passed |
| p1688-android | "Order 2: call first" passed, 19 Dec (3 of 3 calls) | 23 Nov: ran in a mixed batch |

1. The tests had fallen behind the app; this branch updates them. The load run's case 12 failed the same way on both engines.
2. Not the engine: the same case failed the same way on LiveKit Cloud during the rollback rehearsal, with the same three reads. The test forbids all database reads from a hidden window, while rule 3 of `metered-services.md` has allowed these since 2026-12-14. Filed as INBOX-589; the founder decides.

Earlier runs on our server that did not pass: p1809 and p1825-meeting-admission timed out while the Mac was overloaded and passed on a calm Mac, with no change to either test. p1846 looked for a button name the app had changed; this branch updates it. p1798, p1805-call-too-many and p1825-meeting-alone had not started at all (no TEST slot, or a mistyped command).

## Open Questions

1. Answered: yes. Forced relay works with the built-in relay (Done-When, trial).
2. Answered: none of them. The peak is three `p1688-calls` runs at once; the recording checks run alone and stay lower (Done-When).

## Related

[P1557](done/2026-06-10/p1557_self_hosted_supabase_test_database.md) (the TEST server) · P1584 (its health checks) · P1790 (its upgrades) · P1688, P1711, P1750 (calls) · P1747 (the daily LiveKit check) · P1862 (call quality record)

**Prior rulings applied:** 2026-11-17 [product] P1688: LiveKit as a rented service, our own server kept as a costed option. 2026-12-01 [technical] P1747: usage is read from the Billing page. 2026-12-03 P1750: prod stays on the free plan. 2026-12-04 [technical] P1790: TEST upgrades are rehearsed on a clone.
