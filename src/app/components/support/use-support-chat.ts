/** P1555: the support chat's state: the saved messages, the question on its way, and why there is no answer. */
import { useCallback, useEffect, useRef, useState } from 'react';
import { askSupport, listSupportMessages, type SupportMessage } from '@/app/data/support';

const POLL_MS = 3_000;
/** The server gives an answer up after 90 seconds; then "Try again" is offered instead of waiting. */
const RUNNING_MAX_MS = 95_000;

export type SupportNotice = 'disabled' | 'terms' | null;

const isRunning = (m: SupportMessage) =>
  m.state === 'running' && Date.now() - Date.parse(m.startedAt ?? m.createdAt) < RUNNING_MAX_MS;

/** A question whose answer is given up on reads as failed, so it can be tried again. */
export const shownState = (m: SupportMessage) => (m.state === 'running' && !isRunning(m) ? 'failed' : m.state);

export function useSupportChat(enabled: boolean) {
  const [messages, setMessages] = useState<SupportMessage[] | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [notice, setNotice] = useState<SupportNotice>(null);
  const alive = useRef(true);
  const asking = useRef(new Set<string>());

  const reload = useCallback(async () => {
    try {
      const rows = await listSupportMessages();
      if (!alive.current) return;
      setLoadFailed(false);
      // keep a question the server has not saved yet (it is on its way, or was refused)
      setMessages((prev) => [...rows, ...(prev ?? []).filter((m) => m.id.startsWith('local-') && !rows.some((r) => r.clientId === m.clientId))]);
    } catch {
      if (alive.current) setLoadFailed(true);
    }
  }, []);

  useEffect(() => {
    alive.current = true;
    if (enabled) void reload();
    return () => { alive.current = false; };
  }, [enabled, reload]);

  const waiting = !!messages?.some(isRunning);
  useEffect(() => {
    if (!enabled || !waiting) return;
    const timer = setInterval(() => {
      if (document.visibilityState !== 'hidden' && asking.current.size === 0) void reload();
    }, POLL_MS);
    return () => clearInterval(timer);
  }, [enabled, waiting, reload]);

  const ask = useCallback(async (text: string, clientId: string = crypto.randomUUID()) => {
    if (asking.current.has(clientId)) return;
    asking.current.add(clientId);
    setNotice(null);
    const now = new Date().toISOString();
    const mark = (state: SupportMessage['state']) => setMessages((prev) => {
      const list = prev ?? [];
      if (list.some((m) => m.clientId === clientId && m.role === 'member')) {
        return list.map((m) => (m.clientId === clientId && m.role === 'member' ? { ...m, state, startedAt: now } : m));
      }
      return [...list, { id: `local-${clientId}`, role: 'member', body: text, links: [], offerTeam: false, clientId, state, startedAt: now, createdAt: now }];
    });
    mark('running');
    const result = await askSupport(clientId, text);
    asking.current.delete(clientId);
    if (!alive.current) return;
    if (result === 'disabled' || result === 'terms') setNotice(result);
    if (result === 'done') mark('done'); // a retry the server had already answered: never left on "answering" if the reload fails
    else if (result !== 'running') mark(result === 'capped' ? 'capped' : 'failed');
    if (result !== 'disabled' && result !== 'terms') await reload();
  }, [reload]);

  return { messages, loadFailed, notice, waiting, ask, reload };
}
