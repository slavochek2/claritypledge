/** The words that become the email link (contact-support-text.tsx). A sentence puts them in as `${CONTACT_SUPPORT}`, so they are found in it in every language. */
import { follow } from '@/i18n/copy';
import { t } from '@lingui/core/macro';

export let CONTACT_SUPPORT = follow(() => t`contact support`, (words) => { CONTACT_SUPPORT = words; });

/** Stands before a sign-in status that is an error (AuthCallbackPage): the words themselves differ per language. */
export const FAILED = 'failed:';
