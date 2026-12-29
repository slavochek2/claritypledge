/**
 * @file PlainPlacesLeftLine.tsx
 * @description P1819 (founder 2026-12-09: "if it's limited then it should show how many places"): under the registration
 * button of any limited event that is not a mastermind, "6 of 20 places left", from the first registration. Places left is
 * the server's own limit rule: the limit minus registrations other than the host's (register_for_hike,
 * register_with_meeting_answers). No line without a limit, and none at zero (the button already says the event is full).
 * The mastermind keeps its own "seats left" line (RegistrationQuestions.tsx), unchanged.
 */
import { useLanguage } from '@/i18n/use-language';
import { plural } from '@lingui/core/macro';

export function placesLeft(limit: number | null | undefined, attendees: ReadonlyArray<{ profileId: string }> | undefined, hostId: string | undefined): number | null {
  if (!limit || limit <= 0) return null;
  const taken = (attendees ?? []).filter((a) => a.profileId !== hostId).length;
  return Math.max(0, limit - taken);
}

export function PlainPlacesLeftLine({ limit, left: given, attendees, hostId, suffix, className = 'mt-2 text-center text-sm text-muted-foreground' }: {
  limit: number | null;
  /** P1927: places left already counted (event-places.ts), e.g. a hidden event's count read by link. Else from `attendees`. */
  left?: number | null | 'unknown';
  attendees?: ReadonlyArray<{ profileId: string }>;
  hostId?: string;
  /** Text joined after the count on the same line (the phone bar keeps to one line). */
  suffix?: string;
  className?: string;
}) {
  useLanguage();
  const left = given !== undefined ? given : placesLeft(limit, attendees, hostId);
  if (typeof left !== 'number' || left <= 0 || !limit) return null;
  return (
    <p className={className} data-testid="plain-places-left">
      {plural(left, { one: `# of ${limit} place left`, other: `# of ${limit} places left` })}{suffix ? ` · ${suffix}` : ''}
    </p>
  );
}
