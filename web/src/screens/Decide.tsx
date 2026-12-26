import type { Deciding, DecidingAction, DecidingPerson, Pick } from '@curatorr/shared';
import { useQueryClient } from '@tanstack/react-query';
import clsx from 'clsx';
import { ChevronRight, Heart, RotateCcw, Undo2, X } from 'lucide-react';
import { AnimatePresence, motion, useMotionValue, useTransform, type MotionValue, type PanInfo } from 'motion/react';
import { useEffect, useLayoutEffect, useRef, useState, type MouseEvent, type ReactNode, type Ref } from 'react';
import { hideBar } from '../components/DecidingInvite';
import { BottomBar, CenteredState, Shell } from '../components/Shell';
import { Title } from '../components/Title';
import { useToast } from '../components/Toast';
import { Avatar, Button, Img, Notice, PICTURE, sized, Spinner, warmImages } from '../components/ui';
import { decide, errorMessage, isOver, refreshQuestions, useDeciding, useDecidingMovies, useStatus } from '../lib/api';
import {
  decidedHeading,
  invitation,
  isOpen,
  likedBy,
  mySwipes,
  nextMovie,
  progress,
  rules,
  waitingFor,
  type Sent,
} from '../lib/deciding';
import { fallBackIfStillHere, listNames, runtime, serverName, vibrate, watchLink, type WatchLink } from '../lib/format';
import { holdTaps, justArrived, leave, navigate } from '../lib/router';
import { Backdrop } from './pick/Backdrop';
import { WatchButton, WatchingButton } from './pick/PickActions';
import { PickDetails } from './pick/PickDetails';
import { TrailerLink } from './pick/TrailerLink';
import { DECIDE_POSTER, LINK, PICK_GRID, PICK_POSTER_IMAGE, swipedBy } from './pick/layout';

/** After a swipe, the buttons wait this long: the next movie is under the finger at once. */
const DOUBLE_TAP_MS = 300;

/** Does something for everyone deciding along. Answers whether it went through; if not, a toast has said why. */
type Act = (action: DecidingAction, opts?: { keepalive?: boolean }) => Promise<boolean>;

interface Stage {
  d: Deciding;
  /** Whose phone this is. */
  profileId: number;
  act: Act;
}

/**
 * "Decide from every phone": who's in, the movies to swipe, whom to wait for, and the one it's going to be, or those that
 * came closest. The phones move on together, whoever's tap it was, so the screen goes by what the server says.
 */
export function DecideScreen() {
  const qc = useQueryClient();
  const toast = useToast();
  const { data: status } = useStatus();
  const { data, error, refetch, isFetching } = useDeciding({ often: true });
  const d = data?.deciding;
  const profileId = status?.profile?.id ?? 0;
  const joined = Boolean(d?.people.find((p) => p.id === profileId)?.joined);
  const { data: picks, error: moviesError, refetch: loadMovies } = useDecidingMovies(d);

  // Another phone can move this one on at any moment: what's under the finger changes, so taps wait.
  const stage = !d ? 'over' : joined ? `${d.phase} ${d.round}` : 'asked';
  const was = useRef(stage);
  useLayoutEffect(() => {
    if (was.current !== stage) holdTaps();
    was.current = stage;
  }, [stage]);

  // Whatever got a no is lower in this person's own picks, also in those loaded ahead.
  useEffect(() => () => refreshQuestions(qc), [qc]);

  if (!data) {
    return (
      <Shell>
        {error ? (
          <CenteredState title="Couldn't load this">
            <Notice>{errorMessage(error)}</Notice>
            <Button onClick={() => refetch()} loading={isFetching}>
              Try again
            </Button>
          </CenteredState>
        ) : (
          <Loading />
        )}
      </Shell>
    );
  }
  if (!d || (!joined && !isOpen(d))) return <Over />;

  const act: Act = async (action, opts) => {
    try {
      await decide(qc, d.id, action, opts);
      return true;
    } catch (err) {
      // Once it's over, the screen says so.
      if (!isOver(err)) toast({ message: errorMessage(err) });
      return false;
    }
  };
  const props = { d, profileId, act };
  if (!joined) return <Asked {...props} />;
  if (d.phase === 'gathering') return <Gathering {...props} />;
  if (!picks) {
    return (
      <Shell>
        {moviesError ? (
          <CenteredState title="Couldn't load the movies">
            <Notice>{errorMessage(moviesError)}</Notice>
            <Button onClick={() => loadMovies()}>Try again</Button>
          </CenteredState>
        ) : (
          <Loading />
        )}
      </Shell>
    );
  }
  if (d.phase === 'swiping') return <Swiping key={d.round} {...props} picks={picks} />;
  if (d.phase === 'closest') return <Closest {...props} picks={picks} />;
  return <Decided key={d.decided?.movieId} {...props} picks={picks} />;
}

