import type { YearReview, YearReviewResponse } from '@curatorr/shared';
import { useQueryClient } from '@tanstack/react-query';
import clsx from 'clsx';
import { ChevronLeft, ChevronRight, X } from 'lucide-react';
import {
  animate,
  AnimatePresence,
  motion,
  useIsPresent,
  useMotionValue,
  useReducedMotionConfig,
  useTransform,
  type MotionValue,
} from 'motion/react';
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type MouseEvent,
  type ReactNode,
  type RefObject,
  type TouchEvent,
} from 'react';
import { Title } from '../components/Title';
import { Avatar, Button, Notice, PICTURE, sized, Spinner, warmImages } from '../components/ui';
import { errorMessage, sawYearReview, useStatus, useYearReview, wizardQuery } from '../lib/api';
import { holdTaps, justArrived, leave, navigate } from '../lib/router';
import { ENTERED, ENTRANCE_SPRING } from '../lib/wizard';
import { cardPosters, cardTitle, yearCards, yearHint, yearUrl } from '../lib/year';
import { Backdrop } from './year/Backdrop';
import { CARDS } from './year/cards';

/** The room for a card, and for what's above and below it. */
const COLUMN = 'mx-auto w-full max-w-2xl px-safe-6 beside:max-w-5xl';
/** A finger that moved a card this far sideways turned it. */
const SWIPE = 50;
/** The first few points tell a finger going sideways from one scrolling. */
const SLOP = 8;
/** A swipe from here is Safari's own, back to the screen before. */
const EDGE = 24;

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
  // `by`: which way the last move went, so the card comes in from that side. `turn` tells each showing of a card from
  // the last one, which may still be leaving.
  const [{ at, by, turn }, setPlace] = useState({ at: 0, by: 1, turn: 0 });
  const place = Math.min(at, cards.length - 1);
  const card = cards[place]!;
  const Card = CARDS[card];
  const last = place === cards.length - 1;
  /** How far the finger has moved the card that shows. */
  const held = useRef<MotionValue<number>>(null);
  const touch = useRef<{ x: number; y: number; sideways?: boolean } | null>(null);

  /** Whether there was a card that way. */
  const move = (step: 1 | -1) => {
    const to = place + step;
    if (to < 0 || to >= cards.length) return false;
    // Done takes the place of Next: tapping through quickly mustn't close it all.
    if (to === cards.length - 1) holdTaps();
    setPlace({ at: to, by: step, turn: turn + 1 });
    return true;
  };
  const moveBy = useRef(move);
  moveBy.current = move;

  // It may come a moment after the screen did, under the second tap of a double one.
  useLayoutEffect(holdTaps, []);

  // The next card's posters load while this one is read.
  const next = cards[place + 1];
  useEffect(() => {
    if (next) warmImages(cardPosters(next, review).map((src) => sized(src, PICTURE.grid)), 'low');
  }, [next, review]);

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

  // The card follows the finger, and springs back when it's let go too soon, or by a second finger that pinches.
  const springBack = () => {
    touch.current = null;
    if (held.current?.get()) animate(held.current, 0, ENTRANCE_SPRING);
  };
  const onTouchStart = (e: TouchEvent) => {
    if (e.touches.length > 1) return springBack();
    const t = e.touches[0]!;
    if (t.clientX <= EDGE) return;
    // Caught while it springs back, it goes on from there.
    held.current?.stop();
    touch.current = { x: t.clientX - (held.current?.get() ?? 0), y: t.clientY };
  };
  const onTouchMove = (e: TouchEvent) => {
    const from = touch.current;
    const t = e.touches[0]!;
    if (!from) return;
    const x = t.clientX - from.x;
    const y = t.clientY - from.y;
    if (from.sideways == null && Math.hypot(x, y) >= SLOP) from.sideways = Math.abs(x) > Math.abs(y);
    // With no card that way, it only gives a little.
    if (from.sideways) held.current?.set((x < 0 ? !last : place > 0) ? x : x / 5);
  };
  const onTouchEnd = (e: TouchEvent) => {
    const from = touch.current;
    const x = e.changedTouches[0]!.clientX - (from?.x ?? 0);
    touch.current = null;
    if (!from?.sideways || Math.abs(x) < SWIPE || !move(x < 0 ? 1 : -1)) springBack();
  };

  return (
    // Sideways swipes are the story's: left to the browser, Android's also go back a page.
    <main
      data-covers
      className="fixed inset-0 z-30 flex touch-pan-y touch-pinch-zoom flex-col overflow-hidden bg-ink"
      onClick={onClick}
      onTouchStart={onTouchStart}
      onTouchMove={onTouchMove}
      onTouchEnd={onTouchEnd}
      onTouchCancel={springBack}
    >
      <Backdrop card={card} review={review} />

      <div className={clsx('relative pt-safe', COLUMN)}>
        <div className="flex gap-1.5" aria-hidden>
          {cards.map((c, i) => (
            <span key={c} className="h-1 flex-1 overflow-hidden rounded-full bg-white/20">
              <span
                className={clsx(
                  'block h-full origin-left rounded-full bg-fg',
                  'transition-transform duration-300 ease-out motion-reduce:transition-none',
                  i > place && 'scale-x-0',
                )}
              />
            </span>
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

      <div className="relative min-h-0 flex-1">
        <AnimatePresence custom={by}>
          <Turning
            key={turn}
            by={by}
            held={held}
            label={cardTitle(card, review)}
            className={clsx(card === 'opening' ? 'mt-auto' : card !== 'all' && 'my-auto')}
            long={card === 'all'}
          >
            <Card review={review} years={years} />
          </Turning>
        </AnimatePresence>
      </div>

      <div className={clsx('relative flex justify-between pt-3 pb-safe', COLUMN)}>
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

/**
 * A card of the story, coming in from the side the story moves to and leaving by the other. The finger moves it apart
 * from that: motion leaves `x` out where there's a `transform`. So a card that was swiped leaves from where it was let go.
 */
function Turning({
  by,
  held,
  label,
  long,
  className,
  children,
}: {
  by: number;
  held: RefObject<MotionValue<number> | null>;
  label: string;
  /** It scrolls, so its ends fade, and the keyboard can reach it. */
  long: boolean;
  className?: string;
  children: ReactNode;
}) {
  const present = useIsPresent();
  const still = useReducedMotionConfig();
  const x = useMotionValue(0);
  const opacity = useTransform(x, [-280, 0, 280], [0.3, 1, 0.3]);
  useLayoutEffect(() => {
    held.current = x;
  }, [held, x]);
  const aside = (to: number) => ({ opacity: 0, ...(!still && { transform: `translateX(${to * 28}px)` }) });
  return (
    <motion.div style={{ x, opacity }} className="absolute inset-0" inert={!present}>
      <motion.section
        initial={aside(by)}
        animate={ENTERED}
        // Which way it goes is only known once it does.
        variants={{ gone: (to: number) => ({ ...aside(-to), transition: { duration: 0.14 } }) }}
        exit="gone"
        transition={ENTRANCE_SPRING}
        // Long ones scroll by the keyboard too, which needs focus in some browsers.
        tabIndex={long ? 0 : undefined}
        aria-label={label}
        className={clsx(
          'no-scrollbar relative flex h-full touch-pan-y touch-pinch-zoom flex-col overflow-y-auto overscroll-contain',
          'py-(--edge) [--edge:1.5rem] short:[--edge:0.5rem]',
          long &&
            '[mask-image:linear-gradient(to_bottom,transparent,black_var(--edge),black_calc(100%-var(--edge)),transparent)]',
        )}
      >
        {/* Its margins keep it in the middle, and give way when it's taller than the screen. */}
        <div className={clsx(COLUMN, className)}>{children}</div>
      </motion.section>
    </motion.div>
  );
}
