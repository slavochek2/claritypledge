// @vitest-environment jsdom
/** P1900: the tile opens the right cut full screen, and closing the video leaves the hike form and its answers in place. */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';

const track = vi.hoisted(() => vi.fn());
vi.mock('@/lib/mixpanel', () => ({ analytics: { track } }));
vi.mock('sonner', () => ({ toast: vi.fn() }));

import { HikeRegistrationQuestions } from '@/app/prototypes/events/components/HikeRegistrationQuestions';
import { IntroductionFilm } from '@/app/prototypes/events/components/IntroductionFilm';

beforeEach(() => vi.clearAllMocks());
const src = () => document.querySelector('video')?.getAttribute('src') ?? null;

describe('P1900 introduction film', () => {
  it('loads no video until the tile is tapped, then plays the cut for its page', () => {
    render(<IntroductionFilm cut="general" location="prepare">Why</IntroductionFilm>);
    expect(src()).toBeNull();
    fireEvent.click(screen.getByTestId('introduction-film'));
    expect(src()).toMatch(/why-introduction-general-v1\.mp4$/);
    expect(track).toHaveBeenCalledWith('introduction_film_play', { location: 'prepare' });
  });

  it('the text link opens it too, closing returns focus to the link, and a second play is not counted again', async () => {
    render(<IntroductionFilm cut="event" location="hike_form">Why</IntroductionFilm>);
    const link = screen.getByTestId('introduction-film-link');
    for (let i = 0; i < 2; i++) {
      link.blur(); // Safari: a tapped button is not focused by the browser
      fireEvent.click(link);
      expect(src()).toMatch(/event-v1\.mp4$/);
      fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });
      await waitFor(() => expect(document.activeElement).toBe(link));
    }
    expect(track.mock.calls.filter(([name]) => name === 'introduction_film_play')).toHaveLength(1);
  });

  it('on the hike form: plays the event cut; Escape or a tap beside the video closes the video only and keeps the answers', async () => {
    const onCancel = vi.fn();
    render(<HikeRegistrationQuestions open datetime={new Date(Date.now() + 5 * 864e5).toISOString()} minutes={15} busy={false} onCancel={onCancel} onSubmit={vi.fn()} />);
    fireEvent.click(screen.getByTestId('hike-when-now'));
    fireEvent.click(screen.getByTestId('introduction-film'));
    expect(src()).toMatch(/why-introduction-event-v1\.mp4$/);
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });
    expect(src()).toBeNull();
    expect(onCancel).not.toHaveBeenCalled();
    expect((screen.getByTestId('hike-when-now') as HTMLInputElement).checked).toBe(true);

    // The dark area around the video closes the video only, too.
    fireEvent.click(screen.getByTestId('introduction-film'));
    await new Promise((done) => setTimeout(done, 0)); // Radix starts listening for outside taps one tick after opening
    const dark = screen.getByTestId('video-lightbox-overlay');
    fireEvent.pointerDown(dark);
    fireEvent.click(dark);
    await waitFor(() => expect(src()).toBeNull());
    expect(onCancel).not.toHaveBeenCalled();
    expect((screen.getByTestId('hike-when-now') as HTMLInputElement).checked).toBe(true);
  });
});
