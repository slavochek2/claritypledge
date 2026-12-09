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
import { DIMENSIONS } from '@/app/tree/meeting-types/model';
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
    fireEvent.click(screen.getByRole('button', { name: 'Watch the full film (6 min)' }));
    expect(screen.queryByRole('button', { name: 'Watch the full film (6 min)' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: DEMO_VIDEO!.playLabel }));
    expect(document.querySelector('video')?.getAttribute('src')).toBe(DEMO_VIDEO!.src);
  });

  it('full: no link', () => {
    render(<EventDemoFilm film="full" />);
    expect(screen.getByTestId('event-demo-film')).toBeInTheDocument();
    expect(screen.queryByText(/Watch the full film/)).toBeNull();
  });
});

describe('MeetingKindsBlock', () => {
  const touch = { pointerType: 'touch' };
  it.each(DIMENSIONS.map((d) => [d.name, d.hint]))('chip %s opens its hint and an example on tap', (name, hint) => {
    render(<MeetingKindsBlock />);
    const chip = screen.getByRole('button', { name });
    fireEvent.pointerDown(chip, touch);
    fireEvent.click(chip);
    expect(screen.getByText(hint)).toBeInTheDocument();
    expect(screen.getByText(/^Example:/)).toBeInTheDocument();
  });

  it('opens on mouse hover, and a click after hover does not close it', () => {
    render(<MeetingKindsBlock />);
    const chip = screen.getByRole('button', { name: DIMENSIONS[0].name });
    fireEvent.pointerEnter(chip, { pointerType: 'mouse' });
    expect(screen.getByText(DIMENSIONS[0].hint)).toBeInTheDocument();
    fireEvent.pointerDown(chip, { pointerType: 'mouse' });
    fireEvent.click(chip, { detail: 1 });
    expect(screen.getByText(DIMENSIONS[0].hint)).toBeInTheDocument();
  });

  it('expander lists all 20 kinds and not "Another meeting"', () => {
    render(<MeetingKindsBlock />);
    expect(screen.queryByText('Project kickoff')).toBeNull();
    const btn = screen.getByRole('button', { name: /All high-stakes meetings/ });
    fireEvent.click(btn);
    expect(btn).toHaveAttribute('aria-expanded', 'true');
    expect(MEETING_KINDS).toHaveLength(20);
    for (const k of MEETING_KINDS) expect(screen.getByText(k.label)).toBeInTheDocument();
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
