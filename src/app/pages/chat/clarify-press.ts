/**
 * P1631: what pressing Clarify does once the server has answered, shared by Clarify on a message, Clarify on a chat-list row and New point:
 * the Mirror opens beside the chat on the new thread (a push, so the phone's Back closes it), the open thread rereads its drafts, and the first
 * draft's run starts (not for New point, which waits for the owner's own words).
 * P1846: a press while a draft is being made opens that draft, and a press that cannot show the Mirror says so: no press ends in silence.
 */
import type { Location, NavigateFunction } from 'react-router-dom';
import { toast } from 'sonner';
import { getActiveClarifyThread, type StartClarifyChatResult } from '@/app/data/clarify-service';
import { CLARIFY_BUSY_TOAST, CLARIFY_FAILED_TOAST, CLARIFY_NOTHING_YET_TOAST } from './clarify-copy';
import { notePress, trackPress, type ClarifyPlace } from './clarify-analytics';
import { runClarifyDraft, touchClarifyThread, trackClarifyStart } from './clarify-run';
import { clarifyPanelPushed, clarifyPushState, withClarifyPanel } from './clarify-panel';

export interface ClarifyPress {
  /** The server call; `threadKnown` registers the new root the moment it is named. */
  start: (threadKnown: (rootId: string) => void) => Promise<StartClarifyChatResult>;
  navigate: NavigateFunction;
  /** The current location, read when the answer arrives. */
  here: () => Location;
  /** False once the pane that pressed has unmounted. */
  alive: () => boolean;
  /** The address the press started on: if the person moved elsewhere meanwhile, nothing navigates and a message says so (the draft run goes on). */
  startedAt: string;
  /** The chat the Mirror opens beside. */
  openOn: string;
  /** False for New point: no run starts. */
  run: boolean;
  /** Where it was pressed, for the count (P1632). */
  place?: ClarifyPlace;
  /** Called once the Mirror's thread is in the address (a started press, or a busy one that opened the draft being made): the call screen counts it as a new ask. */
  onOpened?: () => void;
}

/** Opens the Mirror on this thread beside the chat. False when the page moved or the button went before the answer. */
function openMirror(p: ClarifyPress, rootId: string): boolean {
  const here = p.here();
  if (!p.alive() || here.pathname !== p.startedAt) return false;
  const already = clarifyPanelPushed(here.state);
  p.navigate(
    { pathname: p.openOn, search: withClarifyPanel(p.openOn === here.pathname ? here.search : '', rootId) },
    already ? { replace: true, state: here.state } : { state: clarifyPushState(here.state) },
  );
  p.onOpened?.();
  return true;
}

/** The thread of the draft being made; null when it has just finished or cannot be read (the busy message is shown instead). */
async function activeThread(): Promise<string | null> {
  try { return await getActiveClarifyThread(); } catch { return null; }
}

export function pressClarify(p: ClarifyPress): void {
  void trackClarifyStart(async (threadKnown) => {
    const r = await p.start(threadKnown);
    if (r.status === 'started') threadKnown(r.threadRootId);
    return r;
  }).then(
    async (r) => {
      if (r.status === 'empty') {
        toast(CLARIFY_NOTHING_YET_TOAST);
        return;
      }
      if (r.status === 'busy') {
        const active = await activeThread();
        if (active && openMirror(p, active)) touchClarifyThread(active);
        else toast(CLARIFY_BUSY_TOAST);
        return;
      }
      if (!openMirror(p, r.threadRootId)) {
        // With a draft being made, pressing again opens it. New point makes none, so there it simply did not open.
        if (r.draftId) toast(CLARIFY_BUSY_TOAST);
        else toast.error(CLARIFY_FAILED_TOAST);
      }
      touchClarifyThread(r.threadRootId);
      if (p.place && p.run && r.draftId) notePress(r.draftId, p.place);
      else if (p.place) trackPress(p.place);
      if (p.run && r.draftId) void runClarifyDraft(r.draftId);
    },
    () => toast.error(CLARIFY_FAILED_TOAST),
  );
}