const Loading = () => (
  <div className="grid place-items-center py-40">
    <Spinner className="size-8" />
  </div>
);

function Over() {
  return (
    <Shell>
      <CenteredState title="That's over">
        <p className="text-muted">
          It was called off, or it's been a while. To decide from every phone again, start watching together, answer the
          questions and tap it on the pick.
        </p>
        <Button variant="primary" onClick={() => navigate('/', { back: true })}>
          Back to the questions
        </Button>
      </CenteredState>
    </Shell>
  );
}

/** Here without having joined: another one was dealt meanwhile, or by its address. */
function Asked({ d, profileId, act }: Stage) {
  const [joining, join] = useBusy(() => act({ do: 'join' }));
  return (
    <Shell>
      <CenteredState title={invitation(d, profileId)}>
        <p className="text-muted">{rules(d)}</p>
        <Button variant="primary" size="lg" onClick={join} loading={joining}>
          Join
        </Button>
      </CenteredState>
    </Shell>
  );
}

/** Until everyone's in, or someone starts without the rest. */
function Gathering({ d, profileId, act }: Stage) {
  const here = d.people.filter((p) => p.joined);
  const missing = d.people.filter((p) => !p.joined).map((p) => p.name);
  const [starting, start] = useBusy(() => act({ do: 'start' }));
  return (
    <Shell>
      <CenteredState title="Who's in?">
        <p className="text-muted">
          {`${listNames(missing)} can join by opening Curatorr on ${missing.length > 1 ? 'their own phones' : 'their own phone'}. It starts once everyone's in.`}
        </p>
        <People d={d} people={d.people} />
        <div className="mt-4 flex w-full flex-col gap-2">
          <Button variant="primary" size="lg" disabled={here.length < 2} loading={starting} onClick={start}>
            {here.length < 2 ? 'Waiting for the others' : `Start without ${listNames(missing)}`}
          </Button>
          <CallOff d={d} profileId={profileId} act={act} />
        </div>
      </CenteredState>
    </Shell>
  );
}

/** Ends it on every phone, for whoever started it. */
function CallOff({ d, profileId, act }: Stage) {
  const [ending, cancel] = useBusy(async () => {
    if (await act({ do: 'cancel' })) leave();
  });
  if (d.startedBy !== profileId) return null;
  return (
    <button onClick={cancel} className={clsx(LINK, 'justify-center')}>
      {ending && <Spinner className="size-4" />} Call it off for everyone
    </button>
  );
}

/** Everyone's picture, with whether they're in, or how far they are. */
function People({ d, people }: { d: Deciding; people: DecidingPerson[] }) {
  return (
    <ul className="mt-4 flex flex-wrap justify-center gap-x-4 gap-y-5">
      {people.map((p) => (
        <li key={p.id} className="flex w-24 flex-col items-center gap-1 text-center">
          <span className={clsx('mb-1 transition', !p.joined && 'opacity-50')}>
            <Ring p={p} total={d.movieIds.length} full={d.phase === 'gathering' && p.joined} className="size-20 p-1.5" />
          </span>
          <span className="w-full truncate font-semibold">{p.name}</span>
          <span className="text-sm text-muted">{progress(p, d)}</span>
        </li>
      ))}
    </ul>
  );
}

