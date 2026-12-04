/**
 * P1777 D1: the device menu. Before permission it asks only when Allow is pressed; the level meter opens the microphone
 * only while the menu is open and lets go on close; the speaker list is absent where the browser cannot switch output.
 * acquireMic is mocked (the meter's opening); enumerateDevices and getUserMedia are stubs.
 */
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ acquire: vi.fn() }));
vi.mock('@/lib/audio/mic-owner', () => ({ acquireMic: (...a: unknown[]) => h.acquire(...a) }));

import { DeviceMenu } from '@/app/components/calls/DeviceMenu';
import type { DeviceActions } from '@/app/components/calls/device-menu-model';

const info = (kind: string, deviceId: string, label: string) => ({ kind, deviceId, label }) as MediaDeviceInfo;
const flush = () => act(async () => { for (let i = 0; i < 6; i++) await Promise.resolve(); });

let enumerate: ReturnType<typeof vi.fn>;
let getUserMedia: ReturnType<typeof vi.fn>;
let meterTrack: { stop: ReturnType<typeof vi.fn> };

const UNNAMED = [info('audioinput', 'm1', ''), info('audioinput', 'm2', ''), info('videoinput', 'c1', '')];
const NAMED = [
  info('audioinput', 'm1', 'Built-in mic'), info('audioinput', 'm2', 'USB mic'),
  info('videoinput', 'c1', 'Front camera'), info('audiooutput', 's1', 'Laptop speakers'),
];

beforeEach(() => {
  localStorage.clear();
  vi.stubGlobal('AudioContext', undefined);
  meterTrack = { stop: vi.fn() };
  h.acquire.mockReset().mockImplementation(async () => ({ getTracks: () => [meterTrack] }));
  enumerate = vi.fn(async () => UNNAMED);
  getUserMedia = vi.fn(async () => ({ getTracks: () => [{ stop: vi.fn() }] }));
  Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { enumerateDevices: enumerate, getUserMedia } });
});
afterEach(() => {
  vi.unstubAllGlobals();
  delete (HTMLMediaElement.prototype as { setSinkId?: unknown }).setSinkId;
  localStorage.clear();
});

const actions = (over: Partial<DeviceActions> = {}): DeviceActions => ({ pick: vi.fn().mockResolvedValue(true), inUse: vi.fn(() => null), ...over });

async function openMenu(label = 'Microphone and speaker') {
  const trigger = screen.getByRole('button', { name: label });
  await act(async () => { fireEvent.click(trigger); });
  await flush();
  return trigger;
}

