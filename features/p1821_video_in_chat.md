---
status: backlog
type: story
rank: 340
workstream: chat
created_date: '2026-12-09'
tags: [chat, video, media, storage]
disclosure: public
intent: cold-start
delivery_stage: create-spec
pipeline_ran: [create-spec]
drafted_by: opus
exec_model: opus
exec_effort: high
---

# P1821: Video in chat

## Problem

P1813 shipped photos in chat and left its video phase open. On 2026-12-09 the founder decided that video becomes its own item, so photos could close. They made this choice from a multiple-choice question and gave no framing in their own words, which is why the intent is marked cold-start. People still cannot send a video clip into a chat.

## Appetite

Blast radius: medium (one chat flow, plus a new server-side worker). Reversibility: medium (migration plus storage objects). Decision density: a few founder calls, listed in Open Questions. This is a stub. It needs a design pass before `/dev`, and that design pass re-runs the spec review.

## Solution

Not designed yet. It builds on P1813's storage: the private media bucket, short-lived signed view URLs, the `chat_media` tables and the purge queue. See P1813 Solution 3 for the open design points:
- a transcoding step that strips location metadata and produces a format both iPhone Safari and Android Chrome play
- the compute cost of that step
- a view-URL lifetime that survives a slow 50 MB load

## Risks / Non-Goals

| Risk | Label | Note |
|---|---|---|
| Transcoding adds a running compute cost | DEFER | Needs a Cost Budget once the worker is chosen |
| A 120 s view link expires mid-load on a slow phone | DEFER | Lifetime decided in the design pass |

**Non-Goals**
- Do NOT change how photos are stored or shown.

## Acceptance Criteria

- [ ] A stored video carries no location metadata.
- [ ] A sent video plays in Android Chrome and iPhone Safari.
- [ ] A video over the size or length limits is refused with a notice.

## Open Questions

1. [FOUNDER DECISION: size and length limits for a clip]
2. [FOUNDER DECISION: acceptable monthly compute cost for transcoding]

## Related

- P1813 photos in chat (its video acceptance criterion moved here)
