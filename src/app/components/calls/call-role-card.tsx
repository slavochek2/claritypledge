/**
 * @file call-role-card.tsx
 * @description P1857 round 3, D41: the role card on a call's pictures. The printed lanyard card's job lines are written
 * for the person facing the wearer, so reading your own card ("I am Speaker, your job: explain back what I mean") gave
 * you the other person's job. On the call screen each card says only what its reader needs (founder: "we just highlight
 * your job on the other person's card. They don't need to say I am"):
 * - the other person's card: their role, and "Your job: …" highlighted and large; never "I am";
 * - your own card: "I am" and your role, large; no job;
 * - someone watching the round: the role alone.
 * /game keeps the printed card (prep/RoleCards.tsx); this is the call tiles' own variant.
 */
import type { RoleCardSide } from '@/app/prototypes/events/prep/RoleCards';
import { LISTENING_GAME_UI } from '@/app/pages/chat/call/call-listening-copy';
import { cn } from '@/lib/utils';
import type { CardViewer } from './call-stage-listening';

/** D24 (review round 1, Opus): a phone row too low for the job shows the role alone. Measured on the round-2 card (the
 *  job needs 94 px on a card 139 px wide or more, 106 px on a 320 px phone's 129 px card); the D41 card is no taller. */
const JOB_FITS = {
  show: '[@container(min-height:96px)_and_(min-width:136px)]:flex [@container(min-height:108px)]:flex',
  hide: '[@container(min-height:96px)_and_(min-width:136px)]:hidden [@container(min-height:108px)]:hidden',
};

/** The same rule in a desktop picture's corner, where the card is 56% of the picture's width (300 px at most) and may take
 *  a third of its height (D41). Measured on both jobs, the longer counting (round 3 review, Gemini): 60 px on a card
 *  234 px wide or more, 76 px from 217, 92 px from 134; so, with 2 px to spare, a picture 420 x 189, 390 x 237 or
 *  242 x 285. Two pictures side by side with the panel open are 426 x 240 at 1280 px (the job fits) and 299 x 168 at
 *  1024 px, where the job was cut; there the card shows the role alone. */
const CORNER_JOB_FITS = {
  show: '[@container(min-width:420px)_and_(min-height:189px)]:flex [@container(min-width:390px)_and_(min-height:237px)]:flex [@container(min-width:242px)_and_(min-height:285px)]:flex',
  hide: '[@container(min-width:420px)_and_(min-height:189px)]:hidden [@container(min-width:390px)_and_(min-height:237px)]:hidden [@container(min-width:242px)_and_(min-height:285px)]:hidden',
};

/** Large: "I am" over the role. A phone row's card (not large) is one line, as tall as the other person's role alone, so a
 *  row too low for the job cuts neither (a 320 x 568 group pair is two rows of about 28 px). */
function IAm({ side, large }: { side: RoleCardSide; large: boolean }) {
  if (!large) {
    return (
      <span className="block whitespace-nowrap leading-none">
        <span className="mr-1 text-[10px] font-bold uppercase tracking-wide">{LISTENING_GAME_UI.cardIAm}</span>
        <span className="text-xs font-extrabold tracking-tight">{side.role}</span>
      </span>
    );
  }
  return (
    <>
      <span className="block text-[10px] font-bold uppercase leading-none tracking-wide">{LISTENING_GAME_UI.cardIAm}</span>
      <span className="mt-0.5 block text-lg font-extrabold leading-none tracking-tight">{side.role}</span>
    </>
  );
}

/** The other person's card: their role small, then your job large on a white panel in their card's colour, "Your job:"
 *  leading its first line so the job takes as few lines as it can (a desktop picture beside an open panel is 240 px high,
 *  and the card may take a third of it). */
function TheirJob({ side, className }: { side: RoleCardSide; className?: string }) {
  return (
    <div className={cn('flex-col gap-0.5 p-1', className)}>
      <span className="px-1 text-[10px] font-extrabold leading-none tracking-wide">{side.role}</span>
      <div data-testid="role-card-your-job" className="rounded-md bg-white px-1.5 py-1 text-[12px] font-semibold leading-4 text-neutral-900">
        {side.job.map((line, i) => (
          <p key={line}>
            {i === 0 && <span className="mr-1 text-[10px] font-extrabold uppercase tracking-wide" style={{ color: side.color }}>{LISTENING_GAME_UI.cardYourJob}</span>}
            {line}
          </p>
        ))}
      </div>
    </div>
  );
}

/** `fit`: a phone row's card, which falls back to the role alone (with "I am" on yours) when the row is too low.
 *  `corner`: a desktop picture's corner card, whose job falls back to the role alone when the picture is too small
 *  (CORNER_JOB_FITS); your own card and a watcher's keep their desktop size there. */
export function CallRoleCard({ side, viewer, fit = false, corner = false }: { side: RoleCardSide; viewer: CardViewer; fit?: boolean; corner?: boolean }) {
  const shell = 'w-full overflow-hidden rounded-lg text-left text-white shadow-md';
  const bg = { backgroundColor: side.color };
  if (viewer !== 'theirs') {
    return (
      <p data-testid={`role-card-${side.id}`} data-viewer={viewer} className={cn(shell, 'self-center px-2', fit ? 'py-1' : 'py-1.5')} style={bg}>
        {viewer === 'mine' ? <IAm side={side} large={!fit} /> : <span className={cn('block font-extrabold leading-none tracking-tight', fit ? 'text-xs' : 'text-base')}>{side.role}</span>}
      </p>
    );
  }
  if (!fit && !corner) return <div data-testid={`role-card-${side.id}`} data-viewer={viewer} className={shell} style={bg}><TheirJob side={side} className="flex" /></div>;
  const fits = fit ? JOB_FITS : CORNER_JOB_FITS;
  return (
    <div data-testid={`role-card-${side.id}`} data-viewer={viewer} className={cn(shell, 'flex items-stretch')} style={bg}>
      <TheirJob side={side} className={cn('hidden w-full', fits.show)} />
      <p data-testid="tile-role-only" className={cn('w-full self-center px-2 font-extrabold leading-none', fit ? 'py-1 text-xs' : 'py-1.5 text-base', fits.hide)}>{side.role}</p>
    </div>
  );
}
