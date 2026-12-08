/**
 * @file floating-window-model.ts
 * @description P1796: who the floating call window shows. Agent decision under the founder's delegation (2026-12-08):
 * never this person; in a call of three or more, the other person who spoke most recently; before anyone has spoken, the
 * person who joined earliest; when the shown person leaves, the next most recent speaker, else the earliest joined.
 */
import type { CallTile } from '@/lib/calls/call-config';

/** What the window remembers between renders: when each person last spoke, and the order people were first seen in. */
export interface SpeakerMemory {
  lastSpoke: ReadonlyMap<string, number>;
  firstSeen: ReadonlyMap<string, number>;
}

export const EMPTY_SPEAKER_MEMORY: SpeakerMemory = { lastSpoke: new Map(), firstSeen: new Map() };

let seenCounter = 0;

/** Folds the current tiles into the memory; returns the same object when nothing changed. */
export function rememberSpeakers(memory: SpeakerMemory, tiles: readonly CallTile[], now: number): SpeakerMemory {
  let lastSpoke: Map<string, number> | null = null;
  let firstSeen: Map<string, number> | null = null;
  for (const t of tiles) {
    if (t.isLocal) continue;
    if (!memory.firstSeen.has(t.identity) && !firstSeen?.has(t.identity)) {
      firstSeen ??= new Map(memory.firstSeen);
      firstSeen.set(t.identity, ++seenCounter);
    }
    if (t.isSpeaking) {
      lastSpoke ??= new Map(memory.lastSpoke);
      lastSpoke.set(t.identity, now);
    }
  }
  if (!lastSpoke && !firstSeen) return memory;
  return { lastSpoke: lastSpoke ?? memory.lastSpoke, firstSeen: firstSeen ?? memory.firstSeen };
}

/** The other person to show, or null when nobody else is in the call ("Waiting for others to join"). */
export function pickShownTile(tiles: readonly CallTile[], memory: SpeakerMemory): CallTile | null {
  const others = tiles.filter((t) => !t.isLocal);
  if (others.length === 0) return null;
  const speakingNow = others.find((t) => t.isSpeaking);
  if (speakingNow) return speakingNow;
  let best: CallTile | null = null;
  let bestAt = -Infinity;
  for (const t of others) {
    const at = memory.lastSpoke.get(t.identity);
    if (at !== undefined && at > bestAt) {
      best = t;
      bestAt = at;
    }
  }
  if (best) return best;
  const order = (t: CallTile) => memory.firstSeen.get(t.identity) ?? Number.MAX_SAFE_INTEGER;
  return others.reduce((a, b) => (order(b) < order(a) ? b : a));
}
