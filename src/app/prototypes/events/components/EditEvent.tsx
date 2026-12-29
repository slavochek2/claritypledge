import { useLanguage } from '@/i18n/use-language';
import { Trans } from '@lingui/react/macro';
import { t } from '@lingui/core/macro';
import { useState, useEffect } from 'react';
import { useParams, Link } from 'react-router-dom';
import { Calendar, Clock,
  MessagesSquare, FileText, Globe, Users } from 'lucide-react';
import { limitError, limitForUpdate } from '../event-limit';
import { ClarityPageLoader } from '@/components/ui/clarity-loader';
import { MeetingModeField, locationValidationError } from './MeetingModeField';
import { validateGroupChatUrl } from '../group-chat-utils';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Label } from '@/components/ui/label';
import { useAuth } from '@/auth';
import { useGoBack } from '@/app/hooks/use-go-back';
import { FocusHeader } from '@/app/components/layout/focus-header';
import { eventsService } from '@/app/data/events-service';
import { hikeRegistrationOf, DEFAULT_HIKE_REGISTRATION, type HikeRegistration } from '@/app/data/hike-answer-model';
import type { EventWithHost, EventMeetingMode } from '@/app/types';
import { DURATIONS, TIMEZONES } from '../utils';
import { HiddenEventField } from './HiddenEventField';
import { EventPageExtrasFields } from './EventPageExtrasFields';
import type { DemoFilmChoice } from '@/app/data/meeting-question-model';
import { CanvasTimingField } from './CanvasTimingField';
import { canvasTimingOf, meetingModeOf, type CanvasTiming } from '@/app/types/event-fields';
import { eventFlow, recipeForEvent } from '../series-recipes';
import { HikeQuestionsFields } from '../prep/HikeQuestionsFields';
import { PrepSettingsFields, normalizeStatementTag, validateStatementTag } from '../prep/PrepSettingsFields';

