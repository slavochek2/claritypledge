/**
 * @file remove-attendee-copy.ts
 * @description P1515: the words of the host's "remove a registered person" control on the event page.
 * [FOUNDER DECISION: every string here is proposed copy, listed in the spec's UI Contract.]
 */
import { copyOf } from '@/i18n/copy';
import { t } from '@lingui/core/macro';
export const REMOVE_ATTENDEE_COPY = copyOf(() => ({
  button: t`Remove`,
  /** the control's accessible name; the longer form is its title (the tooltip) */
  buttonLabel: (name: string) => t`Remove ${name}`,
  buttonTitle: (name: string) => t`Remove ${name} from this event`,
  title: (name: string) => t`Remove ${name}?`,
  body: (name: string) =>
    t`${name} will come off the guest list and cannot register for this event again. They also lose access to anything shared with this event, such as canvases.`,
  confirm: t`Remove`,
  cancel: t`Keep`,
  done: (name: string) => t`${name} removed`,
  error: t`Couldn't remove them. Please try again.`,
} as const));
