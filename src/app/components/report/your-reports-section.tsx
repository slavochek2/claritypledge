/**
 * @file your-reports-section.tsx
 * @description P1763: "Your reports" in Settings. Loads `my_reports()` only when the person opens it.
 * A dot marks a decision not seen before; seen decisions are remembered in localStorage per account.
 */
import { uiLocale } from '@/i18n/format';
import { useLanguage } from '@/i18n/use-language';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { getMyReports, type MyReport } from '@/app/data/reports';
import {
  MY_REPORTS_TITLE, MY_REPORTS_OPEN, MY_REPORTS_HIDE, MY_REPORTS_LOADING, MY_REPORTS_EMPTY,
  MY_REPORTS_ERROR, MY_REPORTS_RETRY, MY_REPORTS_NEW, REPORT_REFERENCE_PREFIX, REPORT_STATUS_LABEL,
  REPORT_REASONS, REPORT_REASON_UNKNOWN,
} from '@/app/content/report-copy';

type View = { kind: 'closed' } | { kind: 'loading' } | { kind: 'error' } | { kind: 'ready'; rows: MyReport[]; fresh: Set<string> };

const seenKey = (userId: string) => `p1763-reports-seen:${userId}`;
const decisionId = (r: MyReport) => `${r.reference}:${r.status}`;

function readSeen(userId: string): Set<string> {
  try {
    const raw = JSON.parse(localStorage.getItem(seenKey(userId)) ?? '[]');
    return new Set(Array.isArray(raw) ? raw.filter((x): x is string => typeof x === 'string') : []);
  } catch {
    return new Set();
  }
}

function writeSeen(userId: string, seen: Set<string>) {
  try {
    localStorage.setItem(seenKey(userId), JSON.stringify([...seen]));
  } catch {
    // Storage unavailable: the dot just shows again next time.
  }
}

function reasonLabel(value: string): string {
  return REPORT_REASONS.find((r) => r.value === value)?.label ?? REPORT_REASON_UNKNOWN;
}

export function YourReportsSection({ userId }: { userId: string }) {
  useLanguage();
  const [view, setView] = useState<View>({ kind: 'closed' });

  const load = async () => {
    setView({ kind: 'loading' });
    try {
      const rows = await getMyReports();
      const seen = readSeen(userId);
      const fresh = new Set(rows.filter((r) => r.status !== 'open' && !seen.has(decisionId(r))).map(decisionId));
      for (const id of fresh) seen.add(id);
      writeSeen(userId, seen);
      setView({ kind: 'ready', rows, fresh });
    } catch {
      setView({ kind: 'error' });
    }
  };

  return (
    <section className="mt-12 pt-8 border-t border-border" aria-labelledby="my-reports-title">
      <h2 id="my-reports-title" className="text-sm font-medium mb-3 text-muted-foreground">{MY_REPORTS_TITLE}</h2>

      {view.kind === 'closed' ? (
        <Button type="button" variant="outline" className="min-h-10" onClick={load}>{MY_REPORTS_OPEN}</Button>
      ) : (
        <Button type="button" variant="outline" className="min-h-10" onClick={() => setView({ kind: 'closed' })}>
          {MY_REPORTS_HIDE}
        </Button>
      )}

      {view.kind === 'loading' && <p className="mt-4 text-sm text-muted-foreground">{MY_REPORTS_LOADING}</p>}

      {view.kind === 'error' && (
        <div className="mt-4 space-y-3">
          <p role="alert" className="text-sm text-red-600">{MY_REPORTS_ERROR}</p>
          <Button type="button" variant="outline" className="min-h-10" onClick={load}>{MY_REPORTS_RETRY}</Button>
        </div>
      )}

      {view.kind === 'ready' && view.rows.length === 0 && (
        <p className="mt-4 text-sm text-muted-foreground">{MY_REPORTS_EMPTY}</p>
      )}

      {view.kind === 'ready' && view.rows.length > 0 && (
        <ul className="mt-4 divide-y divide-border rounded-lg border border-border">
          {view.rows.map((r) => (
            <li key={r.reference} data-testid="my-report-row" className="flex items-start gap-3 p-3 text-sm">
              {view.fresh.has(decisionId(r)) ? (
                <span role="img" aria-label={MY_REPORTS_NEW} className="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-blue-600" />
              ) : (
                <span aria-hidden className="mt-1.5 h-2 w-2 shrink-0" />
              )}
              <div className="min-w-0">
                <p className="font-medium text-foreground">{reasonLabel(r.reason)}</p>
                <p className="text-muted-foreground">
                  {REPORT_REFERENCE_PREFIX} {r.reference} · {new Date(r.createdAt).toLocaleDateString(uiLocale('en-GB'), { day: 'numeric', month: 'short', year: 'numeric' })}
                </p>
                <p className="text-foreground">{REPORT_STATUS_LABEL[r.status] ?? r.status}</p>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
