/**
 * @file CallNoticeList.tsx
 * @description P1857 round 9, D113: the call's passing notices, one under the other (call-notices.ts).
 */
import { useEffect } from 'react';
import { CallNoticeCard } from './CallNoticeCard';
import { MAX_NOTICES, closeNotice, firstToGo, useCallNotices } from './call-notices';

/** `knocking`: a guest's "wants to join" is one of the three that show at most. */
export function CallNoticeList({ knocking = false, onOpenChat, onOpenThread }: { knocking?: boolean; onOpenChat: () => void; onOpenThread: (rootId: string) => void }) {
  const notices = useCallNotices();
  const tooMany = knocking && notices.length === MAX_NOTICES ? firstToGo(notices)?.id : undefined;
  useEffect(() => { if (tooMany) closeNotice(tooMany); }, [tooMany]);
  return (
    <>
      {/* Always mounted, so a screen reader hears each line when it comes; the buttons are outside it. */}
      <div role="status" className="sr-only">{notices.map((n) => <p key={n.id}>{n.text}</p>)}</div>
      {notices.map((n) => <CallNoticeCard key={n.id} notice={n} onOpenChat={onOpenChat} onOpenThread={onOpenThread} />)}
    </>
  );
}
