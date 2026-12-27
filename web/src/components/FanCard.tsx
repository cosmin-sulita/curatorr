import clsx from 'clsx';
import type { MouseEvent, ReactNode } from 'react';
import { Link } from '../lib/router';
import { Img, PICTURE, sized } from './ui';

/** How each poster leans, by how many there are: three fan out like a hand of cards, two lean apart, one stands. */
const TILTS = [[''], ['-rotate-6', 'rotate-6'], ['-rotate-6', 'z-10', 'rotate-6']];

/**
 * Up to three posters, centred in the room three take, so cards stacked above each other line up. `isolate` keeps
 * the middle poster's lift inside the fan, so a loading overlay on the card covers all three. Small posters, at a fan's
 * size (questionPicture in lib/api.ts loads the themes' ones ahead at the same size). `small` ones take an icon's place.
 */
export function PosterFan({ images, small = false }: { images: string[]; small?: boolean }) {
  const shown = images.slice(0, 3).map((src) => sized(src, PICTURE.fan));
  const tilt = TILTS[shown.length - 1] ?? [];
  return (
    <span
      className={clsx('isolate flex shrink-0 items-center justify-center', small ? 'size-11' : '-mr-2 w-30 sm:w-33')}
      aria-hidden
    >
      {shown.map((src, i) => (
        <Img
          key={src}
          src={src}
          className={clsx(
            'shrink-0 rounded-md object-cover shadow-lg shadow-black/50 ring-1 ring-black/40',
            small ? '-mx-2.75 h-12 w-8' : '-mx-2 h-14 w-10 sm:h-16 sm:w-11',
            tilt[i],
          )}
        />
      ))}
    </span>
  );
}

/**
 * A card that opens a list of movies: an icon, a title and a line under it, with posters from the list. Without
 * `to` there's nothing to open (an empty list), and it only says how to fill it.
 */
export function FanCard({
  to,
  onClick,
  icon,
  title,
  subtitle,
  posters = [],
  empty = false,
  className,
}: {
  to?: string;
  /** Before the list opens; `preventDefault` keeps it closed. */
  onClick?: (e: MouseEvent<HTMLAnchorElement>) => void;
  icon: ReactNode;
  title: string;
  subtitle: ReactNode;
  posters?: string[];
  /** There's nothing to open, for good and not just while it loads: the icon dims, so it doesn't look like a link. */
  empty?: boolean;
  className?: string;
}) {
  const content = (
    <>
      <span
        className={clsx(
          'grid size-11 shrink-0 place-items-center rounded-xl bg-raised',
          empty ? 'text-faint' : 'text-indigo-300',
        )}
      >
        {icon}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block leading-snug font-semibold">{title}</span>
        <span className="block text-sm text-balance text-muted">{subtitle}</span>
      </span>
      {posters.length > 0 && <PosterFan images={posters} />}
    </>
  );
  const card = 'flex items-center gap-4 rounded-2xl bg-surface py-3 pr-5 pl-4 ring-1 ring-line';
  return to ? (
    <Link to={to} onClick={onClick} className={clsx(className, card, 'press-row transition hover:bg-raised')}>
      {content}
    </Link>
  ) : (
    <div className={clsx(className, card)}>{content}</div>
  );
}
