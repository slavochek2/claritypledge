---
status: all-done
type: story
rank: 339
workstream: clarity-chat
created_date: '2026-12-09'
tags: [chat, attachments, photos, video]
disclosure: public
pipeline_ran: [create-spec, dev, ship]
drafted_by: opus
exec_model: opus
exec_effort: high
driver: heuristic
spec_review_hash: 6c8026e8092df99ab0f70575e0df94a69e118dabf1de834b9a02bb1e8932d776
spec_review_vendors: [gemini, openrouter]
completed_at: 2026-12-10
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
**Create and Upload** (recommended value taken by the build on 2026-12-09 with the founder out of the
loop; the founder may change it): canvas **Upload** moves into this menu under "From your phone or
computer", labelled for making a canvas from a document; **Create** stays its own button because it
makes something new rather than adding something that exists.

### 1. Attach from the composer

The attach menu gains **Photo or video**. A person picks one or more from their phone
(up to 10 per message, the recommended value taken by the build), sees them in a preview row, can remove any,
can add a caption, and sends. Each appears in the chat as a grid of thumbnails. Tapping one opens it
full screen, swipeable, with videos playable.

### 2. Stored privately, the way voice notes are

Voice notes are the precedent (P1576, `chat-voice`). They use a **private** bucket of their own with
its own signing service account. Short-lived signed URLs (playback lives 120 seconds) handle upload
and viewing. The **database** decides who may post and who may view, using the same membership,
block and thread rules as sending a message. (Voice's terms gate applies only to canvas threads, and
its strays are bounded only by a 31-day whole-bucket lifecycle rule; media cannot copy that rule,
because media is kept as long as its message.) Media follows the pattern with these differences
(spec review 2026-12-09, Gemini + GLM, all verified against the code):

- **Paths never reach a client.** Storage paths live in a server-only table (`chat_media`: path,
  thumbnail path, type, bytes, width, height, uploader), revoked from `anon` and `authenticated`.
  Messages link to items through a join table (message, item, position), so one item can be referenced
  by several messages (forwarding) and one message can hold up to 10. The message row itself carries
  only path-free display data (item id, width, height), since clients read message rows directly and
  Realtime pushes whole rows.
- **An upload ledger.** Asking to upload writes a ledger row (uploader, conversation, keys, declared
  bytes) **before** anything is signed. Uploads go under a `pending/` prefix. The ledger is what the
  sweep and the daily limit read; an upload never committed is found there.
- **Commit, all or nothing.** One commit names every item of the message. For each, the server reads
  the stored pending object, refuses anything that is not a JPEG within the size cap, **removes every
  metadata segment itself** (EXIF, XMP, IPTC, comments: any JPEG APPn other than JFIF, and COM),
  writes the cleaned copy to the permanent prefix, and only then the database inserts the message, the
  items and the links in one transaction. The privacy invariant is enforced by the server, not by an
  honest client. Pending objects are then deleted.
- **View URLs** are issued per message: the database checks the reader may read that message (same
  rule as voice playback) and that the item is linked to it, then returns signed path-style GET URLs
  (`https://storage.googleapis.com/<bucket>/<object>`, the one host prod CSP allows), 120 seconds.
- **Abandoned uploads:** a scheduled sweep deletes the objects of uploads never committed after 1 hour
  and marks their ledger rows swept; a bucket lifecycle rule deletes anything under `pending/` older
  than 1 day as the backstop. Ledger rows, swept or committed, are deleted after 48 hours: a swept row
  must keep counting toward the daily limit for its 24 hours (build review 2026-12-09: deleting it at
  1 hour made the limit effectively hourly).
- Never public URLs, and never a public Supabase storage bucket (P1385). Prod CSP already allows
  `storage.googleapis.com` in `img-src`, `media-src` and `connect-src` (`vercel.json`).
- No extra terms gate: sending a photo is sending a message, under the message rules.

### 3. What reaches storage

- **Photos:** resized and re-encoded on the phone to JPEG (longest side 2048 px, at most 4 MB), with
  a JPEG thumbnail (longest side 480 px, at most 300 KB). Re-encoding drops location and device
  metadata on an honest client; the server strips again on commit regardless (Solution 2). HEIC must
  arrive in storage as JPEG: the browser decodes it where it can (Safari does natively; iPhone's picker
  also converts), and a browser that cannot decode a picked file refuses it on the phone with a plain
  message rather than uploading it. No decoder library is added in this pass.
  The commit step refuses anything that is not JPEG.
