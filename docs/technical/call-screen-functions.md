# Call screen: every function and where it is

Every function of the call screen, made from the code on `main` before P1857 moved anything, with its place in the new screen. It exists so that a redesign cannot drop one silently: a change that moves or removes a function edits its row here.

**Kinds of call:** D = direct call (two people), G = group chat call, M = meeting link, E = event room. "All" = D G M E.
**Places:** *top bar*, *dock* (bottom buttons), *stage* (the people), *step card* (phone: the white card above the dock; desktop: the pair of buttons above the dock, and the round panel), *People*, *More*, *chat* (panel on desktop, sheet on a phone).
**Not in this list because `main` had no button for them:** removing a person from a call, ringing someone into a call that is running. Their numbers (29, 31) stay unused.
**Test:** the file that uses the function in its new place: `src/tests/` unless it says `e2e/` or `integration/`.

## The call itself

| # | Function | On main before P1857 | Calls | New place | Test |
|---|---|---|---|---|---|
| 1 | Mute and unmute | Bottom bar | All | Dock | e2e/p1711-chat-calls |
| 2 | Camera on and off | Bottom bar | All | Dock | e2e/p1711-chat-calls |
| 3 | Choose microphone, speaker, camera | Arrows on Mute and Camera (desktop), one device button (phone) | All | Arrows stay on desktop; More on both | e2e/p1857-calm-call-screen, p1725-uat3-chrome |
| 4 | Share your screen | Bottom bar, desktop only | All | Dock, desktop only | p1780-call-share-controls |
| 5 | Stop your own share | Notice above the controls | All | Same notice | p1780-call-share-controls |
| 6 | Watch a shared screen, full screen, leave full screen | Stage | All | Stage | p1780-call-share-stage |
| 7 | Shared screen while a round is open | Line above the round, opens the share | All | Same | p1780-call-share-stage |
| 8 | Transcribe the call | Bottom bar (hidden in event calls while its banner is on) | All | Desktop: beside the ask, above the dock. Phone: More | p1711-founder-1126 |
| 9 | Clarify what was just said | Replaces Transcribe while transcribing | All | Desktop: beside the ask. Phone: step card, offers to start transcribing first | p1799-meet-controls, p1846-clarify-in-call |
| 10 | Stop transcribing (asks first), reconnect the microphone, open the transcript room | Label at the top | All | Same label, top bar | p1711-founder-1126, p1799-meet-controls |
| 11 | Pause while muted (transcript) | Automatic | All | Unchanged | p1853-recording-screens |
| 12 | Start recording | ⋮ More, from 640 px up | All | More; a phone says it is not available yet | p1799-recording-ui |
| 13 | Stop recording (asks first) | Label at the top, ⋮ More | All | Same label; More | p1799-recording-ui |
| 14 | Recording consent question | Dialog over the call | All | Unchanged | p1799-recording-consent |
| 15 | Recording upload: progress, time left, retry | Label, card on the after-leave screen | All | Unchanged | p1799-recording-ui |
| 16 | Call activity list | Wave at the top, after 5 s | All | Top bar | p1799-meet-controls |
| 17 | Open the chat, unread count | Bottom bar; a phone left the call for the chat page | All | Dock; a phone opens the chat over the call | e2e/p1857-calm-call-screen, p1711-call-screen |
| 18 | New-message notice | Toast above the controls | All | Same | e2e/p1857-call-layout, p1857-calm-call-screen |
| 19 | Leave | Bottom bar | All | Dock | e2e/p1857-calm-call-screen |
| 20 | Minimise, come back | Top left | All | Top bar, left | e2e/p1857-calm-call-screen |
| 21 | Minimise by Escape and by moving to another page | Keyboard, navigation | All | Unchanged | p1711-call-screen |
| 22 | Pop out (floating window) | Top | All, where the browser can | More, desktop | p1796-floating-window |
| 23 | Call time | Top | All | Top bar | p1825-host-admission |
| 24 | Who the call is with, meeting name | Top | All | Top bar (desktop); People button (phone) | p1777-call-people, p1799-meet-controls |
| 25 | Meeting details with the invite link | (i) beside the name, host | M E | Same (i); link also in People | p1799-meet-controls |
| 26 | Wake lock, focus trap, tab stays readable to screen readers | Automatic | All | Unchanged | p1711-call-screen-focus |

## People

| # | Function | On main before P1857 | Calls | New place | Test |
|---|---|---|---|---|---|
| 27 | Who is here, search, open a profile | People button at the top | All | Top bar, People | p1777-call-people |
| 28 | Add people | Top, host | G M E | People | p1820-add-people |
| 30 | Waiting guests: admit, deny, admit all | Popup above the controls, waiting chip, People | M E | Same popup as the step card's neighbour, chip, People | p1825-host-admission |
| 32 | "Your meeting's ready" with the link | Card while the host is alone | M | Same card, in the step card's place on a phone | p1748-meeting-new |
| 33 | Pages of people, swipe | Arrows and swipe, 4 a page on a phone, 9 on a desktop | G M E | Same | p1725-ac-gaps2 |
| 34 | Who is talking, muted, reconnecting | Marks on the picture | All | Same | p1725-uat3-round |
| 35 | Camera off | Avatar | All | Voice wave, small avatar | e2e/p1857-call-layout |

