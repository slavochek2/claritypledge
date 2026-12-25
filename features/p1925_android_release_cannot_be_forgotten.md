---
status: qa
type: task
rank: 454
workstream: infrastructure
created_date: '2026-12-25'
tags: [android, google-play, push, day]
disclosure: public
delivery_stage: dev
pipeline_ran: [create-spec, dev]
drafted_by: opus
exec_model: opus
exec_effort: high
driver: anomaly
related: [p1738, p1732, p1913, p1910]
spec_review_hash: a784071bddd0d9d79a955de0db4f934ca35ec1da0630c68aa3eb0c8f516326e1
spec_review_vendors: [codex, gemini, openrouter]
---

# P1925: An Android app release cannot be forgotten

## Problem

**Situation:** The app is a shell around the live website, so website changes reach app users when `/push` ends. The app's own code (sign-in, links, ringing, notifications) reaches them only through a new Google Play version, built and sent by hand.
**Complication:** Nothing says when merged app code has not been released. The fix for Back after Google sign-in (P1913) was merged on 2026-12-25 while the Play Store app was still build 2, from 2026-12-11. It came up only because the founder asked for it.
**Question:** How does an owed app release show up by itself, and get done as part of the normal push?

> Founder, 2026-12-25: "make sure an app release can't be forgotten. [...] Record the commit of each Play release. /push compares android/app/ with that commit; if app code changed, it builds and uploads a new version and asks me once before production. /day shows "Android release owed" until Google has published it."

## Appetite

- **Blast radius:** high. It ends in a public release of the app, and it edits `/push`, which every change goes through.
- **Reversibility:** low for a release (Google Play never goes back a version; a bad one is replaced by a newer one), full for the scripts.
- **Decision density:** low. The one founder decision, how much access the tool gets, is made (Access, below).

## Invariants

- Nothing goes to production without the founder's yes in that session, given after seeing the list of app changes and whether that build was tried on a phone. A yes covers one version code, and what follows it is the promotion in Play Console, never a call by the tool.
- "Published" comes only from Google's own answer, never from our record of having sent it. If Google cannot be read, the result is never "ok".
- A bundle is built only from a clean checkout of a commit that is on `origin/main`, never from a working tree (ruling 2026-11-26, P1732).
- A bundle that could not ring is never uploaded: the generated app files and the production Firebase app id of `com.claritypledge.app` must be found inside the finished bundle, not only on disk. That it really rings is what internal testing on a phone is for.
- The tool never cancels a review in progress. Google's default does, so every commit to Google asks for `ERROR_IF_IN_REVIEW`.
- A failed or skipped app release never blocks, undoes or changes the result of the website push.
- No unattended job holds access to Google Play (ruling 2026-11-26, P1732). No key file for Google's API is stored. (The upload signing key stays where it is: a private file whose password is in the keychain.)

## Solution

**1. A record.** `android/play-releases.json` holds one entry per version uploaded to Google Play: version code and the commit it was built from. It says nothing about review or publication; Google does. An entry is written before the upload as `pending` in the shared git folder, and committed through `commit-to-main` once Google has accepted the bundle. If that commit fails, the next run finds the pending entry, asks Google whether it holds that version, and finishes or drops it. Readers use the main checkout's committed record. Every command settles a pending entry first. A version live on production that the record lacks reads as "unproven" and is named; older versions that are not live (build 1) are ignored. The record starts with build 2 (`0fe92d5ef`) and build 3 (`0af6e790b`), once Google holds build 3.

**2. One definition of "app code".** An explicit list, compared by content between two commits:
- `android/app/`, without: the README, `.gitignore` files, `.npmrc`, the unit tests, the Gradle wrapper, and `package-lock.json`. The lock file is out because the one package that ships, `@capacitor/android`, is pinned to an exact version in `package.json`, which is in. (On 2026-12-14 the lock file changed for a build tool only.)
- In `app/build.gradle`: comments, the `versionCode` line and the test app's own block are ignored.
- From `src/lib/app-link-rules.json`, which the build reads from outside `android/app/`: only the four lists under `handBack` that the build reads (`paths`, `prefixes`, `fileExtensions`, `withParam`), not its comment.
- A new outside input can only be added by editing a Gradle file, which is itself on the list, so it cannot slip by unseen.

**3. One script**, `scripts/android-release.sh`:
- `--check` (read-only). Asks Google for the releases on production and internal testing. The live version is the highest version code Google reports as `PUBLISHED` on production. If its app code equals the live `origin/main`: exit `0`. If not: exit `1`, "Android release owed", with where it stands, read for the newest uploaded version whose app code matches `origin/main`: not built, in internal testing and waiting for the founder, in review, approved but not published, or refused by Google. Anything it cannot place is exit `2`, unproven. The last live version Google named is kept locally. When Google cannot be read, its app code is compared with the current `origin/main`: different is still "owed", equal is "unproven", never "ok".
- `--prepare`. Compares `HEAD` with the newest uploaded version, not the live one. If app code differs and the version code is already used, raises the code and commits that one line. Otherwise does nothing. `--prepare --again` raises it for unchanged app code, for the case that Google refused a build and a fresh one is needed.
- `--upload --sha <sha>`. Refuses a version code that is already used, naming `--prepare`. Checks out that commit cleanly, links the installed build packages after checking them against the lock file (never installs), copies the Firebase settings, generates the app files, runs the app's unit tests, builds, signs, checks the finished bundle, uploads it to internal testing.

