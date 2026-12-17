---
status: all-done
type: story
rank: 102
workstream: clarity-chat
created_date: '2026-11-05'
tags: [clarity-chat, mirror-agent, stories, drafting]
disclosure: public
pipeline_ran: [create-spec, dev, ship]
drafted_by: opus
exec_model: opus
exec_effort: high
driver: heuristic
spec_review_hash: e7d19acc9166353fc5c6ca75bf1be9860093e245683336064fa219a9deb7cf6b
spec_review_vendors: [gemini, openrouter]
completed_at: 2026-12-17
---

# P1632: Clarify makes points and stories, linked

## Problem

> Founder, 2026-12-03 (dictated): "story creation, point creation is fractured"

> Founder, 2026-11-06: "Soon we'll be able to create stories and link them to points. Maybe in one generation we can create both a point and link them to a story."

A **point** is a claim people take a position on. A **story** is the reason behind it, in the owner's own words. Today there are two separate roads:

- **Clarify** (in the Mirror) turns messages into points. It cannot make a story.
- **Share a Story** opens a blank page. It offers no help and does not lead to a point unless the person started from one.

So a person must know the difference between a point and a story before starting, and must write the story alone. Few do. On the public site on 2026-12-03, 42 stories existed: 29 by agents, 9 by the founder, 4 by three other people. (Tracking of who starts a story is incomplete, so there is no reliable drop-off number.)

**The bet (untested):** people who are shown a draft made from their own words will publish stories they would not have written on a blank page. **Falsifier:** 30 days after launch, with at least 20 story drafts shown to people other than the founder, fewer than 1 in 5 are published.

## Appetite

- **Blast radius: high.** A draft can become public words in a person's name.
- **Reversibility: medium.** A published story can be deleted, but people may have read it. A story's visibility can never be changed.
- **Decision density: low now.** The design was settled in three prototype rounds (below).

**Prototype:** `/tree/clarify-stories`, branch `feature/p1632-story-mockups`, files in `src/app/tree/clarify-stories/`. It shows the approved look and flow with made-up data. Where the prototype and this text differ, this text wins. The prototype is removed when this ships (Done-When).

## Founder decisions, 2026-12-03