## The listening round

| # | Function | On main before P1857 | Calls | New place | Test |
|---|---|---|---|---|---|
| 36 | Ask someone to listen | Pull up the card on your own picture, give a number, Submit | All | One tap on "Request to listen" | e2e/p1857-calm-call-screen, p1857-calm-call-screen |
| 37 | Choose who listens | Tap a person's tile | G M E | "Who should listen?" after the tap | e2e/p1857-calm-call-screen, p1857-calm-call-screen |
| 38 | Start about a point, story, canvas point or your own story; take a position first | Draft panel, "Add a point or story" | All | Chat: on the point or story | p1767-listening-polish, p1779-canvas-round-picker |
| 39 | Accept, "Not now" | On your own picture | All | Step card (phone), panel (desktop) | e2e/p1857-calm-call-screen |
| 40 | Cancel your request | Round panel, strap | All | Step card, panel | e2e/p1857-calm-call-screen |
| 41 | Give a number | Speaker before the request, Listener after | All | Both after the yes, in either order | e2e/p1857-calm-call-screen |
| 42 | Result, move your number, both see it live | Round panel | All | Step card, panel | e2e/p1857-calm-call-screen |
| 43 | What "Shared understanding" means | (i) beside the number | All | Same | p1783-shared-understanding-and-stop |
| 44 | 10 out of 10, badge outcome | Celebration | All | Step card, panel; badge only with a point | e2e/p1857-calm-call-screen, p1778-uat1-badge-outcome |
| 45 | End the round (asks first) | Panel header, strap; Listener only before the numbers | All | Panel header and step card header, both people, any time | e2e/p1857-calm-call-screen, e2e/p1857-call-layout |
| 46 | A host ends someone else's round | Round panel | G M E | Same | e2e/p1857-call-layout, p1725-uat3-round |
| 47 | Role cards | Both pictures | All | Beside the picture (phone), in its corner (desktop) | e2e/p1857-call-layout |
| 48 | Watch another pair's round | Pinned pair, round thread | G M E | Same, "Watch the round" | e2e/p1857-calm-call-screen |
| 49 | Ring the bell | Own picture, pill under the pair | G M E | Same pill; on a phone also in the round you watch | p1725-ac-gaps, e2e/p1857-call-layout |
| 50 | Read the point of the round in full | Round panel | All | Same; opens in full on a phone | e2e/p1843-round-point-readable |
| 51 | Hide the round and come back to it | ×, "Active round · Return" | All | Fold (phone), × back to the chat (desktop), the word above the call buttons (desktop) or in the top bar (phone) while something covers it | e2e/p1857-calm-call-screen, p1857-round-in-view |
| 52 | Round survives minimise, reload, reconnect, leaving the call | Automatic | All | Unchanged | e2e/p1857-calm-call-screen |
| 53 | My rounds, round line in the chat | Chat | All | More; chat | e2e/p1857-calm-call-screen, p1725-review26 |

## The principle

| # | Function | On main before P1857 | Calls | New place | Test |
|---|---|---|---|---|---|
| 54 | Read the principle, opt in, opt out, who opted in | "Review principle" on your own picture | All | The mark after your name; People; the first ask or accept | e2e/p1857-calm-call-screen, p1776-listening-chat-calls |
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
| 65 | "Are you still there?" | Dialog | All | Unchanged | p1825-alone-check |
| 66 | Offer to be told about calls | Card after a call | All | Unchanged | p1770-call-notify-card |

## Chat during the call

| # | Function | On main before P1857 | Calls | New place | Test |
|---|---|---|---|---|---|
| 67 | Write, photos, voice note, dictation, points and stories from + | Panel (desktop), chat page (phone) | All | Chat, both | e2e/p1711-chat-calls, e2e/p1857-calm-call-screen |
| 68 | React, reply, thread, forward, copy, report, edit, delete | Message menu | All | Chat, both | e2e/p1711-chat-calls |
| 69 | Points in this chat: search, position, start a round | Panel, chat page | All | Chat, both | p1725-ac-gaps, e2e/p1857-calm-call-screen |
| 70 | Your Mirror: draft, edit, publish | Mirror thread | All | Chat, "Your Mirror" | p1711-call-mirror, p1846-clarify-in-call |
| 71 | Unfinished text survives a panel change | Panel kept mounted | All | Same | e2e/p1857-calm-call-screen, p1777-people-during-round |
