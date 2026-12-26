import { JUST_ARRIVED, WATCHLIST, WATCH_AGAIN, shelfById, type Pick } from '@curatorr/shared';
import { hashKey, useQueryClient } from '@tanstack/react-query';
import clsx from 'clsx';
import {
  Ban,
  BookmarkCheck,
  BookmarkMinus,
  BookmarkPlus,
  Eye,
  Heart,
  SkipForward,
  Smartphone,
  ThumbsDown,
} from 'lucide-react';
import { AnimatePresence, motion, useReducedMotionConfig, type PanInfo } from 'motion/react';
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { ForWhom, type ForWhomKind } from '../components/ForWhom';
import { PosterMenu, type MenuAction } from '../components/PosterMenu';
import { PosterShuffle } from '../components/PosterShuffle';
import { CenteredState, Shell } from '../components/Shell';
import { useToast } from '../components/Toast';
import { WhatsWrong } from '../components/WhatsWrong';
import { Button, Img, Notice, Spinner, warmImages } from '../components/ui';
import {
  dealMovies,
  errorMessage,
  keys,
  recommendationsQuery,
  sendFeedback,
  useRecommendations,
  useStatus,
  useWrongReasons,
  wizardQuery,
} from '../lib/api';
import { DECIDE } from '../lib/deciding';
import { serverName, watchLink } from '../lib/format';
import { useLongPress } from '../lib/longPress';
import { readStored, writeStored } from '../lib/storage';
import { arrivals, justArrived, navigate, withQuery } from '../lib/router';
import { clearSurprise, surprisePending } from '../lib/surprise';
import { criteriaFrom, limitLabels, limitedUrl, tapped, useAdvance } from '../lib/wizard';
import { Backdrop } from './pick/Backdrop';
import { NoPicks } from './pick/NoPicks';
import { OtherPicks } from './pick/OtherPicks';
import { DesktopActions, PhoneActions, WatchButton, WatchingButton, type PickAction } from './pick/PickActions';
import { PickDetails } from './pick/PickDetails';
import { TrailerLink } from './pick/TrailerLink';
import { LINK, PICK_GRID, PICK_POSTER, PICK_POSTER_IMAGE, swipedBy } from './pick/layout';
import { usePickActions } from './pick/usePickActions';
import { usePickQueue } from './pick/usePickQueue';

/** How the screen names the picks of a shortcut from the first question. */
function shelfCopy(shelf: string | null | undefined, together: boolean): { pick: string; more: string } | null {
  const def = shelf ? shelfById.get(shelf) : undefined;
  if (!def) return null;
  if (def.id === JUST_ARRIVED.id) return { pick: 'Just arrived', more: 'More new arrivals' };
  if (def.id === WATCHLIST.id) {
    const lists = together ? 'your watchlists' : 'your watchlist';
    return { pick: `From ${lists}`, more: `More from ${lists}` };
  }
  if (def.id === WATCH_AGAIN.id) return { pick: def.label, more: 'More to watch again' };
  return { pick: `${def.label} pick`, more: `More for ${def.label}` };
}

// Once someone has swiped a pick away, the hint under the poster has done its job.
const SWIPED_KEY = 'curatorr:swiped';

const hasSwiped = () => readStored(SWIPED_KEY) === '1';
/** Where storage is blocked, the hint keeps showing, which is harmless. */
const rememberSwipe = () => writeStored(SWIPED_KEY, '1');

/** "Something like this": where it leads from a pick, and what `useAdvance` knows the tap by. */
const likeUrl = (p: Pick) => withQuery('/pick', { like: String(p.movie.id) });
const likeKey = (p: Pick) => `like:${p.movie.id}`;

const WHATS_WRONG = "What's wrong with these?";
const DECIDE_TOGETHER = 'Decide from every phone';

/**
 * A small button at the end of the heading's line, on phones. Not part of the details, which are new with each pick: it
 * keeps keyboard focus. Its touch area is taller than the line, into the space around it.
 */
