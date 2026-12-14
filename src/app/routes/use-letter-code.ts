/**
 * @file use-letter-code.ts
 * @description P772: resolve shortcodes like /letter/st5 to the latest sealed delivery UUID (moved out of App.tsx, P1848).
 */
import { useEffect, useState } from 'react';
import { useReconnectKey } from '@/app/hooks/use-reconnect-key';
import { letterCodeRead } from '@/app/data/offline-reads-letters';
import { readThrough } from '@/lib/offline-read-cache';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function useLetterCode(id: string) {
  const [resolved, setResolved] = useState<string | null>(null);
  const [notFound, setNotFound] = useState(false);
  // P1369 Scope v2: offline and never resolved on this device — needs-connection, not a spinner.
  const [offlineMiss, setOfflineMiss] = useState(false);
  const reconnectKey = useReconnectKey(offlineMiss);
  const isUUID = UUID_RE.test(id);

  useEffect(() => {
    if (isUUID) return;
    let cancelled = false;
    // P856 local aliases first (e.g. /letter/ck), then the RPC (full doc titles only) — both in
    // letterCodeRead, read through the offline cache so a resolved code works offline (P1369).
    const r = letterCodeRead(id);
    // late: no saved-copy strip here — a resolved code is the same answer late or not.
    readThrough(r.type, r.id, r.fetch, {
      onLate: (late) => {
        if (cancelled) return;
        setOfflineMiss(false);
        if (late) setResolved(late);
        else setNotFound(true);
      },
    }).then(
      (read) => {
        if (cancelled) return;
        if (read.source === 'offline') setOfflineMiss(true);
        else if (read.data) setResolved(read.data);
        else setNotFound(true);
      },
      () => {
        if (!cancelled) setNotFound(true);
      },
    );
    return () => { cancelled = true; };
  }, [id, isUUID, reconnectKey]);

  return { isUUID, resolved, notFound, offlineMiss };
}
