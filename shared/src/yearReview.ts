import { dayStart } from './clock.ts';
import { USUAL_RUNTIME } from './howWasIt.ts';
import { MOODS } from './taxonomy.ts';
import type { DiaryMovie, YearMovie, YearReview } from './types.ts';

const HOUR = 60 * 60 * 1000;
/**
 * A movie watched twice within this long is one viewing: Curatorr knows when it was started, the media server when it
 * ended, and those who watched along may each have a time of their own.
 */
const SAME_VIEWING_MS = 12 * HOUR;
/** More movies than this in one evening were ticked in bulk on the media server, not watched. */
const MOST_AN_EVENING = 6;
/** Fewer movies than this say little of a year. */
export const MIN_YEAR_MOVIES = 5;
const TOP_MOODS = 3;
/** One movie doesn't make a mood. */
const MIN_MOOD_MOVIES = 2;
const POSTERS = 3;

/** One time someone watched a movie. */
export interface DiaryEntry {
  tmdbId: number;
  at: number;
  movie: DiaryMovie;
}

/** Whether two times someone, or two people, watched a movie are the same viewing. */
export const sameViewing = (a: number, b: number) => Math.abs(a - b) <= SAME_VIEWING_MS;

/** The date of the evening `at` belongs to, by the clock of whatever runs this: the server's. */
const evening = (at: number) => new Date(dayStart(at));

/** `Map.groupBy`, which older phones lack. */
function groupBy<T, K>(items: T[], keyOf: (item: T) => K): Map<K, T[]> {
  const groups = new Map<K, T[]>();
  for (const item of items) {
    const key = keyOf(item);
    const group = groups.get(key);
    if (group) group.push(item);
    else groups.set(key, [item]);
  }
  return groups;
}

/** What was watched, in order, without the evenings on which more was ticked than anyone can watch. */
function watchedOnly(diary: DiaryEntry[]): DiaryEntry[] {
  const evenings = groupBy(diary, (e) => dayStart(e.at));
  return [...evenings.values()]
    .filter((entries) => distinct(entries).length <= MOST_AN_EVENING)
    .flat()
    .sort((a, b) => a.at - b.at);
}

/** Each movie once, where it first comes. */
const distinct = (entries: DiaryEntry[]) => [...new Map(entries.map((e) => [e.tmdbId, e])).values()];

/** The years someone watched enough movies in for a review, the latest first. */
export function yearsWatched(diary: DiaryEntry[], now: number): { year: number; movies: number }[] {
  const years = groupBy(watchedOnly(diary), (e) => evening(e.at).getFullYear());
  return [...years]
    .map(([year, entries]) => ({ year, movies: distinct(entries).length }))
    .filter((y) => y.movies >= MIN_YEAR_MOVIES && y.year <= evening(now).getFullYear())
    .sort((a, b) => b.year - a.year);
}

/**
 * Someone's review of a year. `others` are those they may have watched with, `loved` the movies they said they loved,
 * and `diarySince` when their diary began.
 */
export function yearReview(
  year: number,
  diary: DiaryEntry[],
  {
    others,
    loved,
    diarySince,
    now,
  }: {
    others: { profile: YearReview['together'][number]['profile']; diary: DiaryEntry[] }[];
    loved: ReadonlySet<number>;
    diarySince: number | null;
    now: number;
  },
): YearReview {
  const entries = watchedOnly(diary).filter((e) => evening(e.at).getFullYear() === year);
  const movies = distinct(entries);
  return {
    year,
    soFar: evening(now).getFullYear() === year,
    movies: movies.length,
    minutes: entries.reduce((sum, e) => sum + (e.movie.runtime || USUAL_RUNTIME), 0),
    most: mostWatched(entries),
    moods: topMoods(movies),
    together: others
      .map(({ profile, diary }) => ({ profile, shared: sharedWith(watchedOnly(diary), entries) }))
      .filter((o) => o.shared.length > 0)
      .sort((a, b) => b.shared.length - a.shared.length)
      .map(({ profile, shared }) => ({ profile, movies: shared.length, posters: lastPosters(shared).slice(0, POSTERS) })),
    loved: movies.filter((e) => loved.has(e.tmdbId)).map(toYearMovie),
    months: [...groupBy(entries, (e) => evening(e.at).getMonth())].map(([month, watched]) => ({
      month,
      movies: distinct(watched).map(toYearMovie),
    })),
    diarySince: diarySince != null && evening(diarySince).getFullYear() >= year ? diarySince : null,
  };
}

const toYearMovie = ({ tmdbId, movie: { title, year, posterUrl } }: DiaryEntry): YearMovie => ({ tmdbId, title, year, posterUrl });

/** The movie watched most often, if that's more than once: of several, the last one watched. */
function mostWatched(entries: DiaryEntry[]): YearReview['most'] {
  const times = [...groupBy(entries, (e) => e.tmdbId).values()].filter((t) => t.length > 1);
  const most = times.sort((a, b) => b.length - a.length || b.at(-1)!.at - a.at(-1)!.at)[0];
  return most ? { movie: toYearMovie(most[0]!), times: most.length } : null;
}

/** The moods most of the movies had, with posters of the last ones, each under one mood as long as there are others. */
function topMoods(movies: DiaryEntry[]): YearReview['moods'] {
  const shown = new Set<string>();
  return MOODS.map(({ id }) => ({ id, movies: movies.filter((e) => e.movie.moods.includes(id)) }))
    .filter((m) => m.movies.length >= MIN_MOOD_MOVIES)
    .sort((a, b) => b.movies.length - a.movies.length)
    .slice(0, TOP_MOODS)
    .map((m) => {
      const all = lastPosters(m.movies);
      const posters = [...all.filter((p) => !shown.has(p)), ...all.filter((p) => shown.has(p))].slice(0, POSTERS);
      for (const p of posters) shown.add(p);
      return { id: m.id, movies: m.movies.length, posters };
    });
}

/** The movies of `entries` this person watched too, the same evenings. */
function sharedWith(theirs: DiaryEntry[], entries: DiaryEntry[]): DiaryEntry[] {
  const times = groupBy(theirs, (e) => e.tmdbId);
  return distinct(entries.filter((e) => times.get(e.tmdbId)?.some((t) => sameViewing(t.at, e.at))));
}

/** Their posters, the last ones watched first. */
const lastPosters = (movies: DiaryEntry[]) => movies.flatMap((e) => e.movie.posterUrl ?? []).reverse();

/** The year whose review the first question offers: this one from 26 December on, last year's through January. */
export function yearToOffer(now: number): number | null {
  const d = evening(now);
  if (d.getMonth() === 11 && d.getDate() >= 26) return d.getFullYear();
  return d.getMonth() === 0 ? d.getFullYear() - 1 : null;
}
