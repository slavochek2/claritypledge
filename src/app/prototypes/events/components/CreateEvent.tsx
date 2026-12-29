import { useLanguage } from '@/i18n/use-language';
import { Trans } from '@lingui/react/macro';
import { t } from '@lingui/core/macro';
import { useState, useEffect } from 'react';
import { useNavigate, useSearchParams, Link } from 'react-router-dom';
import { toast } from 'sonner';
import { Calendar, Clock,
  MessagesSquare, FileText, Globe, Users } from 'lucide-react';
import { limitError, parseLimit } from '../event-limit';
import { MeetingModeField, locationValidationError } from './MeetingModeField';
import { validateGroupChatUrl } from '../group-chat-utils';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Label } from '@/components/ui/label';
import { ClarityPageLoader } from '@/components/ui/clarity-loader';
import { FocusHeader } from '@/app/components/layout/focus-header';
import { useAuth } from '@/auth';
import { eventsService } from '@/app/data/events-service';
import { organizationsService } from '@/app/data/organizations-service';
import type { Organization } from '@/app/data/organizations-service.interface';
import type { EventMeetingMode } from '@/app/types';
import { meetingModeOf } from '@/app/types/event-fields';
import { DURATIONS, TIMEZONES } from '../utils';
import { HiddenEventField } from './HiddenEventField';
import { PrepSettingsFields, defaultPreparation, normalizeStatementTag, validateStatementTag } from '../prep/PrepSettingsFields';

