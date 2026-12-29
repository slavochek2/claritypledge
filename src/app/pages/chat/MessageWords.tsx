/** P1945 B1: a message's own text, with "Translate" under it where the server can read and translate it for this viewer. */
import { useLanguage } from '@/i18n/use-language';
import { Translatable } from '@/app/components/shared/Translatable';
import type { ChatMessage } from '@/app/data/chat-mappers';
import { MessageNote } from './MessageParts';
import { canvasSaid } from '@/app/data/canvas-words';

type Marks = Pick<ChatMessage, 'boxRefs' | 'mentions'>;

/** The agent's canvas sentences read in the reader's language; words that carry marks stay as stored. */
const noteWords = (body: string, marks: Marks, agent: boolean): string =>
  agent && !marks.boxRefs?.length && !marks.mentions?.length ? canvasSaid(body) : body;

interface MessageWordsProps {
  msg: Marks & { body: string };
  /** The saved message; null while it is still being sent. */
  server: ChatMessage | null;
  live: boolean;
  mine: boolean;
  system: boolean;
  agent: boolean;
}

/** Not one's own words, system titles, or anything drawn as canvas chips and sentences. */
function translateOf({ msg, server, live, mine, system, agent }: MessageWordsProps) {
  if (!server || !live || mine || system || msg.boxRefs?.length) return null;
  const canvasSentence = agent && (msg.body.startsWith('Updated: ') || noteWords(msg.body, msg, agent) !== msg.body);
  return canvasSentence ? null : { kind: 'message' as const, id: server.id };
}

export function MessageWords(props: MessageWordsProps) {
  useLanguage();
  const { msg, server, system, agent } = props;
  return (
    <Translatable of={translateOf(props)} text={msg.body}>{(words) => (
      // Tags are placed by position in the original, so a translation carries none.
      <MessageNote body={noteWords(words, msg, agent)} editedAt={server?.editedAt ?? null} system={system} boxRefs={msg.boxRefs} mentions={words === msg.body ? msg.mentions : []} agent={agent} spoken={!!server?.isTranscription} />
    )}</Translatable>
  );
}