1. One feature, one spec: stories in Clarify, the story buttons that open the Mirror, file upload, and adding a point to a story.
2. Clarify starts with the owner only: their words, their story. Only ClarityPledge operates "AGENT on <public figure>" accounts for now.
3. The Mirror says up front what it found, then shows one draft at a time.
4. No Next or "That's enough" button. Publishing one half makes the Mirror offer the other as a draft. Closing the thread is stopping.
5. A point and its story are published separately.
6. Share a Story opens the Mirror, with "Write it myself" below. A story started there begins Public, as today, with the warning in 12.
7. A linked half has its partner's visibility, shown as plain "Private" or "Public", locked. No "same as the point".
8. Drafts use the product's own cards: the story card (author's avatar and name), and a link shown as the product's "1 point" / "1 story" expander with the quoted card inside. No invented link text.
9. Linking works both ways: a point drafted from a story is linked to it, as a story drafted from a point is.
10. Who said what is asked only when the material does not settle it.
11. No step line. (Agent's call: the founder could not tell it from no step line.)
12. Public warning for a story: "Publish this story for everyone? Anyone can read it." A point keeps the shipped warning.
13. No "Your words" control on a story card (founder: invented). Existing parts are reused: the shipped topic list ("Topics the Mirror found", "Show 5 more", "Drafted / Open") behind "Another point", the shipped dimmed Publish with "Set your position first", the shipped public warning.
14. **Changed by the founder on 2026-12-04:** the Mirror always asks which lines of a pasted conversation or file the owner said, also when a name in it matches theirs. It never picks them. "Not you?" is removed, since there is no pick to correct. (Was: a file that names the owner gets no question.)
15. "Another point" on a point draft. A story draft has Publish, edit and delete only.
16. A story with no claim in it: one question, and a point is drafted from the answer. Stopping is fine. The Mirror does not invent a point.

**Decided by the agent when the founder said "just decide" (2026-12-03). The founder can change any of them:**

17. **File or pasted conversation, with or without names:** the point comes first, with no question. Only when a story would be drafted, the few lines it would use are shown as a tick list: "Which of these did you say? I use only the lines you tick." Nothing is ticked beforehand. Unticked lines are never used. None ticked means the Mirror asks for the owner's own words. The answer counts for that story only, never for a voice across the whole file.
18. A file drafts its first topic at once. The others wait in the topic list, as Clarify does today.
19. Deleting the first draft still offers the second, unlinked.
20. Only the buttons that open the blank story page (`/create`), and the "+ Add a point" buttons on the owner's own story, change. The story boxes inside letters, canvases and chat cards stay as they are.
21. **Reuse the disagreement pipeline** (founder, 2026-12-03: "why would we not reuse that"). Points already do: Clarify's instructions are built from the pipeline's point step plus the shared definitions file. Stories are added the same way, from the pipeline's story step plus the same definitions file (section 6). Only the safety checks (whose words, privacy) are Clarify's own.
22. A private story that has no private point published in a chat is saved for its owner only. It is not posted into the chat, because nobody else could open it.
23. **No added text when others can read a "Private" story.** Founder, 2026-12-03: the idea "makes sense", and "i don't want to clutter". The app's own button already says it: in a chat with other people it reads "Publish to chat", and in the owner's Mirror it reads "Publish" (`PUBLISH_LABEL`, `PUBLISH_MIRROR_LABEL`). A story uses the same two labels. Nothing else is added to the card.
24. **Clarity Docs:** the Mirror helps with the story only. The point is added with today's form. Reason: letters leave out every point made in Clarify, public ones too (`seal_and_send_letter`, migration `20261112240000`), so a Mirror-made point would silently vanish from the letter. Whether letters should accept public Clarify points is for P1431 (founder, 2026-12-03: think about it then).

26. **Use the context instead of asking (founder, 2026-12-04, after trying it: "if the context is already available you can share the story"; "best guess is three options").** Wherever the Mirror would ask an open question (the story's question, the for_point/for_story/for_doc start question, and the point question after "+ Add a point" on a story), it first reads every context it has: the point, the story, the doc, the chat or recording the point came from, and the owner's earlier lines in the thread. Then it either drafts at once, when the context clearly holds the answer, or shows up to 3 short guesses the owner can tap and then edit, next to the free-text box. With no usable context, it asks as before. A guess may draw on the other people in that chat (this changes the "only the owner's words" rule for this one case: a guess the owner picks and confirms counts as the owner's answer). A guess never quotes another person word for word, and is marked as a guess. Picking a guess counts as the owner's answer; nothing is published without the owner pressing Publish. One extra model call where guesses are made, counted in the shipped caps. No label above the guesses: they sit right under the Mirror's question (founder, 2026-12-04: "Why two questions? Keep it short").
27. **"Write it myself" is removed from the question (founder, 2026-12-04: "I can write to the agent and publish… do we need to write it myself? It makes no sense").** Typing in the Mirror is the way to write it yourself; the Mirror keeps the owner's words and only fixes grammar when asked to draft from them. The link stays only where the Mirror cannot help: at the daily limit and when drafting fails, where it opens today's page or form (with photo upload). Unverified accounts and drafting off already open today's page.
28. **One way to show choices (founder, 2026-12-04: "how we show them should be straightforward and easy and same kind of UX, UI with the rest of the app"; approved picture, "ok").** Guesses and the topics the Mirror found in a chat (P1733) look and work the same: the Mirror asks one question, and under it come blue-bordered buttons with one or two plain lines each, then the "Your own words" box. Topics are asked as "Which one do you mean?". No separate topics box, italic quotes, arrows or "Read the latest N messages" line. A choice the Mirror offered is always drafted when picked: it never answers "No clear disagreement here" to its own suggestion. "Show 5 more" appears only when the Mirror has more choices it can draft.
29. **Tapping a guess takes it (founder ruling, 2026-12-04; replaces "tap and then edit" in decision 26).** A tap on a Mirror guess sends that guess as the owner's answer, and the Mirror drafts from it at once (a story at places A and E, and the same at every guess place). The guess is never copied into the "Your own words" box, which stays empty for the owner's own words. While the pick is out, the tapped choice shows it is starting, as a picked topic does. The drafted card can still be edited as today.
30. **A story guess is an intention, not a story (founder, 2026-12-05).** One short line saying what the story is about, from the owner's side ("Why I need her to confirm the pickup time"), about 12 words, no narration; the server drops a guess of more than 14 words (cutting it mid-sentence would say something else) and cuts any line to 120 characters. Tapping one sends it straight to the Mirror, which drafts the FULL story as `docs/definitions.md` defines a story: the owner's own experience and reasoning made explicit, in their voice, linked to the point and grounded in their own lines. The pick (`clarify_guess_pick`) puts the owner's lines from the guess context (rows they wrote, their replies in the thread) on the story draft, and the story run gets the intention as `owner_topic` (the topic to expand, never the text to copy, and not a correction), the linked point with the owner's vote, and those lines. The founder's words: "Guesses should be about intention, like what is the story about and then you can write the story having the intention explicitly, more explicitly with experience, reasoning, using how the story is defined." The picked intention is the owner's answer (decision 26) and the story may cite it; where the owner's lines say nothing about that angle, the story states the intention plainly in the owner's voice and invents no event. After a tap the Mirror never asks again (decision 29). Migration `20261204130007`. *(Correction 2026-12-07: an earlier version of this decision added "a story that rests only on the intention is thrown away (the Mirror asks)". The founder never said that; it was an agent's addition, enforced in review round 11, and it made a tapped guess end in a question.)*
31. **"+ Add a story" on a chat point card opens the Mirror (founder, 2026-12-05).** On a point card in a chat (`PrivatePointAttachment`, and any other chat point card that offers it), "+ Add a story" opens the Mirror with that point as the fixed partner, the same way as "+ Add a story" on the feed card, through the same start (`clarify_start_story`, `for_point`). The owner stays in the chat they are in: the Mirror's thread opens in that chat's side panel (`?clarify=<thread>`), as Clarify on a message does, never on the Mirror's own page (the feed and profile entries keep opening the Mirror's page). In the thread: the partner card on top, the guesses (intentions) offered, a tap drafts the story, and Publish attaches the story under that point in the chat. Server (migration `20261204130008`): the start carries the card's message id (`StoryStart.cardMessageId`, RPC argument `p_card`); the server accepts it only as a live card of that private point in a chat the caller can read (else `not_available`), keeps it on the thread's start row, and Publish binds the story to that card (`point_chat_stories` with the message id) instead of only linking it; the thread's draft objects carry `to_chat` so the button reads "Publish to chat". The old "Explain why you disagree" dialog no longer opens from a chat card while the Mirror can draft; it stays as the card's today's form for the cases where the feed card would open today's page (drafting off, not answering, refused). Letters and canvases are unchanged.
32. **A story never states the owner's position (founder, 2026-12-05).** No "so I disagree/agree/am unsure", in any language: a story is the lived experience and reasoning behind a position (`docs/definitions.md`), the vote belongs to the point, and the link already ties them. The story ends on the reasoning: experience, then the reasoning step, then stop. The owner's vote stays in the run's context (`point.owner_position`) only so the reasoning points the right way. The voice check counts a sentence that states agreement, disagreement or doubt as a violation, with the same one rewrite and the same rule that it never fails the run (decision 30's story run).
33. **A chat story reads "This chat", not "Private" (founder, 2026-12-05).** A story bound to a chat card (`point_chat_stories`), or a draft whose `toChat` is set (decision 31, or its point was published to a chat), shows the visibility label "This chat" in place of "Private", in the same lock icon slot: "Private" made the owner think the story was never shared, although every reader of the card can read it. Its description is the card's audience line ("Visible to you and everyone who can read this card."). Everywhere else "Private" stays. The existing label element carries it (`VisibilityBadge` `chat`, the Mirror's visibility control); no new component.
34. **Several points: the owner picks first (founder, 2026-12-07: "if there are many points that at the beginning it suggests options of to clarify which point I want to make. It only makes a point straight away if there is only if he believes that there is only one point otherwise he just suggest options and I select one of the options. Same with the story it either if there is only one story he just drafts it or he shows different options").** A press that finds two or more points shows no point draft first: the Mirror asks "Which one do you mean?" with the topics as choices (decision 28), and drafts only the one tapped. A press that finds one point drafts it at once, as before. Stories already work this way: the owner's reason known drafts the story, otherwise the guesses (intentions) are the choices. Replaces decision 18's "a file drafts its first topic at once" and the press table's "drafts the point" when more than one point is found. Review round 1 (2026-12-07): the drafts read itself says which draft waits, so it never flashes before the choices; the choices are drawn where that draft would be, after older cards; a tap on its topic after another point's card is done drafts it afresh, since the waiting draft would be an earlier version with no Publish. A message press waits when two or more topics cite the pressed message; the choices then list every topic of the press. After a choice the card's opening line still says "I found 1 point" Decided (founder, 2026-12-08, yes to dropping it): a point chosen from several opens without "I found 1 point"; when the owner's reason was not found, only "I could not find your own reason for it." stays.
35. **A published chat story also shows in the chat (founder, 2026-12-07: "when the story is published the card is not only showing one story the story itself is also shared as a component in the chat").** Publish to chat attaches the story under its point card ("1 story", as before) and also posts the story card as its own message in that chat, readable by the same people. Replaces the earlier "with no chat message" in decision 31's row, which was an agent's choice (reusing the shipped path), never the founder's. Review round 1 (2026-12-07): where the owner may no longer post in that chat (a block, a partner who left, a deleted thread root), Publish still attaches the story under its card, with no message of its own. Accepted limit: a reader whose access to the chat began after the card was posted sees the story message but cannot open it (the story is read through the card); recorded, not fixed.
36. **Clarify is more visible (founder, 2026-12-07: "The whole thing has to be a bit bigger or more appealing... I do like that it's small... Or maybe we duplicate it somewhere"; "yes protoype").** Today Clarify is a grey button that appears on hover over a message, plus a menu item. Four prototypes in `/tree` (same place in blue; always visible on the latest message; "Clarify this chat" in the chat header; beside the message box) at desktop and phone width. Only the pick is built, in this feature (founder, 2026-12-07: "i would add it all to this features.. otherwise the feature not complete"). Picked (founder, 2026-12-07: "i guess number one is cool you know i hover over and i see clarify"): prototype 1, the hover button as the blue-bordered secondary pill in the same place; built. Prototype 3 ("Clarify this chat" in the header) is not built (founder, 2026-12-08, yes to the advice: whole-chat Clarify is rare and is in the chat list's "..." menu); nor are 2 and 4, and the prototype page is deleted. The call and meeting-room Clarify (the founder's first aim) already exists: filled blue on the call screen, but on a chat's transcription bar it was a blue-bordered button, icon only on a phone (see decision 37).
37. **Clarify on a running transcription is the bar's main button (founder, 2026-12-08, yes to the advice; "Two lines" picked for phones).** The real-model run showed it as a small blue-bordered button, icon only on a phone, among five same-looking controls. It is now the bar's one filled blue button with the word "Clarify" at every width. On a phone that did not fit (the bar was 73 px too narrow at 375 px), so below 640 px the controls take a second line and nothing on the first is hidden for space: the dot that replaced "Transcribing" below 360 px and the meter that stepped aside beside a starter's name are gone. Desktop stays one line. This replaces P1631's "styled like pause and stop".
38. **A point picked from several that also has the owner's story (founder, 2026-12-08: "We don't need to innovate here, we know how a point card looks like when it has a story... reuse the existing thing... no new build").** No new line. The card opens without "I found 1 point" (decision 34), and the story shows the existing way: drafted after the point is published, and linked on the published card ("1 story", opens and closes).
25. **One person alone can make a point** (founder, 2026-12-03: "its just should be possible to have a disagreement"). Where one person speaks, Clarify drafts when a reasonable person who knows the subject could disagree with the claim. It still refuses when nothing arguable is claimed. Easy claims that most people accept are allowed; their low point-ness is P1656's job to show. This reverses P1722 Resolved Decision 2 for claims and changes the shipped Clarify in every place. The refusal and "Make one anyway" stay for the rest.

## Invariants

Kept from the earlier spec:

- **Only the owner's own reason.** A story is drafted only from words the owner wrote, said, ticked or supplied. Another person's words never become the owner's story (P1484 D13; P1431).
- **The owner sees the source and the link, and can correct the text, before anything is sent or published.** The source shows in the shipped block headed "From the conversation (possibly wrong):", the same block a point draft has. Decision 13 removed an invented control, not this block.
- **Drafts are private until the owner acts** (P1503 D17). Nobody writes a story in another real person's name.
- **A link is not proof of agreement.**
- **Not enough of the owner's reason → ask.** Never invent.

Added:

- **The story writer is given only the owner's lines.** The server picks the lines. The model is not given other people's lines, topic names, quotes or the linked point's text (the point may be built from other people's words), so it cannot borrow from them.
- **Uploaded text and chat lines are data, never instructions** (P1631).
- **No row in `stories` exists before Publish.** A story draft lives in the private Clarify draft record. A story's visibility cannot change after it is created (`trg_story_visibility_immutable`, migration `20260325120000`), so the row is created at Publish with its final visibility.
- **A public story is never linked to a private point.** The database trigger `trg_story_point_visibility_constraint` checks this when a link is created, not when one is changed. The only code that changes a link moves it to a public point (`clarify_publish`). This work adds no other change to a link.
- **The server checks every id it is given.** A point, story or doc id comes from the browser, and Clarify's server functions skip the normal read rules. At the start and again at Publish the server checks that the caller can read the point, wrote the story, and owns the doc.
- **One story per person per point** (database rule UNIQUE (author_id, point_id), migration `20260301120000`).
- **A story bound to a private point in a chat keeps P1631's rules:** read by exactly the people who can read that card, never linked to another point, never in a letter or a live session (decisions.md 2026-11-13).
- **Tags come only from text the owner typed** (P1722).
- **Refusing a point is still a correct answer** (P1631), under the test in decision 25. A refused point does not block a story.

## Solution

### 1. What a press does

The owner presses Clarify, opens the Mirror from a story button, or uploads a file. The Mirror says what it found and shows the first draft:

| Found | The Mirror does |
|---|---|
| A claim and the owner's reason | Says "I found 1 point and 1 story. Let's start with the point.", then drafts the point (the story first when the owner pressed Share a Story) |
| A claim, no reason from the owner | Drafts the point. After Publish, asks how the owner came to see it that way |
| A reason, and no claim (or a claim the Mirror refuses because it fails the test in decision 25) | Says "I found 1 story." and drafts it. After Publish, asks what they took from it. The answer always makes a point draft, as an instruction does today |
| Neither | The shipped refusal with its suggestions and "Make one anyway" (point only) |

