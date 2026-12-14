/**
 * @file HikeQuestionsFields.tsx
 * @description P1675 UAT round 3 R18: the one "Before the seat" choice on Edit event for a hike (replaces R6's two checkboxes):
 * one-tap optional, or the form with the when question only, when and how they're coming, or every question. Shown on Edit
 * event for hikes only; same radio pattern as CanvasTimingField. Words: hike-copy.ts.
 */
import { hikeAsksOf, type HikeRegistration } from '@/app/data/hike-answer-model';
import { HIKE_REGISTRATION_HEADING, HIKE_REGISTRATION_OPTIONS } from '../components/hike-copy';
import { RIDES_SWITCH_LABEL, RIDES_SWITCH_HELP } from '../rides/ride-offer';

interface Props {
  value: HikeRegistration;
  onChange: (v: HikeRegistration) => void;
  /** P1811: the rides-in-the-chat switch; offered only while the chosen preset asks how people are coming. */
  ridesInChat?: boolean;
  onRidesInChatChange?: (v: boolean) => void;
}

export function HikeQuestionsFields({ value, onChange, ridesInChat = false, onRidesInChatChange }: Props) {
  return (
    <fieldset className="m-0 min-w-0 space-y-1 border-0 p-0" data-testid="hike-questions-settings">
      <legend className="p-0 pb-2 text-sm font-medium">{HIKE_REGISTRATION_HEADING}</legend>
      {HIKE_REGISTRATION_OPTIONS.map((o) => (
        <label key={o.value} className="flex min-h-10 cursor-pointer items-center gap-3 text-sm">
          <input
            type="radio"
            name="hikeRegistration"
            value={o.value}
            checked={value === o.value}
            onChange={() => onChange(o.value)}
            className="size-4 shrink-0"
            data-testid={`hike-registration-${o.value}`}
          />
          <span>{o.label}</span>
        </label>
      ))}
      {onRidesInChatChange && hikeAsksOf({ hikeRegistration: value }).transport && (
        <div className="pt-2">
          <label className="flex min-h-10 cursor-pointer items-center gap-3 text-sm font-medium">
            <input
              type="checkbox"
              checked={ridesInChat}
              onChange={(e) => onRidesInChatChange(e.target.checked)}
              className="size-4 shrink-0"
              data-testid="rides-in-chat-switch"
            />
            <span>{RIDES_SWITCH_LABEL}</span>
          </label>
          <p className="m-0 pl-7 text-xs text-muted-foreground">{RIDES_SWITCH_HELP}</p>
        </div>
      )}
    </fieldset>
  );
}
