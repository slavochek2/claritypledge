---
status: week
type: task
rank: 491
workstream: infrastructure
created_date: '2026-12-30'
tags: [agents, history, search, tooling]
disclosure: public
delivery_stage: create-spec
pipeline_ran: [create-spec]
exec_model: opus
exec_effort: high
spec_review_hash: b4ebfd28cd4c3cb00332873b62abcf608d0b3c95322f7ab407c7b5d3126fa557
spec_review_vendors: [gemini, openrouter]
---

# P1985: History search answers in seconds from a local text cache, without missing matches

## Problem

**Situation:** `~/.agents/bin/hist` is the one search that spans all five agent conversation
stores (Claude Code, Codex, DSH, Gemini, OMP). It keeps nothing between runs: every query opens
every transcript and scans it. Measured 2026-12-30, one query (`hist "message board" --here`)
took **82.6 seconds** wall time across 9,960 transcripts (9,961 a few minutes later, when a
new session had started). With the raw-file shortcut off (point 2 below, fixed the same day) the
same query takes **34 to 38 seconds**. The transcripts it reads total 25 GB (`history-stores.md` still says
"~11 GB" for the Claude store).

**Complication:** Two things.

1. The stores grow by hundreds of sessions a month, and the default cutoff for a shell command
   in the agent harness is 120 seconds. The search is one growth step from being cut off
   mid-run. In the last 30 days 79 of 615 ClarityPledge session transcripts ran it (first
   counted as 56 of 609, by a pattern that stopped at the first quote mark in a command), against
   401 that read the decision log, which is searched in milliseconds. Whether the low use is
   because the search is slow or because it is rarely needed is not known.
2. **The search reported nothing for things that were there. Fixed 2026-12-30, before this
   build** (`~/.agents` commit `fc2a3ee`). To save time it first tested the pattern against each
   transcript's raw file and skipped the file on no match. The raw file is JSON, so a pattern
   anchored to the start of a message (`^Word`) or one that crosses a line break never matched
   the raw bytes. The shortcut is now off, and was slower than none: 75.8 s with it against
   34.3 s and 38.1 s without, same query, same transcripts found. `hist.test.sh` cases 7 and 8
   hold the fix; they fail on the tool before it.

**Question:** How does the same search return in seconds without ever reporting "not in your
history" for something that is there?

> Founder decision, 2026-12-30, on the option "No board, but make history search instant":
> "ok yes lets do it - B"

The request that started it was whether to add an agent message board. That was declined: the
shared written record agents need already exists here, and the one measured gap was search
speed.

## Appetite

- **Blast radius:** normal. Every agent in every harness that searches history goes through
  this tool. A wrong or stale cache produces a false "nothing found", which is the exact
  failure the tool was written to prevent.
- **Reversibility:** high. The cache is disposable. Deleting it loses nothing, and a flag
  forces the scan.
- **Decision density:** low. Two founder calls, both marked below, both with a default the
  build can proceed on.

## Solution

Keep a local SQLite **text cache** behind `hist`: one row per message, holding exactly what
the tool's existing per-store readers yield today (time, project path, role, text), with its
store and transcript. No record is added and none is dropped. The regex is matched against
the message text only, as now; project, role, date and store stay filters. The regex is run
over the cached text instead of over 25 GB of raw transcripts. The transcripts stay the only
source of truth.

Of the 25 GB, 0.6 GB is text the readers yield; the rest is read and thrown away on every
query. That is where the time goes.

1. **Same answers.** Existing flags, regex semantics, standard output (order included) and exit
   codes do not change. The reference for "same" is today's full scan, called **the scan** below:
   it reads every transcript and has no shortcut. The cached path has none either: the regex
   decides every hit over every cached message. Hits come out in the scan's order: by time, then
   by the transcript's place in the store listing, then by position in the transcript. Messages
   with no text (a turn that only calls a tool) are not cached: the scan drops them before the
   regex runs, so no pattern can find them.
2. **Split across processes.** One process over the cache took 5.2 to 6.5 seconds in the
   prototype and 4 to 8 took 1.9 to 3.0. The cached scan runs in parallel.
3. **The cache builds itself.** A query that finds no cache builds it and then answers from
   it. A full build took 35 seconds in the prototype, about the time of one scan. The
   build is written aside and swapped in whole only when complete, so a build that was
   interrupted is never read.
