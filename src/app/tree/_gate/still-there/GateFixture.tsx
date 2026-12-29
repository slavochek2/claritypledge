/**
 * P955 gate fixture (P1965): the real "Are you still there?" for a person alone in a meeting, with its real 20 minutes. Move
 * the page's clock on to see it (Playwright: page.clock), or wait.
 *   ?view=page    (default) the dialog, with a Pop out button that opens the real floating call window
 *   ?view=window  the floating window's own content filling the page: give the page the window's size (320x240, 240x160)
 * `camera=1`: your camera is on. `waiting=N`: guests wait. `stay=fail`: the server cannot be reached.
 * Self-contained (no call, no sign-in, no request). PERMANENT RENDER SUBSTRATE: machine-owned, do not prune.
 */
import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { AloneCheckDialog } from '@/app/components/calls/AloneCheckDialog';
import { useAloneCheck } from '@/app/components/calls/alone-check-model';
import { putAloneQuestion } from '@/app/components/calls/alone-question-store';
import CallFloatingWindow, { FloatingCallView } from '@/app/components/calls/CallFloatingWindow';
import { openFloatingWindow } from '@/app/components/calls/floating-window-store';
import { Button } from '@/components/ui/button';
import type { UseCall } from '@/lib/calls/use-call';
import { makeFakeCall, makeTiles } from '../listening-game/fixture-data';

const noop = () => undefined;
const leave = async () => undefined;

/** The question without its dialog, which would cover the window's content on the same page. As in the floating window, no room
 *  is kept for a scrollbar. */
function QuestionOnly({ call, stay: tell }: { call: UseCall; stay: () => Promise<unknown> }) {
  useEffect(() => {
    document.documentElement.classList.add('call-screen-open');
    return () => document.documentElement.classList.remove('call-screen-open');
  }, []);
  const { secondsLeft, stayFailed, stay } = useAloneCheck(call, tell, leave);
  const [owner] = useState(() => ({}));
  useEffect(() => {
    putAloneQuestion(owner, secondsLeft === null ? null : { secondsLeft, stayFailed, stay });
    return () => putAloneQuestion(owner, null);
  }, [owner, secondsLeft, stayFailed, stay]);
  return null;
}

export function GateFixture() {
  const [params] = useSearchParams();
  const camera = params.get('camera') === '1';
  const fails = params.get('stay') === 'fail';
  const call = useMemo(() => ({ ...makeFakeCall(makeTiles(1, 'user-id-1', undefined, camera ? 'faces' : false)), eventMeeting: true }), [camera]);
  const small = { call, onEnd: noop, waiting: Number(params.get('waiting') ?? '0'), onOpenPeople: noop };
  const stay = async () => {
    if (fails) throw new Error('offline');
    return true;
  };
  if (params.get('view') === 'window') {
    return (
      <div className="fixed inset-0 z-50 overflow-hidden">
        <FloatingCallView {...small} shown={null} />
        <QuestionOnly call={call} stay={stay} />
      </div>
    );
  }
  return (
    <main className="mx-auto max-w-2xl px-4 py-10">
      <h1 className="text-2xl font-semibold">Example meeting</h1>
      <p className="my-3 text-muted-foreground">One person in it, test@example.com.</p>
      <Button type="button" onClick={openFloatingWindow}>Pop out</Button>
      <CallFloatingWindow {...small} />
      <AloneCheckDialog call={call} conversationId="conv-id-1" meetingChat onLeave={leave} stillHereOverride={stay} />
    </main>
  );
}
