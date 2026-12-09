---
status: backlog
type: story
rank: 339
workstream: clarity-chat
created_date: '2026-12-09'
tags: [chat, attachments, photos, video]
disclosure: public
delivery_stage: create-spec
pipeline_ran: [create-spec]
drafted_by: opus
exec_model: opus
exec_effort: high
driver: heuristic
---

# P1813: Photos and videos in chat

## Problem

**Situation:** A chat message can attach only the product's own objects (`ChatAttachmentKind`:
`point | story | canvas | letter | canvas_version`) and voice notes (P1576). Nobody can send a photo,
a video or a file.

**Complication:** Hike coordination is moving from WhatsApp into the event chat (P1811). One reason
remains to keep people in the WhatsApp group: they share photos there after a hike.

> Founder, verbatim (2026-12-09): *"we need to then develop the attachment of photos and viewing of
> photos and videos."* … *"what's a group has … people also share their photos after the hike they
> share photos so it has more functions rather than just pre pre booking"* … *"as we didn't develop
> photo and video or files attachments can we still … continue using WhatsApp for that and then for a
> while it will be split"*

Until this ships, WhatsApp carries photos (P1811 D1). Once it ships, the event chat can carry them
too, and WhatsApp can become announcements only.

**Question:** How do members send and view photos and short videos in a chat, privately, without
leaking where they were, at a storage cost that stays small?

## Appetite

- **Blast radius:** medium. A new kind of stored content, private to chat members, viewed on phones.
- **Reversibility:** medium. Stored media must be deleted, not just hidden, if the feature is removed.
- **Decision density:** a few founder calls (video phasing, retention, erasure), listed below.

## Solution

### 0. One attach menu that new kinds fit into

Today the composer has three separate ways to add something: the paperclip **Attach** (opens a picker
of Clarity items to share: points, stories, canvases, letters), **Create** (a new point), and, in
canvas threads, **Upload** (a file that becomes a canvas). Photos, then videos, then files later would
each add another button.

> Founder, verbatim (2026-12-09): *"For photos, to attach them we kind of need to rethink probably our
> paper clip symbol in chat because now it can embed some things but not all of the things but in the
> future it's also files and photos and videos and so on so it needs to be structured nicely."*

The paperclip opens **one menu** grouped by where the thing comes from:

- **From your phone or computer:** Photo or video (this spec); File (later spec, shown only once it
  exists).
- **From Clarity:** the existing picker's items, unchanged.

Adding a new kind later means adding one row to the menu, never a new button.
Canvas **Upload** today also accepts PNG, JPEG and WebP and turns them into a canvas
(`UPLOAD_ACCEPT`). With this spec, "Photo or video" is how a picture is shared; Upload, wherever it
lives, is labelled for making a canvas from a document, so the two are never confused.
[FOUNDER DECISION: whether **Create** and canvas **Upload** move into this menu or stay their own
buttons; recommended: Upload moves in under "From your phone or computer", Create stays its own button
because it makes something new rather than adding something that exists.]

### 1. Attach from the composer

The attach menu gains **Photo or video**. A person picks one or more from their phone
([FOUNDER DECISION: recommended up to 10 per message]), sees them in a preview row, can remove any,
can add a caption, and sends. Each appears in the chat as a grid of thumbnails. Tapping one opens it
full screen, swipeable, with videos playable.

### 2. Stored privately, the way voice notes are

Voice notes are the precedent (P1576, `chat-voice`). They use a **private** bucket of their own with
its own signing service account. Short-lived signed URLs (playback lives 120 seconds) handle upload
and viewing. The **database** decides who may post and who may view, using the same membership,
block and thread rules as sending a message. There is a terms gate, a scheduled sweep for abandoned
uploads, and a bucket lifecycle rule. Media follows that pattern:

- A new attachment kind (e.g. `media`) and a record per uploaded item: storage path, type, size,
  dimensions or duration, thumbnail path, and uploader. The message stores the record, never a URL.
