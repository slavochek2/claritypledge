/**
 * @file MeetingModeField.tsx
 * @description P1746: 3-option meeting mode selector (In person / Online on Clarity Pledge / Online elsewhere)
 * plus the conditional location/link input, shared by CreateEvent and EditEvent.
 */
import { useLanguage } from '@/i18n/use-language';
import { copyOf } from '@/i18n/copy';
import { Trans } from '@lingui/react/macro';
import { t } from '@lingui/core/macro';
import { MapPin, Video } from 'lucide-react';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import type { EventMeetingMode } from '@/app/types';
import { LocationHint } from './LocationHint';

export const MEETING_MODE_OPTIONS: { value: EventMeetingMode; label: string; help: string }[] = copyOf(() => ([
  {
    value: 'in_person',
    label: t`In person`,
    help: t`People meet at a physical address.`,
  },
  {
    value: 'online_cp',
    label: t`Online on ClarityPledge`,
    help: t`Uses a built-in ClarityPledge meeting room link, shown to registrants and in calendar invites.`,
  },
  {
    value: 'online_external',
    label: t`Online elsewhere`,
    help: t`Use your own Zoom, Google Meet, or other meeting link.`,
  },
]));

export function locationValidationError(meetingMode: EventMeetingMode, location: string): string | null {
  if (meetingMode === 'online_cp') return null;
  if (!location.trim() || location.trim().length < 3) {
    return meetingMode === 'online_external'
      ? t`Please enter a meeting link or location`
      : t`Please enter a location`;
  }
  return null;
}

interface MeetingModeFieldProps {
  meetingMode: EventMeetingMode;
  onMeetingModeChange: (mode: EventMeetingMode) => void;
  location: string;
  onLocationChange: (location: string) => void;
  locationError?: string;
}

export function MeetingModeField({
  meetingMode,
  onMeetingModeChange,
  location,
  onLocationChange,
  locationError,
}: MeetingModeFieldProps) {
  useLanguage();
  const isExternal = meetingMode === 'online_external';
  const showLocationInput = meetingMode !== 'online_cp';

  return (
    <div className="space-y-4">
      <fieldset className="space-y-2" data-testid="meeting-mode-field">
        <legend className="text-sm font-medium mb-1"><Trans>Where will this event take place? *</Trans></legend>
        {MEETING_MODE_OPTIONS.map((option) => (
          <label
            key={option.value}
            className="flex items-start gap-3 rounded-md border border-input p-3 text-sm cursor-pointer hover:bg-muted/40"
          >
            <input
              type="radio"
              name="meetingMode"
              value={option.value}
              checked={meetingMode === option.value}
              onChange={() => onMeetingModeChange(option.value)}
              className="mt-1"
              data-testid={`meeting-mode-${option.value}`}
            />
            <span>
              <span className="font-medium text-foreground">{option.label}</span>
              <span className="block text-xs text-muted-foreground">{option.help}</span>
            </span>
          </label>
        ))}
      </fieldset>

      {showLocationInput ? (
        <div>
          <Label htmlFor="location" className="flex items-center gap-2 mb-2">
            {isExternal ? <Video className="w-4 h-4" /> : <MapPin className="w-4 h-4" />}
            {isExternal ? t`Meeting link *` : t`Location *`}
          </Label>
          <Input
            id="location"
            value={location}
            onChange={(e) => onLocationChange(e.target.value)}
            placeholder={isExternal ? t`e.g., https://zoom.us/j/... or https://meet.google.com/...` : t`e.g., Golden Gate Park, San Francisco`}
            className={locationError ? 'border-red-500' : ''}
          />
          {locationError
            ? <p className="text-sm text-red-500 mt-1">{locationError}</p>
            : <LocationHint value={location} />
          }
        </div>
      ) : (
        <p className="text-xs text-muted-foreground" data-testid="online-cp-room-note">
          <Trans>Your event gets its own ClarityPledge meeting room link automatically. It is shown to registered attendees and included in calendar invites.</Trans>
        </p>
      )}
    </div>
  );
}
