/**
 * @file call-mic-notice.tsx
 * @description P1711 D2: the line shown where a page would record by itself (the live session page) while a room call
 * holds this tab's microphone, so nobody assumes the session is being recorded.
 */
import { useLanguage } from '@/i18n/use-language';
import { ROOM_CALL_COPY } from '@/app/pages/chat/call/call-room-copy';
import { CallBarPageSlot } from './call-bar-slot';

export function CallMicNotice({ show }: { show: boolean }) {
  useLanguage();
  if (!show) return null;
  return <p role="status" data-testid="call-mic-notice" className="border-b bg-muted/40 px-3 py-2 text-sm text-muted-foreground">{ROOM_CALL_COPY.micInUse}</p>;
}

/** The live session screen's top: the call bar in the screen's own column (review round 7, Opus H1: from the layout it
 * pushed this full-height screen's bottom controls below the fold), then the D2 line. */
export function LiveCallStrip({ show }: { show: boolean }) {
  return (
    <>
      <CallBarPageSlot />
      <CallMicNotice show={show} />
    </>
  );
}
