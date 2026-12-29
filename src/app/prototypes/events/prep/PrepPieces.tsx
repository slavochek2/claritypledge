/**
 * @file PrepPieces.tsx
 * @description P1336 — the page-local compositions the approved prototype (/tree/p1336-d)
 * named: EventBox, SocialProof, the prep status badge and the confirmation PrepBlock. Each is
 * assembled from existing product components (RsvpConfirm's card, AddToCalendarMenu,
 * GroupChatBlock's glyphs and line, EventCard's AttendeeAvatarStack, LetterPrimaryCta)
 * — none of those is copied or restyled here.
 */
import { uiLocale } from '@/i18n/format';
import { useLanguage } from '@/i18n/use-language';
import { Trans } from '@lingui/react/macro';
import { plural, t } from '@lingui/core/macro';
import type { ReactNode } from 'react';
import { Check } from 'lucide-react';
import { FixedBottomBar } from '@/app/components/shared/fixed-bottom-bar';
import { Calendar, MapPin, MessagesSquare, Video } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { LetterPrimaryCta } from '@/app/components/letters/letter-primary-cta';
import type { EventWithHost } from '@/app/types';
import type { SocialPerson } from '@/app/data/event-prep-service';
import { AddToCalendarMenu } from '../components/AddToCalendarMenu';
import { AttendeeAvatarStack } from '../components/AttendeeAvatarStack';
import { TELEGRAM_GLYPH, WHATSAPP_GLYPH } from '../components/GroupChatBlock';
import { classifyGroupChat } from '../group-chat-utils';
import { classifyLocation, getLocationDisplayLabel, safeLinkHref } from '../location-utils';
import { formatDate, formatTime } from '../utils';
import { EventShareRow } from '../components/EventShareRow';
import { arrivalLeadMinutes, calendarWindow } from '../event-doors';
import { useMyRegistrationArrival } from '../use-my-arrival';
import { recipeForEvent } from '../series-recipes';
import type { Progress } from './prep-plan';
import type { PreparationMark } from './preparation-mark';
import { isHikeLayout, parseHikeDetails } from '../hike/hike-utils';
import { ridesOn } from '../rides/ride-offer';
import { RidesGroupLine } from '../rides/RidesGroupLine';

export const eventPageUrl = (slug: string) => `${window.location.origin}/events/${slug}`;

/** "Clarity Nights" for that series; any other preparation event reads "our events". */
export const seriesLabel = (event: Pick<EventWithHost, 'title'>) =>
  /clarity night/i.test(event.title) ? t`Clarity Nights` : 'our events'; // i18n-ignore: a value socialProofLine compares, never shown

/** Where the event meets: a hike's "Meet at <point>" (P1403), else the location's display label. */
export function placeLabel(event: EventWithHost): string {
  const location = classifyLocation(event.location);
  const meet = isHikeLayout(event) ? parseHikeDetails(event.hikeDetails)?.meetName : null;
  return meet ? t`Meet at ${meet}` : getLocationDisplayLabel(location, event.location);
}

/** RsvpConfirm's event details block. */
export function EventDetails({ event }: { event: EventWithHost }) {
  useLanguage();
  const start = new Date(event.datetime);
  const end = new Date(start.getTime() + event.durationMinutes * 60 * 1000);
  const location = classifyLocation(event.location);
  return (
    <div className="rounded-lg bg-muted/50 p-3 text-left" data-testid="event-details">
      <h2 className="mb-2 font-semibold">{event.title}</h2>
      <div className="space-y-2 text-sm">
        <div className="flex items-start gap-3">
          <Calendar className="mt-0.5 h-4 w-4 text-muted-foreground" />
          <p>
            {formatDate(start)}{' '}
            <span className="whitespace-nowrap text-muted-foreground">· {formatTime(start)} - {formatTime(end)}</span>
          </p>
        </div>
        <div className="flex items-start gap-3">
          {location.type === 'virtual'
            ? <Video className="mt-0.5 h-4 w-4 flex-shrink-0 text-muted-foreground" />
            : <MapPin className="mt-0.5 h-4 w-4 flex-shrink-0 text-muted-foreground" />}
          <a href={safeLinkHref(location.href)} target="_blank" rel="noopener noreferrer" className="min-w-0 break-words hover:underline">
            {/* P1403: a hike says where it meets, as the event page does. */}
            {placeLabel(event)}
          </a>
        </div>
      </div>
    </div>
  );
}