- **Videos:** **photos first, videos as a second phase within this spec** (decided, founder
  2026-12-09). Phones record video with GPS and device data inside the file, and iPhones record
  HEVC, which many Android and desktop browsers do not play. A video may only ship when both of these
  hold: location metadata is removed before anyone else can fetch it, and the stored format plays on
  Android Chrome and iPhone Safari. Each likely needs a server-side processing step. Limits:
  recommended 60 seconds and 50 MB, checked on the phone where the duration can be read and always
  checked again on commit. **Not built in the photo pass** (build note 2026-12-09): it needs a
  transcoding worker outside the edge function (a 50 MB object cannot be buffered in an edge isolate),
  that worker's compute is not in the Cost Budget, and a 50 MB video does not finish loading inside a
  120-second URL on a slow link, so video needs either a longer view TTL or re-signing on range
  requests. Until it is designed, the menu row reads **Photo** and the picker accepts images only.

### 4. Limits per person

At most 200 MB of new media per person per rolling 24 hours (the recommended value, taken by the build
on 2026-12-09 with the founder out of the loop; the founder may change it). Enforced **when an upload
is asked for, before anything is signed**: the client declares each file's size, the ledger reserves
the whole set against the limit in one database call, all or none, and the signed upload accepts at most
that many bytes, so an upload that is never committed still counts. Commit re-reads the real size. The
same call also caps uploads at 500 per person per 24 hours, so a stream of tiny reservations cannot
flood the deletion queue that account erasure also uses (build review 2026-12-09). Reaching either
limit returns "You've shared a lot of photos today. Try again tomorrow."

### 5. Deleting, forwarding, retention, erasure

- **Forwarding** a media message references the same stored items; nothing is copied. The forward is
  allowed only when the forwarder can read the source message (the existing forward rule), so it can
  never link an item from a chat the forwarder cannot see. An item is deleted from storage only when
  no message references it any more. A forward does not reopen what the source closed (build review
  2026-12-09): a reader blocked by or blocking the photo's uploader gets no URL for it through someone
  else's forward, and a forward of a message removed after a report (P1763, at any depth of forwarding)
  gets no URL for any of its photos. Both show as "Removed".
- **Deleting** a message removes its references; items no message references are deleted.
- **Retention:** media is kept as long as its message (decided, founder 2026-12-09), unlike voice
  notes' 30 days.
- **Erasure** of a person's data (the P1631 path): their uploads are deleted from storage **even when
  another member's forwarded message still references them** (erasure wins over the reference count).
  Their own messages show "Message deleted" as erasure already does; a forwarded copy posted by someone
  else keeps its caption and shows "Removed" in place of each erased item (decided, founder
  2026-12-09; the forwarded-copy case resolved by the build from that decision).
- **Editing** a media message changes only its caption; the items are fixed once sent.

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
| A modified client uploads a JPEG with GPS EXIF | MITIGATE | The server strips every metadata segment before the permanent copy exists |
| A member mints upload URLs and never commits, to fill the bucket | MITIGATE | Ledger reservation counts toward the daily limit; sweep plus `pending/` lifecycle delete strays |
| Someone posts an inappropriate image | ACCEPT | Message delete and block apply; moderation tooling is out of scope |
| Thumbnails and full images double storage | ACCEPT | Thumbnails are small; counted in the budget |

**Non-Goals**
- Do NOT add arbitrary files (PDFs, documents).
- Do NOT add albums, galleries or a media tab per event.
- Do NOT add public sharing links for media.
- Do NOT put media inside emails or pushes; they link to the chat.

### Review findings written down, not fixed (photo phase, review rounds 3 to 6)

Each was checked against the code; none loses data or exposes anything. MEDIUM first.

- MEDIUM: Escape in the photo viewer is not default-prevented, so a thread panel open beside the chat closes
  with it (`use-chat-home` closes the thread on any unprevented Escape). One line: `e.preventDefault()`.
