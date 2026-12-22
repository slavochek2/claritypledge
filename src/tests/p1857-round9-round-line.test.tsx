/**
 * @file p1857-round9-round-line.test.tsx
 * @description P1857 round 9, D117: the watcher's line is one line. A phone shows the two first names alone, each cut by
 * itself, " and " whole; from lg up the full sentence, cut with an ellipsis. A screen reader hears the sentence once, at
 * every size. jsdom has no layout, so the breakpoints are pinned by class.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';

vi.mock('@/app/components/calls/room/RemindRolesButton', () => ({ RemindRolesButton: () => <span data-testid="remind-roles" /> }));

import { RoundLine } from '@/app/components/calls/room/RoundLine';
import { LISTENING_GAME_UI } from '@/app/pages/chat/call/call-listening-copy';

afterEach(cleanup);

const A = 'Maximiliana';
const B = 'Bartholomew';
const sentence = LISTENING_GAME_UI.othersRound(A, B);

function show() {
  const round = { id: 'r1', speakerId: 'u1', listenerId: 'u2', threadRootId: 't1' };
  const game = { authorNames: { u1: `${A} Lovelace`, u2: `${B} Okri` }, listening: {}, openThreadInCall: vi.fn() };
  return render(<RoundLine round={round as never} game={game as never} userId="u3" />);
}

describe("D117: the watcher's line", () => {
  it('below lg: the two first names, each its own truncating element; " and " never shrinks', () => {
    show();
    const names = screen.getAllByTestId('call-round-line-name');
    expect(names.map((n) => n.textContent)).toEqual([A, B]);
    for (const n of names) expect(n.className.split(' ')).toEqual(expect.arrayContaining(['min-w-0', 'truncate', 'flex-1', 'max-w-max']));
    const and = names[0]!.nextElementSibling!;
    expect(and.textContent).toBe(' and ');
    expect(and.className).toContain('shrink-0');
    expect(names[0]!.parentElement!.className.split(' ')).toEqual(expect.arrayContaining(['flex', 'lg:hidden']));
  });

  it('from lg up: the full sentence on one line with an ellipsis', () => {
    show();
    const wide = screen.getByTestId('call-round-line-text').firstElementChild!;
    expect(wide.textContent).toBe(sentence);
    expect(wide.className.split(' ')).toEqual(expect.arrayContaining(['hidden', 'truncate', 'lg:block']));
    expect(screen.getByTestId('call-round-line').innerHTML).not.toContain('line-clamp');
  });

  it('a screen reader hears the sentence once: the visible names are hidden from it', () => {
    show();
    const visible = screen.getByTestId('call-round-line-text');
    expect(visible).toHaveAttribute('aria-hidden', 'true');
    const heard = screen.getByTestId('call-round-line').querySelector('.sr-only')!;
    expect(heard.textContent).toBe(sentence);
    expect(visible.contains(heard)).toBe(false);
    expect(screen.getByTestId('call-see-round').className).toContain('shrink-0');
  });
});