4. **Fresh at query time.** Each query first checks the stores for transcripts that are new,
   changed or removed since the cache last saw them, and reads only those. "Changed" means any
   difference in file identity, size, modification time or status-change time, never "newer
   than", so a clock that moves backwards hides nothing.
   - Claude, Codex and OMP write one record per line. When such a file is the same file, has
     only grown, and the last cached line still sits byte for byte at its recorded position,
     reading resumes after that line, carrying forward what the reader had learned from
     earlier lines (the project path). In every other case the file is read whole. Positions are
     bytes, and a line ends at a newline byte.
   - Gemini (one document per session) and DSH (compressed) are always read whole when changed.
   - A transcript that could not be read properly (an unreadable file, a decompress that
     exits non-zero) serves that query whatever was read, exactly as the scan would. It is not
     stored, and rows cached for it earlier are removed.
   - A final line with no line ending yet goes through the reader like any other: a complete
     record is served to that query, a half-written one yields nothing, as in the scan. Neither
     is stored, nor is any project path it carries; the line is read again until terminated.
   - Anything that depends on more than the transcript's own bytes is worked out at query
     time and not cached. Today that is the Gemini project path, which is derived from which
     project directories exist: the cache holds the project hash and each query resolves it.
5. **Fail open to the scan.** Cache unreadable, corrupt, of an unknown layout, holding a
   different number of messages than it recorded, a build or refresh that fails, or a lock held
   past the wait: the query is answered by the scan, and one stderr line says so. A cache problem
   never produces fewer hits. A cache that is bad in itself (corrupt, unknown layout, wrong count) is
   also deleted, under the same locks, so the next query rebuilds it instead of falling back for
   ever. The count costs nothing extra: a search visits every row anyway.
6. **Safe with many sessions.** Sixteen sessions were open when this was written. One query
   refreshes at a time; another that arrives meanwhile waits for it, up to 45 seconds (long
   enough for a build, and wait plus scan stays under the 120-second cutoff), then reads the
   refreshed cache. Past the limit it falls back to the scan. No query reads a
   half-written update: writing and searching exclude each other through file locks that the
   operating system drops when a process dies, however it dies.
7. **Two added flags.** `--scan` forces the scan (the reference for the tests). `--rebuild` builds
   the cache again from nothing; it takes no query and exits 0, or 1 with a message if it could
   not build. Both are in the help text. The summary line on stderr keeps its shape and still
   counts the transcripts present in the searched stores. The kanban caller reads standard output
   only, so the one extra stderr line on fallback does not reach it.
8. **Private by placement.** The cache is a second copy of private conversation text. It gets its own directory, `~/Library/Caches/hist/`: the off-machine backup copies the
   whole home folder and skips `~/Library/Caches`. (First built under `~/.agents/state/`, which
   that backup does copy; moved the same day.)
   The directory and every file SQLite creates in it are readable by the owner only.

The code lives in the `~/.agents` repository, not in this one. This repository holds the spec
because its skills call the tool (`/problem:submit`, `/claude-conversations-to-cp`, `/finish`,
the kanban day reflection).

[FOUNDER DECISION: speed — the default is the text cache alone, about 2 to 3 seconds per
search. A full-text index on top would answer in under 0.3 seconds but adds 1.5 GB, a
195-second build, and a new way to miss matches: the index, not the regex, would decide which
messages are looked at. Recommended: ship the text cache, add the index only if 2 to 3
seconds still feels slow in use.]

[FOUNDER DECISION: scope — the decision log, the task inbox and the specs are left out. The
pitch said "conversations and decisions"; the decision log is already searched in
milliseconds by `scripts/search-decisions.sh`, so caching it would add a second copy and no
speed. Say so if you want them in.]

## Prototype measurements

A throwaway build over the real stores, 2026-12-30, reusing the tool's own readers. Its
database was a scratch file and is deleted.

| What | Measured |
|---|---|
| One query, shortcut on (before `fc2a3ee`) | 82.6 s; 75.8 s in a second run |
| One query, shortcut off (the scan, today) | 34.3 s and 38.1 s |
| Checking all 9,961 transcripts for changes | 0.07 s |
| Building the text cache from nothing, 8 processes | 35 s, 398,516 messages, 0.71 GB |
| Regex over the text cache, 1 process | 5.2 to 6.5 s |
| Regex over the text cache, 4 to 8 processes | 1.9 to 3.0 s |
| `\S` with `--role user --since` two days back, 8 processes | 0.4 s |
| Adding a trigram full-text index | 195 s to build, 1.47 GB more |
| Literal and alternation queries through that index | 0.015 to 0.25 s |
| Transcripts changed in 10 minutes, with 16 sessions open | 12 files, 223 MB |
| Transcripts changed in 24 hours | 168 files, 1.27 GB |
| Largest single transcript | 886 MB |