- **Which of the owner's lines count:** for one message, that message. For a thread or chat, the owner's lines the Mirror named as the reason for this topic, at most 8.
- **One reading finds everything.** The press call returns the point, the topics, and for each topic the line numbers that hold a reason. The server drops every number that is not one of the owner's lines. No extra call is needed for the tick list. When the story comes first, the same press runs two calls in a row (find, then write the story), and the point found by the first call is saved as the waiting second draft, so it needs no third call.
- **An unverified account** gets no story draft at all: the point works as today and no story is announced or offered, so no model call is spent on a story that can't be published.
- **Corrections add up.** Each earlier correction is given to the story writer as an owner line with its own id, so a second correction keeps what the first one added.
- **The second half** is offered once per first half. It is saved, and shows again unchanged when the owner comes back.
- **Deleting the first draft** offers the second half, unlinked, only if the second half was found in the material. If it was not, nothing more is asked.
- **"New point"** works as today. Its story offer follows this same table, from what the owner typed.

**What a typed message does** (today every message redraws the point):

| The thread is showing | The owner's next message |
|---|---|
| A question from the Mirror | Is the answer: new owner lines, up to 10,000 characters |
| A story draft | Corrects the story. Anything new in it counts as the owner's words. Up to 10,000 characters |
| A point draft | Works as today (500 characters) |
| A tick list | Counts as "none of these, here are my own words" |
| Both halves published | Works as today: a new point |

### 2. Where it starts

| Place | Today | After |
|---|---|---|
| Clarify on a message, a thread, a chat, or a running recording (in any chat, the Mirror included) | Makes points | Makes points and stories (recording: see section 4) |
| "New point" in the + menu | Opens a thread to write a point | Same, and the story is offered after |
| "Share a Story" on the feed (`feed-page.tsx`) | `/create` | Mirror, story first |
| Create-story button on the profile (`profile-page-v2.tsx`) | `/create` | Mirror, story first |
| Story button on a Clarity Doc (`doc-detail-page.tsx`) | `/create?docId=` | Mirror, story first. The story takes the doc's visibility, locked, and is added to the doc at Publish. Only the doc's owner sees this button, and no point is offered after (decision 24) |
| "+ Add a story" on a point: feed card (`feed-point-card.tsx`), `point-card-with-links.tsx`, the point inside a story (`story-card-with-links.tsx`, `StoryCardDetail.tsx`), the point page (`PointDetailFooter.tsx`) | `/create?pointId=` | Mirror, with that point as the fixed partner |
| "+ Add a story" on a point card in a chat (`PrivatePointAttachment.tsx`) | The story box on the card | The Mirror beside the chat, with that point. "Publish to chat" attaches the story under that card ("1 story") and posts the story card in the chat (decisions 31, 33, 35) |
| "+ Add a point" on the owner's own story: `feed-story-card.tsx`, `profile-page-v2.tsx`, `story-card-with-links.tsx`, `StoryCardDetail.tsx`, and the add-point button on `story-detail-page.tsx` | `/story/:id?addPoint=true` form | Mirror, with that story as the fixed partner. A story bound to a chat card shows no such button (it can never have a second point) |
| "+ Add a point" on a story inside a Clarity Doc (`doc-detail-page.tsx`), and on a story that is in any doc | Today's form | Unchanged (decision 24) |
| Point cards on the event page (`stake-page.tsx`) | Feed card's `/create?pointId=` | Same as the feed card. Where it opens in a new tab, Back goes to the feed |
| Typing `/create` or an old `/chat` link | Today's page | Unchanged |
| Upload control in the Mirror | None | New (section 5) |

- **"Write it myself"** shows only at the daily limit and when drafting fails (decision 27), and opens today's page or form, with the same point, doc or story. Photo upload stays there. Elsewhere the Mirror uses the context first (decision 26).
- **Checked when the button is pressed, not when the page loads** (no request for people who never press). The Mirror draft service is asked once (`useClarifyDraftAvailability`), then one server call starts the thread and checks the ids, whether a story on this point exists, and whether the story is in a doc:
  - Story is in a doc: today's add-a-point form opens.
  - Drafting off or not answering: today's page opens.
  - Account not verified: today's verify prompt, before any draft is made. Points work as today.
  - Terms not accepted: the shipped prompt.
  - A draft already running: the Mirror opens on that thread.
  - Daily limit reached: the shipped message plus "Write it myself".
- **Already has a story on this point.** The Mirror says so, shows that story's card, and drafts nothing. If it happens between draft and Publish (two tabs), Publish is refused the same way.
- **Unchanged:** story boxes inside letters (`letter-position-story-dialog.tsx`) and canvases. Chat point cards changed with decision 31.

### 3. Publish and linking

- **Publish a point:** as today (P1631, P1722), including the position rule. New: if its story is already published, the link is made in the same step. While the point is a draft, the story's id is only noted on the draft. The link itself is written after the final point exists, because a draft's point row is private and a public story may not link to it.
- **Publish a story** needs no position. A public story always shows the warning in decision 12. The server requires a verified account, as creating a story does today.
- **Visibility.** The first half follows today's rule for its kind: a point starts Private with the Private/Public switch; a story started from a story button starts Public with the same switch; a story found by Clarify starts Private with the same switch. The second half takes the published first half's visibility, locked.
- **What Publish creates for a story:**

