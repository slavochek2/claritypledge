/**
 * @file p1857-round7-guest-devices.test.tsx
 * @description P1857 round 7, D104: on the meeting-link page a phone has the same microphone and camera buttons as the desktop page,
 * each with its own arrow; the separate device button is gone. jsdom has no breakpoints, so this checks what is rendered and the
 * classes that put the arrow beside the button (and under it below 304 px).
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, fireEvent, render, renderHook, screen } from '@testing-library/react';
import { createRef } from 'react';
import { useGuestPreview, type GuestHandle } from '@/app/pages/meeting/use-guest-preview';
import { GuestTile } from '@/app/pages/meeting/GuestTile';
import { preferredDevice } from '@/lib/calls/call-devices';

// The menu's level meter opens the microphone through this; a stand-in track is enough here.
vi.mock('@/lib/audio/mic-owner', () => ({ acquireMic: async () => ({ getTracks: () => [{ stop: () => undefined }] }) }));
const info = (kind: string, deviceId: string, label: string) => ({ kind, deviceId, label }) as MediaDeviceInfo;
const flush = () => act(async () => { for (let i = 0; i < 6; i++) await Promise.resolve(); });

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  Object.defineProperty(navigator, 'mediaDevices', {
    value: { getUserMedia: vi.fn(), enumerateDevices: async () => [] },
    configurable: true,
  });
  Object.defineProperty(navigator, 'permissions', { value: { query: async () => ({ state: 'prompt' }) }, configurable: true });
});

function tile() {
  const handle = createRef<GuestHandle | null>() as { current: GuestHandle | null };
  const { result } = renderHook(() => useGuestPreview(handle, true));
  return render(<GuestTile preview={result.current} name="Grace" />);
}

describe('P1857 round 7 D104 guest devices on a phone', () => {
  it('each button has its own arrow, a real button with a name, and there is no separate device button', () => {
    tile();
    const mic = screen.getByRole('button', { name: 'Microphone and speaker' });
    const cam = screen.getByRole('button', { name: 'Camera' });
    expect(mic.tagName).toBe('BUTTON');
    expect(cam.tagName).toBe('BUTTON');
    expect(screen.queryByTestId('device-menu-all')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Microphone, camera and speaker' })).toBeNull();
  });

  it('the arrow is not hidden on a phone and sits in the same pill as its button, first', () => {
    tile();
    for (const [section, toggle] of [['mic', /^Turn (on|off) microphone$/], ['cam', /^Turn (on|off) camera$/]] as const) {
      const pill = screen.getByTestId(`device-pill-${section}`);
      const arrow = screen.getByTestId(`device-menu-${section}`);
      expect(pill.contains(arrow) && pill.contains(screen.getByRole('button', { name: toggle }))).toBe(true);
      expect(arrow.parentElement!.className.split(' ')).not.toContain('hidden');
      expect(pill.className).toContain('max-[303px]:flex-col-reverse'); // under the button when two pills no longer fit
    }
  });

  // Round 7 review: the walk only opened the menu; a device can be chosen there, and the call uses it.
  it('a microphone chosen from the arrow is the one the call uses', async () => {
    Object.defineProperty(navigator, 'mediaDevices', {
      value: { getUserMedia: vi.fn(), enumerateDevices: async () => [info('audioinput', 'm1', 'Built-in mic'), info('audioinput', 'm2', 'USB mic')] },
      configurable: true,
    });
    vi.stubGlobal('AudioContext', undefined);
    tile();
    await act(async () => { fireEvent.click(screen.getByTestId('device-menu-mic')); });
    await flush();
    const usb = screen.getAllByTestId('device-option-mic').find((o) => o.textContent?.includes('USB mic'));
    expect(usb).toBeTruthy();
    await act(async () => { fireEvent.click(usb!); });
    await flush();
    expect(preferredDevice('mic')).toBe('m2');
    vi.unstubAllGlobals();
  });
});