describe('P1777 DeviceMenu', () => {
  it('the trigger is a labelled button; closed, nothing is read or opened', async () => {
    render(<DeviceMenu sections={['mic']} actions={actions()} variant="arrow" />);
    const trigger = screen.getByRole('button', { name: 'Microphone and speaker' });
    expect(trigger.tagName).toBe('BUTTON');
    expect(trigger.getAttribute('aria-label')).toBe('Microphone and speaker');
    await flush();
    expect(enumerate).not.toHaveBeenCalled();
    expect(h.acquire).not.toHaveBeenCalled();
    expect(getUserMedia).not.toHaveBeenCalled();
  });

  it('camera and sheet variants carry their own labels', () => {
    render(<><DeviceMenu sections={['cam']} actions={actions()} variant="arrow" /><DeviceMenu sections={['mic', 'cam']} actions={actions()} variant="sheet" /></>);
    expect(screen.getByRole('button', { name: 'Camera' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Microphone, camera and speaker' })).toBeTruthy();
  });

  it('before permission: opening shows Allow and opens NO microphone; nothing is asked until Allow is pressed', async () => {
    render(<DeviceMenu sections={['mic']} actions={actions()} variant="arrow" />);
    await openMenu();
    expect(screen.getByTestId('device-allow-mic')).toBeTruthy();
    expect(screen.queryAllByRole('radio')).toHaveLength(0);
    expect(getUserMedia).not.toHaveBeenCalled();
    expect(h.acquire).not.toHaveBeenCalled();
    enumerate.mockImplementation(async () => NAMED);
    await act(async () => { fireEvent.click(screen.getByTestId('device-allow-mic')); });
    await flush();
    expect(getUserMedia).toHaveBeenCalledTimes(1);
    expect(getUserMedia).toHaveBeenCalledWith({ audio: true });
    expect(screen.queryByTestId('device-allow-mic')).toBeNull();
    expect(screen.getAllByTestId('device-option-mic')).toHaveLength(2);
  });

  it('the camera section asks for the camera only, on its own Allow', async () => {
    render(<DeviceMenu sections={['cam']} actions={actions()} variant="arrow" />);
    await openMenu('Camera');
    await act(async () => { fireEvent.click(screen.getByTestId('device-allow-cam')); });
    expect(getUserMedia).toHaveBeenCalledWith({ video: true });
  });

  it('after permission: lists devices as radios with the check on the one in use', async () => {
    (HTMLMediaElement.prototype as { setSinkId?: unknown }).setSinkId = () => Promise.resolve();
    enumerate.mockImplementation(async () => NAMED);
    render(<DeviceMenu sections={['mic']} actions={actions({ inUse: () => 'm2' })} variant="arrow" />);
    await openMenu();
    const mics = screen.getAllByTestId('device-option-mic');
    expect(mics.map((m) => m.textContent)).toEqual(['Built-in mic', 'USB mic']);
    for (const m of mics) expect(m.getAttribute('role')).toBe('radio');
    expect(mics[0]!.getAttribute('aria-checked')).toBe('false');
    expect(mics[1]!.getAttribute('aria-checked')).toBe('true');
    expect(mics[1]!.querySelector('svg')).not.toBeNull();
    expect(mics[0]!.querySelector('svg')).toBeNull();
    expect(within(screen.getByRole('radiogroup', { name: 'Speaker' })).getByText('Laptop speakers')).toBeTruthy();
  });

  it('with one device only the menu still shows its name', async () => {
    enumerate.mockImplementation(async () => [info('audioinput', 'm1', 'Only mic')]);
    render(<DeviceMenu sections={['mic']} actions={actions()} variant="arrow" />);
    await openMenu();
    expect(screen.getByText('Only mic')).toBeTruthy();
  });

  it('where the browser cannot switch speakers the Speaker section is absent (not greyed)', async () => {
    enumerate.mockImplementation(async () => NAMED);
    render(<DeviceMenu sections={['mic']} actions={actions()} variant="arrow" />);
    await openMenu();
    expect(screen.getAllByTestId('device-option-mic').length).toBe(2);
    expect(screen.queryByRole('group', { name: 'Speaker' })).toBeNull();
    expect(screen.queryByText('Laptop speakers')).toBeNull();
    expect(screen.queryByText('Speaker')).toBeNull();
  });

  it('the level meter opens the microphone while open and closing the menu stops every track it opened', async () => {
    enumerate.mockImplementation(async () => NAMED);
    render(<DeviceMenu sections={['mic']} actions={actions()} variant="arrow" />);
    const trigger = await openMenu();
    expect(h.acquire).toHaveBeenCalledTimes(1);
    expect(meterTrack.stop).not.toHaveBeenCalled();
    await act(async () => { fireEvent.click(trigger); });
    await flush();
    expect(screen.queryByTestId('device-menu')).toBeNull();
    expect(meterTrack.stop).toHaveBeenCalledTimes(1);
  });

  it('a menu closed before the microphone arrived stops it as soon as it does', async () => {
    enumerate.mockImplementation(async () => NAMED);
    let resolve!: (s: unknown) => void;
    h.acquire.mockImplementationOnce(() => new Promise((r) => { resolve = r; }));
    render(<DeviceMenu sections={['mic']} actions={actions()} variant="arrow" />);
    const trigger = await openMenu();
    await act(async () => { fireEvent.click(trigger); });
    await act(async () => { resolve({ getTracks: () => [meterTrack] }); });
    await flush();
    expect(meterTrack.stop).toHaveBeenCalledTimes(1);
  });

  it('picking calls the action with kind and id; a failed pick says so', async () => {
    enumerate.mockImplementation(async () => NAMED);
    const pick = vi.fn().mockResolvedValue(false);
    render(<DeviceMenu sections={['mic']} actions={actions({ pick })} variant="arrow" />);
    await openMenu();
    await act(async () => { fireEvent.click(screen.getAllByTestId('device-option-mic')[1]!); });
    await flush();
    expect(pick).toHaveBeenCalledWith('mic', 'm2');
    expect(screen.getByTestId('device-menu-failed')).toBeTruthy();
  });
});