function HeadingButton({ onClick, busy, children }: { onClick: () => void; busy?: boolean; children: ReactNode }) {
  return (
    <button onClick={onClick} className="press-dim absolute -top-3 right-0 flex h-11 items-center md:hidden">
      <motion.span
        className="inline-flex items-center gap-1.5 rounded-full bg-white/8 px-3 py-1 text-[13px] font-medium text-fg ring-1 ring-line"
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
      >
        {busy && <Spinner className="size-3.5" />}
        {children}
      </motion.span>
    </button>
  );
}

export function PickScreen({ search }: { search: URLSearchParams }) {
  const criteria = criteriaFrom(search);
  // "Something like…": picks resemble this movie instead of matching answers.
  const like = search.get('like');
  const { data, isLoading, isFetching, error, refetch } = useRecommendations(criteria, like);
  const { data: status } = useStatus();
  const shelf = shelfCopy(criteria.shelf, Boolean(status?.together.length));
  const name = serverName(status?.server);
  const qc = useQueryClient();
  const queue = usePickQueue(data?.picks);
  const { current, rest } = queue;
  // Watching together: Seen it, Watchlist and Never first ask who they're for, and so does taking a movie off.
  const [asking, setAsking] = useState<{ kind: ForWhomKind; pick: Pick } | null>(null);
  const { people, passed, decline, unwatchlist, watch, watching, toggleWatching } = usePickActions({
    queue,
    status,
    ask: (kind, pick) => setAsking({ kind, pick }),
  });
  // A poster from "Other good picks" held down, and where it is on screen.
  const [menu, setMenu] = useState<{ pick: Pick; anchor: DOMRect } | null>(null);
  const chosen = useRef<MenuAction | null>(null);
  const hold = useLongPress();
  const { go, going, warm } = useAdvance();
  // After a few passes: too long, too heavy or too old, for other picks without it.
  const wrong = useWrongReasons(criteria, like, passed);
  const [telling, setTelling] = useState(false);
  const limits = limitLabels(criteria);
  const toast = useToast();
  // Watching together: everyone swipes these on their own phone.
  const canDecide = people.length > 1 && (data?.picks.length ?? 0) > 1;
  const [dealing, setDealing] = useState(false);
  const deal = async () => {
    if (dealing || justArrived()) return;
    setDealing(true);
    const from = arrivals();
    try {
      await dealMovies(qc, criteria, like);
      // Back, pressed meanwhile, wins: the bar at the top leads there too.
      if (arrivals() === from) navigate(DECIDE);
    } catch (err) {
      toast({ message: errorMessage(err) });
    } finally {
      setDealing(false);
    }
  };
  const shown = useRef(new Set<number>());
  const [swiped, setSwiped] = useState(hasSwiped);

  // The list stays put while you're here; coming back re-ranks with your marks and skips
  // (picks you've only seen don't move until the next evening). The picks of the screen opening next stay: "Something
  // like this" from a poster loads them before this screen closes, and this runs before that screen subscribes.
  useEffect(
    () => () => {
      const next = new URL(window.location.href);
      const keep =
        next.pathname === '/pick'
          ? hashKey(recommendationsQuery(criteriaFrom(next.searchParams), next.searchParams.get('like')).queryKey)
          : null;
      qc.removeQueries({ queryKey: keys.recommendations, predicate: (q) => q.queryHash !== keep });
    },
    [qc],
  );

  // Log what was shown (gently demotes it for a few days) and warm up the next few images. Only a new pick does it:
  // the rest of the list changing (a mark from a poster's menu) doesn't.
  useEffect(() => {
    if (current && !shown.current.has(current.movie.id)) {
      shown.current.add(current.movie.id);
      sendFeedback(current.movie.id, 'shown').catch(() => {});
    }
    warmImages(rest.slice(0, 3).flatMap((p) => [p.movie.posterUrl, p.movie.fanartUrl]), 'low');
  }, [current?.movie.id]); // Only a new pick, as said above: `rest` changes with every mark

  // Passing on a pick leaves focus on its button, so screen readers are told what came next. A title that took focus
  // (a poster became the pick) says it itself.
  const [next, setNext] = useState('');
  const before = useRef<number | undefined>(undefined);
  useEffect(() => {
    const first = before.current === undefined;
    before.current = current?.movie.id;
    if (first || !current) return;
    const { title, year } = current.movie;
    setNext(document.activeElement?.tagName === 'H1' ? '' : `Next pick: ${title}${year ? `, ${year}` : ''}`);
  }, [current?.movie.id]); // Only a new pick

  // Each new pick starts at the top. Passing on one or choosing from "Other good picks" often
  // happens scrolled down, which would leave the next poster and title out of view.
  useLayoutEffect(() => {
    window.scrollTo({ top: 0 });
  }, [current?.movie.id]);

  // Undo puts a pick back in front, which slides a card into the start of the rail. Scroll
  // snapping keeps the previous first card in place and hides the new one, so start over.
  const rail = useRef<HTMLUListElement>(null);
  useLayoutEffect(() => {
    if (!queue.restored.current) return;
    queue.restored.current = false;
    rail.current?.scrollTo({ left: 0 });
  }, [current?.movie.id]); // `queue.restored` is a ref, read whenever the pick changes

  // "Surprise me" deals a few of the other candidates' posters before the pick lands.
  const reduceMotion = useReducedMotionConfig();
  const [shuffle, setShuffle] = useState<'pending' | 'done' | null>(() =>
    surprisePending() && !reduceMotion ? 'pending' : null,
  );
  useEffect(() => clearSurprise(), []);
  const shufflePosters = rest.flatMap((p) => (p.movie.posterUrl ? [p.movie.posterUrl] : []));
  // The genre question's "N movies to choose from", still cached from a moment ago (picks are capped at 12).
  const libraryTotal = qc.getQueryData(wizardQuery('genre', {}).queryKey)?.total;
  const shuffling = shuffle === 'pending' && shufflePosters.length >= 3;
  // Too few posters to make a show of it (or nothing to pick): just land.
  useEffect(() => {
    if (shuffle === 'pending' && queue.queue && !shuffling) setShuffle(null);
  }, [queue.queue, shuffle, shuffling]);

  if (isLoading || (data && !queue.queue)) {
    return (
      <Shell>
        <div className="grid place-items-center py-40">
          <Spinner className="size-8" />
        </div>
      </Shell>
    );
  }

  // A refresh that failed leaves the picks from before it on screen.
  if (error && !data) {
    return (
      <Shell>
        <CenteredState title="Couldn't find a pick">
          <Notice>{errorMessage(error)}</Notice>
          <Button onClick={() => refetch()}>Try again</Button>
        </CenteredState>
      </Shell>
    );
  }

  const wrongSheet = (
    <AnimatePresence>
      {telling && wrong.length > 0 && (
        <WhatsWrong
          reasons={wrong}
          going={going}
          onPress={(r) => warm(limitedUrl(search, r.limits))}
          onChoose={(r) => go(r.id, limitedUrl(search, r.limits))}
          onClose={() => setTelling(false)}
        />
      )}
    </AnimatePresence>
  );

  if (!current) {
    return (
      <>
        <NoPicks
          hadPicks={Boolean(data?.picks.length)}
          like={Boolean(like)}
          likeTitle={data?.like?.title}
          shortcut={Boolean(shelf)}
          limited={limits.length > 0}
          // Skips only demote a movie, so a fresh list brings them back, or the next best ones.
          lookAgain={() =>
            refetch().then((r) => (r.isError ? toast({ message: errorMessage(r.error) }) : queue.reset(r.data?.picks ?? [])))
          }
          looking={isFetching}
        >
          {wrong.length > 0 && <Button onClick={() => setTelling(true)}>{WHATS_WRONG}</Button>}
        </NoPicks>
        {wrongSheet}
      </>
    );
  }

  const m = current.movie;
  const onDragEnd = (_: unknown, info: PanInfo) => {
    if (swipedBy(info) === 'left') {
      decline('skipped');
      if (!swiped) {
        rememberSwipe();
        setSwiped(true);
      }
    }
  };

  // Once the pick is on everyone's watchlist, the Watchlist button says so, and takes it off. Watching together,
  // taking it off offers those who have it, and adding those who don't.
  const listedFor = (p: Pick) => people.length > 0 && people.every((x) => p.onWatchlistOf.includes(x.id));
  const sheetPeople =
    asking?.kind === 'later'
      ? people.filter((p) => !asking.pick.onWatchlistOf.includes(p.id))
      : asking?.kind === 'unwatchlist'
        ? people.filter((p) => asking.pick.onWatchlistOf.includes(p.id))
        : people;
  // What holding a poster from "Other good picks" offers: the pick's own marks, and its likeness.
  const menuFor = (p: Pick): MenuAction[] => [
    listedFor(p)
      ? { key: 'later', label: 'Take off watchlist', Icon: BookmarkMinus, run: () => unwatchlist(undefined, p) }
      : { key: 'later', label: 'Watchlist', Icon: BookmarkPlus, run: () => decline('later', undefined, p) },
    { key: 'seen', label: 'Seen it', Icon: Eye, run: () => decline('seen', undefined, p) },
    {
      key: 'like',
      label: 'Something like this',
      Icon: Heart,
      run: () => go(likeKey(p), likeUrl(p)),
    },
    { key: 'never', label: 'Never', Icon: Ban, run: () => decline('never', undefined, p), danger: true },
  ];
  // The Watchlist button keeps its key when it flips, so it keeps keyboard focus.
  const actions: PickAction[] = [
    { key: 'skipped', label: 'Not tonight', Icon: SkipForward, run: () => decline('skipped') },
    listedFor(current)
      ? { key: 'later', label: 'On watchlist', Icon: BookmarkCheck, run: () => unwatchlist(), on: true }
      : { key: 'later', label: 'Watchlist', Icon: BookmarkPlus, run: () => decline('later') },
    { key: 'seen', label: 'Seen it', Icon: Eye, run: () => decline('seen') },
    { key: 'never', label: 'Never', Icon: Ban, run: () => decline('never') },
  ];
  const startedAt = watching?.movieId === m.id ? watching.at : null;
  const liking = tapped(going, likeKey(current));
  const watchButton = status?.server ? (
    <WatchButton link={watchLink(m.watchAppUrl, m.watchUrl)} server={name} onWatch={watch} />
  ) : (
    <WatchingButton on={startedAt != null} onClick={toggleWatching} />
  );
  const heading = data?.like
    ? `${current.closeMatch ? 'A bit like' : 'Something like'} ${data.like.title}`
    : current.closeMatch
      ? 'Close match'
      : (shelf?.pick ?? "Tonight's pick");

  return (
    <>
      {/* No backdrop while shuffling: the pick's fanart would give it away. */}
      <Backdrop src={shuffling ? null : (m.fanartUrl ?? m.posterUrl)} />
      <Shell wide>
        <p className="sr-only" aria-live="polite">
          {next}
        </p>
        <div className={PICK_GRID}>
          <AnimatePresence mode="popLayout" initial={false}>
            <motion.div
              key={m.id}
              drag={shuffling ? false : 'x'}
              dragConstraints={{ left: 0, right: 0 }}
              dragElastic={{ left: 0.7, right: 0.15 }}
              onDragEnd={onDragEnd}
              initial={{ y: 60, opacity: 0, rotate: -3, scale: 0.94 }}
              animate={{ y: 0, opacity: 1, rotate: 0, scale: 1 }}
              exit={{ x: -420, opacity: 0, rotate: -12, transition: { duration: 0.28 } }}
              transition={{ type: 'spring', stiffness: 260, damping: 24 }}
              className={`${PICK_POSTER} cursor-grab touch-pan-y active:cursor-grabbing`}
            >
              {shuffling ? (
                <PosterShuffle posters={shufflePosters} final={m.posterUrl} onDone={() => setShuffle('done')} />
              ) : (
                <Img
                  src={m.posterUrl}
                  alt={`${m.title} poster`}
                  draggable={false}
                  className={PICK_POSTER_IMAGE}
                />
              )}
              {!swiped && !shuffling && (
                // Brighter than other small print: the backdrop is barely darkened this high up.
                <p className="-mx-6 mt-3 text-center text-xs text-fg/85 md:hidden">Swipe left for the next pick</p>
              )}
            </motion.div>
          </AnimatePresence>

          <div className="relative min-w-0">
            <PickDetails
              pick={current}
              heading={heading}
              limits={limits}
              besideButton={wrong.length > 0 || canDecide}
              showEndTime={status?.showEndTime ?? false}
              startedAt={startedAt}
              shuffling={shuffling}
              libraryTotal={libraryTotal}
            />
            {/* There's room for one. What's wrong comes after a few passes, and the other then moves under the plot. */}
            {wrong.length > 0 ? (
              <HeadingButton key="wrong" onClick={() => setTelling(true)}>
                {WHATS_WRONG}
              </HeadingButton>
            ) : (
              canDecide &&
              !shuffling && (
                <HeadingButton key="decide" onClick={() => void deal()} busy={dealing}>
                  {DECIDE_TOGETHER}
                </HeadingButton>
              )
            )}
            {!shuffling && (
              <>
                <DesktopActions watch={watchButton} actions={actions} />
                <div className="mt-2 flex flex-wrap gap-x-6">
                  <TrailerLink id={m.trailerId} />
                  <button
                    onPointerDown={() => warm(likeUrl(current))}
                    onClick={() => go(likeKey(current), likeUrl(current))}
                    data-held={liking || undefined}
                    className={LINK}
                  >
                    {liking === 'slow' ? <Spinner className="size-4" /> : <Heart className="size-4" />} Something like this
                  </button>
                  {/* On phones it's beside the heading, until "What's wrong with these?" is. */}
                  {canDecide && (
                    <button onClick={() => void deal()} className={clsx(LINK, !wrong.length && 'max-md:hidden')}>
                      {dealing ? <Spinner className="size-4" /> : <Smartphone className="size-4" />} {DECIDE_TOGETHER}
                    </button>
                  )}
                  {wrong.length > 0 && (
                    <button onClick={() => setTelling(true)} className={`${LINK} max-md:hidden`}>
                      <ThumbsDown className="size-4" /> {WHATS_WRONG}
                    </button>
                  )}
                </div>
              </>
            )}
          </div>
        </div>

        {!shuffling && rest.length > 0 && (
          <OtherPicks
            title={data?.like ? `More like ${data.like.title}` : (shelf?.more ?? 'Other good picks')}
            picks={rest}
            railRef={rail}
            hold={hold}
            onChoose={queue.bringForward}
            onMenu={(pick, el) => setMenu({ pick, anchor: (el.querySelector('img') ?? el).getBoundingClientRect() })}
          />
        )}
        <div className="h-40 md:hidden" aria-hidden />
      </Shell>

      {!shuffling && <PhoneActions watch={watchButton} actions={actions} fadeIn={shuffle === 'done'} />}

      {/* Outside Shell: its <main> is a stacking context below the header. */}
      <AnimatePresence>
        {asking && (
          <ForWhom
            key={asking.kind}
            kind={asking.kind}
            people={sheetPeople}
            onCancel={() => setAsking(null)}
            onDone={(profileIds) => {
              setAsking(null);
              if (asking.kind === 'unwatchlist') unwatchlist(profileIds, asking.pick);
              else decline(asking.kind, profileIds, asking.pick);
            }}
          />
        )}
      </AnimatePresence>
      {wrongSheet}
      {/* The chosen action runs once the menu has gone. */}
      <AnimatePresence
        onExitComplete={() => {
          const action = chosen.current;
          chosen.current = null;
          if (action) requestAnimationFrame(action.run);
        }}
      >
        {menu && (
          <PosterMenu
            anchor={menu.anchor}
            src={menu.pick.movie.posterUrl}
            title={menu.pick.movie.title}
            actions={menuFor(menu.pick)}
            onChoose={(action) => {
              chosen.current = action;
              setMenu(null);
            }}
            onClose={() => setMenu(null)}
          />
        )}
      </AnimatePresence>
    </>
  );
}