export function GroupChatButton({ url }: { url: string }) {
  useLanguage();
  const href = safeLinkHref(url);
  if (!href) return null;
  const { label, provider } = classifyGroupChat(url);
  const glyph = provider === 'whatsapp' ? WHATSAPP_GLYPH : provider === 'telegram' ? TELEGRAM_GLYPH : null;
  return (
    // One style everywhere (founder 2026-10-23): the outlined button with WhatsApp's green glyph. Where the group chat
    // is the next step (a hike's thank-yous) it says so by ORDER (first, full width), never by a loud filled colour.
    <Button asChild variant="outline" className="h-auto min-h-10 gap-2 whitespace-normal px-2 text-sm">
      <a href={href} target="_blank" rel="noopener noreferrer" data-testid="group-chat-link">
        {glyph ? (
          // WhatsApp's own green on the glyph only (UAT 2026-10-01): recognisable at a glance, while the
          // outlined button never competes with the screen's one primary action.
          <svg viewBox="0 0 24 24" fill="currentColor" className={`h-4 w-4 flex-shrink-0 ${provider === 'whatsapp' ? 'text-[#25D366]' : ''}`} aria-hidden="true">
            <path d={glyph} />
          </svg>
        ) : (
          <MessagesSquare className="h-4 w-4 flex-shrink-0" aria-hidden="true" />
        )}
        {label}
      </a>
    </Button>
  );
}

/** The group chat's brand glyph, WhatsApp's own green (the one recognisable mark, never a filled button). */
export function ChatGlyph({ url }: { url: string }) {
  useLanguage();
  const { provider } = classifyGroupChat(url);
  const glyph = provider === 'whatsapp' ? WHATSAPP_GLYPH : provider === 'telegram' ? TELEGRAM_GLYPH : null;
  return glyph ? (
    <svg viewBox="0 0 24 24" fill="currentColor" className={`h-4 w-4 flex-shrink-0 ${provider === 'whatsapp' ? 'text-[#25D366]' : ''}`} aria-hidden="true">
      <path d={glyph} />
    </svg>
  ) : (
    <MessagesSquare className="h-4 w-4 flex-shrink-0" aria-hidden="true" />
  );
}

/**
 * P1542 round 6 (decision 43): the group chat as a QUIET text link (glyph + underlined words, text-sm, no border),
 * for the screens whose one action is something else. The tap is recorded (`onOpen`) so the offer can stand down.
 */
export function GroupChatQuietLink({ url, label, onOpen, testId = 'group-chat-link' }: {
  url: string;
  label: string;
  onOpen?: () => void;
  testId?: string;
}) {
  const href = safeLinkHref(url);
  if (!href) return null;
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      onClick={onOpen}
      data-testid={testId}
      className="inline-flex min-h-10 items-center gap-1.5 whitespace-nowrap text-sm font-medium text-foreground underline underline-offset-4 hover:text-muted-foreground"
    >
      <ChatGlyph url={url} />
      {label}
    </a>
  );
}

/**
 * P1542 round 6c (F): the ONE group-chat offer of the hike flow (registration and feedback thank-yous): the quiet link
 * "WhatsApp group" (the app's own name for the provider, without "Join") and its small caption directly under it.
 * The caption's words differ per place; the look does not.
 */
export function GroupChatOffer({ url, caption, onOpen, captionTestId, testId }: {
  url: string;
  caption: string;
  onOpen?: () => void;
  captionTestId?: string;
  testId?: string;
}) {
  useLanguage();
  return (
    <div className="flex flex-col items-center" data-testid={testId}>
      <GroupChatQuietLink url={url} label={classifyGroupChat(url).name} onOpen={onOpen} />
      <p className="whitespace-pre-line text-xs text-muted-foreground [text-wrap:balance]" data-testid={captionTestId}>{caption}</p>
    </div>
  );
}

/**
 * P1542 round 6c (E): the join invitation, said one way wherever it appears (the feedback thank-you, and the room once
 * the feedback is in): the one blue button "Join <community>" and the line under it saying what follows.
 * Learned → the group terms; not yet (or part way) → the short learning first. The caller decides where onJoin goes.
 * (H) The label wraps to two balanced lines instead of crowding or clipping a long community name.
 */
