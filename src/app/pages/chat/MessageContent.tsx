/**
 * @file MessageContent.tsx
 * @description P1813: a message's own content under its header: its photos (if any, not a forward's), then its text. A clarify card shows
 * no text here (its body renders as the forwarded card below).
 */
import type { ReactNode } from 'react';
import type { ChatMessage } from '@/app/data/chat-mappers';
import { PhotoGrid } from './PhotoGrid';

export function MessageContent({ server, note }: { server: ChatMessage | null; note: ReactNode }) {
  const media = server?.media;
  // A forward's photos belong to the original author: they render inside the forwarded card (ForwardedBody), not here.
  const own = server && server.kind !== 'forward' && server.kind !== 'clarify';
  return (
    <>
      {own && media && media.length > 0 && <PhotoGrid messageId={server.id} items={media} />}
      {server?.kind !== 'clarify' && note}
    </>
  );
}
