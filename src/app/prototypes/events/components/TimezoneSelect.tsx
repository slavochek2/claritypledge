/**
 * @file TimezoneSelect.tsx
 * @description The event form's timezone field, shared by create and edit. P1968: a timezone missing from the list (a host
 * in Berlin) is added to it; without its own option the browser showed the first one, "Midway Island, Samoa".
 */
import { useState } from 'react';
import { Trans } from '@lingui/react/macro';
import { Globe } from 'lucide-react';
import { Label } from '@/components/ui/label';
import { useLanguage } from '@/i18n/use-language';
import { timezoneLabel } from '../event-time';
import { TIMEZONES } from '../utils';

export function TimezoneSelect({ value, onChange }: { value: string; onChange: (timezone: string) => void }) {
  useLanguage();
  const listed = TIMEZONES.some((tz) => tz.value === value);
  // Kept once seen, so a host who picks another timezone can still go back to their own.
  const [unlisted, setUnlisted] = useState('');
  if (value && !listed && value !== unlisted) setUnlisted(value);
  return (
    <div>
      <Label htmlFor="timezone" className="flex items-center gap-2 mb-2">
        <Globe className="w-4 h-4" />
        <Trans>Timezone *</Trans>
      </Label>
      <select
        id="timezone"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-base md:text-sm ring-offset-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
      >
        {unlisted && <option value={unlisted}>{timezoneLabel(unlisted)}</option>}
        {TIMEZONES.map((tz) => (
          <option key={tz.value} value={tz.value}>
            {tz.label}
          </option>
        ))}
      </select>
    </div>
  );
}
