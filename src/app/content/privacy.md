## Overview

The Clarity Pledge is operated by TechSalesBox OÜ (registry code 14832496), an Estonian
company ("we," "us," or "our"). This policy explains what personal data we collect, why,
who processes it on our behalf, where it is stored, how long we keep it, and the rights you
have over it. It applies to claritypledge.com and its subdomains, including the blog.

Our Terms of Service describe the service itself; this policy describes the data. Where the
two overlap, this policy is the authoritative description of data handling.

## Data Controller

TechSalesBox OÜ is the data controller for personal data processed through The Clarity
Pledge.

- **Legal entity:** TechSalesBox OÜ
- **Registry code:** 14832496
- **Address:** Harju maakond, Kuusalu vald, Pudisoo küla, Männimäe/1, 74626, Estonia
- **Data protection contact:** privacy AT claritypledge DOT com

We are not required to appoint a Data Protection Officer under GDPR Article 37. The address
above reaches the person responsible for data protection and is monitored.

## What We Collect, and Why

We collect data only when you use a feature that needs it. Each feature below names the data
it uses.

### Account and profile

When you create an account (by magic link or by signing in with Google):

- **Email address** — for sign-in and service email. Never shown publicly.
- **Name** — shown on your public profile, on events you RSVP to (see Events and groups) and on
  anything you publish.
- **Sign-in method** and, for Google sign-in, the name and profile picture Google provides.
- **Professional role, LinkedIn URL, reason for signing, bio, avatar** (all optional) — shown
  on your profile. Your avatar also appears on events you RSVP to
  (see Events and groups).
- **Terms acceptance record** — the version you accepted, when, your browser's user-agent
  string, and a consent identifier: a keyed one-way hash of your IP address when the record
  is written by our servers (signing the pledge, opening a letter), otherwise a random
  identifier generated in your browser. The raw IP address is never stored. We keep this as
  evidence that you accepted these terms.

Your email address is required to hold an account; without it we cannot sign you in or
provide the service. Everything else in your profile is optional.

If you do not upload an avatar, your profile picture may be looked up on Gravatar using a
hash of your email address. That lookup is made by the browser of whoever views your
profile or a page that shows your picture, so Gravatar (Automattic, US) receives the viewer's
IP address and the hash — never the email itself.

### The pledge and endorsements

When you sign the pledge, your name, role, reason and LinkedIn URL become part of your public
pledge page, and your profile may appear in the public pledgers directory. When someone
endorses you as a witness, their name (and optional LinkedIn URL) appears on your profile.

### Stories, points and positions

Stories you write, the points they support, your positions on points, hashtags, and any
images you attach are stored with your account and shown according to the visibility you
choose: private (only you), shared (people who RSVPed to the same event), or public
(anyone). Images attached to stories are
stored in Google Cloud Storage at addresses that are publicly reachable by anyone who has the
link, whatever the story's visibility setting.

### Live sessions (`/live`)

A live session is a real-time understanding exercise between participants. We store the
session code, participant display names, timestamps, the ideas shared, paraphrases, ratings
and feedback.

**Voice recording.** The person who creates a session chooses whether it is recorded, using
the "Transcribe for AI insights" switch on the start screen; recording is off by default and
only starts if they switch it on. Signed-in people accepted these terms when they created
their account, and the start and join screens remind them that transcription follows them while
recording is on. Guests are told on the start and join screen that by starting or joining they
agree to these terms.
Everyone who joins must grant microphone access in their browser, and sees a
"Session transcribed for AI insights" banner for the whole session. If the session is recorded,
your audio is captured in your browser and uploaded in chunks to our Google Cloud Storage
bucket. After the session, our own transcription service — software we run on Google Cloud —
converts the audio to text and separates the speakers. The transcript is stored with the
session. When the host has switched recording off, the join screen shows a "Private
session" badge; when recording is on, the join screen does not say so before you join.

There is no separate recording-consent dialog. If a session is recorded, the only way for a
joiner to decline is not to join it, or to ask the host to start a private session instead.

**Voice profile.** To attribute speech to the right participant across sessions, the
transcription service computes a numerical voice signature (a speaker embedding) for each
participant with an account and stores it against your user ID. This signature is biometric
data in the sense of GDPR Article 9. It is used solely to label who said what in your own
sessions. You can have your voice profile deleted at any time by contacting
privacy AT claritypledge DOT com; deletion does not affect earlier transcripts. It is also
removed when your account is deleted.

No screen asks you separately to agree to a voice profile: it is created as part of
processing a recorded session in which the speakers are separated. Biometric data of this
kind normally requires explicit, specific consent; today the only consent asked for is the
one that covers recording the session.

**Behavioural events.** During a recorded session we also capture the timestamps of in-session
actions (positions taken, ratings given) aligned to the audio, so that the two can be studied
together. This upload is stored with your user ID, email and the display names of the
participants so that it can be linked to your account and deleted on request. We have not
yet trained a model on this data; before we do, we will remove names, emails and user IDs.
A voice recording can still identify a person, so this data is pseudonymised rather than
anonymous, and we treat it as personal data throughout.

### Transcribe rooms (`/transcribe`)

A transcribe room is a shared, live transcript that several signed-in people build from their
own devices. Joining requires you to tap a control: at an event, the "Transcribe for AI
insights" switch on the ready screen (it starts off) followed by Continue, or Transcribe in the
event room; on `/transcribe`, the Join button, which you tap after reading the room's disclosure line (who can read the transcript). Nothing is captured before you do, and your agreement is recorded on our
server at the moment you join, not just in your browser.

While you speak, short segments of your audio are sent to **Google's Gemini API** to be turned
into text. That text is attributed to you with a timestamp and shown to everyone in the room (at an event, live text stays in the transcribe room).
Your audio is also uploaded to our Google Cloud Storage bucket and kept there.

While you are transcribed at an event, live text stays in the transcribe room. When the host
starts the next round, your recording from that round is compared second by second with the
recordings of the others at your table, and each second is kept only for the loudest microphone.
Audio you did not keep is not sent for this step. The kept audio is sent to Google's Gemini API,
and the resulting text is posted under your name to that round's thread in the event's channel.
Speech outside a round is posted the same way after the room ends, in an "Outside rounds" thread.
Words said while someone louder was speaking may not appear. The people the event's channel
admits (the host, and attendees who registered in time) can read and forward this text, whether
or not they were in the room. A nearby person's microphone can pick up your voice and post it under their name, even if you have not switched transcription on.

