---
status: all-done
type: task
rank: 389
created_date: '2026-12-04'
drafted_by: opus
exec_model: opus
exec_effort: high
tags: [selfhosted, test-server, infra, upkeep]
disclosure: public
intent: cold-start
pipeline_ran: [create-spec, dev, ship]
completed_at: 2026-12-04
---

# P1790: Upgrade the self-hosted TEST server's Supabase stack from the 2026-08-03 pin

## Problem

Filed by a subagent from a team-lead relay ("file a spec and implement"); no founder sentence was
available to quote. Trigger: `scripts/selfhosted/upkeep.sh` (2026-12-04) printed `upstream: warn:
pinned 2026-08-03, upstream 2026-11-30: 51 image changes since`. The TEST server runs a four-month-old
stack that misses security fixes upstream calls "strongly recommended" (0.8.5: Auth, Storage,
Supavisor, Kong; 0.8.3: Realtime broadcast injection, Storage TUS upload bypass). Never production.
The recipe is the private infra doc for the test server (§ "Upgrade"): disposable clone first,
step-12 proof, then `docker compose pull && docker compose up -d` on the live VM, pinning `caddy:2`
at the same time.

## Breaking-change review (upstream self-hosted 0.7.2 → 0.8.6, read 2026-12-04)

No `supabase/postgres` image change in the window, so no Postgres data-format change.

| Upstream change | Touches us | Where |
|---|---|---|
| 0.8.0: Envoy replaces Kong as default gateway; service `kong` renamed `api-gw`; `API_GW_HTTP_PORT` added (falls back to `KONG_HTTP_PORT`) | **Yes.** Lanes hard-code the `kong` service, `KONG_HTTP_PORT`, vault URLs `http://kong:8000/functions/v1/` | `scripts/selfhosted/lanes/vm/lanectl.py` (~lines 9, 66, 376, 442, 539, 1024, 1329); main vault dispatch URL (recipe step 6) |
| 0.8.2: `app.settings.jwt_secret` removed from DB init | **Possibly.** Lanes set and read it explicitly | `lanectl.py` ~992, ~1363 (sets it itself, likely unaffected; verify) |
| 0.8.6: `PGRST_DB_USE_LEGACY_GUCS` removed | **Check.** One function reads the legacy GUC `request.jwt.claim.sub` | `supabase/migrations/20261102100100_p1536_x9_voice_notes.sql:231` (also reads `request.jwt.claims`; confirm which is load-bearing) |
| 0.8.3: Storage one-way migrations (rollback past v1.74.0 makes all uploads fail) | **Yes, rollback.** No snapshots by design, so the upgrade has no image-level rollback | live VM |
| 0.8.4: gateway leaves CORS on `/functions/v1` to the function | **Check.** Browser-called functions must answer CORS themselves | `supabase/functions/*` |
| 0.8.5: CSP header on `/storage/v1`, `/rest/v1`, `/functions/v1` | Low (img/fetch unaffected) | — |
| 0.8.3: OAuth discovery routes changed | Low; Caddyfile allowlist excludes `/.well-known` | Caddyfile.cp |
| imgproxy v3 → v4, image moved to ghcr | Confirm whether the main stack runs it | VM compose |
| Realtime `TENANT_MAX_JOINS_PER_SECOND` removed; Storage `POSTGREST_URL`, `GLOBAL_S3_PROTOCOL` removed | Only if set in our `.env`/override | VM `.env`, override |

## Appetite

One session for the clone proof, one for the live apply, after the founder decides the open questions.

## Solution

1. **Gateway path (founder decision):** A) keep Kong via upstream's opt-in `docker-compose.kong.yml`
   (flagged for removal in a future release), lanes unchanged; or B) move to Envoy and port
   `lanectl.py` (service name, port var, vault URL, verify check) in the same change. Recommend B:
   A defers the break to upstream's schedule.
2. **Disposable clone VM.** The recipe prescribes one but not how. Rebuilding per recipe step 2 needs
   a Docker install on a new VM (approved 2026-10-23 for the live VM only). A disk clone of the live
   VM avoids the install but copies its secrets, Tailscale identity, mail relay and health reporter;
   relay, Tailscale and reporter must be disabled on the clone before it serves.
3. **On the clone:** newer upstream `docker/`, carry over `.env` / override / Caddyfile.cp, pin `caddy`
   to a full version, `docker compose pull && up -d`, recipe step-12 proof + P1557 capability list +
   `migrate.sh --env selfhosted` against the clone (applies nothing) + function CORS and voice-note checks.
4. **Rollback for the live apply (founder approved 2026-12-04: "ok"):** a one-off disk snapshot of `cp-test-supabase` taken immediately
   before (a deliberate exception to "no snapshots by design", deleted after the proof), written into
   the recipe. Without it the only fallback is flipping e2e to hosted TEST, which is paused by default (P1606).
5. **Live apply** per recipe; `upkeep.sh` expects `upstream: ok`; re-copy override and Caddyfile to the
   private archive.

## Risks / Non-Goals

