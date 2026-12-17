// P1873: types for the invented view fixture (fake-view.mjs), so tests import it without ts-expect-error.
export declare function fakeView(canSend?: boolean, n?: number, long?: boolean): {
  ok: true
  version: number
  capabilities: { send: boolean }
  campaigns: Array<Record<string, unknown> & { leads: Array<Record<string, unknown>>; meta: Record<string, unknown> }>
}
