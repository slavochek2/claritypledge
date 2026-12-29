import { useLanguage } from '@/i18n/use-language';
import { Trans } from '@lingui/react/macro';
import { t } from '@lingui/core/macro';
import { Link } from 'react-router-dom';
import { MapPin, Video, Calendar, CheckCircle2, Crown, Ban } from 'lucide-react';
import type { EventWithHost } from '@/app/types';
import { formatDateShort } from '../utils';
import { getEventTimeDisplay } from '../event-time-display';
import { eventLocationState } from './EventLocationRow';
import { classifyLocation, getLocationDisplayLabel } from '../location-utils';
import { AttendeeAvatarStack } from './AttendeeAvatarStack';
import { displayGoingCount } from '@/app/utils/event-going';
import { HiddenEventMark } from './HiddenEventMark';
import { BannerImage } from '@/app/components/shared/banner/BannerImage';

interface EventCardProps {
  event: EventWithHost;
  isLoggedIn?: boolean;
  userId?: string;  // Pass from parent (EventsList uses useAuth)
  isUserGoing?: boolean;  // RSVP status checked by parent
  linkPrefix?: string;  // Override link base (e.g., '/prototype/events-mock')
  /** P1417: 'eager' where the card is above the fold (the home page's next events). */
  bannerLoading?: 'lazy' | 'eager';
}

export function EventCard({ event, isLoggedIn = false, userId, isUserGoing = false, linkPrefix = '/events', bannerLoading = 'lazy' }: EventCardProps) {
  useLanguage();
  const going = displayGoingCount(event);
  const eventDate = new Date(event.datetime);
  const userIsHost = isLoggedIn && !!userId && event.hostId === userId;
  const isCancelled = event.status === 'cancelled';
  // P1698 (founder decision 2026-11-17): one past rule for the whole card, so the badge and the count label never
  // disagree. Past = completed, or started (not the lists' 12h grace: this is the card's own tense).
  const isPast = event.status === 'completed' || eventDate < new Date();
  const locInfo = classifyLocation(event.location);
  // P1839: the event page's rule. In person: the event's own time. Online: the visitor's, then the host's.
  // The zone is named only to a visitor whose clock reads another time.
  const time = getEventTimeDisplay(eventDate, {
    hostTz: event.timezone,
    isOnline: eventLocationState(event, false, false).isOnlineEvent,
    clock24: true,
  });

  return (
    <Link
      to={`${linkPrefix}/${event.slug}`}
      className={`group block rounded-xl overflow-hidden bg-card transition-all duration-200 border border-border border-l-4 border-l-slate-300 ${
        isCancelled
          ? 'opacity-60 hover:opacity-80'
          : 'hover:shadow-lg hover:border-blue-300 hover:border-l-slate-300'
      }`}
      data-testid="event-card"
    >
      {/* Banner image - 16:9, only when bannerUrl is set. P1417: phones get the small copy; the grey
          slot shows while it loads and stays if every source fails. The phone banner (about 2:1) fits
          this slot; the middle of the desktop strip (5.6:1) cuts people out of a group photo. */}
      {event.bannerUrl && (
        <div className="w-full aspect-video overflow-hidden bg-muted" data-testid="event-card-banner">
          <BannerImage
            src={event.bannerMobileUrl ?? event.bannerUrl}
            alt={event.title}
            className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
            sizes="(min-width: 1024px) 400px, 50vw"
            loading={bannerLoading}
          />
        </div>
      )}

      {/* Status badges row */}
      {(userIsHost || isUserGoing || isCancelled || event.isHidden) && (
        <div className="px-4 pt-3 flex flex-wrap gap-1">
          {/* Relationship badge - show for both upcoming and cancelled */}
          {userIsHost && (
            <span className={`px-2 py-0.5 rounded-full text-xs font-medium flex items-center gap-1 ${
              isCancelled
                ? 'bg-gray-100 text-gray-600 border border-border'
                : 'bg-green-50 text-green-700 border border-green-200'
            }`}>
              <Crown className="w-3 h-3" />
              {isCancelled ? t`You Were Hosting` : isPast ? t`You Hosted` : t`You're Hosting`}
            </span>
          )}
          {isUserGoing && !userIsHost && (
            <span className={`px-2 py-0.5 rounded-full text-xs font-medium flex items-center gap-1 ${
              isCancelled
                ? 'bg-gray-100 text-gray-600 border border-border'
                : 'bg-green-50 text-green-700 border border-green-200'
            }`}>
              <CheckCircle2 className="w-3 h-3" />
              {isCancelled ? t`You Were Going` : isPast ? t`You Went` : t`You're Going`}
            </span>
          )}
          {/* P1603: only the host and the registered ever receive a hidden event in a list */}
          {event.isHidden && <HiddenEventMark />}
          {/* Cancelled badge - show below relationship badge */}
          {isCancelled && (
            <span className="px-2 py-0.5 rounded-full text-xs font-medium bg-red-50 text-red-700 border border-red-200 flex items-center gap-1">
              <Ban className="w-3 h-3" />
              <Trans>Cancelled</Trans>
            </span>
          )}
        </div>
      )}

      {/* Content */}
      <div className="p-4">
        {/* Time */}
        <div className="flex items-start gap-2 text-sm text-muted-foreground mb-2">
          <Calendar className="w-4 h-4 mt-0.5 flex-shrink-0" />
          <span data-testid="event-card-time">
            <Trans>{formatDateShort(eventDate, time.displayTz)} at {time.timeStart}</Trans>
            {time.clocksDiffer && <>{time.hostPart && ` ${time.label}`} <span className="inline-block">{time.hostPart ?? `(${time.label})`}</span></>}
          </span>
        </div>

        {/* Title */}
        <h3 className="font-semibold text-lg mb-2 group-hover:text-blue-600 transition-colors line-clamp-2">
          {event.title}
        </h3>

        {/* Host */}
        <p className="text-sm text-muted-foreground mb-2">
          <Trans>By {event.hostName}</Trans>
        </p>

        {/* Location */}
        <div className="flex items-center gap-2 text-sm text-muted-foreground mb-3">
          {locInfo.type === 'virtual'
            ? <Video className="w-4 h-4 flex-shrink-0" />
            : <MapPin className="w-4 h-4 flex-shrink-0" />
          }
          <span className="truncate">{getLocationDisplayLabel(locInfo, event.location)}</span>
        </div>

        {/* Footer: Attendees + Status */}
        <div className="flex items-center justify-between pt-3 border-t border-border">
          {/* Attendee avatars */}
          <div className="flex items-center gap-2">
            {event.attendees && event.attendees.length > 0 && (
              <AttendeeAvatarStack attendees={event.attendees} />
            )}
            {/* The host counts as going (founder, 2026-09-29) — display only; see event-going.ts. */}
            <span className="text-sm text-muted-foreground">
              {
                /* Cancelled first: a cancelled event never ran, past or not — it reads "were
                   going", never "attended" (and adds no host; see event-going.ts). */
                event.status === 'cancelled' ? t`${going} were going` :
                isPast ? t`${going} attended` : t`${going} going`
              }
            </span>
          </div>
        </div>
      </div>
    </Link>
  );
}
