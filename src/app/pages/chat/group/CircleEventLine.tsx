/**
 * @file CircleEventLine.tsx
 * @description P1800: a group's system line ("Ana added Ben", "Ana left"...): centred grey text, never a bubble, with no
 * avatar, toolbar or menu (so nothing to forward, edit, delete or clarify). The sentence comes from the server
 * (circle_event_text), which resolves names when read.
 */
import { useEffect, useState } from 'react';
import { circleEventText } from '@/app/data/group-service';

export function CircleEventLine({ id, body }: { id: string; body: string | null }) {
  const [text, setText] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    if (body) circleEventText(body).then((t) => live && setText(t), () => live && setText(null));
    return () => {
      live = false;
    };
  }, [body]);
  if (!text) return null;
  return (
    <li data-msg={id} data-testid="circle-event-line" className="flex justify-center px-4 py-1">
      <p className="max-w-full break-words text-center text-[13px] text-muted-foreground">{text}</p>
    </li>
  );
}
