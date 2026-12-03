/**
 * @file admin-reports-page.tsx
 * @description P1763: founder-only report review at /admin/reports.
 *
 * The gate is server-side (`admin_list_reports` calls `assert_admin()` in Postgres). Any load error,
 * including "not an admin" or "signed out", renders the ordinary not-found page. Everything from a
 * report (note, copy) is shown as plain text. Remove and restrict are done by hand before marking.
 * The list is held in component state only, never in web storage.
 */
import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '@/auth';
import { Button } from '@/components/ui/button';
import { ClarityPageLoader } from '@/components/ui/clarity-loader';
import { NotFoundPage } from '@/app/pages/not-found-page';
import {
  getAdminReports, decideReport, daysLeftOf, sortAdminReports, itemPathOf,
  type AdminReport, type ReportDecision,
} from '@/app/data/reports';
import { analytics } from '@/lib/mixpanel';
import {
  ADMIN_REPORTS_TITLE, ADMIN_REPORTS_HAND_NOTE, ADMIN_REPORTS_EMPTY, ADMIN_REPORTS_NO_NOTE,
  ADMIN_REPORTS_NO_COPY, ADMIN_REPORTS_CUT, ADMIN_REPORTS_OPEN_ITEM, ADMIN_REPORTS_DECIDE_ERROR,
  ADMIN_REPORTS_UNDO, ADMIN_DECISION_LABEL, ADMIN_KIND_LABEL, adminDaysLeft, REPORT_REASONS,
  REPORT_REASON_UNKNOWN, REPORT_REFERENCE_PREFIX,
} from '@/app/content/report-copy';

type LoadState = { kind: 'loading' } | { kind: 'denied' } | { kind: 'ready'; rows: AdminReport[] };

const reasonLabel = (v: string) => REPORT_REASONS.find((r) => r.value === v)?.label ?? REPORT_REASON_UNKNOWN;
const OUTCOMES = ['no_action', 'restricted', 'removed'] as const;

export function AdminReportsPage() {
  const { user, isLoading: authLoading } = useAuth();
  const [state, setState] = useState<LoadState>({ kind: 'loading' });
  const [busyId, setBusyId] = useState<string | null>(null);
  const busyRef = useRef(false);
  const [errorId, setErrorId] = useState<string | null>(null);

  // Mixpanel records sessions; this page shows people's reported text.
  useEffect(() => {
    analytics.stopSessionRecording();
  }, []);

  useEffect(() => {
    if (authLoading) return;
    if (!user) {
      setState({ kind: 'denied' });
      return;
    }
    let cancelled = false;
    setState({ kind: 'loading' });
    getAdminReports().then((rows) => {
      if (cancelled) return;
      setState(rows ? { kind: 'ready', rows: sortAdminReports(rows) } : { kind: 'denied' });
    });
    return () => {
      cancelled = true;
    };
  }, [authLoading, user?.id]); // eslint-disable-line react-hooks/exhaustive-deps -- refetch only when the signed-in identity changes

  const decide = async (id: string, status: ReportDecision) => {
    if (busyRef.current) return; // one decision at a time, so the screen cannot show a losing one
    busyRef.current = true;
    setBusyId(id);
    setErrorId(null);
    const saved = await decideReport(id, status);
    busyRef.current = false;
    setBusyId(null);
    if (!saved) {
      setErrorId(id);
      return;
    }
    setState((s) =>
      s.kind === 'ready'
        ? { kind: 'ready', rows: sortAdminReports(s.rows.map((r) => (r.id === id ? { ...r, status } : r))) }
        : s,
    );
  };

  if (state.kind === 'loading') return <ClarityPageLoader />;
  if (state.kind === 'denied') return <NotFoundPage />;

  return (
    <main className="mx-auto w-full max-w-3xl px-4 py-8 sm:py-12">
      <h1 className="text-2xl font-semibold text-foreground">{ADMIN_REPORTS_TITLE}</h1>
      <p className="mt-2 text-sm text-muted-foreground">{ADMIN_REPORTS_HAND_NOTE}</p>

      {state.rows.length === 0 ? (
        <p className="mt-6 text-sm text-muted-foreground">{ADMIN_REPORTS_EMPTY}</p>
      ) : (
        <ul className="mt-6 space-y-4">
          {state.rows.map((r) => {
            const path = itemPathOf(r.kind, r.itemId);
            const isOpen = r.status === 'open';
            return (
              <li key={r.id} data-testid="admin-report-row" className="rounded-lg border border-border p-4 text-sm">
                <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                  <span className="font-medium text-foreground">{ADMIN_KIND_LABEL[r.kind] ?? r.kind}</span>
                  <span className="text-foreground">{reasonLabel(r.reason)}</span>
                  <span className="text-muted-foreground">{REPORT_REFERENCE_PREFIX} {r.reference}</span>
                  {isOpen ? (
                    <span className="text-muted-foreground">{adminDaysLeft(daysLeftOf(r.createdAt))}</span>
                  ) : (
                    <span className="text-muted-foreground">{r.status.replace('_', ' ')}</span>
                  )}
                </div>
                <p className="mt-3 whitespace-pre-wrap break-words text-foreground">{r.note ?? ADMIN_REPORTS_NO_NOTE}</p>
                <p className="mt-2 whitespace-pre-wrap break-words rounded-md bg-muted p-2 text-foreground">
                  {r.copy ?? ADMIN_REPORTS_NO_COPY}
                </p>
                {r.copyCut && <p className="mt-1 text-xs text-muted-foreground">{ADMIN_REPORTS_CUT}</p>}
                {path && (
                  <p className="mt-2">
                    <Link to={path} className="inline-flex min-h-10 items-center text-blue-600 hover:underline">
                      {ADMIN_REPORTS_OPEN_ITEM}
                    </Link>
                  </p>
                )}
                {r.status !== 'already_gone' && (
                  <div className="mt-3 flex flex-wrap gap-2">
                    {isOpen ? (
                      OUTCOMES.map((o) => (
                        <Button key={o} type="button" variant="outline" className="min-h-10" aria-busy={busyId === r.id}
                          onClick={() => decide(r.id, o)}>
                          {ADMIN_DECISION_LABEL[o]}
                        </Button>
                      ))
                    ) : (
                      <Button type="button" variant="outline" className="min-h-10" aria-busy={busyId === r.id}
                        onClick={() => decide(r.id, 'open')}>
                        {ADMIN_REPORTS_UNDO}
                      </Button>
                    )}
                  </div>
                )}
                {errorId === r.id && (
                  <p role="alert" className="mt-2 text-sm text-red-600">{ADMIN_REPORTS_DECIDE_ERROR}</p>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </main>
  );
}
