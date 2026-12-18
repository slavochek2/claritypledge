import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FaceAvatarControls } from './FaceAvatarControls';
import { NEUTRAL_FRAME } from './expression';
import { createStore } from './expression-store';
import type { Calib } from './face-loop';
import type { FaceAvatarState } from './use-face-avatar';

afterEach(cleanup);

interface Overrides {
  noFace?: boolean;
  amplify?: FaceAvatarState['amplify'];
  light?: boolean;
  slow?: boolean;
  calib?: Calib;
  count?: number;
  hasBaseline?: boolean;
}

function makeFa(o: Overrides = {}): FaceAvatarState {
  return {
    videoRef: { current: null },
    store: createStore(NEUTRAL_FRAME),
    phase: 'running',
    error: { kind: 'library', detail: '' },
    stats: { readings: 27, frames: 60, ms: 18, slow: o.slow ?? false, camera: 30 },
    noFace: o.noFace ?? false,
    amplify: o.amplify ?? 'off',
    light: o.light ?? false,
    calibration: {
      calib: o.calib ?? 'none', count: o.count ?? 3, hasBaseline: o.hasBaseline ?? false,
      start: vi.fn(), reset: vi.fn(), clear: vi.fn(), cancel: vi.fn(), cancelAndClearStatus: vi.fn(),
    },
    start: vi.fn(), stop: vi.fn(), setAmplifyLevel: vi.fn(), setLightMode: vi.fn(),
  } as unknown as FaceAvatarState;
}

function renderControls(o: Overrides = {}, avatar: 'face' | 'fox' | 'blob' = 'face', can3D = true) {
  const fa = makeFa(o);
  const onAvatar = vi.fn();
  const onPreview = vi.fn();
  const onInspect = vi.fn();
  const onPanel = vi.fn();
  render(
    <FaceAvatarControls
      fa={fa} avatar={avatar} can3D={can3D} onAvatar={onAvatar} preview={false} onPreview={onPreview}
      inspect={false} onInspect={onInspect} onPanel={onPanel}
    />,
  );
  return { fa, onAvatar, onPreview, onInspect, onPanel };
}

describe('no-face message', () => {
  it('is shown when no face is seen', () => {
    renderControls({ noFace: true });
    expect(screen.getByText("Can't see your face. Move into the light.")).toBeTruthy();
  });
  it('is hidden otherwise', () => {
    renderControls();
    expect(screen.queryByText("Can't see your face. Move into the light.")).toBeNull();
  });
});