export function JoinOffer({ community, learned, started, minutes, onJoin, testId = 'end-join' }: {
  community: string;
  learned: boolean;
  /** Part of the introduction already done. */
  started: boolean;
  /** Minutes the (rest of the) introduction takes; null while the estimate loads. */
  minutes: number | null;
  onJoin: () => void;
  testId?: string;
}) {
  useLanguage();
  const line = learned
    ? null
    : started
      ? minutes !== null
        ? plural(minutes, { one: 'About # minute left of the introduction.', other: 'About # minutes left of the introduction.' })
        : t`Part of the introduction is left.`
      : minutes !== null
        ? t`Starts with a ${minutes}-minute introduction to how we meet.`
        : t`Starts with a short introduction to how we meet.`;
  return (
    <div className="flex w-full flex-col items-center gap-2" data-testid={testId}>
      <LetterPrimaryCta
        label={t`Join ${community}`}
        onClick={onJoin}
        className="h-auto whitespace-normal px-6 py-3 text-center leading-tight [text-wrap:balance]"
      />
      {line && <p className="max-w-sm text-sm text-muted-foreground [text-wrap:balance]" data-testid="end-join-learn-first">{line}</p>}
    </div>
  );
}

function prepCalendarEvent(event: EventWithHost, atDoors: boolean) {
  return {
    id: event.id,
    eventId: event.id,
    title: event.title,
    description: event.description,
    location: event.location,
    slug: event.slug,
    meetingMode: event.meetingMode,
    ...calendarWindow(event.datetime, event.durationMinutes, atDoors, arrivalLeadMinutes(event)),
  };
}

/**
 * "You're registered": the check, the one heading, when and where, and Add to calendar. P1855 (founder, 2026-12-16): nothing else is
 * offered here. The page's one step follows below; Share comes when no step is left; the group and event chats are on the event page.
 */
export function RegisteredBlock({ event, viewerId, detailed = false, children }: {
  /** A Clarity Night and a mastermind keep what their page always showed: the event's name, its end, a place that opens its
   *  map, and the calendar after the start. */
  detailed?: boolean;
  /** How far the preparation is. */
  children?: ReactNode;
  event: EventWithHost;
  viewerId: string | null;
}) {
  useLanguage();
  const arrival = useMyRegistrationArrival(event, viewerId);
  const start = new Date(event.datetime);
  const date = start.toLocaleDateString(uiLocale('en-GB'), { weekday: 'short', day: 'numeric', month: 'short' });
  return (
    <section className="flex flex-col items-center gap-2 text-center" data-testid="registered-card">
      <Check className="h-8 w-8 text-green-600" aria-hidden="true" data-testid="registered-check" />
      <h1 className="text-2xl font-bold leading-tight text-foreground [text-wrap:balance]"><Trans>You&apos;re registered</Trans></h1>
      {detailed ? <div className="mt-2 w-full max-w-sm"><EventDetails event={event} /></div> : (
      <p className="text-sm text-muted-foreground [text-wrap:balance]" data-testid="registered-when">
        {/* Round 6c: the place keeps together. On a phone it takes its own line (no separator left at a line's start or
            end); from 640px the line reads "date · time · place". */}
        <span className="whitespace-nowrap">{date} · {formatTime(start)}</span>
        <span className="hidden sm:inline"> · </span>
        <br className="sm:hidden" />
        <span className="inline-block">{placeLabel(event)}</span>
      </p>
      )}
      {(detailed || beforeStart(event)) && <AddToCalendarMenu event={prepCalendarEvent(event, !!arrival?.atDoors)} trigger="link" />}
      {children}
    </section>
  );
}

const beforeStart = (event: EventWithHost) => Date.now() < new Date(event.datetime).getTime();

/** P1855: the last thing on the confirmation, once no step is left: the event page's row of share icons. A hike's goes at the start. */
export function RegisteredShare({ event }: { event: EventWithHost }) {
  useLanguage();
  const hike = recipeForEvent(event).registration === 'hike';
  if (hike && !beforeStart(event)) return null;
  return <EventShareRow title={event.title} url={eventPageUrl(event.slug)} label={hike ? t`Share this hike:` : t`Share this event:`} testId="registered-share-row" className="mt-8" />;
}