/** Someone's picture in a ring that fills up as they swipe. */
function Ring({ p, total, full, className }: { p: DecidingPerson; total: number; full?: boolean; className: string }) {
  const share = full ? 100 : (100 * p.swiped) / Math.max(1, total);
  return (
    <span
      className={clsx('grid place-items-center rounded-full', className)}
      style={{ background: `conic-gradient(var(--color-focus) ${share}%, rgb(255 255 255 / 0.16) 0)` }}
    >
      <Avatar name={p.name} src={p.avatarUrl} className="size-full ring-2 ring-ink" />
    </span>
  );
}

/** The movies one by one, and once this phone is through, whom it waits for. */
function Swiping({ d, profileId, act, picks }: Stage & { picks: Pick[] }) {
  const { data: status } = useStatus();
  // Swipes show at once, and go out one after another. One that couldn't be saved brings its movie back.
  const [sent, setSent] = useState<Sent>(new Map());
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const [way, setWay] = useState(-1);
  const swipedAt = useRef(-Infinity);

  const mine = mySwipes(d, sent);
  const last = mine.at(-1);
  const nextId = nextMovie(d, sent);
  const pick = picks.find((p) => p.movie.id === nextId);

  const save = (movieId: number, like: boolean | null) => {
    setSent((s) => new Map([...s].filter(([id]) => id !== movieId)).set(movieId, like));
    queue.current = queue.current
      .then(() => act(like === null ? { do: 'unswipe', movieId } : { do: 'swipe', movieId, like }))
      // Unless it was taken back, or swiped again, meanwhile.
      .then(() => setSent((s) => (s.get(movieId) === like ? new Map([...s].filter(([id]) => id !== movieId)) : s)));
  };
  const swipe = (like: boolean) => {
    if (!pick || justArrived() || performance.now() - swipedAt.current < DOUBLE_TAP_MS) return;
    swipedAt.current = performance.now();
    vibrate();
    setWay(like ? 1 : -1);
    save(pick.movie.id, like);
  };
  const undo = () => last && !justArrived() && save(last.movieId, null);

  // The pictures of the next few.
  const at = nextId == null ? d.movieIds.length : d.movieIds.indexOf(nextId);
  useEffect(() => {
    const ahead = d.movieIds.slice(at + 1, at + 4);
    const pictures = picks.filter((p) => ahead.includes(p.movie.id)).flatMap((p) => [p.movie.posterUrl, p.movie.fanartUrl]);
    warmImages(pictures, 'low');
  }, [at, picks, d.movieIds]);

  // As on the pick: each movie starts at the top, and a button that keeps focus says which one it is now.
  const [says, setSays] = useState('');
  const first = useRef(true);
  useLayoutEffect(() => {
    window.scrollTo({ top: 0 });
    if (!first.current && pick) setSays(`Next: ${pick.movie.title}${pick.movie.year ? `, ${pick.movie.year}` : ''}`);
    first.current = false;
  }, [nextId]); // Only a new movie

  if (!pick) return <Waiting d={d} profileId={profileId} act={act} onUndo={undo} />;

  const actions = (
    <SwipeActions onNo={() => swipe(false)} onYes={() => swipe(true)} onUndo={undo} canUndo={mine.length > 0} />
  );
  return (
    <>
      <Backdrop src={pick.movie.fanartUrl ?? pick.movie.posterUrl} />
      <Shell wide>
        <p className="sr-only" aria-live="polite">
          {says}
        </p>
        <div className={PICK_GRID}>
          <AnimatePresence mode="popLayout" initial={false} custom={way}>
            <Card key={pick.movie.id} pick={pick} way={way} onSwipe={swipe} hint={mine.length === 0} />
          </AnimatePresence>
          <div className="relative min-w-0">
            <PickDetails
              pick={pick}
              heading={`${mine.length + 1} of ${d.movieIds.length}${pick.closeMatch ? ', close match' : ''}`}
              limits={[]}
              besideButton={false}
              showEndTime={status?.showEndTime ?? false}
              startedAt={null}
              shuffling={false}
              libraryTotal={undefined}
            />
            {/* Outside the details, which are new with each movie. */}
            <ul className="absolute -top-2.5 right-0 flex gap-1.5" aria-label="How far everyone is">
              {d.people
                .filter((p) => p.joined)
                .map((p) => (p.id === profileId ? { ...p, swiped: mine.length } : p))
                .map((p) => (
                  <li key={p.id} title={`${p.name}: ${progress(p, d)}`}>
                    <Ring p={p} total={d.movieIds.length} className="size-9 p-1" />
                    <span className="sr-only">{`${p.name}: ${progress(p, d)}`}</span>
                  </li>
                ))}
            </ul>
            <div className="mt-7 hidden max-w-md md:block">{actions}</div>
            <div className="mt-2 flex flex-wrap gap-x-6">
              <TrailerLink id={pick.movie.trailerId} />
              <CallOff d={d} profileId={profileId} act={act} />
            </div>
          </div>
        </div>
        <div className="h-28 md:hidden" aria-hidden />
      </Shell>
      <BottomBar>{actions}</BottomBar>
    </>
  );
}

