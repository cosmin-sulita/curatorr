import { moodById, type YearMovie, type YearReview, type YearReviewResponse } from '@curatorr/shared';
import { useQueryClient } from '@tanstack/react-query';
import clsx from 'clsx';
import { motion } from 'motion/react';
import { useEffect, useRef, useState, type ComponentType, type ReactNode } from 'react';
import { Avatar, Button, Img, PICTURE, sized } from '../../components/ui';
import { yearReviewQuery } from '../../lib/api';
import { plural } from '../../lib/format';
import { TagIcon } from '../../lib/icons';
import { justArrived, navigate } from '../../lib/router';
import {
  busiestMonths,
  LISTED,
  lovedLast,
  monthName,
  moodLabel,
  timesOver,
  watchTime,
  yearUrl,
  type YearCard,
} from '../../lib/year';
import { CountUp, useMoves } from './moves';
import { Ticket } from './Ticket';

export interface CardProps {
  review: YearReview;
  years: YearReviewResponse['years'];
}

export const CARDS: Record<YearCard, ComponentType<CardProps>> = {
  opening: Opening,
  total: Total,
  months: Months,
  moods: Moods,
  together: Together,
  loved: Loved,
  all: Everything,
  ticket: Ticket,
};

/** Words in fg/85 rather than muted: muted ones don't stand out from the light of a white poster. */
const SOFT = 'text-fg/85';

/** The year, and the number of movies. */
const HUGE = 'text-[min(46vw,11rem)] sm:text-[15rem] short:text-8xl';

/** A card's title: a few plain words, and the big ones, a step smaller when there are many. */
function Big({ children, small }: { children: string; small?: string }) {
  const { rise } = useMoves();
  return (
    <h2>
      {small && (
        <motion.span {...rise(0)} className={clsx('mb-2 block text-xl font-semibold short:mb-1 short:text-base', SOFT)}>
          {small}
        </motion.span>
      )}
      <motion.span
        {...rise(1)}
        className={clsx(
          'font-display block text-balance low:text-5xl short:text-4xl',
          children.length > 30 ? 'text-5xl sm:text-7xl' : 'text-[min(3.75rem,15.5vw)] sm:text-8xl beside:text-7xl',
        )}
      >
        {children}
      </motion.span>
    </h2>
  );
}

/** A card's words with its pictures below, or beside them where there's room. */
function Beside({ children, pictures }: { children: ReactNode; pictures: ReactNode }) {
  return (
    <div className="grid gap-7 low:gap-5 beside:grid-cols-2 beside:items-center beside:gap-16 short:gap-10">
      <div className="min-w-0">{children}</div>
      <div className="min-w-0">{pictures}</div>
    </div>
  );
}

function Poster({ movie: m, className }: { movie: YearMovie; className?: string }) {
  const shape = clsx('aspect-[2/3] w-full rounded-xl ring-1 ring-line', className);
  if (!m.posterUrl) {
    return (
      <span className={clsx('grid place-items-center overflow-hidden bg-raised p-2 text-center text-xs text-muted', shape)}>
        {m.title}
      </span>
    );
  }
  return <Img src={sized(m.posterUrl, PICTURE.grid)} alt={m.title} className={clsx('object-cover', shape)} />;
}

function Opening({ review, years }: CardProps) {
  const qc = useQueryClient();
  const { rise } = useMoves();
  const others = years.filter((y) => y.year !== review.year);
  return (
    <>
      <h2>
        <motion.span {...rise(1)} className="block text-xl font-semibold">
          {review.soFar ? 'Your year so far' : 'Your year'}
        </motion.span>
        <motion.span {...rise(2)} className={clsx('font-display -ml-1 block low:text-[min(40vw,9rem)]', HUGE)}>
          {review.year}
        </motion.span>
      </h2>
      <motion.p {...rise(4)} className={clsx('mt-3 text-lg short:mt-1', SOFT)}>
        What you watched, and who with
      </motion.p>
      {others.length > 0 && (
        <motion.div {...rise(5)} className="mt-6 flex flex-wrap items-center gap-2 short:mt-3">
          <span className={clsx('mr-1 text-sm', SOFT)}>Or look back at</span>
          {others.map((y) => (
            <Button
              key={y.year}
              // Loaded as the finger lands, so that year opens at once.
              onPointerDown={() => void qc.prefetchQuery(yearReviewQuery(y.year))}
              onClick={() => !justArrived() && navigate(yearUrl(y.year), { replace: true })}
            >
              {y.year}
            </Button>
          ))}
        </motion.div>
      )}
    </>
  );
}

