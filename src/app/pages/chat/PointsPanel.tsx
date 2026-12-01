/**
 * @file PointsPanel.tsx
 * @description P1631: "Points in this chat", the live point cards published into this chat, newest first. Each is the SAME card the chat shows for that
 * point (AttachmentCard). A tap on a card's body closes the panel and reveals the message in the chat (scroll + highlight, ?m=); taps on the card's own
 * controls (position buttons, Details) keep their own meaning. Beside the chat from lg up; the whole screen below it, with Back.
 */
import { useEffect, useMemo, useState } from 'react';
import { useChat } from './chat-state';
import { useChatPoints } from './use-chat-points';
import { AttachmentCard } from './AttachmentCard';
import { InlineError, MessagesSkeleton } from './chat-kit';
import { ThreadHeader } from './ThreadHeader';
import { useChatNavigate } from './chat-hooks';
import { chatPath } from './chat-view-model';
import { getPointListeningSummaries, onListeningCheck, type PointListeningSummary } from '@/app/data/call-listening-game';
import { PointListeningSummariesContext, useListeningGameContext } from './call/ListeningGameContext';

const CONTROL = 'button, a, input, textarea, select, [role="button"], [role="menuitem"]';

export function PointsPanel({ conversationId, onClose, embedded = false }: { conversationId: string; onClose: () => void; embedded?: boolean }) {
  const { userId } = useChat();
  const lgCtx = useListeningGameContext();
  const { status, rows: loaded, retry } = useChatPoints(conversationId, true);
  // newest first (the read comes oldest first)
  const rows = useMemo(
    () => [...loaded].sort((a, b) => (a.createdAt === b.createdAt ? b.messageId.localeCompare(a.messageId) : b.createdAt.localeCompare(a.createdAt))),
    [loaded],
  );
  const pointIdsKey = useMemo(() => [...new Set(rows.map((r) => r.pointId))].sort().join(','), [rows]);
  const [summariesByPoint, setSummariesByPoint] = useState<Record<string, PointListeningSummary[]>>({});
  useEffect(() => {
    if (!pointIdsKey) {
      setSummariesByPoint({});
      return;
    }
    const ids = pointIdsKey.split(',');
    let alive = true;
    const loadSummaries = () => {
      void getPointListeningSummaries(conversationId, ids)
        .then((res) => { if (alive) setSummariesByPoint(res); })
        .catch(() => {});
    };
    loadSummaries();
    const unsub = onListeningCheck((c) => {
      if (c.conversationId === conversationId && c.revealedAt) loadSummaries();
    });
    return () => {
      alive = false;
      unsub();
    };
  }, [conversationId, pointIdsKey]);
  const go = useChatNavigate();
  const openRoundThread = useMemo(
    () => (rootId: string) => {
      if (embedded && lgCtx?.openThreadInCall) {
        lgCtx.openThreadInCall(rootId);
        return;
      }
      go(chatPath(conversationId, { rootId }));
    },
    [embedded, lgCtx, go, conversationId],
  );
  const summariesCtx = useMemo(
    () => ({ summariesByPoint, onOpenRoundThread: openRoundThread }),
    [summariesByPoint, openRoundThread],
  );
  const reveal = (messageId: string) => {
    if (embedded) return;
    go(chatPath(conversationId, { messageId }), 'redirect');
  };
  return (
    <section
      aria-label="Points in this chat"
      data-testid="points-panel"
      className={
        embedded
          ? 'flex min-h-0 min-w-0 flex-1 flex-col bg-background'
          : 'flex min-h-0 min-w-0 flex-1 flex-col bg-background lg:w-[400px] lg:flex-none lg:border-l xl:w-[440px]'
      }
    >
      {!embedded && (
        <ThreadHeader onClose={onClose}>
          <h2 className="truncate text-[15px] font-semibold text-foreground">Points in this chat</h2>
        </ThreadHeader>
      )}
      <PointListeningSummariesContext.Provider value={summariesCtx}>
        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-3 py-3">
          {status === 'loading' && <MessagesSkeleton />}
          {status === 'error' && <InlineError what="the points in this chat" onRetry={retry} />}
          {status === 'ready' && rows.length === 0 && (
            <p className="py-8 text-center text-sm text-muted-foreground">No points shared in this meeting yet.</p>
          )}
          {status === 'ready' && rows.map((r) => (
            <div
              key={r.messageId}
              role="presentation"
              data-testid="points-panel-item"
              className={embedded ? undefined : 'cursor-pointer'}
              onClick={(e) => {
                if (embedded || (e.target as HTMLElement).closest(CONTROL)) return;
                reveal(r.messageId);
              }}
            >
              <AttachmentCard kind="point" id={r.pointId} viewerId={userId} conversationId={conversationId} messageId={r.messageId} />
            </div>
          ))}
        </div>
      </PointListeningSummariesContext.Provider>
    </section>
  );
}
