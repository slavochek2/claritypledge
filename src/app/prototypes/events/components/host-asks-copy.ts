/** P1387: the question in the host's own voice. A module of its own so it can follow the language (host-asks.tsx re-exports it). */
import { follow } from '@/i18n/copy';
import { t } from '@lingui/core/macro';

export let HOST_VOICED_UNDERSTANDING_QUESTION = follow(
  () => t`How much do you think you understand my intended meaning behind this principle?`,
  (words) => { HOST_VOICED_UNDERSTANDING_QUESTION = words; },
);
