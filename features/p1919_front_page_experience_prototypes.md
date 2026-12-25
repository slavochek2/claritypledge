---
status: today
type: task
rank: 1
workstream: product
created_date: '2026-12-25'
tags: [landing, prototype, design, front-page]
disclosure: public
delivery_stage: create-spec
pipeline_ran: [create-spec]
drafted_by: opus
exec_effort: high
driver: heuristic
---

# P1919: Three prototypes of a front page you experience instead of read

Execution: three Claude Fable agents, one per version (founder choice, 2026-12-25), so `exec_model` is left out: the field has no value for Fable.

## Problem

**Situation:** Signed out, "/" opens the feed (P1392, 2026-10-02). On 2026-12-25 the live page showed a first-time visitor loading placeholders, a search box and one event, and no sentence saying what ClarityPledge is.
**Complication:** Visitors do not get it, and the page of text drafted in the same conversation was too much to read.

> Founder, 2026-12-25: "nobody gets it - honestly on current page so lets build"

> Founder, 2026-12-25: "its a lot of text now .. maybe better experientially and visually where they travel through 3d world and can experience what we are saying"

**Question:** Which kind of experience makes a stranger understand the idea and pick a next step?

## Appetite

Blast radius: low. Dev-only pages under `/tree/`; nothing replaces "/". Reversibility: delete the branches. Decision density: one founder choice at the end (which version, if any), plus all final wording.

## The one idea

When a problem with another person is stuck, you can't tell which it is: impossible to solve, or not yet understood. People often believe they understand each other when they don't, so they give up on problems they could have solved. Checking tells the two apart.

The reasoning underneath, to be felt and not read out:
1. Pain comes from problems that stay unsolved.
2. Solving them takes knowledge, and no one person has all of it.
3. So we compare ideas and drop the wrong ones.
4. If I misunderstood your idea, I reject something you never said. We both think it is settled.
5. So check before you agree or disagree: "Is this what you mean?"

## Solution

Three independent prototypes from this same brief, each in its own worktree:

| | The visitor | Made with | Route |
|---|---|---|---|
| A | travels through a 3D world | scenes modelled in Blender, shown in the browser with `three` | `/tree/front-world` |
| B | scrolls through a painted world whose layers move apart | Nano Banana 3 pictures split into layers, no 3D engine | `/tree/front-painted` |
| C | is in it: reads a message, says what they understood and how sure they are, then sees what was meant | plain page | `/tree/front-inside` |

A possible journey, free to change: stuck together, both nod, the view turns and each was seeing something different, the cost grows, one asks "is this what you mean?", the gap becomes visible, a way forward opens, two doors.

**What each version must do**
- Say in words, before anything heavy loads, what this is and who it is for.
- Stay short: about one short sentence per scene.
- Offer two doors at any moment, without finishing the journey. "For me" goes to `/prepare`. "For my team" opens the use-case list (`AUDIENCE_LINKS`) plus "Something else", which goes to `/pricing`.
- Show the next events near the end, with the city.
- Tell the same story without 3D support and with reduced motion.

**Free to choose:** metaphor, setting, order of scenes, sound (off by default), example wording. Every visible sentence that is not the founder's is a draft: list it in the report, do not print a "draft" tag on the page (founder, 2026-09-29).

**Lessons from the September landing lab** (`src/app/tree/landing-lab/`: watch, do, wild, first; parked 2026-10-05)
- The founder liked the 3D direction and the opening with a real story, and asked to walk through and look left and right.
- Use our colours and design system, not a separate dark look.
- Do not explain the cause as ego, fear or laziness. The obstacle is that no norm exists for checking.
- The visitor can skip to the doors at any time.
- "First" grew to 14 steps before the end, and the founder's verdict was "we didn't do a good job". Keep it short.
- An outside reader did not understand the unlabelled drawing on `/builders` (decisions.md 2026-11-11, P1665). A picture that needs explaining has failed.

## Invariants

- Understanding is not agreement. No version shows the two people ending with the same opinion.
- No version promises that checking solves every problem. Some stay unsolved, and then you know why.
- Signed-in people still land on Chats, and `/feed` and the `?referrer=` / `?login=` links keep working (P1801, P1392). These prototypes touch none of them.

## Risks / Non-Goals

| Risk | Label | Note |
|---|---|---|
| Beautiful but not understood | MITIGATE | The choice below is made on what people can explain, not on looks |
| 3D is slow or fails on ordinary phones | MITIGATE | Words and doors first; a still version tells the same story |
| `three` disturbs other sessions through the shared packages folder | MITIGATE | Installed only in version A's worktree, which gets its own install (decisions.md 2026-12-14) |
| A second round of prototypes is parked like the first | MITIGATE | The founder picks one or drops all of them after the test below |

**Non-Goals**
- Do NOT change "/", `home-redirect.tsx`, the feed or any live page.
- Do NOT merge any version to main before the founder chooses. Asset files would ship with the site.
- Do NOT put Deutsch, Popper, Buddhism or "cognitive science" on the page.
- Do NOT add analytics, sign-up forms or database reads other than the existing next-events read.
- Do NOT use a real person's face or voice.

## Decision Criteria

Show each version to people who have never seen ClarityPledge, at least five per version. Ask: what is this, who is it for, what would you click, what did you feel?

1. **Which version?** The one most people can explain correctly. On a tie, the one where more people pick a door.
2. **Any version at all?** Only if at least 4 of 5 can explain it. Below that, none replaces "/".

Both thresholds are agent-proposed.

## Cost Budget

Metered: Gemini image generation for version B only (Nano Banana 3, `gemini-nano-banana-3`; registry row in [metered-services.md](../docs/technical/metered-services.md)). No page calls Gemini: pictures are made once and saved as files.

| Measure | Per user | Per hour | Per test run |
|---|---|---|---|
| Requests | 0 (static files) | 0 | 0 |
| Images x registry price | 0 | 0 | 0 |
| **Once, while building** | | | at most 90 output images at 2K x $0.0504 = $4.54, every layer counted as one image |

1. **Fits the plan limit today?** The registry row has a price and no cap. One-time ceiling $4.54, enforced by a counter in the generation script that stops at 90.
2. **What multiplies it?** Splitting one picture returns 3 to 6 images. The counter counts returned images, not requests.
3. **What stops it?** The counter, and no generation code in the app.

## Done-When

- [ ] Each of the three routes opens on a local server and tells the whole story from first screen to doors
- [ ] On each, both doors are reachable from the first screen at 375 and 320 px, by touch and by keyboard
- [ ] On each, reduced motion shows the same story without movement; on A, so does a browser without 3D support
- [ ] On each, the first words are visible before pictures or models finish loading, shown by a screenshot on a slowed connection
- [ ] Screenshots at 1280, 375 and 320 px were checked by someone other than the builder, against the visual checklist
- [ ] The founder has opened all three and recorded a choice, or dropped them

## Related

P1392 (feed as front door) · P1801 (Chats first when signed in) · P1665, P1670 (fable layout and its hero drawing) · P1004 (builders landing)