/** GroupChatBlock's own line (founder-authored; P1387, 2026-10-02: one line). Shared by the event box and
 *  the hike feedback thank-you (P1542 round 3), so the coordination words are said one way. */
export function GroupChatLine({ url, plain = false }: { url: string; plain?: boolean }) {
  useLanguage();
  const isWhatsApp = classifyGroupChat(url).provider === 'whatsapp';
  return (
    <p className="text-xs text-muted-foreground" data-testid="group-chat-line">
      {/* P1542 VQA round 5: `plain` (a hike, whose button right above already says "Join WhatsApp group") drops
          the repeated name and keeps only the purpose. Clarity Night keeps its founder-authored line. */}
      {plain ? t`Last-minute changes, questions, lifts.` : isWhatsApp ? t`WhatsApp group: last-minute changes, questions, lifts.` : t`Group chat: last-minute changes, questions, lifts.`}
    </p>
  );
}

/**
 * The event box of the preparation's end screen: details, Add to calendar and the
 * group chat side by side, GroupChatBlock's line, then the share row (the event page, never this
 * flow's URL).
 */
export function EventBox({
  event,
  groupChatUrl,
  title,
  testId,
  note,
  plainChatLine = false,
  viewerId = null,
}: {
  event: EventWithHost;
  groupChatUrl: string | null;
  /** The person whose own arrival time the calendar invite uses (P1529). */
  viewerId?: string | null;
  title: ReactNode;
  testId: string;
  note?: ReactNode;
  /** P1542 VQA round 5 (a hike's end of learning): the caption without the repeated "WhatsApp group:", and the
   *  calendar and group chat stacked below 640px instead of wrapping to three lines side by side. */
  plainChatLine?: boolean;
}) {
  useLanguage();
  const pageUrl = eventPageUrl(event.slug);
  const arrival = useMyRegistrationArrival(event, viewerId);
  const calendarEvent = prepCalendarEvent(event, !!arrival?.atDoors);
  return (
    <section className="space-y-3 rounded-xl border border-border bg-card p-4 text-center shadow-sm" data-testid={testId}>
      {title}
      <EventDetails event={event} />
      {note}
      <div
        // AddToCalendarMenu's own outline Button, sized down to sit beside the group button.
        className={`grid gap-2 [&_button]:h-auto [&_button]:min-h-10 [&_button]:whitespace-normal [&_button]:px-2 [&_button]:text-sm ${groupChatUrl ? (plainChatLine ? 'grid-cols-1 sm:grid-cols-2' : 'grid-cols-2') : 'grid-cols-1'}`}
        data-testid={`${testId}-actions`}
      >
        <AddToCalendarMenu event={calendarEvent} />
        {groupChatUrl && <GroupChatButton url={groupChatUrl} />}
      </div>
      {groupChatUrl && (ridesOn(event) ? <RidesGroupLine eventId={event.id} withGroup /> : <GroupChatLine url={groupChatUrl} plain={plainChatLine} />)}
      {/* P1387 (founder, 2026-10-02): "Share" on the same line as the icons — on screens ≥640px. P1403:
          one shared row; below 640px the label takes its own line so all six buttons fit at 320px. */}
      <EventShareRow title={event.title} url={pageUrl} testId={`${testId}-share`} className="border-t border-border pt-3" />
    </section>
  );
}

/**
 * The social-proof line (founder, UAT 2026-10-01): earlier events and this event are two separate
 * scopes, named as such, so neither number reads as part of the other:
 *   both          → "12 people opted in at previous Clarity Nights, and 1 for this event"
 *   earlier only  → "11 people opted in at previous Clarity Nights"
 *   this only     → "3 people prepared for this event"
 * Nothing at 0. `previous` counts the series' earlier events only; `verb` is "prepared for" /
 * "opted in at".
 */
