/**
 * P1918: a picture that arrives in a call already on screen fades in once, at its first frame, in both places that draw a
 * call's video; not again when it is drawn elsewhere, and not with reduced motion.
 */
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { VideoTrack } from 'livekit-client';
import type { CallTile } from '@/lib/calls/use-call';
import { CallTileView } from '@/app/components/calls/call-tile';
import { TrackVideo } from '@/app/components/calls/CallVideo';

const animate = vi.fn();
const track = () => ({ attach: vi.fn(), detach: vi.fn() }) as unknown as VideoTrack;
const tile = (video: VideoTrack | null) => ({ identity: 'them', name: 'Alex', isLocal: false, isSpeaking: false, muted: false, video }) as unknown as CallTile;
const view = (video: VideoTrack | null) => <CallTileView tile={tile(video)} speakingLabel="speaking" mutedLabel="muted" />;
const firstFrame = () => fireEvent(screen.getByTestId('call-video'), new Event('loadeddata'));
const reduced = (on: boolean) => vi.stubGlobal('matchMedia', (query: string) => ({ matches: on && query.includes('reduce'), media: query, addEventListener: vi.fn(), removeEventListener: vi.fn() }));

beforeEach(() => {
  animate.mockReset();
  HTMLElement.prototype.animate = animate;
  reduced(false);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  delete (HTMLElement.prototype as Partial<HTMLElement>).animate;
});

describe('P1918 a picture arriving in the call', () => {
  it('a camera turned on later fades in at its first frame, over 300 ms', () => {
    const { rerender } = render(view(null));
    rerender(view(track()));
    expect(animate).not.toHaveBeenCalled();
    firstFrame();
    expect(animate).toHaveBeenCalledTimes(1);
    expect(animate.mock.calls[0]).toEqual([[{ opacity: 0 }, { opacity: 1 }], { duration: 300, easing: 'ease-out' }]);
  });
  it('the large picture does too, and the same picture drawn again elsewhere does not', () => {
    const t = track();
    const { unmount } = render(<TrackVideo track={t} />);
    firstFrame();
    expect(animate).toHaveBeenCalledTimes(1);
    unmount();
    render(view(t));
    firstFrame();
    expect(animate).toHaveBeenCalledTimes(1);
  });
  it('nothing fades with reduced motion', () => {
    reduced(true);
    render(view(track()));
    firstFrame();
    expect(animate).not.toHaveBeenCalled();
  });
});
