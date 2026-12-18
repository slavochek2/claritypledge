import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Avatar3D } from './Avatar3D';
import { NEUTRAL_FRAME, type AvatarFrame } from './expression';
import { createStore } from './expression-store';
import type { CharacterId } from './head3d/characters';
import type { Stage } from './head3d/stage';

const api = vi.hoisted(() => ({ open: vi.fn() }));
vi.mock('./head3d/stage', () => ({ Stage: { open: api.open } }));

interface FakeStage { show: ReturnType<typeof vi.fn>; draw: ReturnType<typeof vi.fn>; resize: ReturnType<typeof vi.fn>; setLight: ReturnType<typeof vi.fn>; close: ReturnType<typeof vi.fn> }

const stages: FakeStage[] = [];
function fakeStage(): FakeStage {
  const s = { show: vi.fn(() => Promise.resolve()), draw: vi.fn(), resize: vi.fn(), setLight: vi.fn(), close: vi.fn() };
  stages.push(s);
  return s;
}

const FRAME: AvatarFrame = { amounts: { jawOpen: 0.5 }, turn: [0, 0, 0, 1] };
const FRAME_2: AvatarFrame = { amounts: { jawOpen: 0.9 }, turn: [0, 0, 0, 1] };

beforeEach(() => {
  stages.length = 0;
  api.open.mockReset();
  api.open.mockImplementation(() => Promise.resolve(fakeStage() as unknown as Stage));
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} unobserve() {} });
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

function mount(over: { character?: CharacterId; live?: boolean } = {}) {
  const store = createStore(NEUTRAL_FRAME);
  const props = { store, character: over.character ?? 'bear', live: over.live ?? true, light: false };
  const view = render(<Avatar3D {...props} />);
  const again = (next: Partial<typeof props>) => view.rerender(<Avatar3D {...props} {...next} />);
  return { store, view, again };
}

const ready = () => waitFor(() => expect(screen.queryByTestId('avatar-skeleton')).toBeNull());
const canvases = (c: ParentNode = document) => c.querySelectorAll('canvas').length;

