/**
 * @file ClarifyTopicsMockups.tsx
 * @description P1733 step 0: three card layouts for "Other topics", each in every state the spec lists, for the founder to pick one.
 * DEV-gated at /tree/clarify-topics. Mock data only, no network. ?view=compare|a|b|c &state=<preset id>
 * "Side by side" shows one state in all three layouts; a single layout shows all its states. Every frame is clickable.
 */
import { useState, type ComponentType } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import { PRESETS, presetById } from './topics-mock-data';
import { MockAgentTurn, MockPressLine, MockThinking } from './topics-mock-parts';
import type { LayoutProps } from './topics-types';
import { useTopicSim } from './use-topic-sim';
import { LayoutReplace } from './layout-a';
import { LayoutQuietLink } from './layout-b';
import { LayoutChips } from './layout-c';

interface LayoutMeta { id: 'a' | 'b' | 'c'; name: string; summary: string; Component: ComponentType<LayoutProps> }

const LAYOUTS: LayoutMeta[] = [
  { id: 'a', name: 'A. Replaces "Another point"', summary: '"Other topics (N)" takes Another point\'s place beside Publish. The list opens under that row.', Component: LayoutReplace },
  { id: 'b', name: 'B. Quiet link under the row', summary: 'Another point and Publish stay. "Other topics (N)" is a quiet text link at the left of their row; on a phone it drops under them.', Component: LayoutQuietLink },
  { id: 'c', name: 'C. Chips above the draft', summary: 'The topics sit as tappable chips above the first draft, always visible. Another point stays.', Component: LayoutChips },
];

type View = 'compare' | LayoutMeta['id'];
const VIEWS: { id: View; label: string }[] = [{ id: 'compare', label: 'Side by side' }, ...LAYOUTS.map((l) => ({ id: l.id, label: l.name.split('.')[0] ?? l.id }))];

/** One phone-width Mirror thread running one layout from one preset. */
function Frame({ layout, presetId, heading, note }: { layout: LayoutMeta; presetId: string; heading: string; note: string }) {
  const { sim, actions } = useTopicSim(presetId);
  // Reset also remounts the layout, so each card's own state (the owner's position) starts over with the preset
  const [generation, setGeneration] = useState(0);
  const reset = () => { actions.reset(); setGeneration((g) => g + 1); };
  const frameId = `f-${layout.id}-${presetId}`;
  const { Component } = layout;
  return (
    <section className="flex w-full max-w-[400px] flex-col gap-2" aria-labelledby={`${frameId}-h`} data-testid={frameId}>
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <h3 id={`${frameId}-h`} className="text-sm font-semibold text-foreground">{heading}</h3>
          <p className="text-xs text-muted-foreground">{note}</p>
        </div>
        <Button type="button" variant="outline" className="h-10 min-h-10 shrink-0 border-blue-600 px-3 text-blue-600 hover:bg-blue-50 hover:text-blue-700" onClick={reset}>Reset</Button>
      </div>
      <div className="min-h-[220px] overflow-hidden rounded-xl border border-border bg-background pb-4 shadow-sm">
        <MockPressLine scope={sim.scope} />
        {sim.loading ? <MockAgentTurn><MockThinking /></MockAgentTurn> : <Component key={generation} sim={sim} actions={actions} frameId={frameId} />}
      </div>
    </section>
  );
}

function Tabs<T extends string>({ items, active, onPick, label }: { items: { id: T; label: string }[]; active: T; onPick: (id: T) => void; label: string }) {
  return (
    <div role="group" aria-label={label} className="flex flex-wrap gap-2">
      {items.map((it) => (
        <Button
          key={it.id} type="button" aria-pressed={it.id === active}
          // page chrome, never filled: the frames' Publish stays the only filled primary on screen
          variant="outline"
          className={`h-10 min-h-10 border-blue-600 text-blue-600 hover:bg-blue-50 hover:text-blue-700 ${it.id === active ? 'font-semibold ring-2 ring-blue-600' : ''}`}
          onClick={() => onPick(it.id)}
        >
          {it.label}
        </Button>
      ))}
    </div>
  );
}

export function ClarifyTopicsMockups() {
  const [params, setParams] = useSearchParams();
  const rawView = params.get('view');
  const view: View = VIEWS.some((v) => v.id === rawView) ? (rawView as View) : 'compare';
  const preset = presetById(params.get('state') ?? 'fresh');
  const set = (next: Record<string, string>) => setParams((p) => { const n = new URLSearchParams(p); Object.entries(next).forEach(([k, v]) => n.set(k, v)); return n; }, { replace: true });
  const single = LAYOUTS.find((l) => l.id === view);
  return (
    <main className="mx-auto flex max-w-7xl flex-col gap-5 px-4 pb-24 pt-6">
      <header className="space-y-1">
        <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">P1733 step 0 · mockup, example data</p>
        <h1 className="text-2xl font-semibold text-foreground">Clarify: other topics</h1>
        <p className="max-w-2xl text-sm text-muted-foreground">Clarify drafts the best point; the other topics it found are one tap away. Pick a layout. Every frame is clickable: open the list, pick a topic, press Show 5 more, then Reset.</p>
      </header>
      <Tabs label="View" items={VIEWS} active={view} onPick={(id) => set({ view: id })} />
      {single ? (
        <>
          <p className="text-sm text-foreground"><span className="font-semibold">{single.name}.</span> {single.summary}</p>
          <div className="grid grid-cols-1 justify-items-center gap-x-6 gap-y-8 md:grid-cols-2 xl:grid-cols-3">
            {PRESETS.map((p) => <Frame key={`${single.id}-${p.id}`} layout={single} presetId={p.id} heading={p.title} note={p.note} />)}
          </div>
        </>
      ) : (
        <>
          <Tabs label="State" items={PRESETS.map((p) => ({ id: p.id, label: p.title }))} active={preset.id} onPick={(id) => set({ state: id })} />
          <p className="text-sm text-muted-foreground">{preset.note}</p>
          <div className="grid grid-cols-1 justify-items-center gap-x-6 gap-y-8 lg:grid-cols-3">
            {LAYOUTS.map((l) => <Frame key={`${l.id}-${preset.id}`} layout={l} presetId={preset.id} heading={l.name} note={l.summary} />)}
          </div>
        </>
      )}
    </main>
  );
}

export default ClarifyTopicsMockups;
