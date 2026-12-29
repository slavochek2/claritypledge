/**
 * @file use-host-controls.ts
 * @description P1865: the host's side of the People list. Reads the host view once per opening of the list (the panel is
 * mounted only while it is open) and once more after each of the host's own actions: no polling, no read while the page is
 * hidden. Each action is one request (host-controls.ts), then the messages of spec §2 to §4. A refusal because the person
 * is no longer the host says nothing; the re-read makes the controls disappear.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';
import { copyOf } from '@/i18n/copy';
import { whenVisible } from '@/lib/visible-poll';
import { hostAct, readHostView, type HostAction, type HostView } from '@/lib/calls/host-controls';
import { HOST_COPY } from './host-people-copy';

/** What the People list gets while the person is the host. */
export interface HostPeople {
  removed: { id: string; name: string }[];
  /** An event's call: the remove question adds that the registration stays. */
  isEvent: boolean;
  act: (action: HostAction, target?: string, name?: string) => Promise<void>;
}

const FAILED = copyOf((): Record<HostAction, (name: string) => string> => ({
  mute: HOST_COPY.muteFailed,
  mute_all: () => HOST_COPY.muteAllFailed,
  remove: HOST_COPY.removeFailed,
  let_in: HOST_COPY.letInFailed,
}));

function said(action: HostAction, name: string): string | null {
  if (action === 'mute') return HOST_COPY.muted(name);
  if (action === 'mute_all') return HOST_COPY.mutedAll;
  if (action === 'remove') return HOST_COPY.removed(name);
  return null;
}

export function useHostControls(callId: string | null, enabled: boolean, isEvent: boolean): HostPeople | null {
  const [view, setView] = useState<HostView | null>(null);
  const live = useRef(true);
  const lastRead = useRef(0);
  useEffect(() => {
    live.current = true;
    return () => { live.current = false; };
  }, []);

  const refresh = useCallback(async () => {
    if (!callId) return;
    // Only the newest read lands: two quick actions re-read twice, and the older answer may arrive last (review round 5,
    // Codex), which would drop the second removed person from the list.
    const mine = ++lastRead.current;
    const next = await readHostView(callId);
    if (live.current && mine === lastRead.current) setView(next);
  }, [callId]);

  useEffect(() => {
    if (!callId || !enabled) return;
    return whenVisible(() => void refresh());
  }, [callId, enabled, refresh]);

  const act = useCallback(async (action: HostAction, target?: string, name = '') => {
    if (!callId) return;
    const result = await hostAct({ action, callId, target });
    if (result.outcome === 'ok') {
      const line = said(action, name);
      if (line) toast(line);
    } else if (result.outcome !== 'not_host') {
      toast.error(FAILED[action](name)); // a partial Mute all reads as the failure of Mute all
    }
    // Hidden when the answer came (review round 6, Codex): read once on return, or the removed person never shows.
    if (document.visibilityState !== 'hidden') await refresh();
    else document.addEventListener('visibilitychange', () => void refresh(), { once: true });
  }, [callId, refresh]);

  return useMemo(() => (view?.isHost ? { removed: view.removed, isEvent, act } : null), [view, isEvent, act]);
}
