import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { FaceAvatarPrototype } from './FaceAvatarPrototype';
import { NEUTRAL_FRAME } from './expression';
import { createStore } from './expression-store';
import { createCtx } from './face-loop';
import type { Phase } from './use-face-avatar';
import type { ResultsState } from './use-movement-test';

const mockHook = vi.hoisted(() => ({ current: null as unknown }));
vi.mock('./use-face-avatar', () => ({ useFaceAvatar: () => mockHook.current }));
// Stands in for the 28-row test: writes one result and says how many are there.
vi.mock('./MovementTest', () => ({
  MovementTest: ({ kept: [results, setResults], onClose }: { kept: ResultsState; onClose: () => void }) => (
    <div>
      <p>{Object.keys(results).length} results</p>
      <button type="button" onClick={() => setResults({ smile: {} } as unknown as ResultsState[0])}>Do one</button>
      <button type="button" onClick={onClose}>Close</button>
    </div>
  ),
}));

afterEach(cleanup);

const state = (phase: Phase) => ({
  videoRef: { current: null }, store: createStore(NEUTRAL_FRAME), ctxRef: { current: createCtx() }, phase,
  error: { kind: 'library', detail: '' }, stats: { readings: 0, frames: 0, ms: 0, slow: false, camera: 0 },
  noFace: false, amplify: 'off', light: false,
  calibration: { calib: 'none', count: 3, hasBaseline: false, start: vi.fn(), reset: vi.fn(), clear: vi.fn(), cancel: vi.fn(), cancelAndClearStatus: vi.fn() },
  start: vi.fn(), stop: vi.fn(), setAmplifyLevel: vi.fn(), setLightMode: vi.fn(), setSetupKept: vi.fn(),
});

it("the movement test's results survive Close and a camera that went off", () => {
  mockHook.current = state('running');
  const { rerender } = render(<FaceAvatarPrototype />);
  const open = () => fireEvent.click(screen.getByRole('button', { name: 'Movement test' }));
  open();
  fireEvent.click(screen.getByRole('button', { name: 'Do one' }));
  fireEvent.click(screen.getByRole('button', { name: 'Close' }));
  open();
  expect(screen.getByText('1 results')).toBeTruthy();

  mockHook.current = state('error');
  rerender(<FaceAvatarPrototype />);
  expect(screen.queryByText('1 results')).toBeNull();
  mockHook.current = state('running');
  rerender(<FaceAvatarPrototype />);
  open();
  expect(screen.getByText('1 results')).toBeTruthy();
});