export function socialProofLine(verb: 'prepared for' | 'opted in at', previous: number, thisOne: number, label: string): string | null {
  const prepared = verb === 'prepared for';
  // 'our events' is the value seriesLabel gives for a series with no name of its own.
  const ours = label === 'our events';
  if (previous <= 0 && thisOne <= 0) return null;
  if (previous <= 0) {
    return prepared
      ? plural(thisOne, { one: '# person prepared for this event', other: '# people prepared for this event' })
      : plural(thisOne, { one: '# person opted in for this event', other: '# people opted in for this event' });
  }
  if (thisOne <= 0) {
    if (ours) {
      return prepared
        ? plural(previous, { one: '# person prepared for our previous events', other: '# people prepared for our previous events' })
        : plural(previous, { one: '# person opted in at our previous events', other: '# people opted in at our previous events' });
    }
    return prepared
      ? plural(previous, { one: `# person prepared for previous ${label}`, other: `# people prepared for previous ${label}` })
      : plural(previous, { one: `# person opted in at previous ${label}`, other: `# people opted in at previous ${label}` });
  }
  if (ours) {
    return prepared
      ? plural(previous, { one: `# person prepared for our previous events, and ${thisOne} for this event`, other: `# people prepared for our previous events, and ${thisOne} for this event` })
      : plural(previous, { one: `# person opted in at our previous events, and ${thisOne} for this event`, other: `# people opted in at our previous events, and ${thisOne} for this event` });
  }
  return prepared
    ? plural(previous, { one: `# person prepared for previous ${label}, and ${thisOne} for this event`, other: `# people prepared for previous ${label}, and ${thisOne} for this event` })
    : plural(previous, { one: `# person opted in at previous ${label}, and ${thisOne} for this event`, other: `# people opted in at previous ${label}, and ${thisOne} for this event` });
}

export function SocialProof({
  line,
  people,
  testId,
}: {
  line: string | null;
  people: SocialPerson[];
  testId: string;
}) {
  if (!line) return null;
  return (
    <div className="flex flex-col items-center gap-2 pt-1 text-center" data-testid={testId}>
      {people.length > 0 && (
        // At most 4 faces: the stack's "+N" counts the list it is given (capped at 5 by the RPC),
        // not the people — the line beside it carries the real number. Plain faces, no pledge
        // ring: here they only say "real people did this" (UAT 2026-10-01).
        <AttendeeAvatarStack size="lg" attendees={people.slice(0, 4).map((p) => ({ ...p, hasPledged: false }))} />
      )}
      <span className="text-sm text-muted-foreground">{line}</span>
    </div>
  );
}

/**
 * "Prepared ✓" or "{k} of {M} steps" — what the host checks on the attendee's phone. A quiet
 * line, not a badge: it confirms a state, it is not an action (UAT 2026-10-01: the green pill
 * read as a floating alert).
 */
export function PrepStatus({ progress, started }: { progress: Progress; started: boolean }) {
  if (progress.complete) {
    return (
      <span className="text-sm font-medium text-muted-foreground" data-testid="prep-status">
        <Trans>Prepared</Trans> <span className="text-green-600 dark:text-green-400">✓</span>
      </span>
    );
  }
  if (!started || progress.done === 0) return null;
  return (
    <span className="text-sm font-medium text-muted-foreground" data-testid="prep-status">
      <Trans>{progress.done} of {progress.total} steps</Trans>
    </span>
  );
}

/** P1855: the required ask. The number is kept whole, as at 320px the line would break inside "15-minute"; unknown, it is left out. */
const requiredAsk = (minutes: number | null) =>
  minutes === null ? t`Do your preparation` : <><Trans>Do your <span className="whitespace-nowrap">{minutes}-minute</span> preparation</Trans></>;

/**
 * The confirmation's prep block (variant D, round E). The why line always shows. 0 done: the
 * ask + Prepare now / Remind me by email. 1..M-1 done: "{k} of {M} steps done" + Continue
 * your preparation. Done: nothing here — the box carries "Prepared ✓". Never "0 of M".
 * P1855: it stands BELOW "You're registered", which leads the page, so its line is an h2. On a phone the
 * buttons and the social proof pin; the bottom menu is hidden on this route.
 */