For the four patterns tried (`message board`, `co-tenant`, `birdie|buzz`, `P19[0-9]{2}`) the
cache returned the same hit counts by both routes. **What this does not prove:** the counts
were compared between two readings of the same cache, not against a scan, so they say nothing
about whether the cache holds what a scan would find. The machine was busy with other
sessions, so the timings are not a floor. Refresh after changes was not prototyped; the last
three rows are why resuming after the last cached line matters.

## Alternatives Considered

- **An agent message board (birdie, a SQLite discussion board, Buzz).** Declined 2026-12-30.
  It solves "agents have no shared place to write and look"; here 401 of 609 recent sessions
  already read the decision log. Session collisions were fixed with locks, and decision
  entries that mention them fell from 50 in September to 8 in December. Buzz was ruled a
  consumer, not a substrate, on 2026-08-28.
- **A trigram full-text index over the cache.** Not built in this task; see the founder
  decision above and the measurements. It is the faster option, and it puts an index between
  the regex and the messages.
- **A word-based full-text index.** Rejected: `hist` takes a regex and matches substrings. A
  word index cannot answer `co-ten` or `P19[0-9]{2}` and would change what a query means.
- **Reading every changed transcript whole, with no resuming.** Rejected on the measurements:
  the largest live transcript is 886 MB, so every search made while that session is open
  would re-read it.
- **A background service or file watcher that keeps the cache warm.** Rejected: it adds a
  process that can die silently, and the change check costs 0.07 seconds at query time.

## Rollback Strategy

Delete the cache directory and revert the commit in `~/.agents`. The forced-scan flag stays
available without a revert.

## Risks / Non-Goals

| Risk | Label | Note |
|---|---|---|
| The cache lacks a message the transcripts hold, so a search reports nothing for something that is there | MITIGATE | Row-for-row comparison of the cache against a fresh full read of every store, plus fail-open |
| Resumed reading files appended messages under the wrong or an empty project | MITIGATE | The reader's carried state is stored with the position; test with `--here` after an append |
| A line-per-record transcript is rewritten in place, grows, and still has the last cached line at the same position | ACCEPT | Needs a writer that edits earlier bytes and leaves that line where it was. The three stores were only seen to append (Open Question 3). This includes a transcript that grew while it was being read. The rebuild flag clears it |
| A transcript is rewritten with the same size and the same modification time | MITIGATE | The file's status-change time is compared too, and a rewrite moves it |
| A transcript still being written has a half-written last line | MITIGATE | Unterminated lines are served and never stored; test by appending in two steps |
| A build or refresh is interrupted | MITIGATE | Written aside and swapped in whole; refresh commits a transcript and its position together; test by killing it midway |
| Refresh is slow after a long gap (1.27 GB changed in a day) | MITIGATE | Resume after the last cached line; timed in Done-When with a pass mark |
| The cache is a second copy of private text, including anything sensitive that reached a transcript | MITIGATE | Own directory, owner-only, every file in it; never in a repository |
| Two sessions query while one refreshes | MITIGATE | Solution item 6; tested with a slowed refresh |
| A caller's match-everything query gets slower or changes | MITIGATE | The kanban day reflection runs `hist --role user --jsonl --since <day> '\S'`; that exact call is in Done-When |
| A temporary read failure is stored as "this transcript is empty" and hides it from then on | MITIGATE | Failed reads are never stored; tested with a DSH transcript that does not decompress |
| A transcript is rewritten while it is being read, and a mixture of both versions is cached | MITIGATE | Reading stops at the size seen at the start; if the file changed meanwhile the bytes read are compared again, and on a difference it is read afresh for that query and not stored |
| The text of a deleted transcript, or of a killed build, stays on disk | MITIGATE | Deleted rows are overwritten, not just freed; a build that fails clears its own file, and the next query clears a killed one's |
| A transcript cannot be read for a moment, and is remembered as empty | MITIGATE | A read error means the transcript is not stored, so the next query tries it again |
| A character inside the cached text is altered on disk | ACCEPT | SQLite has no page checksums; damage to its structure or to the message count is noticed. The rebuild flag clears it |
| The cache grows with the stores | ACCEPT | 0.71 GB today, on the same disk as 25 GB of transcripts |