In a discussion round at certain events, what you say at a table (whether as a partner or observer) can be used by that round's Clarity Canvas owner's AI mirror to draft their next canvas version. This happens only at events that run these rounds, and only when the owner triggers a draft. The transcript lines from the round that the owner can read are copied into their private AI mirror chat and sent with their canvas to Google's Gemini API. An automated filter attempts to remove names and numbers the owner did not state themselves, though imperfect transcription (such as lowercase names) can occasionally slip through. The owner reviews the draft and decides whether to publish it to their canvas's audience. Deleting your account removes your words from the copies in the owner's mirror chat, though not from canvases already published.

Transcription keeps running while you move to other pages of the app, and a bar at the top of
the page shows that it is running. It pauses while you are in a live session, record an
explain-back or read a letter, and resumes afterwards. You can also pause it yourself from the
bar or the room page; while paused nothing is recorded. It stops when you press Stop
transcribing (in the bar, on the room page or on the call screen) or switch it off on the ready screen, when you sign out, when
your call ends if you started transcribing in that call's chat during it (see Calls in Clarity Chat), three
hours after you first switched it on, and when the room ends. Moving to another page does not
stop it. A page left open — for example on a phone whose screen has turned off — keeps
recording until one of those happens.

After the room ends, each participant's full recording is transcribed again by the same Gemini
API, in segments of up to five minutes, and that transcript is added to the session history of
everyone who took part. When several phones pick up the same sentence, it is kept under each
device and marked as also heard by the others; if part of a recording is missing, that
participant's section is marked incomplete.

The room's own transcript, live or saved, can be read only by people who have switched
transcription on in that room, including anything said before they arrived and after they left.
At an event, the transcript posted to the event's channel (above) can also be read by the event's host
and attendees.

### Letters and explain-backs

When you send a Clarity Letter, we store the letter content with your account and the
recipient's email address so we can deliver it; the notification email tells the recipient
who shared their address and how to have it removed. If the recipient has no account, one
is created for them when they open the letter, holding only their email address until they
choose to add more, and they are shown the Terms and this policy at that moment. Opening
and confirming a letter records a keyed one-way hash of the reader's IP address as evidence
of who responded.

When a recipient records an **explain-back** (their spoken understanding of a story), the
recording is made when they press record, stored in a private Google Cloud Storage bucket
that only the two letter participants can access through the platform, and is not used for
any other purpose. A text alternative is available for anyone who prefers not to record.

### Clarity Partner Agreements

When you create an agreement, we store your partner's email address to send the invitation,
identifying you as the sender. If the invitation is not accepted it expires after seven
days; the email address is deleted on request. Expiry only changes the invitation's status —
the address is not deleted automatically at that point.

### Events and groups

**Who can see that you are coming.** When you RSVP to an event, we record it against your
profile. Anyone who opens the event page, signed in or not, can then see your name, profile
picture and a link to your profile, with the marks shown on it (that you took the pledge, and
how many people you have understood). Your picture may also appear next to the event in lists
of events and on the page of the group that runs it. A hidden event, which people open by its
link, is different: only the host and registered attendees can see who is coming. A waiting
list is also seen only by the host and registered attendees. If the host gives you a place, you
move to the list of people coming. You stay on that list after the event. Cancelling, or
deleting your account, takes you off it.

We send event emails (confirmations, reminders, updates) to your account email. Hosts may
attach private information to an event (for example a WhatsApp group link) that is shown only
to registered attendees; anything you share inside such a group is processed by WhatsApp under
its own terms, not by us. Group membership and the organizer role are stored and visible to
other members of that group.

**Feedback after an event.** At the end of an event you can give feedback on your phone: a
0–10 score, ratings for topics for the next event, whether your view of the event's statements
changed, what we could improve and what you liked. We store it against your profile and the
event, and we read it to improve future events. It is not shown to other attendees, except a quote
you allow us to publish (below). The same screens may ask whether you want to join the event's
group or connect with the host on LinkedIn; we record your answer so we do not ask again too soon.

**Publishing your quote.** You choose whether what you liked may be published with your name.

- **Social Hikes:** the box for what you liked is also the box for a public quote. The notice
  under it says that by sharing, you agree we may publish your words with your name on the
  series page. Writing in it is your permission; leaving it empty means no permission.
- **Other events:** you give permission by ticking "You may quote me by name to invite new
  people to future events". We may then use your words, with your name, to promote our events.

We review every quote by hand before we publish it. If you change the words of a Social Hike
quote, we take the old wording down until we have reviewed the new one. You can withdraw your
permission at any time: clear your words (Social Hikes), untick the box (other events), or
contact us (see Your Rights). We then stop using the quote and remove it where we published it.

### Clarity Chat (Home)

Clarity Chat is the message list you see on Home when you are signed in. It is separate from the
AI story guide described under AI features.

**What we store.** For each message: the text you write (up to 4,000 characters), who wrote it,
when, and when it was last edited. If you reply to a message, start a thread, or attach a point
or story, we store a link to that message, point or story. A forwarded or clarified message also
stores a copy of the original (see below). For each chat you are in, we store when you last read
it and whether you marked it unread or archived it. If you block someone, we store that you
blocked them and when. Only you can see who you have blocked.

**Email alerts for unread messages.** If you have unread messages and haven't opened Clarity for a
while, we email you who wrote and the first ~140 characters of each message, sent through our EU mail
provider (Mailgun). We record which messages went into which email, and that record is deleted with
the message or your account. If you miss a one-to-one call and don't open the chat, we email you who called
and when, together with that person's unread messages. If someone asks you in a one-to-one chat to call them back
and you don't open the chat, we email you who asked and the topic they wrote, together with their other unread messages, and they see that the email was sent. You can mute a chat from its menu ("Mute alerts") or turn message emails
off in Settings.

**Who can read a chat.** Messages are shown only to the people in that chat, and the database
checks this for every request, including live updates.

- **Direct messages** are readable by the two people in them. You can start one with someone
  you share a group, an event (under the same RSVP window as event chats, below) or an active
  Clarity Partner Agreement with, through their personal contact code, by entering their exact
  `@handle` (which shows their name and photo and lets you start a chat even without a prior
  connection), with the Clarity Pledge admin, or when sharing an eligible canvas or letter.
  You can start at most 20 new direct messages in any 24 hours across all of these paths.