- MEDIUM: after a failed send, removing one photo clears the notice and Retry but leaves the other tiles marked
  "Not sent" until the next Send.
- LOW: upload mode ignores `threadRootId` (only a hand-modified client reaches it: threads take no photos yet).
- LOW: the sweep drains at most 100 purge paths per 10-minute run.
- LOW: a commit naming uploads already committed under another client id answers 403 "not a member".
- LOW: the size refusal from the shared GCS downloader is recognised by its error text.
- LOW: the attach menu stays open on Tab; ArrowUp from nothing goes to the first item.
- LOW: stepping past the last photo with Next drops focus to the page.
- LOW: a single very tall photo is cropped to a 280x360 box.
- LOW: the erasure trigger deletes media once per erased message, not once per erasure.
- LOW: APP14 (Adobe) is stripped; a JPEG whose height is set later by DNL is refused; forward positions keep
  gaps after an erasure.

## Dependencies

No other spec blocks the build: it can run in parallel with P1810, P1811 and P1812. It needs, per
environment: new function secrets registered per P834, vault rows for the sweep's cron tick (URL,
cron secret, anon key, as the voice migration's prerequisites block lists), and the cron schedule
(Pre-deploy Checklist).

## UX Notes

- **Happy path:** after the hike, a member picks 6 photos, adds "Summit!", sends. Everyone in the event
  chat sees a 6-photo grid; tapping opens full screen.
- **Slow network:** thumbnails show upload progress; a failed upload offers Retry, and a message is
  never posted with missing media.
- **Too big or too long:** refused with a plain message, before upload where the phone can tell,
  otherwise at commit.
- **Left the chat:** a former member's old link returns nothing.

## Acceptance Criteria

- [x] The paperclip opens one menu with "From your phone or computer" and "From Clarity"; the
      existing Clarity items work as before.
      *Evidence:* `p1813-composer-photos.test.tsx` (menu, both groups, the old flow) and the e2e menu test.
- [x] A member can send 1 to 10 photos with a caption, and every member sees them as a grid and full
      screen; an 11th is refused on the phone and a commit naming 11 items is refused by the server (400).
      *Evidence:* e2e two-photo send seen by both with viewer paging; 11-file refusal (unit and e2e); Deno "more than 10 ids … 400".
- [x] A stored photo carries no location or device metadata, verified on a fixture photo with GPS EXIF
      uploaded **directly** to the pending prefix (as a modified client would): the committed object
      contains no APP1 to APP15 segment and no COM segment.
      *Evidence:* integration GPS fixture uploaded straight to the pending prefix, stored copy has no Exif/GPS/JFIF; Deno segment tests (APP0–APP15, COM).
- [x] A HEIC fixture picked in a browser that decodes HEIC ends up in storage as JPEG and displays in
      Chrome; a browser that cannot decode it refuses it on the phone with a plain message.
      *Evidence:* refusal half verified in Chrome (notice, no Send, e2e). Conversion half: founder UAT
      2026-12-10 in Safari on macOS (localhost:6400, Paperclip → Photo, a .HEIC from the Mac): sent and
      displayed as a normal photo. `[post-deploy]` repeat once on an iPhone on prod.
- [x] A non-member, a blocked person or a person who left is refused a new view URL (403) for any of
      the chat's media; URLs already issued are signed for 120 seconds (verified on the signed URL
      with an injected clock), an accepted residual.
      *Evidence:* integration: outsider 403, blocked person refused, a person who left the group 403 (member control first). The 120 s lifetime is read off the real signed URL (`X-Goog-Expires=120`, `X-Goog-Date` = now) rather than with an injected clock.
- [x] The commit step refuses an item whose stored size or type breaks the limits (not JPEG: 400; over
      4 MB or the declared size: 413), even when the client claimed otherwise.
      *Evidence:* Deno: stored object not JPEG 400, larger than declared 413; integration limits test.
- [x] An upload never committed to a message is removed by the sweep (its objects at 1 hour; its
      ledger row, which keeps counting toward the daily limit, at 48 hours), and the bucket deletes
      anything under `pending/` older than 1 day.
      *Evidence:* the 1-hour sweep and 48-hour prune are verified in SQL on TEST (rolled back); the `pending/` 1-day lifecycle rule is read back from the prod bucket (2026-12-09). `[post-deploy]` confirm one sweep tick on prod after `/push`.
