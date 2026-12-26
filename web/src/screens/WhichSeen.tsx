import type { WhichSeenMovie } from '@curatorr/shared';
import { useQueryClient } from '@tanstack/react-query';
import clsx from 'clsx';
import { Check } from 'lucide-react';
import { motion } from 'motion/react';
import { useRef, useState } from 'react';
import { BackButton, BottomBar, Shell } from '../components/Shell';
import { Title } from '../components/Title';
import { useToast } from '../components/Toast';
import { Button, Img, Notice, PICTURE, SearchField, sized, Spinner } from '../components/ui';
import { afterLibraryChange, errorMessage, restoreMark, sendFeedback, useStatus, useWhichSeen } from '../lib/api';
import { vibrate } from '../lib/format';
import { stillMarkedMessage, tickedMessage, WHICH_SEEN } from '../lib/marks';
import { justArrived, leave, useUrlSearch } from '../lib/router';
import { ENTERED, ENTRANCE_SPRING, useEntrance } from '../lib/wizard';

/** Movies shown at a time, as on the profile's lists. */
const PAGE = 30;

/**
 * What was ticked and unticked on this visit, by movie. It shows at once, and each movie's changes are saved one after
 * another until what's saved is what shows, so quick taps end up right on a slow server too.
 */
function useTicks() {
  const { data: status } = useStatus();
  const server = status?.server ?? null;
  const qc = useQueryClient();
  const toast = useToast();
  const [ticks, setTicks] = useState<ReadonlyMap<number, boolean>>(() => new Map());
  // The same, for the changes under way: they go on when the page is left.
  const wanted = useRef(new Map<number, boolean>());
  /** Each movie's mark in Curatorr, by the last answer. */
  const marks = useRef(new Map<number, number | null>());
  const saving = useRef(new Set<number>());
  // What the media server did is said once, not for each movie.
  const told = useRef(new Set<string>());

  const show = (id: number, on: boolean) => {
    wanted.current.set(id, on);
    setTicks(new Map(wanted.current));
  };

  const save = async ({ id, title }: WhichSeenMovie) => {
    // The one under way sees to this change too.
    if (saving.current.has(id)) return;
    saving.current.add(id);
    const saved = () => marks.current.get(id) ?? null;
    try {
      while (wanted.current.get(id) !== (saved() != null)) {
        const mark = saved();
        if (mark == null) {
          const res = await sendFeedback(id, 'seen', { longAgo: true });
          marks.current.set(id, res.id);
          const message = tickedMessage(res.server, server);
          if (message && !told.current.has(message)) {
            told.current.add(message);
            toast({ message });
          }
        } else {
          const res = await restoreMark(mark);
          // It's still watched there, so the mark stayed.
          if (res.server === 'failed') {
            show(id, true);
            toast({ message: stillMarkedMessage('seen', title, server) });
          } else marks.current.set(id, null);
        }
      }
    } catch (err) {
      show(id, saved() != null);
      toast({ message: errorMessage(err) });
    }
    saving.current.delete(id);
    afterLibraryChange(qc);
  };

  const isTicked = (m: WhichSeenMovie) => ticks.get(m.id) ?? m.mark != null;
  const toggle = (m: WhichSeenMovie) => {
    if (!marks.current.has(m.id)) marks.current.set(m.id, m.mark);
    vibrate();
    show(m.id, !(wanted.current.get(m.id) ?? m.mark != null));
    void save(m);
  };
  return { isTicked, toggle, count: [...ticks.values()].filter(Boolean).length };
}