- **Groups made by people** (a chat you are added to, or join through its link) are readable by
  the people in them, from the first message, including those sent before you were added. Only
  someone who could already message you directly can add you to a group. You can leave at any
  time, and nobody can put you back: you return only by asking to join through the group's link.
  A block keeps you out of groups with that person: neither of you can be added next to the
  other. A block made later removes nobody, and either of you can leave.
- **Group chats** (each group's General channel) are readable by current members of the group.
  A member sees messages from the moment they joined, not earlier ones. Leaving the group ends
  access.
- **Event chats** are readable by the event host, who sees the whole chat. They are also readable
  by people who RSVPed no later than 12 hours after the event starts. Those people see messages
  from the moment they RSVPed. Cancelling the RSVP ends access.
- **Your mirror agent** is a private chat that only you can read. An AI answers you in it (see
  Your mirror agent under AI features).

A member's mirror agent can also read what that member can read, and sends it to Google's Gemini
API. So a message you post in a group, event or direct chat can be read by another person's
mirror agent when they ask it about the chat or copy your message into it. Your own mirror
agent works the same way on what you can read. Nothing it reads is posted anywhere.

**Clarify.** When you use Clarify on a message, a thread, a whole chat, or a recording that is running, your mirror agent reads what you can read there and drafts a point, a story or both for you to consider. A story is the reason behind a point, written in your name. You can also start from a point or a story you already have, or give your agent a file or a pasted conversation. For a recording at an event it reads only your own table's speech in the current round, or only your own words outside a round. The text goes to Google's Gemini API without the authors' names. A draft is private to you, and nothing is posted in the original chat unless you publish it. A published point is a card in that chat: only the people who can read that chat can read it and take a position on it, and nobody can forward it. Before you publish from your own mirror chat, the screen says whether the point or story will be private or public. You can choose, except that a story for a public point is public too. Anyone can read a public one.

**Files and pasted conversations in Clarify.** We keep the text, not the file. A PDF, image, Word or PowerPoint file is sent whole to Google's Gemini API to be read. Speaker labels are removed before drafting, but names inside sentences stay. Your agent asks which lines you said before it writes a story from them. The text we took from a file or a pasted conversation, the lines you picked and any unpublished drafts made from them are deleted about 30 days after you add them, or within about an hour after you delete the thread or the pasted message, and also when you delete your account. A pasted conversation is also a message you sent to your agent: that message stays in the chat until you delete it. Points and stories you published stay.

**Stories on a published point.** A story you write from a point card in a chat can be read by exactly the people who can read that card, and by nobody else.

**Forwarding.** When someone forwards a message, the new chat gets a copy of its text, the
author's name and the time.

**Attachments.** You can attach only public points and stories, or your own. Each reader sees the
item only if they could already see it; otherwise it shows "Not available to you".

**Blocking.** Blocking stops direct messages between you in both directions, removes you from
each other's chat search (including exact `@handle` lookup), hides the Message button on each
other's profile, and stops personal contact codes between you. The blocked person can tell that
their messages are refused. Blocking does not hide either of you in a group or event chat you both
belong to.

**Read status.** Read markers are visible only to you, across your own devices. Other people never
see whether you have read their messages. We use your own marker to leave messages you have read out of
message alerts. Incoming calls can notify you too (see Calls in Clarity Chat).

**Phone alerts.** If you allow notifications, this browser gets an address from its maker's push service (Google,
Apple, Mozilla or Microsoft). We store that address, its encryption keys, whether the device is Android, iPhone or a
computer, and the sign-in it belongs to. We use them to send an alert when someone writes to you directly, replies to
you, posts in an event chat from 24 hours before the event until it is over, or calls you, also when Clarity is
closed. The alert shows who it is from and the start of the message, which can be visible on a locked
screen. When someone you never wrote to messages you for the first time, it shows only their name. The content is
encrypted, so the push service delivers it without being able to read it; it does see that an alert was sent to this
browser and when. We ask only when you press Turn on. Signing out in this browser removes the address, we send nothing to a
sign-in that has ended, and we delete an address not refreshed for 90 days. Muting a chat stops its alerts. You can also turn notifications off for
this site in your browser.

**Editing and deleting.** When you edit a message, the new text replaces the old one; we do not
keep earlier versions. When you delete a message, its text, attachment and any copy it carried
are removed from our database, not just hidden. A record that a message was there, with its
author and time, stays and shows as "Message deleted". Copies that others forwarded or clarified
before you deleted it keep their copy, and so does a report made before you deleted it (see
Reporting, below).

**Speaking instead of typing.** Signed-in people can use the microphone in any chat composer.
*Dictation* (the microphone inside the text field) sends your recording to **Google's Gemini API**,
which returns the text into your field for you to check and edit before sending. The recording is
not stored by us: it is discarded once the text comes back. A *voice note* (the round microphone
button, in any chat including your mirror agent chat) is sent as audio: it is
stored in a private Google Cloud Storage bucket, played only through short-lived links issued to
the people in that chat, and transcribed once by Google's Gemini API after you send it. The audio
is deleted after **30 days**, when you delete the message, or when your account is deleted. Its
transcript is kept with the message, like text, and is removed the same way a message is.
In your mirror agent chat, the agent reads a voice note's transcript, never the audio, and answers
only once the transcript is ready; a private question to your mirror inside another chat takes typed
text only. Recordings are limited to 3 minutes for dictation and 2 minutes for a voice note.

**How it is stored.** Messages are stored in our database at Supabase (see Who Processes Your
Data) and delivered live through Supabase's real-time service. They are not end-to-end encrypted.
Chat content is sent to an AI provider only when a mirror agent is asked, as described under
Your mirror agent in AI features, or when you dictate or send a voice note (above). For each request to a mirror agent we keep which message
triggered it, whether it finished, and whose words it drew on, so that answers can be cleared when
an account is deleted (below). Mixpanel session recording (see Analytics) is switched
off on the chat pages, and whenever an incoming call, a call screen or the call bar is shown,
before any chat or call is shown. If an error happens on a chat page, Sentry's error
replay is still attached, with all text masked, so the words of a chat are not in it.

**Do we read your messages?** We do not monitor or read chats. Because they are not end-to-end
encrypted, the people who run the service could technically open them in the database. We do so
only when the law requires it, for example a valid request from a court or an authority.
We also read a message when someone reports it (below).
There is one exception: what you write to **ClarityPledge Support**, our AI support agent, where it
is available to you. The ClarityPledge team can read that chat, to help you and to improve the
product. It is separate from your other chats, and the team never uses it to read them (see
ClarityPledge Support under AI features).

