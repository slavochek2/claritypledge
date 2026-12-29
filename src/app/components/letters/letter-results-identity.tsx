/**
 * @file letter-results-identity.tsx
 * @description P725: the row above a letter's results that names the OTHER person: "Letter to ..." for the author, "Letter from ..."
 * for the reader. P894: a recipient without an account is named as the author addressed them, and "Public link letter" is said
 * only about a public link letter. A private letter whose recipient is unknown says nothing rather than something false.
 */
import { t } from '@lingui/core/macro';
import { Trans } from '@lingui/react/macro';
import { useLanguage } from '@/i18n/use-language';
import { LetterParticipantRow } from '@/app/components/letters/letter-participant-row';
import type { LetterResultsData } from '@/app/data/letters-service';
import type { NamedRecipient } from '@/app/data/letter-recipient';

export function LetterResultsIdentity({ results, recipient }: { results: LetterResultsData; recipient: NamedRecipient | null }) {
  useLanguage();
  const isSender = results.perspective === 'sender';
  const roleLabel = isSender ? t`Letter to` : t`Letter from`;
  const profile = isSender ? results.receiverProfile : results.senderProfile;
  if (profile) {
    return (
      <LetterParticipantRow
        name={profile.name}
        slug={profile.slug}
        avatarUrl={profile.avatarUrl}
        avatarColor={profile.avatarColor}
        hasPledged={profile.hasPledged}
        roleLabel={roleLabel}
      />
    );
  }
  if (recipient) return <LetterParticipantRow name={recipient.name || recipient.email} slug={null} roleLabel={roleLabel} />;
  if (results.mode !== 'one-to-many') return null;
  return (
    <div className="text-sm text-muted-foreground" aria-label={t`Public link letter`}>
      <Trans>Public link letter</Trans>
    </div>
  );
}
