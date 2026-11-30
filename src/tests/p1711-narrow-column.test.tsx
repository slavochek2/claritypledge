/**
 * P1711 (founder, 2026-11-26): the point card in the call screen's 360 px chat panel overflowed. Its position buttons took
 * the desktop layout from the window width (`sm:`), a 90 px minimum each, on a wide window, so the row ran past the panel
 * and the chat scrolled sideways. Inside NarrowColumn they keep the phone layout: no `sm:` class on the row. jsdom has no
 * layout, so the classes are what is checked here; the fit itself was measured in the browser (row inside a 345 px view).
 */
import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { PositionButtons, type SevenPointCounts } from '@/app/components/shared/PositionButton';
import { NarrowColumn } from '@/app/components/shared/presentational/narrow-column';

const counts: SevenPointCounts = {
  strongly_agree: 1, agree: 2, somewhat_agree: 1, unsure: 1, somewhat_disagree: 0, disagree: 1, strongly_disagree: 0,
};
const buttons = () => <PositionButtons userPosition={null} counts={counts} onPositionClick={() => {}} />;
/** Every class on the row, its wrapper and everything inside it. */
function rowClasses(): string[] {
  const row = screen.getByTestId('agree-group').closest('.inline-flex')!;
  return [row.parentElement!, row, ...row.querySelectorAll('*')].flatMap((e) => [...e.classList]);
}

describe('P1711 position buttons in a narrow column (founder, 2026-11-26)', () => {
  it('control: on their own they take the desktop layout from sm up', () => {
    render(buttons());
    const cls = rowClasses();
    for (const c of ['sm:w-auto', 'sm:flex-initial', 'sm:min-w-[90px]']) expect(cls).toContain(c);
  });
  it('inside NarrowColumn, no window-width class is left on the row, so the phone layout holds', () => {
    render(<NarrowColumn.Provider value>{buttons()}</NarrowColumn.Provider>);
    const cls = rowClasses();
    expect(cls.filter((c) => c.startsWith('sm:'))).toEqual([]);
    expect(cls).toContain('flex-1');
    expect(cls).toContain('min-h-10');
  });
  // Review round 3 (Gemini 5): the large size's label grew with the window width too.
  it('the large size inside NarrowColumn: no window-width class either; control: on its own its label grows from sm', () => {
    const lg = () => <PositionButtons userPosition={null} counts={counts} onPositionClick={() => {}} size="lg" />;
    const own = render(lg());
    expect(rowClasses()).toContain('sm:text-base');
    own.unmount();
    render(<NarrowColumn.Provider value>{lg()}</NarrowColumn.Provider>);
    expect(rowClasses().filter((c) => c.startsWith('sm:'))).toEqual([]);
  });
});