- Three server steps, mirroring voice notes: check that the person may post here, then commit the
  uploaded items to a message (verifying size and type by reading the stored object, not trusting the
  client), then issue view URLs for a reader the database admits.
- **Abandoned uploads:** items uploaded but never committed to a message are removed by a scheduled
  sweep, plus a bucket lifecycle rule for the uncommitted prefix, as voice notes do.
- Never public URLs, and never a public Supabase storage bucket (P1385). Prod CSP already allows
  `storage.googleapis.com` in `img-src`, `media-src` and `connect-src` (`vercel.json`).

### 3. What reaches storage

- **Photos:** resized and re-encoded on the phone to JPEG or WebP (recommended longest side 2048 px),
  with a thumbnail. Re-encoding strips location and device metadata. HEIC from iPhones must arrive in
  storage as JPEG or WebP. How it gets there (browser decode where supported, the iPhone picker's own
  conversion, or a server step) is the implementer's call; which of these works where is UNVERIFIED.
  The commit step refuses anything else.
- **Videos:** **photos first, videos as a second phase within this spec** (decided, founder
  2026-12-09). Phones record video with GPS and device data inside the file, and iPhones record
  HEVC, which many Android and desktop browsers do not play. A video may only ship when both of these
  hold: location metadata is removed before anyone else can fetch it, and the stored format plays on
  Android Chrome and iPhone Safari. Each likely needs a server-side processing step. Limits:
  recommended 60 seconds and 50 MB, checked on the phone where the duration can be read and always
  checked again on commit.

### 4. Limits per person

At most [FOUNDER DECISION: recommended 200 MB] of new media per person per day, checked on the server
at the post check, with a plain message when it is reached.

### 5. Deleting, forwarding, retention, erasure

- **Forwarding** a media message references the same stored items; nothing is copied. An item is
  deleted from storage only when no message references it any more.
- **Deleting** a message removes its references; items no message references are deleted.
- **Retention:** media is kept as long as its message (decided, founder 2026-12-09), unlike voice
  notes' 31 days.
- **Erasure** of a person's data (the P1631 path): their uploads are deleted, and their media in
  shared chats shows "Removed" (decided, founder 2026-12-09).

## Invariants

- **Only people who can read the conversation can view its media.** View URLs are issued at view time
  by the same database rule as reading the message, and expire quickly. A person who leaves or is
  blocked cannot fetch media afterwards.
- **No media URL is stored or sent anywhere,** not in a message, an email (P1810) or a push (P1812).
- **Nothing anyone else can fetch carries the uploader's location.**
- **A deleted item is gone from storage,** not only hidden, once nothing references it.

## Risks / Non-Goals

| Risk | Label | Note |
|---|---|---|
| Egress grows with video, and signed URLs defeat browser caching across sessions | MITIGATE | Thumbnails in the grid, full size on tap; per-person daily limit; video phase gated |
| A modified client uploads oversized or wrong-type files | MITIGATE | The commit step reads the stored object and refuses |
| Someone posts an inappropriate image | ACCEPT | Message delete and block apply; moderation tooling is out of scope |
| Thumbnails and full images double storage | ACCEPT | Thumbnails are small; counted in the budget |

**Non-Goals**
- Do NOT add arbitrary files (PDFs, documents).
- Do NOT add albums, galleries or a media tab per event.
- Do NOT add public sharing links for media.
- Do NOT put media inside emails or pushes; they link to the chat.

## Dependencies

None for the build: it can run in parallel with P1810, P1811 and P1812. It does need new secrets
registered per P834 (Pre-deploy Checklist).

## UX Notes

- **Happy path:** after the hike, a member picks 6 photos, adds "Summit!", sends. Everyone in the event
  chat sees a 6-photo grid; tapping opens full screen.
- **Slow network:** thumbnails show upload progress; a failed upload offers Retry, and a message is
  never posted with missing media.
