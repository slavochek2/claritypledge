/**
 * P1819: event page film, meeting-kinds block, and the host's edit fields.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';

vi.mock('@/lib/mixpanel', () => ({ analytics: { track: vi.fn() } }));

import { EventDemoFilm } from '@/app/prototypes/events/components/EventDemoFilm';
import { MeetingKindsBlock } from '@/app/prototypes/events/components/MeetingKindsBlock';
import { EventPageExtrasFields } from '@/app/prototypes/events/components/EventPageExtrasFields';
import { DEMO_VIDEO, DEMO_VIDEO_SHORT } from '@/app/content/how-it-works-demo';
import { MEETING_KINDS } from '@/app/data/meeting-question-model';

afterEach(cleanup);

describe('EventDemoFilm', () => {
  it.each([null, undefined, 'bogus', 'https://evil.example/x.mp4'])('renders nothing for %s', (film) => {
    const { container } = render(<EventDemoFilm film={film as never} />);
    expect(container).toBeEmptyDOMElement();
  });

  it('short: player plus full-film link that swaps the film', () => {
    render(<EventDemoFilm film="short" />);
    fireEvent.click(screen.getByRole('button', { name: DEMO_VIDEO_SHORT.playLabel }));
    expect(document.querySelector('video')?.getAttribute('src')).toBe(DEMO_VIDEO_SHORT.src);
    fireEvent.click(screen.getByRole('button', { name: 'Full film, 6 min' }));
    expect(screen.queryByRole('button', { name: 'Full film, 6 min' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: DEMO_VIDEO!.playLabel }));
    expect(document.querySelector('video')?.getAttribute('src')).toBe(DEMO_VIDEO!.src);
  });

  it('full: no link', () => {
    render(<EventDemoFilm film="full" />);
    expect(screen.getByTestId('event-demo-film')).toBeInTheDocument();
    expect(screen.queryByText(/Full film/)).toBeNull();
  });
});

describe('MeetingKindsBlock', () => {
  // Founder 2026-12-10: a few examples, the rest behind "More examples"; no explainer.
  it('shows four examples, then all 20 kinds and not "Another meeting" behind the expander', () => {
    render(<MeetingKindsBlock />);
    expect(screen.queryByText(/What makes a meeting/)).toBeNull();
    expect(screen.getByTestId('meeting-kinds-block').querySelectorAll('li')).toHaveLength(4);
    const btn = screen.getByRole('button', { name: /More examples/ });
    fireEvent.click(btn);
    expect(btn).toHaveAttribute('aria-expanded', 'true');
    expect(MEETING_KINDS).toHaveLength(20);
    const list = document.getElementById('meeting-kinds-list')!;
    for (const k of MEETING_KINDS) expect(list).toHaveTextContent(k.label);
    expect(screen.queryByText('Another meeting')).toBeNull();
  });
});

describe('EventPageExtrasFields', () => {
  const props = {
    demoFilm: null, onDemoFilmChange: vi.fn(), showsMeetingKinds: false, onShowsMeetingKindsChange: vi.fn(),
    asksMeetingQuestions: false, onAsksMeetingQuestionsChange: vi.fn(),
  };
  it('hides the asks checkbox when not allowed, shows it when allowed', () => {
    const { rerender } = render(<EventPageExtrasFields {...props} asksAllowed={false} />);
    expect(screen.queryByTestId('asks-meeting-questions-checkbox')).toBeNull();
    expect(screen.getByTestId('shows-meeting-kinds-checkbox')).toBeInTheDocument();
    rerender(<EventPageExtrasFields {...props} asksAllowed />);
    expect(screen.getByTestId('asks-meeting-questions-checkbox')).toBeInTheDocument();
  });

  it('reports the film choice', () => {
    render(<EventPageExtrasFields {...props} asksAllowed={false} />);
    fireEvent.change(screen.getByTestId('demo-film-select'), { target: { value: 'short' } });
    expect(props.onDemoFilmChange).toHaveBeenCalledWith('short');
  });
});