/** A movie's poster, dragged right or left, with what letting go would say. */
function Card({
  pick,
  way,
  onSwipe,
  hint,
  ref,
}: {
  pick: Pick;
  /** Which way the last one went, so this one's exit follows the swipe. */
  way: number;
  onSwipe: (like: boolean) => void;
  hint: boolean;
  ref?: Ref<HTMLDivElement>;
}) {
  const x = useMotionValue(0);
  const rotate = useTransform(x, [-240, 240], [-10, 10]);
  const yes = useTransform(x, [30, 100], [0, 1]);
  const no = useTransform(x, [-100, -30], [1, 0]);
  const onDragEnd = (_: unknown, info: PanInfo) => {
    const side = swipedBy(info);
    if (side) onSwipe(side === 'right');
  };
  return (
    <motion.div
      ref={ref}
      drag="x"
      dragConstraints={{ left: 0, right: 0 }}
      dragElastic={0.7}
      onDragEnd={onDragEnd}
      style={{ x, rotate }}
      custom={way}
      variants={{ gone: (to: number) => ({ x: 420 * to, opacity: 0, transition: { duration: 0.28 } }) }}
      initial={{ y: 60, opacity: 0, scale: 0.94 }}
      animate={{ y: 0, opacity: 1, scale: 1 }}
      exit="gone"
      transition={{ type: 'spring', stiffness: 260, damping: 24 }}
      className={`${DECIDE_POSTER} cursor-grab touch-pan-y active:cursor-grabbing`}
    >
      <div className="relative">
        <Img src={pick.movie.posterUrl} alt={`${pick.movie.title} poster`} draggable={false} className={PICK_POSTER_IMAGE} />
        <Stamp opacity={yes} className="bg-accent-gradient">
          <Heart className="size-7 fill-current" />
        </Stamp>
        <Stamp opacity={no} className="bg-raised">
          <X className="size-7" />
        </Stamp>
      </div>
      {hint && (
        <p className="-mx-16 mt-3 text-center text-xs text-fg/85 md:hidden">Swipe right if you'd watch it, left if not</p>
      )}
    </motion.div>
  );
}

function Stamp({ opacity, className, children }: { opacity: MotionValue<number>; className: string; children: ReactNode }) {
  return (
    <motion.span style={{ opacity }} className="pointer-events-none absolute inset-0 grid place-items-center" aria-hidden>
      <span className={clsx('grid size-14 place-items-center rounded-full text-white shadow-lg shadow-black/50', className)}>
        {children}
      </span>
    </motion.span>
  );
}

function SwipeActions({
  onNo,
  onYes,
  onUndo,
  canUndo,
}: {
  onNo: () => void;
  onYes: () => void;
  onUndo: () => void;
  canUndo: boolean;
}) {
  return (
    <div className="grid grid-cols-[3.5rem_1fr_1fr] gap-2 max-[359px]:grid-cols-[3rem_1fr_1fr]">
      <button
        onClick={onUndo}
        // Not `disabled`, which would drop the keyboard's focus with the last one taken back.
        aria-disabled={!canUndo}
        aria-label="Undo"
        className="press grid h-14 place-items-center rounded-xl bg-raised/80 text-fg ring-1 ring-line transition aria-disabled:cursor-default aria-disabled:opacity-40"
      >
        <Undo2 className="size-5" aria-hidden />
      </button>
      <Button size="lg" className="px-2!" onClick={onNo}>
        <X className="size-5 max-[359px]:hidden" aria-hidden /> Not tonight
      </Button>
      <Button variant="primary" size="lg" className="px-2!" onClick={onYes}>
        <Heart className="size-5 max-[359px]:hidden" aria-hidden /> I'd watch it
      </Button>
    </div>
  );
}

