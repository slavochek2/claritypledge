/** The two screens a letter link shows when it can no longer be read. */
import { Link } from 'react-router-dom';
import { Trans } from '@lingui/react/macro';
import { useLanguage } from '@/i18n/use-language';

interface ExpiredProps {
  senderName: string;
  /** False when the sender has no name, so the sentence says "the sender". */
  named: boolean;
}

export function LetterExpiredScreen({ senderName, named }: ExpiredProps) {
  useLanguage();
  return (
    <div className="min-h-screen flex flex-col items-center justify-center gap-4 px-4 text-center">
      <h1 className="text-xl font-semibold text-[#1A1A1A]">
        <Trans>This letter has expired</Trans>
      </h1>
      <p className="text-sm text-[#1A1A1A]/60 max-w-sm">
        {named ? <Trans>This letter has expired. Contact {senderName} for a new one.</Trans> : <Trans>This letter has expired. Contact the sender for a new one.</Trans>}
      </p>
      <Link
        to="/"
        className="text-sm text-blue-600 hover:underline mt-2"
      >
        <Trans>Return home</Trans>
      </Link>
    </div>
  );
}

export function LetterLinkUsedScreen({ senderName, named }: ExpiredProps) {
  useLanguage();
  return (
    <div className="min-h-screen flex flex-col items-center justify-center gap-4 px-4 text-center">
      <h1 className="text-xl font-semibold text-[#1A1A1A]">
        <Trans>This letter link has expired or has already been used</Trans>
      </h1>
      <p className="text-sm text-[#1A1A1A]/60 max-w-sm">
        {named ? <Trans>Letter links can only be opened once. Ask {senderName} to send a new link.</Trans> : <Trans>Letter links can only be opened once. Ask the sender to send a new link.</Trans>}
      </p>
      <Link
        to="/"
        className="inline-flex items-center justify-center px-4 py-2 text-sm font-medium text-white bg-blue-500 hover:bg-blue-700 rounded-md mt-2 min-h-10"
      >
        <Trans>Back to home</Trans>
      </Link>
    </div>
  );
}