- ACCEPT (Non-Goal): never production. No auto-upgrade mechanism (P1584 Non-Goal stands).
- MITIGATE: Storage migrations are one-way: never downgrade images after the live apply; restore the snapshot instead.
- MITIGATE: a disk clone booted with the relay on can send mail to the founder and spend Mailgun quota.

## Done-When

- [x] Founder decision recorded: gateway path A or B; clone method; one-off pre-upgrade snapshot.
- [x] Clone passes recipe step 12 + P1557 capability list on the new images (output pasted). 2026-12-04: on-VM proof 19/19 ok (services, images, auth, rest, storage, realtime websocket 101, magic link into the sink, CORS preflight answered by 10 browser-called functions, pg_net via `http://kong:8000` reaching functions, 19 vault secrets readable across a db restart).
- [x] Live VM on the 2026-11-30 (or newer) release with `caddy` pinned; `upkeep.sh` prints `upstream: ok` and `images: ok` with no floating tag. 2026-12-04: `images: ok: 13 services on the pinned images (release 2026-11-30)`, `upstream: ok: pinned 2026-11-30 is upstream's latest`; live on-VM proof 19/19; `health.sh --source ssh` exit 0.
- [x] Lanes create, verify and tear down on the new stack (path B). 2026-12-04, on the clone with a stand-in `tailscale`: allocate gen 11, provision rc 0 (all 8 lane containers healthy on the new images, gateway `cp-lane1-api-gw`), `check` rc 0 (outbound pass, parity pass), release rc 0, 0 containers left. Not run on the live VM (lane1 free; `lane.py vm-install` installed the new lanectl there).
- [x] Recipe § Upgrade updated with the clone method and the snapshot rollback; clone and snapshot deleted.


## Founder decisions log

- 2026-12-04: one-off pre-upgrade disk snapshot approved ("ok").
- 2026-12-04 (relayed by the main session): gateway path **B**, move to Envoy and port `lanectl.py`.
- 2026-12-04 (relayed by the main session): clone method = **disk clone** of `cp-test-supabase`, with mail relay,
  Tailscale and the health reporter disabled before any service starts on the clone.

## Implementation notes (2026-12-04)

- **Gateway port** (`lanectl.py`): service `kong` -> `GW = 'api-gw'`; lanes copy `volumes/api/envoy/` instead of
  `kong.yml`; `.env` gets `API_GW_HTTP_PORT` (`KONG_*` kept, upstream falls back to them); vault rewrite writes
  `http://api-gw:8000`, and the checks accept `api-gw` or its `kong` alias. `p1724_live_proof.py` service lists follow.
- **Found on the clone, fixed:** (1) upstream 0.8.6 starts realtime through a mounted
  `volumes/realtime/docker-entrypoint.sh`; a lane without it gets an empty directory and realtime exits 0 silently,
  so provision now copies `volumes/realtime/`. (2) Lanes had refused to provision since P1711 (2026-11-24): vault
  entries `chat_call_*` were unclassified. They are now deny-listed in lanes (deleted), like `chat_voice_`, because
  the call function's env (`CALL_CRON_SECRET`, `LIVEKIT_*`) is already `FN_ENV_NOT_IN_LANES`.
- **No change needed:** `canvas_voice_send` sets and restores both `request.jwt.claim.sub` and `request.jwt.claims`,
  so it does not depend on PostgREST's legacy GUCs. Every browser-called function answers its own CORS preflight
  (directly or via `_shared/user-call-gates.ts`); proven on the clone and live by OPTIONS probes.
- **Router:** upstream's new `volumes/functions/main/index.ts` conflicts with ours; ours is kept (cp owns it via
  `deploy-functions.sh`). Upstream's router additions (worker retries, memory-pressure reclaim, structured logs)
  are not adopted: a follow-up if wanted.
- Tests: `python3 scripts/test-p1724-lane-parity.py` 120 passed, 0 failed (exit 0); the same suite against the
  pre-change `lanectl.py` exits 1 (7 failures).


## Cost (recorded after the fact, review round 1)

One-off, all deleted on 2026-12-04: one clone VM and its 80 GB disk for a few hours, one 80 GB snapshot for under a day, one firewall rule (free). Arithmetic (asia-southeast1, approximate public list rates in USD, NOT read from billing; durations estimated, upper bounds):
- Clone VM, e2-standard-4 (4 vCPU, 16 GiB), about 0.17/h × at most 4 h = 0.68
- Clone disk, pd-balanced 80 GiB × about 0.11 per GiB-month × 4 h / 730 h = 0.05
- Snapshot, 80 GiB × about 0.05 per GiB-month × at most 24 h / 730 h = 0.13
- Firewall rule: free
Total: about USD 0.86 (under EUR 1), one-off. No recurring cost: the live TEST VM's size is unchanged.

## Review fixes (2026-12-04)

- Cron isolation check: every URL in a cron command must now be the lane gateway; one gateway URL no longer excuses an outside one or a look-alike host (`cron_names_outside`, two new tests; control with the old logic fails).
