/** The top of the page that accepts an agreement: who invited, and the rule that keeps the invitation's token off other sites. */
import { Trans } from '@lingui/react/macro';
import { Helmet } from 'react-helmet-async';
import { useLanguage } from '@/i18n/use-language';

export function InvitationHeading({ inviterName }: { inviterName: string | null | undefined }) {
  useLanguage();
  return (
    <>
      {/* P488: Prevent invitation token leakage in Referer headers */}
      <Helmet>
        <meta name="referrer" content="same-origin" />
      </Helmet>

      <div className="text-center">
        <h1
          className="text-2xl md:text-3xl font-serif text-[#1A1A1A]"
          style={{ fontFamily: '"Playfair Display", Georgia, serif' }}
        >
          {inviterName != null ? <Trans>{inviterName} invited you</Trans> : <Trans>Someone invited you</Trans>}
        </h1>
      </div>
    </>
  );
}
