/**
 * What changed in each terms version, shown in the re-acceptance popup.
 *
 * A returning user asked to accept updated terms must be told what changed, not
 * only handed two long documents. `headline` is the one visible sentence;
 * `highlights` open on demand behind "Show more". Bumping CURRENT_TERMS_VERSION without adding an
 * entry here fails src/tests/terms-change-summary.test.ts.
 *
 * `requiresConsent` picks how returning users are told. false: a dismissible
 * banner (notice; continued use is acceptance). true: the blocking popup, for a
 * change that needs fresh, explicit consent. Bumps are batched into the
 * quarterly terms review, not made per edit (decisions.md 2026-09-14, P1307 D15).
 *
 * How to write an entry (founder, P1596): the reader has never seen the feature and does not know our
 * words. A notice that opens with "we changed the terms" reads as taking something away, so when the
 * version comes with something new, `title` announces it and `headline` says what the person gains.
 * Never invent a gain: a change with no new benefit is kind 'terms-only' and says plainly what
 * changed. Kind (what the news is) and requiresConsent (how much agreement it needs) are separate:
 * a new feature can still need the blocking popup. The costs people
 * would mind most (who can see it, what happens to someone who does not use it) belong in `headline`,
 * visible without opening anything. The rest goes in `highlights`. The "updated Terms" line and "you agree" sit below, added by the component.
 */
import { copyOf } from '@/i18n/copy';
import { t } from '@lingui/core/macro';
export interface TermsChangeSummary {
  requiresConsent: boolean;
  /** 'feature': the version brings something new, and the title must start with "New". */
  kind: 'feature' | 'terms-only';
  /** Opens the notice: the new thing, or for terms-only what changed, in a few plain words. */
  title: string;
  headline: string;
  /** At most three plain-language lines; the full documents carry the rest. */
  highlights: string[];
}