**Reporting.** Signed-in people can report a message, a person, a story, a point, a letter or an
agent's post. A report stores who reported it, what was reported, a reason, an optional note (up to
1,000 characters), and a copy of the reported text (up to 5,000 characters), so that we can review it
even if it is edited or deleted. For a private chat, only the one reported message is copied, never
the rest of the chat. Only we can read a report; the person reported is not told who reported them.
We do this to keep the service safe and to meet our legal duties as a platform (legitimate interest
and legal obligation). A report is kept for 12 months after we decide on it, then deleted. If the
reported person deletes their account, the copied text and the note are deleted at once. If we remove something after a report, we keep its original privately, readable only by us, so the decision can be undone. We delete it 12 months after the decision, or at once if its author deletes their account.

**How long we keep it.** Chats have no fixed retention period. We keep a message until its author
deletes it or deletes their account. Deleting a group or an event deletes its chat.

**When you delete your account.** Your mirror agent chat and everything in it are deleted, with the
records of its requests. Answers that other people's mirror agents gave using your words are
cleared. Words already sent to Google cannot be recalled by us. Your messages in
other chats lose their text and attachments and show as "Deleted user". A point card you published stays in its chat, without your name and your position, if someone else has taken a position on that point; otherwise it is deleted. Copies that other people
forwarded or clarified lose your words and your name too. Your read markers and blocks are deleted.
Direct messages stay for the other person, without your words. A direct message is deleted once
both people have deleted their accounts. The portrait of your mirror agent (see AI features) is
the one thing that stays: its file remains stored at a public link that does not carry your
identifier.

### Calls in Clarity Chat

Signed-in people can make audio and video calls in direct, group and event chats. Where calls are
available to you in a chat you can read (see Clarity Chat), you can start or join its call. A direct call rings the
other person, if calls are available to them too. A group or event call rings nobody: the chat shows that a call is
running and, once it knows, how many people are in it.

**What passes through the call service.** Calls run on LiveKit Cloud (see Who Processes Your Data).
While you are in a call, your voice, and your camera picture when the camera is on, go through
LiveKit's servers to the other people in the call. To let you in, we give LiveKit your account
identifier, your display name, an identifier of your current sign-in and a random identifier for
the call. Your account identifier and that sign-in identifier are attached to your connection, so
the apps of the other people in the call receive them too; they are not shown to anyone. The
chat's own identifier and its messages are never sent to LiveKit. LiveKit also
receives your IP address and connection details. LiveKit passes the audio and video on live and
keeps them only as long as it takes to deliver them.

**Call recordings.** If the call's host has Premium, anyone in the call can start a recording, except from a phone or tablet. Everyone in the
call is told, sees "Recording" while it runs, and can stop it for everyone. Each person's camera and
microphone are recorded on their own computer, uploaded to private Google Cloud storage in the
United States and joined into one video. Phones are not recorded, but a computer's microphone can
pick up other voices. LiveKit does not record the call.

Everyone who was in the call while it was recorded can download the joined video and each person's
separate video. We delete recordings after 90 days. The person who started one can delete it for
everyone sooner. We cannot delete copies people have already downloaded.

If you delete your account, your own recorded files are removed and the joined video is made again
without you. Your voice may remain where someone else's microphone picked it up.

**What we store.** For each call: which chat it was in, who started it, whether it was a video
call, when it rang, was answered and ended, why it ended, and how many people were in it. For each
connection: who it was, when they joined and were last seen, whether their camera was on, and the
minutes and data used. We count those to enforce the monthly limits on calls. Each time we let you
into a call we also record which sign-in it was for. A direct call, and a group or event call that
someone joined, also posts a line in the chat that its members can see, and that line is kept like
a message after the call records are deleted. In a direct chat it shows whether the call was
answered and for how long, or that it was missed, cancelled or declined. The caller sees "Busy"
when the person called was already being rung, or ringing someone, in another direct chat. In a
group or event chat it names who started the call and later shows how long it lasted.

**Ringing and notifications.** When someone calls you, an open Clarity tab plays a ringtone where
the browser lets it. If you allow it, we also ask your browser to show a notification about the call while
the Clarity tab is in the background, naming the caller if their name has arrived by then. Where the device allows, it
also vibrates while the tab is in view, and a background tab's title switches to a calling message that can name the
caller. On an iPhone
or iPad the open page shows a notice instead, with no ringtone, vibration, title change or notification. We ask for that
permission only when you press Turn on, never when a page loads. If you allowed
notifications, a call can also reach this browser while Clarity is closed (see Phone alerts); otherwise
it can only reach you while a Clarity page is open.

**Transcribing during a call.** A call itself is not transcribed. Anyone in the chat can start
transcribing from the chat or from the call screen, in any chat that can be transcribed. When someone in the call starts
it, everyone else in that call joins the same transcript automatically, with no tap: each person's own device records
their own microphone (a tab that is out of view joins when it is shown again), and each person's recording bar says who started it.
Anyone in the call can press Stop, and that stops it for everyone in the call; leaving the call stops only your own
recording. After you press Stop your device does not join that same transcript again; a new start is a new transcript. The recordings are kept, and the transcript
is posted in the chat as a thread that everyone in the chat can read, including people who were not in the call. While your call is up and the tab is in view, on any page, the app checks about every 15 seconds whether
someone else is transcribing in that chat; when a check finds someone and you are not transcribing
too, the call screen says so and names one person whose transcript is still open (it may be
paused). The minimised call bar shows that name whenever a check finds an open transcript, yours included. Each device records only its own person's microphone. If someone listens on speakers, their microphone can also pick up your voice
from the call. Your words are then kept in their recording and can appear in the posted transcript
under their name. Ask them to use headphones, press Stop, or leave the call, if you do not want this. A
transcript started during a call stops when that person's call ends, and they are told. In rare cases, such as when it
waits for another transcript to finish saving, a start that only begins more than 30 seconds after the call ended is not
stopped by the hang-up; it ends as any other transcript does. In a
direct call the other person is told too, if their screen showed the transcript starting during the call.

**How long we keep it.** Call and connection records are deleted by a regular automatic clean-up
once 35 days have passed since the call ended. The records we use to let you into a call are
deleted the same way after 2 days, except the note of which signed-in session accepted a direct call, which is kept
with the call's record. A call line that stays in the chat
after the call (a group or event call nobody joined leaves none) is kept like a message until the
chat itself is deleted; it cannot be edited or deleted on its own (see Clarity Chat). When you delete your account, call
records stop naming you as the person who started a call, your call lines are treated like your
other messages, and connection records that still hold your account identifier are deleted on the
same 35-day schedule.