/** "Which have you seen?": posters to tick, the best-known movies first, and a search for the rest of the library. */
export function WhichSeenScreen({ search }: { search: URLSearchParams }) {
  const { query, text, setText, commit } = useUrlSearch(WHICH_SEEN, search);
  const { data: status } = useStatus();
  // The list stays loaded behind a search, so clearing it shows the same one, ticks and all.
  const list = useWhichSeen('');
  const results = useWhichSeen(query, query !== '');
  const { data, isLoading, isFetching, isPlaceholderData, error, refetch } = query ? results : list;
  const [limit, setLimit] = useState(PAGE);
  const { isTicked, toggle, count } = useTicks();
  const entrance = useEntrance();
  const movies = query ? data : data?.slice(0, limit);
  const more = query || !data ? 0 : data.length - limit;

  const done = (className?: string) => (
    <Button variant="primary" size="lg" className={className} onClick={() => !justArrived() && leave()}>
      {count ? `Done, ${count} ticked` : 'Done'}
    </Button>
  );

  return (
    <>
      <Shell>
        <div className="flex h-11 items-center">
          <BackButton />
        </div>

        <motion.section initial={entrance} animate={ENTERED} transition={ENTRANCE_SPRING} className="pt-6 pb-10">
          <Title className="text-[44px] sm:text-6xl">Which have you seen?</Title>
          <p className="mt-3 max-w-2xl text-muted">
            Tick what you've seen. It stays out of your picks
            {status?.watchAgain ? ' until you want to watch it again.' : '.'}
          </p>
          <div className="mt-6 hidden md:block">{done()}</div>

          <SearchField
            value={text}
            onChange={setText}
            onSearch={commit}
            label="Search your library"
            placeholder="Search your library"
            className="mt-6"
          />

          {isLoading && (
            <div className="grid place-items-center py-16">
              <Spinner className="size-8" />
            </div>
          )}

          {error && !data && (
            <div className="mt-6 flex flex-col items-start gap-3">
              <Notice>{errorMessage(error)}</Notice>
              <Button onClick={() => refetch()}>Try again</Button>
            </div>
          )}

          {data?.length === 0 && (
            <p className="mt-6 max-w-2xl text-muted">
              {query
                ? `Nothing in your library matches “${query}”.`
                : 'Nothing left to tick. A search still finds every movie in your library.'}
            </p>
          )}

          {movies && movies.length > 0 && (
            <ul
              className={clsx(
                'mt-6 grid grid-cols-3 gap-x-3 gap-y-5 transition-opacity sm:grid-cols-4 md:grid-cols-5',
                isFetching && isPlaceholderData && 'opacity-60',
              )}
            >
              {movies.map((m) => (
                <li key={m.id}>
                  {m.watched ? <Watched movie={m} /> : <Tick movie={m} ticked={isTicked(m)} onToggle={() => toggle(m)} />}
                </li>
              ))}
            </ul>
          )}

          {more > 0 && (
            <Button className="mt-8" onClick={() => setLimit((l) => l + PAGE)}>
              Show {Math.min(PAGE, more)} more
            </Button>
          )}
          <div className="h-20 md:hidden" aria-hidden />
        </motion.section>
      </Shell>

      <BottomBar>{done('w-full')}</BottomBar>
    </>
  );
}

function Tick({ movie: m, ticked, onToggle }: { movie: WhichSeenMovie; ticked: boolean; onToggle: () => void }) {
  return (
    <button
      type="button"
      aria-pressed={ticked}
      // The second tap of a double tap on what led here lands on a poster.
      onClick={() => !justArrived() && onToggle()}
      className="group press w-full text-left transition"
    >
      <span className="relative block">
        <Img
          src={sized(m.posterUrl, PICTURE.grid)}
          className={clsx(
            'aspect-[2/3] w-full rounded-xl object-cover transition',
            ticked ? 'ring-3 ring-indigo-400' : 'ring-1 ring-line group-hover:ring-2 group-hover:ring-accent-2',
          )}
        />
        {/* Darker under the tick, which then stands out on any poster. */}
        <span className={clsx('absolute inset-0 rounded-xl bg-ink/55 transition', !ticked && 'opacity-0')} />
        <span
          className={clsx(
            'absolute top-2 right-2 grid size-7 place-items-center rounded-full ring-2 transition',
            ticked ? 'bg-indigo-500 text-white ring-white' : 'bg-black/45 text-transparent ring-white/70',
          )}
        >
          <Check className="size-4" strokeWidth={3} aria-hidden />
        </span>
      </span>
      <Caption movie={m} note={null} />
    </button>
  );
}

/** Found by a search, with nothing to tick. */
function Watched({ movie: m }: { movie: WhichSeenMovie }) {
  return (
    <>
      <Img src={sized(m.posterUrl, PICTURE.grid)} className="aspect-[2/3] w-full rounded-xl object-cover ring-1 ring-line" />
      <Caption movie={m} note="Watched" />
    </>
  );
}

function Caption({ movie: m, note }: { movie: WhichSeenMovie; note: string | null }) {
  return (
    <>
      <span className="mt-2 line-clamp-2 text-sm font-medium">{m.title}</span>
      <span className="block text-xs text-muted">{[m.year, note].filter(Boolean).join(' · ')}</span>
    </>
  );
}
