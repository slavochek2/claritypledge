# Call screen: every function and where it is

Every function of the call screen, made from the code on `main` before P1857 moved anything, with its place in the new screen. It exists so that a redesign cannot drop one silently: a change that moves or removes a function edits its row here. The "New place" column includes P1857's rounds 2 to 6 (decisions D20 to D89 in the spec); a D-number in a row names the decision that put it there.

**On a desktop nothing moves, resizes or closes because of someone else's press (D39), except your own waiting request when the other person presses Not now (D81).** A request to you is one small notice at the top right of the stage, left of your side panel and never over it (D72). Above the dock, Clarify (AI transcribe while nobody transcribes) has one fixed place in every state, right of the dock's middle, and the two buttons, equally wide, are centred together (D78; with nobody to ask, the one button is in the middle); the slot to its left holds the ask, "Back to round" while your round or waiting request is hidden, or nothing, so a change there moves nothing (D69). A round someone else ended stays in your panel, with its pair on the stage and the Chat button unchanged, until your own press; with your panel closed or on the chat, the pair stays until your panel changes (×, a thread, the chat, Your Mirror, the point-or-story choice, People, Record, More; `useEndedPairStays` in `use-room-parts.ts`). The stage waits for the yes: no role card and no re-laid-out picture on any screen while a request waits (D55). The asker is the one exception: the partner's Accept lays out the asker's pictures for the round they asked for; their panel changes only if it still shows the waiting line.

**The round's panel and sheet (D65, D67, D68):** what is known is at the top and scrolls (the result, then the point or story); what to do is at the bottom edge (the question with its slider and Submit, or Cancel), and End round is small grey text under it. At 10/10 End round is the one filled button. The spec's table "Every state of a desktop call" lists each state.

**Kinds of call:** D = direct call (two people), G = group chat call, M = meeting link, E = event room. "All" = D G M E.
**Places:** *top bar*, *dock* (bottom buttons), *stage* (the people), *step card* (phone: the white card above the dock; desktop: the pair of buttons above the dock, and the round panel), *People*, *More*, *chat* (panel on desktop, sheet on a phone).
**Not in this list because `main` had no button for them:** removing a person from a call, ringing someone into a call that is running. Their numbers (29, 31) stay unused.
**Test:** the file that uses the function in its new place: `src/tests/` unless it says `e2e/` or `integration/`.

## The call itself

