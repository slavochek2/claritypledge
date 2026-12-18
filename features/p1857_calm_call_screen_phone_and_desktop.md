---
status: in-progress
type: story
rank: 417
workstream: live
created_date: '2026-12-16'
tags: [calls, listening-round, phone, desktop]
disclosure: public
delivery_stage: dev
pipeline_ran: [create-spec, dev, dev.2, dev.3, dev.4]
drafted_by: opus
exec_model: opus
exec_effort: high
driver: heuristic
spec_review_hash: 4d7029df5f384616cef68d0c6517eb0bbb647177470e6bfafd3db86936afc314
spec_review_vendors: [gemini, openrouter]
---

# P1857: Build the approved meeting room design into the real call screen, on phones and desktop

## Problem

**Situation:** The call screen holds a video call, the listening round, chat, Clarify, points and the call's own controls. P1844 redesigned it as a clickable prototype with fake data. The founder answered every design question over eight rounds (2026-12-14 to 2026-12-16).
**Complication:** People in real calls still get the old screen. Three parts of the approved flow also cannot run on today's server (see "Server changes").
**Question:** How do we put the approved design in front of real people without losing anything a call can do today?

> Founder framing, verbatim: "All of this exists and works. On a phone it feels crowded and people don't know what to do next. I want it to feel simple without losing anything. Simple means showing less at once, not having less."

> "rest approved, i love the new 'request to listen' and transcribe/clarify butottons ux/ui" (2026-12-16)

**Seen on prod (2026-12-17, P1871 test):** in a real call on a phone, opening Clarify took the founder out of the meeting. Done-When's "all open without leaving the call" is the fix; no separate spec.

## Appetite

Blast radius: **high**. Every call uses this screen: one-on-one, group, meeting link and event. Reversibility: medium. The screen goes back with a git revert; the database change must be one that the old and the new screen both work with. Decision density: low. The design is settled; see "Decisions already made".

## The design reference

The prototype is the visual source of truth. It is on branch `feature/p1844-compare-with-current` (commit `3f881246d`), not on main.

- Run it from that branch's worktree and open `/tree/phone-room`.
- The approved combination is `ROUND7` in `src/app/tree/phone-room/settings.ts`. Other switch values are rejected versions, not options.
- The design history is that branch's `features/p1844_phone_meeting_room_rethink_prototype.md`. Later rounds override earlier ones.
- The list of every function and where it lives is `function-map.ts` and its two companions `function-map-call.ts` and `function-map-talk.ts` in the same folder.

The prototype rebuilt some parts with fake data. Take its layout, wording and order from it, never its state code. Where this spec and the prototype differ, this spec wins.

## Decisions already made

All by the founder in P1844. Do not ask again.

| # | Decision |
|---|---|
| D1 | One room however you got in: one-on-one, group, meeting link and event calls share the same screen and the same top bar. Who sees Join, Stop, Open room, the waiting chip and the host's meeting details stays as it is now for each kind of call. |
| D2 | Phone, two people: the other person large, you small. During a round each role card sits beside its picture, never on it. |
| D3 | A group with no round: equal tiles, paged as today. During a round: the pair large and everyone else in a strip. |
| D4 | One next step at a time, in one place. On a phone it is a card above the controls. On a desktop, Request to listen and Clarify float as a pair above the bar. |
| D5 | Request to listen is one tap. In a group it first asks "Who should listen?" and lists everyone in the call, with who has opted in. A point or story is not part of asking; see "A round about a point or story". |
| D6 | Anyone in the call can be asked. A person who has not opted in sees the real principle screen when they accept, and their yes there also accepts. The asker must have opted in before the request goes out: if they have not, their tap opens the principle screen, and Opt in there sends the request. |
| D7 | Role cards appear when the request is sent. Both people then give their number, in either order, hidden until both have answered. Then straight to the sliders. |
| D8 | Before the yes: Cancel for the asker, Not now for the person asked, one tap each. From the yes on: End round in the round's header for both people, and it asks once. At 10/10 it is the filled button in the good-news card instead, and does not ask. Red is only Leave. |
| D9 | The result shows "Shared understanding" large, then one line for each person. |
| D10 | No strap on the cards. Asking, accepting and ending are buttons. |
| D11 | Everyone who opted in has a check after their name. Your own mark is always a button that opens the principle screen, also before you have opted in. |
| D12 | Chat opens over the call on a phone and beside it on a desktop, with the tabs "Meeting chat" and "Your Mirror". Opening chat never leaves the call. |
| D13 | Desktop: role cards in the bottom-right corner of the picture. The round takes the chat's place, with × back to the chat and a way back to the round. |
| D14 | Desktop: time, name and (i) at the top left, faces and a count at the top right, the controls in one rounded tray. Names stay white on a dark backing. |
| D15 | Transcribing and Recording sit at the top right, in full when something changes, then icons after 5 s that open "Call activity". Their Stop and Open room buttons are blue-bordered. |
| D16 | Desktop: Transcribe while the call is not being transcribed, Clarify in the same place while it is. Phone: Clarify always stands beside Request to listen, and offers to start transcribing when nobody is. The conditions for offering Transcribe and Clarify stay as they are now. |
| D17 | Bottom row on a phone: Mute, Camera, Chat, More, Leave. More holds transcription, recording, screen sharing where the phone allows it, devices and finished rounds. With a lost microphone, the way to ask for it again stays visible. |
| D18 | Pop out is a row in More, on a desktop only, not a button at the top. |
| D19 | One filled button at a time. While an open panel, the chat or a "Stop?" question has its own, the ask is blue-bordered. Leave, and call controls that show on or off, do not count. The prototype still breaks this in chat and in the Stop questions; the build must not. |

**Wording:** the founder approved the prototype with its wording on screen. Reuse existing production strings where a step has one; take the rest from the prototype's `copy.ts`, skipping entries only rejected versions use and lines that start with "Prototype:". `[FOUNDER DECISION: any sentence the build needs that neither source has]`.

## Founder's look, round 2 (2026-12-17)

The founder used the built screen in two browsers on one computer, at desktop size and at 370 x 674, and wrote 20 notes on screenshots. Each note is below with what it changes.

Each row says who decided it. **Founder** rows are the founder's words. **Approved** rows were the agent's answers to the founder's questions, approved by the founder on 2026-12-17; where one changes D1 to D19 or an earlier founder decision, it says so. Words the build still has to draft are shown to the founder before they ship.

