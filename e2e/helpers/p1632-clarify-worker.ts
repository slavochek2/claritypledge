/**
 * @file p1632-clarify-worker.ts
 * @description P1632 browser tests: stands in for the deployed clarify-draft edge function. It runs the REAL handler (handler.ts) in the
 * test process, with the service-role client and the REAL deterministic stub (clarify-stub.ts, the canvas extraction stub), so the model is never
 * called and no stub token is needed. Only the transport differs from TEST's deployed function.
 */
import type { Page, Route } from '@playwright/test';
import { handleClarifyDraft, type ClarifyDeps } from '../../supabase/functions/clarify-draft/handler';
import { clarifyStub } from '../../supabase/functions/clarify-draft/clarify-model';
import { stubCaller } from '../../supabase/functions/_shared/canvas-model';
import { callerHasCurrentTerms } from '../../supabase/functions/_shared/terms-gate';
import { supabaseAdmin } from './supabase-admin';

const CORS = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': 'POST, OPTIONS' };

export interface WorkerControl { enabled: boolean; calls: Array<Record<string, unknown>> }

export async function installClarifyWorker(page: Page, control: WorkerControl): Promise<void> {
  const admin = supabaseAdmin;
  const extract = stubCaller();
  const deps: ClarifyDeps = {
    cors: CORS as never,
    envReady: true,
    enabled: true,
    authUser: async (token) => { const { data, error } = await admin.auth.getUser(token); return error || !data.user ? null : data.user.id; },
    hasTerms: (u) => callerHasCurrentTerms(admin as never, u),
    loadDraft: async (id) => ((await admin.from('clarify_drafts').select('owner_id').eq('id', id).maybeSingle()).data as { owner_id: string } | null) ?? null,
    loadTopicSet: async (id) => ((await admin.from('clarify_topic_sets').select('owner_id').eq('id', id).maybeSingle()).data as { owner_id: string } | null) ?? null,
    rpc: async (name, args) => (await admin.rpc(name, args)) as never,
    callModel: clarifyStub(),
    extract: (request, signal) => (extract as never as (a: unknown) => Promise<{ response: unknown; status: number }>)({ kind: 'extract', request, signal }),
  };
  await page.route('**/functions/v1/clarify-draft', async (route: Route) => {
    const req = route.request();
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS });
    const buf = req.postDataBuffer();
    // Playwright's request headers can omit content-length; the handler requires it for an upload
    const headers = { ...req.headers(), 'content-length': String(buf?.length ?? 0) };
    const isJson = (headers['content-type'] ?? '').includes('json');
    const parsed = isJson && buf ? JSON.parse(buf.toString('utf8')) : { multipart: true };
    control.calls.push(parsed);
    if (!control.enabled && parsed.availability) {
      return route.fulfill({ status: 200, contentType: 'application/json', headers: CORS, body: JSON.stringify({ enabled: false }) });
    }
    const request = new Request('http://local/functions/v1/clarify-draft', { method: 'POST', headers, body: buf ?? undefined });
    const res = await handleClarifyDraft(request, { ...deps, enabled: control.enabled });
    const body = await res.text();
    await route.fulfill({ status: res.status, contentType: res.headers.get('content-type') ?? 'application/json', headers: CORS, body });
  });
}