function Total({ review: r }: CardProps) {
  const { rise, deal } = useMoves();
  const words = (
    <>
      <h2>
        <motion.span {...rise(0)} className={clsx('block text-xl font-semibold', SOFT)}>
          You watched
        </motion.span>
        <motion.span {...rise(1)} className={clsx('font-display -ml-1 block low:text-[min(36vw,8.5rem)]', HUGE)}>
          <CountUp to={r.movies} />
        </motion.span>
        <motion.span {...rise(2)} className="font-display mt-1 block text-5xl sm:text-6xl short:text-3xl">
          movies
        </motion.span>
      </h2>
      <motion.p {...rise(3)} className={clsx('mt-5 text-lg low:mt-4 short:mt-2', SOFT)}>
        That's <strong className="font-semibold text-fg">{watchTime(r.minutes)}</strong> in all.
      </motion.p>
    </>
  );
  if (!r.most) return words;
  return (
    <Beside
      pictures={
        <div className="flex items-center gap-5 lg:gap-8">
          <motion.div {...deal(5, -4)} className="w-26 shrink-0 low:w-20 beside:w-[min(15rem,27vh)]">
            <Poster movie={r.most.movie} className="shadow-xl shadow-black/50" />
          </motion.div>
          <motion.p {...rise(7)} className={clsx('min-w-0 text-lg', SOFT)}>
            <span className="block text-sm">Most watched</span>
            <strong className="line-clamp-3 text-xl font-semibold text-fg lg:text-3xl">{r.most.movie.title}</strong>
            {timesOver(r.most.times)}
          </motion.p>
        </div>
      }
    >
      {words}
    </Beside>
  );
}

/** The movies of each month, as columns: one color, with the number on the busiest only, or on the one pointed at. */
function Months({ review }: CardProps) {
  const { rise, deal, grow } = useMoves();
  const { counts, most, title, line, month: busiest, movies } = busiestMonths(review);
  return (
    <div className="grid gap-x-16 beside:grid-cols-2 beside:items-center short:gap-x-10">
      <div className="min-w-0 beside:self-end">
        <Big>{title}</Big>
        <motion.p {...rise(2)} className={clsx('mt-3 text-lg short:mt-1 short:text-base', SOFT)}>
          {line}
        </motion.p>
      </div>
      <motion.div {...rise(2)} className="mt-8 low:mt-5 beside:row-span-2 beside:mt-0">
        <ol className="flex h-40 items-stretch border-b border-white/25 low:h-30 beside:h-[min(20rem,40vh)]">
          {counts.map((n, month) => (
            <li key={month} className="group relative flex flex-1 flex-col items-center justify-end">
              <span className="sr-only">{`${monthName(month)}: ${plural(n, 'movie')}`}</span>
              <motion.span
                {...rise(4 + month * 0.4)}
                className={clsx('mb-1.5 text-sm font-semibold', n !== most && 'hidden group-hover:block')}
                aria-hidden
              >
                {n}
              </motion.span>
              <motion.span
                {...grow(2 + month * 0.4, 'scaleY')}
                style={{ height: `${(n / most) * 85}%` }}
                className={clsx(
                  'w-3/5 max-w-6 shrink-0 origin-bottom rounded-t',
                  n === most ? 'bg-indigo-200' : 'bg-indigo-400',
                )}
                aria-hidden
              />
            </li>
          ))}
        </ol>
        <div className={clsx('mt-2 flex text-xs', SOFT)} aria-hidden>
          {counts.map((_, month) => (
            <span key={month} className="flex-1 text-center">
              {monthName(month)[0]}
            </span>
          ))}
        </div>
      </motion.div>
      <ul className="mt-6 flex gap-2 low:mt-4 lg:gap-3 beside:self-start short:mt-3" aria-label={monthName(busiest)}>
        {movies.map((m, i) => (
          <motion.li
            key={m.tmdbId}
            {...deal(7 + i * 0.6)}
            className="max-w-20 min-w-0 flex-1 low:max-w-14 beside:max-w-[min(6rem,14vh)]"
          >
            <Poster movie={m} className="rounded-lg" />
          </motion.li>
        ))}
      </ul>
    </div>
  );
}

/** How each poster of a hand of cards leans, by how many there are. */
const HAND = [[0], [-6, 6], [-9, 0, 9]];