**Founder's answers, 2026-12-17:** "yes to all". Every Recommended row is approved as written. D25 is (a), D29 keeps the choice in the chat and makes it visible, and every suggested wording is kept. D32 and D33 offered no single recommendation; they are read as the founder's own words ("AI transcribe", "Start AI transcription for everyone") and the suggested D33 label, which the founder may still correct. Wording with no suggestion (D23's card line, D31's sentences, D35's switch row) is drafted in the build and shown to the founder before it ships. The waiting page gets its own spec. The founder then added three notes (D38, R3, R4 below).

> Founder, round 1, still the test for every row: "Simple means showing less at once, not having less."

### Bugs to find first

| # | What the founder saw | What to do |
|---|---|---|
| R1 | Testing in two browsers on one computer (one normal, one private), a camera picture sometimes turns black by itself while the camera is still on. Both went black once while the Record panel was open. | Find the cause before changing anything: try main and this branch, two browsers on one computer and two separate devices, with and without opening Record. If this branch causes it, fix it here. If main has it too, file it as its own bug (`/create-bug`); it does not hold this spec. If it cannot be made to happen again, list the runs tried and file it as a bug with that list. No earlier fix was found in the decision log or the done specs. |
| R2 | After a reload or a first visit, a signed-in person often lands on Feed, not Chats. Founder: "At some point we changed to put chats as the main page… the person is supposed to land on the chats, right? Not feed. You can change it within this scope." | **Founder.** Signed in, every way in lands on Chats: "/" (already does), the page after signing in (`AuthCallbackPage`), the demo sign-in, both logos (the app sidebar's and the public top bar's) and "Open app". A link to a page still opens that page, so reloading `/feed` stays on Feed. Signed out is unchanged. This reverses part of P1801 (2026-12-08), which kept the logo, "Open app" and the page after signing in on Feed and left only the last one open. First reproduce the founder's path and name which way in it was. |

### The round

| # | What the founder saw | Decision |
|---|---|---|
| D20 | A person who has not opted in sees "Request to listen", taps it and gets the principle screen. Nothing said they had to opt in first. | **Approved.** For someone who has not opted in, the same button says what it does: "Opt in to ask" (founder, 2026-12-17; it must sit beside Clarify on a 320 px phone without being cut). The flow is unchanged (D6): in a one-on-one call the tap opens the principle; in a group, "Who should listen?" comes first and the principle after the pick. Opt in sends the request. |
| D21 | The ✓ and ✗ after names do not say what they mean. | **Approved.** Only your own mark can show ✗; other people show a check with the name "Opted in" once they opt in, and nothing before (D11, `call-tile-principle.tsx`), so theirs stay as they are. Your own mark, while you have not opted in, becomes a small blue-bordered word button "Opt in" (founder, 2026-12-17) that opens the principle (D11), instead of a red ✗: red is only Leave (D8). Once you opt in it is the blue check, as now. On a small tile your name is cut first; the word stays whole. |
| D22 | On a desktop a request appears in the side panel, far from where the founder looks. "Maybe here, instead of the buttons?", pointing above the controls. | **Approved; changes D4 and D13.** On a desktop the request sits where the phone has it, above the tray, in place of the Request to listen and Clarify pair while it waits: for the person asked, "Ada asks you to listen" with Accept and Not now; for the asker, the waiting card with Cancel and the 30 s reload line (see Invariants). The side panel no longer opens by itself for a request. Accept and Cancel follow D19 as the ask does: blue-bordered while an open panel or question has its own filled button. People watching are unchanged. After a reload, minimising and coming back, or a window resized across the phone width, the card is in the same place again and never in two places. The popped-out window shows a request as it does today (check what that is, and keep it). |
| D23 | Accepting sends a person who has not opted in to the principle page, with a bell line "asks you to step into the role of Listener" and a "… is transcribing" line above it. It is unclear whether they read first and then accept, or accept and then read. | **Approved.** The request card of someone not opted in says the order before they tap; the build drafts that line and shows it to the founder. On the principle page opened by Accept, the bell line is not shown, since the page is about that request, and Opt in reads "Opt in and listen" (founder, 2026-12-17). Opened from your own mark or by asking, the page is as today, bell line included while a request waits. The transcribing line stays: it is about the call, for everyone. |
| D24 | Phone, during a round: the role cards beside the pictures are thin strips with dark space above and below, while the number question below takes most of the screen, with white space. "Lots of unutilized space… make the card higher in such cases?" | **Approved.** A role card fills the height beside its picture. At 375 x 667 its job shows while the number question and while the sliders are up; it shrinks to the role alone only where the picture beside it is shorter than the job. The number question is compact: no empty band under Submit. The folded line keeps "your number is needed" whole and cuts the name first (test with a 12-letter first name at 320 px). This replaces the round-1 risk "a 375 px phone shows only the role". |
| D25 | Desktop, during a round: the number question sits at the top of the side panel with the rest of it empty. "Where should this be?" | **Founder, 2026-12-17: (a).** (a) It stays in the round panel, which on a desktop is what the round sheet is on a phone: the question, End round and later the result stay together. (b) It moves above the tray like the request (D22), and End round moves with it. Recommended: (a), because End round must sit with the question until the numbers show (D8), and (b) puts the round in two places. |
| D26 | The chat's link back to a round reads "Round 6/10 · Return →", inside the Meeting chat tab. "Should it say listening round? Should it be more filled and blue? Above the switcher?" | **Approved.** The bar moves above the tabs, so it shows in Meeting chat and Your Mirror alike. It is already a light blue bar across the panel; it gets a stronger blue and the round's name first, in every state it has today (pending, active, the result, watching): "Listening round · 6/10", "Listening round · waiting" and the same pattern for the other states (founder, 2026-12-17). It stays a bar, not a filled button (D19). |
| D27 | In the round panel × takes you to the chat; in the chat × closes it. Pressing × again and again moves between them, and nobody can tell what it does. | **Approved; changes D13.** × closes the side panel in every view it shows: chat, Your Mirror, the round, Points, and a chat thread opened in the call (which gets a ×). From the round to the chat: a "Chat" button in the round's header (today's word). From the chat to the round: the bar in D26. With the panel closed during a round, the place above the tray shows a line back to the round, as the phone's folded line does. |
| D28 | "Can I clarify within the listening round? Should I be able to?" Clarify and Transcribe leave the desktop bar during a round. | **Approved, no change.** As the approved prototype has it. During a round Clarify is two taps away on a desktop (Chat, then Your Mirror) and in the Your Mirror tab on a phone. |
| D29 | "When I click Request to listen, we had the function to pick a story or point. Is it gone?" | **Founder, 2026-12-17: keep it in the chat, made visible.** It moved on purpose: D5 and round 1's note (a), approved 2026-12-16, put a round about a point or story in the chat. Today that is "Ask about a point or story" in the chat panel's ⋮ menu, which the founder did not find. Build: "Ask about a point or story" is its own labelled, blue-bordered button in the chat panel's head, not only inside ⋮; never filled (D19). |

### Chat and Your Mirror

| # | What the founder saw | Decision |
|---|---|---|
| D30 | Your Mirror shows two × buttons: the tabs' one and the Mirror's own. | **Approved.** The Mirror's own × closes the Clarify you were reading and goes back to the Mirror tab; it is the only way to do that, so it stays as a back arrow, as the Mirror already shows below 1280 px. The tabs' × closes the panel. One × left. |
| D31 | Your Mirror after transcription started and before any Clarify: one Clarify button at the top and an empty panel; on a phone nowhere to type. "Am I not supposed to be able to speak to my Mirror agent?" | **Approved.** In that state, one or two sentences in the middle say what Clarify does, with the button under them; the build drafts them and shows them to the founder before this ships. Typing to the Mirror without a draft is not part of this spec: the Mirror can answer typed messages (P1520), but replies stay off in production until the privacy policy names the AI provider (decision log, Mirror v2). That is the founder's call, separately. |
| D32 | The button says Transcribe; the Mirror says "Start transcribing for everyone". Should it say AI? | **Read from the founder's "yes to all" (2026-12-17) as the founder's own words: "AI transcribe" and "Start AI transcription for everyone"; confirmed before ship (Done-When).** Only on the call screen: the desktop button, the Mirror tab, More's row and the Record panel's "Also transcribe". The chat's own Transcribe and the transcribe room are outside this spec. |

### Top of the call

| # | What the founder saw | Decision |
|---|---|---|
| D33 | Transcribing and Recording show as two long labels side by side on a desktop and stacked on a phone, and "Stopping…" squeezes in. "It says NAME is transcribing… but are we all transcribing? Or just one guy started?" | The facts: one person starts transcription and it transcribes everyone in the call; the founder decided on 2026-12-16 (P1853) that the full label names who started it, for 5 s. The labels stay in full on purpose while something needs attention: a warning such as no sound (two browsers sharing one microphone can cause it), or a recording starting. **Read from the founder's "yes to all" (2026-12-17) as (b), which reverses P1853's label words (2026-12-16); confirmed before ship (Done-When).** (a) keep P1853's words; (b) say what happens to everyone first: "Transcribing everyone · started by Ada". Either way, phones keep today's rules for small widths (words drop below 360 px), and the starter's own label says "you". |
| D34 | Phone: Request to listen and Clarify sit on a white card. Desktop: blue-bordered on the dark call. The founder likes both and asks whether they must match. | **Approved, no change.** Order, words and colours match; only the surface differs, as D4 decided. |

### Calling someone, and your own camera (founder's notes after round 2)

Founder, verbatim: "When you call yourself on WhatsApp, did we consider this? If there are any improvements to be made, put them also inside." And: "On mobile my own camera is zoomed in… On WhatsApp I see everything, it's zoomed out. On Clarity it's in my face." And: "On mobile specifically, I want to be granular on where I get my audio input and output: output on my Bluetooth headphones if connected, input on a Bluetooth microphone. Will we be able to do that, or not yet?" The founder's reference is a photo of WhatsApp's video call while it rings.

| # | What the founder saw | Decision |
|---|---|---|
| D38 | While a video call rings, WhatsApp shows your own camera full screen and at full brightness, the person's name and "Ringing…" small at the top, flip camera beside it, and one row of controls at the bottom. Ours dims your camera to 60% behind a large picture and name in the middle (`CallStage.tsx`, ringing). | **Founder.** On the caller's screen while any call rings (the `ringing` mode, every kind of call that rings), with your camera on: your camera fills the screen at full brightness, cropped to fill as WhatsApp does, the name and today's "Calling…" or "Ringing…" sit small at the top, and the ringing controls stay as they are at the bottom (Mute and Camera, each with its device arrow, and Cancel). No second camera button: the arrow beside Camera already switches cameras. With your camera off, today's picture and name stay. The recording upload notice stays where it is. Desktop the same, inside the call screen. Changes the Non-Goal "Do NOT redesign ringing", for the caller's screen only. The screen of the person being called is unchanged. |
| R3 | On the phone your own camera looks zoomed in compared with WhatsApp, which shows the whole view. | **Find the cause first**, on the real Android phone, against WhatsApp's front camera from the same spot. Two suspects, neither proven: (1) how this screen draws your picture: your small picture in the call crops with `object-cover`; (2) the shape we ask the camera for: every camera is asked for at most 640 x 360 (`CALL_CAMERA_CONSTRAINTS`, P1711 D5), and a 16:9 request can make a phone use a cropped, narrower view of its sensor. If (1), fix it here: your small picture in the call shows your whole picture. The ringing screen still fills the screen (D38); how much of the room it shows depends on (2). If (2), the fix changes the shape asked for, which is P1711 D5's cost decision and P1806's ground (w6, in progress): write down what was measured and hand it to P1806 or its own spec, with the founder's yes on cost. |
| R4 | On the phone, the founder wants to choose the microphone and where sound plays, for example Bluetooth headphones. | **Check what the phone allows, then say so.** Devices in More already lists microphones and, where the browser allows choosing where sound plays, speakers (`call-devices.ts`; Safari on iPhone does not allow it). On the real Android phone with Bluetooth headphones connected, in Chrome and in the Android app (the WebView app P1806 tested), record what Devices lists and whether choosing works. If a choice is listed and does not work, fix it here. If the browser offers no choice, the honest answer to the founder is "not in the browser"; routing sound through the Android app's own code is its own spec. |

