/**
 * @file compare-positions.ts
 * @description P1337: pure helpers for the compare view — which statements two people both
 * hold a position on, ordered by how far apart those positions are.
 */
import { copyOf } from '@/i18n/copy';
import { t } from '@lingui/core/macro';
import type { PositionType } from '@/app/types';

/** The seven DB enum values (point_positions.position). */
export type PositionKey = PositionType;

/** Most-disagreeing to most-agreeing; the index is the distance scale. */
export const POSITION_ORDER: PositionKey[] = [
  'strongly_disagree',
  'disagree',
  'somewhat_disagree',
  'unsure',
  'somewhat_agree',
  'agree',
  'strongly_agree',
];

/** Third person, the letters' wording (letter-reveal-ordinal.tsx) — the column describes someone. */
export const POSITION_FULL_LABELS: Record<PositionKey, string> = copyOf(() => ({
  strongly_agree: t`Strongly agrees`,
  agree: t`Agrees`,
  somewhat_agree: t`Somewhat agrees`,
  unsure: t`Unsure`,
  somewhat_disagree: t`Somewhat disagrees`,
  disagree: t`Disagrees`,
  strongly_disagree: t`Strongly disagrees`,
}));

/** First person for the viewer's own column — "You strongly agrees" reads wrong. */
export const POSITION_FIRST_PERSON: Record<PositionKey, string> = copyOf(() => ({
  strongly_agree: t`Strongly agree`,
  agree: t`Agree`,
  somewhat_agree: t`Somewhat agree`,
  unsure: t`Unsure`,
  somewhat_disagree: t`Somewhat disagree`,
  disagree: t`Disagree`,
  strongly_disagree: t`Strongly disagree`,
}));

export function positionGap(a: PositionKey, b: PositionKey): number {
  return Math.abs(POSITION_ORDER.indexOf(a) - POSITION_ORDER.indexOf(b));
}

export interface CompareRow {
  pointId: string;
  statement: string;
  mine: PositionKey;
  theirs: PositionKey;
  gap: number;
}

/**
 * Statements BOTH people hold a position on, largest gap first. Ties keep the input order
 * (Array.prototype.sort is stable), so agreements (gap 0) come last but stay present: that is
 * where a false agreement hides.
 */
export function buildCompareRows(
  statements: { id: string; statement: string }[],
  mine: Map<string, PositionKey>,
  theirs: Map<string, PositionKey>,
): CompareRow[] {
  const rows: CompareRow[] = [];
  for (const s of statements) {
    const m = mine.get(s.id);
    const t = theirs.get(s.id);
    if (!m || !t) continue;
    rows.push({ pointId: s.id, statement: s.statement, mine: m, theirs: t, gap: positionGap(m, t) });
  }
  return rows.sort((a, b) => b.gap - a.gap);
}

/** The statement the pair is furthest apart on, or null when they agree on everything. */
export function furthestApart(rows: CompareRow[]): CompareRow | null {
  const first = rows[0];
  return first && first.gap > 0 ? first : null;
}