/** The top mood's posters like a hand of cards, and every mood with the share of the year's movies that had it. */
function Moods({ review: r }: CardProps) {
  const { rise, deal, grow } = useMoves();
  const { id, movies, posters } = r.moods[0]!;
  const leans = HAND[posters.length - 1] ?? [];
  return (
    <div className="grid gap-x-16 beside:grid-cols-2 beside:items-center short:gap-x-10">
      <div className="min-w-0 beside:self-end">
        <Big small="Your top mood was">{moodLabel(id)}</Big>
        <motion.p {...rise(2)} className={clsx('mt-3 text-lg short:hidden', SOFT)}>
          {movies} of your {plural(r.movies, 'movie')}
        </motion.p>
      </div>
      <div className="mt-7 flex justify-center low:mt-5 beside:row-span-2 beside:mt-0">
        {posters.map((src, i) => (
          <motion.div
            key={src}
            {...deal(3 + i, leans[i])}
            className={clsx(
              '-mx-2 w-[min(30%,13vh)] shrink-0 origin-[50%_120%] lg:-mx-5 beside:w-[min(10.5rem,27vh)]',
              leans[i] === 0 && 'z-10',
            )}
          >
            <Img
              src={sized(src, PICTURE.grid)}
              className="aspect-[2/3] w-full rounded-xl object-cover shadow-xl shadow-black/50 ring-1 ring-white/10"
            />
          </motion.div>
        ))}
      </div>
      <ul className="mt-8 grid gap-3.5 low:mt-6 low:gap-3 beside:self-start short:mt-4 short:gap-2.5">
        {r.moods.map((m, i) => (
          <motion.li
            key={m.id}
            {...rise(6 + i)}
            className="grid grid-cols-[auto_1fr_auto] items-center gap-x-3 gap-y-2 short:gap-y-1"
          >
            <TagIcon name={moodById.get(m.id)?.icon} className="size-5 text-indigo-300" />
            <span className="truncate font-semibold">{moodLabel(m.id)}</span>
            <span className={SOFT}>{plural(m.movies, 'movie')}</span>
            <span
              className="col-span-3 block h-2 overflow-hidden rounded-full bg-ink/50 ring-1 ring-white/15 ring-inset"
              aria-hidden
            >
              <motion.span
                {...grow(7 + i, 'scaleX')}
                style={{ width: `${(m.movies / r.movies) * 100}%` }}
                className={clsx('block h-full origin-left rounded-full', i ? 'bg-indigo-400' : 'bg-indigo-200')}
              />
            </span>
          </motion.li>
        ))}
      </ul>
    </div>
  );
}

/** How large everyone is that they watched with: the first more than the next ones, unless there are many. */
const PERSON = {
  first: {
    // The posters get a row of their own, or go beside the name where there's room.
    row: 'grid-cols-[auto_1fr] *:last:col-span-2 beside:*:last:col-span-1',
    avatar: 'size-20 low:size-16',
    name: 'text-3xl short:text-2xl',
    poster: 'w-[min(6rem,12vh)] beside:w-[min(5rem,14vh)]',
    covered: '-ml-3 beside:-ml-6',
  },
  next: {
    row: 'grid-cols-[auto_1fr_auto]',
    avatar: 'size-14 low:size-12',
    name: 'text-xl',
    poster: 'w-10 low:w-9 beside:w-[max(2rem,6.4vh)]',
    covered: '-ml-6',
  },
  many: {
    row: 'grid-cols-[auto_1fr_auto]',
    avatar: 'size-12',
    name: 'text-lg leading-tight',
    poster: 'w-8',
    covered: '-ml-4',
  },
};