**Non-Goals**
- Do NOT build or install a message board, agent inbox or any agent-to-agent channel.
- Do NOT change what a query means: no keyword search, no ranking, no semantic search.
- Do NOT change what the readers yield: cache their output as it is, nothing more or less.
- Do NOT add a full-text index in this task.
- Do NOT add a daemon, a watcher, a scheduled job or any always-on process.
- Do NOT cache the decision log, the task inbox or the specs (see the founder decision above).
- Do NOT copy the cache off this machine or into any repository.
- Do NOT install software; the SQLite bundled with the machine's `python3` is enough.

## Invariants

1. **No false absence.** For any query, the cached path returns exactly the hits the scan
   returns at that moment, apart from the one accepted rewrite case in the risk table. If that cannot be guaranteed for a query, that query is answered
   by the scan.
2. **Fail open, and say so.** Any cache failure falls back to the scan with one stderr line.
   A bad regex still exits 2; it is never reported as "no hits".
3. **The cache is never the source.** Nothing is written to it that cannot be rebuilt from
   the transcripts, and nothing reads it except `hist` and its tests.
4. **Concurrent runs are safe.** No run corrupts the cache or reads a half-written update.
5. **The regex decides.** Nothing between the regex and the cached messages may remove a
   message from consideration because of its content.

## Done-When

- [x] For every transcript in all five stores that has not changed in the last hour, the
      cache's rows (time, project path, role, text, in order) equal the messages with text that
      the readers yield from a fresh full read, compared per transcript. The number of transcripts compared in
      each store is pasted, and the check fails if any store compares none.
      Evidence 2026-12-30, `~/.agents/bin/hist.real.test.py`: `equal`. Idle over an hour: Claude 9,290, Codex 481, DSH 132, OMP 35, Gemini 11 transcripts, plus 17 active ones; 398,769 messages. Also equal after the positions of 50 transcripts were set back a day and one query caught up.
- [x] On frozen fixtures, at least 20 patterns give identical `--jsonl` output (every field,
      project path and session included) from the cached path and the forced scan, in the same
      order, with nothing sorted by the test. The list covers: plain literals, alternations, `^` and `$`
      anchors, a pattern crossing a line break, a one-character pattern, a pattern containing
      a quote or backslash, Cyrillic text, and mixed case.
      Evidence: `hist.cache.test.py` C2, C3: 29 patterns, output byte for byte equal to the tool as committed before the cache (`fc2a3ee`), nothing sorted.
- [x] An anchored pattern and a line-crossing pattern that the old default skipped are found
      by the new default and by the forced scan. The old default's miss is shown on the tool
      before `fc2a3ee` (its parent: `git show fba0617:bin/hist`, cases 7 and 8 fail).
      Evidence: `hist.test.sh` 7, 8 and C4 pass; on `fba0617:bin/hist` cases 7 and 8 fail with `rc=1 lines=0`.
- [x] The fixtures hold at least one known hit in each of the five stores, and the test fails
      if any store's reader returns nothing.
      Evidence: `hist.test.sh` 1-5 and C1.
- [x] Refresh, on fixtures: an appended message is found by the next query and keeps its
      project (`--here` finds it) in each line-per-record store; a last line written in two
      steps is found once complete and never stored half; a complete last line with no line
      ending is found at once; a transcript whose earlier line is made longer to
      add a unique hit while the file grows returns that hit (the accepted case in the risk table
      is the one where the later lines do not move); a truncated transcript and a deleted one lose
      their old hits; a changed Gemini and a changed DSH transcript return their new hits.
      Evidence: R1 to R26 pass, including a transcript rewritten during its own read (R19, R25) and a one-off read error (R26). Copies of the tool with one property broken fail the case that guards it (18 broken copies tried).
