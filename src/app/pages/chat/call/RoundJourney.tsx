/**
 * @file RoundJourney.tsx
 * @description What a round's two people have reached: the shared number large, then one line for each person (P1857, D9).
 */
import { useLanguage } from '@/i18n/use-language';
import { getFirstName } from '@/app/components/partners/utils';
import { cn } from '@/lib/utils';
import type { ListeningCheck } from '@/app/data/call-listening-game';
import { SharedUnderstandingInfo } from './SharedUnderstandingInfo';
import { LISTENING_GAME_UI } from './call-listening-copy';

/** Ten dots: black to where the person started, blue what they gained since, hollow what they lost (founder, P1767). */
function DotBar({ start, now }: { start: number; now: number }) {
  const look = (i: number) => {
    if (i < Math.min(start, now)) return 'bg-foreground';
    if (i < now) return 'bg-blue-600';
    return i < start ? 'border border-foreground' : 'bg-gray-200';
  };
  return (
    <span className="flex min-w-0 flex-1 gap-1" aria-hidden="true" data-testid="journey-dots">
      {Array.from({ length: 10 }, (_, i) => <span key={i} className={cn('h-2 flex-1 rounded-full', look(i))} />)}
    </span>
  );
}

/** One person on one line: who, how far they came, and their number now (P1857, D9). */
export function JourneyRow({ label, start, now }: { label: string; start: number; now: number }) {
  useLanguage();
  return (
    <div role="img" aria-label={LISTENING_GAME_UI.journeyRowName(label, start, now)} className="flex items-center gap-2 text-sm [@media(max-height:500px)]:!leading-4" data-testid="journey-row">
      <span aria-hidden="true" className="w-[4.5rem] shrink-0 truncate">{label}</span>
      <DotBar start={start} now={now} />
      <span aria-hidden="true" data-testid="journey-now" className="w-5 shrink-0 text-right font-semibold tabular-nums">{now}</span>
    </div>
  );
}

/** What the pair has reached: the shared number large, then one line for each person, yours last (P1857, D9). */
export function RoundJourneyCard({ viewer, speakerName, listenerName, check1, liveBelief, liveConfidence }: {
  viewer: 'speaker' | 'listener' | 'watcher';
  speakerName: string;
  listenerName: string;
  check1: ListeningCheck;
  liveBelief: number;
  liveConfidence: number;
}) {
  useLanguage();
  const speaker = { key: 'speaker', label: viewer === 'speaker' ? LISTENING_GAME_UI.you : getFirstName(speakerName), start: check1.speakerRating ?? 0, now: liveBelief };
  const listener = { key: 'listener', label: viewer === 'listener' ? LISTENING_GAME_UI.you : getFirstName(listenerName), start: check1.listenerRating ?? 0, now: liveConfidence };
  const rows = viewer === 'speaker' ? [listener, speaker] : [speaker, listener];
  return (
    <div data-testid="listening-journey-section" className="space-y-2 text-left [@media(max-height:700px)]:space-y-1 [@media(max-height:500px)]:!space-y-0">
      <div data-testid="listening-shared-understanding" className="flex items-end justify-between gap-2">
        <span className="inline-flex items-center gap-0.5 text-sm font-medium text-muted-foreground">
          {LISTENING_GAME_UI.sharedUnderstanding}
          <SharedUnderstandingInfo />
        </span>
        <span className="text-4xl font-semibold leading-none tabular-nums [@media(max-height:700px)]:text-3xl [@media(max-height:500px)]:!text-2xl">{Math.min(liveBelief, liveConfidence)}/10</span>
      </div>
      {rows.map(({ key, ...row }) => <JourneyRow key={key} {...row} />)}
    </div>
  );
}
