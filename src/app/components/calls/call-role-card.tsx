/**
 * @file call-role-card.tsx
 * @description P1857 round 4, D51 and D52: the role card on a call's pictures. One card per role, the same for everyone who
 * sees it (the wearer, the other person, anyone watching): the role's name, then that role's own job, in white on the
 * card's own colour. Never "I am", never "Your job", no white panel. A card whose picture or row is too small for the job
 * shows the role alone, and both cards of a pair do, because their pictures are the same size.
 * /game keeps the printed card (prep/RoleCards.tsx); this is the call tiles' own variant.
 */
import type { RoleCardSide } from '@/app/prototypes/events/prep/RoleCards';
import { cn } from '@/lib/utils';

/** D24: a phone row too low for the job shows the role alone. The card is the container, 44% of the row (190 px at most).
 *  Measured with the longer job (the Speaker's) and the role over it, 2 px to spare: the card needs 58 px from 232 px
 *  wide, 74 px from 144 px, 90 px from 132 px and 106 px below that (down to 100 px). A 320 px phone's card is about
 *  129 px wide, so it needs a row 108 px high. */
const JOB_FITS = {
  show: '[@container(min-height:76px)_and_(min-width:144px)]:flex [@container(min-height:92px)_and_(min-width:132px)]:flex [@container(min-height:108px)]:flex',
  hide: '[@container(min-height:76px)_and_(min-width:144px)]:hidden [@container(min-height:92px)_and_(min-width:132px)]:hidden [@container(min-height:108px)]:hidden',
};

/** The same rule in a desktop picture's corner, where the card is 56% of the picture's width (300 px at most) and may take a
 *  third of its height. The picture is the container. The same measurements, turned into the picture's size: the card
 *  fits a picture 415 x 182, 258 x 231, 236 x 279 or 180 x 328. Two pictures side by side with the panel open are
 *  426 x 240 at 1280 px (the job fits) and 299 x 168 at 1024 px (the role alone). */
const CORNER_JOB_FITS = {
  show: '[@container(min-width:415px)_and_(min-height:182px)]:flex [@container(min-width:258px)_and_(min-height:231px)]:flex [@container(min-width:236px)_and_(min-height:279px)]:flex [@container(min-width:180px)_and_(min-height:328px)]:flex',
  hide: '[@container(min-width:415px)_and_(min-height:182px)]:hidden [@container(min-width:258px)_and_(min-height:231px)]:hidden [@container(min-width:236px)_and_(min-height:279px)]:hidden [@container(min-width:180px)_and_(min-height:328px)]:hidden',
};

/** `fit`: a phone row's card, which falls back to the role alone when the row is too low.
 *  `corner`: a desktop picture's corner card, which falls back to the role alone when the picture is too small. Neither:
 *  the job always shows. */
export function CallRoleCard({ side, fit = false, corner = false }: { side: RoleCardSide; fit?: boolean; corner?: boolean }) {
  const responsive = fit || corner;
  const fits = fit ? JOB_FITS : CORNER_JOB_FITS;
  return (
    <div data-testid={`role-card-${side.id}`} className="flex w-full items-stretch overflow-hidden rounded-lg text-left text-white shadow-md" style={{ backgroundColor: side.color }}>
      <div data-testid="role-card-full" className={cn('w-full flex-col gap-0.5 px-2 py-1.5', responsive ? cn('hidden', fits.show) : 'flex')}>
        <span className="text-xs font-extrabold leading-none tracking-wide">{side.role}</span>
        <div data-testid="role-card-job" className="text-[12px] font-semibold leading-4">
          {side.job.map((line) => <p key={line}>{line}</p>)}
        </div>
      </div>
      {responsive && (
        <p data-testid="tile-role-only" className={cn('w-full self-center px-2 font-extrabold leading-none', fit ? 'py-1 text-xs' : 'py-1.5 text-base', fits.hide)}>{side.role}</p>
      )}
    </div>
  );
}
