/**
 * @file MovementTest.tsx
 * @description The guided movement test panel: one movement at a time, then a table of what the reader saw, with a
 * copy button. Results live in memory only.
 */
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { formatResults, num, type MovementRowDef, type RowResult } from './movement-test';
import type { FaceAvatarState } from './use-face-avatar';
import { useMovementTest, type ResultsState } from './use-movement-test';

const seconds = (ms: number) => Math.max(1, Math.ceil(ms / 1000));

function Running({ test, total }: { test: ReturnType<typeof useMovementTest>; total: number }) {
  const { view, rows } = test;
  const row = rows[view.index];
  return (
    <div className="flex flex-col items-center gap-2 text-center" role="status">
      <p className="text-xs text-muted-foreground">{view.index + 1} of {total}</p>
      <p className="text-lg font-semibold">{view.phase === 'read' ? 'Relax' : row?.instruction}</p>
      {/* Read before the hold starts, so its two seconds are not spent reading. */}
      {view.phase === 'read' && <p className="text-sm">Next: {row?.instruction}</p>}
      <p className="font-mono text-2xl">{seconds(view.remainingMs)}</p>
      <div className="flex w-full gap-2">
        <Button variant="outline" className="h-10 min-w-0 flex-1" onClick={test.skip}>Skip</Button>
        <Button variant="outline" className="h-10 min-w-0 flex-1" onClick={test.stop}>Stop</Button>
      </div>
    </div>
  );
}

function verdictText(r: RowResult | undefined): string {
  if (!r) return 'not run';
  return r.skipped ? 'skipped' : r.verdict;
}

function Table({ rows, results, onRedo }: { rows: MovementRowDef[]; results: Record<string, RowResult>; onRedo: (i: number) => void }) {
  return (
    <div className="w-full overflow-x-auto">
      <table className="w-full text-left text-xs">
        <thead>
          <tr><th scope="col" className="pr-1">Movement</th><th scope="col" className="pr-1">Verdict</th><th scope="col" className="pr-1">Score</th><th scope="col" className="pr-1">Other</th><th scope="col">Points</th></tr>
        </thead>
        <tbody>
          {rows.map((row, i) => {
            const r = results[row.id];
            return (
              <tr key={row.id} className="border-t align-top">
                <td className="py-1 pr-2">{row.label}</td>
                <td className="py-1 pr-1">
                  {verdictText(r)}
                  {r?.moved && <span className="block text-muted-foreground [overflow-wrap:anywhere]">most moved {r.moved.name} {num(r.moved.lift)}</span>}
                  {(r?.verdict === 'try again') && (
                    <Button variant="outline" className="mt-1 flex h-10 px-3" onClick={() => onRedo(i)}>Redo</Button>
                  )}
                </td>
                <td className="py-1 pr-1 font-mono">{num(r?.score?.lift)}</td>
                <td className="py-1 pr-1 font-mono">{num(r?.score?.otherLift)}</td>
                <td className="py-1 font-mono">{num(r?.points?.lift)}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

interface Props { fa: FaceAvatarState; kept: ResultsState; onClose: () => void }

export function MovementTest({ fa, kept, onClose }: Props) {
  const test = useMovementTest(fa.ctxRef, fa.calibration.hasBaseline, kept);
  const [copy, setCopy] = useState<'idle' | 'copied' | 'failed'>('idle');
  const running = test.view.status === 'running';
  const any = Object.keys(test.results).length > 0;
  const text = () => formatResults(test.rows, test.results, { userAgent: navigator.userAgent, readingsPerSecond: fa.stats.readings, light: fa.light });

  const doCopy = async () => {
    try {
      await navigator.clipboard.writeText(text());
      setCopy('copied');
    } catch {
      setCopy('failed');
    }
  };

  const runAll = () => { setCopy('idle'); test.start(); };
  const redo = (i: number) => { setCopy('idle'); test.redo(i); };

  if (running) return <Running test={test} total={test.rows.length} />;

  return (
    <div className="flex w-full flex-col gap-3">
      <h2 className="text-base font-semibold">Movement test</h2>
      {!any && (
        <p className="text-sm">
          {test.rows.length} movements. Relax for one second, then hold each movement for two. Keep your head still. The phone buzzes when to start and when to stop.
          {!fa.calibration.hasBaseline && ' Calibrate your resting face first if you want the results to feed your range.'}
        </p>
      )}
      {any && <Table rows={test.rows} results={test.results} onRedo={redo} />}
      {any && copy === 'failed' && (
        <textarea readOnly className="h-40 w-full rounded border p-2 font-mono text-base md:text-xs" value={text()} onFocus={(e) => e.currentTarget.select()} aria-label="Results text" />
      )}
      {any
        ? <Button className="h-12 w-full" onClick={doCopy}>{copy === 'copied' ? 'Copied' : 'Copy results'}</Button>
        : <Button className="h-12 w-full" onClick={runAll}>Start</Button>}
      {any && <Button variant="outline" className="h-10" onClick={runAll}>Run again</Button>}
      <Button variant="outline" className="h-10" onClick={onClose}>Close</Button>
    </div>
  );
}
