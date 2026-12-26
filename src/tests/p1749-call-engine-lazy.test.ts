/**
 * P1749: the call engine ('livekit-client') loads when a call joins, never with the app shell.
 *
 * 1. Static guard: the shell reaches calls only through use-call.ts, so use-call.ts, call-loader.ts and call-config.ts must take nothing
 *    but TYPES from the engine and must not statically import the modules that need engine values. One such import
 *    puts the engine (~585 kB) back into the entry chunk, and in production that pushed the entry over Workbox's 2 MiB
 *    precache limit, so the P1369 shell guard failed the deploy.
 * 2. A failed engine download ends the join as `failed` before the microphone opens, and after one failure on the page
 *    no further (metered) pass is asked for until the engine loads.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve, sep } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';

vi.mock('@/lib/calls/call-runtime', () => {
  throw new Error('Failed to fetch dynamically imported module');
});

import { useCall } from '@/lib/calls/use-call';

const read = (rel: string) => readFileSync(resolve(__dirname, '..', rel), 'utf8');

/** Every static `import ... from '<spec>'` / `export ... from '<spec>'` that is not type-only, either quote style. */
function valueImports(src: string): string[] {
  const out: string[] = [];
  for (const m of src.matchAll(/^\s*(import|export)(?!\s+type\s)\s*([^;]*?)\s*from\s*['"]([^'"]+)['"]/gms)) out.push(m[3] ?? '');
  for (const m of src.matchAll(/^\s*import\s*['"]([^'"]+)['"]/gm)) out.push(m[1] ?? '');
  return out;
}

/** The engine module a specifier names, by its last path segment, whatever the prefix ('./', '@/lib/calls/', '../'). */
// P1799: call-camera-size.ts value-imports the engine and is reached only through call-mic and call-runtime.
// P1780: call-share.ts value-imports the engine and is reached only through call-runtime, call-session and call-join.
// P1908: call-move.ts value-imports the engine and is reached only through call-runtime.
const ENGINE_MODULES = ['call-camera-size', 'call-engine', 'call-join', 'call-mic', 'call-move', 'call-session', 'call-runtime', 'call-share'];
function engineBound(spec: string): boolean {
  if (spec === 'livekit-client' || spec.startsWith('livekit-client/')) return true;
  const last = spec.split('/').pop() ?? '';
  return (spec.startsWith('.') || spec.startsWith('@/')) && ENGINE_MODULES.includes(last.replace(/\.ts$/, ''));
}

/** Every source file outside the engine itself and the tests. */
function shellCandidates(dir = resolve(__dirname, '..')): string[] {
  const out: string[] = [];
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) {
      if (e.name !== 'tests' && e.name !== 'node_modules') out.push(...shellCandidates(p));
    } else if (/\.(ts|tsx)$/.test(e.name) && !/\.test\.tsx?$/.test(e.name)) {
      const base = e.name.replace(/\.tsx?$/, '');
      if (!(p.split(sep).join('/').endsWith(`lib/calls/${e.name}`) && ENGINE_MODULES.includes(base))) out.push(p);
    }
  }
  return out;
}

describe('P1749: the engine stays out of the app shell', () => {
  it('no source file outside the engine modules value-imports the engine or an engine module', () => {
    const files = shellCandidates();
    expect(files.some((f) => f.endsWith('use-call.ts'))).toBe(true); // the scan reaches the shell's door
    const bad = files.flatMap((f) => valueImports(readFileSync(f, 'utf8')).filter(engineBound).map((spec) => `${f}: ${spec}`));
    expect(bad).toEqual([]);
  });

  it('the matcher catches a value import (control)', () => {
    expect(valueImports("import { Room } from 'livekit-client';\nimport type { X } from './call-engine';")).toEqual(['livekit-client']);
    expect(valueImports('export * from "./call-join";')).toEqual(['./call-join']);
    expect(valueImports("import{Room}from'livekit-client';")).toEqual(['livekit-client']);
    expect(['@/lib/calls/call-session', '../lib/calls/call-engine', 'livekit-client'].every(engineBound)).toBe(true);
    expect(['./call-config', '@/lib/calls/call-loader', './call-pass'].some(engineBound)).toBe(false);
  });

  it('use-call.ts reaches the engine only through call-loader, which imports call-runtime dynamically', () => {
    expect(valueImports(read('lib/calls/use-call.ts'))).toContain('./call-loader');
    expect(read('lib/calls/call-loader.ts')).toMatch(/import\('\.\/call-runtime'\)/);
  });
});

describe('P1749: a failed engine download', () => {
  const PASS = { ok: true, pass: { token: 'tkn', url: 'wss://engine.example' } };

  it('ends the join as failed without opening the microphone; after that, a join spends no pass while it still fails', async () => {
    const requestPass = vi.fn().mockResolvedValue(PASS);
    const acquireMic = vi.fn();
    const { result } = renderHook(() => useCall({ signedIn: true, requestPass, acquireMic }));
    await act(async () => {
      await result.current.join('conv-1');
    });
    expect(acquireMic).not.toHaveBeenCalled();
    expect(result.current.status).toBe('failed');
    expect(result.current.failure).toBe('failed');

    // The first failure on this page is now known: the next join asks for no (metered) pass until the engine loads.
    requestPass.mockClear();
    await act(async () => {
      await result.current.join('conv-1');
    });
    expect(requestPass).not.toHaveBeenCalled();
    expect(acquireMic).not.toHaveBeenCalled();
    expect(result.current.failure).toBe('failed');
  });
});
