/**
 * @file HikeSections.tsx
 * @description P1403 — the four Social Hike sections on the event detail page.
 * Each renders null when its data is absent, so every section hides independently
 * and an old hike with none of them renders today's page.
 */
import { useLanguage } from '@/i18n/use-language';
import { t } from '@lingui/core/macro';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import { ChevronLeft, ChevronRight, Repeat, MoveHorizontal, Map as MapIcon, PlayIcon } from 'lucide-react';
import type { SeriesPhoto, SeriesReview } from '@/app/types';
import { safeLinkHref } from '../location-utils';
import { PersonAvatar } from '@/components/ui/person-avatar';
import { PUBLIC_MEDIA_ORIGIN, isPublicMediaVideo, isPublicMediaImage } from '@/lib/public-media';
import { VideoLightbox } from '@/app/components/shared/video-lightbox';
import { profilePath as profileAddress } from '@/lib/profile-path';
import {
  HIKE_LABELS,
  extractRouteGeometry,
  formatDistanceKm,
  parseHikeDetails,
  projectRoute,
  safeInternalPath,
} from './hike-utils';

// ---------------------------------------------------------------------------
// Stats strip
// ---------------------------------------------------------------------------

export function HikeStatsStrip({ details }: { details: unknown }) {
  useLanguage();
  const stats = parseHikeDetails(details);
  if (!stats) return null;
  const L = HIKE_LABELS.stats;

  // Founder 2026-10-04 ("nice!" on AllTrails): big number, small unit, label underneath; route
  // type as an icon. No box, no link, no "to trail" walk (the description already says it).
  const items: { key: string; label: string; value: ReactNode }[] = [];
  const num = (n: ReactNode, unit: string) => <>{n}<span className="ml-0.5 text-sm font-medium">{unit}</span></>;
  const km = (n: number) => formatDistanceKm(n).replace(/ km$/, '');
  // P1740: "9 or 14 km" — real spaces (copy-paste, screen readers), the joining word small like
  // the unit so the numbers carry the weight, and no wrap inside the value.
  const pair = (a: string, b: string) => <span className="whitespace-nowrap">{a}<span data-testid="hike-or" className="text-sm font-medium">{` ${L.or} `}</span>{b}</span>;
  const options = stats.distanceOptionsKm;
  if (options) items.push({ key: 'distance', label: L.distance, value: num(pair(km(options[0]), km(options[1])), t`km`) });
  else if (stats.distanceKm !== undefined) items.push({ key: 'distance', label: L.distance, value: num(km(stats.distanceKm), t`km`) });
  if (stats.elevationGainM !== undefined) items.push({ key: 'elevation', label: L.elevation, value: num(String(Math.round(stats.elevationGainM)), t`m`) });
  if (stats.walkTimeText) {
    const m = stats.walkTimeText.match(/^(.*?)\s*(h|hr|hrs|hours?)$/i);
    const two = m?.[1]?.match(/^(\S+)\s+or\s+(\S+)$/i);
    items.push({ key: 'walkTime', label: L.walkTime, value: two ? num(pair(two[1], two[2]), 'h') : m?.[1] ? num(m[1], 'h') : stats.walkTimeText });
  }
  if (stats.routeType) {
    const Icon = /loop/i.test(stats.routeType) ? Repeat : MoveHorizontal;
    items.push({ key: 'routeType', label: stats.routeType, value: <Icon className="h-7 w-7" aria-hidden="true" /> });
  }
  // Difficulty sits on the line under the title (like AllTrails' "Hard · place"), not here.
  if (items.length === 0) return null;
  const hasPair = Boolean(options) || /\S\s+or\s+\S/i.test(stats.walkTimeText ?? '');

  return (
    // A "9 or 14" pair is too wide for a quarter of a phone row: wrap to 2 × 2 below sm.
    <dl data-testid="hike-stats" className={`grid ${hasPair ? 'grid-cols-2 gap-y-4' : 'grid-cols-4'} gap-x-3 mb-5 sm:flex sm:gap-x-10`}>
      {items.map(({ key, label, value }) => (
        <div key={key} className="min-w-0 flex flex-col-reverse" data-stat={key}>
          <dt className="text-xs text-muted-foreground whitespace-nowrap">{label}</dt>
          <dd className="h-8 flex items-end text-xl min-[400px]:text-2xl leading-none font-bold tracking-tight text-foreground whitespace-nowrap">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

// ---------------------------------------------------------------------------
// Organizer line — "Organized by <group>"
// ---------------------------------------------------------------------------

/** P1517 amendment 4: the group name links to its /groups/<slug> page. P1518: nothing else on the line. */
export function HikeOrganizerLine({ organizer }: {
  organizer: { name: string; slug?: string | null };
}) {
  useLanguage();
  const groupPath = organizer.slug ? safeInternalPath(`/groups/${encodeURIComponent(organizer.slug)}`) : undefined;
  return (
    <p className="-mt-2 mb-4 text-sm text-muted-foreground" data-testid="hike-organizer">
      {HIKE_LABELS.organizedBy}{' '}
      {groupPath
        ? <Link to={groupPath} className="font-medium text-foreground underline underline-offset-2">{organizer.name}</Link>
        : <span className="font-medium text-foreground">{organizer.name}</span>}
    </p>
  );
}

// ---------------------------------------------------------------------------
// "From past hikes" photo strip
// ---------------------------------------------------------------------------

/** Only the public media host (P1385) — the one image host prod CSP allows for curated media. */
function isAllowedPhotoUrl(url: string): boolean {
  return url.startsWith(`${PUBLIC_MEDIA_ORIGIN}/`);
}

export function PastHikePhotos({ photos, mapUrl, onOpenImage }: { photos: SeriesPhoto[]; mapUrl?: string; onOpenImage?: (src: string, alt: string) => void }) {
  useLanguage();
  // P1517: a video row needs a bucket mp4 AND a bucket poster; anything else is dropped like a bad photo.
  const [playing, setPlaying] = useState<SeriesPhoto | null>(null);
  const shown = photos.filter(p => p.mediaType === 'video'
    ? isPublicMediaVideo(p.storageUrl) && isPublicMediaImage(p.posterUrl)
    : isAllowedPhotoUrl(p.storageUrl));
  // Founder 2026-10-20: the strip starts with a photo; videos mix in after it, never first.
  const firstPhoto = shown.findIndex(p => p.mediaType !== 'video');
  if (firstPhoto > 0) shown.unshift(...shown.splice(firstPhoto, 1));
  const mapTile = mapUrl && isAllowedPhotoUrl(mapUrl) ? mapUrl : undefined;
  if (shown.length === 0 && !mapTile) return null;

  // Founder 2026-10-04: like AllTrails, the route map sits in the gallery as the second tile
  // (first when there is at most one photo). One flat list, one key per item.
  type Tile = { kind: 'photo'; photo: SeriesPhoto } | { kind: 'map'; src: string };
  const tiles: Tile[] = shown.map(photo => ({ kind: 'photo', photo }));
  if (mapTile) tiles.splice(Math.min(1, tiles.length), 0, { kind: 'map', src: mapTile });

  return (
    // w-0 min-w-full: the section takes the column's width but contributes no
    // min-content, so the scroller can never widen the page (no horizontal page scroll).
    <section data-testid="hike-photos" aria-label={HIKE_LABELS.photos} className="w-0 min-w-full mb-3">
      <h2 className="sr-only">{HIKE_LABELS.photos}</h2>
      <ul className="flex gap-2 overflow-x-auto snap-x snap-mandatory overscroll-x-contain pb-2">
        {tiles.map(tile => tile.kind === 'map' ? (
          <li key="route-map" className="snap-start flex-shrink-0 w-[62%] sm:w-56">
            <a href="#hike-route" className="relative block aspect-[4/3] w-full overflow-hidden rounded-lg bg-muted">
              <img src={tile.src} alt={t`Route map`} loading="lazy" decoding="async" className="h-full w-full object-cover" />
              <span className="absolute bottom-2 left-2 inline-flex items-center gap-1 rounded-full bg-white/90 px-2 py-1 text-xs font-medium text-foreground shadow-sm">
                <MapIcon className="h-3.5 w-3.5" aria-hidden="true" /> {HIKE_LABELS.route}
              </span>
            </a>
          </li>
        ) : tile.photo.mediaType === 'video' ? (
          <li key={tile.photo.id} data-testid="hike-video-tile" className="snap-start flex-shrink-0 w-[62%] sm:w-56">
            <figure>
              {/* Founder 2026-10-20: a clip plays enlarged, never inside the small tile. The tile is
                  poster + play button; the 4:3 box reserves the same height as a photo tile. */}
              <button
                type="button"
                onClick={() => setPlaying(tile.photo)}
                aria-label={t`Play video: ${tile.photo.alt}`}
                className="group relative block aspect-[4/3] w-full overflow-hidden rounded-lg bg-black cursor-pointer"
              >
                <img src={tile.photo.posterUrl} alt={tile.photo.alt} loading="lazy" decoding="async" className="h-full w-full object-cover" />
                <span className="absolute inset-0 flex items-center justify-center">
                  <span className="flex h-14 w-14 items-center justify-center rounded-full bg-black/75 text-white ring-2 ring-white/80 shadow-lg shadow-black/40 transition group-hover:bg-black">
                    <PlayIcon className="h-6 w-6 translate-x-0.5 fill-white" aria-hidden="true" />
                  </span>
                </span>
              </button>
              {tile.photo.credit && (
                <figcaption className="mt-1 text-[11px] text-muted-foreground truncate">{tile.photo.credit}</figcaption>
              )}
            </figure>
          </li>
        ) : (
          <li key={tile.photo.id} className="snap-start flex-shrink-0 w-[62%] sm:w-56">
            <figure>
              {/* Founder 2026-10-04: tap a photo to see it big. Aspect box reserves height. */}
              <button
                type="button"
                onClick={() => onOpenImage?.(tile.photo.storageUrl, tile.photo.alt)}
                aria-label={t`View photo: ${tile.photo.alt}`}
                className="block aspect-[4/3] w-full overflow-hidden rounded-lg bg-muted cursor-zoom-in"
              >
                <img src={tile.photo.storageUrl} alt={tile.photo.alt} loading="lazy" decoding="async" className="h-full w-full object-cover" />
              </button>
              {tile.photo.credit && (
                <figcaption className="mt-1 text-[11px] text-muted-foreground truncate">{tile.photo.credit}</figcaption>
              )}
            </figure>
          </li>
        ))}
      </ul>
      {playing && (
        <VideoLightbox
          src={playing.storageUrl}
          poster={playing.posterUrl!}
          alt={playing.alt}
          open
          onOpenChange={open => { if (!open) setPlaying(null); }}
        />
      )}
    </section>
  );
}

// ---------------------------------------------------------------------------
// Reviews — a swipeable row like the photos (founder 2026-10-04), never a growing list
// ---------------------------------------------------------------------------

export function SeriesReviews({ reviews, heading = HIKE_LABELS.reviews }: { reviews: SeriesReview[]; heading?: string }) {
  useLanguage();
  // Founder P1600: every review reads to its last word, with no tap. Mouse users get arrows, since they cannot swipe.
  const rowRef = useRef<HTMLUListElement>(null);
  const [canScroll, setCanScroll] = useState({ back: false, forward: false });
  const measure = useCallback(() => {
    const row = rowRef.current;
    if (!row) return;
    const back = row.scrollLeft > 1;
    const forward = row.scrollLeft + row.clientWidth < row.scrollWidth - 1;
    setCanScroll(prev => (prev.back === back && prev.forward === forward ? prev : { back, forward }));
  }, []);
  useEffect(() => {
    measure();
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, [measure, reviews.length]);
  const scrollByCard = (direction: 1 | -1) => {
    const row = rowRef.current;
    const card = row?.querySelector('li');
    if (!row || !card) return;
    row.scrollBy({ left: direction * (card.getBoundingClientRect().width + 12), behavior: 'smooth' });
  };
  if (reviews.length === 0) return null;
  const single = reviews.length === 1;
  return (
    <section data-testid="hike-reviews" aria-label={heading} className="not-prose w-0 min-w-full mb-6">
      <div className="mt-8 mb-3 flex items-center justify-between gap-3">
        <h2 className="text-xl font-bold text-foreground">{heading} <span className="font-normal text-muted-foreground">({reviews.length})</span></h2>
        {(canScroll.back || canScroll.forward) && (
          <div className="hidden items-center gap-2 [@media(hover:hover)_and_(pointer:fine)]:flex">
            <Button type="button" variant="outline" size="icon" aria-label={HIKE_LABELS.reviewsPrevious} aria-disabled={!canScroll.back} onClick={() => canScroll.back && scrollByCard(-1)} className={`h-10 w-10 rounded-full ${canScroll.back ? '' : 'opacity-40 hover:bg-transparent'}`}><ChevronLeft className="h-5 w-5" /></Button>
            <Button type="button" variant="outline" size="icon" aria-label={HIKE_LABELS.reviewsNext} aria-disabled={!canScroll.forward} onClick={() => canScroll.forward && scrollByCard(1)} className={`h-10 w-10 rounded-full ${canScroll.forward ? '' : 'opacity-40 hover:bg-transparent'}`}><ChevronRight className="h-5 w-5" /></Button>
          </div>
        )}
      </div>
      <ul ref={rowRef} onScroll={measure} className="flex items-start gap-3 overflow-x-auto snap-x snap-mandatory overscroll-x-contain pb-2 -mr-4 pr-4 sm:mr-0 sm:pr-0">
        {reviews.map(review => {
          // A linked profile wins over the legacy stored path; either must be a safe in-app path.
          const profilePath = safeInternalPath(
            review.author?.slug ? profileAddress(review.author.slug) : review.authorProfilePath,
          );
          const name = review.author?.name ?? review.authorName;
          return (
            <li
              key={review.id}
              data-testid="hike-review"
              className={`snap-start flex-shrink-0 flex flex-col rounded-lg border border-border p-3 ${single ? 'w-full' : 'w-[92%] sm:w-[44%]'}`}
            >
              <figure>
                <span aria-hidden="true" className="block h-6 font-serif text-4xl leading-none text-blue-600/40">“</span>
                <blockquote className="text-[15px] leading-relaxed text-foreground">{review.quote}</blockquote>
              </figure>
              {/* Founder 2026-10-04: the reviewer is a person — their photo (pledge ring when they
                  pledged) and a plain name link, never a button or chip. sm = 40px. */}
              <div className="mt-3 flex items-center gap-2" data-testid="hike-review-author">
                {review.author && <PersonAvatar person={review.author} size="sm" />}
                <span className="text-sm">
                  {profilePath
                    ? <Link to={profilePath} className="font-semibold text-foreground hover:underline underline-offset-2">{name}</Link>
                    : name}
                </span>
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

// ---------------------------------------------------------------------------
// Route map — a pre-rendered terrain image (hike_details.route_map_url) when there is one;
// otherwise an SVG of the stored OSM geometry. No tiles load in the browser, no CSP change.
// ---------------------------------------------------------------------------

const MAP_W = 320;
const MAP_H = 200;

function osmLinkFor(geo: ReturnType<typeof extractRouteGeometry>): string | undefined {
  const p = geo?.start;
  return p ? `https://www.openstreetmap.org/?mlat=${p[1]}&mlon=${p[0]}#map=14/${p[1]}/${p[0]}` : undefined;
}

export function HikeRouteMap({ geojson, details, showHeading = true, onOpenImage }: { geojson: unknown; details?: unknown; showHeading?: boolean; onOpenImage?: (src: string, alt: string) => void }) {
  useLanguage();
  const geo = extractRouteGeometry(geojson);
  const stats = parseHikeDetails(details);
  const imageUrl = stats?.routeMapUrl && isAllowedPhotoUrl(stats.routeMapUrl) ? stats.routeMapUrl : undefined;
  if (!geo && !imageUrl) return null;
  const href = (stats?.routeMapLink && safeLinkHref(stats.routeMapLink)) || osmLinkFor(geo);

  let picture: ReactNode;
  if (imageUrl) {
    picture = <img src={imageUrl} alt={t`Map of the hike route`} loading="lazy" decoding="async" className="!m-0 block w-full aspect-[16/9] object-cover" />;
  } else if (geo) {
    const projected = projectRoute(geo, MAP_W, MAP_H);
    picture = (
      <svg viewBox={`0 0 ${MAP_W} ${MAP_H}`} className="block w-full h-auto max-h-64 bg-muted/40" role="img" aria-label={t`Hike route line`}>
        {projected.paths.map((d, i) => (
          <path key={i} d={d} fill="none" stroke="#2563eb" strokeWidth={3} strokeLinejoin="round" strokeLinecap="round" />
        ))}
        {projected.meet && (
          <g data-marker="meet">
            <circle cx={projected.meet.x} cy={projected.meet.y} r={5} fill="#ffffff" stroke="#1e293b" strokeWidth={2} />
            <text x={projected.meet.x + 9} y={projected.meet.y + 4} fontSize={13} fontWeight={600} fill="#1e293b" paintOrder="stroke" stroke="#ffffff" strokeWidth={3}>{HIKE_LABELS.mapMeet}</text>
          </g>
        )}
        {projected.start && (
          <g data-marker="start">
            <circle cx={projected.start.x} cy={projected.start.y} r={5} fill="#1e293b" />
            <text x={projected.start.x + 9} y={projected.start.y + 4} fontSize={13} fontWeight={600} fill="#1e293b" paintOrder="stroke" stroke="#ffffff" strokeWidth={3}>{HIKE_LABELS.mapStart}</text>
          </g>
        )}
      </svg>
    );
  }

  return (
    <section id="hike-route" data-testid="hike-route" aria-label={HIKE_LABELS.route} className="not-prose mb-6">
      {showHeading && <h2 className="text-xl font-bold text-foreground mt-8 mb-3">{HIKE_LABELS.route}</h2>}
      <figure className="!m-0 rounded-lg border border-border overflow-hidden">
        {imageUrl && onOpenImage
          ? <button type="button" onClick={() => onOpenImage(imageUrl, t`Map of the hike route`)} aria-label={t`View the route map full size`} className="block w-full cursor-zoom-in">{picture}</button>
          : href
            ? <a href={href} target="_blank" rel="noopener noreferrer" aria-label={HIKE_LABELS.openMap} className="block">{picture}</a>
            : picture}
        <figcaption className="flex items-center justify-between gap-2 px-3 py-1.5 text-[11px] text-muted-foreground border-t border-border">
          <span>
            {imageUrl ? t`OpenTopoMap · ` : t`Route data `}
            <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer" className="hover:underline">
              {HIKE_LABELS.osmAttribution}
            </a>
          </span>
          {href && (
            <a href={href} target="_blank" rel="noopener noreferrer" className="text-blue-600 hover:underline whitespace-nowrap">
              {HIKE_LABELS.openMap}
            </a>
          )}
        </figcaption>
      </figure>
    </section>
  );
}
