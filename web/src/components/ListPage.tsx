import { fold, type ListedMovie } from '@curatorr/shared';
import clsx from 'clsx';
import { Plus } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { useState, type ReactNode } from 'react';
import { errorMessage, useHidden, useStatus } from '../lib/api';
import { plural } from '../lib/format';
import type { ProfileList } from '../lib/marks';
import { Link } from '../lib/router';
import { ENTERED, ENTRANCE_SPRING, useEntrance } from '../lib/wizard';
import { BackButton, Shell } from './Shell';
import { focusTitle, Title } from './Title';
import { Button, buttonClass, Notice, SearchField, Spinner } from './ui';

/** Movies shown at a time: each poster is fetched as soon as it's on the page, and a list can grow to hundreds. */
const PAGE = 30;
/** Longer lists get a search field. */
const SEARCH_FROM = 12;

/**
 * One of the profile's lists on a page of its own: what it is, a search field once it's long, and its movies, a page at
 * a time. `grid` lays them out, and `children` draws one.
 */
export function ListPage<T extends { movie: ListedMovie }>({
  list,
  movies,
  grid,
  children,
}: {
  list: ProfileList;
  /** All that's on it now, newest first. A list holds each movie once, so movies key it. */
  movies: T[];
  grid: string;
  children: (item: T) => ReactNode;
}) {
  const { data: status } = useStatus();
  const server = status?.server ?? null;
  const marked = useHidden();
  const [query, setQuery] = useState('');
  const [limit, setLimit] = useState(PAGE);
  const entrance = useEntrance();

  const q = fold(query.trim());
  const found = q ? movies.filter(({ movie }) => fold(`${movie.title} ${movie.year ?? ''}`).includes(q)) : movies;

  return (
    <Shell>
      <div className="flex h-11 items-center">
        <BackButton />
      </div>

      <motion.section
        initial={entrance}
        animate={ENTERED}
        transition={ENTRANCE_SPRING}
        className="pt-6 pb-10"
      >
        <Title className="text-[44px] sm:text-6xl">{list.title}</Title>
        {marked.data && (
          <p className="mt-3 text-muted">
            {movies.length ? list.lede(server, status?.watchAgain ?? false) : `Nothing here. ${list.hint(server)}.`}
          </p>
        )}

        {marked.data && list.addAt && (
          <Link to={list.addAt} className={buttonClass('secondary', 'md', 'mt-5')}>
            <Plus className="size-4" aria-hidden />
            Add movies
          </Link>
        )}

        {(movies.length > SEARCH_FROM || query) && (
          <SearchField
            value={query}
            onChange={setQuery}
            label="Search this list"
            placeholder={`Search ${plural(movies.length, 'movie')}`}
            className="mt-6"
          />
        )}

        {marked.isLoading && (
          <div className="grid place-items-center py-16">
            <Spinner className="size-8" />
          </div>
        )}

        {marked.error && !marked.data && (
          <div className="mt-6 flex flex-col items-start gap-3">
            <Notice>{errorMessage(marked.error)}</Notice>
            <Button onClick={() => marked.refetch()}>Try again</Button>
          </div>
        )}

        {q && found.length === 0 && <p className="mt-6 text-muted">Nothing on this list matches “{query.trim()}”.</p>}

        {found.length > 0 && (
          // Keyed by the search, so typing swaps the results at once instead of fading out the ones that went.
          <ul key={q} className={clsx('relative mt-6 grid', grid)}>
            <AnimatePresence mode="popLayout" initial={false}>
              {found.slice(0, limit).map((item) => (
                <motion.li
                  key={item.movie.id}
                  layout
                  exit={{ opacity: 0, scale: 0.9, transition: { duration: 0.18 } }}
                  className="flex flex-col"
                >
                  {children(item)}
                </motion.li>
              ))}
            </AnimatePresence>
          </ul>
        )}

        {found.length > limit && (
          <Button className="mt-8" onClick={() => setLimit((l) => l + PAGE)}>
            Show {Math.min(PAGE, found.length - limit)} more
          </Button>
        )}
      </motion.section>
    </Shell>
  );
}

/** `button` leaves the page with its movie, so the keyboard's focus moves on to the next one's, or to the title. */
export function passFocusOn(button: HTMLElement) {
  if (document.activeElement !== button) return;
  const item = button.closest('li');
  const next = (item?.nextElementSibling ?? item?.previousElementSibling)?.querySelector('button');
  if (next) next.focus();
  else focusTitle();
}