### AI features

When you use one of the AI features below, or one of the same kind that writes, summarises or transcribes for you, we send what you give it to Google's Gemini API to produce the result. Depending on the feature, that is text you type, chat messages, voice recordings, files you upload and the text of web pages you link to. If that material names other people, their details are sent too, so only give it what you have the right to share. A new AI provider, a new kind of data or a new purpose is announced before it starts, as described under Changes to This Policy.

- **Drafting a canvas.** When you ask your mirror agent to draft or update a canvas, the files, links and text you give it, and the canvas so far, are sent to Gemini to write draft points. A draft stays private to you until you publish it. We keep the text of your uploads with the draft. When you publish, it is deleted, or kept for at most 30 days while your agent is offering you a further canvas from the same material. It is also deleted when you discard the draft or delete the canvas or your account. Links are read once, when you ask.
- **AI story guide (`/create`, formerly `/chat`).** The text you type is sent to Google's Gemini
  API to generate a reply and is streamed back to you. We do not store the messages you exchange
  with this guide on our servers (Clarity Chat on Home is separate, above); we
  record only that your account made a request, for rate limiting.
- **Event and story banners.** When you ask for a generated banner, the event or story title
  and description are sent to Google's Gemini API to produce an image, and title keywords may
  be sent to Unsplash to find a stock photo.
- **Transcription in transcribe rooms.** While you are transcribed, short segments of your
  recorded voice are sent to Google's Gemini API to be transcribed live. After the room ends,
  your full recording is sent again, in segments of up to five minutes, to produce the saved
  transcript. Only the audio is sent — no name, no room code and no previously transcribed
  text goes with it.

