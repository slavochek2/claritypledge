/**
 * P1819: event page film, meeting-kinds block, and the host's edit fields.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';

vi.mock('@/lib/mixpanel', () => ({ analytics: { track: vi.fn() } }));

import { EventDemoFilm } from '@/app/prototypes/events/components/EventDemoFilm';
import { MeetingKindsBlock, splitAfterWhyList } from '@/app/prototypes/events/components/MeetingKindsBlock';
import { EventPageExtrasFields } from '@/app/prototypes/events/components/EventPageExtrasFields';
import { DEMO_VIDEO_SHORT } from '@/app/content/how-it-works-demo';
import { MEETING_KINDS } from '@/app/data/meeting-question-model';

afterEach(cleanup);

describe('EventDemoFilm', () => {
  it.each([null, undefined, 'bogus', 'https://evil.example/x.mp4'])('renders nothing for %s', (film) => {
    const { container } = render(<EventDemoFilm film={film as never} />);
    expect(container).toBeEmptyDOMElement();
  });

  // Founder 2026-12-10: the full-film link "does nothing" — gone.
  it('short: player with the short film and no full-film link', () => {
    render(<EventDemoFilm film="short" />);
    fireEvent.click(screen.getByRole('button', { name: DEMO_VIDEO_SHORT.playLabel }));
    expect(document.querySelector('video')?.getAttribute('src')).toBe(DEMO_VIDEO_SHORT.src);
    expect(screen.queryByText(/Full film/)).toBeNull();
  });

  it('links the manifesto under the film, in a new tab', () => {
    render(<EventDemoFilm film="short" />);
    const link = screen.getByRole('link', { name: 'Read the manifesto' });
    expect(link).toHaveAttribute('href', '/manifesto');
    expect(link).toHaveAttribute('target', '_blank');
  });

  it('full: no full-film link', () => {
    render(<EventDemoFilm film="full" />);
    expect(screen.getByTestId('event-demo-film')).toBeInTheDocument();
    expect(screen.queryByText(/Full film/)).toBeNull();
  });
});

describe('MeetingKindsBlock', () => {
  // Founder 2026-12-10: the description already has examples; only a small link that expands the list.
  it('shows only the link, then all 23 kinds and not "Another meeting" behind it', () => {
    render(<MeetingKindsBlock />);
    expect(screen.queryByText(/What makes a meeting/)).toBeNull();
    expect(screen.getByTestId('meeting-kinds-block').querySelectorAll('li')).toHaveLength(0);
    const btn = screen.getByRole('button', { name: 'See examples of high-stakes meetings' });
    fireEvent.click(btn);
    expect(btn).toHaveAttribute('aria-expanded', 'true');
    expect(MEETING_KINDS).toHaveLength(23);
    const list = document.getElementById('meeting-kinds-list')!;
    for (const k of MEETING_KINDS) expect(list).toHaveTextContent(k.label);
    expect(screen.queryByText('Another meeting')).toBeNull();
  });
});

describe('splitAfterWhyList', () => {
  it('cuts right after the Why list', () => {
    const html = '<h2>Who</h2><ul><li>a</li></ul><h2>Why</h2><p>x</p><ul><li>b</li></ul><p>y</p><h2>How</h2>';
    expect(splitAfterWhyList(html)).toEqual({ before: '<h2>Who</h2><ul><li>a</li></ul><h2>Why</h2><p>x</p><ul><li>b</li></ul>', after: '<p>y</p><h2>How</h2>', matched: true });
  });
  it('also cuts after a numbered Why list', () => {
    expect(splitAfterWhyList('<h2>Why</h2><ol><li>b</li></ol><p>y</p>').before).toBe('<h2>Why</h2><ol><li>b</li></ol>');
  });
  it.each(['<h2>Who</h2><ul><li>a</li></ul>', '<h2>Why</h2><p>x</p><h2>How</h2><ul><li>c</li></ul>'])('no Why list: no split (%s)', (html) => {
    expect(splitAfterWhyList(html)).toEqual({ before: html, after: '', matched: false });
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
