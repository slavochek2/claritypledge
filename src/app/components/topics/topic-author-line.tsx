import { Trans } from '@lingui/react/macro';
import { Link } from 'react-router-dom';
import { GravatarAvatar } from '@/components/ui/gravatar-avatar';
import { type OpenTopic } from '@/app/data/topic-voting';
import { useLanguage } from '@/i18n/use-language';
import { profilePath } from '@/lib/utils';

/** "Added by …" under a community topic's details. */
export function TopicAuthorLine({ person }: { person: OpenTopic['author'] }) {
  useLanguage();
  const author = person ? (
    <>
      <span className="flex">
        <GravatarAvatar name={person.name} photoUrl={person.avatarUrl ?? undefined} avatarColor={person.avatarColor ?? undefined} isPledger={person.hasPledged} size="sm" className="!h-5 !w-5 !text-[9px]" />
      </span>
      {person.slug ? (
        <Link to={profilePath(person.slug)} className="font-medium text-foreground hover:underline">
          {person.name}
        </Link>
      ) : (
        <span className="font-medium text-foreground">{person.name}</span>
      )}
    </>
  ) : null;

  return (
    <p className="mt-2 flex items-center gap-1.5 text-sm text-muted-foreground" data-testid="topic-author">
      {author ? <Trans>Added by {author}</Trans> : <Trans>Added by <span>an attendee</span></Trans>}
    </p>
  );
}
