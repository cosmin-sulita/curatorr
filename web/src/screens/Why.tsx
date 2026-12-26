import clsx from 'clsx';
import { ChevronRight, CircleCheck, CircleSlash } from 'lucide-react';
import { motion } from 'motion/react';
import type { ReactNode } from 'react';
import { BackButton, Shell } from '../components/Shell';
import { Title } from '../components/Title';
import { Button, Img, Notice, PICTURE, SearchField, sized, Spinner } from '../components/ui';
import { errorMessage, useStatus, useWhy, useWhySearch } from '../lib/api';
import { Link, useUrlSearch } from '../lib/router';
import { whyText, type WhyText } from '../lib/why';
import { ENTERED, ENTRANCE_SPRING, useEntrance } from '../lib/wizard';

function Page({ children }: { children: ReactNode }) {
  const entrance = useEntrance();
  return (
    <Shell>
      <div className="flex h-11 items-center">
        <BackButton />
      </div>
      <motion.section initial={entrance} animate={ENTERED} transition={ENTRANCE_SPRING} className="pt-6 pb-10">
        <Title className="text-[44px] sm:text-6xl">Why isn't this offered?</Title>
        {children}
      </motion.section>
    </Shell>
  );
}

function State({ loading, error, retry }: { loading: boolean; error: unknown; retry: () => void }) {
  if (loading) {
    return (
      <div className="grid place-items-center py-16">
        <Spinner className="size-8" />
      </div>
    );
  }
  if (!error) return null;
  return (
    <div className="mt-6 flex flex-col items-start gap-3">
      <Notice>{errorMessage(error)}</Notice>
      <Button onClick={retry}>Try again</Button>
    </div>
  );
}

/** Finds the movie to ask about, among the library's that the profile may see. */
export function WhyScreen({ search }: { search: URLSearchParams }) {
  const { query, text, setText, commit } = useUrlSearch('/settings/why', search);
  const { data, isLoading, isFetching, isPlaceholderData, error, refetch } = useWhySearch(query);
  const found = query ? data : undefined;

  return (
    <Page>
      <p className="mt-3 max-w-2xl text-muted">
        Find a movie to see what keeps it out of the picks, or where it ranks tonight and what lowers it.
      </p>
      <SearchField
        value={text}
        onChange={setText}
        onSearch={commit}
        label="Search your library"
        placeholder="Search your library"
        className="mt-6"
      />
      <State loading={isLoading} error={query && error} retry={refetch} />
      {found?.length === 0 && (
        <p className="mt-6 max-w-2xl text-muted">
          Nothing in your library matches “{query}”. Curatorr only knows the movies Radarr has downloaded, as of the last
          library sync.
        </p>
      )}
      {found && found.length > 0 && (
        <ul
          className={clsx(
            'mt-6 grid grid-cols-3 gap-x-3 gap-y-5 transition-opacity sm:grid-cols-4 md:grid-cols-5',
            isFetching && isPlaceholderData && 'opacity-60',
          )}
        >
          {found.map((m) => (
            <li key={m.id}>
              <Link to={`/settings/why/${m.id}`} className="group press block transition">
                <Img
                  src={sized(m.posterUrl, PICTURE.grid)}
                  className="aspect-[2/3] w-full rounded-xl object-cover ring-1 ring-line transition group-hover:ring-2 group-hover:ring-accent-2"
                />
                <span className="mt-2 line-clamp-2 text-sm font-medium">{m.title}</span>
                <span className="block text-xs text-muted">{m.year}</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </Page>
  );
}

/** What keeps the movie out, for whoever is picking on this device, then for each profile an administrator may see. */
export function WhyMovieScreen({ movieId }: { movieId: number }) {
  const { data, isLoading, error, refetch } = useWhy(movieId);
  const { data: status } = useStatus();
  const movie = data?.movie;
  return (
    <Page>
      <State loading={isLoading} error={!data && error} retry={refetch} />
      {data && movie && (
        <>
          <div className="mt-6 flex items-center gap-4">
            <Img
              src={sized(movie.posterUrl, PICTURE.fan)}
              className="aspect-[2/3] w-16 shrink-0 rounded-lg object-cover ring-1 ring-line"
            />
            <div className="min-w-0">
              <h2 className="text-xl leading-snug font-semibold">{movie.title}</h2>
              <p className="mt-0.5 text-sm text-muted">{[movie.year, movie.certification].filter(Boolean).join(' · ')}</p>
            </div>
          </div>
          <ul className="mt-6 grid gap-3">
            {data.answers.map((answer) => (
              <Answer
                key={answer.people.map((p) => p.id).join()}
                answer={whyText(answer, { movie, me: status?.profile?.id, server: status?.server ?? null })}
              />
            ))}
          </ul>
        </>
      )}
    </Page>
  );
}

function Answer({ answer: { who, offered, verdict, lines } }: { answer: WhyText }) {
  const Icon = offered ? CircleCheck : CircleSlash;
  return (
    <li className="rounded-2xl bg-surface p-5 ring-1 ring-line">
      <h3 className="font-semibold">{who}</h3>
      <p className={clsx('mt-1 flex items-center gap-2 text-sm', offered ? 'text-emerald-300' : 'text-amber-300')}>
        <Icon className="size-4 shrink-0" aria-hidden />
        {verdict}
      </p>
      <ul className="mt-3 grid gap-3">
        {lines.map(({ text, link }) => (
          <li key={text} className="flex items-center justify-between gap-4">
            <span className="min-w-0 text-muted">{text}</span>
            {link && (
              <Link
                to={link.to}
                className="press -my-2.5 flex h-11 shrink-0 items-center gap-0.5 text-sm font-medium text-indigo-300 transition hover:text-fg"
              >
                {link.label} <ChevronRight className="size-4" aria-hidden />
              </Link>
            )}
          </li>
        ))}
      </ul>
    </li>
  );
}