| # | Function | On main before P1857 | Calls | New place | Test |
|---|---|---|---|---|---|
| 1 | Mute and unmute | Bottom bar | All | Dock | e2e/p1711-chat-calls |
| 2 | Camera on and off | Bottom bar | All | Dock | e2e/p1711-chat-calls |
| 3 | Choose microphone, speaker, camera | Arrows on Mute and Camera (desktop), one device button (phone) | All | Arrows stay on desktop; More on both. The same menu on the meeting-link page, joined to its button as in the dock (`DevicePill`, D77), before and while you wait to be let in; the choice is kept and used in the call (D59). On that page, while the browser has not been asked about the microphone, "Ask to join" first opens one question, "Allow microphone and camera" or "Continue without"; blocked, it says so with how to undo it; with neither the person still joins, muted, and Unmute asks then (D84, `use-mic-question.ts`, `use-mic-on.ts`). A phone that holds one camera at a time lets the old one go first, and gets it back if the new one does not open (R4) | e2e/p1857-calm-call-screen, p1725-uat3-chrome, p1857-d59-guest-devices, p1857-round6-mic, e2e/p1857-round5, e2e/p1857-round6 |
| 4 | Share your screen | Bottom bar, desktop only | All | Dock, desktop only | p1780-call-share-controls |
| 5 | Stop your own share | Notice above the controls | All | Same notice | p1780-call-share-controls |
| 6 | Watch a shared screen, full screen, leave full screen | Stage | All | Stage | p1780-call-share-stage |
| 7 | Shared screen while a round is open | Line above the round, opens the share | All | Same | p1780-call-share-stage |
| 8 | Transcribe the call | Bottom bar (hidden in event calls while its banner is on) | All | Desktop: "AI transcribe" in Clarify's fixed place above the dock, never in the panel (D69). Phone: More, and in Your Mirror "Start AI transcription for everyone" (D31, D32). When someone else started it you join by yourself; Join shows only after that failed, never while you are muted (D85) | p1711-founder-1126, p1857-round6-join-line, e2e/p1857-round2, e2e/p1857-round6 |
| 9 | Clarify what was just said | Replaces Transcribe while transcribing | All | Desktop: above the dock in every state of a call, always in the same place, never in the panel (D69). Phone: step card, offers to start transcribing first; in Your Mirror while the chat covers that card. Muted while someone else transcribes: its place is empty, Your Mirror says your words are added when you unmute, and More has no transcription row (D85) | p1799-meet-controls, p1857-round6-join-line, p1846-clarify-in-call, p1857-round5-row, e2e/p1857-round5 |
| 10 | Stop transcribing (asks first), reconnect the microphone, open the transcript room | Label at the top | All | Same label, top bar | p1711-founder-1126, p1799-meet-controls |
| 11 | Pause while muted (transcript) | Automatic | All | Unchanged; unmuting joins the transcription by itself (D85) | p1853-recording-screens, p1857-round6-join-line |
| 12 | Start recording | ⋮ More, from 640 px up | All | More; a phone says it is not available yet. A host on the free plan reads the plan line right under the explanation (D36). Muted while someone else transcribes, it does not offer to transcribe too (D85) | p1799-recording-ui, e2e/p1857-round2 |
| 13 | Stop recording (asks first) | Label at the top, ⋮ More | All | Same label; More | p1799-recording-ui |
| 14 | Recording consent question | Dialog over the call | All | Unchanged | p1799-recording-consent |
| 15 | Recording upload: progress, time left, retry | Label, card on the after-leave screen | All | Unchanged | p1799-recording-ui |
| 16 | Call activity list | Wave at the top, after 5 s | All | Top bar | p1799-meet-controls |
| 17 | Open the chat, unread count | Bottom bar; a phone left the call for the chat page | All | Dock; a phone opens the chat over the call. While a round stands in the chat's place (running, watched, or ended by someone else while shown), Chat shows the chat rather than closing the panel (D27, D43); the same over a kept Request to listen choice, which Request to listen opens again (D65) | e2e/p1857-calm-call-screen, p1711-call-screen, p1857-round3-panel |
| 18 | New-message notice | Toast above the controls | All | Same | e2e/p1857-call-layout, p1857-calm-call-screen |
| 19 | Leave | Bottom bar | All | Dock | e2e/p1857-calm-call-screen |
| 20 | Minimise, come back | Top left | All | Top bar, left. The "Return to call" bar keeps its colour under a pointer (D75) | e2e/p1857-calm-call-screen, e2e/p1857-round5 |
| 21 | Minimise by Escape and by moving to another page | Keyboard, navigation | All | Unchanged | p1711-call-screen |
| 22 | Pop out (floating window) | Top | All, where the browser can | More, desktop. Closing a window opened by Pop out, or by Chrome when the tab takes over 0.5 s to come back, turns opening by itself off until Pop out is pressed again (P1796). Shows the call's pictures and controls only, never a round or a request | p1796-floating-window |
| 23 | Call time | Top | All | Top bar; on a phone nothing about a round takes its place (D73); someone let in from a meeting link has it too | p1825-host-admission, e2e/p1857-round5 |
| 24 | Who the call is with, meeting name | Top | All | Top bar (desktop); People button (phone) | p1777-call-people, p1799-meet-controls |
| 25 | Meeting details with the invite link | (i) beside the name, host | M E | Same (i); link also in People | p1799-meet-controls |
| 26 | Wake lock, focus trap, tab stays readable to screen readers | Automatic | All | Unchanged | p1711-call-screen-focus |

## People