- **Your mirror agent.** Your mirror agent is an AI that answers only you. It uses the Gemini API
  (see [Google's Gemini API terms](https://ai.google.dev/gemini-api/terms)).
  - **When it is used.** Every message or Clarify you write in your mirror agent chat is sent to
    it and answered. A message forwarded into that chat is not answered, but it is sent along
    with your later messages. So is a question you ask it about a group or event chat from that
    chat.
  - **What is sent.** Your message, and recent messages, up to a limit, with the names of their
    authors, whether a message has a point or a story attached (its kind and, for points already published in that chat, their sentence), your first name, the name you gave your mirror agent and, for a question about a
    group or event chat, the chat's title. For a question about a group or event chat, these
    are the recent messages of that chat that you can read. For a message in your mirror agent
    chat, they are the recent messages of that chat, including the copies you made with Clarify
    or by forwarding. A copy holds the author's name, the text, the name of the chat it came
    from and part of its thread. It can come from a direct message. A copy made before its
    original was deleted is still sent.
  - **Who sees the answer.** Only you. Nothing is posted in the original chat unless you publish a point or story you drafted (see Clarify), and an answer
    cannot be forwarded or Clarified in the app.
  - **Portrait.** Your mirror agent gets a painted portrait the first time you open it, and a
    new one when you press New portrait. What is sent to make it describes an invented person in the
    style of an artist; nothing about you is in it. The image is stored at a public link.
  - **If you object.** If you do not want your words read by other members' mirror agents, you
    can delete your messages (a deleted message is not sent for later questions, but a copy
    made before you deleted it keeps its text and is still sent), or delete your account, which
    removes your words everywhere, including Clarify and forwarded copies and the answers built
    on them. Leaving a chat only stops you posting there from then on; it does not remove what
    you already posted, which other members' mirror agents can still read. Email privacy AT
    claritypledge DOT com and you will get the same answer.
- **ClarityPledge Support.** An AI that answers questions about using ClarityPledge, where it is
  available to you. It is not a person, and it is not your mirror agent.
  - **What is sent.** Your question, the recent messages of that one chat and your name are sent to
    Google's Gemini API, together with our guide to the product. It sees none of your other chats,
    your mirror agent, letters, recordings or other account data.
  - **Who can read it.** You and the ClarityPledge team. The team reads these chats to help you and
    to find out what is unclear in the product. The line at the top of the chat says so before you
    write. Each time a team member opens a chat, we record who opened whose chat and when, and keep
    that record for 12 months.
  - **Ask the team.** If you tap "Ask the team" and then Send, the text you send goes to our support
    mailbox by email, with your name, your account's email address and an identifier of your
    account. Nothing is emailed without that tap.
  - **How long.** The chat is kept until you delete your account, which deletes it. The emails you
    sent with "Ask the team" are in our mailbox, which deleting your account does not reach: we
    delete them 12 months after we answered, or earlier if you ask. To have a support chat or such
    an email deleted, or to object, email privacy AT claritypledge DOT com.

Google processes this content under its own terms. Do not enter health, religious or other
special-category information into these features or into chats, and avoid putting people's names in
event or story titles that you ask us to illustrate; the platform works without these
features. These calls go to the Gemini API at `generativelanguage.googleapis.com` with an API
key, not to Vertex AI; Google processes what is sent under the terms that apply to that API.

### Donations and paid offers

Payments go through Stripe payment links. Your card details are entered on Stripe's pages and
never reach us. Stripe shows us the amount, your name and the email you entered so we can
acknowledge your payment.

### Forms, bookings and the blog

- **Contact and application forms** on our site are delivered by Web3Forms, which receives
  exactly what you submit.
- **Event feedback** is collected in the app itself (see Events and groups). Event emails
  no longer link to a Tally form. Ones sent before this change may still do so; Tally receives what
  you submit there together with the event identifier.
- **Intro call booking** is an embedded Google Calendar appointment page; what you enter there
  is processed by Google.
- **Blog and newsletter.** Our blog runs on Ghost, which we host ourselves on Google Cloud.
  When you subscribe on the blog, Ghost stores your email. We also add verified account
  holders to the newsletter list, on the basis of our legitimate interest in telling the
  people who use the product about it; every issue carries an unsubscribe link, and you can
  opt out at any time without affecting your account. There is no separate newsletter
  checkbox at sign-up. Ghost records, per subscriber, whether a newsletter email was opened
  and which links in it were clicked, and where the subscriber signed up from.

### Videos embedded in stories and video summaries

Some stories and video summary pages embed a YouTube video. We use YouTube's privacy-enhanced embed
(youtube-nocookie.com): loading the page still contacts Google (your IP address and browser
details), but tracking cookies are set only when you press play. The same applies to Google
profile pictures and the embedded booking calendar. Once you play a video, Google processes
your viewing under its own policy.

A video summary names the people who speak in the video. We process those names on the basis
of our legitimate interest in describing public videos (Art. 6(1)(f)), with the same right to
object, correct or remove as for people named by machine accounts (below).

### Analytics, session recording and error tracking

- **Mixpanel (EU servers).** We record product events (page views, feature use) and, after you
  sign in, your user ID, email, name and profile flags (for example whether you have pledged),
  so we can understand how the product is used. **Mixpanel also records sessions**: a replay of
  how the page was used — clicks, scrolling and navigation — with the contents of form fields
  excluded from capture. Recording is set to 100% of sessions and starts when the page loads:
  nothing asks you first, and there is no in-app control to turn it off. It is never on for
  Clarity Chat (Home), admin pages, sign-in links, or live and transcribe rooms opened by code.
  Product events are still counted on those pages.
- **Sentry.** When an error occurs we send Sentry the stack trace, the URL or action that
  triggered it, browser and device metadata, and in some cases your user ID. Sentry is
  configured not to send personal data by default. On an error only, a masked replay of the
  page is attached: all text is masked and all media is blocked before it leaves your browser.
  Sentry also receives performance timings for about one in ten page loads, including the
  URL visited, and browser security (CSP) violation reports.

You can object to analytics and error tracking by emailing us; we then delete your Mixpanel
profile and any Sentry events carrying your identifiers. There is no in-app switch yet.

### Technical data

Our hosting providers keep standard server logs (IP address, user agent, requested URL) for
security and operations. We do not build profiles from them.

When someone asks us to email a sign-in link, we record a salted one-way hash of the
requesting IP address and of the email address, only to limit how many such emails can be
requested. These records are deleted automatically within about 75 minutes.

## Legal Bases

| Purpose | Basis |
|---|---|
| What you send to your own mirror agent | Contract — Art. 6(1)(b) |
| What you write to ClarityPledge Support, the AI's answers, and "Ask the team" emails | Contract — Art. 6(1)(b): answering you |
| The team reading support chats to improve the product, and the record of who opened them | Legitimate interest — Art. 6(1)(f): finding out what is unclear, in a chat whose first line says the team can read it. You can object (see Your Rights) |
| Other members' messages sent to your mirror agent when you ask it about a chat | Legitimate interest — Art. 6(1)(f): understanding a conversation you are part of. It is limited to what you can already read, the other members are told when they accept the terms, and they can object (see Your Rights) |
| Account, profile, pledge, stories, letters, agreements, events, groups, Clarity Chat and its calls, live sessions, transcribe rooms, donations acknowledgement | Contract — Art. 6(1)(b) |
| Voice recording in live sessions and transcribe rooms; explain-back recordings | Consent — Art. 6(1)(a), given by the host's recording switch, tapping Join on a transcribe room after its disclosure line, pressing Transcribe in a chat or on a call screen, switching "Transcribe for AI insights" on at an event's ready screen, or pressing record. A joiner of a recorded live session is not asked separately — see Live sessions |
| Another person's voice picked up by the microphone of someone who is transcribing, in a call, a chat or a room | Legitimate interest, Art. 6(1)(f): keeping the transcript the person transcribing asked for. The people present are shown that someone is transcribing (in a call, when the app's check about every 15 seconds finds them, while you are not transcribing too), and you can object (see Your Rights) |
| Voice profiles (speaker embeddings) | Explicit consent — Art. 9(2)(a) this is biometric data under Art. 9, which normally requires explicit consent; today it is covered by the recording consent above |
| Using recordings, transcripts and session events to improve our AI/ML services (anonymized) | Consent — Art. 6(1)(a), given with the recording |
| Storing a letter recipient's or agreement partner's email address, and sending it to our email provider | Legitimate interest — Art. 6(1)(f): delivering what a user asked us to send to you; you can have it removed at any time |
| Product newsletter to account holders | Legitimate interest — Art. 6(1)(f), with an unsubscribe in every issue |
| Analytics and session recording (Mixpanel), error tracking (Sentry) | Legitimate interest — Art. 6(1)(f); you can object at any time no consent step runs before analytics or session recording start |
| Event feedback, and the answers at the end of an event | Legitimate interest — Art. 6(1)(f): improving our events |
| Publishing your quote with your name | Consent — Art. 6(1)(a), given by writing in the quote box under its publishing notice (Social Hikes) or by the tick box (other events); you can withdraw it at any time |
| Terms acceptance and consent records | Legitimate interest — Art. 6(1)(f), being able to evidence that consent was given (Art. 7(1)) |
| Public-source content by machine accounts (below) | Legitimate interest — Art. 6(1)(f): commentary on public statements by public figures |

## Machine Accounts and Public-Source Content

Some accounts on the platform are operated by machines rather than by the person they are
named after. Such an account reads a public video of a public figure and publishes its own
reading of what was said, with quotes taken from the video's captions and linked to a
timecode. Every such story is marked as machine-written and names the human operator
responsible for it. The position such an account takes is the account's reading, never the
named person's own stated position.

**What we hold about the person.** Their name, the statements they made in the public
video, and a link to it. **Source:** the video's own captions on YouTube, selected by the
named operator. **Retention:** while the story is published. Quotes are caption text; they
carry a timecode so anyone can check them against the video, but we do not certify that
every quote has been checked against the audio. The named operator confirms every filing
before it is published and takes editorial responsibility for it.

If you are a person named or quoted by a machine account, you can object to the processing
(Art. 21) and ask for a correction or removal by writing to
privacy AT claritypledge DOT com. We answer within 30 days, as for every other request under
this policy.

Every surface that names a machine account labels it as one: the profile header, each story
byline and each row where the account takes a position all read "MACHINE reading of" followed
by the person's name, never the bare name on its own.

## Who Processes Your Data

| Provider | What for | Data | Where |
|---|---|---|---|
| Supabase | Database, authentication, real-time sync, server functions | All account and content data | United States (AWS us-east-1) |
| Your browser's push service (Google, Apple, Mozilla or Microsoft, depending on the browser) | Delivers phone alerts you turned on | The push address it gave your browser, when an alert is sent, and the alert itself, encrypted so the service cannot read it | The provider's global infrastructure |
| LiveKit (LiveKit Cloud) | Audio and video calls in chats | Live audio and video; account identifier, display name and a sign-in identifier; a random call identifier; IP address and connection data | Audio and video: LiveKit's nearest servers, not stored. Connection records: European Union (Frankfurt), kept up to 60 days; service logs and a copy with shortened IP addresses: United States (see International Transfers) |
| Brevo | Delivers sign-in emails | Email address, sign-in link | European Union |
| Google (Sign-In) | Optional sign-in | Google account email, name, picture | Google's global infrastructure |
| Google Cloud (Storage, Cloud Run, Cloud Functions) | Audio, call videos, images, transcription and video-joining services we run | Recordings, including call videos, transcripts, voice profiles, images | United States |
| Google Gemini API | AI story guide (`/create`) replies; generated banners; live and saved transcription in transcribe rooms; mirror agent answers and portraits; canvas drafts; ClarityPledge Support answers | AI story-guide text; event/story titles and descriptions; recorded voice segments; chat messages and copies, with authors' names, sent to a mirror agent; files, web page text and messages given to draft a canvas; files, pasted conversations and messages given to draft a point or story; your question, recent support messages and name | Google's global infrastructure |
| Mailgun | Letters, agreement, event, newsletter, sign-in and message alert emails; messages you send with "Ask the team" | Email address, sender name, links; the text you send to the team; for message alerts, who wrote and the first ~140 characters of each message | European Union |
| Ghost (self-hosted) | Blog and newsletter | Subscriber name and email | United States (Google Cloud) |
| Mixpanel | Analytics and session recording | User ID, email, name, events, session replays | European Union |
| Sentry | Error tracking, masked error replays, CSP reports | Error data, user ID, browser metadata | European Union (Sentry's EU region) |
| Cloudflare | Website hosting, domain name service and share-card images | IP address and server logs | Global edge network |
| Stripe | Donations and paid offers | Payment details (entered on Stripe) | Stripe's infrastructure |
| Web3Forms | Contact and application forms | What you submit | Provider's infrastructure |
| Tally | Event feedback forms linked from older emails | What you submit | European Union |
| Unsplash | Stock photo search for banners | Title keywords only | United States |
| YouTube (privacy-enhanced embed) | Story videos | Viewing data once you press play | Google's global infrastructure |
| Google Calendar | Intro call booking | What you enter on the booking page | Google's global infrastructure |
| Gravatar | Avatar lookup | Hash of your email, viewer's IP | United States |
| Hugging Face | Source of the speaker-separation model our transcription service downloads | No user data | United States |

We do not sell personal data. Providers that process data on our behalf do so under their
data processing terms; Stripe, Google (for Sign-In, YouTube and Calendar), WhatsApp and
Unsplash act as independent controllers for what you give them directly. LiveKit acts as a
controller for the technical and usage records its service keeps about each call connection (see
[LiveKit's privacy policy](https://livekit.com/legal/privacy-policy)).

**Who else sees your data.** Other participants in a session, room or call (display name,
voice, live text, and your camera picture in a call); the sender and recipient of a letter
(letter content, explain-back); anyone who opens the page of an event you RSVP to or, if the
event is hidden, only the host and registered attendees (see Events and groups); members of a
group you join; the people in a Clarity Chat you write in, and anyone they forward your message
to (see Clarity Chat); and, for anything you publish, the public.

## International Transfers

TechSalesBox OÜ is based in Estonia, but **our primary database and file storage are in the
United States** (Supabase on AWS us-east-1; Google Cloud). Analytics (Mixpanel) and email
(Mailgun, Brevo) run in the European Union.

Transfers outside the European Economic Area rely on the European Commission's Standard
Contractual Clauses and, where the provider is certified, the EU-U.S. Data Privacy Framework.
Our own transcription service runs in Google Cloud's US region, so session audio is
transferred there under Google Cloud's data processing terms and transfer safeguards.

Calls run on LiveKit Cloud (LiveKit Incorporated, United States). Call audio and video take the
shortest route between LiveKit's servers and can pass through servers outside the EU, but are not
stored there. LiveKit stores our connection records in the European Union (Frankfurt) and keeps them
for up to 60 days by default. It processes its service logs, and a reduced copy of the connection
records with shortened IP addresses, in the United States.

## Cookies and Local Storage

We do not use advertising cookies or cross-site tracking. We use:

- **Sign-in session** — Supabase stores your session token in your browser's local storage so
  you stay signed in.
- **Our own local storage keys** — the active live session and your display name, an
  in-progress letter reply draft, preview predictions for docs, and flags such as "first time
  pledge", all so that a refresh does not lose your place. While a transcript you stopped (by hand, or when your call
  ended) is being prepared, the room it belongs to and your account identifier are noted, and used for up to four
  hours, so the app can tell you when it is ready. One more flag records that the offer to turn on call
  notifications was closed, so it does not show again; it is kept for this browser, whichever account signs in.
- **Mixpanel** — a device identifier and session state, to connect events and session
  recordings from the same browser.
- **Sentry** — a session identifier while an error replay is being captured.
- **YouTube (privacy-enhanced)** — cookies only after you press play on an embedded video.

We do not show a cookie or consent banner: the Mixpanel and Sentry identifiers above are
set when the site loads, without asking first. Write to us if you want to be excluded from
analytics and session recording, and we will exclude you.

## Your Rights

Under the GDPR you can:

- **Access** (Art. 15) — ask for a copy of the personal data we hold about you.
- **Rectification** (Art. 16) — edit your profile at any time; ask us to correct anything else.
- **Erasure** (Art. 17) — delete your account yourself from the Settings page. Deletion runs
  immediately and removes your profile and sign-in identity, your stories and the positions
  and history behind them, the letters you sent and your explain-back recordings, your call
  recordings (see Calls in Clarity Chat), the
  transcripts of every session you took part in, any session nobody else joined, your voice
  profile, your partner agreements, your event registrations, your terms-acceptance and
  session-consent records, your mirror agent chat, your ClarityPledge Support chat, the words and attachments of your Clarity Chat messages (including copies others
  forwarded or clarified), your read markers and blocks (see Clarity Chat for what remains), and
  your AI rate-limit records. What other people have built on stays, with your name removed
  from it: points that someone else has taken a position on (a private point only you took a position on is deleted; a public point stays, without your name), events you hosted, group memberships, letters delivered to you, and a
  session you shared with someone else — that session remains theirs, without your name and
  without its transcript. We keep one audit row holding the deleted account's identifier and
  nothing else, so that we can show an erasure was carried out. Records of what support answers
  cost, of messages sent to the team and of who opened a support chat stay without your name. Three things this deletion does
  not reach and that we delete on request instead: emails you sent with "Ask the team", other audio files, such as those of live sessions
  and transcripts, which live in file storage rather than in the database, and the profiles our analytics and error-tracking
  providers hold about you. Call records stop naming you as the person who started a call, call
  connection records that hold your account identifier are deleted on their own schedule, by the
  regular clean-up once 35 days have passed since the call ended (see Calls in Clarity Chat), and
  what LiveKit keeps
  about your call connections it keeps under its own terms.
- **Portability** (Art. 20) — ask for an export of your data in a machine-readable format
  (JSON). There is no self-serve export yet; email us.
- **Objection** (Art. 21) — object to analytics, session recording, error tracking or the
  newsletter without deleting your account. To object to your words being read by other
  members' mirror agents, delete your messages or delete your account (see Your mirror
  agent under AI features; leaving a chat does not remove what you already posted); we cannot remove only part of your data.
- **Restriction** (Art. 18) — ask us to pause processing while a dispute is resolved.
- **Withdraw consent** (Art. 7(3)) — for recordings, voice profiles, AI/ML use and quotes you
  allowed us to publish, at any time. When you withdraw, we delete the recordings, transcripts
  and voice profile concerned so that they are not used further, and we stop using a quote and
  remove it where we published it; withdrawal does not undo processing that already happened.

Limits: once identifiers have been removed from training data and a model has been trained,
the model cannot be untrained; we keep records needed to evidence consent and payments for
as long as claims could be made (see Data Retention).

To exercise any right, email privacy AT claritypledge DOT com. We respond within 30 days.

## Delete Your Account

To delete your Clarity Pledge account, sign in at claritypledge.com or in the app, open
**Settings**, tap **Delete my account**, type your name, and tap **Delete my account** again. It
happens at once and cannot be undone.

Can't sign in? Email privacy AT claritypledge DOT com from your account's address. We answer within
30 days.

- **Deleted:** your profile and sign-in, stories, letters you sent, explain-back recordings, call recordings, transcripts,
  voice profile, consent records, your support chat, and the words of your messages. Other stored audio files, and what our
  analytics and error-tracking providers hold about you, and emails you sent with "Ask the team", are deleted when you ask by email.
- **Kept without your name:** points and events other people use, sessions and direct messages you
  shared with someone, and one record that the deletion happened.

The full list is under Your Rights, Erasure.

## Data Retention

Apart from the cases listed here and the 30-day limits described above for voice notes, canvas drafts and Clarify, we do not delete what you have written or recorded on a timer. It stays available to you for
as long as you have an account, because that is what makes it worth writing; you can delete
any of it whenever you want, and all of it by deleting your account.

- **Account and profile data** — kept while your account exists; deleted when you delete it
  (see Your Rights).
- **Content you publish** (stories, points, positions, letters) — kept while your account
  exists, subject to the survival rules above for community data.
- **Audio recordings, transcripts and voice profiles** — kept for as long as your account
  exists, so that you can go back to your own sessions, and deleted when you ask us. There is
  no fixed retention period and nothing deletes them on a schedule.
- **Call recordings** — deleted 90 days after the recording stops, or earlier if the person who
  started it deletes it (see Calls in Clarity Chat).
- **Files and pasted conversations given to Clarify** — the text we took from them, and unpublished
  drafts made from it, are deleted after about 30 days (see Clarify).
- **ClarityPledge Support** — the chat is kept while your account exists; emails sent with "Ask the
  team" are deleted 12 months after we answered; the record of who opened a chat is kept 12 months.
- **Explain-back recordings** — kept while the letter exists.
- **Clarity Chat messages** — kept until the author deletes them or their account, or the group
  or event they belong to is deleted. Leaving a group or cancelling an RSVP ends your access but
  does not delete what you wrote. A deleted message leaves a "Message deleted" record with its
  author and time. See Clarity Chat for copies and account deletion.
- **Calls**: call and connection records are deleted by a regular automatic clean-up once 35 days
  have passed since the call ended, and the records used to let you into a call after 2 days (the note of which signed-in
  session accepted a direct call is kept with the call's record). A call line in the chat is kept like a
  message. LiveKit does not keep call audio or video. It keeps its own technical records about each
  connection for up to 60 days by default, and usage, billing and security records for as long as
  it reasonably needs them for those purposes.
- **Partner and recipient email addresses** for unaccepted invitations — kept after the
  invitation expires (expiry only changes its status) and deleted on request.
- **Consent and terms-acceptance records** — kept while your account exists and deleted with
  it; only the audit row described under Erasure survives, and it holds no personal data
  beyond the deleted account's identifier.
- **Event registrations** — kept, also after the event, until you cancel or delete your account.
- **Event feedback and your answers at the end of an event** — kept while your account exists
  and deleted with it. A quote you allowed us to publish stays published until you withdraw
  permission or delete your account.
- **Rate-limit records for AI features** (user ID and timestamp) — deleted with your account.
- **Error data (Sentry)**, **analytics and session recordings (Mixpanel)** — kept for as long
  as each provider retains it under our plan with them; we have not set a shorter period. Ask
  us and we will delete what carries your identifiers.
- **Server logs** — per our hosting providers' standard retention.

## Automated Decision-Making

We do not make automated decisions that produce legal or similarly significant effects on
you (GDPR Article 22). Our AI features generate text, images and transcripts; they do not
decide anything about your account, access or rights.

## Children

The service is intended for adults. You must be 16 or older to create an account; there is
no exception for parental consent. We do not knowingly collect data from anyone younger; if
you believe a child has created an account, contact us and we will delete it. We do not ask
for or verify your age when you sign up.

## Filing a Complaint

If you believe we have mishandled your data, you can lodge a complaint with the Estonian Data
Protection Inspectorate (Andmekaitse Inspektsioon, [www.aki.ee/en](https://www.aki.ee/en))
or with the supervisory authority in your country of residence (GDPR Article 77). We would
appreciate the chance to resolve your concern first: privacy AT claritypledge DOT com.

## Changes to This Policy

We update this policy when the product changes. Significant changes are announced by service
email or a notice on the website, and where they change the terms you accepted, you will be
asked to accept the new version on your next sign-in.

## Contact

Questions about this policy? privacy AT claritypledge DOT com.
