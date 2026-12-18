/**
 * @file call-role-card.tsx
 * @description P1857 round 4, D51 and D52: the role card on a call's pictures. One card per role, the same for everyone who
 * sees it (the wearer, the other person, anyone watching): the role's name, then that role's own job, in white on the
 * card's own colour. Never "I am", never "Your job", no white panel.
 *
 * Round 5, D62 (founder: "why so much empty space? Maybe bigger font?"): the words are as large as the card's room takes, 12
 * to 20 px, measured rather than listed per screen size. The size is the one at which BOTH roles' words fit, so the two
 * cards of a pair read alike, and where the longer job does not fit at 12 px both show the role alone.
 * /game keeps the printed card (prep/RoleCards.tsx); this is the call tiles' own variant.
 */
import { useLayoutEffect, useState, type CSSProperties } from 'react';
import type { RoleCardId, RoleCardSide } from '@/app/prototypes/events/prep/RoleCards';
import { cn } from '@/lib/utils';
import { callRoleCardSide } from './call-stage-listening';
import { useRoom } from './picture-fit';

const SMALLEST = 12;
const LARGEST = 20;
const PAD = 8;
const LINE = 1.25;
const LOOSEST_LINE = 1.7;
/** From this height a card's words take at least half of it. */
const TALL = 160;

/** Where the card stands: `beside` a phone's picture, filling its place; in the `corner` of a desktop's, as wide as its
 *  words need, at most 56% of the picture's width and a third of its height (so never over its centre). */
type Place = 'beside' | 'corner';
interface Look { size: number; line: number; roleOnly: boolean }

const ROLES: RoleCardId[] = ['speaker', 'listener'];

/** The card's words as they will be drawn, off screen, to ask how much room they take. */
function probeOf(side: RoleCardSide, size: number, roleOnly: boolean): HTMLDivElement {
  const el = document.createElement('div');
  el.setAttribute('aria-hidden', 'true');
  Object.assign(el.style, { position: 'absolute', left: '0', top: '0', visibility: 'hidden', boxSizing: 'border-box', padding: `${PAD * 0.75}px ${PAD}px`, fontSize: `${size}px` });
  const role = el.appendChild(document.createElement('p'));
  Object.assign(role.style, { fontWeight: '800', lineHeight: '1', letterSpacing: '0.025em' });
  role.textContent = side.role;
  if (roleOnly) return el;
  const job = el.appendChild(document.createElement('div'));
  Object.assign(job.style, { fontWeight: '600', lineHeight: String(LINE), marginTop: '0.25em' });
  for (const line of side.job) job.appendChild(document.createElement('p')).textContent = line;
  return el;
}

interface Measured { fits: boolean; lines: number }

function measure(room: HTMLElement, side: RoleCardSide, size: number, max: { width: number; height: number }, place: Place, roleOnly = false): Measured {
  const el = room.appendChild(probeOf(side, size, roleOnly));
  if (place === 'beside') el.style.width = `${max.width}px`;
  else Object.assign(el.style, { width: 'max-content', maxWidth: `${max.width}px` });
  const job = el.children[1] as HTMLElement | undefined;
  const result = { fits: el.scrollWidth <= el.clientWidth && el.offsetHeight <= max.height, lines: job ? Math.round(job.offsetHeight / (size * LINE)) : 0 };
  el.remove();
  return result;
}

function lookFor(room: HTMLElement, side: RoleCardSide, place: Place): Look {
  const { clientWidth, clientHeight } = room;
  if (clientWidth === 0 || clientHeight === 0) return { size: SMALLEST, line: LINE, roleOnly: false };
  const max = place === 'beside' ? { width: clientWidth, height: clientHeight } : { width: Math.floor(clientWidth * 0.56), height: Math.floor(clientHeight * 0.33) };
  const largest = (roleOnly: boolean) => {
    for (let size = LARGEST; size >= SMALLEST; size -= 0.5) {
      if (ROLES.every((id) => measure(room, callRoleCardSide(id), size, max, place, roleOnly).fits)) return size;
    }
    return null;
  };
  const size = largest(false);
  if (size === null) return { size: largest(true) ?? SMALLEST, line: LINE, roleOnly: true };
  if (place === 'corner' || max.height < TALL) return { size, line: LINE, roleOnly: false };
  // The longest word holds the size down on a narrow card: the lines then stand further apart, to fill at least half of it.
  const { lines } = measure(room, side, size, max, place);
  const wanted = (max.height / 2 - size * 1.25) / (Math.max(1, lines) * size);
  return { size, line: Math.min(LOOSEST_LINE, Math.max(LINE, wanted)), roleOnly: false };
}

export function CallRoleCard({ side, place }: { side: RoleCardSide; place: Place }) {
  const [ref, room] = useRoom<HTMLDivElement>();
  const [look, setLook] = useState<Look>({ size: SMALLEST, line: LINE, roleOnly: false });
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    let live = true;
    const read = () => {
      if (!live) return;
      const next = lookFor(el, side, place);
      setLook((was) => (was.size === next.size && was.line === next.line && was.roleOnly === next.roleOnly ? was : next));
    };
    read();
    // A font that arrives later is wider or narrower than the one measured with.
    void document.fonts?.ready?.then(read);
    return () => { live = false; };
    // `side` is a new object on every render; its id says which card it is.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ref, room, side.id, place]);

  const text: CSSProperties = { fontSize: look.size };
  const card = (
    <div data-testid={`role-card-${side.id}`} className={cn('flex items-stretch overflow-hidden rounded-lg text-left text-white shadow-md', place === 'beside' && 'h-full w-full')} style={{ backgroundColor: side.color }}>
      {look.roleOnly ? (
        <p data-testid="tile-role-only" className="w-full self-center px-2 py-1.5 font-extrabold leading-none" style={text}>{side.role}</p>
      ) : (
        <div data-testid="role-card-full" className="flex w-full flex-col px-2 py-1.5" style={text}>
          <span className="shrink-0 font-extrabold leading-none tracking-wide">{side.role}</span>
          <div data-testid="role-card-job" className="mt-[0.25em] flex min-h-0 flex-1 flex-col justify-evenly font-semibold" style={{ lineHeight: look.line }}>
            {side.job.map((line) => <p key={line}>{line}</p>)}
          </div>
        </div>
      )}
    </div>
  );
  if (place === 'beside') return <div ref={ref} className="absolute inset-0">{card}</div>;
  return (
    <div ref={ref} className="pointer-events-none absolute inset-0">
      <div data-testid="tile-role-card" className="absolute bottom-2 right-2 flex max-w-[56%]">{card}</div>
    </div>
  );
}
