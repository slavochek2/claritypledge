/**
 * @file in-force-section.tsx
 * @description P1763: what is removed or restricted now, with Undo. A report is deleted 12 months after its
 * decision; this list is how its effect is still undone.
 */
import { useLanguage } from '@/i18n/use-language';
import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import { getInForce, itemPathOf, undoInForce, type InForce } from '@/app/data/reports';
import {
  ADMIN_IN_FORCE_TITLE, ADMIN_IN_FORCE_RESTRICTED, ADMIN_IN_FORCE_UNDO, ADMIN_IN_FORCE_ERROR,
  ADMIN_IN_FORCE_LOAD_ERROR, ADMIN_IN_FORCE_RETRY, ADMIN_KIND_LABEL,
} from '@/app/content/report-copy';

const keyOf = (i: InForce) => `${i.kind}:${i.id}`;

/** `version` changes after each decision, so the list is read again. */
export function InForceSection({ version }: { version: number }) {
  useLanguage();
  const [items, setItems] = useState<InForce[] | null>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [errorKey, setErrorKey] = useState<string | null>(null);
  const busyRef = useRef(false);
  const failedRef = useRef<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let cancelled = false;
    const load = () => {
      if (document.visibilityState === 'hidden') return; // read again when the tab is back
      document.removeEventListener('visibilitychange', load);
      const failed = failedRef.current; // its error shows only if the server still has it
      setErrorKey(null);
      getInForce().then((rows) => {
        if (cancelled) return;
        failedRef.current = null;
        setErrorKey(failed);
        setItems(rows);
      });
    };
    document.addEventListener('visibilitychange', load);
    load();
    return () => {
      cancelled = true;
      document.removeEventListener('visibilitychange', load);
    };
  }, [version, attempt]);

  const undo = async (item: InForce) => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(keyOf(item));
    setErrorKey(null);
    const saved = await undoInForce(item);
    busyRef.current = false;
    setBusy(null);
    if (!saved) failedRef.current = keyOf(item);
    setAttempt((n) => n + 1); // read again: a read still on its way is dropped
  };

  if (items && items.length === 0) return null;
  return (
    <section className="mt-10">
      <h2 className="text-lg font-semibold text-foreground">{ADMIN_IN_FORCE_TITLE}</h2>
      {items === null ? (
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <p role="alert" className="text-sm text-red-600">{ADMIN_IN_FORCE_LOAD_ERROR}</p>
          <Button type="button" variant="outline" className="min-h-10" onClick={() => setAttempt((n) => n + 1)}>{ADMIN_IN_FORCE_RETRY}</Button>
        </div>
      ) : (
        <ul className="mt-3 space-y-3">
          {items.map((i) => {
            const path = itemPathOf(i.kind === 'restricted' ? 'profile' : i.kind, i.id);
            return (
            <li key={keyOf(i)} data-testid="in-force-row" className="rounded-lg border border-border p-4 text-sm">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="min-w-0 break-words text-foreground">
                  {i.kind === 'restricted' ? ADMIN_IN_FORCE_RESTRICTED : ADMIN_KIND_LABEL[i.kind] ?? i.kind}{' '}
                  <span className="break-all text-muted-foreground">{path ? <Link to={path} className="text-blue-600 hover:underline">{i.id}</Link> : i.id}, {i.since.slice(0, 10)}</span>
                </span>
                <Button type="button" variant="outline" className="min-h-10" aria-busy={busy === keyOf(i)} disabled={busy !== null} onClick={() => undo(i)}>
                  {ADMIN_IN_FORCE_UNDO}
                </Button>
              </div>
              {errorKey === keyOf(i) && <p role="alert" className="mt-2 text-sm text-red-600">{ADMIN_IN_FORCE_ERROR}</p>}
            </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
