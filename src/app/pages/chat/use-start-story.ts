/**
 * @file use-start-story.ts
 * @description P1632: a story button's press. Nothing is asked before the press: then the draft service once, then one server call that checks the ids and starts the
 * thread. Anything that is not a thread to open ends on today's page or form, which is passed in as `today`.
 */
import { useContext, useMemo, useRef, type MouseEvent } from 'react';
import { useLocation, useNavigate, type Location, type NavigateFunction } from 'react-router-dom';
import { toast } from 'sonner';
import { supabase } from '@/lib/supabase';
import { safeLinkHref } from '@/app/prototypes/events/location-utils';
import { useLinksInNewTab } from '@/app/components/shared/links-in-new-tab';
import { useEmbedNavigation } from '@/app/hooks/useEmbedNavigation';
import { startClarifyStory, type StoryStart } from '@/app/data/clarify-story-service';
import { trackPress, type ClarifyPlace } from './clarify-analytics';
import { EXISTING_STORY_TEXT } from './clarify-copy';
import { runGuessOffer, trackClarifyStart } from './clarify-run';
import { TodaysStoryPage } from './clarify-story-start';
import { chatPath } from './chat-view-model';
import { clarifyPanelPushed, clarifyPushState, withClarifyPanel } from './clarify-panel';
import { askClarifyAvailability } from './use-clarify-availability';

type Today = string | (() => void);
/** `beside`: pressed inside a chat; the Mirror's thread opens in that chat's side panel instead of on the Mirror's own page (decision 31). */
export interface StartOptions { beside?: boolean }
export interface StartStory {
  (start: StoryStart, today: Today, place: ClarifyPlace, opts?: StartOptions): void;
  /** For a link: an ordinary click starts the Mirror; a click that opens a new tab keeps the link. */
  fromLink: (e: MouseEvent, start: StoryStart, today: string, place: ClarifyPlace) => void;
}

/** `rootId`: the Mirror thread the goal opens (a press with `beside` opens it in the side panel instead). */
type Goal = { to: string; state?: unknown; rootId?: string } | { today: true };

/**
 * P1632 decision 31: a press in a chat opens the Mirror's thread BESIDE that chat (?clarify=<root>), as Clarify on a message does, so the owner never leaves the
 * conversation. Nothing moves when the owner went elsewhere while the start was out.
 */
function openBeside(navigate: NavigateFunction, here: Location, startedAt: string, rootId: string): void {
  if (here.pathname !== startedAt) return;
  navigate(
    { pathname: here.pathname, search: withClarifyPanel(here.search, rootId) },
    clarifyPanelPushed(here.state) ? { replace: true, state: here.state } : { state: clarifyPushState(here.state) },
  );
}

async function decide(start: StoryStart, place: ClarifyPlace): Promise<Goal> {
  // read from this browser, no request; a signed-out press must not settle the session's answer about drafting
  if (!(await supabase.auth.getSession()).data.session) return { today: true };
  if ((await askClarifyAvailability()) !== true) return { today: true };
  const r = await trackClarifyStart(async (threadKnown) => {
    const answer = await startClarifyStory(start);
    if (answer.status === 'started') {
      threadKnown(answer.threadRootId);
      runGuessOffer(answer.run); // decision 26: a guess run the start queued (the guess key, shared with the thread read)
    }
    return answer;
  });
  if (r.status === 'started' || r.status === 'busy') {
    if (r.status === 'started' && !r.reopened) trackPress(place); // a reopened thread was counted when it was first pressed
    // one step back from the thread is the page the owner came from
    return { to: chatPath(r.mirrorConversationId, { rootId: r.threadRootId }), state: { below: ['conv'] }, rootId: r.threadRootId };
  }
  if (r.status === 'existing_story') {
    // the thread says so and shows the story; with no Mirror there is no thread, so the story's own page opens
    if (r.mirrorConversationId && r.threadRootId) return { to: chatPath(r.mirrorConversationId, { rootId: r.threadRootId }), state: { below: ['conv'] }, rootId: r.threadRootId };
    toast(EXISTING_STORY_TEXT);
    return { to: `/story/${r.storyId}` };
  }
  return { today: true };
}

export function useStartStory(): StartStory {
  const navigate = useNavigate();
  const { isEmbed } = useEmbedNavigation();
  const linksInNewTab = useLinksInNewTab();
  const todaysPage = useContext(TodaysStoryPage);
  const pending = useRef(false);
  const location = useLocation();
  const where = useRef(location);
  where.current = location; // read when the answer arrives, so the memo below does not change with every move
  // i18n-ignore: the memo holds only handlers; their words are read when pressed
  return useMemo(() => {
    const newTab = linksInNewTab || isEmbed;
    const openPath = (path: string) => {
      if (newTab) window.open(path, '_blank', linksInNewTab ? 'noopener,noreferrer' : undefined);
      else navigate(path);
    };
    const start = (s: StoryStart, today: Today, place: ClarifyPlace, opts: StartOptions = {}) => {
      if (todaysPage) {
        if (typeof today === 'string') openPath(today); else today();
        return;
      }
      // links leave in a new tab but the fallback is a form on this page: a tab opened for the press would often only flash shut, so the form opens here
      if (newTab && typeof today === 'function' && !opts.beside) {
        today();
        return;
      }
      if (pending.current) return;
      pending.current = true;
      const startedAt = where.current.pathname;
      // a browser only allows a new tab inside the press itself, so it is opened now and sent on once the answer is in (never for a panel beside the chat)
      const tab = newTab && !opts.beside ? window.open('about:blank', '_blank') : null;
      if (tab) tab.opener = null;
      const go = (path: string, state?: unknown) => {
        const href = tab ? safeLinkHref(new URL(path, window.location.origin).toString()) : undefined;
        if (tab && href) tab.location.href = href;
        else if (state) navigate(path, { state });
        else navigate(path);
      };
      void decide(s, place).catch((): Goal => ({ today: true })).then((goal) => {
        pending.current = false;
        if ('to' in goal && opts.beside && goal.rootId) openBeside(navigate, where.current, startedAt, goal.rootId);
        else if ('to' in goal) go(goal.to, goal.state);
        else if (typeof today === 'string') go(today);
        else {
          tab?.close(); // the form is on this page: the tab opened for it has nothing to show
          today();
        }
      });
    };
    return Object.assign(start, {
      fromLink: (e: MouseEvent, s: StoryStart, today: string, place: ClarifyPlace) => {
        if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
        e.preventDefault();
        start(s, today, place);
      },
    });
  }, [navigate, isEmbed, linksInNewTab, todaysPage]);
}