| # | Function | On main before P1857 | Calls | New place | Test |
|---|---|---|---|---|---|
| 27 | Who is here, search, open a profile | People button at the top | All | Top bar, People | p1777-call-people |
| 28 | Add people | Top, host | G M E | People | p1820-add-people |
| 30 | Waiting guests: admit, deny, admit all | Popup above the controls, waiting chip, People | M E | Chip, People, and a small notice in the place of a request to you: top right of the stage (desktop), top of the call (phone), under the request or the card about two others' round when both are up (D72) | p1825-host-admission, e2e/p1857-round5 |
| 32 | "Your meeting's ready" with the link | Card while the host is alone | M | Same card, in the step card's place on a phone; there it steps aside while a sheet is open or your round runs (D82) | p1748-meeting-new, e2e/p1857-round6 |
| 33 | Pages of people, swipe | Arrows and swipe, 4 a page on a phone, 9 on a desktop | G M E | Same | p1725-ac-gaps2 |
| 34 | Who is talking, muted, reconnecting | Marks on the picture | All | Same | p1725-uat3-round |
| 35 | Camera off | Avatar | All | The person's photo, or initials without one, in the middle; the white ring is the only sign of speaking on the picture (D50) | p1725-uat3-chrome, e2e/p1857-call-layout |
| 74 | How much of a person's picture is cut | Filled the box, about 29% of its height cut on a wide desktop | All | Desktop: at most 10%; a box that would cut more takes the camera's own shape, centred (D60). Phone: fills its place; your own small picture has your camera's shape, so all of it shows (R3) | e2e/p1857-round5 |
| 72 | Two people: the other person large and you small, or side by side | Two equal tiles | D G M E (two people, no share) | Desktop: large picture with yours in the corner; "Side by side" in More switches, kept after a reload (D35). Phone: large picture | e2e/p1857-round2 |
| 73 | Your own camera while a video call rings | Dimmed behind the name | All (caller) | Full screen at full brightness, name and status small at the top (D38) | e2e/p1857-round2 |

## The listening round