**4. `/push`:** `--prepare` runs after `/push` has made its commits (step 2.05), and with a clean tree before "nothing to push" is decided, so the raised version code travels in the same push; if it fails, the push goes on and says so. After the website is live, and also when there was nothing to push, a new last step runs `--check`:
- owed and not built: announce the password dialog, `--upload`, then run `--check` again and go on with the next line in the same push;
- owed and in internal testing: list the app changes since the live version and ask once. The question says "not tried on a phone" unless the founder said otherwise in this session. On yes, the release is promoted in Play Console. "Not now" leaves it owed, and the next `/push` asks again without building again;
- in review: say so, nothing else;
- refused by Google: say so and point to the reason in Play Console, nothing automatic;
- unproven: say why. It never blocks the push.

**5. `/day`:** a new check, "Android app release", runs `--check`. "Android release owed: ..." stays until Google reports that version published.

**Access.** Google's API can upload a bundle, put it on a track, and read each release's state (`IN_REVIEW`, `NOT_APPROVED`, `APPROVED_NOT_PUBLISHED`, `PUBLISHED` and others) (checked against its published description, revision 20261216, and the real service on 2026-12-25). Two limits found there: Google allows only few reads of release states, so `--check` asks once; and internal testing is read through a draft that is thrown away, which cancels an unsent draft of the same account, so it is opened only when the review states leave the question open. It needed, created on 2026-12-25 with the founder's ok:
- the "Google Play Android Developer API" switched on in one of our Google Cloud projects;
- a service account there, with no key file: the founder's own `gcloud` login borrows it for each run;
- that account invited in Play Console, for this one app only.

**Decided (founder, 2026-12-25):** the tool may read and upload to internal testing only. Google itself refuses it a production release. After the founder's yes, production is sent from Play Console, as for build 2. Rejected: letting the tool release too, because then only a written rule would stand between any agent session and a public release.

## Risks / Non-Goals

| Risk | Label | Note |
|---|---|---|
| App code is merged before it is ready for everyone | MITIGATE | The change list is shown before the yes. App code on `main` must be releasable, or off by a website setting (as P1910 plans) |
| Google's answer lags behind the Play Store page | ACCEPT | A few hours do not matter |
| Two sessions upload at once | MITIGATE | One lock; Play refuses a used version code |
| The `gcloud` login has expired | MITIGATE | Reads as unproven or owed, with that reason |
| Google's real answer differs from its description | MITIGATE | `--check` is compared with Play Console before the skills use it |

**Non-Goals**
- Do NOT release from a scheduled job or CI.
- Do NOT add staged rollouts, release notes, listing or screenshot changes.
- Do NOT cover the test app (`apptest`).
- Do NOT block the website push on an owed app release.

## Alternatives Considered

- **Uploading through Play Console in Chrome.** Rejected as the main way: on 2026-12-25 publishing build 3 to internal testing stopped because the Mac's screen was locked. It stays the fallback.
- **A key file for the service account.** Rejected: a long-lived secret that can upload the app.
- **An "approved" argument on a release command.** Rejected in review: any session can type it, so it proves nothing.
- **Storing "published" in the record.** Rejected: it would be our claim, not Google's.
- **A test that scans the Gradle files for outside inputs.** Rejected in review: it cannot be complete, and the Gradle files are on the list anyway.

## Rollback Strategy

Revert the skill edits and the script; releases go back to being made by hand. Access is removed in Play Console, Users and permissions. A bad app version is replaced by a higher one.

## Pre-deploy Checklist

- [x] Founder approved the access; API switched on, service account created without a key, invited in Play Console for this app only
- [x] `.private/docs/accounts.md` names the account, its rights and how to remove it
- [x] The founder saw the changes to `/push` and `/day` before they were applied (2026-12-25)

## Done-When

- [x] The record holds only versions Google has, and each recorded commit holds that version code (Google listed 2 on production and 3 on internal testing, 2026-12-25; commits checked by `scripts/test-p1925-android-release.sh`, section 6)
- [x] With an unreleased app change, the block `/push` runs and the block `/day` runs (both taken from the real skill files) report it as owed
- [x] The same for a change to one of the four `handBack` lists in `src/lib/app-link-rules.json` alone
- [x] These trigger neither: a website-only change, any other part of that rules file, the README, the lock file, the test app's block, and the real version commit `0af6e790b` (version code and comment)
- [x] Waiting, in review, approved but not published, and refused each still read as owed; published reads as ok
- [x] Google unreadable right after an upload still reads as owed; with no earlier answer it reads as unproven; a live version missing from the record reads as unproven
- [x] After "not now", the next `/push` asks again and builds nothing; with nothing to push it still checks
- [x] A bundle without the production Firebase app id is refused before upload (also with the real build 3 bundle and a wrong id)
- [x] Each rule the script enforces (app-code list, release states, unreadable Google, version bump, bundle check) was seen to fail its test when removed from the script (36 of 36, `--mutants`)
- [x] `--check` against the real Google Play names the same live version as Play Console (2, read fresh from Google on 2026-12-25; version 3 in internal testing in both)

## Known small gaps (review, 2026-12-25; not fixed)

- If raising the version code failed, `/push` still announces a password dialog before the upload is refused.
- A version Google refused, whose production release is then discarded by hand, is offered again as waiting.
- After an upload, an error while recording it other than a refused commit reads as unproven; the next `/push` finishes the record.
- Taking an app change back uses up one version code.

Not tried for real yet: a signed build and upload through the script. The same build without signing ran on 2026-12-25 and its bundle passed the check.

## Related

- [P1738](done/2026-06-10/p1738_android_app_with_ringing_calls.md): the app and its signing
- [P1732](done/2026-06-10/p1732_push_deploys_stale_prod_functions.md): the same shape for server functions
- [P1913](done/2026-06-10/p1913_back_after_google_sign_in_shows_account_chooser.md): the fix that waited
- [P1910](p1910_android_floating_call_window.md): the next app release (its text says version 3; it takes the next free one)
