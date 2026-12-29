/**
 * @file EventLocationRow.tsx
 * @description P1746: location display and gating for EventDetail,
 * kept in a sibling module so EventDetail.tsx (over the P1566 size limit) does not grow.
 */
import { copyOf } from '@/i18n/copy';
import { useLanguage } from '@/i18n/use-language';
import { t } from '@lingui/core/macro';
import { Link } from 'react-router-dom';
import { MapPin, Video } from 'lucide-react';
import type { EventWithHost } from '@/app/types';
import { classifyLocation, getLocationDisplayLabel, safeLinkHref, type LocationClassification } from '../location-utils';
import { getEventRoomUrl } from '../utils';

export function eventLocationState(
  event: Pick<EventWithHost, 'location' | 'meetingMode'>,
  isRsvpd: boolean,
  isHost: boolean,
): {
  locationInfo: LocationClassification;
  isVirtual: boolean;
  isOnlineCp: boolean;
  isOnlineEvent: boolean;
  locationGated: boolean;
} {
  const locationInfo = classifyLocation(event.location);
  const isVirtual = locationInfo.type === 'virtual';
  const isOnlineCp = event.meetingMode === 'online_cp';
  const isOnlineEvent = isOnlineCp || event.meetingMode === 'online_external' || isVirtual;
  const locationGated = isOnlineEvent && !isRsvpd && !isHost;
  return { locationInfo, isVirtual, isOnlineCp, isOnlineEvent, locationGated };
}

/** P1819 (founder 2026-12-09): every online event's location row reads this, next to the video icon, where an in-person
 *  event shows its place. Registered people and the host get it as the link to the call; the link itself is never shown. */
export const ONLINE_COPY = copyOf(() => ({
  location: t`Online video call`,
  /** P1819: the one line under the registration button of an online event, for someone not registered yet. */
  linkAfterRegister: t`You'll get the meeting link after you register.`,
  /** P1819: the same fact after the places count, on one line: "20 of 20 places left · meeting link after you register". */
  linkAfterRegisterShort: t`meeting link after you register`,
}));

function resolveDisplayRoomUrl(slug: string, eventId?: string): string {
  if (typeof getEventRoomUrl === 'function') {
    return getEventRoomUrl(slug, undefined, eventId);
  }
  const origin = typeof window !== 'undefined' ? window.location.origin : 'https://claritypledge.com';
  return `${origin}/events/${slug}/room`;
}

interface EventLocationRowProps {
  event: Pick<EventWithHost, 'slug' | 'location' | 'meetingMode'> & { id?: string };
  locationInfo: LocationClassification;
  locationGated: boolean;
  hikeMeetName?: string;
}

export function EventLocationRow({
  event,
  locationInfo,
  locationGated,
  hikeMeetName,
}: EventLocationRowProps) {
  useLanguage();
  if (locationGated) {
    return (
      <div className="flex items-center gap-3 mb-4 text-muted-foreground" data-testid="location-gated">
        <Video className="w-5 h-5 flex-shrink-0" />
        <span>{ONLINE_COPY.location}</span>
      </div>
    );
  }

  if (event.meetingMode === 'online_cp') {
    const roomUrl = resolveDisplayRoomUrl(event.slug, event.id);
    return (
      <Link
        to={`/events/${event.slug}/room`}
        state={{ fromEvent: true }}
        className="flex items-center gap-3 mb-4 text-muted-foreground hover:text-blue-600 transition-colors group"
        data-testid="location-link"
      >
        <Video className="w-5 h-5 flex-shrink-0" />
        <span className="group-hover:underline truncate min-w-0" title={roomUrl}>
          {ONLINE_COPY.location}
        </span>
      </Link>
    );
  }

  const isVirtualDisplay = event.meetingMode === 'online_external' || locationInfo.type === 'virtual';
  const locationIsUrl = locationInfo.type === 'maps'
    || locationInfo.type === 'virtual'
    || event.location.startsWith('http');

  return (
    <a
      href={safeLinkHref(locationInfo.href)}
      target="_blank"
      rel="noopener noreferrer"
      className="flex items-center gap-3 mb-4 text-muted-foreground hover:text-blue-600 transition-colors group"
      data-testid="location-link"
    >
      {isVirtualDisplay
        ? <Video className="w-5 h-5 flex-shrink-0" />
        : <MapPin className="w-5 h-5 flex-shrink-0" />
      }
      <span className={`group-hover:underline${locationIsUrl ? ' truncate min-w-0' : ''}`}>
        {hikeMeetName ? t`Meet at ${hikeMeetName}` : isVirtualDisplay ? ONLINE_COPY.location :getLocationDisplayLabel(locationInfo, event.location)}
      </span>
    </a>
  );
}
