---
status: backlog
type: task
rank: 433
tags: [calls, avatar, camera, prototype]
disclosure: public
created_date: 2026-12-21
---

# P1891: Face avatar checks with a real face

## Problem

> Founder framing, verbatim: *"ok push shipd, docuemtn and tell me if i can cloe this sesion"*, then, told the checks were open: *"ship now comit push"*

P1876 (face-driven avatar prototype) shipped on the founder's call before its checks with a real face and real phones were done. Those checks moved here so they stay owed.

## Appetite

Checks only, on the existing page; a failing check becomes a `/fix`.

## Solution

Run each check on `/tree/face-avatar` (or the public page) and record what was seen under the P1876 Results.

## Risks / Non-Goals

- Not new features. ACCEPT: the S25 GPU-to-CPU switch is already checked by the founder.

## Done-When

- [ ] Browser check owed: `/tree/face-avatar` on the founder's Galaxy S22 with the camera on: the avatar follows smile, frown, raised brows, eye closing and mouth opening; readings per second recorded under Results
- [ ] Browser check owed: `/tree/face-avatar` on the S22: a one-sided smile shows on the same side of the avatar, as in a mirror
- [ ] Browser check owed: `/tree/face-avatar` on the S22 with light mode on: drawing stays at 30 frames a second or more (meter)
- [ ] Browser check owed: `/tree/face-avatar` on a weaker phone: readings per second with light mode off and on, recorded under Results (or the founder records that no weaker phone was available)
- [ ] Browser check owed: `/tree/face-avatar` on the S22, movement test run by the founder; the results table pasted under Results.
- [ ] Browser check owed: `/tree/face-avatar` on the S22: the founder's own one-eye squeeze shows on the same side of the avatar and not on the other.
- [ ] Browser check owed: `/tree/face-avatar` on the Mac with its real camera: the founder records "Pull faces", and the scorer reads the file
- [ ] False brow movement on a still-face nod of 15 degrees is at most 0.10 drawn, and a frown during the nod still shows
- [ ] Browser check owed: `/tree/face-avatar` on the S22: the founder frowns, wrinkles the nose, squeezes one eye and talks fast, and each shows on the avatar
- [ ] Browser check owed: avatar replay at call size, watched by someone who knows the founder: they name the movements they see
