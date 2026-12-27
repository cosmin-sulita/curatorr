import clsx from 'clsx';
import { motion } from 'motion/react';
import { Img, PICTURE, sized } from '../../components/ui';
import { cardPosters, yearFacts } from '../../lib/year';
import type { CardProps } from './cards';
import { useMoves } from './moves';

/** A hole punched in its edge, half of it outside: the screen's own color, with the ticket's outline. */
const PUNCHED = 'absolute size-7 -translate-1/2 rounded-full bg-ink ring-1 ring-line ring-inset';

/**
 * The year in short to end on, as the cinema ticket of the app's logo. It fits the screen, so a screenshot keeps it. Its
 * stub hangs below, or beside where there's room.
 */
export function Ticket({ review: r }: CardProps) {
  const { rise, deal } = useMoves();
  const posters = cardPosters('ticket', r);
  return (
    <motion.div
      {...deal(0)}
      className={clsx(
        'mx-auto max-w-sm overflow-hidden rounded-3xl bg-surface shadow-2xl shadow-black/50 ring-1 ring-line ring-inset',
        'sm:max-w-lg beside:grid beside:max-w-none beside:grid-cols-2 short:grid-cols-[2fr_3fr]',
      )}
    >
      <div>
        {posters.length > 0 && (
          <div
            className={clsx(
              'flex h-40 sm:h-52 low:h-28 beside:h-[min(14rem,30vh)]',
              // Gone before the words begin, which stay readable over white posters too.
              '[mask-image:linear-gradient(to_bottom,black_25%,transparent_80%)]',
            )}
            aria-hidden
          >
            {posters.map((src) => (
              <Img key={src} src={sized(src, PICTURE.grid)} className="min-w-0 flex-1 object-cover" />
            ))}
          </div>
        )}
        <h2 className={clsx('relative px-6 lg:px-10 beside:pb-5', posters.length > 0 ? '-mt-10 lg:-mt-12' : 'pt-6')}>
          <motion.span {...rise(3)} className="block font-semibold text-fg/85 lg:text-xl">
            {r.soFar ? 'Your year so far' : 'Your year'}
          </motion.span>
          <motion.span {...rise(4)} className="font-display block text-8xl low:text-7xl beside:text-[min(10rem,18vh)]">
            {r.year}
          </motion.span>
        </h2>
      </div>
      {/* Where the stub tears off. */}
      <div
        className={clsx(
          'relative mt-4 border-t-2 border-dashed border-white/20',
          'beside:mt-0 beside:content-center beside:border-t-0 beside:border-l-2',
        )}
      >
        <span className={clsx(PUNCHED, 'top-0 left-0')} />
        <span className={clsx(PUNCHED, 'top-0 left-full beside:top-full beside:left-0')} />
        <dl className="grid grid-cols-2 gap-4 p-6 low:gap-y-3 low:py-4 lg:gap-y-7 lg:p-10 short:gap-y-2 short:px-6 short:py-3">
          {yearFacts(r).map(({ label, value }, i) => (
            <motion.div key={label} {...rise(5 + i)} className="min-w-0">
              <dt className="text-sm text-muted">{label}</dt>
              <dd className="line-clamp-2 leading-snug font-semibold lg:text-xl">{value}</dd>
            </motion.div>
          ))}
        </dl>
      </div>
    </motion.div>
  );
}