function Together({ review: r }: CardProps) {
  const { rise, deal } = useMoves();
  const many = r.together.length > 3;
  return (
    <Beside
      pictures={
        <ul className={clsx('grid low:gap-3.5 short:gap-1.5', many ? 'gap-4' : 'gap-6')}>
          {r.together.map(({ profile, movies, posters }, i) => {
            const size = PERSON[many ? 'many' : i ? 'next' : 'first'];
            const turn = 3 + i * 1.5;
            return (
              <motion.li
                key={profile.id}
                {...rise(turn)}
                className={clsx('grid items-center gap-4 beside:grid-cols-[auto_1fr_auto]', size.row)}
              >
                <Avatar
                  name={profile.name}
                  src={profile.avatarUrl}
                  className={clsx('ring-2 ring-white/10', size.avatar)}
                />
                <span className="min-w-0">
                  <span className={clsx('block truncate font-semibold', size.name)}>{profile.name}</span>
                  <span className={clsx('block', SOFT, many && 'text-sm')}>{plural(movies, 'movie')}</span>
                </span>
                <span className="flex" aria-hidden>
                  {posters.map((src, nth) => (
                    <motion.span
                      key={src}
                      {...deal(turn + 1 + nth * 0.7)}
                      style={{ zIndex: posters.length - nth }}
                      className={clsx('relative', size.poster, nth > 0 && size.covered)}
                    >
                      <Img
                        src={sized(src, PICTURE.grid)}
                        className="aspect-[2/3] w-full rounded-md object-cover shadow-lg shadow-black/50 ring-1 ring-black/40"
                      />
                    </motion.span>
                  ))}
                </span>
              </motion.li>
            );
          })}
        </ul>
      }
    >
      <Big>You watched with</Big>
    </Beside>
  );
}

/** The room for one to six posters, in full rows that fit the screen. */
const ROOM = [
  'max-w-56 low:max-w-48 beside:max-w-[32vh]',
  'grid-cols-2 beside:max-w-[64vh]',
  'grid-cols-3',
  'max-w-72 grid-cols-2 low:max-w-60 beside:max-w-[42vh] short:max-w-none',
  'grid-cols-3 beside:max-w-[66vh] short:max-w-none',
  'grid-cols-3 beside:max-w-[66vh] short:max-w-none',
];

function Loved({ review: r }: CardProps) {
  const { rise, deal } = useMoves();
  const shown = lovedLast(r);
  const more = r.loved.length - shown.length;
  return (
    <Beside
      pictures={
        <ul
          className={clsx(
            'grid gap-3 lg:gap-4 short:auto-cols-fr short:grid-flow-col short:grid-cols-none',
            ROOM[shown.length - 1],
          )}
        >
          {shown.map((m, i) => (
            <motion.li key={m.tmdbId} {...deal(2 + i)}>
              <Poster movie={m} />
            </motion.li>
          ))}
        </ul>
      }
    >
      <Big>You loved</Big>
      {more > 0 && (
        <motion.p {...rise(2)} className={clsx('mt-3 text-lg', SOFT)}>
          These, and {more} more
        </motion.p>
      )}
    </Beside>
  );
}

/** Every movie in the order they watched them, with each month's name above its first. */
function Everything({ review: r }: CardProps) {
  // Each poster is fetched as soon as it's there, so a busy year comes a part at a time.
  const [shown, setShown] = useState(LISTED);
  const end = useRef<HTMLDivElement>(null);
  const movies = r.months.flatMap(({ month, movies: all }) => all.map((m, i) => ({ m, month, of: i ? 0 : all.length })));
  const left = movies.length > shown;
  useEffect(() => {
    const el = end.current;
    if (!left || !el) return;
    const observer = new IntersectionObserver(([e]) => e!.isIntersecting && setShown((n) => n + LISTED), {
      root: el.closest('section'),
      rootMargin: '0px 0px 600px',
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [left, shown]);
  return (
    <>
      <h2 className="font-display text-5xl sm:text-6xl short:text-4xl">Everything you watched</h2>
      <ul className="mt-5 grid grid-cols-4 items-end gap-2 sm:grid-cols-6 sm:gap-3 lg:grid-cols-8">
        {movies.slice(0, shown).map(({ m, month, of }) => (
          <li key={`${month} ${m.tmdbId}`}>
            {of > 0 && (
              <h3 className="mt-2 mb-1.5 text-sm font-semibold">
                <span className="sm:hidden" aria-hidden>
                  {monthName(month).slice(0, 3)}
                </span>
                <span className="max-sm:sr-only">{monthName(month)}</span>
                <span className="sr-only">, {plural(of, 'movie')}</span>
              </h3>
            )}
            <Poster movie={m} className="rounded-lg" />
          </li>
        ))}
      </ul>
      <div ref={end} />
      {r.diarySince && !left && (
        <p className="mt-10 text-sm text-muted">
          Curatorr has written down what you watch since{' '}
          {new Date(r.diarySince).toLocaleDateString(undefined, { dateStyle: 'long' })}. Movies from before that you
          watched again or deleted since may be missing.
        </p>
      )}
    </>
  );
}
