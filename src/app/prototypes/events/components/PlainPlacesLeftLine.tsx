/**
 * @file PlainPlacesLeftLine.tsx
 * @description P1819 (founder 2026-12-09: "if it's limited then it should show how many places"): under the registration
 * button of any limited event that is not a mastermind, "6 of 20 places left", from the first registration. Places left is
 * the server's own limit rule: the limit minus registrations other than the host's (register_for_hike,
 * register_with_meeting_answers). No line without a limit, and none at zero (the button already says the event is full).
 * The mastermind keeps its own "seats left" line (RegistrationQuestions.tsx), unchanged.
 */
export function placesLeft(limit: number | null | undefined, attendees: ReadonlyArray<{ profileId: string }> | undefined, hostId: string | undefined): number | null {
  if (!limit || limit <= 0) return null;
  const taken = (attendees ?? []).filter((a) => a.profileId !== hostId).length;
  return Math.max(0, limit - taken);
}

export function PlainPlacesLeftLine({ limit, attendees, hostId }: {
  limit: number | null;
  attendees: ReadonlyArray<{ profileId: string }> | undefined;
  hostId: string | undefined;
}) {
  const left = placesLeft(limit, attendees, hostId);
  if (left === null || left <= 0 || !limit) return null;
  return (
    <p className="mt-2 text-center text-sm text-muted-foreground" data-testid="plain-places-left">
      {left} of {limit} {left === 1 ? 'place' : 'places'} left
    </p>
  );
}
