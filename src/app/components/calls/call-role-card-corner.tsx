/**
 * @file call-role-card-corner.tsx
 * @description P1857 round 6, D86: the role card in the bottom-right corner of a desktop picture. The two cards of a pair
 * have one width and one height, and their lines are broken for that width so no card has an empty strip beside its text
 * (role-card-fit.ts). Each line is its own block that does not wrap; a line wider than the card, as before the font has
 * loaded, is allowed to wrap rather than be cut.
 */
import { useContext, useLayoutEffect, useRef, useState } from 'react';
import type { RoleCardSide } from '@/app/prototypes/events/prep/RoleCards';
import { useRoom } from './picture-fit';
import { SMALLEST } from './role-card-fit';
import { RolePairContext, usePairFit } from './role-card-pair';

export function CornerRoleCard({ side }: { side: RoleCardSide }) {
  const shared = useContext(RolePairContext);
  // Without a pair around it (a card on its own) the card is a pair of one.
  const own = usePairFit(shared === null);
  const pair = shared ?? own;
  const [ref, room] = useRoom<HTMLDivElement>();
  const cardRef = useRef<HTMLDivElement>(null);
  const [overflow, setOverflow] = useState<{ fit: unknown; wrap: boolean }>({ fit: null, wrap: false });
  const { register } = pair;

  useLayoutEffect(() => {
    const font = ref.current ? getComputedStyle(ref.current).fontFamily : '';
    register(side.id, { room, side, font });
    // `side` is a new object on every render; its id says which card it is.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [register, room.width, room.height, side.id, ref]);
  useLayoutEffect(() => () => register(side.id, null), [register, side.id]);

  const mine = pair.fit ? { fit: pair.fit.fit, lines: pair.fit.fit.lines[pair.fit.indexOf[side.id] ?? 0] ?? [] } : null;
  useLayoutEffect(() => {
    const el = cardRef.current;
    if (!mine || !el) return;
    setOverflow({ fit: mine.fit, wrap: el.scrollWidth > el.clientWidth + 1 });
  }, [mine?.fit]); // eslint-disable-line react-hooks/exhaustive-deps
  const loose = overflow.fit === mine?.fit && overflow.wrap;

  const box = mine ? { width: mine.fit.width, height: mine.fit.height, fontSize: mine.fit.size } : { fontSize: SMALLEST };
  const roleOnly = mine?.fit.roleOnly ?? false;
  return (
    <div ref={ref} className="pointer-events-none absolute inset-0">
      <div data-testid="tile-role-card" className="absolute bottom-2 right-2 flex max-w-[56%]">
        <div ref={cardRef} data-testid={`role-card-${side.id}`} className="flex items-stretch overflow-hidden rounded-lg text-left text-white shadow-md" style={{ backgroundColor: side.color, ...(mine ? { width: box.width, height: box.height } : {}) }}>
          {roleOnly ? (
            <p data-testid="tile-role-only" className="w-full self-center whitespace-nowrap px-2 py-1.5 font-extrabold leading-none" style={{ fontSize: box.fontSize }}>{side.role}</p>
          ) : (
            <div data-testid="role-card-full" className="flex w-full flex-col px-2 py-1.5" style={{ fontSize: box.fontSize }}>
              <span className="shrink-0 whitespace-nowrap font-extrabold leading-none tracking-wide">{side.role}</span>
              <div data-testid="role-card-job" className="mt-[0.25em] flex min-h-0 flex-1 flex-col justify-evenly font-semibold" style={{ lineHeight: 1.25 }}>
                {(mine ? mine.lines : side.job.map((s) => [s])).map((sentence) => (
                  <p key={sentence.join(' ')}>
                    {sentence.map((line, i) => (
                      <span key={line}>
                        {i > 0 && ' '}
                        <span className={loose || !mine ? 'block' : 'block whitespace-nowrap'}>{line}</span>
                      </span>
                    ))}
                  </p>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
