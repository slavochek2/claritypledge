import { AlertCircleIcon } from 'lucide-react';

/** P1555: an account-setup message whose words "contact support" are an email link, so nobody is sent to an address they don't have. */
// The address the privacy policy already gives for "Can't sign in?".
const CONTACT = 'privacy@claritypledge.com';
const WORDS = 'contact support';

export function ContactSupportText({ text }: { text: string }) {
  const at = text.indexOf(WORDS);
  if (at === -1) return <>{text}</>;
  return (
    <>
      {text.slice(0, at)}
      <a className="font-medium text-blue-700 underline dark:text-blue-300" href={`mailto:${CONTACT}`}>{WORDS}</a>
      {text.slice(at + WORDS.length)}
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