export function EditEvent() {
  useLanguage();
  const { slug } = useParams<{ slug: string }>();
  // Cancel, Save and Back return the way the host came: a POP when the event page opened this form, so the
  // event page's own Back does not land on the form again. A cold arrival goes to the event, replaced.
  const backToEvent = useGoBack(`/events/${slug}`);
  const { user, session, isLoading: authLoading } = useAuth();
  const isAuthenticated = !!session;
  const [event, setEvent] = useState<EventWithHost | null>(null);

  // Form state
  const [title, setTitle] = useState('');
  const [date, setDate] = useState('');
  const [time, setTime] = useState('');
  const [timezone, setTimezone] = useState('');
  const [durationMinutes, setDurationMinutes] = useState(120);
  const [meetingMode, setMeetingMode] = useState<EventMeetingMode>('in_person');
  const [location, setLocation] = useState('');
  const [groupChatUrl, setGroupChatUrl] = useState('');
  const [maxAttendees, setMaxAttendees] = useState(''); // P1529 UAT round 1: empty = no limit
  // P1336: the event's own setting (the series default applies on create only).
  const [preparationEnabled, setPreparationEnabled] = useState(false);
  const [statementTag, setStatementTag] = useState('');
  const [isHidden, setIsHidden] = useState(false); // P1603
  const [demoFilm, setDemoFilm] = useState<DemoFilmChoice | null>(null); // P1819
  const [showsMeetingKinds, setShowsMeetingKinds] = useState(false); // P1819
  const [asksMeetingQuestions, setAsksMeetingQuestions] = useState(false); // P1819
  const [hikeRegistration, setHikeRegistration] = useState<HikeRegistration>(DEFAULT_HIKE_REGISTRATION); // P1675 R18
  const [canvasTiming, setCanvasTiming] = useState<CanvasTiming>('at_event'); // P1529 E1
  // P1194: true when the existing link could not be READ. An empty field then means
  // "unknown", not "the host cleared it" — and the two must not submit the same value.
  const [groupChatLoadFailed, setGroupChatLoadFailed] = useState(false);
  const [description, setDescription] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [isLoading, setIsLoading] = useState(true);
  // P1757: the date/time as loaded, parsed the same way the form parses them on save.
  const [originalStart, setOriginalStart] = useState<{ date: string; time: string } | null>(null);

  // Fetch event data
  useEffect(() => {
    async function fetchEvent() {
      if (!slug) {
        setIsLoading(false);
        return;
      }
      const eventData = await eventsService.getEventBySlug(slug);
      setEvent(eventData);

      if (eventData) {
        const eventDate = new Date(eventData.datetime);
        setTitle(eventData.title);
        // Local calendar date, matching the local time below and how save parses them
        // (toISOString gave the UTC date: a 00:30 start showed as the previous day).
        const p2 = (n: number) => String(n).padStart(2, '0');
        const loadedDate = `${eventDate.getFullYear()}-${p2(eventDate.getMonth() + 1)}-${p2(eventDate.getDate())}`;
        const loadedTime = eventDate.toTimeString().slice(0, 5);
        setDate(loadedDate);
        setTime(loadedTime);
        setOriginalStart({ date: loadedDate, time: loadedTime });
        setTimezone(eventData.timezone);
        setDurationMinutes(eventData.durationMinutes);
        setMeetingMode(meetingModeOf(eventData.meetingMode));
        setLocation(eventData.location);
        setMaxAttendees(eventData.maxAttendees ? String(eventData.maxAttendees) : '');
        setDescription(eventData.description);
        setPreparationEnabled(eventData.preparationEnabled ?? false);
        setStatementTag(eventData.statementTag ?? '');
        setIsHidden(eventData.isHidden === true);
        setDemoFilm(eventData.demoFilm ?? null);
        setShowsMeetingKinds(eventData.showsMeetingKinds === true);
        setAsksMeetingQuestions(eventData.asksMeetingQuestions === true);
        setHikeRegistration(hikeRegistrationOf(eventData));
        setCanvasTiming(canvasTimingOf(eventData.canvasTiming));
        // P1194: the group chat link lives in the RLS-gated side table, not on the
        // event row. The host passes that gate, so this returns their own value.
        if (eventData.hasGroupChat) {
          try {
            const existing = await eventsService.getEventGroupChatUrl(eventData.id);
            // The event says a link exists; null here means the read failed or was
            // refused. Treating that as an empty field would submit '' on save, which
            // upsertGroupChatUrl reads as "host cleared it" and DELETES the real link.
            if (existing === null) setGroupChatLoadFailed(true);
            else setGroupChatUrl(existing);
          } catch (error) {
            console.error('[EditEvent] Failed to load group chat link:', error);
            setGroupChatLoadFailed(true);
          }
        }
      }
      setIsLoading(false);
    }
    fetchEvent();
  }, [slug]);

  // Event not found
  if (!isLoading && !event) {
    return (
      <div className="min-h-screen bg-background flex items-center justify-center">
        <div className="text-center">
          <h1 className="text-2xl font-bold mb-2"><Trans>Event Not Found</Trans></h1>
          <p className="text-muted-foreground mb-4"><Trans>This event doesn't exist or has been removed.</Trans></p>
          <Link to="/events" replace>
            <Button variant="outline"><Trans>Back to Events</Trans></Button>
          </Link>
        </div>
      </div>
    );
  }

  // Not the host
  if (!isLoading && !authLoading && event && user && event.hostId !== user.id) {
    return (
      <div className="min-h-screen bg-background flex items-center justify-center">
        <div className="text-center">
          <h1 className="text-2xl font-bold mb-2"><Trans>Access Denied</Trans></h1>
          <p className="text-muted-foreground mb-4"><Trans>Only the event host can edit this event.</Trans></p>
          <Button variant="outline" onClick={backToEvent}><Trans>Back to Event</Trans></Button>
        </div>
      </div>
    );
  }

  // Not logged in
  if (!authLoading && !isAuthenticated) {
    return (
      <div className="min-h-screen bg-background flex items-center justify-center">
        <div className="text-center">
          <h1 className="text-2xl font-bold mb-2"><Trans>Sign Up Required</Trans></h1>
          <p className="text-muted-foreground mb-4"><Trans>You need an account to edit events.</Trans></p>
          <Link to="/signup">
            <Button className="bg-blue-500 hover:bg-blue-700 text-white"><Trans>Sign Up</Trans></Button>
          </Link>
        </div>
      </div>
    );
  }

  // Loading state
  if (isLoading || authLoading) {
    return <ClarityPageLoader />;
  }

  // P1757: an ended event is not editable; Duplicate replaces it.
  if (event && Date.now() >= new Date(event.datetime).getTime() + event.durationMinutes * 60 * 1000) {
    return (
      <div className="min-h-screen bg-background flex items-center justify-center">
        <div className="text-center px-4">
          <h1 className="text-2xl font-bold mb-2"><Trans>This event has ended and can't be edited.</Trans></h1>
          <Button asChild className="bg-blue-500 hover:bg-blue-700 text-white">
            <Link to={`/events/new?from=${encodeURIComponent(slug ?? '')}`}><Trans>Duplicate as new event</Trans></Link>
          </Button>
        </div>
      </div>
    );
  }

  // P1757: today's LOCAL calendar date (toISOString would give the UTC date).
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  const today = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
  // An in-progress event that started yesterday keeps its own date valid, or the browser's
  // own min check blocks saving a link fix (the form has no noValidate).
  const minDate = originalStart && originalStart.date < today ? originalStart.date : today;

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
        // P1757: an unchanged start always saves (fixing a link mid-event); a moved start must be in the future.
        const startUnchanged = originalStart?.date === date && originalStart?.time === time;
        // Strictly future: a start already passed makes the update email path cancel the
        // scheduled emails and then stop without rescheduling them (send-event-emails handleUpdate).
        if (!startUnchanged && new Date(`${date}T${time}:00`).getTime() <= Date.now()) {
          newErrors.date = t`Event must start in the future`;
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

    if (!validate() || !event) return;

    setIsSubmitting(true);

    // Combine date and time into ISO datetime string
    const datetime = new Date(`${date}T${time}:00`).toISOString();

    const success = await eventsService.updateEvent(event.id, {
      title,
      description,
      datetime,
      durationMinutes,
      timezone,
      ...(meetingMode === 'online_cp' ? {} : { location }),
      meetingMode,
      maxAttendees: limitForUpdate(maxAttendees),
      // Omitted, not empty, when the read failed — an undefined field is left alone
      // by updateEvent; an empty string would delete the stored link.
      ...(groupChatLoadFailed && !groupChatUrl.trim() ? {} : { groupChatUrl: groupChatUrl.trim() }),
      preparationEnabled,
      statementTag: normalizeStatementTag(statementTag),
      isHidden,
      demoFilm,
      showsMeetingKinds,
      ...(event && eventFlow(event) === 'clarity-night' ? { asksMeetingQuestions } : {}), // P1819
      ...(event && recipeForEvent(event).registration === 'hike' ? { hikeRegistration } : {}), // P1675 R18; P1811: the preset alone decides whether rides go to the event chat
      ...(event && eventFlow(event) === 'sales-mastermind' ? { canvasTiming } : {}), // P1529 E1
    });

    setIsSubmitting(false);

    if (success) {
      toast.success(t`Event updated successfully`);
      backToEvent();
    } else {
      setErrors({ submit: t`Failed to update event. Please try again.` });
    }
  };

  return (
    <div className="min-h-screen bg-background">
      <div className="max-w-2xl mx-auto px-4 pt-6">
        {/* P1512: Back renders in the shell's top bar. Outside the <form>: a button in it would submit. */}
        <FocusHeader fallback={`/events/${slug}`} parentName={t`Event`} />
      </div>
      <form onSubmit={handleSubmit} className="max-w-2xl mx-auto px-4 pb-6">
        {/* Title */}
        <div className="mb-6">
          <h1 className="text-2xl font-bold"><Trans>Edit Event</Trans></h1>
          <p className="text-muted-foreground mt-1"><Trans>Update your event details below.</Trans></p>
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
              : groupChatLoadFailed
                ? <p className="text-xs text-amber-600 mt-1">
                    <Trans>This event has a group chat link, but it could not be loaded. Leave the field
                    blank to keep the existing link, or type a new one to replace it.</Trans>
                  </p>
                : <p className="text-xs text-muted-foreground mt-1">
                    <Trans>Optional. Shown as a button to people who have registered — and to nobody else.</Trans>
                  </p>
            }
          </div>

          {/* P1603: link-only event. Switching an existing event on keeps its link; links already sent keep working. */}
          <HiddenEventField checked={isHidden} onCheckedChange={setIsHidden} />

          {/* P1819: demo film, meeting-kinds block, registration questions */}
          <EventPageExtrasFields
            demoFilm={demoFilm}
            onDemoFilmChange={setDemoFilm}
            showsMeetingKinds={showsMeetingKinds}
            onShowsMeetingKindsChange={setShowsMeetingKinds}
            asksMeetingQuestions={asksMeetingQuestions}
            onAsksMeetingQuestionsChange={setAsksMeetingQuestions}
            asksAllowed={!!event && eventFlow(event) === 'clarity-night'}
          />

          {/* P1336: per-event preparation */}
          <PrepSettingsFields
            enabled={preparationEnabled}
            onEnabledChange={setPreparationEnabled}
            tag={statementTag}
            onTagChange={setStatementTag}
            tagError={errors.statementTag}
          />

          {event && recipeForEvent(event).registration === 'hike' && (
            <HikeQuestionsFields value={hikeRegistration} onChange={setHikeRegistration} />
          )}

          {event && eventFlow(event) === 'sales-mastermind' && <CanvasTimingField value={canvasTiming} onChange={setCanvasTiming} />}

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

          {/* Buttons */}
          <div className="flex gap-3 pt-4">
            <Button
              type="button"
              variant="outline"
              onClick={backToEvent}
              className="flex-1"
            >
              <Trans>Cancel</Trans>
            </Button>
            <Button
              type="submit"
              className="flex-1 bg-blue-500 hover:bg-blue-700 text-white"
              disabled={isSubmitting}
            >
              {isSubmitting ? t`Saving...` : t`Save Changes`}
            </Button>
          </div>
        </div>
      </form>
    </div>
  );
}
