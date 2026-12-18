/**
 * @file TakePanel.tsx
 * @description The test-takes panel (dev only): pick a take, record it, see the prompts. `TakePrompts` goes above the
 * camera picture, `TakePanel` below it.
 */
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { lengthMs, TAKES, type TakePlan } from './take-plan';
import type { TakeRecorder } from './use-take-recorder';

const seconds = (ms: number) => Math.max(1, Math.ceil(ms / 1000));

function formatLength(ms: number): string {
  const total = Math.round(ms / 1000);
  return total < 60 ? `${total} s` : `${Math.floor(total / 60)} min ${String(total % 60).padStart(2, '0')} s`;
}

/** Fixed height, so the prompt never makes the picture below it jump. */
export function TakePrompts({ take }: { take: TakeRecorder }) {
  const { state, view, prompts } = take;
  if (state.status !== 'recording' && state.status !== 'preparing') return null;
  const prompt = prompts[view.index];
  const reading = view.phase === 'read';
  const running = state.status === 'recording' && view.status === 'running' && prompt;
  return (
    <div className="flex h-44 w-[min(90vw,420px)] flex-col items-center justify-center gap-1 text-center" role="status">
      {!running && <p className="text-lg font-semibold">Getting the camera ready…</p>}
      {running && (
        <>
          <p className="text-xs text-muted-foreground">{view.index + 1} of {prompts.length}</p>
          {reading ? (
            <>
              <p className="text-lg font-semibold">Relax</p>
              <p className="text-sm">Next: {prompt.instruction}</p>
            </>
          ) : (
            <>
              <p className="text-sm font-semibold uppercase text-blue-600">now</p>
              <p className="text-lg font-semibold">{prompt.instruction}</p>
            </>
          )}
          {prompt.side && <p className="text-4xl leading-none" aria-label={`Toward your ${prompt.side}`}>{prompt.side === 'left' ? '←' : '→'}</p>}
          <p className="font-mono text-2xl" aria-hidden>{seconds(view.remainingMs)}</p>
        </>
      )}
    </div>
  );
}

function TakeRow({ plan, selected, saved, onSelect }: { plan: TakePlan; selected: boolean; saved: boolean; onSelect: () => void }) {
  return (
    <button
      type="button"
      aria-pressed={selected}
      onClick={onSelect}
      className={`flex min-h-10 w-full flex-col items-start rounded border px-3 py-2 text-left text-sm ${selected ? 'border-blue-600 bg-blue-50' : 'border-border'}`}
    >
      <span className="flex w-full justify-between gap-2 font-medium">
        <span>{plan.label}</span>
        <span className="font-mono text-xs">{formatLength(lengthMs(plan))}{saved && ' · saved'}</span>
      </span>
      <span className="text-xs text-muted-foreground">{plan.before}</span>
    </button>
  );
}

export function TakePanel({ take, onClose }: { take: TakeRecorder; onClose: () => void }) {
  const { state, saved, record, stop, saveAgain } = take;
  const firstOpen = TAKES.find((t) => !saved.includes(t.id)) ?? TAKES[0];
  const [picked, setPicked] = useState<TakePlan['id'] | null>(null);
  // Right after a save the next take is offered, not the one just saved.
  const pick = state.status === 'saved' && picked === state.takeId ? null : picked;
  const selected = TAKES.find((t) => t.id === pick) ?? firstOpen;
  if (!selected) return null;

  if (state.status === 'preparing' || state.status === 'recording') {
    return <Button variant="outline" className="h-10 w-full" onClick={() => stop()}>Stop</Button>;
  }

  return (
    <div className="flex w-full flex-col gap-3">
      <h2 className="text-base font-semibold">Test takes</h2>
      <p className="text-sm">For testing only. Each take is saved as a file on this device when you press Record. Nothing is sent, and there is no sound in it.</p>
      {state.status === 'saved' && <p className="text-sm" role="status">Saved as {state.fileName}.</p>}
      {(state.status === 'cut' || state.status === 'failed') && <p className={`text-sm ${state.status === 'failed' ? 'text-destructive' : ''}`} role="alert">{state.reason}</p>}
      {/* Above the list: on a small phone the list is longer than the screen. */}
      <Button className="h-12 w-full" onClick={() => { void record(selected.id); }}>Record: {selected.label}</Button>
      {state.status === 'saved' && <Button variant="outline" className="h-10" onClick={saveAgain}>Save again</Button>}
      <div className="flex flex-col gap-2">
        {TAKES.map((plan) => (
          <TakeRow key={plan.id} plan={plan} selected={plan.id === selected.id} saved={saved.includes(plan.id)} onSelect={() => setPicked(plan.id)} />
        ))}
      </div>
      <Button variant="outline" className="h-10" onClick={onClose}>Close</Button>
    </div>
  );
}
