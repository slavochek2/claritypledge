/**
 * @file MessageContent.tsx
 * @description P1813: a message's own content under its header: its photos (if any, not a forward's), then its text. A clarify card shows
 * no text here (its body renders as the forwarded card below). P1836: EditableContent adds the editor under it while an edit is open.
 */
import type { ReactNode } from 'react';
import type { ChatMessage } from '@/app/data/chat-mappers';
import { PhotoGrid } from './PhotoGrid';
import { EditBox, type EditBoxProps } from './EditBox';
import { CallRequestCard } from './call/CallRequestCard';

/** `inThread`: a call request that roots a thread is plain text in the panel; its button is in the chat (P1946). */
export function MessageContent({ server, note, inThread }: { server: ChatMessage | null; note: ReactNode; inThread?: boolean }) {
  const media = server?.media;
  // A forward's photos belong to the original author: they render inside the forwarded card (ForwardedBody), not here.
  const own = server && server.kind !== 'forward' && server.kind !== 'clarify';
  return (
    <>
      {own && media && media.length > 0 && <PhotoGrid messageId={server.id} items={media} />}
      {note && server?.callRequest && !inThread ? <CallRequestCard message={server} note={note} /> : server?.kind !== 'clarify' && note}
    </>
  );
}

/**
 * P1836: the content with its editor under it while an edit is open. MessageContent keeps the same position in both
 * states; moving it (e.g. into a fragment only while editing) remounts it, and its photos, when the box opens or closes.
 */
type EditableProps = Omit<EditBoxProps, 'draft'> & { server: ChatMessage | null; note: ReactNode; draft: string | null; inThread?: boolean };

export function EditableContent({ server, note, draft, inThread, ...box }: EditableProps) {
  return (
    <>
      <MessageContent server={server} note={draft === null ? note : null} inThread={inThread} />
      {draft !== null && <EditBox draft={draft} {...box} />}
    </>
  );
}
