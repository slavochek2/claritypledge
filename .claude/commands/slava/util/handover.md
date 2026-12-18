---
name: handover
description: "Writes a paste-ready prompt that lets a new session continue this work without the conversation."
when_to_use: "When work should move to a fresh session. Triggered by /handover, 'write a prompt for a new session', 'hand this over', 'continue this elsewhere'. NOT for one deferred item (/note) or a status summary (/status)."
version: 1.0.0
---

# /handover: a prompt for a new session

Write a paste-ready prompt for a new session: intention, problem, evidence with paths, definition of done, repo and branch state. State goals, not steps.

1. **Re-check what moves** before writing it down: `git status --short`, `git log --oneline -5`, `git worktree list`. A branch or file state from earlier in the conversation may be stale.
2. **Write the prompt** with these parts, leaving out any that is empty:
   - **Intention:** what the founder wants and why, in the founder's own words where they exist.
   - **Problem:** what is wrong or missing now.
   - **Evidence:** file paths with line numbers, commands with their output, spec and decision links. Mark what is verified and what is a guess.
   - **Already ruled out:** what was tried and why it failed.
   - **Decisions made:** what the founder approved, and what still needs a yes. An approval given here does not carry over for a push, a deploy, a sent message or a deletion.
   - **Definition of done:** the observable result that ends the work.
   - **State:** repo, branch, worktree, uncommitted files, running servers, what is live and what is only local.
3. **State goals, not steps.** The new session chooses the method. Name a skill only when the founder chose it.
4. **Assume nothing is shared.** The reader has not seen this conversation, so explain every label made up here. Never include secret values; say where the credential is kept.
5. **Print it** in one block with `---` above and below, no `>` prefixes, so it copies cleanly. Create no file unless asked.
