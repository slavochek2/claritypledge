/** P1813: the photo grid of a message and its full-screen viewer. The signed-URL service is stubbed. */
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const getUrls = vi.fn();
const forget = vi.fn();
vi.mock('@/app/data/chat-media-service', async (importActual) => ({
  ...(await importActual<typeof import('@/app/data/chat-media-service')>()),
  getMessageMediaUrls: (...a: unknown[]) => getUrls(...a),
  forgetMessageMediaUrls: (...a: unknown[]) => forget(...a),
}));

import { PhotoGrid } from '@/app/pages/chat/PhotoGrid';
import { PhotoViewer } from '@/app/pages/chat/PhotoViewer';

const item = (id: string) => ({ id, width: 800, height: 600 });
const url = (id: string) => ({ id, thumbUrl: `https://storage.googleapis.com/${id}_t.jpg`, url: `https://storage.googleapis.com/${id}.jpg` });
const flush = () => act(async () => { await Promise.resolve(); await Promise.resolve(); });

/** The setup file's observer never reports anything; this one says "on screen" at once, as a grid in view would. */
class InViewObserver {
  constructor(private cb: IntersectionObserverCallback) {}
  observe() { this.cb([{ isIntersecting: true } as IntersectionObserverEntry], this as unknown as IntersectionObserver); }
  disconnect() {}
}

beforeEach(() => {
  getUrls.mockReset();
  forget.mockReset();
  vi.stubGlobal('IntersectionObserver', InViewObserver);
});

describe('P1813 PhotoGrid', () => {
  it('shows one tile button per photo, named by position, with the thumbnails', async () => {
    getUrls.mockResolvedValue({ items: [url('a'), url('b'), url('c')] });
    render(<PhotoGrid messageId="m1" items={[item('a'), item('b'), item('c')]} />);
    await flush();
    expect(screen.getAllByRole('button').map((b) => b.getAttribute('aria-label'))).toEqual(['Open photo 1 of 3', 'Open photo 2 of 3', 'Open photo 3 of 3']);
    expect(document.querySelectorAll('img')).toHaveLength(3);
    expect(screen.getByTestId('photo-grid').className).toContain('grid-cols-2');
  });

  it('uses three columns from five photos and a single image for one', async () => {
    getUrls.mockResolvedValue({ items: [] });
    const { unmount } = render(<PhotoGrid messageId="m1" items={Array.from({ length: 5 }, (_, i) => item(`p${i}`))} />);
    expect(screen.getByTestId('photo-grid').className).toContain('grid-cols-3');
    unmount();
    render(<PhotoGrid messageId="m2" items={[item('only')]} />);
    expect(screen.getByTestId('photo-grid').className).not.toContain('grid');
  });

  it('a placeholder of the photo shape shows while the links load', () => {
    getUrls.mockReturnValue(new Promise(() => undefined));
    render(<PhotoGrid messageId="m1" items={[item('a')]} />);
    expect(screen.getByRole('button', { name: 'Open photo 1 of 1' })).toHaveStyle({ aspectRatio: '800 / 600' });
    expect(document.querySelector('img')).toBeNull();
  });

  it('an item the server no longer holds reads "Removed" and is not a button', async () => {
    getUrls.mockResolvedValue({ items: [url('a')] });
    render(<PhotoGrid messageId="m1" items={[item('a'), item('gone')]} />);
    await flush();
    expect(screen.getByText('Removed')).toBeInTheDocument();
    expect(screen.getAllByRole('button')).toHaveLength(1);
  });

  it('a tap opens the viewer on that photo', async () => {
    getUrls.mockResolvedValue({ items: [url('a'), url('b')] });
    render(<PhotoGrid messageId="m1" items={[item('a'), item('b')]} />);
    await flush();
    fireEvent.click(screen.getByRole('button', { name: 'Open photo 2 of 2' }));
    const viewer = screen.getByRole('dialog', { name: 'Photo viewer' });
    expect(within(viewer).getByText('2 / 2')).toBeInTheDocument();
    expect(within(viewer).getByRole('img')).toHaveAttribute('src', url('b').url);
  });
});