export function CreateEvent() {
  useLanguage();
  const navigate = useNavigate();
  const { session, isLoading } = useAuth();
  const isAuthenticated = !!session;

  // Form state
  const [title, setTitle] = useState('');
  const [date, setDate] = useState('');
  const [time, setTime] = useState('18:00');
  // Default to user's timezone, fallback to America/Los_Angeles
  const [timezone, setTimezone] = useState(() => {
    try {
      return Intl.DateTimeFormat().resolvedOptions().timeZone;
    } catch {
      return 'America/Los_Angeles';
    }
  });
  const [durationMinutes, setDurationMinutes] = useState(120); // 2 hours default
  const [meetingMode, setMeetingMode] = useState<EventMeetingMode>('in_person');
  const [location, setLocation] = useState('');
  const [groupChatUrl, setGroupChatUrl] = useState('');
  const [maxAttendees, setMaxAttendees] = useState(''); // P1529 UAT round 1: empty = no limit
  // P1336: defaulted from the series (Clarity Night on, hikes off) until the host touches it.
  const [preparationEnabled, setPreparationEnabled] = useState(false);
  const [preparationTouched, setPreparationTouched] = useState(false);
  const [statementTag, setStatementTag] = useState('');
  const [isHidden, setIsHidden] = useState(false); // P1603: off unless the host ticks it
  useEffect(() => {
    if (!preparationTouched) setPreparationEnabled(defaultPreparation(title));
  }, [title, preparationTouched]);
  const [description, setDescription] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});

  /**
   * P1060: `/events/new?org=<slug>` — the org page's Host Event link carries the
   * organization forward so the created event belongs to it. Before this, the
   * parameter was appended and never read, so hosting from a group page filed an
   * unaffiliated event.
   *
   * The slug is URL-supplied and therefore untrusted. It is resolved to an id here
   * ONLY to render the context line and to send a real id; the authorization decision
   * is NOT made here. The database trigger (events_org_requires_organizer) is what
   * refuses an event whose org the host does not organize. This state is a
   * convenience, never a permission.
   *
   * `undefined` = not yet resolved. `null` = no org, or a slug that resolved to
   * nothing, or the caller is not an organizer of it — all three collapse to "create
   * a standalone event", which is always allowed.
   */
  const [searchParams] = useSearchParams();
  const orgSlugParam = searchParams.get('org');
  const [hostingOrg, setHostingOrg] = useState<Organization | null | undefined>(
    orgSlugParam ? undefined : null,
  );

  useEffect(() => {
    if (!orgSlugParam) { setHostingOrg(null); return; }
    let cancelled = false;
    (async () => {
      try {
        const org = await organizationsService.getOrganizationBySlug(orgSlugParam);
        if (cancelled) return;
        if (!org) { setHostingOrg(null); return; }
        // Only claim the org if this user actually organizes it. A non-organizer who
        // edits the URL gets a plain standalone event rather than a submit the
        // database will reject — the failure is prevented, not merely reported.
        const membership = await organizationsService.getMyMembership(org.id);
        setHostingOrg(membership?.role === 'organizer' ? org : null);
      } catch (err) {
        // Never block event creation on this lookup: falling back to a standalone
        // event is the safe, always-permitted outcome.
        console.error('Failed to resolve hosting organization', err);
        if (!cancelled) setHostingOrg(null);
      }
    })();
    return () => { cancelled = true; };
  }, [orgSlugParam]);

  /**
   * P1757: `/events/new?from=<slug>` prefills the form from an event the caller hosts
   * (Duplicate). Date stays empty. A non-host, a missing event or a failed load all fall
   * back to the normal empty form. Nothing is created until the host submits.
   */
  const fromSlug = searchParams.get('from');
  const userId = session?.user?.id;
  useEffect(() => {
    if (!fromSlug || !userId) return;
    let cancelled = false;
    (async () => {
      try {
        const src = await eventsService.getEventBySlug(fromSlug);
        if (cancelled || !src || src.hostId !== userId) return;
        setTitle(src.title);
        setDescription(src.description);
        setMeetingMode(meetingModeOf(src.meetingMode));
        setLocation(src.location ?? '');
        setDurationMinutes(src.durationMinutes);
        setTimezone(src.timezone);
        setMaxAttendees(src.maxAttendees ? String(src.maxAttendees) : '');
        setTime(new Date(src.datetime).toTimeString().slice(0, 5));
        setPreparationTouched(true);
        setPreparationEnabled(src.preparationEnabled ?? false);
        setStatementTag(src.statementTag ?? '');
        setIsHidden(src.isHidden === true);
        if (src.hasGroupChat) {
          try {
            const url = await eventsService.getEventGroupChatUrl(src.id);
            if (!cancelled && url) setGroupChatUrl(url);
          } catch (err) {
            console.error('[CreateEvent] Failed to load group chat link for duplicate:', err);
          }
        }
        // Group: only when the caller still organizes it; otherwise dropped silently.
        // The service has no by-id read, so resolve through the public directory.
        if (src.orgId && !orgSlugParam) {
          const org = (await organizationsService.listPublicOrganizations()).find((o) => o.id === src.orgId);
          if (!org || cancelled) return;
          const membership = await organizationsService.getMyMembership(org.id);
          if (!cancelled && membership?.role === 'organizer') setHostingOrg(org);
        }
      } catch (err) {
        console.error('[CreateEvent] Failed to load event to duplicate:', err);
      }
    })();
    return () => { cancelled = true; };
  }, [fromSlug, userId, orgSlugParam]);

  // Show the page loader while checking auth
  if (isLoading) return <ClarityPageLoader />;

  // Redirect if not logged in
  if (!isAuthenticated) {
    return (
      <div className="min-h-screen bg-background flex items-center justify-center">
        <div className="text-center">
          <h1 className="text-2xl font-bold mb-2"><Trans>Sign Up to Host Events</Trans></h1>
          <p className="text-muted-foreground mb-4"><Trans>You need an account to host events.</Trans></p>
          <Link to="/signup">
            <Button className="bg-blue-500 hover:bg-blue-700 text-white"><Trans>Sign Up</Trans></Button>
          </Link>
        </div>
      </div>
    );
  }

  const validate = () => {
    const newErrors: Record<string, string> = {};

    if (!title.trim() || title.length < 5) {
      newErrors.title = t`Title must be at least 5 characters`;
    }
    const limitProblem = limitError(maxAttendees);
    if (limitProblem) newErrors.maxAttendees = limitProblem;
    if (!date) {
      newErrors.date = t`Please select a date`;
    } else {
      if (!time) {
        newErrors.date = t`Please select a time`;
      } else {
        // P1757: same-day allowed; a start up to 5 minutes ago still counts as "now".
        const selectedDate = new Date(`${date}T${time}:00`);
        if (selectedDate.getTime() < Date.now() - 5 * 60 * 1000) {
          newErrors.date = t`Event must be now or in the future`;
        }
      }
    }
    const locationProblem = locationValidationError(meetingMode, location);
    if (locationProblem) {
      newErrors.location = locationProblem;
    }
    const groupChatError = validateGroupChatUrl(groupChatUrl);
    if (groupChatError) {
      newErrors.groupChatUrl = groupChatError;
    }
    const statementTagError = validateStatementTag(statementTag);
    if (statementTagError) {
      newErrors.statementTag = statementTagError;
    }
    if (!description.trim() || description.length < 20) {
      newErrors.description = t`Description must be at least 20 characters`;
    }

    setErrors(newErrors);
    return Object.keys(newErrors).length === 0;
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();

    if (!validate()) return;

    setIsSubmitting(true);

    // Combine date and time into ISO datetime string
    const datetime = new Date(`${date}T${time}:00`).toISOString();

    // Create event via service
    const newEvent = await eventsService.createEvent({
      title,
      description,
      datetime,
      durationMinutes,
      timezone,
      location,
      meetingMode,
      maxAttendees: parseLimit(maxAttendees),
      // null unless the caller is a verified organizer of a real org (see above).
      orgId: hostingOrg?.id ?? null,
      groupChatUrl: groupChatUrl.trim(),
      preparationEnabled: preparationTouched ? preparationEnabled : defaultPreparation(title),
      statementTag: normalizeStatementTag(statementTag),
      isHidden,
    });

    setIsSubmitting(false);

    if (newEvent) {
      // P1194: the event saved but its group chat link did not. Say so — navigating
      // to a success page would tell the host the link is live when it is absent.
      if (newEvent.groupChatWriteFailed) {
        toast.error(t`Event created, but the group chat link didn't save. Add it again from Edit event.`);
      }
      // Navigate to the new event
      navigate(`/events/${newEvent.slug}?created=true`);
    } else {
      // Handle error (shouldn't happen with mock, but good practice)
      setErrors({
        submit: hostingOrg
          ? t`Failed to create event in ${hostingOrg.name}. Please try again.`
          : t`Failed to create event. Please try again.`,
      });
    }
  };

  // P1757: today's LOCAL calendar date (toISOString would give the UTC date).
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  const minDate = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;

  return (
    <div className="min-h-screen bg-background">
      {/* Form */}
      <form onSubmit={handleSubmit} className="max-w-2xl mx-auto px-4 py-6" data-testid="create-event-form">
        {/* Back link and title */}
        <div className="mb-6">
          {/* P1512: Back renders in the shell's top bar; it returns to where the host came from. */}
          <FocusHeader fallback="/events" parentName={t`Events`} />
          <h1 className="text-2xl font-bold"><Trans>Host an Event</Trans></h1>
          {/* P1060: hosting into a group is invisible otherwise — the only signal was a
              query parameter. A host who cannot see the destination cannot notice it is
              wrong. Renders only once the org is resolved AND the caller organizes it. */}
          {hostingOrg && (
            <p data-testid="create-event-org-context" className="mt-1 text-sm text-muted-foreground">
              <Trans>in <span className="font-medium text-foreground">{hostingOrg.name}</span></Trans>
            </p>
          )}
        </div>
        <div className="space-y-6">
          {/* Event Name */}
          <div>
            <Label htmlFor="title" className="flex items-center gap-2 mb-2">
              <Trans>Event Name *</Trans>
            </Label>
            <Input
              id="title"
              value={title}
              onChange={e => setTitle(e.target.value)}
              placeholder={t`e.g., Clarity Hike: Golden Gate Edition`}
              className={errors.title ? 'border-red-500' : ''}
            />
            {errors.title && (
              <p className="text-sm text-red-500 mt-1">{errors.title}</p>
            )}
          </div>

          {/* Date & Time */}
          <div className="grid grid-cols-2 gap-4">
            <div>
              <Label htmlFor="date" className="flex items-center gap-2 mb-2">
                <Calendar className="w-4 h-4" />
                <Trans>Date *</Trans>
              </Label>
              <Input
                id="date"
                type="date"
                value={date}
                onChange={e => setDate(e.target.value)}
                min={minDate}
                className={errors.date ? 'border-red-500' : ''}
              />
              {errors.date && (
                <p className="text-sm text-red-500 mt-1">{errors.date}</p>
              )}
            </div>
            <div>
              <Label htmlFor="time" className="flex items-center gap-2 mb-2">
                <Clock className="w-4 h-4" />
                <Trans>Time *</Trans>
              </Label>
              <Input
                id="time"
                type="time"
                value={time}
                onChange={e => setTime(e.target.value)}
              />
            </div>
          </div>

          {/* Timezone */}
          <div>
            <Label className="flex items-center gap-2 mb-2">
              <Globe className="w-4 h-4" />
              <Trans>Timezone *</Trans>
            </Label>
            <select
              value={timezone}
              onChange={(e) => setTimezone(e.target.value)}
              className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-base md:text-sm ring-offset-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
            >
              {TIMEZONES.map(tz => (
                <option key={tz.value} value={tz.value}>
                  {tz.label}
                </option>
              ))}
            </select>
          </div>

          {/* Duration */}
          <div>
            <Label className="flex items-center gap-2 mb-2">
              <Trans>Duration *</Trans>
            </Label>
            <select
              value={durationMinutes}
              onChange={(e) => setDurationMinutes(Number(e.target.value))}
              className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-base md:text-sm ring-offset-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
            >
              {DURATIONS.map(d => (
                <option key={d.value} value={d.value}>
                  {d.label}
                </option>
              ))}
            </select>
          </div>

          {/* Meeting mode & Location (P1746) */}
          <MeetingModeField
            meetingMode={meetingMode}
            onMeetingModeChange={(mode) => {
              setMeetingMode(mode);
              if (mode === 'online_cp' && errors.location) {
                setErrors((prev) => ({ ...prev, location: '' }));
              }
            }}
            location={location}
            onLocationChange={setLocation}
            locationError={errors.location}
          />

          {/* Limit on registrations (P1529): the event page shows "x of y seats left" from it */}
          <div>
            <Label htmlFor="maxAttendees" className="flex items-center gap-2 mb-2">
              <Users className="w-4 h-4" />
              <Trans>Limit on registrations</Trans>
            </Label>
            <Input
              id="maxAttendees"
              type="text"
              inputMode="numeric"
              value={maxAttendees}
              onChange={e => setMaxAttendees(e.target.value)}
              placeholder={t`No limit`}
              className={errors.maxAttendees ? 'border-red-500' : ''}
              aria-invalid={!!errors.maxAttendees}
              aria-describedby={errors.maxAttendees ? 'maxAttendees-error' : undefined}
            />
            {errors.maxAttendees && (
              <p id="maxAttendees-error" role="alert" className="text-sm text-red-500 mt-1" data-testid="limit-error">{errors.maxAttendees}</p>
            )}
          </div>

          {/* Group chat — P1194: private to registered attendees */}
          <div>
            <Label htmlFor="groupChatUrl" className="flex items-center gap-2 mb-2">
              <MessagesSquare className="w-4 h-4" />
              <Trans>Group chat link</Trans>
            </Label>
            <Input
              id="groupChatUrl"
              value={groupChatUrl}
              onChange={e => setGroupChatUrl(e.target.value)}
              placeholder={t`e.g., https://chat.whatsapp.com/...`}
              className={errors.groupChatUrl ? 'border-red-500' : ''}
            />
            {errors.groupChatUrl
              ? <p className="text-sm text-red-500 mt-1">{errors.groupChatUrl}</p>
              : <p className="text-xs text-muted-foreground mt-1">
                  <Trans>Optional. Shown as a button to people who have registered — and to nobody else.</Trans>
                </p>
            }
          </div>

          {/* P1603: link-only event */}
          <HiddenEventField checked={isHidden} onCheckedChange={setIsHidden} />

          {/* P1336: per-event preparation */}
          <PrepSettingsFields
            enabled={preparationEnabled}
            onEnabledChange={(on) => { setPreparationTouched(true); setPreparationEnabled(on); }}
            tag={statementTag}
            onTagChange={setStatementTag}
            tagError={errors.statementTag}
          />

          {/* Description */}
          <div>
            <Label htmlFor="description" className="flex items-center gap-2 mb-2">
              <FileText className="w-4 h-4" />
              <Trans>Description *</Trans>
            </Label>
            <Textarea
              id="description"
              value={description}
              onChange={e => setDescription(e.target.value)}
              placeholder={t`What will you do? Who should come? (Markdown supported)`}
              rows={6}
              className={errors.description ? 'border-red-500' : ''}
            />
            {errors.description && (
              <p className="text-sm text-red-500 mt-1">{errors.description}</p>
            )}
            <p className="text-xs text-muted-foreground mt-1">
              <Trans>Markdown formatting is supported</Trans>
            </p>
          </div>

          {/* Submit Error */}
          {errors.submit && (
            <div className="p-4 bg-red-50 border border-red-200 rounded-lg">
              <p className="text-sm text-red-600">{errors.submit}</p>
            </div>
          )}

          {/* Submit */}
          <div className="pt-4">
            <Button
              type="submit"
              className="w-full bg-blue-500 hover:bg-blue-700 text-white"
              size="lg"
              disabled={isSubmitting}
            >
              {isSubmitting ? t`Creating...` : t`Publish Event`}
            </Button>
          </div>
        </div>
      </form>
    </div>
  );
}