- **Too big or too long:** refused with a plain message, before upload where the phone can tell,
  otherwise at commit.
- **Left the chat:** a former member's old link returns nothing.

## Acceptance Criteria

- [ ] The paperclip opens one menu with "From your phone or computer" and "From Clarity"; the
      existing Clarity items work as before.
- [ ] A member can send several photos with a caption from a phone, and every member sees them as a
      grid and full screen.
- [ ] A stored photo carries no location or device metadata, verified on a fixture photo with GPS EXIF.
- [ ] A HEIC fixture ends up in storage as JPEG or WebP and displays in Chrome.
- [ ] A non-member, a blocked person or a person who left cannot load any of the chat's media, even
      with a link they saw earlier, verified after the 120-second window with an injected clock.
- [ ] The commit step refuses a file whose stored size or type breaks the limits, even when the client
      claimed otherwise.
- [ ] An upload never committed to a message is removed by the sweep.
- [ ] Deleting a message removes items no other message references; a forwarded copy keeps working.
- [ ] The per-person daily limit refuses further uploads with a plain message.
- [ ] Erasure of a person handles their media as decided in Solution 5.
- [ ] *Video phase:* a stored video carries no location metadata and plays in Android Chrome and iPhone
      Safari; one over the limits is refused.

## Cost Budget

Registry row: Google Cloud Storage, *"Standard storage about $0.020 per GB-month … internet egress
about $0.12 per GB for the first TiB"*. The row's own provenance note says *"Verify on the page before
using these in a budget"*. **These prices are not yet verified.** The first build step re-reads the
official price page, updates the row, and re-runs the arithmetic below. The founder's acceptance
rests on the verified figures, not on these.

| Measure | Per user | Per hour | Per test run |
|---|---|---|---|
| Stored bytes | photos x ~1 MB + thumbnails x ~30 KB (+ videos x ≤50 MB in the video phase) | n/a | fixtures deleted at run end: 0 net |
| Egress (bytes) | Example hike, photos only: thumbnails 60 x 30 KB x 25 viewers x 3 opens (no cache across sessions) = 135 MB; full size, say half viewed: 30 x 1 MB x 25 = 750 MB; total about 0.9 GB | n/a | a few MB |
| Operations | reads: (60 thumbnails x 75 + 750 full) = 5,250 Class B per hike | n/a | tens |
| Service unit x price | 0.9 GB x $0.12 = $0.11 egress per photo-only hike; storage 0.06 GB x $0.020 = $0.001/month; reads 5,250 x $0.004/10,000 = $0.002 | n/a | ~$0.001 |

Video phase, same hike, 10 videos x 30 MB viewed by 25: 7.5 GB x $0.12 = $0.90 more.

**Monthly conversion:** egress/month = hikes per month x (photo egress + video egress), plus
storage = cumulative GB x $0.020.

1. **Fits the plan limit today?** No cap on this service, only price: about $0.11 per photo-only hike
   at unverified prices; about $1 with video.
2. **Fits at 10x?** About $1 per photo hike and $10 with video. The video phase and the per-person
   limit are the levers.
3. **Upgrade:** none; the decision is the video phase and its limits.

## Pre-deploy Checklist

- [ ] GCS price page re-read and the registry row updated with verified figures.
- [ ] Private media bucket created with its own signing service account, scoped to that bucket only;
      the key stored in the hosting secrets for test and prod (set by the founder) and registered per
      P834; a lifecycle rule for the uncommitted prefix.
- [ ] Bucket CORS allows uploads from the site's origins only.
- [ ] Sweep schedule enabled on prod; edge function deployed to prod.

## Related

- **P1576** voice notes (the storage, access, sweep and lifecycle pattern this follows).
- **P1811** hike rides in the event chat (D1: WhatsApp keeps photos until this ships).
- **P1810 / P1812** alerts (link to the chat; never carry media).
- **P1385** no public Supabase media buckets. **P1631** erasure. **P834** secret registration.