/** This phone is through before the others. */
function Waiting({ d, profileId, act, onUndo }: Stage & { onUndo: () => void }) {
  const others = waitingFor(d, profileId);
  // It takes the place of the swipe buttons, and they take its place after Undo.
  useLayoutEffect(() => {
    holdTaps();
    return holdTaps;
  }, []);
  const [ending, finish] = useBusy(() => act({ do: 'finish' }));
  return (
    <Shell>
      {/* Their last swipe may still be on its way to the server. */}
      <CenteredState title={others.length ? `Waiting for ${listNames(others)}` : 'One moment'}>
        <p className="text-muted">You've swiped them all. As soon as there's one you all like, it shows here.</p>
        <People d={d} people={d.people.filter((p) => p.joined)} />
        <div className="mt-4 flex flex-wrap justify-center gap-3">
          <Button onClick={finish} loading={ending}>
            Don't wait
          </Button>
          <Button variant="ghost" onClick={onUndo}>
            <Undo2 className="size-4" aria-hidden /> Undo the last one
          </Button>
        </div>
        <CallOff d={d} profileId={profileId} act={act} />
      </CenteredState>
    </Shell>
  );
}

/** Nothing you all like: the closest ones, to settle on one, or more movies. */
function Closest({ d, profileId, act, picks }: Stage & { picks: Pick[] }) {
  const [choosing, setChoosing] = useState<number | null>(null);
  const [dealing, more] = useBusy(() => act({ do: 'more' }));
  const movies = d.closest.flatMap((c) => {
    const movie = picks.find((p) => p.movie.id === c.movieId)?.movie;
    return movie ? [{ movie, likedBy: likedBy(d, c.likedBy, profileId) }] : [];
  });
  const choose = async (movieId: number) => {
    if (choosing != null || justArrived()) return;
    setChoosing(movieId);
    await act({ do: 'choose', movieId });
    setChoosing(null);
  };
  return (
    <Shell>
      <div className="mx-auto max-w-xl pt-6 pb-10 sm:pt-12">
        <Title className="text-4xl text-balance sm:text-5xl">{movies.length ? 'Nothing you all like' : 'Nobody liked any of these'}</Title>
        <p className="mt-3 text-muted">
          {movies.length ? 'These came closest. Tap one to settle on it for everyone.' : 'No movie got a yes from any of you.'}
        </p>
        {movies.length > 0 && (
          <ul className="mt-6 grid gap-2">
            {movies.map(({ movie, likedBy }) => (
              <li key={movie.id}>
                <button
                  onClick={() => void choose(movie.id)}
                  aria-disabled={choosing != null}
                  className="press-row flex w-full items-center gap-4 rounded-2xl bg-surface p-3 text-left ring-1 ring-line transition hover:bg-raised"
                >
                  <Img src={sized(movie.posterUrl, PICTURE.fan)} alt="" className="aspect-[2/3] w-14 shrink-0 rounded-lg object-cover" />
                  <span className="min-w-0 flex-1">
                    <span className="line-clamp-2 leading-snug font-semibold">{movie.title}</span>
                    <span className="block text-sm text-faint">{[movie.year, runtime(movie.runtime)].filter(Boolean).join(', ')}</span>
                    <span className="block text-sm text-indigo-200">{likedBy}</span>
                  </span>
                  {choosing === movie.id ? (
                    <Spinner className="size-5 shrink-0" />
                  ) : (
                    <ChevronRight className="size-5 shrink-0 text-muted" aria-hidden />
                  )}
                </button>
              </li>
            ))}
          </ul>
        )}
        {d.more === 0 && <p className="mt-6 text-sm text-muted">Those were all the movies for your answers.</p>}
        <div className="mt-6 flex flex-wrap gap-3">
          {d.more > 0 && (
            <Button variant={movies.length ? 'secondary' : 'primary'} onClick={more} loading={dealing}>
              {`Deal ${d.more} more`}
            </Button>
          )}
          <Button variant="ghost" onClick={() => navigate('/', { back: true })}>
            <RotateCcw className="size-4" aria-hidden /> Start over
          </Button>
        </div>
        <div className="mt-4">
          <CallOff d={d} profileId={profileId} act={act} />
        </div>
      </div>
    </Shell>
  );
}

