/**
 * @file clarify-topics-model.ts
 * @description P1733: pure rules for what the topic list draws (no network, no React).
 */
import type { ClarifyTopic, ClarifyTopicSet } from '@/app/data/clarify-topics-service';
import type { ClarifyDraft } from '@/app/data/clarify-service';
import { draftsByMessage, type TimedMessage } from './clarify-timeline';

export type TopicRowStatus = 'idle' | 'drafting' | 'drafted' | 'refused' | 'capped' | 'failed';

/** What a row is doing, from its draft's state. No draft (never picked, or deleted) is idle. */
export function rowStatus(t: ClarifyTopic): TopicRowStatus {
  if (!t.draftId) return 'idle';
  switch (t.draftState) {
    case 'queued': case 'running': return 'drafting';
    case 'done': return 'drafted';
    case 'refused': return 'refused';
    case 'capped': return 'capped';
    case 'failed': return 'failed';
    default: return 'idle';
  }
}

/** Every topic except the one the press itself drafted (the topic whose draft is the press draft) and any already drafted or published (founder,
 * 2026-12-05: never suggest what is done; its card is in the thread). These are the list's rows. */
export function otherTopics(set: ClarifyTopicSet): ClarifyTopic[] {
  return set.topics.filter((t) => !(set.pressDraftId && t.draftId === set.pressDraftId) && rowStatus(t) !== 'drafted');
}

/** the list's element id, unique per set so two lists on one page never share it (aria-controls points at it) */
export const listId = (setId: string): string => `clarify-topic-list-${setId}`;

/** With no other topics there is no list to open or draw. */
export const showsList = (set: ClarifyTopicSet): boolean => otherTopics(set).length > 0;

/**
 * Whether the list still has something to offer: a row not yet picked or a failed row (it has a Retry; refused, capped, drafting and drafted rows do not count), or "Show 5 more" still allowed (fewer than 3 runs, set not exhausted; a run
 * under way counts, so the button does not turn into a Mirror call mid-run). While true, "Another point" opens and closes the list.
 */
export function listHasMore(set: ClarifyTopicSet): boolean {
  if (otherTopics(set).some((t) => { const s = rowStatus(t); return s === 'idle' || s === 'failed'; })) return true;
  return set.moreRuns < 3 && set.moreState !== 'exhausted';
}

/** A refused press with two or more topics shows the list open under its refusal, with no toggle (spec Solution 8). */
export function listForcedOpen(set: ClarifyTopicSet | null, pressState: string | undefined): boolean {
  return !!set && pressState === 'refused' && set.topics.length >= 2;
}

export interface ChooseState {
  /** every press draft kept out of sight: the drafts read says so (`pressHidden`, so it never shows before the topic read lands), or the topic set does */
  hiddenIds: string[];
  /** the newest press's waiting draft, whose choices are drawn where it would be */
  hiddenId: string | null;
  /** the first drawn draft after it: the choices go just before it, so the thread keeps its time order */
  nextId: string | null;
  /** the owner has not chosen yet: no draft after the waiting one is done */
  active: boolean;
  /** the topic read for the waiting draft has landed, so its choices can be drawn (until then a loading line holds their place) */
  ready: boolean;
}

/**
 * P1632 decision 34: while a press's own draft waits for the owner's choice, it is not drawn, and the choices stay open where it would be until a
 * draft after it is done. A tap on another topic leaves it hidden; it stays one of the choices under "Another point". Only the topic read can show
 * it again (its topic tapped: the set's flag is cleared), never a stale drafts read.
 */
export function chooseState(set: ClarifyTopicSet | null, drafts: ReadonlyArray<{ id: string; state: string; pressHidden?: boolean }>, topicsRead: 'loading' | 'ready' | 'failed' = 'ready'): ChooseState {
  const hiddenBySet = (id: string) => !!set?.pressHidden && set.pressDraftId === id;
  // The drafts read's flag hides, in the same read as the draft (r1 Opus #2: no flash, r4 Gemini #2), until the owner taps its topic: a set read for that
  // draft that says it shows wins, so the tap shows it at once. A draft whose choice the owner never made stays hidden (r4 Gemini #1: picking another
  // point is a choice). Only a failed topic read shows it, as before decision 34, so the owner is not left with neither the draft nor its choices (r2 Gemini #4).
  const hiddenIds = drafts.filter((d) => hiddenBySet(d.id) || (d.pressHidden && set?.pressDraftId !== d.id && topicsRead !== 'failed')).map((d) => d.id);
  const hidden = [...drafts].reverse().find((d) => hiddenIds.includes(d.id)); // the last hidden draft
  if (!hidden) return { hiddenIds, hiddenId: null, nextId: null, active: false, ready: false };
  const later = drafts.slice(drafts.indexOf(hidden) + 1);
  const ready = set?.pressDraftId === hidden.id;
  return {
    hiddenIds,
    hiddenId: hidden.id,
    nextId: later.find((d) => !hiddenIds.includes(d.id))?.id ?? null,
    // the choices (or their loading line) only while the topic read for this draft is still to land or has landed; an answered read that holds another
    // press's set (a newer press replaced it) leaves it hidden with no choices, never an endless loading line (r3 Gemini #1)
    active: !later.some((d) => d.state === 'done') && (ready || topicsRead === 'loading'),
    ready,
  };
}

/** The drafts the thread draws: all of them but the press drafts that wait for the owner's choice. */
export function shownDrafts(drafts: ClarifyDraft[], hiddenIds: readonly string[]): ClarifyDraft[] {
  return hiddenIds.length > 0 ? drafts.filter((d) => !hiddenIds.includes(d.id)) : drafts;
}

/** Where the choices are drawn while the owner chooses: the place the hidden press draft would be drawn at (the root when it cannot be placed), or null. */
export function choicesPlace(places: TimedMessage[], drafts: ClarifyDraft[], choose: ChooseState, rootId: string): string | null {
  if (!choose.active || !choose.hiddenId) return null;
  for (const [id, list] of draftsByMessage(places, drafts)) if (list.some((d) => d.id === choose.hiddenId)) return id;
  return rootId;
}
