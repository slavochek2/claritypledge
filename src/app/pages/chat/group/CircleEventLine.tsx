/**
 * @file CircleEventLine.tsx
 * @description P1800: a group's system line ("Ana added Ben", "Ana left"...): centred grey text, never a bubble, with no
 * avatar, toolbar or menu (so nothing to forward, edit, delete or clarify). The sentence is resolved for the whole
 * list at once (use-circle-event-texts) and passed in; nothing is drawn until it is known.
 */
export function CircleEventLine({ id, text }: { id: string; text: string | null }) {
  if (!text) return null;
  return (
    <li data-msg={id} data-testid="circle-event-line" className="flex justify-center px-4 py-1">
      <p className="max-w-full break-words text-center text-[13px] text-muted-foreground">{text}</p>
    </li>
  );
}