### Desktop layout

| # | What the founder saw | Decision |
|---|---|---|
| D35 | Desktop, two people: two equal tiles, you on the right. The phone has the other person large and you small. "Do people expect themselves left or right? Maybe a big view, me at the bottom, and a switcher?" | **Approved; reverses the rest of P1776's equal-tile rule, for desktops.** Outside a round, wherever the phone shows the other person large and you small (D2), the desktop does too: the other person large, you small in the bottom-right corner and as Google Meet does for two people ("your self-view shows as a floating picture in the bottom-right corner"). More gets one row to switch to side by side and back (the build drafts its words and shows them to the founder), remembered on that device. Side by side keeps you on the right. During a round, two side-by-side tiles as today, so D13's cards never sit under your picture. Screen sharing and the popped-out window are unchanged. |
| D36 | The Record panel on a call whose host is on the free plan has no button, and its one line sits at the very bottom, far from the rest. | **Approved.** The line, and for the host the upgrade button, sit right under the explanation. Words unchanged (founder-approved 2026-12-14). |
| D37 | Add people: the only tab, "Invite", has a blue background and looks like a button. | **Approved.** The tab heading stays, copied from Google Meet on the founder's "copy!!" (P1820), but loses its blue background and keeps only the underline, as Meet's does. |

### Outside this spec

- **The waiting page: now in this spec, D49 (round 4).** ("Please wait until a meeting host brings you into the call"). The founder asked "were we not supposed to improve this design?". It is P1825's page, which copies Google Meet's; the prototype never redesigned it, and this spec's Non-Goals exclude the lobby. A better waiting page needs its own spec.
- **Typing to the Mirror without a draft** (D31): waits for the privacy-policy decision.

## Founder's look, round 3 (2026-12-17)

The founder used round 2 on :5800 (mostly at desktop size), spoke their notes aloud, then answered the agent's questions with "rest approved" (2026-12-17): the request goes to the right on a desktop, the opt-in words, and fix these before rounds 1 and 2 ship together. The same answer approves the drafted words (D23's card line, D31's sentences, D35's "Side by side") and × closing the panel where a point or story is chosen. Not now: dragging the chat panel wider or narrower on a desktop. A spec review (Gemini, GLM, Opus) found that the first draft of D39 and D43 still let one person's action move the other's screen; the rows below are the corrected ones, each checked against the code.

> Founder: "You cannot change my interface like that just because the other person did something."

That sentence is the test for every row here: **on a desktop, nothing on your screen moves, resizes or closes because of someone else's press.** Your own presses may change it. The phone is outside this rule: D4 gives a phone one next step in one place, and it has no room beside the pictures.