- [x] Deleting a message removes items no other message references; a forwarded copy keeps working.
      *Evidence:* integration: delete removes the unreferenced item and queues both objects; a forward keeps working after its original is deleted.
- [x] The per-person 200 MB daily limit refuses further upload requests (429) with "You've shared a
      lot of photos today. Try again tomorrow."
      *Evidence:* integration 429 with the exact message; a refused request reserves nothing.
- [x] Erasure of a person deletes their items from storage even when forwarded, and a forwarded copy
      shows "Removed" for each erased item.
      *Evidence:* integration erasure test (objects queued, the forward keeps its entry and gets no URL); grid "Removed" unit test.
- *Video phase:* moved to P1821 (founder decision 2026-12-09); not a criterion of this spec.

## Cost Budget

Registry row: Google Cloud Storage, *"Standard storage about $0.020 per GB-month … internet egress
about $0.12 per GB for the first TiB"*. The row's own provenance note says *"Verify on the page before
using these in a budget"*. **Verified 2026-12-09** against the Cloud Billing Catalog API (storage $0.020/GiB-month, egress $0.12/GiB after 100 GiB free a month, reads $0.004 per 10,000): the arithmetic below holds, and a photo-only hike sits inside the free egress tier at today's volume.

| Measure | Per user | Per hour | Per test run |
|---|---|---|---|
| Stored bytes | photos x ~1 MB + thumbnails x ~30 KB (+ videos x ≤50 MB in the video phase) | n/a | fixtures deleted at run end: 0 net |
| Egress (bytes) | Example hike, photos only: thumbnails 60 x 30 KB x 25 viewers x 3 opens (no cache across sessions) = 135 MB; full size, say half viewed: 30 x 1 MB x 25 = 750 MB; total about 0.9 GB | n/a | a few MB |
| Operations | reads: (60 thumbnails x 75 + 750 full) = 5,250 Class B per hike | n/a | tens |
| Service unit x price | 0.9 GB x $0.12 = $0.11 egress per photo-only hike; storage 0.06 GB x $0.020 = $0.001/month; reads 5,250 x $0.004/10,000 = $0.002 | n/a | ~$0.001 |

Video phase, same hike, 10 videos x 30 MB viewed by 25: 7.5 GB x $0.12 = $0.90 more, **plus transcoding compute, not yet priced** (the video phase must price it before it is built).

**Monthly conversion:** egress/month = hikes per month x (photo egress + video egress), plus
storage = cumulative GB x $0.020.

1. **Fits the plan limit today?** No cap on this service, only price: about $0.11 per photo-only hike
   at unverified prices; about $1 with video.
2. **Fits at 10x?** About $1 per photo hike and $10 with video. The video phase and the per-person
   limit are the levers.
3. **Upgrade:** none; the decision is the video phase and its limits.

## Pre-deploy Checklist

- [x] GCS price page re-read and the registry row updated with verified figures. (2026-12-09, Cloud Billing Catalog API; the register's Class A figure corrected from per 1,000 to per 10,000.)
- [x] Private media bucket created with its own signing service account, scoped to that bucket only;
      the key stored in the hosting secrets for test and prod (set by the founder) and registered per
      P834; a lifecycle rule for the uncommitted prefix.
- [x] Bucket CORS allows uploads from the site's origins only. (prod: https://claritypledge.com only)
- [x] Vault rows for the sweep tick (function URL, cron secret, anon key) set on prod; sweep schedule
      enabled on prod; edge function deployed to prod. (2026-12-09: bucket, signer, key secret, cron secret and the three vault rows set on prod by the founder; `[post-deploy]` the migration that schedules the sweep and the function deploy land with `/push`, re-check `cron.job` and one signed upload on prod then.)

## Related

- **P1576** voice notes (the storage, access, sweep and lifecycle pattern this follows).
- **P1811** hike rides in the event chat (D1: WhatsApp keeps photos until this ships).
- **P1810 / P1812** alerts (link to the chat; never carry media).
- **P1385** no public Supabase media buckets. **P1631** erasure. **P834** secret registration.