/** Newest first: termsPrompt reads this order to find what someone has not seen. */
export const TERMS_CHANGES: Record<string, TermsChangeSummary> = copyOf(() => ({
  'v2.3': {
    // Notice, not re-acceptance (founder, 2026-12-19, P1879; words approved the same day): Support opens to every member.
    requiresConsent: false,
    kind: 'feature',
    title: t`New: ask ClarityPledge Support`,
    headline: t`Open Help in the menu to ask an AI how to use ClarityPledge or where to start. Our team can read these support chats, so we can answer your requests and improve support.`,
    highlights: [
      t`We read support chats only. This does not give us access to your other chats or your mirror agent.`,
      t`Your question, the recent messages in that chat and your name go to Google's Gemini to write the answer.`,
      t`If you tap "Ask the team" and then Send, your message reaches us by email. We delete it 12 months after we answer.`,
    ],
  },
  'v2.2': {
    // Notice, not re-acceptance (P1632, as v1.9 for P1631): Clarify drafts stories as well as points, also from files.
    requiresConsent: false,
    kind: 'feature',
    title: t`New feature: your mirror agent can draft your story, not only your point`,
    headline: t`Clarify can now draft the story behind your point from a chat, a file or a pasted conversation, using Google's Gemini. A draft is private to you until you publish it. If you publish it as public, anyone can read it.`,
    highlights: [
      t`Your agent asks which lines in a file or pasted conversation are yours before it writes a story from them.`,
      t`We keep the text of a file, not the file, and delete it after about 30 days. A conversation you paste also stays in your chat until you delete that message.`,
      t`If your material names other people, their details go to Google too, so only share what you have the right to share.`,
    ],
  },
  'v2.1': {
    // Notice, not re-acceptance (P1815): event reminders and message alerts are optional notification emails, on by default.
    requiresConsent: false,
    kind: 'feature',
    title: t`New: choose which emails you get`,
    headline: t`Event reminders and message alerts are on by default, and you can now turn each of them off, in Settings or from the link in any of those emails.`,
    highlights: [
      t`You can also mute a single chat.`,
      t`Sign-in links, registration confirmations and changes to your events are always sent.`,
    ],
  },
  'v2.0': {
    // Notice, not re-acceptance (founder, 2026-12-03): the list has been public since P1226; the documents now say so.
    requiresConsent: false,
    kind: 'terms-only',
    title: t`Your name shows on the page of an event you register for`,
    headline: t`Anyone who opens the event page can see your name, picture and a link to your profile, also after the event. Our Privacy Policy used to say only the host and other attendees could. Cancelling takes you off the list.`,
    highlights: [
      t`At a hidden event, only the host and registered attendees can see who is coming.`,
      t`Only the host and registered attendees can see a waiting list. If the host gives you a place, you move to the list of people coming.`,
      t`Your picture may also appear next to the event in lists of events and on the page of the group that runs it.`,
    ],
  },
  'v1.9': {
    // Notice, not re-acceptance (founder decision 2026-11-14, P1631: notice via the existing banner,
    // no email): Clarify can now publish a point into a chat. Drafts stay private until published;
    // privacy.md carries the full text.
    requiresConsent: false,
    kind: 'feature',
    title: t`New feature: your mirror agent can draft a point from a chat`,
    headline: t`With Clarify, your mirror agent can draft a point from a message, a conversation, a whole chat or what is being said live (at an event, only your own table's speech). The text goes to Google's Gemini without the authors' names. The draft is private to you until you publish it, and a published point is a card that only that chat's readers can read and take a position on.`,
    highlights: [
      t`Nobody can forward a published point card out of its chat. A story written from a card is readable by exactly the same readers as the card.`,
      t`If you delete your account, a point card you published stays, without your name, when someone else has taken a position on it.`,
      t`The text you give Clarify goes to Google without the authors' names, so only share what you have the right to share.`,
    ],
  },
  'v1.8': {
    // P1529 D13, D23. Wording and notice (not re-acceptance) reviewed by Gemini 4 Argon at the founder's request: consent is also taken at registration and in the room.
    requiresConsent: false,
    kind: 'feature',
    title: t`New feature: your canvas can get better after each conversation at an event`,
    headline: t`At events built around Clarity Canvases, what you say at a table can be used by the Clarity Canvas owner's AI mirror to draft their next version. An automated filter works to remove your names and numbers, and the owner reviews the draft before deciding whether to publish it to their canvas's audience.`,
    highlights: [
      t`When the owner asks for a next version, the transcript lines from that table that they can read are copied into their private mirror chat and sent to Google's Gemini to write the draft.`,
      t`Deleting your account removes your words from those chat copies, though not from canvases already published.`,
    ],
  },
  'v1.7': {
    // Notice, not re-acceptance (founder, P1536, 2026-11-04; overrides the quarterly batching of
    // decisions.md 2026-09-14): drafting a canvas sends the owner's material to Gemini. Retention
    // follows spec P1536 D16: text of uploads deleted at Publish, or kept at most 30 days while a
    // further canvas is offered. Original files are not kept; privacy.md carries the full text.
    requiresConsent: false,
    kind: 'feature',
    title: t`New feature: your mirror agent can draft or update your canvas`,
    headline: t`Give your mirror agent files, links or text and it writes draft points for a canvas, using Google's Gemini. What you give it, and the canvas so far, goes to Google. The draft stays private to you until you publish it.`,
    highlights: [
      t`If your material names other people, their details go to Google too, so only share what you have the right to share.`,
      t`We keep the text of your uploads, not the files. Publishing deletes it, or keeps it for at most 30 days while your agent offers another canvas from the same material. Discarding the draft, or deleting the canvas or your account, deletes it too.`,
      t`Our policy now has one rule for every AI feature: we announce a new AI provider, a new kind of data or a new purpose before it starts.`,
    ],
  },
  'v1.6': {
    // Notice, not re-acceptance (founder, P1592): transcription at an event now reaches the event's
    // channel. The person transcribing still switches it on themselves (D7).
    requiresConsent: false,
    kind: 'feature',
    title: t`New feature: keep your event conversations in writing`,
    headline: t`At events that offer it, you can save what you say as text in the event's chat. The host and attendees can read and forward it, and someone nearby with it on may pick up your voice and post it under their name.`,
    highlights: [
      t`It appears under your name after each part of the event, and anything said in between is posted at the end. People who weren't there can read it too.`,
      t`We keep your audio. Google's Gemini turns it into text, and we may use it, with names removed (a voice can still identify someone), to improve our AI.`,
      t`If people talk over each other, some words may be missing.`,
    ],
  },
  'v1.5': {
    // Blocking (founder, P1544): reverses the earlier promise that no AI reads a chat. The mirror agent
    // sends recent chat text, other members' messages included, to the Gemini API (privacy.md).
    requiresConsent: true,
    kind: 'feature',
    title: t`New: your mirror agent can answer you`,
    headline: t`Your mirror agent can now answer you, using Google's Gemini. It reads your recent chat messages, and other members' agents may read what you post.`,
    highlights: [
      t`It reads recent messages from your chats, up to a limit, and only you see its answer.`,
      t`Other members' mirror agents may read what you post in a chat you share with them.`,
      t`To object, delete your messages or your account. Leaving a chat does not remove what you posted.`,
    ],
  },
  'v1.4': {
    // Blocking (founder): this version newly describes voice profiles, biometric data on
    // a consent basis with no separate prompt of their own (privacy.md), so it asks for
    // explicit acceptance. Later versions default to the banner unless they need consent.
    requiresConsent: true,
    kind: 'terms-only',
    title: t`We've updated our Terms and Privacy Policy`,
    headline: t`We now say clearly who handles your data, including voice and analytics.`,
    highlights: [
      t`Our analytics can replay how you move around the site.`,
      t`We list every service that handles your data, and where it's stored (US or EU).`,
      t`We explain how we use your voice audio and transcripts.`,
    ],
  },
}));