| # | What the founder saw | Decision |
|---|---|---|
| D39 | Desktop: when the other person asks, the request card replaces my Request to listen and Clarify, the pictures shrink and the screen jumps. "The other person basically changes my interface." "Listening round requests should be on the right, incoming on the right." | **Founder; reverses D22 on a desktop for everyone but the asker.** On a desktop a request to you ("Ada asks you to listen", Accept, Not now, the D23 line) is a card floating at the top right of the call area, over the pictures and left of the side panel when it is open; it is not in the layout, so no picture, tile, tray or panel moves or resizes, and whatever the side panel shows (chat, Your Mirror, a thread, Points, People, Record, More, a point-or-story choice) is untouched. The Request to listen and Clarify pair stays where it is: while a request to you waits, Request to listen brings the card's Accept into focus, since you cannot send a second request (one open round per call). Accept follows today's flow (the principle first if you have not opted in, D23), and the round then opens in the side panel because you pressed it (D13, D25). Not now, or the asker withdrawing, removes the card and nothing else. A round between two other people (a group call) shows its one line in the same floating place, never between the pictures and the tray. The asker's waiting card stays where D22 put it: it follows their own press. Accept and Not now follow D19. |
| D40 | "Opt in to ask" reads like "opt in to be asked". The marks after names: "On the picture it should say undecided, and then opted in or opted out." | **Founder; reverses D21's "nothing before" for other people's marks, and D20's "Opt in to ask".** Each picture carries a word: "Undecided" until that person answers, "Opted in" with the check, or "Opted out" after they chose Opt out (the product stores that no: the principle screen's Opt out and its "You're out of listening rounds" line). Plain grey words, never red (red is only Leave, D8). Nothing shows until the list of who opted in has loaded, so nobody flashes "Undecided" on a reload; people who cannot play (P1809's guest rules) show no word. Your own word is a blue-bordered button that opens the principle (D21). The ask button for someone not opted in says "Opt in"; on the principle screen it opens, the button reads "Opt in and ask", as Accept's reads "Opt in and listen" (D23), so the press that sends a request says so (wording drafted, shown to the founder). |
| D41 | Desktop round: "I am speaker, your job" in tiny text; I read the other person's job too, "your job" twice, and cannot tell whose is whose. Founder: "We have two cards, so we just highlight your job on the other person's card. They don't need to say I am, this is confusing. On my card I see I am…" | **Founder.** The card's job lines are written for the person facing the wearer (the lanyard card's own rule): the Speaker's card says "Explain back what I mean", which is the listener's job. So on the call screen: the other person's card names their role and shows "Your job: …" highlighted and large, which is your job, read off them; it never says "I am". Your own card says "I am" and your role, large, and shows no job (its printed job is for the other person). A person watching a round sees both roles and no job. The phone's role-only fallback follows the same words ("I am …" on yours, the role alone on theirs). The /game page's printed card is unchanged: the call tiles get their own variant. The corner card on a desktop may grow, up to a third of the picture's height, and never covers the face area at the picture's centre. |
| D42 | Desktop round panel: End round sits at the top ("weirdly positioned"); the slider is not at the bottom; "Chat" looks like something people want to click. "End has to be at the bottom, and chat has to be a back button." | **Founder; on a desktop, reverses D8's "End round in the round's header" and Acceptance Criterion 4's "from its header", and moves P1767's one fixed place from the top to the bottom.** On a desktop the round panel pins End round to its bottom edge, in the same place in every state from the yes on, including "answered, waiting for the other"; the number question and the sliders sit directly above it, so the panel fills from the bottom up. At 10/10 the good-news card's own filled End round shows instead, as today (P1767). The end question (D8) opens above the bottom button. The header's "Chat" becomes a back arrow with "Back" (its own wording, not the shared "Chat" that Points and other panels use). × still closes the panel (D27). The phone keeps End round in the round sheet's header. |
| D43 | "When I close the round, the chat has to close, but it's open." | **Founder; on a desktop, reverses UAT 3's "the side panel goes back to what the person had before the round" for your own presses.** When you close the round panel with ×, or the round ends by your own End round, the side panel closes. When someone else ends the round, your panel stays as it is, showing the ended round, until you close it: someone else's press never closes or swaps your panel. First reproduce which press the founder made. |
| D44 | "In chat we have at the top the other person's position… in the listening round it seems we didn't anymore." | **Find first.** In a round about a point where the other person has a position, check whether the round shows it as the chat does. If it disappeared, restore it; if it only shows after they share it, write that here and change nothing. |
| D45 | The popped-out window no longer opens by itself when switching to another tab. "Maybe my browser is just saving my preference." | **Find first, likeliest cause first.** By design (P1796) a window opened with Pop out and then closed is the person's no, and the window stops opening by itself until Pop out is pressed again; a window Chrome opened is also read as a no if the tab takes over 0.5 s to come back. Neither file differs from main. Reproduce the founder's sequence; if it is the Pop out rule, tell the founder in a sentence (no change); if it is the 0.5 s wait on a slow dev build, widen it here; if it is Chrome's site setting, say how to turn it back on. |
| D46 | Where a point or story is chosen for a request, × cancels the choice and goes back to the chat. | **Approved.** × closes the side panel there too, as D27 does everywhere; the choice is kept and shows again when the panel opens (P1777: a panel holding unfinished work is hidden, never unmounted). The choice's header also gets "Back", which cancels the choice and shows the chat. |

Also from this look: Devices (microphone, speaker, camera) works at desktop size (founder, 2026-12-17); R4 on the phone is still open. The founder's own TEST account is on the plan exempt list, so it records as Premium; recording follows the host's plan, so a call hosted by a second TEST account that is not exempt shows "The host's free plan doesn't include video recording."

## Founder's look, round 4 (2026-12-18)

The founder used round 3 on :5800 at desktop and phone size (twelve screenshots, 08:52 to 09:04), spoke their notes aloud and asked for each one to be steelmanned, with options and a recommendation. **Founder's answers, 2026-12-18: all twelve approved as recommended** ("rest approved"), with three additions:

- **D49:** built here, in this spec and on this branch, not in a spec of its own (founder: "doing it all on the same worktree… so I don't have to spend my cognitive effort starting other sessions and shipping other worktrees"). This lifts the Non-Goal on the lobby for that page only.
- **D51, the same for everyone:** "They will always look the same for everybody, right? … if there are three people, four people and so on, they will see the same cards even if they are not part of a listening round, correct?" Yes: one card per role, the same words, form, size and place on every screen, for the two in the round and for everyone watching.
- **D51, the Speaker's words:** the founder changed "Explain what's missing" to "Share what's missing", because it "doesn't compete with explain back". Approved words: Listener, "Explain back what they mean. Ask open questions."; Speaker, "Share what's missing. Ask questions to test understanding."

How the build reads the places where two rows meet (the agent's reading, named in the handoff):

- **The stage waits for the yes (D55, D56).** Since no card shows while a request waits, the pair is laid out large, with both cards, when the request is accepted, on a desktop and on a phone. This reverses D7's "when the request is sent" and D3's and D39's pinning from the ask on. Two others' round still moves nothing on a watcher's desktop; the cards show on the two pictures where they are.
- **"Review principle" does what it says (D47, D55).** For someone not opted in the press opens the principle at once, also in a group (D20 had the pick first). After the yes, a desktop opens the Request to listen panel; a phone sends in a one-on-one and asks "Who should listen?" in a group.
- **A waiting request in the panel (D55).** Going Back to the chat shows the bar "Listening round · waiting"; closing the panel shows the way back above the tray. Cancel puts the panel back to what it was before the request. If the other person says Not now, the panel stays and says so (D39).
- **The whole meeting-link page changes (D49),** not only its two waiting steps: the door, the name, the ask, the wait and the answers share one frame, and white to dark to white between two presses would be worse than either.

The words marked as drafts below are settled by these answers. The rule from round 3 still holds: on a desktop, nothing on your screen moves, resizes or closes because of someone else's press.

A rule the founder stated across several notes, for every panel and sheet: **information at the top, the actions at the bottom.**

| # | What the founder saw | Decision (founder, 2026-12-18) |
|---|---|---|
| D47 | "Not call the button Opt in, but Review principle." Pressing "Opt in" opens a page to read, so the label promises something the press does not do. | **Rename to "Review principle"** on the ask button, which reads "Opt in" for someone not opted in and opens the principle screen (D40). Reverses D40's "Opt in" on the ask button. Other options: keep "Opt in"; or keep "Request to listen" and show the principle first (D20's original, which the founder rejected because nothing said opting in came first). |
| D48 | The principle screen's button reads "Opt in and listen". "Does it make sense to combine it? Maybe." | **Keep it combined.** The person came to the page to listen (or to ask), so one press does what they came for; splitting it adds a press and nothing to read. Other option: "Opt in", then Accept again. |
| D49 | The two screens before the call, "Ask to join" and "Please wait until a meeting host brings you into the call", look unlike the new call screen, with a stray Clarity Pledge logo beside the sentence. The founder raised the waiting page in round 2 too. | **Built here** (founder): the call's dark stage and tray buttons, no stray logo (the loading mark beside the sentence), the inviter's name on the waiting step too. No sentence changes. |
| D50 | A camera-off picture shows a sound wave. "Before, in the middle, the letters, maybe Google Meet's style, was better." Speaking already shows on the Mute button, in the transcription pill, and as a white ring around the picture. | **Back to the person's photo or initials in the middle** (as before this spec; `call-tile.tsx` showed `PersonAvatar` there), with the white ring as the only speaking signal on the picture. Reverses the prototype's wave. Other options: keep the wave; initials with the wave under them. |
| D51 | Role cards: "I am Listener" on yours, "Your job" on theirs, in different forms. "Maybe just Speaker and Listener", "the same positioning", "their job". In a group, both cards would need the same form. Both jobs matter: "I can insist on mine, and sometimes I want to insist on the other person's." On a phone the cards are small. | **Symmetric cards: each card names its wearer's role and that role's own job, in the same size and place for everyone** (you, the other person, people watching a group round). No "I am" and no "Your job": the name tag's "(you)" says which card is yours. Drafted jobs, rewritten for the wearer (the printed lanyard card addresses the partner, which is what made D41 confusing): Listener: "Explain back what they mean. Ask open questions." Speaker: "Share what's missing. Ask questions to test understanding." Reverses D41. Other options: D41 minus "I am" (still two forms, watchers see no job); only your own job (hides the job you may want to hold them to). |
| D52 | "Why a white background on orange? Is it good?" | **The job on the card's own colour, in white, as on the printed card** (orange and blue are approved for the role cards; a white card was rejected by the founder once already). Other option: keep the white panel. |
| D53 | Desktop round panel: the shared-understanding result sits at the bottom with empty space above it; at 10/10, End round sits right under the result with empty space below. On the phone too: "the shared understanding, should it be at the top? Controls at the bottom." | **The result at the top of the panel or sheet, the question under it, End round alone at the bottom edge in every state, 10/10 included.** Reverses D42's "fills from the bottom up" and the 10/10 card's own End round (P1767). Other option: as now. |
| D54 | The number question on a phone has an empty band above it and a narrow column of text (09:04 screenshot). "Is this intended?" | **Not intended: a defect against D24** ("the number question is compact"). Fix, no decision needed. |
| D55 | Request to listen sends at once with no point or story, and the waiting card appears mid-stage and pushes the screen up. "On desktop, don't you think I need to see that on the right and be able to select a point or story?" The founder asked the same in round 2 (D29), and the visible "Ask about a point or story" button did not answer it. A round without a point or story earns no badge. | **On a desktop, Request to listen opens the side panel at a "Request to listen" view: in a group, who; then what about, with "Nothing specific" first and the chat's points and stories under it; the send button at the bottom. After sending, the waiting line and Cancel stay at the top of that panel; nothing on the stage moves.** Reverses D5's one tap and D22's waiting card above the tray, on a desktop. The phone keeps one tap for now (no room beside the pictures); the founder can ask for the same choice as a sheet. Other options: as now (choice only from the chat's button); the same choice on the phone too. |
| D56 | An incoming request floats at the top right over the video while the old round panel is still open; the founder had to close the panel, then accept. The asker's Speaker card shows at the top left before anyone accepted. "Is there a strategy behind this? Something is still off." | **With the side panel open, the request card sits over the top of the panel (not over the pictures); with it closed, at the right edge where the panel opens. Accept opens the round in that panel. No role cards until the request is accepted** (today the asker's card shows while it is pending: `call-stage-listening.ts`). Keeps round 3's rule: the panel's content is covered, never swapped. Other options: the panel switches to the request (moves your screen for someone else's press, against D39); as now. |
| D57 | Your Mirror in the call: a "← Your Mirror / Only you see this" header under the "Your Mirror" tab ("duplicate?"). Switching to Meeting chat and back loses the Clarify thread. Each Clarify is its own thread in the Mirror chat ("threads!"), but the call's tab cannot show them. And Clarify shows twice. | **The Your Mirror tab shows the Mirror chat itself: every Clarify as a thread, the newest open, kept when you switch tabs (P1777: hidden, never unmounted). No second header; "Only you see this" as one line under the tab. One Clarify button, the one above the tray; the empty tab explains it in words.** Today the tab shows only the thread named in the address (`?clarify=`), which switching tabs removes. Other options: remember only the last thread; as now. |
| D58 | On the principle page opened from a call, the "Return to call" bar at the top is blue and Opt in at the bottom is filled navy: two filled blue shapes pull against each other on the one page where the person has a real choice to make. "Maybe this is why we once thought the top bar should be green. Should we make it green?" Other pages may have the same clash. | **Not green: the bar in the call screen's own dark colour (near-black, white words and arrow, red Leave), on every page where it shows.** Green was rejected on 2026-12-16 (decisions.md, P1863) for reasons that still hold: green is only for success, and the red Leave separates from it less well. Blue there competes with the main button of every page the bar sits on, not only this one; a dark bar reads as a piece of the call (the call screen is dark) and leaves blue to the page. Keeps P1863's arrow and words, which answered the tester who missed the old bar. Reverses P1863's "in blue", so the founder decides. Other options: green (reverses P1863 and the colour rule); hide the bar on the principle page only (loses Mute and Leave while reading); as now. |

Answered from what is already decided, no new decision: **where you see yourself.** On a desktop you are on the right in both views (D35: the other person large and you in the bottom-right corner, as Google Meet does; side by side, you on the right), so your own picture is always on the right. **Badges** still work as before for a round about a point or story (Acceptance Criteria, P1767); a one-tap round has no topic and earns none (D5's accepted trade-off), which D55 makes rarer.

## Solution

Change the real call screen (`src/app/components/calls/`, `src/app/pages/chat/call/`) to the approved design, in four stages on one branch. Each stage leaves calls working.

1. **Server.** The changes below, with the old screen still working on them.
2. **Round flow.** The one-tap ask, accepting through the principle, both numbers after the yes, End round for both, no strap. On the layout people have today.
3. **Phone.** Layout, next-step card, bottom row, More, chat over the call.
4. **Desktop.** Top bar, tray, floating pair, corner cards, the round in the chat's place, Pop out in More.

Today's behaviour that the prototype did not model stays, in the new place nearest to its old one. That includes: ringing, outcome and after-leave screens, screen sharing, the waiting chip, the "Your meeting's ready" card, plan notices, reconnecting, the lost microphone, "Are you still there?", recording upload notices, the bell for people watching a round, hosts ending a round, canvas points in a round, round badges and history.

### Server changes

Checked in the latest definitions on main, 2026-12-16.

| Today | Needed |
|---|---|
| `lg_start_round` refuses a request without the Speaker's number. | `p_speaker_rating` may be NULL. Then the first check starts with both answered fields false and no hidden number stored. A request with a number works as it does now. Keep the same six arguments, so there is exactly one `lg_start_round` (a second version broke calls before: P1748). |
| `lg_submit_rating` refuses the Speaker, and refuses the Listener while the Speaker's number is missing. | Either person can answer first, once. The first answer is stored hidden, and the reply and the published row show only that they answered. The numbers are revealed in the same transaction as the second answer. |
| `lg_start_round` refuses unless both people opted in. | Only the asker must have opted in to ask. Both must have opted in to accept. Outside events this check sits in `_lg_assert_chat_pair`, which accepting, rating and the sliders also use: relax it for asking only. Its other checks (membership, a block between the two, the server switch) still apply to asking. |
| `lg_end_round` refuses the Listener before the numbers are revealed. | Either person can end a pending or active round at any time. Ending before the reveal still cancels the round and deletes the hidden numbers. The host can still end any round. |

`call_listening_checks` already has separate `speaker_answered` and `listener_answered` fields.

**Answering a request on the principle screen.** The real screen has Opt in, Opt out and a way back, and the server treats Opt out differently in events and in other calls. So, from a request:

- Opt in saves the yes, then accepts. If the request is gone by then, or accepting is refused, say so.
- Opt out declines the request first, then saves the no.
- Going back leaves the request waiting.

**A round about a point or story.** The only place to pick your own public story or a canvas point today is the old ask panel, which D5 removes. The server cannot add a topic to a round that has started. D5 says points and stories belong in the chat, so the chat keeps:

- "Ask … to listen about this" on a point, as today, and now also on a story.
- A way to open today's topic picker, with canvas points and your own stories, including the step that asks for your position first.

A round without a topic earns no badge, as today.

## Invariants

- Nobody, host included, can read another person's number before both have answered: not in the interface, not through the API, not over Realtime (2026-12-02, P1725).
- Shared understanding is the lower of the two numbers.
- No round becomes active unless both people opted in.
- Nothing a person can do in a call today disappears. Places may change.
- A page loaded before the deploy can finish a round with someone on the new screen, whoever asks. One known exception: someone on an old page who has not opted in does not see the request. Their old page cannot be changed, so the asker's waiting card always has Cancel and, after 30 s, says the other person may need to reload. `[FOUNDER DECISION: wording]`
- No open round is ever one that neither person can end.
- A round survives minimising, a reload and a reconnect.
- Notices that can appear during a call are drawn inside the call screen, and the call buttons never shrink or leave it (2026-12-14, P1845).
- A panel holding unfinished work is hidden under an overlay, never unmounted (2026-12-04, P1777).
- On a phone an opened point shows in full (2026-12-14, P1843).
- Clarify opens only through `pressClarify` with `onOpened` (P1846).
- Every Stop that ends a transcript or recording for others asks first (2026-12-04, P1783).

**Reversed on purpose.** 2026-12-04 (P1776) says every game call uses equal tiles with no one-on-one layout, and that the principle button sits on the tile. D2 and D11 replace those two points, and round 2's D35 replaces the equal tiles for two people on a desktop outside a round. The rest of that decision stands. Record the reversal in `docs/decisions.md` when this ships.

## Risks / Non-Goals

| Risk | Label | Note |
|---|---|---|
| A change to the rating functions leaks a hidden number | MITIGATE | Server tests read the round as the other person, the host and a watcher after the first answer, in both orders, in the replies, the tables and Realtime |
| An old page and the new screen meet in one round | MITIGATE | Keep old request shapes working; test an old client against the new server |
| A function was lost because the prototype never had it | MITIGATE | Make the list again from main before building; the prototype's copy of it is older than main |
| Other open work changes the same files: P1853 (recording screens), P1809 (guests), P1806 (portrait video) | MITIGATE | Check their state first and build on what has shipped |
| Emulation hides a button cut off by a real phone's browser bar (P1830) | MITIGATE | Real Android check before ship |
| People who are not opted in get requests from anyone in an event call | ACCEPT | Founder decision D6; one open round per call limits it, and Not now is one tap |
| On an old page, a Listener who answers first keeps seeing the form until the Speaker answers | ACCEPT | The round still completes; only pages opened before the deploy |
| One-tap rounds have no topic, so fewer rounds can earn a badge | ACCEPT | Follows from D5; a topic round is still one step away in the chat |
| While the slider is up, a 375 px phone shows only the role on each card, not its job | REPLACED | Round 2, D24: the job shows at 375 x 667 |
| Cards may still cover faces on a desktop | DEFER | Judged on a real call after ship, as agreed in P1844 round 6 |

**Non-Goals**

- Do NOT change `/live`.
- Do NOT change what recording or transcription captures, uploads or stores.
- Do NOT change calibration or badge rules.
- Do NOT redesign ringing, the lobby, or the screens after a call. Two exceptions: round 2's D38, the caller's screen while it rings, and round 4's D49, the look of the meeting-link page (not who is let in, or how).
- Do NOT import anything from `src/app/tree/` into production code.
- Do NOT build the rejected versions or a switch between designs. The layout switch in D35 is a viewing choice for people, not a switch between designs.
- Round 2 reaches outside the call screen in two places only, on the founder's word: where signed-in people land (R2) and the Add people dialog's tab bar (D37).

## Acceptance Criteria

Each is checked on a phone size and a desktop size unless it names one, with two real signed-in people in a call. Asking in a group uses three real people. The 6 and 14 person checks use the call test page with fake people.

- [x] For someone who has opted in, one tap on Request to listen sends the request in a one-on-one call; in a group, one tap picks the person and one sends it. For someone who has not, Opt in on the principle screen sends it. *Evidence: e2e/p1857-calm-call-screen: one-on-one and three people.*
- [x] A person who has not opted in can be asked. Opt in starts the round, Opt out declines it, going back leaves it waiting. Checked in an event call and in a one-on-one call. *Evidence: one-on-one in p1857-calm-call-screen, event call in p1857-round-topics.*
- [x] After the yes, either person can answer first. The first one waits and sees no number from the other; both numbers appear together after the second answer. *Evidence: both orders in p1857-calm-call-screen and on the server.*
- [x] Once the request is accepted, either person can end the round from its header, before and after the numbers appear, and is asked once. *Evidence: p1857-calm-call-screen; every point on the server in p1857-one-tap-rounds.*
- [x] Reaching 10 and 10 shows the good news. In a round about a point that can earn a badge today, the badge is earned. *Evidence: p1857-calm-call-screen; the badge in p1857-round-topics.*
- [x] A round can be started about a chat point, a chat story, an own public story that is not in the chat, and a canvas point. *Evidence: p1857-round-topics, all four.*
- [x] On a phone, chat, Clarify, points, people, devices and transcription all open without leaving the call. *Evidence: p1857-calm-call-screen; Clarify and transcription at 375 px in p1846-clarify-in-call.*
- [x] Transcribing and Recording show at the top right, shrink to icons, and can be stopped from there after one question. *Evidence: p1711-chat-calls, p1799-studio-recording, p1799-machine-checks.*
- [x] On a desktop, Request to listen, and Transcribe or Clarify, sit above the bar, and Pop out works from More. *Evidence: p1846-clarify-in-call, p1796-floating-window.*
- [x] With 3, 6 and 14 people, a round shows the pair large, and everyone else can be found in the strip or under People while the round stays open. *Evidence: three real people in p1857-calm-call-screen; 6 and 14 in p1857-call-layout and pictures.*
- [x] In every round-1 state listed in Done-When, at most one filled action button shows (counted as in D19). Round 2's states have their own box. *Evidence: counted in every state at seven sizes in p1857-call-layout.*

## Done-When

- [x] A list of every function of the call screen, made from main at build time, shows where each one is in the new screen and in which kinds of call, and each was used in a test. *Evidence: docs/technical/call-screen-functions.md.*
- [x] Server tests pass for both answer orders, for a request with and without a number, for a person who has not opted in, and for ending by either person at each point. *Evidence: integration/p1857-one-tap-rounds 11/11.*
- [x] Server tests show that a blocked person still cannot be asked, and that only one `lg_start_round` exists. *Evidence: same file; in an event call too.*
- [x] Server tests in both answer orders show the first number cannot be got by the other person, the host or a watcher before the reveal: not from a function's reply, the round, check and hidden-number tables, or a Realtime message. *Evidence: same file, with a control that the number is readable after the second answer.*
- [x] The old built page, not only its requests, completes a round with the new screen, with each side asking once and the Listener answering first once. *Evidence: main's build against the new screen in one real call, 3/3.*
- [x] Existing call tests pass. A test changed because the design changed names the decision (D1 to D46) that changed it. *Evidence: 80 call test files 1515/1515; real calls p1711, p1725, p1776, p1778, p1796, p1799, p1825, p1843, p1846.*
- [x] Screens at 320, 375 and 1280 px are reviewed by a separate visual check in these states: no round, asked, numbers hidden, sliders, 10/10, chat open with a draft typed, Record panel open, a Stop question open, sharing the screen, group in a round. Pass means no open layout problem; anything left is written down. *Evidence: 76 pictures read by a separate reviewer; what is left is under Known and left as it is.*
- [x] On a real Android phone, the next step and the call controls are fully visible in each round state of a real call. `scripts/phone-check-android.mjs` measures only marked elements and does not play a round, so mark both and drive the call to each state. — Checked in Chrome on a real Android phone (643 px visible of 699 px `100vh`) in a real call played against a second person: before a round, asked, waiting, number needed, answered, sliders, the end question and 10/10. In each, the step's buttons and every call button are whole, on top and inside what the phone shows. With Chat or More open the sheet covers the call buttons, as designed (D12).
- Release day: someone asked by a new page while their own page is still the old one keeps seeing the number's form after sending it, until the other person answers or they reload. The number is saved.
- On a phone held sideways, someone who is not in the running round does not see their own tile, and with it the way to their principle choice, until they turn the phone back or the round ends.

### Round 2 (founder's look, 2026-12-17)

The founder answered and approved round 2 on 2026-12-17. Each box is checked at 320 px, 375 px and 1280 px with two real people unless it says otherwise.

- [x] The founder approves, or changes, before this ships: the words the build drafts (D23's card line, D31's sentences, D35's switch row), D33's label and D32's "AI transcribe", both read from "yes to all" rather than said, and the plain answer for R4. *Evidence: founder, 2026-12-17, "rest approved" after the agent listed the drafted lines and recommended yes; the R4 answer is held by the R4 box.*
- [ ] R1: the black camera has a cause named from a run that shows it, on main or this branch, and is fixed here or filed; or the runs tried are listed and it is filed as a bug with that list.
- [x] R2: the founder's path is reproduced and named. Signed in, "/" on a cold load, the page after signing in, the demo sign-in, both logos and "Open app" each land on Chats, each with a test; signed out still lands on Feed. *Evidence: the path was the page after signing in, whose default was Feed (fresh private window). e2e/p1857-signed-in-lands-on-chats 5/5 (email link, "/" cold, sidebar logo, top-bar logo and Open app, signed out unchanged; no account error painted on the way); demo sign-in in p1762-demo-login-page.*
- [x] D20: someone not opted in sees the new wording, whole beside Clarify at 320 px; in a one-on-one call one tap opens the principle and Opt in sends the request; in a call of three, the pick comes first. *Evidence: calm-call-screen e2e (Opt in to ask, principle opens, Opt in sends) 13/13; layout e2e at 320x568 with Clarify, neither cut; the pick first in a call of three in p1857-calm-call-screen unit tests.*
- [x] D21: your own mark reads the word while you have not opted in, is blue-bordered not red, and opens the principle; at 320 px your name is cut before the word. Other people's marks are unchanged. *Evidence: p1857-round2 unit tests (OptInMark) and the 320 px screenshots, name cut first.*
- [x] D22: on a desktop the request (asked) and the waiting card with Cancel (asker) sit above the tray; the side panel stays as it was; after a reload, minimise and a resize across the phone width each is in one place only. *Superseded on a desktop for the person asked by D39 (round 3). Evidence: real-call e2e p1857-calm-call-screen 13/13 and p1857-round2 5/5 (request above the tray, its own row keeps the panel, Accept blue-bordered with the chat or More open); layout e2e 78/78; p1857-round-in-view unit tests for reload, minimise and resize.*
- [x] D23: opened by Accept, the principle page shows no bell line for that request and its Opt in reads the new words; opened from your own mark it is unchanged; the request card says the order. *Evidence: p1857-calm-call-screen unit tests, including the wording clearing when the asker cancels; e2e accept-order line.*
- [x] D24: at 375 x 667 during the number question and the sliders, each role card shows its job; at 320 px the folded line keeps "your number is needed" whole with a 12-letter name; no empty band under Submit. *Evidence: layout e2e: the job at 375x667 in both states, no cut job at five sizes, the folded line at 320 px with a 12-letter name, at most 32 px under Submit.*
- [x] D25, D29: built as the founder answered. *Evidence: p1857-round2 unit tests and the desktop round e2e (Ask about a point or story row).*
- [x] D26, D27: × closes the panel in chat, Your Mirror, the round, Points and a chat thread; "Chat" leads from the round to the chat and the bar, above the tabs, leads back in each round state; with the panel closed in a round, the line above the tray leads back. *Evidence: p1857-round2 e2e desktop round walk; unit tests p1857-round2-chat-ways-back (one way back on each tab) and p1857-round2-shell-close (× and Chat also while loading, failed or gone).*
- [x] D30, D31: one × in Your Mirror and a back arrow out of a Clarify; while transcribing and before any Clarify, the tab shows the founder's sentences above the button. *Evidence: p1857-round2 unit tests (MirrorTab) and e2e screenshots.*
- [x] D32, D33: built as the founder answered, in every place D32 lists. *Evidence: p1857-round2 and p1783 unit tests; tooltip and the call screen's announcement read the same words (p1857-round2-d33-words, p1711-founder-1126).*
- [x] D35: a desktop call of two, outside a round: the other large, you small bottom-right; More switches to side by side and back, and the choice survives a reload; in a round, side by side with each card clear of the other picture. *Evidence: p1857-round2 e2e (spotlight, side by side, survives a reload, both pictures playing); p1857-duo-layout unit tests, the switch only where the room stage is drawn.*
- [ ] D38: calling with the camera on, your camera fills the screen at full brightness with the name and status small at the top and today's ringing controls at the bottom; calling with the camera off shows today's picture and name. Both seen on the real Android phone and at 1280 px.
- [ ] R3: the zoomed-in camera has a cause measured on the real phone against WhatsApp. If it is this screen's drawing, your whole picture shows; if it is the camera shape, the measurements are handed to P1806 or a new spec and the founder is told.
- [ ] R4: what Devices lists and does on the real Android phone with Bluetooth connected, in Chrome and in the app, is written here; anything listed that does not work is fixed; the founder gets a plain answer.
- [x] D36, D37: the free-plan line, and the host's upgrade button, sit under the explanation; the Invite heading has no blue background. *Evidence: p1857-round2 e2e (plan line under the explanation, strict) and p1820 unit tests.*
- [ ] At most one filled button (D19) in each new state: the request and the waiting card above the tray with the chat open and closed, your own Opt in word, the Mirror's explanation, the round line above the tray, both D35 layouts, the Record panel for host and guest, Add people, the ringing screen with the camera on and off. Seen by a separate visual check at the three sizes, and on the real Android phone for the phone round states.

### Round 3 (founder's look, 2026-12-17)

Desktop boxes at 1280 px with two real people; phone boxes at 320 px and 375 px. A test changed for a round-3 decision names it (D39 to D46).

- [x] D39: with the side panel closed, and again open on each of chat, Your Mirror, a thread and People, the other person's request appears as the floating card; the bounding boxes of the stage, every picture, the tray, the pair and the panel are the same before, during and after (within 1 px); Request to listen focuses Accept while it waits; Not now and a withdrawal leave the panel as it was, typed chat text included; Accept opens the round in the panel. A group round between two others shows its line in the same place with no box moving. The asker's card and the phone are unchanged. *Evidence: real-call e2e `p1857-round3` (panel closed, chat with typed text, Your Mirror, People, a round's thread: boxes of the stage, pictures, tray, pair and panel equal within 1 px; Request to listen focuses Accept; Not now keeps the panel and the text; Accept opens the round in the panel), unit `p1857-round3-panel` for a withdrawal; round 3 review: the floating card ends left of the open chat panel, a point-or-story choice stays through a request and its withdrawal with no box moving, and with the round panel closed the other person's End round moves nothing (`p1857-round3`); the group round between two others box for box in the gate fixture (measured by hand, no committed test) and in the three-person call (`p1857-calm-call-screen`, D3/D5, after D39); asker's card and phone: `p1857-calm-call-screen`, `p1857-round2`, `p1857-call-layout` unchanged. Six suites 116/116 on 2026-12-18.*
- [x] D40: other people's pictures read "Undecided", "Opted in" with the check, and "Opted out" after an Opt out; nothing before the list loads; people who cannot play show no word (none can: held accounts play rounds, Round 3 findings); your own "Undecided" opens the principle; the ask button reads "Opt in" and the principle screen it opens reads "Opt in and ask"; whole at 320 px with a long name cut first. *Evidence: real-call e2e `p1857-round3` D40 (Undecided, Opted out after an Opt out, Opted in; "Opt in" opens "Opt in and ask"); unit `p1857-round3-opt-in-words` (nothing before the list loads, unit-tested only; own Undecided opens the principle; your own word changes with the press, never "Undecided" on the way); `p1857-call-layout` "Opt in" and Clarify whole at 320 px, the name cut first. Guests: no case, since held accounts play rounds (Round 3 findings).*
- [x] D41: as the listener and as the speaker, the other card shows "Your job: …" with your job and no "I am", and your card shows "I am" and your role with no job; a watcher sees roles only; the role-only fallback at 320 px uses the same words; /game's card is unchanged (its tests pass untouched); the corner card never covers the picture's centre. *Evidence: unit `p1857-round3-role-cards` (each reader, the 320 px fallback, the desktop tile); `p1857-call-layout` role cards uncut at 320, 375 and 390 px; /game's card files unchanged against main and `p1706-role-cards`, `p1696-game-page` 7/7 untouched; corner card 0.18 to 0.33 of the picture's height at 1280 and 1024 px, never over its centre (gate fixture, measured by hand); round 3 review: no corner card cut at nine window sizes from 1024 x 600 to 1920 x 1080 (gate fixture, by hand), the job shown from 1280 x 720 up with the panel open and the role alone below.*
- [x] D42: on a desktop End round sits at the panel's bottom edge in the same place in each state (number question, sliders, answered and waiting, result), with the question above it; 10/10 shows its own End round; "Back" in the header shows the chat; × closes the panel; the phone is unchanged. *Evidence: unit `p1857-round3-panel` (footer on a desktop, question above it, phone and outside-a-call keep the header); real-call e2e `p1857-round3` D39/D42/D43 and "your own End round"; gate fixture, measured by hand: End round at y=740 (1280 px) and 708 (1024 px) in the number question, waiting and sliders alike; 10/10 shows its own End round.*
- [x] D43: your × and your End round close the side panel; the other person's End round leaves your panel showing the ended round, with no box moving. *Evidence: real-call e2e `p1857-round3` ("Ben's End round leaves Ada's panel on the ended round", "your own End round closes your panel"); unit `p1857-round3-panel` D43 (the pair, the Chat button and the row above the dock held).*
- [x] D44, D45: what was found is written here with the run that showed it, and fixed if our code caused it. *Evidence: Round 3 findings below; D44's chat-point owner row asserted in `p1857-round-topics`; D45 by P1796's design, `p1796-floating-window` 36/36.*
- [x] D46: × in the point-or-story choice closes the panel and the choice is still there when the panel opens; "Back" cancels it and shows the chat. *Evidence: real-call e2e `p1857-round3` D46; unit `p1857-round3-panel` D46.*
- [x] At most one filled button (D19), seen by a separate visual check, in: the floating request card over each panel view, the group round line, the three opt-in words and your own "Undecided", the two D41 cards, the round panel in each state with End round at the bottom, and the point-or-story choice. *Evidence: the third screenshots-only pass (one reviewer, 1 of 1 report) counted the filled buttons on each of 13 real-call desktop screens (`e2e/p1857-round3`: the floating request with the panel closed and over chat, Your Mirror, People and a thread; the round panel, the result, the ended round, the end question, the choice; the opt-in words and "Opt in and ask"): at most 1 on every screen. The group round line, the D41 cards and your own "Undecided" in the gate fixture: second pass, no defect. Its other notes are listed for the founder in Round 3 findings.*

### Round 4 (founder's look, 2026-12-18)

Desktop boxes at 1280 px with two real people unless they name more; phone boxes at 320 px and 375 px. A test changed for a round-4 decision names it (D47 to D58).

- [ ] D53: on a desktop and a phone, the result stands at the top of the panel or sheet, the question under it, and End round alone at the bottom edge, in the same place in every state from the yes on (number question, answered and waiting, sliders, 10/10). At 10/10 it is the filled button and asks nothing; before that it asks once.
- [ ] D54: on a phone the number question has no empty band above it and its text uses the sheet's width, at 320, 375 and 390 px.
- [ ] D51, D52: both cards name the role and that role's own job, in white on the card's colour, the same words, size and place for the speaker, the listener and a watcher (checked on three people's screens in one call); no "I am", no "Your job", no white panel; role alone only where the picture is too small for the job, the same on both cards; /game's card unchanged.
- [ ] D55: on a desktop Request to listen opens the panel: who (in a group), "Nothing specific" first, then the chat's points and stories, the send button at the bottom. After sending, the waiting line and Cancel are at the top of the same panel and no box of the stage, pictures or tray moves. The phone keeps one tap.
- [ ] D56: with the panel open the request stands over it and over no picture, the panel's content unchanged under it; with it closed, at the right edge. Accept opens the round in the panel. No role card, and no re-laid-out picture, on any screen until the yes.
- [ ] D57: Your Mirror shows the Mirror chat: two Clarifies are two threads, the newest open; switching to Meeting chat and back keeps the open thread and typed text; one header, "Only you see this" once, one Clarify button on the desktop screen.
- [ ] D47, D48: the ask button of someone not opted in reads "Review principle" and opens the principle, also in a group; "Opt in and listen" stays one press.
- [ ] D50: camera off shows the photo or initials, with the white ring while that person speaks and no sound wave.
- [ ] D58: the call bar is near-black with a red Leave on every page where it shows, the principle page included.
- [ ] D49: every step of the meeting-link page has the call's dark look and round tray buttons; no logo beside the waiting sentence; the inviter's name on the waiting step; asking, waiting, cancelling and being let in work as before.
- [ ] At most one filled button (D19), seen by a separate visual check, in each new state above.

### Round 2 measurements

- **R1, runs so far (not reproduced).** Four two-person calls in two browsers on one computer, each through the same steps: side by side, Record opened by each person, one person's panel covering the other's, minimised and restored, and a resize back to desktop. This branch on :5800 and main on :5001, each with Chrome's stand-in camera and with a virtual (OBS) camera. In every step both pictures stayed live and unpaused, with brightness unchanged (42 to 45 of 255), and none turned black. Not yet tried: the computer's built-in camera, and two devices; both need the founder. If those do not show it either, R1 is filed as a bug with this list.
- **R3, R4 and D38 on the phone:** not measured yet. No Android phone was connected during the build (`adb devices` empty).

### Round 3 findings (D44, D45, and what the build found)

- **D44, the other person's position above the point: not gone for a point from the chat.** In a round about a chat point where the other person has a position, the Listener's round card shows the owner row with that person's name and position, as the chat's card does (`e2e/p1857-round-topics.spec.ts`, "a point from the chat", which asserts the row and saves `desktop-d44-point-owner.png`). A **canvas point** never had that row in a round: the round card is fed by the round-topics read, which has no owner position for canvas points. Adding it needs a server change, so it waits for the founder. On a window 700 px high or less the topic folds to one line, as P1767 decided, and the row shows when it is opened.
- **D45, the popped-out window not opening by itself: by design, not caused by this branch.** P1796's rule (`use-floating-window.ts`: the rule in lines 5 to 10, `RETURN_GRACE_MS = 500` at line 26): a window opened by Pop out and then closed is the person's no, and a window Chrome opened is also read as a no if the call tab takes over 0.5 s to come back; either turns opening by itself off until Pop out, now in More, is pressed again. `p1796-floating-window` passes 36 of 36 on this branch. Also seen: Chrome's site setting allows automatic picture-in-picture only for the live site, not for a local dev server, so on `localhost` it never opens by itself.
- **Guests:** D40's "guests show nothing" has no case to apply to. P1809's held accounts may play listening rounds: every round and opt-in function is on the guest allowlist (`_held_functions`, `20261216090000_p1809_guests_told_of_recording.sql`), so a guest's picture carries a word like anyone else's. A guest is in a meeting's chat call, which reads the no answers from `chat_listening_optins` (on the guest table list); the new `lg_get_opted_out_users` serves event calls only, which guests do not join, so it needs no allowlist entry.
- **Round 3's visual check (three passes, one reviewer each, screenshots only, 3 of 3 reported; this bullet is the first two):** the first pass found, and the build fixed, four defects: the floating request card cut a point card's position buttons at the right. Widening the card to 24rem (the panel's content width) hid it only for a point with no owner row; the real call's point, with D44's owner row, was still cut by 6 px. The cause was that the buttons took the window's desktop sizes, because only the chat panel was marked a narrow column (P1711). The round card is now a narrow column on every window, so its point card keeps the phone layout as it does in the panel (`e2e/p1857-round-topics`, "a point from the chat", fails with 8 cut parts when that is turned off); a point or story loading late pushed Accept down in the floating card (it now keeps one height when it has a topic; `e2e/p1857-call-layout`); "I am Speaker" wrapped and was cut on a 320 x 568 group's 28 px rows (one line there now); and a camera-off sound wave sat on the name in those rows (shown only where it clears the name, checked in the pair test). It also caught the gate fixture's point-or-story phase crashing (the fixture's own wiring after D46). The second pass found no defect. Its design notes for the founder: a one-on-one call's small own picture shows the check alone (about 80 px wide, the word needs 81 px; as before); at 320 px your own name shortens to "(you)" so the word stays whole (D40's rule); a group pair's 28 px rows show roles without the job (D24's fallback); and while a point or story is chosen, "Request to listen" shows above the tray (blue-bordered) and as the choice's send button (filled), as before round 3.
- **The third pass's notes, for the founder (none breaks D19):** with People or a round's thread open, Accept in the floating request is blue-bordered (the rule is "a side panel is open", from round 2, which assumes the panel has the filled button), so that screen has no filled button; a toast at the top of the call covers the floating card's top edge for its few seconds (seen with "Listening round cancelled." from the test's previous withdrawal); the transient "Say why out loud" covers your own word on your picture while it shows; and, older than round 3, the grey "… ended the round" note reads like a disabled field, the end question has a second "End round", and "Not now" and "Keep going" are grey text (44 px tall).
- **Found while building D43 in a real call:** someone else's End round moved three things on the other desktop, all now held until your own press: the stage dropped from the round's side-by-side pair back to one large picture; the row above the dock emptied, so the stage grew 52 px taller; and the Chat button turned into "Close chat". The row above the dock now keeps its height when empty (it is empty while your round shows in the panel). A Not now also closed the asked person's own chat panel in the first build of D43; only your own End round of a running round closes it now (the server stores an End round before the numbers as `cancelled`, the same word as a withdrawal, so the rule reads whether the round was running).
- **Round 3's code review, first round (Gemini, GLM, Opus and a criteria reviewer, 4 of 4 reported), fixed:** the event call's no answers also returned a preparation's no for people who never entered the room, against P1336's private preparation answers; `lg_get_opted_out_users` now returns room members only (`20261217180415`), whose answers the room roster already shows (P1114). Someone else's request, its withdrawal, or two other people's round cleared and hid a point or story you were choosing, against D39; it now stays. Request to listen with a kept choice (D46) sent a request about nothing; it opens the choice. With your round panel closed, or on the chat, the other person's End round re-laid out your stage, and a round reopened later pinned its pair again; the pair now stays until your own panel changes, then is let go for good. A desktop corner card cut its job at 1024 to 1180 px with the panel open; it shows the role alone there. With a request waiting and you not opted in, "Opt in" now opens the principle ("Opt in and listen"); opted in, it focuses Accept and pulses it, since a mouse press shows no focus ring. Your own word said "Undecided" while an Opt out was on its way, and a reset answer kept "Opted out"; both fixed. Not fixed, disproved: a desktop watcher does not see two bells (the panel's bell, WatcherBell, is phone-only); hiding the floating card's bell while watching was tried and reverted, since it left no bell (caught by e2e p1857-call-layout).
- **Round 3's code review, second round (Gemini, 1 of 1 reported), fixed:** a point's or a story's own Start was swallowed while a choice was kept (the kept choice opened instead); it asks about that point or story again. The pair kept after someone else's End round did not count switching to Your Mirror, People or Record as your panel changing; it does now (the hold moved to `use-room-parts.ts`, where those panels are known). An ended round that dropped out of the list could pin its pair again; it is let go for good. The Accept pulse respects reduced motion. Disproved: Request to listen with a kept choice opening nothing (it opens the panel, `use-listening-game.ts` openDraft); by design: opting in after an Opt out shows "Opted out" until the server has the yes, since a yes counts only once written.
- **Round 3's code review, third round (Gemini, 1 of 1 reported), fixed:** the kept pair still missed Your Mirror opened over a thread, the point-or-story choice, More and the who-listens question as your panel changing; the panel's state is now compared as one key of everything it shows. Disproved: a point's Start leaving an old choice behind (a sent request clears it), and a render gap releasing the pair (the open round and the list are one array).
- **Round 3's code review, fourth round (Gemini, 1 of 1 reported): FINISH** (receipt written; 20 serious or medium findings over four rounds, 18 fixed, 2 for the founder above). Written down, not fixed: your own End round leaves the kept pair unmarked, so a refreshed round that lost its `ended_by` could pin it again (no read path does that today); the panels' cover expression in `use-room-parts.ts` has no test of its own. By design: the principle screen is an overlay, not the side panel, so opening it does not release the kept pair.

### Known and left as it is

- A round ended before both numbers are in leaves no line in the chat (it is stored as cancelled), as before.
- In a group or circle chat, leaving turns a yes into a no on the server (P1748, P1800), so a person who left and was added again reads "Opted out" until they answer again. Telling the two apart needs those leave functions to clear the answer instead; that is a server change for the founder to decide.
- In an event call, a person who said no only in their preparation, and never entered the room, reads "Undecided" (P1336 keeps preparation answers private).
- On a desktop below about 1280 x 720 with the panel open, the other person's corner card shows their role alone, without "Your job", because the job does not fit a third of the picture (D41's limit).
- After the other person's End round, a desktop keeps the pair large until your own panel changes or you ask, also while two other people play a round later (letting it go then would move your screen for their press). Opening or closing Points inside the chat does not count as a change: it lives in the chat panel's own state.
- On the event call, the optimistic no is unit-tested on the chat roster only (`useChatListeningRoster`); the event roster shares the same `writeOwnChoice` and has no test of its own.
- A round between two other people floats as the same card it was above the tray (its line, Watch and the bell), about 200 px high at the top right, for the round's length. D39 calls it "its one line"; whether it should shrink to a line is for the founder.
- On a phone's strip in a group call, the small pictures show the check for "Opted in" and no word for "Undecided" or "Opted out", for lack of room, as the one-on-one small own picture does (third pass's notes).
- D39's group round between two others is measured box for box (8 boxes, the same idle and during) in the gate fixture (`kind=group&phase=others`) only. The real three-person call (`e2e/p1857-calm-call-screen`, "D3, D5") checks that the watcher's desktop has no pinned pair, keeps its three pictures and shows the round's line in the floating place, without measuring boxes.
- In the floating request on a desktop 720 px high, a point with an owner row fills the card's fixed topic height, so its position buttons are reached by scrolling inside the card; Accept stays still, which is what the fixed height is for. The position can also be given in the panel after Accept.
- A voice note being recorded in the call's chat is dropped when that panel changes to the round or to Your Mirror.
- A block made while a group round is already running does not stop that round, as before. Either person ends it with one press, and a new request, or the yes to one still waiting, is refused.
- A press in a round is refused with "call ending" if it lands in the moment each minute when the server checks the call, as before. Pressing again works.
- A point or story you are choosing stays while someone else's request waits or two other people run a round (D39); pressing its send while that round runs is refused with "a round is already open" and clears the choice, as before (P1725, AC 248).
- While a screen is shared during a round on a phone, the people's pictures are small.
- A person who watches a round on a phone and goes back to the chat closes the chat to find the round again.
- D22's popped-out window, checked: it shows the call's pictures and controls only, never a round or a request, and this branch leaves it unchanged, so "as today" holds and a request is answered in the main window.
- A guest with no meeting link who signs up from a guest page is sent to sign in with Feed as the page after (P1809's guest code). R2 named the ways in it changes, and this one is not among them; it is rare, since a guest arrives by a meeting link.
- Two round-panel words are typed into the component rather than the copy file ("Back to chat", "Back"), as the same file already does for its label.
- While a dialog or sheet is open, the blue-bordered ask and Accept have no hover change on a desktop (review round 3).
- The "Side by side" row in More reads On or Off like the Transcription row, without switch semantics for a screen reader (review round 3).
- Your own tile's "Opt in" mark can show for a moment after a reload, until the list of who opted in has loaded; it showed as the red cross before round 2 (review round 4).

## Cost Budget

Tests count as traffic (metered-services rule 6). The app itself adds no timer and no metered call; one read is new: while
a running round's numbers have not arrived, the rounds are read again (`use-missing-check.ts`), one read at a time, after
2.5 s and then twice as long each time up to a minute, with a fifth of jitter, at most 8 times per round. One read is 2
requests (the rounds, then their checks), so at worst 16 requests per person per round, and none when both messages arrive.

- **Target:** the active TEST server, self-hosted: a fixed-price VM in the registry, so a run adds no per-request charge.
- **Users created and deleted per full run:** p1857-calm-call-screen 3 + p1857-round-topics 2 + the integration test 5
  + p1857-round2 2 + p1857-signed-in-lands-on-chats 1 = 13. The layout suite draws a fixture and creates none.
  The three call suites set `retries: 0`; only the sign-in suite takes Playwright's one local retry, so at most 14.
- **Requests:** about 13 users x 10 (profile, sign-in, clean-up) + 13 integration tests x about 40 = about 650, and the
  three call suites' own app traffic: 7 signed-in browsers for about 13 minutes, the same reads as any call suite here.
- **Realtime:** at most 3 + 2 + 2 + 2 = 9 connections at once, against 200 on hosted TEST's free plan.
- **Call minutes** (LiveKit Cloud free plan, the test project's own account: 5,000 participant-minutes a month, a hard cap):
  3 people x about 8 minutes + 2 people x about 2 minutes + round 2's 2 people x about 3 minutes = about 34 per run
  (no retries in the call suites).
- **Runs:** by hand on changes to the call screen, about 25 a month: 25 x 14 = 350 users, 25 x 650 = 16,250 requests,
  and 25 x 34 = 850 call minutes, 17% of the 5,000 cap. At 10x, 3,500 users is 7% of the free plan's 50,000, should TEST
  be flipped to hosted; call minutes (8,500) would pass the cap, so at that rate the call suites run less.

**Round 2** adds real-phone runs for R1, R3, R4 and D38 and a ringing check: about 4 more two-person calls of about 5 minutes, 40 call minutes once, and no new test users beyond the suites above.

**Fits the plan limit today?** Yes: users, requests and connections on both TEST servers, call minutes at 14%.
**At 10x?** Not the call minutes: 7,000 is over the 5,000. New test calls are then refused until the next month; production
has its own account and is not affected. The suites are not run by CI, so the number of runs is ours to hold down.
**What tells us?** The daily `cp.livekit` check warns at 80%, but only for the account signed in to the dashboard; if that is
production's, the first sign on the test account is a test call that cannot start.

## Rollback Plan

The screen goes back with a git revert, and the new server functions stay: they accept everything the old screen sends. One thing needs a step. A round opened without the Speaker's number cannot finish on the old screen, because it gives the Speaker no place to enter one. So, as part of the revert, cancel open rounds that have no Speaker number.

## Related

- P1844: the prototype and its decisions (on its branch).
- P1725, P1767, P1776, P1777, P1779: the listening round in calls as it is now.
- P1799, P1853: recording controls. P1809: guests without an account. P1806: portrait video.
- P1838: two filled buttons on the host's call screen; D19 covers the same rule.
- P1807: recording the interface; it would record this screen.