- [x] Failure paths, each with output pasted: cache removed (rebuilt, answer equals the scan,
      no fallback line); cache corrupted; cache of an unknown layout; a build whose worker
      process is killed midway; a lock held longer than the wait. Each of the last four returns
      the scan's hits, prints exactly one fallback line, and exits with the scan's code. When
      the whole tool is killed mid-build, its partial file is never read and the next query
      rebuilds and equals the scan. After a corrupt or unknown-layout cache the next query
      rebuilds without a fallback line. A bad regex exits 2 in every one of these states.
      Evidence: F1 to F10 pass. The line reads `hist: text cache not used (DatabaseError: file is not a database); reading every transcript instead`.
- [x] Concurrency: with the refresh artificially slowed, a second query waits and returns the
      refreshed hits with no fallback line; slowed past the limit, it returns the scan's hits
      with one fallback line. Afterwards the cache holds no duplicate rows.
      Evidence: T1 to T4 and T6 pass (six first queries at once, four queries per append, queries racing a rebuild).
- [x] Speed on the real stores, numbers pasted next to today's 34 to 38 seconds: a literal query
      under 4 seconds including the change check, three runs; one query after a gap of at
      least a day under 15 seconds, with the changed files and bytes; and the time from no
      cache to a first answer, under 60 seconds.
      Evidence 2026-12-30, final build, other work running (load 31 to 40 on 11 cores): 2.31, 2.37,
      3.89, 3.02, 2.66 and 2.25 s, then 3.19, 3.36 and 2.60 s; a day behind (52 transcripts, 435 MB)
      4.43 s; no cache to first answer 57.79 s. The build before the review fixes, run in turn with
      it, was no faster (2.18 to 4.56 s; rebuild 51.6 s against 52.7 s). Over target: the first
      query after a long pause (6.83 s), one other at load 16 (5.23 s), a rebuild in that same
      session (78.94 s), and most runs at load 65 to 170 (3.90 to 17.07 s, rebuild up to 115 s, where
      a full scan took 106 s). The first build has little margin; a busy machine goes past 60 s.
- [x] Every existing flag in the help text (`--here`, `--project`, `--harness`, `--role`,
      `--since`, `--full`, `--files`, `--jsonl`, `--stores`) gives the same standard output as
      before on a fixture, the two new flags are in the help text, and the kanban
      day-reflection tests that consume `--jsonl` pass.
      Evidence: C5 to C9: 15 flag combinations with two patterns each, `--here` and `--stores`, equal to the tool before the cache. One intended difference (C14): a store named twice is now searched once, where the old tool listed its hits twice. Kanban day-reflection tests: 51 passed.
- [x] The kanban day reflection's two real calls (`--role user --jsonl --since <day>` with the
      pattern `\S`, and with a term alternation) return the forced scan's output on the real
      stores for messages older than the start of the test; the same call with a `--since`
      date in the future exits 1.
      Evidence: both `EQUAL` on the real stores, 1,794 hits (2.0 s against 29.2 s) and 1,091 hits (3.2 s against 33.6 s); `--since 2099-01-01` exits 1.
- [x] The cache directory and every file in it are owner-only, checked while a query is
      running, and `git status` in `~/.agents` shows nothing new from it.
      Evidence: T5, read while a query was writing: directory 0700, database, journal and locks 0600. `git status` in `~/.agents` shows nothing from it.
- [x] `~/.agents/history-stores.md` says the cache exists, where it is, how to rebuild it and
      how to force the scan, names the fixed miss, and has corrected store sizes.
      Evidence: section "The text cache" in that file.

## Open Questions

1. Is the low use of history search (79 of 615 sessions, counted as sessions with a Bash call whose command has `bin/hist` followed by a quote, a variable or a flag) caused by its slowness? Re-count 30 days after this ships (task inbox, INBOX-724); if use does not rise, the speed was not the barrier.
2. Does any off-machine backup cover `~/.agents/state/`? **Yes**, so the cache was moved out of it (Solution 8).
3. Do Claude Code, Codex and OMP only ever append to a transcript? No rewrite seen: 55 transcripts
   active in one day were hashed and checked again an hour later, 7 of them (all Claude Code) had
   grown, and all 55 still held their earlier bytes. One hour does not prove it for good.
   A store found to rewrite in place is always read whole when changed.

## Related

- `features/done/2026-06-10/p1445_day_grounded_reflection_agent_on_slava_cp_cards.md` — the
  kanban day reflection reads `hist --jsonl`; its output shape is a contract.
- `docs/decisions.md` 2026-08-28 [product] — Buzz is the consumer, not the substrate.
