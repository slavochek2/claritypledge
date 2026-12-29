import { useLanguage } from '@/i18n/use-language';
import { wordingsOf } from '@/i18n/copy';
import { AlertCircleIcon } from 'lucide-react';
import { CONTACT_SUPPORT } from './contact-support-copy';

/** P1555: an account-setup message whose words "contact support" are an email link, so nobody is sent to an address they don't have. */
// The address the privacy policy already gives for "Can't sign in?".
const CONTACT = 'privacy@claritypledge.com';

export function ContactSupportText({ text }: { text: string }) {
  useLanguage();
  // The text may have been made before a change of language.
  const words = wordingsOf(CONTACT_SUPPORT).find((w) => text.includes(w)) ?? CONTACT_SUPPORT;
  const at = text.indexOf(words); // i18n-ignore: found above in any language shown before
  if (at === -1) return <>{text}</>;
  return (
    <>
      {text.slice(0, at)}
      <a className="font-medium text-blue-700 underline dark:text-blue-300" href={`mailto:${CONTACT}`}>{words}</a>
      {text.slice(at + words.length)}
    </>
  );
}

/** The account-setup error screen: the message, with "contact support" as a link. */
export function CallbackErrorText({ status }: { status: string }) {
  return (
    <div className="min-h-screen flex items-center justify-center p-4">
      <div className="text-center space-y-4 max-w-md">
        <AlertCircleIcon className="w-8 h-8 text-amber-600 dark:text-amber-400 mx-auto" />
        <p className="text-muted-foreground"><ContactSupportText text={status} /></p>
      </div>
    </div>
  );
}
