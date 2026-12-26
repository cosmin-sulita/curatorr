import { genreById } from '@curatorr/shared';
import { useQueryClient } from '@tanstack/react-query';
import clsx from 'clsx';
import { motion } from 'motion/react';
import { useState } from 'react';
import { BackButton, Shell } from '../components/Shell';
import { Title } from '../components/Title';
import { useToast } from '../components/Toast';
import { Button, Notice, Spinner, Toggle } from '../components/ui';
import { afterLibraryChange, errorMessage, saveRuledOut, useGenres } from '../lib/api';
import { plural } from '../lib/format';
import { TagIcon } from '../lib/icons';
import { ENTERED, ENTRANCE_SPRING, useEntrance } from '../lib/wizard';

/** The library's genres, each with a switch: off, the profile is never offered its movies, on its own or in a group. */
export function GenresScreen() {
  const genres = useGenres();
  const qc = useQueryClient();
  const toast = useToast();
  const entrance = useEntrance();
  // What was switched here, which shows at once and holds while the list reloads: a reload that started before a second
  // switch went through mustn't turn that one back for a moment.
  const [changed, setChanged] = useState<ReadonlyMap<string, boolean>>(() => new Map());

  const change = async (genre: string, ruledOut: boolean) => {
    setChanged((c) => new Map(c).set(genre, ruledOut));
    try {
      await saveRuledOut(genre, ruledOut);
    } catch (err) {
      // Back to how it was, unless they've switched it again since.
      setChanged((c) => (c.get(genre) === ruledOut ? new Map(c).set(genre, !ruledOut) : c));
      toast({ message: errorMessage(err) });
    }
    afterLibraryChange(qc);
  };

  return (
    <Shell>
      <div className="flex h-11 items-center">
        <BackButton />
      </div>

      <motion.section initial={entrance} animate={ENTERED} transition={ENTRANCE_SPRING} className="pt-6 pb-10">
        <Title className="text-[44px] sm:text-6xl">Genres</Title>
        <p className="mt-3 max-w-2xl text-muted">
          Switch off what you never want to watch. Its movies stay out of your picks, and out of any group you're in,
          whatever other genres they have.
        </p>

        {genres.isLoading && (
          <div className="grid place-items-center py-16">
            <Spinner className="size-8" />
          </div>
        )}

        {genres.error && !genres.data && (
          <div className="mt-6 flex flex-col items-start gap-3">
            <Notice>{errorMessage(genres.error)}</Notice>
            <Button onClick={() => genres.refetch()}>Try again</Button>
          </div>
        )}

        {genres.data?.length === 0 && <p className="mt-6 text-muted">They show here once your library has movies.</p>}

        <ul className="mt-6 grid gap-3 sm:grid-cols-2">
          {genres.data?.map(({ id, movies, ruledOut }) => {
            const { label, icon } = genreById.get(id)!;
            const off = changed.get(id) ?? ruledOut;
            return (
              <li key={id} className="flex items-center gap-4 rounded-2xl bg-surface py-3 pr-5 pl-4 ring-1 ring-line">
                <span
                  className={clsx(
                    'grid size-11 shrink-0 place-items-center rounded-xl bg-raised transition',
                    off ? 'text-faint' : 'text-indigo-300',
                  )}
                >
                  <TagIcon name={icon} className="size-5" />
                </span>
                <span className="min-w-0 flex-1">
                  <span className={clsx('block leading-snug font-semibold transition', off && 'text-muted')}>{label}</span>
                  <span className="block text-sm text-muted">
                    {plural(movies, 'movie')}
                    {off && ', never offered'}
                  </span>
                </span>
                <Toggle label={label} checked={!off} onChange={(on) => change(id, !on)} />
              </li>
            );
          })}
        </ul>
      </motion.section>
    </Shell>
  );
}
