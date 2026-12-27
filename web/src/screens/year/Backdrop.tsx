import type { YearReview } from '@curatorr/shared';
import clsx from 'clsx';
import { AnimatePresence, motion, useReducedMotionConfig } from 'motion/react';
import { Img, PICTURE, sized } from '../../components/ui';
import { cardGlow, cardPosters, WALL, type YearCard } from '../../lib/year';

/** The wall's columns, of which phones show four. */
const COLUMNS = 6;
const ROWS = WALL / COLUMNS;

/** Behind the opening, a wall of the year's posters. Behind the others, the light of a poster they show. */
export function Backdrop({ card, review }: { card: YearCard; review: YearReview }) {
  const wall = card === 'opening' ? cardPosters(card, review) : [];
  const glow = cardGlow(card, review);
  return (
    <div className="absolute inset-0" aria-hidden>
      <AnimatePresence>
        {wall.length > 0 && (
          <motion.div
            key="wall"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            // Quicker than it came: the next card's words are already over it.
            exit={{ opacity: 0, transition: { duration: 0.3 } }}
            transition={{ duration: 0.6 }}
            className="absolute inset-0"
          >
            <Wall posters={wall} />
          </motion.div>
        )}
        {glow && (
          <motion.div
            key={glow}
            initial={{ opacity: 0 }}
            // As bright as words in fg/85 and the charts' columns can stand over a white poster.
            animate={{ opacity: 0.2 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.6 }}
            className="absolute inset-0"
          >
            <Img
              src={sized(glow, PICTURE.grid)}
              className="size-full scale-125 bg-transparent object-cover blur-3xl saturate-150"
            />
            <div className="absolute inset-x-0 top-0 h-1/3 bg-linear-to-b from-ink" />
            <div className="absolute inset-x-0 bottom-0 h-2/5 bg-linear-to-t from-ink" />
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

/** Its columns glide in from above and below, and come to rest within five seconds. */
function Wall({ posters }: { posters: string[] }) {
  const still = useReducedMotionConfig();
  return (
    <>
      <div className="absolute -inset-x-1/6 -top-1/6 grid -rotate-6 grid-cols-4 gap-3 md:grid-cols-6 md:gap-4">
        {Array.from({ length: COLUMNS }, (_, column) => (
          <motion.div
            key={column}
            initial={!still && { transform: `translateY(${column % 2 ? -16 : 16}%)` }}
            animate={{ transform: 'translateY(0%)' }}
            transition={{ duration: 4.5, ease: [0.16, 1, 0.3, 1] }}
            className={clsx('grid content-start gap-3 md:gap-4', column >= 4 && 'max-md:hidden')}
          >
            {Array.from({ length: ROWS }, (_, row) => (
              <Img
                key={row}
                src={sized(posters[(column * ROWS + row) % posters.length]!, PICTURE.grid)}
                className="aspect-[2/3] w-full rounded-xl object-cover"
              />
            ))}
          </motion.div>
        ))}
      </div>
      <div className="absolute inset-0 bg-linear-to-t from-ink from-30% via-ink/75 via-55% to-ink/25" />
      {/* The name and ✕ stay readable over whichever poster is up there, below a notch too. */}
      <div className="absolute inset-x-0 top-0">
        <div className="bg-ink pt-safe pb-14" />
        <div className="h-26 bg-linear-to-b from-ink" />
      </div>
    </>
  );
}
