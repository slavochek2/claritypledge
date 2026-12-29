/**
 * @file TranscriptRootContent.tsx
 * @description P1624: a transcription session's root in the message list. An icon, "Transcript", its muted date and "Open transcript",
 * all one target that opens the thread. People's replies show under it; the transcript text in the thread is never counted here.
 * P1908: a breakout room's thread is the same row with the room's name, also when nobody has written in it.
 */
import { useLanguage } from '@/i18n/use-language';
import { Trans } from '@lingui/react/macro';
import { FileText, UsersRound } from 'lucide-react';
import { useRoomCall } from '@/app/contexts/call-context';
import { BREAKOUT_COPY } from '@/app/components/calls/breakout/breakout-copy';
import { useUnseenRoomThreads } from '@/app/components/calls/breakout/room-messages';
import { cn } from '@/lib/utils';
import type { ChatMessage, ThreadStats } from '@/app/data/chat-service';
import type { ChatAuthor } from '@/app/data/chat-ui-helpers';
import { sessionRootMeta, type SessionRoot } from '@/app/data/session-thread-title';
import { ARTIFACT_DISC } from './artifact-card-style';
import { FOCUS_RING, HOVER } from './chat-kit';
import { RepliesLink } from './RepliesLink';

interface Props {
  root: SessionRoot;
  server: ChatMessage;
  stat: ThreadStats | undefined;
  authors: Record<string, ChatAuthor>;
  viewerId: string;
  onThread: (m: ChatMessage) => void;
  onOpen: () => void;
}

/** The breakout room this person is in now. */
function HereMark({ rootId }: { rootId: string }) {
  useLanguage();
  const here = useRoomCall()?.breakouts?.room?.rootId === rootId;
  return here ? <span data-testid="thread-room-here" className="text-xs font-semibold text-blue-700">{BREAKOUT_COPY.youAreHere}</span> : null;
}

/** This room is one of those behind the dot on the call's Chat button: a message there was not seen yet. */
function NewMark({ rootId }: { rootId: string }) {
  useLanguage();
  if (!useUnseenRoomThreads().has(rootId)) return null;
  return <span role="img" data-testid="thread-room-new" aria-label={BREAKOUT_COPY.newMessage} className="h-2.5 w-2.5 shrink-0 self-center rounded-full bg-blue-600" />;
}

export function TranscriptRootContent({ root, server, stat, authors, viewerId, onThread, onOpen }: Props) {
  useLanguage();
  const people: ThreadStats | undefined = stat && { count: stat.peopleCount ?? 0, authorIds: stat.peopleAuthorIds ?? [] };
  const Icon = root.room ? UsersRound : FileText;
  return (
    <>
      <button type="button" data-testid="transcript-open" onClick={onOpen} className={cn('-ml-1 flex min-h-11 w-full gap-2.5 rounded-lg px-1 text-left', HOVER, FOCUS_RING)}>
        <span className={ARTIFACT_DISC} aria-hidden="true"><Icon className="h-[18px] w-[18px]" /></span>
        <span className="min-w-0 flex-1">
          <span className="flex flex-wrap items-baseline gap-x-1.5 leading-6">
            <span className="min-w-0 break-words text-[15px] font-semibold text-foreground">{root.room ?? <Trans>Transcript</Trans>}</span>
            <span data-testid="transcript-meta" className="text-xs text-muted-foreground">{sessionRootMeta(root)}</span>
            {root.room && <HereMark rootId={server.id} />}
            {root.room && <NewMark rootId={server.id} />}
          </span>
          <span className="block text-sm font-semibold text-blue-700">{root.room ? BREAKOUT_COPY.openThread : <Trans>Open transcript</Trans>}</span>
        </span>
      </button>
      <div className="pl-[46px]">
        <RepliesLink inThread={false} server={server} stat={people} authors={authors} onThread={onThread} viewerId={viewerId} />
      </div>
    </>
  );
}
