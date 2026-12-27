// What `npm run plex-history` makes of Plex's play history: which movie each play was, and what a diary would gain.
// Pure, so it's tested (plexHistoryDiary.test.ts).
import { fold, sameViewing, type DiaryEntry, type Movie } from '@curatorr/shared';
import type { PlexItem, PlexPlay } from '../integrations/plex.ts';
import { diaryMovie } from '../services/diary.ts';
import { findByIds, indexByIds } from '../services/matching.ts';

/** Where a movie that was played is now: in Curatorr's library, only in Plex, or in neither. */
export type Whereabouts = 'library' | 'plex' | 'gone';

export interface PlayedMovie {
  /** Its movie's id is a stand-in, below zero, when nothing says which one it is on TMDB. */
  entry: DiaryEntry;
  where: Whereabouts;
  /** The movie in Curatorr's library. */
  movie?: Movie;
}

/** Finds one by its title and year, or a year off: Plex and Radarr may go by releases in different countries. */
function titleIndex<T extends { title: string; year: number | null }>(all: T[]) {
  const byTitle = new Map<string, T[]>();
  for (const one of all) byTitle.set(fold(one.title), [...(byTitle.get(fold(one.title)) ?? []), one]);
  return (title: string, year: number | null) => {
    const off = (one: T) => (one.year == null || year == null ? Infinity : Math.abs(one.year - year));
    const nearest = (byTitle.get(fold(title)) ?? []).sort((a, b) => off(a) - off(b))[0];
    return nearest && off(nearest) <= 1 ? nearest : undefined;
  };
}

/** Tells which movie a play was, from what Plex (`items`) and Curatorr have now. */
export function identifier(items: PlexItem[], movies: Movie[]): (play: PlexPlay) => PlayedMovie {
  const byKey = new Map(items.map((i) => [i.ratingKey, i]));
  const byIds = indexByIds(movies);
  const itemTitled = titleIndex(items);
  const movieTitled = titleIndex(movies);
  const standIns = new Map<string, number>();

  return (play) => {
    const { title, releaseYear: year } = play;
    // A library made anew numbers its items anew, so the play of a movie that's still there may only have its title.
    const item = (play.ratingKey != null ? byKey.get(play.ratingKey) : undefined) ?? itemTitled(title, year);
    const movie = (item && findByIds(byIds, item)) ?? movieTitled(title, year);
    const key = `${fold(title)}|${year}`;
    const known = movie?.tmdbId ?? item?.tmdbId;
    if (known == null && !standIns.has(key)) standIns.set(key, -1 - standIns.size);
    return {
      entry: {
        tmdbId: known ?? standIns.get(key)!,
        at: play.at,
        movie: movie
          ? diaryMovie(movie)
          : { title, year, runtime: null, certification: null, genres: [], moods: [], posterUrl: null },
      },
      where: movie ? 'library' : item ? 'plex' : 'gone',
      movie,
    };
  };
}

/** The plays that aren't in the diary yet, each viewing once. */
export function missingFrom(diary: DiaryEntry[], plays: PlayedMovie[]): PlayedMovie[] {
  const found: PlayedMovie[] = [];
  for (const p of plays) {
    const { tmdbId, at, movie } = p.entry;
    const same = (e: DiaryEntry) =>
      sameViewing(e.at, at) && (e.tmdbId === tmdbId || (tmdbId < 0 && fold(e.movie.title) === fold(movie.title)));
    if (!diary.some(same) && !found.some((f) => same(f.entry))) found.push(p);
  }
  return found;
}
