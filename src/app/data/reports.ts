/**
 * @file reports.ts
 * @description P1763: the typed client for the `submit_report` database function. The server checks that
 * the reporter may see the item, counts the attempt against the daily cap, and copies the text; the
 * browser sends only the kind, the id, a reason and an optional note.
 */
import { clearListReturnCache } from '@/lib/list-return-cache';
import { supabase } from '@/lib/supabase';
import { pathSegment, profilePath } from '@/lib/profile-path';

export type ReportKind = 'profile' | 'story' | 'point' | 'chat_message' | 'letter';

export type ReportCode = 'sent' | 'not_available' | 'daily_limit';

export interface ReportResult {
  ok: boolean;
  reference: string | null;
  code: ReportCode;
}

export interface SubmitReportInput {
  kind: ReportKind;
  itemId: string;
  reason: string;
  note?: string;
}

/** Sends one report. A refusal (`not_available`, `daily_limit`) is a returned result, not an error; a failed
 *  request throws. */
export async function submitReport({ kind, itemId, reason, note }: SubmitReportInput): Promise<ReportResult> {
  const trimmed = note?.trim();
  const { data, error } = await supabase.rpc('submit_report', {
    p_kind: kind,
    p_item_id: itemId,
    p_reason: reason,
    p_note: trimmed ? trimmed : null,
  });
  if (error) throw new Error(`report failed: ${error.message}`);
  const row = (Array.isArray(data) ? data[0] : data) as Partial<ReportResult> | null;
  if (!row || typeof row.ok !== 'boolean' || !row.code) throw new Error('report failed: unreadable reply');
  return { ok: row.ok, reference: row.reference ?? null, code: row.code };
}

/** Report is offered to a signed-in viewer on someone else's item; never signed out, never on one's own, and
 *  not when the author is not known. */
export function canReport(viewerId: string | null | undefined, authorId: string | null | undefined): boolean {
  return !!viewerId && !!authorId && viewerId !== authorId;
}

export type ReportStatus = 'open' | 'no_action' | 'restricted' | 'removed' | 'already_gone';
export type ReportDecision = 'no_action' | 'restricted' | 'removed' | 'open';

/** One row of `my_reports()`: nothing else is returned to the reporter. */
export interface MyReport {
  reference: string;
  reason: string;
  createdAt: string;
  status: ReportStatus;
}

/** The reporter's own list. Throws on any failure. */
export async function getMyReports(): Promise<MyReport[]> {
  const { data, error } = await supabase.rpc('my_reports');
  if (error) throw new Error(`my_reports failed: ${error.code ?? 'error'}`);
  if (!Array.isArray(data)) throw new Error('my_reports failed: unreadable reply');
  const rows = data as { reference: string; reason: string; created_at: string; status: ReportStatus }[];
  return rows.map((r) => ({ reference: r.reference, reason: r.reason, createdAt: r.created_at, status: r.status }));
}

/** One row of `admin_list_reports()` (founder only). */
export interface AdminReport {
  id: string;
  reference: string;
  kind: string;
  itemId: string | null;
  /** False when nobody owns the item, so there is nobody to restrict. */
  hasPerson: boolean;
  reason: string;
  note: string | null;
  copy: string | null;
  copyCut: boolean;
  status: ReportStatus;
  createdAt: string;
}

/** Returns the list, or null on ANY error (not an admin, signed out, network). Codes only are logged. */
export async function getAdminReports(): Promise<AdminReport[] | null> {
  const { data, error } = await supabase.rpc('admin_list_reports');
  if (error || !Array.isArray(data)) {
    if (error) console.warn('admin_list_reports failed', error.code);
    return null;
  }
  return (data as Record<string, unknown>[]).map((r) => ({
    id: r.id as string,
    reference: r.reference as string,
    kind: r.kind as string,
    itemId: (r.item_id as string | null) ?? null,
    hasPerson: r.reported_id != null,
    reason: r.reason as string,
    note: (r.note as string | null) ?? null,
    copy: (r.copy as string | null) ?? null,
    copyCut: !!r.copy_cut,
    status: r.status as ReportStatus,
    createdAt: r.created_at as string,
  }));
}

/** Sets a decision (or reopens with 'open'). Returns true when saved. */
export async function decideReport(id: string, status: ReportDecision): Promise<boolean> {
  const { error } = await supabase.rpc('admin_decide_report', { p_id: id, p_status: status });
  clearListReturnCache(); // also on an error: the write may have landed, and Back must not show the old words
  if (error) console.warn('admin_decide_report failed', error.code);
  return !error;
}

/** Something removed or restricted now. Outlives its report, so it can still be undone. */
export interface InForce {
  kind: string;
  id: string;
  since: string;
}

/** Everything in force, or null on ANY error. */
export async function getInForce(): Promise<InForce[] | null> {
  const [removed, restricted] = await Promise.all([
    supabase.rpc('admin_list_removed'),
    supabase.rpc('admin_list_restricted'),
  ]);
  if (removed.error || restricted.error || !Array.isArray(removed.data) || !Array.isArray(restricted.data)) return null;
  return [
    ...(removed.data as { kind: string; item_id: string; removed_at: string }[])
      .map((r) => ({ kind: r.kind, id: r.item_id, since: r.removed_at })),
    ...(restricted.data as { profile_id: string; restricted_at: string }[])
      .map((r) => ({ kind: 'restricted', id: r.profile_id, since: r.restricted_at })),
  ].sort((a, b) => b.since.localeCompare(a.since));
}

/** Undoes one. The server refuses while a decided report still asks for it. Returns true when saved. */
export async function undoInForce(item: InForce): Promise<boolean> {
  const { error } = item.kind === 'restricted'
    ? await supabase.rpc('admin_unrestrict_person', { p_profile_id: item.id })
    : await supabase.rpc('admin_restore_item', { p_kind: item.kind, p_item_id: item.id });
  clearListReturnCache();
  if (error) console.warn('undo failed', error.code);
  return !error;
}

/** Days left of the 7-day promise: 0 to 7, and 0 when the date cannot be read. */
export function daysLeftOf(createdAt: string, now: number = Date.now()): number {
  const days = Math.floor((now - Date.parse(createdAt)) / 86_400_000);
  return Number.isFinite(days) ? Math.min(7, Math.max(0, 7 - days)) : 0;
}

/** Oldest open first; decided ones after, oldest first. */
export function sortAdminReports(rows: AdminReport[]): AdminReport[] {
  return [...rows].sort((a, b) => {
    const ao = a.status === 'open' ? 0 : 1;
    const bo = b.status === 'open' ? 0 : 1;
    return ao - bo || Date.parse(a.createdAt) - Date.parse(b.createdAt) || a.id.localeCompare(b.id);
  });
}

/** An in-app route for the item, only where one exists (profile, story, point). */
export function itemPathOf(kind: string, itemId: string | null): string | null {
  if (!itemId) return null;
  if (kind === 'profile') return profilePath(itemId);
  if (kind === 'story') return `/story/${pathSegment(itemId)}`;
  if (kind === 'point') return `/point/${pathSegment(itemId)}`;
  return null;
}
