---
status: week
type: task
rank: 371
created_date: '2026-12-01'
tags: [codex, skills, review]
disclosure: public
delivery_stage: create-spec
pipeline_ran: [create-spec]
---

# Run the build skills from Codex

## Problem

> Founder framing, verbatim: *"The goal is to make `create-spec`, `dev`, and `finish` work with Codex as the main agent while preserving the Claude Code workflow and its review checks."*

The three shared skills need Codex instructions for execution and review.

## Appetite

Low blast radius. Three skill bodies and their generated copies.

## Solution

Resolve Claude-only tools in Codex, preserve review evidence and founder decisions, and regenerate the live catalog. Exercise the three skills on this adaptation in Codex.

## Risks / Non-Goals

- MITIGATE: Scope review to the adaptation files on shared main.
- DeepSeek and Gemini CLI workflow support are deferred.

## Cost Budget

A normal eligible spec round uses one Gemini call plus one GLM call. If
Gemini fails and Codex has not run, the fallback adds at most one Codex
invocation, for at most 1 + 1 + 1 = 3 reviewer invocations per round.
An existing Codex attempt adds zero fallback calls. The fallback reuses
the scoped prompt. At a frequency of R eligible rounds, the added
invocations are at most R × 1, and zero when Gemini succeeds.

The wrapper logs prompt size and reported token usage. Incremental billed
cost, where a token rate applies, is input tokens × input rate plus output
tokens × output rate for the fallback invocation. An invocation can use
several backend requests. A total token ceiling and account-specific
spend or quota are unverified.

## Acceptance Criteria

- [ ] The live catalog check reports zero drift.
- [ ] The scoped review tally reports each reviewer's outcome and the receipt covers the reviewed snapshot when the evidence floor is met.
- [ ] The Codex exercise reports the result and limits of each of the three skills.

## Related

- [P1157](done/2026-06-10/p1157_make_multi_harness_projection_runtime_correct.md)