| # | Function | On main before P1857 | Calls | New place | Test |
|---|---|---|---|---|---|
| 36 | Ask someone to listen | Pull up the card on your own picture, give a number, Submit | All | "Request to listen" opens the same choice everywhere: who (in a group), "What about? (optional)", "Send listening request" (D80), which works with nothing picked (D63). Desktop: in the side panel, where the waiting line with Cancel stays (D55). Phone: a sheet that ends above the dock, with the pictures in view over it; with the keyboard up it ends at the keyboard and Send steps aside (D82). Before you opt in it reads "Review principle" and opens the principle (D47); the yes only opts in, nothing opens and nothing is sent (D79). The principle's button reads "Opt in and ask" only where that press sends. While a request to you waits, it brings that request's Accept into focus (D39) | e2e/p1857-calm-call-screen, p1857-round4-request, p1857-round6-asking, e2e/p1857-round4, e2e/p1857-round6 |
| 37 | Choose who listens | Tap a person's tile | G M E | The choice asks it first, at every size (D55, D82); it also says when the picked person reads the principle first | e2e/p1857-calm-call-screen, p1857-round6-asking, e2e/p1857-round4, e2e/p1857-round6 |
| 38 | Start about a point, story, canvas point, any public point you took a position on (D76) or your own public story; take a position first | Draft panel, "Add a point or story" | All | Chat: on the point or story, and "Ask about a point or story" at the top of the chat panel (D29), and in every Request to listen (D55, on a phone D82). The list stands open with a search over the whole text; with nothing to list it says so and has no search, and a read that failed offers Try again (D64). A picked one has Change and Remove directly under it (D66). On a phone the picked one is one line that opens to every word (D83). × closes the panel and keeps the choice for when it opens again (D46, D65) | p1767-listening-polish, p1779-canvas-round-picker, p1857-round3-panel, e2e/p1857-round3 |
| 39 | Accept, "Not now" | On your own picture | All | One small notice at the top, the same at every size: 320 px at the top right of the stage (desktop, and a phone held sideways), across the top and over any open sheet (phone). "About a story" or "About a point" opens it inside the notice. Only Accept opens the panel or the sheet; Not now leaves everything as it was (D72, D39). On the asker's side a waiting request on screen closes by itself, what was there before comes back, and "…: not now" stands at the top for a few seconds; with the request hidden, or the chat or Your Mirror in front, only that line shows (D81) | e2e/p1857-calm-call-screen, p1857-round5-row, p1857-round6-not-now, e2e/p1857-round4, e2e/p1857-round5, e2e/p1857-round6 |
| 40 | Cancel your request | Round panel, strap | All | At the bottom edge of the sheet (phone) or the side panel (desktop, D55, D67), also after a reload. Cancel puts your panel back to what it was before you asked. The other person's panel stays as it was (D39) | e2e/p1857-calm-call-screen, p1857-round4-request, e2e/p1857-round4 |
| 41 | Give a number | Speaker before the request, Listener after | All | Both after the yes, in either order | e2e/p1857-calm-call-screen |
| 42 | Result, move your number, both see it live | Round panel | All | The result at the top of the sheet or panel, the point or story under it; the question and its slider at the bottom edge (D67) | e2e/p1857-calm-call-screen, e2e/p1857-round5 |
| 43 | What "Shared understanding" means | (i) beside the number | All | Same | p1783-shared-understanding-and-stop |
| 44 | 10 out of 10, badge outcome | Celebration | All | Step card, panel; badge only with a point | e2e/p1857-calm-call-screen, p1778-uat1-badge-outcome |
| 45 | End the round (asks first) | Panel header, strap; Listener only before the numbers | All | Both people, any time. Small grey text at the bottom edge of the sheet (phone) or the round panel (desktop), in the same place in every state; at 10/10 it is the filled button and asks nothing (D68). Your own End round closes your side panel; someone else's leaves it showing the ended round (D43), and "… ended the round" is said once: there, on a phone at the top of the round's sheet, which stays with the last result until × (use-phone-round-over.ts), or as the short notice at the top while the round is not on screen (D74) | e2e/p1857-calm-call-screen, e2e/p1857-call-layout, e2e/p1857-round3 |
| 46 | A host ends someone else's round | Round panel | G M E | Same | e2e/p1857-call-layout, p1725-uat3-round |
| 47 | Role cards | Both pictures | All | Beside the picture (phone), in its corner (desktop). Each card names its wearer's role and that role's own job, white on the card's colour, the same for the two and for everyone watching; a small picture shows the role alone (D51, D52). Its words grow with the card, up to 20 px (D62). On a desktop both cards have one size and no empty strip beside the text, also beside a shared screen (D86) | e2e/p1857-call-layout, e2e/p1857-round4, p1857-round3-role-cards, p1857-round6-pictures, e2e/p1857-round6 |
| 48 | Watch another pair's round | Pinned pair, round thread | G M E | Phone: same, "Watch the round". Desktop: no pinned pair; a card about the round, with Watch the round and the bell side by side, stands at the top right of the stage and covers no role card (D39) | e2e/p1857-calm-call-screen |
| 49 | Ring the bell | Own picture, pill under the pair | G M E | Same pill; on a phone also in the round you watch | p1725-ac-gaps, e2e/p1857-call-layout |
| 50 | Read the point of the round in full | Round panel | All | Same. On a phone it is one line that opens to every word with one press and closes again, in every step: picked, waiting, in the notice, during the round and at its end. Opened, it stays open when the step changes; what to do stays at the edge (D83, `use-topic-open.ts`) | e2e/p1843-round-point-readable, p1857-round6-topic-open, e2e/p1857-round6 |
| 51 | Hide the round and come back to it | ×, "Active round · Return" | All | "Hide", an arrow in the × place, while your request waits or your round runs; it never ends either, and the round keeps its state, a moved slider included (D65). Phone: it folds to the line above the controls. Desktop: "Back to round · …" beside Clarify while the panel is closed (D69); the chat's bar above its tabs while the chat is open (D26). Closing what covers the round on a phone leads back to it (D73). × again once it is cancelled or ended, and for a watcher | e2e/p1857-calm-call-screen, p1857-round-in-view, p1857-round5-row, e2e/p1857-round5 |
| 52 | Round survives minimise, reload, reconnect, leaving the call | Automatic | All | Unchanged | e2e/p1857-calm-call-screen |
| 53 | My rounds, round line in the chat | Chat | All | More; chat | e2e/p1857-calm-call-screen, p1725-review26 |

