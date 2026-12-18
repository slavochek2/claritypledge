---
name: close
description: "Answers whether this session can be closed. Checks what the session left open, finishes the authorized close-out, then says yes or no with the open items."
when_to_use: "Before closing a session. Triggered by /close, 'can I close?', 'close the session', 'anything left here?'. NOT a status report (/status) and never a push or deploy."
version: 1.0.0
---

# /close: can this session be closed?

Check, in order: uncommitted files of this session; commits not on origin/main; prod migration and function deploy drift; worktrees and dev servers this session started; /kdd owed. Finish the authorized close-out, then answer "yes, close" or "no" plus the open items.

Only this session's work decides the answer. Another session's files, commits or worktree are never yours to finish.

| # | Check | How |
|---|---|---|
| 1 | Uncommitted files | `git -C <checkout> status --short` in every checkout this session wrote to; on the main checkout `./scripts/classify-dirty-files.sh --session-id "$CLAUDE_CODE_SESSION_ID"`: `MINE`, plus any other file you know you edited, counts |
| 2 | Commits not live | `git fetch -q origin main`, then `git log --oneline origin/main..main` and the session's own branches. Name which of them are yours |
| 3 | Prod drift | only if this session changed `supabase/`: the session's migrations against `prod.migrations` in `supabase/deploy-manifest.json`, and `./scripts/deploy-prod-functions.sh --check` |
| 4 | Worktrees and servers | `git worktree list` and `lsof -nP -iTCP -sTCP:LISTEN`, only what this session started. A server kept for the founder's test stays up and is named |
| 5 | /kdd | owed when this session made a decision or trade-off that is not in `docs/decisions.md` |

**Finish without asking:** commit your own files (on your branch; on the shared main checkout only through `./scripts/git-ops.sh commit-to-main`), run an owed `/kdd` and then repeat checks 1 and 2, because it commits, stop a server you started that nobody is testing on, remove your own clean worktree whose commits are on main.

**Never from here:** push, deploy, a prod migration, a discard of uncommitted work, anything another session owns. These are open items.

**Answer**, first line first:

- `Yes, close.` Nothing is open, and everything this session built is live or was never meant to be.
- `No.` Then one line per open item: what it is in plain words, the one thing it needs, and from whom. Work that is merged to local main but not pushed is not live, so the answer is no.

A check that could not run is an open item, not a pass. End with the `Handoff:` line from [CLAUDE.md](../../../../CLAUDE.md) § Commit Discipline.