describe('avatar list', () => {
  const group = () => within(screen.getByRole('group', { name: 'Avatar' }));

  it('lists the 6 characters and the 3 drawings when 3D works', () => {
    renderControls({}, 'face', true);
    const names = group().getAllByRole('button').map((b) => b.textContent);
    expect(names).toHaveLength(9);
    for (const n of ['Bear', 'Cat', 'Dragon', 'Raccoon', 'Puppet', 'Human', 'Face', 'Fox', 'Blob']) expect(names).toContain(n);
    expect(screen.queryByText(/can't draw 3D/)).toBeNull();
  });

  it('lists only Face, Fox and Blob without 3D, and says why', () => {
    renderControls({}, 'face', false);
    expect(group().getAllByRole('button').map((b) => b.textContent)).toEqual(['Face', 'Fox', 'Blob']);
    expect(screen.getByText("This browser can't draw 3D, so only the flat drawings are shown.")).toBeTruthy();
  });

  it('picking a character reports its id', () => {
    const { onAvatar } = renderControls();
    fireEvent.click(screen.getByRole('button', { name: 'Dragon' }));
    expect(onAvatar).toHaveBeenCalledWith('dragon');
  });
});

describe('selected state', () => {
  it('marks the selected avatar with aria-pressed', () => {
    renderControls({}, 'fox');
    expect(screen.getByRole('button', { name: 'Fox' }).getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByRole('button', { name: 'Face' }).getAttribute('aria-pressed')).toBe('false');
    expect(screen.getByRole('button', { name: 'Blob' }).getAttribute('aria-pressed')).toBe('false');
  });
  it('marks the selected amplify level with aria-pressed', () => {
    renderControls({ amplify: 'strong' });
    expect(screen.getByRole('button', { name: 'Strong' }).getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByRole('button', { name: 'Off' }).getAttribute('aria-pressed')).toBe('false');
    expect(screen.getByRole('button', { name: 'Medium' }).getAttribute('aria-pressed')).toBe('false');
  });
  it('picking an avatar and a level calls the handlers', () => {
    const { fa, onAvatar } = renderControls();
    fireEvent.click(screen.getByRole('button', { name: 'Blob' }));
    fireEvent.click(screen.getByRole('button', { name: 'Medium' }));
    expect(onAvatar).toHaveBeenCalledWith('blob');
    expect(fa.setAmplifyLevel).toHaveBeenCalledWith('medium');
  });
});

describe('calibration status', () => {
  it('shows the countdown', () => {
    renderControls({ calib: 'count', count: 2 });
    expect(screen.getByText('Relax your face… 2')).toBeTruthy();
  });
  it('shows the collecting text and disables Calibrate', () => {
    renderControls({ calib: 'collecting' });
    expect(screen.getByText('Relax your face…')).toBeTruthy();
    expect((screen.getByRole('button', { name: 'Calibrate resting face' }) as HTMLButtonElement).disabled).toBe(true);
  });
  it('shows Calibrated', () => {
    renderControls({ calib: 'done', hasBaseline: true });
    expect(screen.getByText('Calibrated')).toBeTruthy();
  });
  it('shows the failed text and keeps Calibrate usable', () => {
    renderControls({ calib: 'failed' });
    expect(screen.getByText("Couldn't see your face. Try again.")).toBeTruthy();
    expect((screen.getByRole('button', { name: 'Calibrate resting face' }) as HTMLButtonElement).disabled).toBe(false);
  });
  it('shows Reset whenever a baseline is active, even after a failed recalibration', () => {
    renderControls({ calib: 'failed', hasBaseline: true });
    expect(screen.getByRole('button', { name: 'Reset' })).toBeTruthy();
  });
  it('hides Reset without a baseline', () => {
    renderControls({ calib: 'none' });
    expect(screen.queryByRole('button', { name: 'Reset' })).toBeNull();
  });
});

describe('slow warning', () => {
  it('suggests light mode when it is off', () => {
    renderControls({ slow: true, light: false });
    expect(screen.getByText('Below 10 readings a second the avatar looks jerky. Try light mode.')).toBeTruthy();
  });
  it('says the phone is too slow when light mode is already on', () => {
    renderControls({ slow: true, light: true });
    expect(screen.getByText('Still below 10 readings a second in light mode. This phone is too slow for a smooth avatar.')).toBeTruthy();
    expect(screen.queryByText(/Try light mode/)).toBeNull();
  });
  it('shows nothing when readings are fine', () => {
    renderControls({ slow: false });
    expect(screen.queryByText(/readings a second/)).toBeNull();
  });
});

describe('toggles and meter', () => {
  it('uses real checkboxes, not switches, and reports changes', () => {
    const { fa, onPreview } = renderControls();
    expect(screen.queryByRole('switch')).toBeNull();
    fireEvent.click(screen.getByRole('checkbox', { name: 'Show my camera' }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Light mode (for slower phones)' }));
    expect(onPreview).toHaveBeenCalledWith(true);
    expect(fa.setLightMode).toHaveBeenCalledWith(true);
  });
  it('the inspector checkbox and the three panel buttons report to the page', () => {
    const { onInspect, onPanel } = renderControls();
    fireEvent.click(screen.getByRole('checkbox', { name: 'Show what the reader sees' }));
    fireEvent.click(screen.getByRole('button', { name: 'Movement test' }));
    fireEvent.click(screen.getByRole('button', { name: 'My biggest movements' }));
    expect(onInspect).toHaveBeenCalledWith(true);
    expect(onPanel).toHaveBeenNthCalledWith(1, 'movement');
    expect(onPanel).toHaveBeenNthCalledWith(2, 'range');
    fireEvent.click(screen.getByRole('button', { name: 'Record test takes' }));
    expect(onPanel).toHaveBeenNthCalledWith(3, 'takes');
  });
  it('shows the meter line', () => {
    renderControls();
    expect(screen.getByText(/^Camera: 30\/s · Face readings: 27\/s · Frames: 60\/s · Reading time: 18 ms/)).toBeTruthy();
  });
  it('turn off calls stop', () => {
    const { fa } = renderControls();
    fireEvent.click(screen.getByRole('button', { name: 'Turn off camera' }));
    expect(fa.stop).toHaveBeenCalled();
  });
});