/** The movie it's going to be, on every phone. */
function Decided({ d, profileId, act, picks }: Stage & { picks: Pick[] }) {
  const { data: status } = useStatus();
  const toast = useToast();
  const pick = picks.find((p) => p.movie.id === d.decided?.movieId);
  const [saving, setSaving] = useState(false);
  // The bar on the other screens has nothing left to say.
  useEffect(() => {
    hideBar(d);
    vibrate(30);
  }, []); // Once: each movie has a screen of its own
  if (!pick) return <Loading />;
  const m = pick.movie;
  const watching = d.watchingSince != null;

  // The tap on the link itself does the navigation; this only records it, for everyone.
  const watch = (e: MouseEvent<HTMLAnchorElement>, link: WatchLink) => {
    if (justArrived()) {
      e.preventDefault();
      return;
    }
    void act({ do: 'watch' }, { keepalive: true });
    if (link.fallback) fallBackIfStillHere(link.fallback);
  };
  const toggleWatching = async () => {
    if (saving || justArrived()) return;
    setSaving(true);
    vibrate();
    const saved = await act({ do: watching ? 'unwatch' : 'watch' });
    setSaving(false);
    if (saved && !watching) toast({ message: `Enjoy ${m.title}! Say how it was afterwards, so it doesn't come up again.` });
  };
  const watchButton = status?.server ? (
    <WatchButton link={watchLink(m.watchAppUrl, m.watchUrl)} server={serverName(status.server)} onWatch={watch} />
  ) : (
    <WatchingButton on={watching} onClick={() => void toggleWatching()} />
  );
  return (
    <>
      <Backdrop src={m.fanartUrl ?? m.posterUrl} />
      <Shell wide>
        <div className={PICK_GRID}>
          <motion.div
            initial={{ opacity: 0, scale: 0.7, rotate: -6 }}
            animate={{ opacity: 1, scale: 1, rotate: 0 }}
            transition={{ type: 'spring', stiffness: 220, damping: 16 }}
            className={DECIDE_POSTER}
          >
            <Img src={m.posterUrl} alt={`${m.title} poster`} draggable={false} className={PICK_POSTER_IMAGE} />
          </motion.div>
          <div className="min-w-0">
            <PickDetails
              pick={{ ...pick, closeMatch: false }}
              heading={decidedHeading(d, profileId)}
              limits={[]}
              besideButton={false}
              showEndTime={status?.showEndTime ?? false}
              startedAt={d.watchingSince}
              shuffling={false}
              libraryTotal={undefined}
            />
            <div className="mt-7 hidden md:block">{watchButton}</div>
            <div className="mt-2 flex flex-wrap items-center gap-x-6">
              <TrailerLink id={m.trailerId} />
              {d.decided?.by != null && !watching && <Reopen act={act} />}
            </div>
          </div>
        </div>
        <div className="h-28 md:hidden" aria-hidden />
      </Shell>
      <BottomBar>{watchButton}</BottomBar>
    </>
  );
}

/** Tapped the wrong one of the closest, or somebody minds. */
function Reopen({ act }: { act: Act }) {
  const [going, reopen] = useBusy(() => act({ do: 'reopen' }));
  return (
    <Button variant="ghost" className="-ml-4" onClick={reopen} loading={going}>
      {!going && <RotateCcw className="size-4" aria-hidden />} Back to the others
    </Button>
  );
}

/** Runs one at a time, and not for the second tap of a double one. */
function useBusy(run: () => Promise<unknown>): [boolean, () => void] {
  const [busy, setBusy] = useState(false);
  const start = async () => {
    if (busy || justArrived()) return;
    setBusy(true);
    try {
      await run();
    } finally {
      setBusy(false);
    }
  };
  return [busy, () => void start()];
}