## The principle

| # | Function | On main before P1857 | Calls | New place | Test |
|---|---|---|---|---|---|
| 54 | Read the principle, opt in, opt out, who opted in | "Review principle" on your own picture | All | In each picture's top-left corner (D61) once the list has loaded: "Undecided", "Opted in" with the check, or "Opted out"; your own is a button that opens the principle (D40); on a phone during a round the check stands without its word, your own name reads "You" and the connection bars show only while weak (D87); People; the first ask ("Review principle", D47) or accept ("Opt in and listen", D23) | e2e/p1857-calm-call-screen, p1776-listening-chat-calls, p1857-round3-opt-in-words, p1857-round6-pictures, e2e/p1857-round3, e2e/p1857-round6 |
| 55 | Declining open requests when you opt out | Automatic | All | Unchanged | integration/p1725-listening-game-server, integration/p1776-listening-chat-server |

## Before, after, and when things go wrong

| # | Function | On main before P1857 | Calls | New place | Test |
|---|---|---|---|---|---|
| 56 | Ringing: cancel, mute, camera while it rings | Stage and controls | D G | Unchanged | p1711-call-screen |
| 57 | No answer, declined, busy: call again, write | Stage and controls | D G | Unchanged | p1711-call-screen |
| 58 | Refused, full, removed | Stage | All | Unchanged | p1711-call-screen |
| 59 | After leaving: rejoin, go to chat, transcript, recording upload | Stage | All | Unchanged | p1777-after-leave |
| 60 | You are offline, reconnecting | Band, stage line | All | Unchanged | p1711-call-screen |
| 61 | Microphone lost, ask again | Notice | All | Unchanged, above the step card | p1711-call-screen |
| 62 | Camera refused, share refused | Notice | All | Same | p1780-call-share-controls, p1711-call-screen |
| 63 | Sound blocked, turn on | Notice | All | Same | p1711-call-screen |
| 64 | Plan notices, time left, upgrade | Banner | All | Same | p1845-plan-limit-notices |
| 65 | "Are you still there?" | Dialog, floating call window (with Stay), Android small window (a line), notification while away, two sounds (P1965) | M E | Unchanged | p1825-alone-check, p1965-alone-clock, p1965-alone-signals, p1965-question-windows, p1965-still-there-notice |
| 66 | Offer to be told about calls | Card after a call | All | Unchanged | p1770-call-notify-card |

## Chat during the call

| # | Function | On main before P1857 | Calls | New place | Test |
|---|---|---|---|---|---|
| 67 | Write, photos, voice note, dictation, points and stories from + | Panel (desktop), chat page (phone) | All | Chat, both | e2e/p1711-chat-calls, e2e/p1857-calm-call-screen |
| 68 | React, reply, thread, forward, copy, report, edit, delete | Message menu | All | Chat, both | e2e/p1711-chat-calls |
| 69 | Points in this chat: search, position, start a round | Panel, chat page | All | Chat, both | p1725-ac-gaps, e2e/p1857-calm-call-screen |
| 70 | Your Mirror: draft, edit, publish | Mirror thread | All | Chat, "Your Mirror"; the Mirror chat itself: every Clarify is a thread, one made in this call opens by itself, and the open one with its typed text stays through the tabs, People and × (D57). The list holds this call's Clarifies, newest at the bottom; older ones are under "Earlier (n)", closed when a call starts (D70). A press anywhere on a Clarify goes inside. With none in this call it says what Clarify does, in one sentence (D89) | p1711-call-mirror, p1846-clarify-in-call, p1857-round4-mirror, e2e/p1857-round4, e2e/p1857-round5 |
| 71 | Unfinished text survives a panel change | Panel kept mounted | All | Same | e2e/p1857-calm-call-screen, p1777-people-during-round |