describe('P1813 PhotoViewer', () => {
  const props = { messageId: 'm1', items: [url('a'), url('b'), url('c')], onClose: vi.fn() };

  it('shows the counter and moves with the arrow keys, stopping at the ends', () => {
    render(<PhotoViewer {...props} />);
    expect(screen.getByText('1 / 3')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Previous photo' })).toBeNull();
    fireEvent.keyDown(document, { key: 'ArrowRight' });
    expect(screen.getByText('2 / 3')).toBeInTheDocument();
    fireEvent.keyDown(document, { key: 'ArrowRight' });
    fireEvent.keyDown(document, { key: 'ArrowRight' });
    expect(screen.getByText('3 / 3')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Next photo' })).toBeNull();
    fireEvent.keyDown(document, { key: 'ArrowLeft' });
    expect(screen.getByText('2 / 3')).toBeInTheDocument();
  });

  it('Prev/Next buttons and a swipe move too', () => {
    render(<PhotoViewer {...props} />);
    fireEvent.click(screen.getByRole('button', { name: 'Next photo' }));
    expect(screen.getByText('2 / 3')).toBeInTheDocument();
    const dialog = screen.getByRole('dialog');
    fireEvent.touchStart(dialog, { touches: [{ clientX: 300 }] });
    fireEvent.touchEnd(dialog, { changedTouches: [{ clientX: 100 }] });
    expect(screen.getByText('3 / 3')).toBeInTheDocument();
    fireEvent.touchStart(dialog, { touches: [{ clientX: 100 }] });
    fireEvent.touchEnd(dialog, { changedTouches: [{ clientX: 300 }] });
    expect(screen.getByText('2 / 3')).toBeInTheDocument();
  });

  it('Escape and the Close button leave', () => {
    const onClose = vi.fn();
    render(<PhotoViewer {...props} onClose={onClose} />);
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it('a photo that fails to load asks for fresh links once and swaps them in', async () => {
    getUrls.mockResolvedValue({ items: [{ id: 'a', thumbUrl: 't', url: 'https://storage.googleapis.com/fresh.jpg' }] });
    render(<PhotoViewer {...props} />);
    fireEvent.error(screen.getByRole('img'));
    await flush();
    expect(forget).toHaveBeenCalledWith('m1');
    expect(screen.getByRole('img')).toHaveAttribute('src', 'https://storage.googleapis.com/fresh.jpg');
    fireEvent.error(screen.getByRole('img'));
    await flush();
    expect(getUrls).toHaveBeenCalledTimes(1);
  });
});

describe('P1813 PhotoGrid recovery', () => {
  it('a rejected link request shows Retry; clicking it asks again and the tiles become images', async () => {
    getUrls.mockRejectedValueOnce(new Error('x')).mockResolvedValueOnce({ items: [url('a')] });
    render(<PhotoGrid messageId="m1" items={[item('a')]} />);
    await flush();
    expect(document.querySelectorAll('img')).toHaveLength(0);
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    await flush();
    expect(getUrls).toHaveBeenCalledTimes(2);
    expect(document.querySelectorAll('img')).toHaveLength(1);
    expect(screen.queryByRole('button', { name: /Retry/ })).toBeNull();
  });

  // Each view call signs afresh, so a refetch returns different URLs: `fresh` models that.
  const fresh = (id: string) => ({ ...url(id), thumbUrl: `https://storage.googleapis.com/${id}_t.jpg?fresh` });

  it('a thumbnail error refetches exactly once; a link from the new set failing falls into the failed state', async () => {
    getUrls.mockResolvedValueOnce({ items: [url('a')] }).mockResolvedValue({ items: [fresh('a')] });
    render(<PhotoGrid messageId="m1" items={[item('a')]} />);
    await flush();
    fireEvent.error(document.querySelector('img') as HTMLImageElement);
    await flush();
    expect(getUrls).toHaveBeenCalledTimes(2);
    expect(document.querySelector('img')?.getAttribute('src')).toBe(fresh('a').thumbUrl);
    fireEvent.error(document.querySelector('img') as HTMLImageElement);
    await flush();
    expect(getUrls).toHaveBeenCalledTimes(2);
    expect(screen.getByText("Couldn't load photos.")).toBeInTheDocument();
  });

  it('expired links failing together on several tiles refetch once and recover, never showing the failed state', async () => {
    getUrls.mockResolvedValueOnce({ items: [url('a'), url('b'), url('c')] }).mockResolvedValue({ items: [fresh('a'), fresh('b'), fresh('c')] });
    render(<PhotoGrid messageId="m1" items={[item('a'), item('b'), item('c')]} />);
    await flush();
    const stale = [...document.querySelectorAll('img')];
    expect(stale).toHaveLength(3);
    for (const img of stale) fireEvent.error(img);
    // Before the refetch answers: the other tiles' errors are about the same lapsed set, not a reason to give up.
    expect(screen.queryByText("Couldn't load photos.")).not.toBeInTheDocument();
    await flush();
    expect(getUrls).toHaveBeenCalledTimes(2);
    expect(screen.queryByText("Couldn't load photos.")).not.toBeInTheDocument();
    expect([...document.querySelectorAll('img')].map((i) => i.getAttribute('src'))).toEqual(['a', 'b', 'c'].map((id) => fresh(id).thumbUrl));
  });
});

describe('P1813 PhotoViewer links, focus and scroll', () => {
  const pair = [url('a'), url('b')];
  const fresh = (id: string) => ({ id, thumbUrl: `https://storage.googleapis.com/${id}_t2.jpg`, url: `https://storage.googleapis.com/${id}-2.jpg` });
  const viewer = (onClose = vi.fn()) => render(<PhotoViewer messageId="m1" items={pair} start={0} onClose={onClose} />);
  const img = () => document.querySelector('img') as HTMLImageElement;

  it('the first error refetches once and swaps the src; an error on the refreshed src shows the failed state', async () => {
    getUrls.mockResolvedValue({ items: [fresh('a'), fresh('b')] });
    viewer();
    fireEvent.error(img());
    await flush();
    expect(forget).toHaveBeenCalledTimes(1);
    expect(getUrls).toHaveBeenCalledTimes(1);
    expect(img().src).toBe('https://storage.googleapis.com/a-2.jpg');
    fireEvent.error(img());
    expect(screen.getByText("Couldn't load this photo.")).toBeInTheDocument();
    expect(getUrls).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('button', { name: 'Retry' })).toHaveClass('h-10', 'bg-blue-600');
  });

  it('Retry refetches and shows the photo again', async () => {
    getUrls.mockResolvedValueOnce({ items: [fresh('a')] }).mockResolvedValueOnce({ items: [{ ...fresh('a'), url: 'https://storage.googleapis.com/a-3.jpg' }] });
    viewer();
    fireEvent.error(img());
    await flush();
    fireEvent.error(img());
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    await flush();
    expect(getUrls).toHaveBeenCalledTimes(2);
    expect(screen.queryByText("Couldn't load this photo.")).toBeNull();
    expect(img().src).toBe('https://storage.googleapis.com/a-3.jpg');
  });

  it('a refetch with no link for this photo (removed meanwhile) shows the failed state instead of asking again', async () => {
    getUrls.mockResolvedValue({ items: [fresh('b')] });
    viewer();
    fireEvent.error(img());
    await flush();
    expect(screen.getByText("Couldn't load this photo.")).toBeInTheDocument();
    expect(getUrls).toHaveBeenCalledTimes(1);
  });

  it('a photo that fails while a refetch is on its way waits for that answer, and each photo keeps its own failed mark', async () => {
    let answer: (v: unknown) => void = () => undefined;
    getUrls.mockImplementationOnce(() => new Promise((r) => { answer = r; }));
    viewer();
    fireEvent.error(img()); // photo a: its link lapsed, a refetch starts
    fireEvent.click(screen.getByRole('button', { name: 'Next photo' }));
    fireEvent.error(img()); // photo b fails while that refetch is still on its way
    answer({ items: [] }); // neither has a fresh link
    await flush();
    expect(getUrls).toHaveBeenCalledTimes(1);
    expect(screen.getByText("Couldn't load this photo.")).toBeInTheDocument(); // b, not left on a dead image
    fireEvent.click(screen.getByRole('button', { name: 'Previous photo' }));
    expect(screen.getByText("Couldn't load this photo.")).toBeInTheDocument(); // a keeps its own mark
  });

  it('a rejected refetch shows the failed state', async () => {
    getUrls.mockRejectedValue(new Error('down'));
    viewer();
    fireEvent.error(img());
    await flush();
    expect(screen.getByText("Couldn't load this photo.")).toBeInTheDocument();
  });

  it('closing restores focus to the opener; Tab from the last button wraps to the first; the page scroll is locked meanwhile', () => {
    const opener = document.createElement('button');
    document.body.appendChild(opener);
    opener.focus();
    document.body.style.overflow = 'auto';
    const { unmount } = viewer();
    expect(document.body.style.overflow).toBe('hidden');
    const buttons = within(screen.getByTestId('photo-viewer')).getAllByRole('button');
    buttons[buttons.length - 1]!.focus();
    fireEvent.keyDown(document, { key: 'Tab' });
    expect(document.activeElement).toBe(buttons[0]);
    fireEvent.keyDown(document, { key: 'Tab', shiftKey: true });
    expect(document.activeElement).toBe(buttons[buttons.length - 1]);
    unmount();
    expect(document.activeElement).toBe(opener);
    expect(document.body.style.overflow).toBe('auto');
    opener.remove();
  });

  it('a re-render of the chat behind the viewer (a new onClose) leaves focus where it is, and Escape calls the latest onClose', () => {
    const first = vi.fn();
    const later = vi.fn();
    const { rerender } = render(<PhotoViewer messageId="m1" items={pair} start={0} onClose={first} />);
    const next = screen.getByRole('button', { name: 'Next photo' });
    next.focus();
    rerender(<PhotoViewer messageId="m1" items={pair} start={0} onClose={later} />);
    expect(document.activeElement).toBe(next);
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(later).toHaveBeenCalledTimes(1);
    expect(first).not.toHaveBeenCalled();
  });

  it('the backdrop is fully opaque', () => {
    viewer();
    expect(screen.getByTestId('photo-viewer').className).toContain('bg-black ');
    expect(screen.getByTestId('photo-viewer').className).not.toContain('bg-black/');
  });
});
