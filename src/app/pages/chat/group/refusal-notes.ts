/**
 * @file refusal-notes.ts
 * @description P1800: turns the server's refused list into the one line shown to the adder only.
 */
import { t } from '@lingui/core/macro';
import type { Refused } from '@/app/data/group-service';
import { cantBeAddedLine, GROUP_COPY } from './group-copy';
import type { Chosen } from './GroupPicker';

export function refusalNotes(refused: Refused[], chosen: Chosen[]): Array<{ key: string; text: string }> {
  if (refused.length === 0) return [];
  const names = refused.map((r) => chosen.find((c) => c.id === r.id)?.name ?? t`Someone`);
  return [{ key: 'refused', text: cantBeAddedLine(names) }];
}

/** The daily-limit line (when anyone was held back by it) followed by the names refused for any other reason. */
export function groupRefusalNotes(refused: Refused[], chosen: Chosen[]): Array<{ key: string; text: string }> {
  const limited = refused.some((r) => r.reason === 'too_many');
  return [...(limited ? [{ key: 'limit', text: GROUP_COPY.limit }] : []), ...refusalNotes(refused.filter((r) => r.reason !== 'too_many'), chosen)];
}
