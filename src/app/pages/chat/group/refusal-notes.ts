/**
 * @file refusal-notes.ts
 * @description P1800: turns the server's refused list into the one line shown to the adder only.
 */
import type { Refused } from '@/app/data/group-service';
import { cantBeAddedLine } from './group-copy';
import type { Chosen } from './GroupPicker';

export function refusalNotes(refused: Refused[], chosen: Chosen[]): Array<{ key: string; text: string }> {
  if (refused.length === 0) return [];
  const names = refused.map((r) => chosen.find((c) => c.id === r.id)?.name ?? 'Someone');
  return [{ key: 'refused', text: cantBeAddedLine(names) }];
}