export function PrepBlock({
  progress,
  minutes,
  reminded,
  proof,
  onPrepare,
  onRemind,
  required = false,
  mark = 'optional',
  secondary = false,
  pendingMinutes = 10,
}: {
  /** P1855: what the ask says (`preparationMark`): required is told, optional is asked. The words only. */
  mark?: PreparationMark;
  /** P1855: the page's main button is another one (Join the room): this is the second, and it is not pinned. */
  secondary?: boolean;
  /** P1529 E4: the mastermind's canvas-at-the-event words, without the reminder. Not the mark (see `mark`). */
  required?: boolean;
  /** The number shown until `minutes` is known: the series' stated length, else 10 (P1675 R10). P1855: null is "not known yet",
   *  and a required one then names no number (a mastermind's depends on the person's role: 10 or 25). */
  pendingMinutes?: number | null;
  progress: Progress;
  minutes: number | null;
  reminded: boolean;
  proof: { line: string | null; people: SocialPerson[] };
  onPrepare: () => void;
  onRemind: () => void;
}) {
  useLanguage();
  if (progress.complete) return null;
  const notStarted = progress.done === 0;
  const prepareLabel = notStarted ? t`Prepare now` : t`Continue your preparation`;
  // P1387: pinned on a phone. Below another main button (P1855) it stays in the page.
  const ActionsPlace = secondary ? 'div' : FixedBottomBar;
  const actions = (
      <div className="flex flex-col items-center gap-1" data-testid="confirm-actions">
        {secondary ? (
          <Button variant="outline" className="min-h-12 w-full max-w-sm rounded-full text-base font-semibold" onClick={onPrepare}>{prepareLabel}</Button>
        ) : (
          <LetterPrimaryCta label={prepareLabel} onClick={onPrepare} />
        )}
        {notStarted && !required &&
          (reminded ? (
            <p
              aria-live="polite"
              className="flex min-h-11 items-center py-1 text-center text-sm font-medium text-green-600"
              data-testid="reminder-confirmation"
            >
              <Trans>✓ We&apos;ll email you a reminder</Trans>
            </p>
          ) : (
            <LetterPrimaryCta label={t`Remind me by email`} onClick={onRemind} variant="secondary" />
          ))}
      </div>
  );
  return (
    <>
      {/* P1387 (founder, 2026-10-02): ONE subtitle (was four sentences). [DRAFT] subtitle copy. */}
      <section className="space-y-2 pt-2 text-center" data-testid="prep-block">
        {notStarted ? (
          <>
            {/* Rendered at once: the series' stated length (P1675 R10: Clarity Night and hikes, 15), else 10, stands in until the points load. */}
            <h2 className="text-xl font-bold leading-tight text-foreground [text-wrap:balance]" data-testid="prep-question" data-ready={minutes !== null}>
              {required || mark === 'required'
                ? requiredAsk(minutes ?? (required ? 15 : pendingMinutes))
                : t`Do you have ${minutes ?? pendingMinutes ?? 10} minutes to prepare for the event?`}
            </h2>
          </>
        ) : required || mark === 'required' ? (
          // P1855: still required after the first step, in the same words; how far it is stands under it.
          <>
            <h2 className="text-xl font-bold leading-tight text-foreground [text-wrap:balance]">
              {requiredAsk(minutes)}
            </h2>
            <p className="text-base font-medium text-foreground" data-testid="prep-progress"><Trans>{progress.done} of {progress.total} steps done</Trans></p>
          </>
        ) : (
          <h2 className="text-xl font-bold leading-tight text-foreground" data-testid="prep-progress">
            <Trans>{progress.done} of {progress.total} steps done</Trans>
          </h2>
        )}
        {/* The why is always shown (P1336), in both states. */}
        <p className="text-base leading-relaxed text-muted-foreground" data-testid="prep-why">
          {required
            ? t`Preparation is required: at home before the event, or 15 minutes early at the venue. We make your Clarity Canvas together at the event.`
            : t`Our events have a special structure. A short preparation makes the discussions more meaningful.`}
        </p>
      </section>
      {/* On a phone the decision is pinned with its social proof (as the opt-in step does), and
          enters once with a soft slide-up — no repeating pulse. Desktop: in the page under the
          question. The bottom menu is hidden on this route, as on every prep step. */}
      <ActionsPlace className={secondary ? 'mt-4 flex flex-col items-center' : 'animate-in fade-in slide-in-from-bottom-4 duration-500 lg:static lg:mt-4 lg:animate-none lg:rounded-none lg:border-0 lg:bg-transparent lg:p-0'}>
        {notStarted && proof.line && (
          <div className="mb-2 w-full max-w-sm">
            <SocialProof testId="prepared-proof" line={proof.line} people={proof.people} />
          </div>
        )}
        {actions}
      </ActionsPlace>
    </>
  );
}
