/**
 * P1749: the call engine ('livekit-client') loads when a call joins, never with the app shell.
 *
 * 1. Static guard: the shell reaches calls only through use-call.ts, so use-call.ts, call-loader.ts and call-config.ts must take nothing
 *    but TYPES from the engine and must not statically import the modules that need engine values. One such import
 *    puts the engine (~585 kB) back into the entry chunk, and in production that pushed the entry over Workbox's 2 MiB
 *    precache limit, so the P1369 shell guard failed the deploy.
 * 2. A failed engine download ends the join as `failed` before the microphone is ever opened.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';

vi.mock('@/lib/calls/call-runtime', () => {
  throw new Error('Failed to fetch dynamically imported module');
});

import { useCall } from '@/lib/calls/use-call';

const read = (rel: string) => readFileSync(resolve(__dirname, '..', rel), 'utf8');

/** Every static `import ... from '<spec>'` / `export ... from '<spec>'` that is not type-only. */
function valueImports(src: string): string[] {
  const out: string[] = [];
  for (const m of src.matchAll(/^\s*(import|export)\s+(?!type\s)([^;]*?)\s+from\s+'([^']+)'/gms)) out.push(m[3] ?? '');
  for (const m of src.matchAll(/^\s*import\s+'([^']+)'/gm)) out.push(m[1] ?? '');
  return out;
}

const ENGINE_BOUND = ['livekit-client', './call-engine', './call-join', './call-mic', './call-session', './call-runtime'];

describe('P1749: the engine stays out of the app shell', () => {
  it.each(['lib/calls/use-call.ts', 'lib/calls/call-config.ts', 'lib/calls/call-loader.ts'])('%s has no value import of the engine or an engine-bound module', (file) => {
    const bad = valueImports(read(file)).filter((spec) => ENGINE_BOUND.includes(spec));
    expect(bad).toEqual([]);
  });

  it('the matcher catches a value import (control)', () => {
    expect(valueImports("import { Room } from 'livekit-client';\nimport type { X } from './call-engine';")).toEqual(['livekit-client']);
    expect(valueImports("export * from './call-join';")).toEqual(['./call-join']);
  });

  it('use-call.ts reaches the engine only through call-loader, which imports call-runtime dynamically', () => {
    expect(valueImports(read('lib/calls/use-call.ts'))).toContain('./call-loader');
    expect(read('lib/calls/call-loader.ts')).toMatch(/import\('\.\/call-runtime'\)/);
  });
});

describe('P1749: a failed engine download', () => {
  it('ends the join as failed and never opens the microphone', async () => {
    const requestPass = vi.fn().mockResolvedValue({ ok: true, pass: { token: 'tkn', url: 'wss://engine.example' } });
    const acquireMic = vi.fn();
    const { result } = renderHook(() => useCall({ signedIn: true, requestPass, acquireMic }));
    await act(async () => {
      await result.current.join('conv-1');
    });
    expect(requestPass).toHaveBeenCalledTimes(1);
    expect(acquireMic).not.toHaveBeenCalled();
    expect(result.current.status).toBe('failed');
    expect(result.current.failure).toBe('failed');
  });
});
