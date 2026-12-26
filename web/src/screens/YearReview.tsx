import { moodById, type YearMovie, type YearReview, type YearReviewResponse } from '@curatorr/shared';
import { useQueryClient } from '@tanstack/react-query';
import clsx from 'clsx';
import { ChevronLeft, ChevronRight, X } from 'lucide-react';
import { motion, useReducedMotionConfig } from 'motion/react';
import { useEffect, useLayoutEffect, useRef, useState, type MouseEvent, type ReactNode, type TouchEvent } from 'react';
import { Title } from '../components/Title';
import { Avatar, Button, Img, Notice, PICTURE, sized, Spinner } from '../components/ui';
import { errorMessage, sawYearReview, useStatus, useYearReview, wizardQuery } from '../lib/api';
import { plural } from '../lib/format';
import { TagIcon } from '../lib/icons';
import { holdTaps, justArrived, leave, navigate } from '../lib/router';
import { ENTERED, ENTRANCE_SPRING } from '../lib/wizard';
import {
  busiestMonths,
  cardTitle,
  lastPosters,
  monthName,
  moodLabel,
  timesOver,
  watchTime,
  yearCards,
  yearHint,
  yearUrl,
  type YearCard,
} from '../lib/year';

/** A finger that moved this far sideways, and at least twice as far as up or down, swiped. */
const SWIPE = 50;
/** A swipe from here is Safari's own, back to the screen before. */
const EDGE = 24;
/** Tiles on the first card's wall of posters: enough for a wide screen. */
const WALL = 18;
/** Loved movies shown on their card. */
const LOVED = 6;

