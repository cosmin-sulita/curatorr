// How a pick is laid out, for the pick itself and for the movies phones decide between.

/**
 * The poster beside the details, or over them on phones. Desktop leaves room for the backdrop above, but little enough to
 * keep the actions on a laptop screen. A phone held sideways has none to spare.
 */
export const PICK_GRID =
  'grid gap-4 pt-[2vh] sm:gap-5 md:grid-cols-[minmax(0,320px)_1fr] md:items-end md:gap-12 md:pt-[16vh] md:short:grid-cols-[170px_1fr] md:short:items-start md:short:gap-8 md:short:pt-0';

const POSTER = 'mx-auto sm:w-56 sm:max-md:[@media(max-height:700px)]:w-28 md:mx-0 md:w-full';
/** The shorter the phone, the smaller the poster, so the ratings still clear the action bar. */
export const PICK_POSTER = `${POSTER} w-[min(9rem,15.5svh)]`;
/** Over a bar with a single row of buttons, there's room for more. */
export const DECIDE_POSTER = `${POSTER} w-[min(11rem,20svh)]`;

export const PICK_POSTER_IMAGE = 'aspect-[2/3] w-full rounded-2xl object-cover shadow-2xl shadow-black/60 ring-1 ring-white/10';

/** A finger that dragged the poster this far, or let go this fast, swiped it. */
export const swipedBy = ({ offset, velocity }: { offset: { x: number }; velocity: { x: number } }) =>
  offset.x < -110 || velocity.x < -650 ? 'left' : offset.x > 110 || velocity.x > 650 ? 'right' : null;

/** The quiet links under a movie's plot. */
export const LINK =
  'press-dim inline-flex min-h-11 items-center gap-2 text-sm font-medium text-muted transition hover:text-fg';