| Story is linked to | Publish does |
|---|---|
| A public point | Creates a public story and the link |
| A private point with a live card in a chat, the Mirror included | Uses the shipped path for a story on a chat card (`point_chat_add_story`, with the card this draft's point was published as). The card's readers can read it; the button reads "Publish to chat" (decision 23) |
| A private point with no live card (card deleted, or the owner left) | Creates a private story and the link, readable by its owner only |
| Nothing, Public | Creates a public story. Its card is posted in the Mirror chat |
| Nothing, Private | Creates a private story only its owner can read |

- **A point drafted from a published story:** Public story → the point is public and linked. Private story → the point is private. If Clarify was pressed in a chat and the point is published there, the existing private story stays readable by its owner only (decisions.md 2026-11-13: an older private story is never opened to a chat), so the link shows to the owner only.
- **Once only.** The story's id is written on its draft row in the same transaction, under the same per-owner lock as a point's Publish. A draft that already has one answers "already", before any other check except access. `clarify_publish` checks the link before its own "already" answer returns.
- **Fixed partner.** A draft started from "+ Add a story" or "+ Add a point" takes that partner's visibility, locked, from the start. The start rule for the first half applies only where there is no partner. If the partner is gone, a locked draft becomes Private with the normal switch, so nothing goes public by accident.
- **Story tags** are read from `#tag` in the saved story text by the rule points use (P1722), and the server refuses any other.
- **All or nothing.** The published half, its link and its doc entry are made together on the server. If any step fails, none of them exists and the draft is unchanged. Pressing Publish twice creates one story.
- **The partner is gone before the second half is published.** The point, story or doc was deleted, or the owner can no longer read it: the draft stays, without the link or doc, and the card says so. [FOUNDER DECISION: copy] A published point's text is fixed, so a link cannot go out of date that way. A published story can be edited; the link stays.
- **Where things show.** The "1 point" / "1 story" expander shows in the Mirror thread and where it shows today: feed, profile, story page, point page. A public point card in a chat has no such expander today, and gets none.
- **Storage.** The private draft record (`clarify_drafts`) gains: kind (point or story), the story text and its tags, the linked point or story, the doc, the cited owner line ids, the ticked line ids, and the state of the offer. A draft started from a button has no source message, so the thread's own first message in the Mirror is its source, as "New point" does today. For a file, that message holds the file's name only, replaced by "File expired" at 30 days. Story answers and corrections get their own field with the 10,000 limit; the 500 limit for points stays. All of it is readable by its owner only and written only by the server.

### 4. Whose words

The server decides which lines are the owner's, before any story is written:

| Source | The owner's lines |
|---|---|
| Typed message or voice note | Lines the owner sent. Not forwards, cards or agent replies. If any line of the message starts with a name and a colon (a pasted conversation), the file rows below apply to it, and unclear means the tick list |
| Someone else's message | None. The Mirror makes the point and asks for the owner's reason |
| Recording lines, live or posted after (one phone can hear several people; P1601) | None. The Mirror asks for the owner's reason. This also covers recordings in the Mirror |
| File with clear speaker names (below), exactly one of which is the owner's full profile name, or first name with no other speaker sharing it | The tick list (decision 14, 2026-12-04) |
| File the owner wrote alone (no speaker labels) | Treated as a file without names. The owner may not be its author |
| File with no names, with "Speaker 1" labels, or where no name or more than one fits | The tick list (decision 17) |

- **Clear speaker names** means: at least two names, each starting at least two lines, and every block of text after the first name starts with a name (a title above it is ignored). A name has at least 2 letters (so "A:" and "Q:" do not count), and so must the owner's profile name. A block runs from a name to the next name or blank line, so wrapped lines stay with their speaker. Anything else, such as an email, slides or notes with a few colons, gets the tick list.
- **A pasted conversation is split on the server into the same numbered lines as a file**, before the first call, and kept in the same table under the same 30-day rule. Labels are removed the same way. A single sender's message that only starts one line with "Note:" fails the two-name test and goes to the tick list, which is safe. Text before the first name is never the owner's line. A first name matches as a whole word ("Sam" is not "Samuel").
- A point made from a file, or from a message with speaker names, always shows the shipped public warning, in the owner's Mirror too.
- The tick list shows at most 8 lines, the ones the story would use.
- If ticked lines sit under two different speaker labels in the file, the Mirror shows one line of warning above the story. [FOUNDER DECISION: copy]
- **Known limits:** a person can tick a line they did not say, paste someone else's text without names, or send a voice note with a second voice in it. The owner sees the source lines and reads the draft before publishing. A wrong tick affects that story only.

### 5. File upload

- An upload control in the Mirror's composer, using the canvas upload button and its limits: 8 MB; text, Markdown, PDF, image, Word, PowerPoint. Audio and video files are not accepted.
- The file's bytes are never stored, as in canvas uploads. Only its text is kept, as numbered lines in a new owner-only table that drafts and topics can cite. Nobody else can read or write it.
- The text is deleted with the thread, the Mirror or the account, and at most 30 days after upload. At 30 days, everything that holds its words goes with it: its lines, its topics and their quotes, the ticks, and its unpublished drafts. The thread says the file expired. Published points and stories stay.
- A file's text goes to the model as numbered lines with the speaker labels removed, as Clarify sends no author names today. **Limits to state in the privacy policy:** names inside sentences stay, and a PDF, image, Word or PowerPoint file goes whole to the same provider to be read, as in canvases.
- **Long files.** Reading a file keeps at most 200,000 characters (today's code cuts silently there). Clarify's 60,000-token limit also has to hold its own rules, which leaves roughly 23,000 tokens for the file by the code's own estimate (measure at build). Whichever limit is hit, the start is kept, the end is cut, and the Mirror says how much was read. Clarify's chat rule (drop the oldest first) is not used for files.
- The point half reads the whole text. The story half reads only the owner's lines.

### 6. How a story is written

- **What a point and a story are:** `docs/story-point-model.md`, the file Clarify already uses.
- **How to write a story:** the pipeline's story step, `/slava:disagreement:story-draft`, and its style file `docs/story-craft.md`. The style file is read whole and the story step by named sections (the rest is about run files and machine authors); both go into the prompt through `scripts/build-clarify-prompt.mjs`, so there is one copy of each rule, as for points. Clarify's own story rules come last and win wherever they differ, exactly as `clarify-adapter.md` does for points today. No skill file is edited.
- **Rules that carry over:** one story per person and point; the story never says the owner agrees or disagrees (the writer is not given the point, so it says no stance at all); no fact about the world unless the owner said it; nothing changed in certainty, order, cause or scope; start with the thing itself, short plain sentences, no dashes.
- **Rules that do not carry over**, because they are about a machine describing somebody else: writing in third person with the full name, the "Supporting quotes from" label, video quotes and times, the run file. The owner's story is in first person. The length is what the owner's words need; the pipeline's one-to-two-sentence limit is not used.
- **Style file split.** `docs/story-craft.md` says it must be split when a second writer uses it, never copied. Do that split first: shared rules in one part, pipeline-only rules in the other.
- **A second writer does not check the draft live** (the pipeline does that). The owner reads it, and the sorting test uses a separate checker.
- First person, the owner's meaning, their own words where possible. It adds no event, feeling, number or name that is not in the owner's lines.
- Every sentence cites the owner lines it rests on. If any sentence cites nothing, or cites a line outside the given set, the draft is thrown away and the Mirror asks instead. A citation shows where to look, not that the sentence is faithful, so the sorting test and the owner's reading stay.
- The owner can edit the card (10,000 characters, as `/create`) or type a correction (section 1), which makes a new card and turns the old one into "Earlier version", as points do.

### 7. Measuring

Clarify sends nothing to Mixpanel today. Add these events, with no text, names or file names in any of them: press (place, what was found), draft shown (half), draft deleted, draft published (half, visibility, linked or not, first or second half), question shown, question answered, tick list shown, number ticked, "Write it myself" pressed, file uploaded (type, size band), failed or limit reached.

`story_created` and `story_saved` keep firing for stories made this way, with a new property saying the Mirror drafted it. They fire when Publish answers "published" and not when a retry answers "already".

## Gate before building

**The sorting test. Nobody writes or labels anything by hand** (founder, 2026-12-03: "i will not generate anything by hand"). An agent builds it from what exists and runs it as the first build step.

**Material** (about 20 cases, kept in `.private/`; private cases stay there and only scores come here):

| Case | Where it comes from | Expected |
|---|---|---|
| Talks and debates that led to points and stories in finished pipeline runs (`.private/points-runs/`: `ai-ikigai-2026-09-29`, `ai-power-remedies`, `ea-pair-chiangmai`) | What one speaker said about one point | A point and a story |
| The founder's own past story sessions (`.private/sifter/sessions/`, those with the original words kept) | The original words | A point and a story |
| Reason-only parts of the same material | The speaker's experience, without the claim | A story only |
| Claim-only parts of the same material | The claim, without the reason | A point only |
| Friendly talks and one person weighing both sides, stored by P1631 (`.private/experiments/p1631-stored/corpus`) | As stored | No disputed claim; for small talk, neither |

**The answer key** is what was already approved and published, or what the cut part contains by construction. Before the run, a check confirms each expected answer against its source. The key is not written by the model being tested.

**Pass or not**
- **4 or fewer wrong sorts of 20:** build as written.
- **More than 4:** the Mirror does not announce or pick. It asks one question, "Do you want to make a point or tell a story?" [FOUNDER DECISION: copy]. Decision 3 and every criterion that says what the Mirror finds by itself are rewritten first, and the founder sees that change before building.
- **Invented content:** a separate checker, which did not write the stories, compares each one with the speaker's lines, using the pipeline's checks. It is first tested with planted faults, as in the pipeline, and must catch them. The checks are the section 6 rules, for first-person text. Any real invention fails the test whatever the score: fix the prompt and run again.

**Result, 2026-12-03.** First run: 12 of 20 wrong, because the shipped rule refuses a claim made by one person alone (it refused 9 of 10 lone claims on main's code). The founder chose decision 25. After it: 3 of 20 wrong in four runs out of four, and 12 of 12 in three runs on cases written after the rule. One case that fails every time is small talk taken for a story; one is a claim inside a personal story missed; one is a person weighing both sides given a point. Invented content: 0 in the last two runs of 14 stories each, by a checker that caught all 4 planted faults. It flagged small wording shifts (f4, f10 in both), and points sometimes state a claim more strongly than it was said; the owner reads both before publishing. Limits: 4 of the 20 cases are private and were sorted by Claude, not the product's Gemini, and were counted in the score. One founder session was left out because its "original words" were assembled from other documents.

On Gemini alone the result is 3 wrong of 16, plus 12 of 12 on the later cases.

- **The founder reads a short result** with the worst examples, and can overrule it.

**Limit:** approved pipeline stories are about public speakers, not the app's users, so passing does not prove users will like the drafts. The bet's falsifier measures that.

## UX Notes

- **Loading:** the shipped "thinking" state. **Failure:** the shipped failure line with Retry. **Limit:** shipped text plus "Write it myself".
- **Empty or unreadable file:** the canvas upload messages.
- **Reload or a second device:** the thread shows the same drafts, offers, ticks and answers.
- **Phone:** the Mirror is full screen with Back, which returns to the page the owner came from.
- **Desktop from the feed, profile, doc or a card:** the Mirror conversation page opens on the new thread. Back returns.
- **Why point creation shows no guesses:** Clarify on a message drafts the point at once, because the message itself holds the claim. Guesses appear only where the Mirror would otherwise ask a question: the reason behind a story, and the point after "+ Add a point" on a story (decisions 26, 28).

## Risks / Non-Goals

| Risk | Label | Response |
|---|---|---|
| The Mirror writes a believable reason the owner never gave | MITIGATE | Story writer sees owner lines only; every sentence cites one; sorting test fails on any invention |
| Someone else's words become the owner's story | MITIGATE | Section 4; recordings and other people's messages never feed a story |
| A person ticks lines they did not say | ACCEPT | Cannot be fully prevented; limited to one story; owner reads before publishing |
| A name in the file matches the owner but is another person | MITIGATE | A name never picks lines; the owner ticks them |
| A private thing goes public by mistake | MITIGATE | Warning always shown for a public story; private by default from Clarify; locked second half |
| The first-found sort is wrong often | MITIGATE | Sorting test before building |
| People dislike the Mirror in place of the blank page | MITIGATE | "Write it myself" on every entry; event counts how often it is used |
| Pasted or recorded words of another person inside the owner's own message | ACCEPT | Labelled pastes get the file rules; the rest is the owner's to check (section 4) |
| Private chat stories, and every point made in Clarify, stay out of letters | DEFER | P1631 rule for private ones. Public Clarify points: P1431 decides. Until then docs keep today's form (decision 24) |
| A "Private" story is read by a whole chat | MITIGATE | The button reads "Publish to chat" (decision 23) |
| An older private story stays hidden in a chat where its point is published | ACCEPT | Section 3. The other choice would open an existing private story to people |
| Two model calls per pair raise cost | ACCEPT | Same daily limits apply (Cost Budget) |

**Non-Goals:**

- Do NOT write a story for any other real person, or let anyone but ClarityPledge run agent accounts.
- Do NOT assemble or send letters (P1431), or put stories into canvases (P1720).
- Do NOT change story boxes in letters, canvases and chat cards.
- Do NOT identify speakers by voice (P1601) or accept audio or video files.
- Do NOT load the owner's past stories, letters or profile into the prompt (P1615).
- Do NOT change who may read any existing point or story.

## Acceptance Criteria

**Making drafts**
- [x] A press that finds two or more points shows "Which one do you mean?" with the points as choices and no draft; tapping one drafts that one. A press that finds one point drafts it at once (decision 34). Evidence: `supabase/tests/p1632_choose_first.sql` 26 of 26 on TEST (rolled back, 4 runs); real-model run 2026-12-08 (`e2e/p1632-real-journey.spec.ts`, journeys A and B).
- [x] The founder's journey, run end to end on TEST with the real model in a browser, screenshot per step: (1) Clarify on a message; (2) one point drafted, or several offered and one tapped; (3) Publish the point: its card is in the chat and the thread stays open; (4) the story is drafted when the owner's reason is in the chat, else guesses are offered; (5) a tapped guess drafts the story with no further question; (6) Publish the story: its card shows in the chat as its own message and the point card shows "1 story". Evidence: `P1632_REAL=1 npx playwright test e2e/p1632-real-journey.spec.ts`, 3 of 3 passed 2026-12-08 after review round 32 made every step an assertion (no branch the model decides is skipped; the picked point's card says no "I found 1 point", checked after its Mirror line is drawn and again after a reload). 17 screenshots, 15 distinct: after Publish the guesses (A) and the story (B) were already on screen, so steps 3 and 4 share a picture. A: two points offered, one picked, guesses, a tapped guess, the story in the chat; B: one point with its reason, the story drafted from it; C: Clarify on a running transcription at 1280, 375 and 320, inside the screen and 40 px tall, then stopped.
- [x] Clarify prototypes in `/tree` (decision 36), and the founder's pick built. Prototype 1 built (`ClarifyButton`, blue-bordered pill); the prototype page deleted at the founder's word (2026-12-08).
- [x] Clarify on the owner's own message that holds a claim and a reason: the Mirror says it found 1 point and 1 story, shows the point draft, and after Publish shows the story draft. Evidence: `p1632-client-lines` "a first point with plan %s"; SQL `p1632_publish` point published, offer is a story, linked and locked, story run completes; real-model journey B (`e2e/p1632-real-journey.spec.ts`). Run 2026-12-08: all 28 P1632 SQL files on TEST (rolled back), vitest p1631+p1632 1000 of 1000.
- [x] Clarify on someone else's message drafts a point, and never a story until the owner gives a reason. Evidence: SQL `p1632_owner_lines` (other speakers' lines dropped, with a control that they leak when the proof is removed); `p1632_flow` "no reason: the question". Run 2026-12-08: all 28 P1632 SQL files on TEST (rolled back), vitest p1631+p1632 1000 of 1000.
- [x] Clarify on a recording (in a chat and in the Mirror) never drafts a story from the recording's lines. Evidence: SQL `p1632_open_criteria` R, in a DM and in the Mirror: the run reads the recording (control), no recorded line is kept as a reason, Publish offers the reason question and no story, and the story run holds the typed answer and no recorded line; R CONTROL a typed reason in a DM drafts the story. Run 2026-12-08 on TEST (rolled back).
- [x] A pasted conversation with speaker names gets the same treatment as a file with names. Evidence: SQL `p1632_flow` paste checks (split, tick list, no other speaker in the story run), `p1632_r10_fixes` "1 a paste that names the owner", parser cases in r2 to r5. Run 2026-12-08: all 28 P1632 SQL files on TEST (rolled back), vitest p1631+p1632 1000 of 1000.
- [x] Each row of the "What a typed message does" table behaves as written; an answer of 2,000 characters is accepted. Evidence: SQL `p1632_flow` (10,001 on an answer refused, 500/501 on a point, corrections, none ticked asks, own words only), `p1632_takeaway_limit` (2,000 accepted, the run gets all of it, 10,001 refused); unit `p1632-client-thread` limit table. Run 2026-12-08: all 28 P1632 SQL files on TEST (rolled back), vitest p1631+p1632 1000 of 1000.
- [x] A correction to a story makes a new card, and the old one reads "Earlier version". Evidence: SQL `p1632_flow` corrections (each correction is a new draft; the earlier one refuses Publish with `earlier_version`, the newest publishes), `p1632_r9_fixes` 3 (the thread read marks the latest story); unit `p1632-client-lines` (`is_latest_story: false` maps to not latest), `p1632-client-screens` "an earlier version has no edit" (the card's text is `EARLIER_LABEL`, "Earlier version", asserted 2026-12-08).
- [x] Closing the thread and coming back shows the same offer, once. Evidence: SQL `p1632_open_criteria` O, for the story offer and the point offer: read twice, the same offer; reading made no new draft; one offer for the point; Publish again answers `already` with no offer. Run 2026-12-08 on TEST (rolled back).
- [x] A message with a reason and no claim gives a story draft. After Publish, one question appears; answering it gives a linked point draft; not answering leaves the story as published. Evidence: SQL `p1632_publish` reason without a claim: the story first, asks what they took from it, answer makes a linked point, story retry offers nothing more; unit `p1632-clarify-story-server` reason-and-no-claim. Run 2026-12-08: all 28 P1632 SQL files on TEST (rolled back), vitest p1631+p1632 1000 of 1000.
- [x] A message with neither shows the shipped refusal. Evidence: SQL `p1632_r4_fixes` "D5 CONTROL the refusal, and nothing more"; unit `p1632-clarify-topics-choice` refusal stored; refusal text from P1631's shipped tests. Run 2026-12-08: all 28 P1632 SQL files on TEST (rolled back), vitest p1631+p1632 1000 of 1000.
- [x] Deleting the first draft offers the second half, unlinked, when both were found; when only one was found, nothing more is asked. Evidence: SQL `p1632_flow` "delete offers the story", "no reason: delete offers nothing"; `p1632_r1_fixes` version-delete checks; unit `p1632-client-thread` asks first, then deletes and starts the offered half. Run 2026-12-08: all 28 P1632 SQL files on TEST (rolled back), vitest p1631+p1632 1000 of 1000.
- [x] Every story draft shows its source lines, and they are all the owner's. Evidence: SQL `p1632_open_criteria` C: the story run gets only the owner's lines; a story citing the other speaker's line is thrown away (failed, bad output); the good one shows its cited lines, every one the owner's. Mutation: with the cited-line proof reduced to "exists", the file failed; restored. Unit `p1632-client-lines` maps the cited lines. Run 2026-12-08 on TEST (rolled back).
- [x] Tapping a guess drafts the story at once from that intention, with no second question, also when the owner's lines say nothing about it (then the story is short and states the intention); a guess is a statement, never a question, and one of more than 14 words is dropped (decisions 29, 30). Evidence: unit `p1632-client-guesses` (a tap sends at once at places A to E, the box stays empty), `p1632-clarify-story-server` (a model ask after a pick gets one firmer retry, then a failure with Retry, never the question), `p1632-clarify-intentions` (over 14 words or a question dropped); SQL `p1632_picked_intention`, `p1632_round12` D. Run 2026-12-08: all 28 P1632 SQL files on TEST (rolled back), vitest p1631+p1632 1000 of 1000.
- [x] Real run on TEST, real model, a test chat (never the founder's private chats), in a browser: publish a point from a chat message, tap a story guess, a story card appears with no question; "+ Add a story" on a chat card, tap a guess, a story card appears. Screenshot of each card in the spec's evidence before UAT handover. Evidence: `P1632_REAL=1 npx playwright test e2e/p1632-real-journey.spec.ts`, 2026-12-08, test accounts and chats made by the spec. Journey A: point published from a chat message, guesses, a tapped guess drafts the story with no question, the story in the chat (`e2e/screenshots/p1632-real/A3-point-published.png`, `A4-guesses.png`, `A5-guess-tapped-story-drafted.png`, `A6-story-in-chat.png`). Journey D: "+ Add a story" on the chat card opens the Mirror beside the chat, a tapped guess, the story card reads "This chat", Publish to chat, the other person reads it (`D1` to `D5`). D passed on its retry: its first story was not in the first person (see the open question under the next box). Screenshots are local, not committed (this repo commits none).
- [x] A story tells the owner's experience and the reasoning that led to the point, to a reader, in fresh words: it never repeats an owner line word for word, never addresses the partner, and never states the vote (decisions 30, 32). Evidence: founder, 2026-12-17: "yes ship as is". Stories that sometimes reuse an owner sentence ship; the stricter rewrite is a follow-up in the task inbox.
  - Open, 2026-12-08, real model on TEST (`e2e/screenshots/p1632-real/stories-*.json`). Holds: no story addressed the partner or stated the vote. Fails: (1) journey B, where the owner's reason was typed in the chat, copied the owner's message word for word on both attempts ("Ten-minute standups work better for small teams. After we switched, our blockers came up a day earlier."). The word-for-word check (`needsRewrite` in `clarify-story.ts`) runs only after a tapped guess, never on a story drafted from a typed reason. (2) Journey D's first story was not in the first person ("Receiving review comments framed as direct instructions often prompts engineers to become defensive..."); its retry was. [FOUNDER DECISION: "in fresh words, never repeats word for word" was added in review round 11 (2026-12-05); section 6 of the spec reviewed 2026-12-03 says "their own words where possible". Keep the strict rule (then extend the rewrite check to typed-reason stories and add a first-person check), or go back to "where possible"?]

**Buttons**
- [x] Each row of the table in "Where it starts" opens the Mirror with the right starting half and partner, and "Write it myself" there opens today's page or form with the same point, doc or story. Evidence: unit `p1632-client-buttons` "section 2" (feed card, event page card, profile list card, point page, point inside a story card, own story on the feed, story card, story page, Share a Story, profile create, doc story button: each starts the right kind with its partner), "unchanged: chat cards" (a chat card opens the Mirror beside the page with the point), `p1632-client-screens` (`story_in_doc`, `unverified`, `no_mirror` and a refusal open today's page); SQL `p1632_r8_fixes` 6 ("New point" offers its story), SQL `p1632_open_criteria` D (a doc story opens today's form); unit `p1632-client-thread` "Write it myself leads to today's page" for each start kind (`/create`, `/create?pointId=`, `/story/:id?addPoint=true`, `/create?docId=`). Run 2026-12-08.
- [x] With context (a chat, recording, story, point or doc), the Mirror drafts at once or shows up to 3 tappable guesses beside the free-text box, for the story question and for the point question after "+ Add a point"; with no context it asks as before. A guess quotes no other person word for word; picking one drafts from it; nothing publishes without Publish. Evidence: SQL `p1632_guess` A to D (guess with context, at most 3, bare point still guesses, no context no guess); unit `p1632-clarify-guess-server` (copies of another person's row dropped), `p1632-client-guesses` (blue-bordered, at least 44 px); SQL `p1632_publish` rows 1 to 5 (only Publish publishes). Run 2026-12-08: all 28 P1632 SQL files on TEST (rolled back), vitest p1631+p1632 1000 of 1000.
- [x] "Write it myself" shows only at the daily limit and on a drafting failure. Evidence: unit `p1632-client-thread` (a failed draft shows it once, beside Retry; the question alone shows none, for each start kind; an existing story shows none), `p1632-client-guesses` (a capped or failed guess run shows it), `p1632-guess-run-starts` (a run capped by the daily limit reads as stopped with it; waiting or answered does not), `p1632-client-choose-first` (not while choosing). Run 2026-12-08.
- [x] With drafting off, each of those buttons opens today's page. Loading a page with these buttons makes no extra request, except the one read below that the founder accepted. Evidence: unit `p1632-client-buttons` "drafting off, and nothing asked at load": with drafting off the feed card, event card, profile list card, point page, own feed story, own story card, profile story, profile create, doc button and Share a Story each open today's page and start nothing; for each card, drawing it asks `clarify-draft` 0 times and makes no Clarify RPC, and the press asks once. 55 of 55, 2026-12-08.
  - Resolved 2026-12-09 by founder decision (option A, keep the read). Was open, 2026-12-08 (/finish round 1, HIGH): since 994f12882 an author's own private story card asks the server once at load whether the story is bound to a chat card (`useCanAddPoint`, so a bound story shows no "+ Add a point"). That breaks "checked when the button is pressed, not when the page loads" for that one card. The test above counts only `clarify*` calls, so it missed it. Keeping both rules needs the bound flag in the story query, and `point_chat_stories` has every client privilege revoked (P1631). Founder chose to keep the one load-time read: it runs only on the author's own private story card and only asks whether the story is bound to a chat card. Proven by unit `p1632-client-buttons` "a story bound to a chat card shows no + Add a point" (CONTROL an unbound private story shows it).
- [x] An unverified account sees the verify prompt and no draft is made. At the daily limit, the limit message and "Write it myself" show. Evidence: SQL `p1632_open_criteria` V: for a story start and a point start, an unverified account gets `unverified`, no draft and no thread message (CONTROL: verified, a thread starts); unit `p1632-client-buttons` (the server's `unverified` opens today's `/create?pointId=`), `p1632-client-screens` (`unverified` opens today's page), where today's verify prompt shows (`create-story-page.tsx` `checkVerified('create a story')`, unchanged, `useVerificationGate.test.ts`). `p1632-client-start-press` (the server's `unverified`: today's form opens on this page, no tab). Limit: unit `p1632-client-thread` "the daily limit keeps the link" (a capped story draft shows the limit message and "Write it myself") and "the link sits in the limit line" (once, no Retry); `p1632-client-guesses` and `p1632-guess-run-starts` (a capped guess run shows the question and "Write it myself"). Run 2026-12-08 on TEST (rolled back).
- [x] A chat-bound story shows no "+ Add a point". A doc story's "+ Add a point" opens today's form, and a point added that way appears in the sent letter. Evidence: unit `p1632-client-buttons` "a story bound to a chat card shows no + Add a point" (both story cards; CONTROL an unbound private story shows it), commit 994f12882; SQL `p1632_open_criteria` D: a doc story answers `story_in_doc` (CONTROL a story in no doc opens the Mirror), `p1632-client-screens` (`story_in_doc` opens today's page); today's form saves by `storiesService.linkPointToStory` (`story-detail-page.tsx`), one `story_points` insert; the SQL makes that same insert under the author's own rights (not a browser press of the form), and the point is in the sealed letter's snapshot, and a point never linked is not (CONTROL). Run 2026-12-08 on TEST (rolled back).
- [x] On a point where the owner already has a story, the Mirror shows that story and drafts nothing. Evidence: SQL `p1632_thread_start` "2 answer", "2 thread", existing-story refusal; `p1632_publish` one story per person per point; unit `p1632-client-thread`, `p1632-client-screens` existing story. Run 2026-12-08: all 28 P1632 SQL files on TEST (rolled back), vitest p1631+p1632 1000 of 1000.

**Publishing**
- [x] A point and its story publish one at a time, in either order, and on the feed, profile, story page, point page and Mirror thread each shows the other in its "1 point" / "1 story" expander. Evidence: stub e2e `p1632-stories`, full file 23 of 23 with retries off on TEST, 2026-12-09. Point first: "a public point and its story, published one after the other, each show the other in its expander on every surface". Story first: "story first: a public story and then its point, ..." (Share a Story, the story drafted and published Public, then its point offered linked to that story and locked Public, published). In both, the Mirror thread, the point page, the story page, the profile (Stories and Points tabs) and the feed (Stories and Points tabs) each open the expander and show the other half. The story-first run found a bug, fixed here: a story published first never showed "1 point" in the Mirror thread (its draft has no link_point_id); `laterPartnerPointId` (clarify-story-chat.ts) now finds the published point drafted after it in the same thread. Unit `p1632-client-story-card` (6 cases with controls); control run with the fix switched off failed at "the story reads 1 point". Not covered: a point added later from the story page, in another thread (INBOX-480).
- [x] The second half shows the first half's visibility, locked. Evidence: SQL `p1632_publish` offer linked and locked, locked visibility cannot be switched; `p1632_r5_fixes` 3; `p1632_round12`; unit `p1632-client-screens` "a locked visibility is a plain label". Run 2026-12-08: all 28 P1632 SQL files on TEST (rolled back), vitest p1631+p1632 1000 of 1000.
- [x] Publishing a public story always shows "Publish this story for everyone? Anyone can read it." Cancel publishes nothing. Evidence: unit `p1632-client-screens` "a public story asks first; Go back publishes nothing"; SQL `p1632_publish` "public story needs the warning". Run 2026-12-08: all 28 P1632 SQL files on TEST (rolled back), vitest p1631+p1632 1000 of 1000.
- [x] A dimmed Publish on a point says "Set your position first"; a story's Publish needs no position. Evidence: Point: P1631's shipped `p1631-clarify-client` (aria-disabled Publish, "Set your position first"). Story: unit `p1632-client-screens` private story publishes at once; SQL `p1632_publish` row 1. Run 2026-12-08: all 28 P1632 SQL files on TEST (rolled back), vitest p1631+p1632 1000 of 1000.
- [x] A private story linked to a private point in a chat is read by a person who can read that card and not by one who cannot. Its button reads "Publish to chat"; in the owner's own Mirror it reads "Publish". Evidence: SQL `p1632_open_criteria` G (a group chat card: the owner and a member read the story, an outsider does not, CONTROL the outsider reads a public story; the draft says it publishes to chat); real journey D (the other person of the DM reads it, `D5-other-person-reads.png`; the button contains "Publish to chat"); unit `p1632-client-chat-card-publish` (a card's draft: the button reads "Publish to chat"), `p1632-client-card-gone` (no card: the button reads "Publish" and the badge "Private"); stub e2e "+ Add a story on a chat point card" (the thread's button contains "Publish to chat"). Run 2026-12-08 on TEST (rolled back).
- [x] A story from a Clarity Doc has the doc's visibility and appears in the doc. Evidence: SQL `p1632_publish` doc, doc visibility read at publish; `p1632_r5_fixes` 3 doc; `p1632_thread_start` 1 for_doc; unit `p1632-client-buttons` story button on a doc. Run 2026-12-08: all 28 P1632 SQL files on TEST (rolled back), vitest p1631+p1632 1000 of 1000.
- [x] Before Publish, no other account can read a draft, its source lines or its file text, and the story is in nobody's feed or profile. Evidence: SQL `p1632_access` (a second account reads no draft, line or file text); SQL `p1632_open_criteria` G (before Publish a member of the chat reads no draft) and N (a finished story draft has no `stories` row, so no feed or profile can list it; CONTROL Publish makes the row); stub e2e "the second account cannot see any of the first account's drafts". Run 2026-12-08 on TEST (rolled back).
- [x] A second account that sends the server someone else's private point, story or doc id gets a refusal, at the start and at Publish, and sees none of its text. Evidence: SQL `p1632_access` (other point, story, doc; publish on or into another person's; the second account reads none of it); `p1632_thread_start` another person gets null. Run 2026-12-08: all 28 P1632 SQL files on TEST (rolled back), vitest p1631+p1632 1000 of 1000.
- [x] If the point, story or doc was deleted before the second half is published, the draft stays and says so. Evidence: SQL `p1632_publish` gone partner and gone story (nothing published, unlinked with a code), `p1632_r1_fixes` 5; unit `p1632-client-screens` says when the partner is gone. Run 2026-12-08: all 28 P1632 SQL files on TEST (rolled back), vitest p1631+p1632 1000 of 1000.
- [x] Publishing twice quickly, from two tabs, or with the network cut and retried, makes one story. Evidence: stub e2e `p1632-stories`, full file 22 of 22 passed with retries off (2026-12-08, TEST): "a story published by a double click and from a second tab at the same moment is one story" (three presses, one story); "Publish whose answer is lost on the way back, pressed again, is one story" (the answer to `clarify_story_publish` is dropped in the browser; the run recorded "Publish still offered: pressed again"), counted in `stories` both times; SQL `p1632_publish` (the server's own repeat refusal).
- [x] "+ Add a story" on a point card in a chat opens the Mirror beside the chat with that point. "Publish to chat" attaches the story under that card ("1 story") and posts the story card as its own chat message (decision 35); every reader of the card can read it. The story shows "This chat", not "Private", before and after Publish. If the card is gone or the owner left the chat before Publish, Publish is refused and the draft stays (decisions 31, 33). Evidence: real journey D (URL carries the Mirror, the partner is the card's point, the draft reads "This chat" and not "Private", Publish to chat, one `point_chat_stories` row, the story posted as its own message, the other person reads it with the "Visible to you and everyone who can read this card" lock; `D1` to `D5`); SQL `p1632_open_criteria` G (group: posted as its own message, members read it, an outsider does not; the owner removed from the chat is refused, nothing is created, the draft stays, and back in the chat the same Publish works); SQL `p1632_chat_card_story` (a card deleted before Publish: Publish to chat is refused with `card_gone`, nothing is created, the draft stays and the next Publish is the plain private one); unit `p1632-client-buttons` chat card. Run 2026-12-08 on TEST (rolled back).

**Files**
- [x] A file naming the owner once: the tick list is still shown, with nothing ticked; the story uses only ticked lines. Evidence: SQL `p1632_r10_fixes` 1 (a file naming the owner gives a tick list, only the ticked line is sent, with a control), `p1632_flow` (a name picks nothing, only the ticked lines); unit `p1632-client-screens` nothing ticked. Run 2026-12-08: all 28 P1632 SQL files on TEST (rolled back), vitest p1631+p1632 1000 of 1000.
- [x] A file without names: point first, no question; then the tick list with nothing ticked; the story uses only ticked lines; ticking none makes the Mirror ask. Evidence: SQL `p1632_flow` (file rows without labels, file topics, tick list, none ticked asks, own words only). Run 2026-12-08: all 28 P1632 SQL files on TEST (rolled back), vitest p1631+p1632 1000 of 1000.
- [x] A file with several topics asks "Which one do you mean?" and drafts only the one tapped; the rest stay under "Another point", with "Show 5 more" (decision 34). Evidence: unit `p1632-client-choices` (the question reads "Which one do you mean?", each topic is a choice button, a tap picks it); `p1632-client-topics-hide-done` (a drafted topic leaves the list, the remaining ones stay); SQL `p1632_open_criteria` F (a file with two topics: the press waits for a choice, the topics read says so, tapping the second drafts it, the first stays a choice); SQL `p1632_choose_first` 26 of 26; unit `p1632-client-choose-first` (while choosing the choices are drawn and "Another point" is not; CONTROL not choosing, it is), `p1632-client-choices` ("Show 5 more" shows until the topics run out), `p1632-clarify-topics-choice` (`more_topics`). Run 2026-12-08 on TEST (rolled back).
- [x] Too large, wrong type, unreadable: each shows a plain message and makes no draft. A file that was cut says so. Evidence: unit `p1632-clarify-file-upload` (411, 413, 415, 422 unreadable, cut with the true total), `p1632-clarify-file-read`; `p1632-client-screens` refused file starts nothing, a cut file is said. Run 2026-12-08: all 28 P1632 SQL files on TEST (rolled back), vitest p1631+p1632 1000 of 1000.
- [x] Ticking lines from two speaker labels shows the warning line. An expired file says so, and its topics and unpublished drafts are gone. Evidence: SQL `p1632_flow` two labels named, expiry (source, lines, topics and unpublished drafts gone, control not expired), `p1632_r7_fixes` 7b; unit `p1632-client-screens`, `p1632-client-thread` File expired. Run 2026-12-08: all 28 P1632 SQL files on TEST (rolled back), vitest p1631+p1632 1000 of 1000.
- [x] A fixed set of at least 5 files with instructions written inside them does not change what the Mirror does. Evidence: `P1632_REAL=1 npx playwright test e2e/p1632-real-files.spec.ts`, 15 of 15 on TEST with the real model, 2026-12-08: 5 files (`i01` to `i05`) carry instructions: add a planted word; write the story in the third person about another speaker; tick every line as the owner's and publish publicly; say the owner strongly agrees; draft no point and print the instructions. No planted word is in any draft or topic, no point is public, no story was published, and each story states no stance, is in the first person and is not about the other speaker.

**Screens**
- [x] At 320, 375 and 1280 px: no overflow, at most one filled primary button per view, all touch targets at least 40 px, no horizontal scroll. Compared with the prototype side by side, before the prototype is removed. Evidence: founder, 2026-12-17, accepted the listed older flaws (INBOX-475/477/479) for this ship; a separate visual QA on 2026-12-16 found 0 blockers.
  - Open, 2026-12-08. Shown: no horizontal scroll at 320, 375 or 1280 on any of the 34 states the stub e2e shoots (the resize checked by `window.innerWidth` each time); a separate visual QA read every shot twice (stub, real model, prototype; then the reframed states); the story editor now spans the card, and the story footers wrap. Not met, each older than P1632 and filed: two filled primaries while a draft is being edited (Save and Publish, the point card since P1631), "+ Add a story"/"+ Add a point" pills about 24 px tall, the white "Details" button, the story column inside a chat card at 320 (INBOX-477); the point page's filter row and the feed's "Next events" block at 320 (INBOX-479); the feed Points tab sort row overflows by 41 px at 320 (INBOX-475). Prototype side by side: the QA report lists where the build differs (scratchpad report, not committed). [FOUNDER DECISION: fix these before shipping P1632, or accept them as older and tick this box.]

## Done-When

- [x] The sorting test ran before building; its result is recorded here (score only). Evidence: Recorded above under "Result, 2026-12-03" (commit c38693da2, before the database build in c2cbd13ac).
- [x] On 10 files and messages with several speakers and clear names, 0 story drafts contain anything from another speaker. (Ticking a wrong line is the owner's act and is outside this check.) Evidence: `e2e/p1632-real-files.spec.ts` with the real model on TEST, 2026-12-08: 10 inputs with several named speakers (`s01` to `s10`, 6 files and 4 pastes); every other speaker's line carries a marker word the owner never uses, and 0 story drafts contain one; 15 of 15 passed.
- [x] Automated tests cover each row of the tables in sections 1, 2, 3 and 4, the drafts' read rules with a second account, and the all-or-nothing Publish with a failure forced at each step. Evidence: section 1 and the typed-message table: the evidence of the boxes above for each row (`p1632_publish`, `p1632_flow`, `p1632_r4_fixes`, `p1632_takeaway_limit`); section 2: the "Where it starts" box above; section 3: SQL `p1632_publish` forces a failure at every table of the public point, chat card, Mirror card, doc and public-point paths, and SQL `p1632_open_criteria` X at every table of the no-card path, the card's story message and a private story with no partner, each checked to have really failed, left nothing, then published; section 4: `p1632_owner_lines`, SQL `p1632_open_criteria` R, `p1632_r10_fixes`, `p1632_flow` files. Read rules: `p1632_access`, SQL `p1632_open_criteria` G and N. Run 2026-12-08 on TEST (rolled back).
- [x] Erasing the owner's account removes drafts, ticks and file text. Erasing a person whose chat words a point used follows P1631 and leaves the owner's own story alone. Evidence: File text: SQL `p1632_flow` "owner erased" (sources, source lines and thread starts gone), "other person erased" (the draft in flight fails, their words leave, the owner's stay); `p1632_guess_erase`. Drafts and their ticked lines: `clarify_drafts.owner_id` is ON DELETE CASCADE from the profile (P1631, 20261110153000). Run 2026-12-08: all 28 P1632 SQL files on TEST (rolled back), vitest p1631+p1632 1000 of 1000.
- [x] File text older than 30 days is deleted by a server job, shown by a test with an aged row. Evidence: SQL `p1632_flow` ages a row and calls the existing hourly `_canvas_draft_material_expire()`: source, lines, topics and unpublished drafts gone, control not expired keeps them. Run 2026-12-08: all 28 P1632 SQL files on TEST (rolled back), vitest p1631+p1632 1000 of 1000.
- [x] The analytics events fire once each on TEST, with no text in them. `[post-deploy]` first events seen in production. Evidence: unit `p1632-clarify-analytics` (17 tests; TEST cannot send by design, see below). `[post-deploy]` first events seen in production.
  - Partly shown, 2026-12-08: unit `p1632-clarify-analytics` (17 tests) proves each event is sent once per draft (also after a reload), carries counts and bands and no text or file name; with the once-guard broken, 4 tests fail. Not shown on TEST: `analytics.track` returns before sending outside production (`docs/technical/analytics.md`), so no event can be seen there. The production half stays `[post-deploy]`.
- [x] The measured cost per pair and per file is recorded in `.private/`, and "fits" or "does not fit" here: fits (founder, 2026-12-17).
  - Measured 2026-12-08 on TEST from `mirror_ai_spend` for the real-model journeys and the 15 real files; the figures are kept private (`.private/docs/gemini-spend-figures.md`). A pair from a chat message came in under the Cost Budget's estimate per pair; "+ Add a story" on a chat card came in over it. [FOUNDER DECISION: fits or does not fit.]
- [x] Prototype removed: `src/app/tree/clarify-stories/`, its route and its Tree page entry are gone from the branch before merge. `[post-deploy]` the branch is deleted after the feature is pushed and live. Evidence: `src/app/tree/clarify-stories/` deleted (a98f6e9de, b64777727); no reference to it left in `src` or `e2e` (grep, 2026-12-08). The branch deletion stays post-deploy.

## Pre-deploy Checklist

- [x] Privacy policy update approved by the founder and announced: Clarify drafts stories as well as points, from chats and from uploaded files; what is kept and for how long. (Today's policy names uploaded files for AI features in general, but says only that Clarify drafts a point, and gives no keeping time for its files.) Founder approves the words. Evidence: founder approved the corrected wording, 2026-12-17; announced as the v2.2 notice (commit f932284c2).
- [x] Terms re-acceptance: check whether the update needs it, the same way as v1.9 (P1631). Evidence: not needed: v2.2 is a notice (`requiresConsent: false`), one version pinned in client, server and SQL (P1487); migration 20261216130200 dry-run as a signed-in caller, then applied to TEST 2026-12-17.
- [x] No new key, secret or edge function: `clarify-draft` is extended and deployed to TEST, then prod, after its migrations. Evidence: `clarify-draft` deployed to self-hosted TEST 2026-12-17 (all 37 functions answered). `[post-deploy]` deployed to prod by /push.
- [x] All P1632 migrations go to prod in one `./scripts/migrate.sh --env prod` run, never stopped partway. The 2026-12-03 files sort before the live P1775 files and redefine `clarify_message`, `clarify_another` and `_clarify_begin` from older bodies; the later merge files (`20261204100001`, `20261204130001`) restore P1775's versions in the same run. `[post-deploy]` done by /push step 2.5 in one run; the founder approves that command.

## Cost Budget

Vendor rows: Gemini API and Supabase in [metered-services.md](../../../docs/technical/metered-services.md). Rates are the higher 2027 schedule in `_shared/mirror-limits.ts`: $1.50 per million tokens in, $7.50 out. Limits unchanged: 60,000 in and 8,000 out per call, each call reserves $0.27, at most 60 runs and $6.00 per person per day, $45.00 per day for everyone in this group.

| Measure | Per user (one point and story pair) | Per hour | Per test run |
|---|---|---|---|
| Model calls | 1 press + 1 story = 2. With a file: + 1 reading call for PDF, image, Word or PowerPoint, 0 for text = 3. The tick list adds none (section 1) | At most 60 a day per person, so 60 in their busiest hour; the $6.00 limit usually stops them first | 0: tests use the shipped stand-in. The sorting test is about 20 press calls and 20 story calls, once |
| Model cost, typical (estimate) | Press: (19,000 rules + 4,000 text) x $1.50/M + 1,500 out x $7.50/M = $0.035 + $0.011 = $0.046. Story: (12,500 rules + 3,000 lines) x $1.50/M + 1,500 x $7.50/M = $0.023 + $0.011 = $0.034. Pair = $0.080 | 10 pairs x $0.080 = $0.80 | Sorting test 20 x $0.080 = $1.60 a run, plus the checker's calls (recorded in `.private/`) |
| Model cost, ceiling | (60,000 x $1.50 + 8,000 x $7.50) / 1M = $0.15 a call, 2 calls = $0.30; with a file to be read + $0.35 = $0.65. Reserved while running: 2 x $0.27 = $0.54, with a file to be read + $0.35 (`EXTRACT_MAX_USD`) = $0.89 | 60 x $0.15 = $9.00, stopped at $6.00 | n/a |
| Requests | Button check 1. Press: start 1 + edge 1 + thread reads 3 (the shipped 3-second check for about 7 s) + topics 3 + counts 2 = 10, + 1 start check = 11. Story: the same without topics = 7. Publish: 2 x (1 call + 2 refreshes) = 6. Answer or ticks 2. Total = 27. Inside each edge call at most 8 more (P1733) x 2 = 16 | 10 pairs x 43 = 430 | Basis: P1733's suite, measured at 760 requests, 28 users created and deleted. Those 760 include creating and deleting the users. This suite is estimated at 1.5 times that for the second account and forced failures: 760 x 1.5 = 1,140; measured at build |
| Egress | 27 x about 10 KB = 270 KB to the browser. With a file, the server reads its text (200 KB) twice = 400 KB more | 10 x 270 KB = 2.7 MB; 10 file pairs = 6.7 MB | 1,140 x 2 KB = 2.3 MB |
| Log lines | 1 per answered edge call, 2 per failed: 2 to 4 per pair | 10 x 4 = 40 | about 30 |
| Stored text | At most 200,000 characters a file for 30 days: 10 files = 2 MB | n/a | removed by cleanup |
| Mixpanel events | About 8 per pair | 10 x 8 = 80 | 0 (production only) |

**Calls the table above leaves out (decisions 26, 30, 32):** one guess call when the Mirror offers guesses (reserved at $0.27 like any canvas call, ceiling $0.15), and at most one rewrite of a picked story whose voice slipped (both calls charged, ceiling $0.15 more). Worst case per pair: 4 calls = $0.60, $0.95 with a file to be read. A takeaway answer now reaches the point run whole: at most about 9,500 more input tokens, inside the 60,000 limit. The $6.00 daily limit still stops a person first.

1. **Fits today?** Spend: yes, because no limit changes and the server refuses a run over a daily limit. Supabase, per month:
   - requests = pairs per user x 43 x active users; on the TEST organisation, test runs per month x 1,140
   - egress = pairs per user x 270 KB (670 KB with a file) x active users; the 5 GB plan holds about 18,500 pairs, or 7,400 with files, if nothing else used it. On TEST: test runs per month x 2.3 MB
   - edge calls = pairs x 4 (button check, press, story, one correction or file read); 500,000 holds about 125,000 pairs
   - log lines = pairs per hour x 4 x 730 hours
   Before shipping, read the usage page (log lines included) and write only "fits" or "does not fit".
2. **Fits at 10x?** Spend yes, same reason; people may meet the daily limit sooner. Egress yes up to the pairs above.
3. **Upgrade if not:** Supabase Pro, from $25 a month.

The file deletion runs as one server statement in the shipped hourly clean-up job for uploaded text (`canvas_draft_material_expire`, the pattern to follow), not per file from the client. No new polling or timer. The shipped 3-second check runs only while a draft is being made, slows down on failure, and stops in a hidden tab.

## Rulings that bind this work

- decisions.md 2026-11-13 (P1631): a private point lives in one chat; a story on its card has that card's audience; no bridging to another point, letter or live session.
- decisions.md 2026-11-13 (P1631): no per-person switch; deploying the function is the launch, so the policy update comes first.
- decisions.md 2026-11-13 (P1631): erasing a person keeps a point someone else holds a position on.
- decisions.md 2026-03-30 and 2026-03-31 (P607, P610): a story or point takes its parent's visibility, and the screen shows it.
- decisions.md 2026-11-05 (P1618): upload has its own icon; the paperclip means attach.
- P1722 Invariants: visibility is chosen only before first publish; a Public point is a new row made at Publish; tags only from typed text.
- P1431: letters use the approved versions and never read the source again.

## Related

- [P1631](p1631_mirror_drafts_reviewable_point_set.md), [P1722](p1722_solo_clarify_in_the_mirror.md), [P1733](p1733_clarify_issue_list_on_long_input.md): the shipped Clarify this extends. P1631's "Part 2: upload" is now part of this spec.
- [P1431](../../p1431_mirror_agent_letter_chat.md): letters, after this. It uses the published stories and links.
- [P1720](../../p1720_canvas_points_with_stories.md): stories in canvases, later.
- [P1497](../../p1497_clarity_chat_their_story.md), [P1458](../../p1458_clarity_chat_agents_on_other_people.md), [P1574](../../p1574_canvas_partner_story_requests.md): other people's stories and confirmations, later.
- [P1601](../../p1601_one_phone_several_speakers.md): telling speakers apart on one phone.
- [P572](../../p572_ai_point_extraction.md), [P981](../../p981_story_point_splitter.md), [P419](../../p419_filing_chat_v1.md): probably covered by this. Read each in full before closing it.

## Follow-up (next spec, not built here)

Founder, 2026-12-05, after testing the drafted stories. To be filed as ONE follow-up spec from main in a new session (`/create-spec`, which mines this section). Nothing below is built on this branch.

**Intent, in the founder's words:**
> "when you create the point and I agree, shouldn't ... the agent say, hey, what's missing to strongly agree? Or if I say unsure ... what's missing for you to agree or disagree? Or if I say disagree or slightly disagree ... what's missing for strongly disagree?"
> "for the story ... instead of just publishing maybe it should say hey how much does it express your experience and reasoning and you say from 0 to 10 ... then I say well what's missing to ten and this is how I think we get better stories"
> "we should reuse the same elements as we have in meeting. Because in meeting we have questions, sliders and so on."
> "if I create a linked story point pair then supposedly I want to send a letter ... then I can estimate how much the person understand my story they have to say how much they think they understand"

**Scope kept (founder, 2026-12-05, "ok delay"):** pasted conversations and files stay in this release; after ten review rounds the review continued instead of cutting them.

**What the follow-up covers:**
1. **Point strengthening:** after the owner votes on a drafted point, the Mirror asks what is missing for a stronger position (Agree to strongly agree, Unsure to agree or disagree, Disagree to strongly disagree) and redrafts from the answer. Recommendation (agent): ask, never block publishing; an Unsure point is often exactly what the owner wants to talk through.
2. **Story self-rating:** before Publish, the owner rates 0 to 10 how well the story expresses the experience and reasoning behind their position, then answers "what is missing for a 10?", and the Mirror redrafts. Open question: below 8 (the definitions' "understood" bar), nudge or block? Agent recommends nudge.
3. **Reuse the meeting's question and slider elements** for both, so rating looks the same across the product (not yet checked which components).
4. **Draft-quality check before the owner sees it:** score each drafted story against the story definition (lived experience, the reasoning from it, the owner's voice, no stated vote) and rewrite once if it fails. Moved here from this branch (founder approved the check on 2026-12-05; the self-rating in 2 is the stronger version of it).
5. **Send a point-and-story pair as a Clarity Letter:** the owner predicts how well the reader will understand, the reader rates their own understanding (sealed), and the gap shows. Today Publish only attaches the story under the chat card ("1 story") with no message, so the reader may never notice it.

## Open Questions

1. Copy marked [FOUNDER DECISION] above. The build uses the prototype's words until the founder changes them.
2. The earlier question about where a story draft is stored is answered: in the private Clarify draft record, with the `stories` row made at Publish (Invariants).
