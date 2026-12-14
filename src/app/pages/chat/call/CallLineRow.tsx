/**
 * @file CallLineRow.tsx
 * @description P1711 D26: a call line in the conversation, drawn as a small centred service line (icon, words,
 * time). In a direct chat pressing it calls back with the same audio or video; a group line does nothing.
 * It is its own row, not a MessageRow: a call line has no avatar, toolbar, menu, swipe or reactions.
 */
import { Phone, Video } from 'lucide-react';
import { cn } from '@/lib/utils';
import { useRoomCall } from '@/app/contexts/call-context';
import { isIOSDevice } from '@/lib/device/is-ios';
import { messageTime } from '../chat-view-model';
import { callLineText, isMissedForReader, parseCallLine } from './call-line';
import { CALL_LINE_COPY } from './call-line-copy';
import { CallLineRecordings } from './CallLineRecordings';

interface Props {
  id: string;
  conversationId: string;
  body: string | null;
  authorId: string | null;
  authorName?: string | null;
  createdAt: string;
  viewerId: string;
  /** A direct chat: the line calls back. */
  direct: boolean;
  /** P1799: a person's name, for the recording downloads under the line. */
  nameOf?: (userId: string) => string | null;
  /** P1799: the other person or the meeting, for the names of downloaded files. */
  chatName?: string;
  /** The calls whose end line this list shows: a start line of one of them leaves the recordings to it. */
  endedCalls?: ReadonlySet<string>;
}

export function CallLineRow({ id, conversationId, body, authorId, authorName, createdAt, viewerId, direct, nameOf = () => null, chatName, endedCalls }: Props) {
  const ctx = useRoomCall();
  const line = parseCallLine(body);
  const viewerIsAuthor = !!authorId && authorId === viewerId;
  const text = callLineText(line, { viewerIsAuthor, authorName });
  const missed = !!line && isMissedForReader(line, viewerIsAuthor);
  const Icon = line?.video ? Video : Phone;
  // Review round 1 (Codex 12): an iPhone or iPad gets the notice only (D21), so the line does not call back there.
  const ring = isIOSDevice() ? undefined : ctx?.ring;
  const callId = line?.callId ?? null;
  const shownBelow = line?.outcome === 'started' && !!callId && !!endedCalls?.has(callId);
  const content = (
    <>
      <Icon className={cn('h-3.5 w-3.5 shrink-0', missed ? 'text-red-600' : 'text-muted-foreground')} aria-hidden />
      <span className={missed ? 'text-red-600' : undefined}>{text}</span>
      <span className="text-muted-foreground">{messageTime(createdAt)}</span>
    </>
  );
  const pill = 'inline-flex min-h-8 items-center gap-1.5 rounded-full bg-muted/60 px-3 py-1 text-[13px] text-foreground';
  return (
    <li data-msg={id} data-testid="call-line" className="flex flex-col items-center px-2 py-1">
      {direct && line && ring ? (
        <button
          type="button"
          aria-label={CALL_LINE_COPY.callBackLabel(text)}
          className={cn(pill, 'min-h-10 hover:bg-muted')}
          onClick={() => ring(conversationId, line.video)}
        >
          {content}
        </button>
      ) : (
        <div className={pill}>{content}</div>
      )}
      <CallLineRecordings conversationId={conversationId} callId={shownBelow ? null : callId} nameOf={nameOf} chatName={chatName} />
    </li>
  );
}
