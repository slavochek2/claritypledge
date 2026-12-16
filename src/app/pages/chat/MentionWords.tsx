/**
 * @file MentionWords.tsx
 * @description P1521: a message's words with the people tagged in it as chips. The chip opens the person's profile; the words around it are
 * linked as in any message. The name stays as it was written, even if the person has renamed themselves since.
 */
import { Fragment, useEffect, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import type { ChatMention } from '@/app/data/chat-mappers';
import { cn } from '@/lib/utils';
import { profilePath } from '@/lib/profile-path';
import { FOCUS_RING } from './chat-kit';
import { ChatWords } from './ChatLinks';
import { useChat } from './chat-state';
import { mentionParts } from './mention-text';

const CHIP = 'rounded bg-blue-100 px-1 py-px font-medium text-blue-800 [box-decoration-break:clone]';

function MentionChip({ mention }: { mention: ChatMention }) {
  const { authors, userId } = useChat();
  const slug = authors[mention.id]?.slug;
  const look = cn(CHIP, mention.id === userId && 'bg-blue-600 text-white');
  if (!slug) return <span className={look} data-testid="mention-chip">@{mention.name}</span>;
  return (
    <Link to={profilePath(slug)} className={cn(look, 'hover:underline', FOCUS_RING)} data-testid="mention-chip">
      @{mention.name}
    </Link>
  );
}

/** `words` draws the text between the chips (a canvas message has box chips there too); plain linked words without it. */
export function MentionWords({ text, mentions, words }: { text: string; mentions: ChatMention[]; words?: (text: string) => ReactNode }) {
  const { ensureAuthors } = useChat();
  useEffect(() => ensureAuthors(mentions.map((m) => m.id)), [ensureAuthors, mentions]);
  return (
    <>
      {mentionParts(text, mentions).map((p, i) => ('mention' in p ? <MentionChip key={i} mention={p.mention} /> : <Fragment key={i}>{words ? words(p.text) : <ChatWords text={p.text} />}</Fragment>))}
    </>
  );
}