/** What someone watched in a year, over the whole screen: a story of a few cards, one fact each, to tap through. */
export function YearReviewScreen({ year }: { year: number }) {
  const { data: status } = useStatus();
  const { data, error, refetch, isFetching } = useYearReview(year);
  const review = data?.review;
  useSeen(review?.year);

  const close = (
    <button
      type="button"
      onClick={() => !justArrived() && leave()}
      aria-label="Close"
      className="press-dim -mr-2 grid size-11 shrink-0 place-items-center rounded-full text-muted transition hover:bg-white/5 hover:text-fg"
    >
      <X className="size-6" aria-hidden />
    </button>
  );
  const heading = (
    <div className="flex min-w-0 flex-1 items-center gap-2.5">
      {status?.profile && (
        <Avatar name={status.profile.name} src={status.profile.avatarUrl} className="size-7 ring-2 ring-white/10" />
      )}
      <Title className="truncate py-1 text-xl">{`${status?.profile ? `${status.profile.name}'s ` : ''}${year}`}</Title>
    </div>
  );

  if (review) return <Story review={review} years={data.years} heading={heading} close={close} />;
  return (
    <main className="fixed inset-0 z-30 flex flex-col bg-ink px-safe-6 pt-safe pb-safe">
      <div className="flex items-center gap-3">
        {heading}
        {close}
      </div>
      <div className="m-auto flex max-w-md flex-col items-center gap-4 text-center">
        {data ? (
          <NoReview year={year} data={data} />
        ) : error ? (
          <>
            <Notice>{errorMessage(error)}</Notice>
            <Button onClick={() => refetch()} loading={isFetching}>
              Try again
            </Button>
          </>
        ) : (
          <Spinner className="size-8" />
        )}
      </div>
    </main>
  );
}

/** A year with too little in it, from an old link say. */
function NoReview({ year, data }: { year: number; data: YearReviewResponse }) {
  const latest = data.years[0]?.year;
  return (
    <>
      <p className="text-muted">
        {latest
          ? `There's no review of ${year}: you watched too few movies.`
          : `Nothing to look back on yet. ${yearHint(data)}.`}
      </p>
      {latest && <Button onClick={() => navigate(yearUrl(latest), { replace: true })}>See {latest}</Button>}
    </>
  );
}

/** Once it's opened, the card for it goes from the first question. */
function useSeen(year: number | undefined) {
  const qc = useQueryClient();
  useEffect(() => {
    if (!year) return;
    // Not saved, the card comes back once, which is no harm.
    void sawYearReview(year).catch(() => {});
    const first = wizardQuery('genre', {}).queryKey;
    qc.setQueryData(first, (d) => (d?.yearReview === year ? { ...d, yearReview: undefined } : d));
  }, [year, qc]);
}

function Story({
  review,
  years,
  heading,
  close,
}: {
  review: YearReview;
  years: YearReviewResponse['years'];
  heading: ReactNode;
  close: ReactNode;
}) {
  const cards = yearCards(review);
  // `by`: which way the last move went, so the card comes in from that side.
  const [{ at, by }, setPlace] = useState({ at: 0, by: 1 });
  const place = Math.min(at, cards.length - 1);
  const card = cards[place]!;
  const last = place === cards.length - 1;
  const reduceMotion = useReducedMotionConfig();
  const touch = useRef<{ x: number; y: number } | null>(null);

  const move = (step: 1 | -1) => {
    const to = place + step;
    if (to < 0 || to >= cards.length) return;
    // Done takes the place of Next: tapping through quickly mustn't close it all.
    if (to === cards.length - 1) holdTaps();
    setPlace({ at: to, by: step });
  };
  const moveBy = useRef(move);
  moveBy.current = move;

  // It may come a moment after the screen did, under the second tap of a double one.
  useLayoutEffect(holdTaps, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
      if (e.key === 'ArrowRight') moveBy.current(1);
      else if (e.key === 'ArrowLeft') moveBy.current(-1);
      else if (e.key === 'Escape') leave();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // The left third goes back, the rest on. The second tap of a double tap on what led here does neither.
  const onClick = (e: MouseEvent<HTMLElement>) => {
    if (justArrived() || (e.target as Element).closest('button') || window.getSelection()?.toString()) return;
    move(e.clientX < window.innerWidth / 3 ? -1 : 1);
  };
  const onTouchStart = (e: TouchEvent) => {
    const t = e.touches[0]!;
    touch.current = e.touches.length === 1 && t.clientX > EDGE ? { x: t.clientX, y: t.clientY } : null;
  };
  const onTouchEnd = (e: TouchEvent) => {
    const from = touch.current;
    touch.current = null;
    const t = e.changedTouches[0];
    if (!from || !t) return;
    const x = t.clientX - from.x;
    if (Math.abs(x) >= SWIPE && Math.abs(x) >= 2 * Math.abs(t.clientY - from.y)) move(x < 0 ? 1 : -1);
  };

  return (
    // Sideways swipes are the story's: left to the browser, Android's also go back a page.
    <main
      data-covers
      className="fixed inset-0 z-30 flex touch-pan-y touch-pinch-zoom flex-col overflow-hidden bg-ink"
      onClick={onClick}
      onTouchStart={onTouchStart}
      onTouchEnd={onTouchEnd}
      onTouchCancel={() => (touch.current = null)}
    >
      <Backdrop card={card} review={review} />

      <div className="relative mx-auto w-full max-w-2xl px-safe-6 pt-safe">
        <div className="flex gap-1.5" aria-hidden>
          {cards.map((c, i) => (
            <span
              key={c}
              className={clsx('h-1 flex-1 rounded-full transition-colors', i <= place ? 'bg-fg' : 'bg-white/20')}
            />
          ))}
        </div>
        <div className="mt-2 flex items-center gap-3">
          {heading}
          {close}
        </div>
        <p role="status" className="sr-only">
          {`${cardTitle(card, review)}. Card ${place + 1} of ${cards.length}`}
        </p>
      </div>

      <motion.section
        key={card}
        initial={{ opacity: 0, ...(!reduceMotion && { transform: `translateX(${by * 28}px)` }) }}
        animate={ENTERED}
        transition={ENTRANCE_SPRING}
        // Long ones scroll by the keyboard too, which needs focus in some browsers.
        tabIndex={card === 'all' ? 0 : undefined}
        aria-label={cardTitle(card, review)}
        className="no-scrollbar relative flex min-h-0 flex-1 touch-pan-y touch-pinch-zoom flex-col overflow-y-auto overscroll-contain py-6 short:py-2"
      >
        {/* Its margins keep it in the middle, and give way when it's taller than the screen. */}
        <div
          className={clsx(
            'mx-auto w-full max-w-2xl px-safe-6',
            card === 'opening' ? 'mt-auto' : card !== 'all' && 'my-auto',
          )}
        >
          {CARDS[card]({ review, years })}
        </div>
      </motion.section>

      <div className="relative mx-auto flex w-full max-w-2xl justify-between px-safe-6 pt-3 pb-safe">
        <Button variant="ghost" size="lg" className={clsx('-ml-3 px-3', !place && 'invisible')} onClick={() => move(-1)}>
          <ChevronLeft className="size-5" aria-hidden /> Back
        </Button>
        {last ? (
          <Button variant="primary" size="lg" onClick={() => !justArrived() && leave()}>
            Done
          </Button>
        ) : (
          <Button size="lg" onClick={() => !justArrived() && move(1)}>
            Next <ChevronRight className="-mr-1 size-5" aria-hidden />
          </Button>
        )}
      </div>
    </main>
  );
}

/** Behind the opening, a wall of the year's posters. Behind the others, the light of one of them. */
function Backdrop({ card, review }: { card: YearCard; review: YearReview }) {
  const posters = lastPosters(review);
  if (!posters.length || card === 'all') return null;
  if (card === 'opening') {
    return (
      <div className="absolute inset-0" aria-hidden>
        <div className="absolute -inset-x-1/6 -top-1/12 grid -rotate-6 grid-cols-4 gap-3 md:grid-cols-6 md:gap-4">
          {Array.from({ length: WALL }, (_, i) => (
            <Img key={i} src={sized(posters[i % posters.length]!, PICTURE.grid)} className="aspect-[2/3] w-full rounded-xl object-cover" />
          ))}
        </div>
        <div className="absolute inset-0 bg-linear-to-t from-ink from-25% via-ink/75 to-ink/40" />
        {/* The name and ✕ stay readable over whichever poster is up there. */}
        <div className="absolute inset-x-0 top-0 h-44 bg-linear-to-b from-ink from-40% to-transparent" />
      </div>
    );
  }
  const own = {
    total: review.most?.movie.posterUrl,
    months: posters[1],
    moods: review.moods[0]?.posters[0],
    together: posters[2],
    loved: review.loved.at(-1)?.posterUrl,
  }[card];
  const src = sized(own ?? posters[0]!, PICTURE.fan);
  return (
    <div className="absolute inset-0 opacity-30" aria-hidden>
      <Img key={src} src={src} className="size-full scale-125 bg-transparent object-cover blur-3xl" />
    </div>
  );
}

interface CardProps {
  review: YearReview;
  years: YearReviewResponse['years'];
}

/** A card's title: a few plain words, and the big ones. */
function Big({ children, small }: { children: ReactNode; small?: string }) {
  return (
    <h2>
      {small && <span className="mb-2 block text-xl font-semibold text-muted">{small}</span>}
      <span className="font-display block text-6xl text-balance sm:text-8xl low:text-5xl short:text-4xl">{children}</span>
    </h2>
  );
}

function Poster({ movie: m, className }: { movie: YearMovie; className?: string }) {
  const shape = clsx('aspect-[2/3] w-full rounded-xl ring-1 ring-line', className);
  if (!m.posterUrl) {
    return <span className={clsx('grid place-items-center bg-raised p-2 text-center text-xs text-muted', shape)}>{m.title}</span>;
  }
  return <Img src={sized(m.posterUrl, PICTURE.grid)} alt={m.title} className={clsx('object-cover', shape)} />;
}

const CARDS: Record<YearCard, (props: CardProps) => ReactNode> = {
  opening: ({ review, years }) => {
    const others = years.filter((y) => y.year !== review.year);
    return (
      <>
        <Big small={review.soFar ? 'Your year so far' : 'Your year'}>{review.year}</Big>
        <p className="mt-3 text-lg text-muted">What you watched, and who with</p>
        {others.length > 0 && (
          <div className="mt-6 flex flex-wrap items-center gap-2">
            <span className="mr-1 text-sm text-muted">Or look back at</span>
            {others.map((y) => (
              <Button
                key={y.year}
                onClick={() => !justArrived() && navigate(yearUrl(y.year), { replace: true })}
              >
                {y.year}
              </Button>
            ))}
          </div>
        )}
      </>
    );
  },

  total: ({ review: r }) => (
    <>
      <h2>
        <span className="block text-xl font-semibold text-muted">You watched</span>
        <span className="font-display block text-[140px] sm:text-[200px] low:text-[120px] short:text-7xl">{r.movies}</span>
        <span className="font-display mt-1 block text-5xl sm:text-6xl short:text-3xl">movies</span>
      </h2>
      <p className="mt-5 text-lg text-muted">
        That's <strong className="font-semibold text-fg">{watchTime(r.minutes)}</strong> in all.
      </p>
      {r.most && (
        <div className="mt-6 flex items-center gap-4">
          <div className="w-16 shrink-0">
            <Poster movie={r.most.movie} className="rounded-lg" />
          </div>
          <p className="text-lg text-muted">
            <strong className="font-semibold text-fg">{r.most.movie.title}</strong> {timesOver(r.most.times)}
          </p>
        </div>
      )}
    </>
  ),

  months: ({ review }) => <Months review={review} />,

  moods: ({ review: r }) => {
    const [top, ...others] = r.moods;
    return (
      <>
        <Big small="Your top mood was">{moodLabel(top!.id)}</Big>
        <p className="mt-3 text-lg text-muted">
          {top!.movies} of your {plural(r.movies, 'movie')}
        </p>
        <div className="mt-6 grid max-w-sm grid-cols-3 gap-3 low:max-w-64 short:hidden">
          {top!.posters.map((src) => (
            <Img key={src} src={sized(src, PICTURE.grid)} className="aspect-[2/3] w-full rounded-xl object-cover ring-1 ring-line" />
          ))}
        </div>
        {others.length > 0 && (
          <ul className="mt-6 grid max-w-sm gap-3">
            {others.map((m) => (
              <li key={m.id} className="flex items-center gap-3">
                <span className="grid size-11 shrink-0 place-items-center rounded-xl bg-raised text-indigo-300">
                  <TagIcon name={moodById.get(m.id)?.icon} className="size-5" />
                </span>
                <span className="min-w-0 flex-1 font-semibold">{moodLabel(m.id)}</span>
                <span className="text-muted">{plural(m.movies, 'movie')}</span>
              </li>
            ))}
          </ul>
        )}
      </>
    );
  },

  together: ({ review: r }) => (
    <>
      <Big>You watched with</Big>
      <ul className="mt-8 grid grid-cols-1 gap-5 short:mt-4 short:gap-3">
        {r.together.map(({ profile, movies }, i) => (
          <li key={profile.id} className="flex items-center gap-4">
            <Avatar name={profile.name} src={profile.avatarUrl} className={clsx('ring-2 ring-white/10', i ? 'size-14' : 'size-20')} />
            <span className="min-w-0">
              <span className={clsx('block truncate font-semibold', i ? 'text-xl' : 'text-3xl')}>{profile.name}</span>
              <span className="block text-muted">{plural(movies, 'movie')} together</span>
            </span>
          </li>
        ))}
      </ul>
    </>
  ),

  loved: ({ review: r }) => (
    <>
      <Big>You loved</Big>
      <ul className={clsx('mt-6 grid gap-3', r.loved.length > 1 ? 'grid-cols-3 short:grid-cols-6' : 'max-w-56 grid-cols-1 short:max-w-32')}>
        {r.loved.slice(-LOVED).map((m) => (
          <li key={m.tmdbId}>
            <Poster movie={m} />
          </li>
        ))}
      </ul>
      {r.loved.length > LOVED && <p className="mt-4 text-lg text-muted">and {r.loved.length - LOVED} more</p>}
    </>
  ),

  all: ({ review: r }) => (
    <>
      <h2 className="font-display text-5xl sm:text-6xl">Everything you watched</h2>
      {r.months.map(({ month, movies }) => (
        <section key={month} className="mt-8">
          <h3 className="flex items-baseline justify-between gap-3">
            <span className="text-lg font-semibold">{monthName(month)}</span>
            <span className="text-sm text-muted">{plural(movies.length, 'movie')}</span>
          </h3>
          <ul className="mt-3 grid grid-cols-4 gap-x-3 gap-y-4 sm:grid-cols-6">
            {movies.map((m) => (
              <li key={m.tmdbId}>
                <Poster movie={m} className="rounded-lg" />
              </li>
            ))}
          </ul>
        </section>
      ))}
      {r.diarySince && (
        <p className="mt-10 text-sm text-muted">
          Curatorr has written down what you watch since {new Date(r.diarySince).toLocaleDateString(undefined, { dateStyle: 'long' })}.
          Movies from before that you watched again or deleted since may be missing.
        </p>
      )}
    </>
  ),
};

/** The movies of each month, as columns: one color, with the number on the busiest only. */
function Months({ review }: { review: YearReview }) {
  const { counts, most, title, line } = busiestMonths(review);
  const busiest = review.months.find((m) => m.movies.length === most)!;
  return (
    <>
      <Big>{title}</Big>
      <p className="mt-3 text-lg text-muted">{line}</p>
      <ol className="mt-8 flex h-40 items-stretch border-b border-white/15 short:mt-4 short:h-24">
        {counts.map((n, month) => (
          <li
            key={month}
            title={`${monthName(month)}: ${plural(n, 'movie')}`}
            className="relative flex flex-1 flex-col items-center justify-end"
          >
            <span className="sr-only">{`${monthName(month)}: ${plural(n, 'movie')}`}</span>
            {n === most && (
              <span className="mb-1.5 text-sm font-semibold" aria-hidden>
                {n}
              </span>
            )}
            <motion.span
              initial={{ height: 0 }}
              animate={{ height: `${(n / most) * 85}%` }}
              transition={{ ...ENTRANCE_SPRING, delay: month * 0.03 }}
              className={clsx('w-3/5 max-w-6 shrink-0 rounded-t', n === most ? 'bg-indigo-300' : 'bg-accent')}
              aria-hidden
            />
          </li>
        ))}
      </ol>
      <div className="mt-2 flex text-xs text-muted" aria-hidden>
        {counts.map((_, month) => (
          <span key={month} className="flex-1 text-center">
            {monthName(month)[0]}
          </span>
        ))}
      </div>
      <ul className="mt-6 grid grid-cols-6 gap-2 sm:gap-3 low:hidden" aria-label={monthName(busiest.month)}>
        {busiest.movies.slice(-6).map((m) => (
          <li key={m.tmdbId}>
            <Poster movie={m} className="rounded-lg" />
          </li>
        ))}
      </ul>
    </>
  );
}