describe('Avatar3D opening', () => {
  it('has one canvas after load and shows the skeleton until the character is ready', async () => {
    const { view } = mount();
    expect(screen.getByTestId('avatar-skeleton')).toBeTruthy();
    await ready();
    expect(canvases(view.container)).toBe(1);
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('changing the character 20 times opens one stage and leaves one canvas', async () => {
    const { view, again } = mount();
    await ready();
    const order: CharacterId[] = ['bear', 'cat', 'dragon', 'raccoon', 'boy', 'human'];
    for (let i = 1; i <= 20; i++) again({ character: order[i % order.length]! });
    await ready();
    expect(api.open).toHaveBeenCalledTimes(1);
    expect(canvases(view.container)).toBe(1);
    expect(stages[0]!.show).toHaveBeenCalledTimes(21);
    expect(stages[0]!.show).toHaveBeenLastCalledWith(order[20 % order.length]);
    expect(stages[0]!.close).not.toHaveBeenCalled();
  });

  it('a show() finishing after a newer character was chosen does not mark the old one ready', async () => {
    const pending: (() => void)[] = [];
    api.open.mockImplementation(() => {
      const s = fakeStage();
      s.show.mockImplementation(() => new Promise<void>((resolve) => { pending.push(resolve); }));
      return Promise.resolve(s as unknown as Stage);
    });
    const { again } = mount({ character: 'bear' });
    await waitFor(() => expect(pending).toHaveLength(1));
    again({ character: 'cat' });
    await waitFor(() => expect(pending).toHaveLength(2));
    const drawn = stages[0]!.draw.mock.calls.length;
    await act(async () => { pending[0]!(); });
    expect(screen.getByTestId('avatar-skeleton')).toBeTruthy();
    expect(stages[0]!.draw.mock.calls.length).toBe(drawn);
    await act(async () => { pending[1]!(); });
    await ready();
    expect(stages[0]!.draw.mock.calls.length).toBeGreaterThan(drawn);
  });
});

describe('Avatar3D drawing', () => {
  it('draws store frames while live', async () => {
    const { store } = mount({ live: true });
    await ready();
    act(() => store.set(FRAME));
    expect(stages[0]!.draw).toHaveBeenLastCalledWith(FRAME);
    act(() => store.set(FRAME_2));
    expect(stages[0]!.draw).toHaveBeenLastCalledWith(FRAME_2);
  });

  it('draws the neutral frame when not live, whatever the store holds', async () => {
    const { store, again } = mount({ live: true });
    await ready();
    act(() => store.set(FRAME));
    again({ live: false });
    expect(stages[0]!.draw.mock.lastCall![0]).toBe(NEUTRAL_FRAME);
    act(() => store.set(FRAME_2));
    expect(stages[0]!.draw.mock.lastCall![0]).toBe(NEUTRAL_FRAME);
  });
});

describe('Avatar3D failures', () => {
  it('open rejecting shows the did-not-load text, the detail and Try again; Try again opens a new stage', async () => {
    api.open.mockRejectedValueOnce(new Error('library offline'));
    const { view } = mount();
    expect(await screen.findByText(/didn't load/)).toBeTruthy();
    expect(screen.getByText('library offline')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await ready();
    expect(api.open).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole('alert')).toBeNull();
    expect(canvases(view.container)).toBe(1);
  });

  it('show rejecting does the same, and Try again closes the old stage and opens a new one', async () => {
    api.open.mockImplementationOnce(() => {
      const s = fakeStage();
      s.show.mockRejectedValueOnce(new Error('model missing'));
      return Promise.resolve(s as unknown as Stage);
    });
    mount();
    expect(await screen.findByText(/didn't load/)).toBeTruthy();
    expect(screen.getByText('model missing')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await ready();
    expect(api.open).toHaveBeenCalledTimes(2);
    expect(stages[0]!.close).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('a lost WebGL context shows the stopped text', async () => {
    const { view } = mount();
    await ready();
    fireEvent(view.container.querySelector('canvas')!, new Event('webglcontextlost'));
    expect(screen.getByRole('alert').textContent).toMatch(/stopped/);
    expect(screen.getByRole('button', { name: 'Try again' })).toBeTruthy();
  });

  it('choosing another character after the picture was lost opens a new stage instead of showing a dead one', async () => {
    const { view, again } = mount({ character: 'bear' });
    await ready();
    fireEvent(view.container.querySelector('canvas')!, new Event('webglcontextlost'));
    again({ character: 'cat' });
    await ready();
    expect(api.open).toHaveBeenCalledTimes(2);
    expect(stages[0]!.close).toHaveBeenCalledTimes(1);
    expect(stages[1]!.show).toHaveBeenLastCalledWith('cat');
    expect(screen.queryByRole('alert')).toBeNull();
    expect(canvases(view.container)).toBe(1);
  });

  it('a draw that throws inside a store update shows the failure and does not throw out of store.set', async () => {
    const { store } = mount();
    await ready();
    stages[0]!.draw.mockImplementation(() => { throw new Error('gl exploded'); });
    expect(() => act(() => store.set(FRAME))).not.toThrow();
    expect(screen.getByRole('alert').textContent).toMatch(/stopped/);
    expect(screen.getByText('gl exploded')).toBeTruthy();
    stages[0]!.draw.mockClear();
    act(() => store.set(FRAME_2));
    expect(stages[0]!.draw).not.toHaveBeenCalled();
  });
});

describe('Avatar3D unmounting', () => {
  it('closes the stage and removes the canvas', async () => {
    const { view } = mount();
    await ready();
    const canvas = view.container.querySelector('canvas')!;
    view.unmount();
    expect(stages[0]!.close).toHaveBeenCalledTimes(1);
    expect(canvas.parentNode).toBeNull();
    expect(canvases()).toBe(0);
  });

  it('unmounting before the stage opens leaves no stage behind', async () => {
    let finish: (s: Stage | null) => void = () => {};
    api.open.mockImplementation((_canvas: HTMLCanvasElement, cancelled: () => boolean) => new Promise((resolve) => { finish = (s) => resolve(cancelled() ? null : s); }));
    const { view } = mount();
    view.unmount();
    await act(async () => { finish(fakeStage() as unknown as Stage); });
    expect(stages[0]!.show).not.toHaveBeenCalled();
  });
});

describe('Avatar3D presence', () => {
  const box = (view: { container: HTMLElement }) => view.container.querySelector<HTMLElement>('[role="img"]')!;

  it('fades the picture with the frame presence and is fully clear at 0', async () => {
    const { store, view } = mount();
    await ready();
    act(() => store.set({ ...FRAME, presence: 0.4 }));
    expect(box(view).style.opacity).toBe('0.4');
    act(() => store.set({ ...FRAME, presence: 0 }));
    expect(box(view).style.opacity).toBe('0');
  });

  it('a frame without presence is fully shown, as before', async () => {
    const { store, view } = mount();
    await ready();
    act(() => store.set({ ...FRAME, presence: 0 }));
    act(() => store.set(FRAME));
    expect(box(view).style.opacity).toBe('1');
  });

  it('hands place and presence on to the stage untouched', async () => {
    const { store } = mount();
    await ready();
    const frame = { ...FRAME, presence: 0.5, place: { x: 0.1, y: 0, scale: 1.2 } };
    act(() => store.set(frame));
    expect(stages[0]!.draw).toHaveBeenLastCalledWith(frame);
  });
});
