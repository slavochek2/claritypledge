import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FaceAvatarControls } from './FaceAvatarControls';
import { NEUTRAL_FRAME } from './expression';
import { createStore } from './expression-store';
import type { Calib } from './face-loop';
import type { FaceAvatarState } from './use-face-avatar';

afterEach(cleanup);

interface Overrides {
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
    noFace: false,
    amplify: o.amplify ?? 'off',
    light: o.light ?? false,
    calibration: {
      calib: o.calib ?? 'none', count: o.count ?? 3, hasBaseline: o.hasBaseline ?? false,
      start: vi.fn(), reset: vi.fn(), clear: vi.fn(), cancel: vi.fn(), cancelAndClearStatus: vi.fn(),
    },
    start: vi.fn(), stop: vi.fn(), setAmplifyLevel: vi.fn(), setLightMode: vi.fn(),
  } as unknown as FaceAvatarState;
}

function renderControls(o: Overrides = {}, avatar: 'face' | 'fox' | 'blob' = 'face', can3D = true, guest = false) {
  const fa = makeFa(o);
  const onAvatar = vi.fn();
  const onPreview = vi.fn();
  const onInspect = vi.fn();
  const onPanel = vi.fn();
  render(
    <FaceAvatarControls
      fa={fa} avatar={avatar} can3D={can3D} onAvatar={onAvatar} preview={false} onPreview={onPreview}
      inspect={false} onInspect={onInspect} onPanel={onPanel} guest={guest}
    />,
  );
  return { fa, onAvatar, onPreview, onInspect, onPanel };
}

describe('avatar list', () => {
  const group = () => within(screen.getByRole('group', { name: 'Avatar' }));

  it('lists the 10 characters and the 3 drawings when 3D works', () => {
    renderControls({}, 'face', true);
    const names = group().getAllByRole('button').map((b) => b.textContent);
    expect(names).toHaveLength(13);
    for (const n of ['Bear', 'Cat', 'Dragon', 'Raccoon', 'Puppet', 'Human', 'Snegurochka', 'Ded Moroz', 'Brown bear', 'Snow hare', 'Face', 'Fox', 'Blob']) expect(names).toContain(n);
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

describe('setup', () => {
  it('has no resting-face calibration row and no biggest-movements button any more', () => {
    renderControls({ calib: 'done', hasBaseline: true });
    expect(screen.queryByRole('button', { name: 'Calibrate resting face' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Reset' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'My biggest movements' })).toBeNull();
    expect(screen.queryByText('Calibrated')).toBeNull();
  });
  it('offers Pull faces for 20 seconds as the first panel button', () => {
    const { onPanel } = renderControls();
    const names = screen.getAllByRole('button').map((b) => b.textContent);
    const panels = names.filter((n) => ['Pull faces for 20 seconds', 'Movement test', 'Record test takes'].includes(n ?? ''));
    expect(panels).toEqual(['Pull faces for 20 seconds', 'Movement test', 'Record test takes']);
    fireEvent.click(screen.getByRole('button', { name: 'Pull faces for 20 seconds' }));
    expect(onPanel).toHaveBeenCalledWith('pull');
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
    const { onPreview } = renderControls();
    expect(screen.queryByRole('switch')).toBeNull();
    fireEvent.click(screen.getByRole('checkbox', { name: 'Show my camera' }));
    expect(onPreview).toHaveBeenCalledWith(true);
  });
  it('shows light mode only on a slow phone or when it is already on', () => {
    const label = 'Light mode (simpler picture, then fewer readings)';
    cleanup();
    renderControls({ slow: false, light: false });
    expect(screen.queryByRole('checkbox', { name: label })).toBeNull();
    cleanup();
    const slow = renderControls({ slow: true });
    fireEvent.click(screen.getByRole('checkbox', { name: label }));
    expect(slow.fa.setLightMode).toHaveBeenCalledWith(true);
    cleanup();
    renderControls({ light: true });
    expect(screen.getByRole('checkbox', { name: label })).toBeTruthy();
  });
  it('the inspector checkbox and the panel buttons report to the page', () => {
    const { onInspect, onPanel } = renderControls();
    fireEvent.click(screen.getByRole('checkbox', { name: 'Show what the reader sees' }));
    fireEvent.click(screen.getByRole('button', { name: 'Movement test' }));
    expect(onInspect).toHaveBeenCalledWith(true);
    expect(onPanel).toHaveBeenNthCalledWith(1, 'movement');
    fireEvent.click(screen.getByRole('button', { name: 'Record test takes' }));
    expect(onPanel).toHaveBeenNthCalledWith(2, 'takes');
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

describe('for guests', () => {
  it('keeps the avatars, the strength and the optional setup, and leaves out everything for testing', () => {
    const { onPanel } = renderControls({}, 'face', true, true);
    expect(within(screen.getByRole('group', { name: 'Avatar' })).getAllByRole('button')).toHaveLength(13);
    expect(screen.getByRole('group', { name: 'Amplify' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Pull faces for 20 seconds' }));
    expect(onPanel).toHaveBeenCalledWith('pull');
    expect(screen.getByRole('button', { name: 'Turn off camera' })).toBeTruthy();
    for (const gone of ['Movement test', 'Record test takes', 'For testing', 'Show what the reader sees', /Face readings:/]) expect(screen.queryByText(gone)).toBeNull();
  });
});
