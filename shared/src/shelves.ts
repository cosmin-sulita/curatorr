// The first question's shortcuts: what just arrived, the season's movies, the watchlist, and what to watch again.
import type { ComingBack } from './again.ts';
import { DAY, daysBefore, pickingDay } from './clock.ts';
import { JUST_ARRIVED, SEASONS, WATCHLIST, WATCH_AGAIN, seasonById, type SeasonDef } from './taxonomy.ts';
import { keywordPhrases } from './tagger.ts';
import type { Movie } from './types.ts';

/** What the shortcuts go by, besides the movies whoever is picking may be offered. */
export interface ShelfOptions extends ComingBack {
  /** The movies someone picking has on their watchlist (`wantedIds`). */
  wanted?: Set<number>;
}

/** When the movie arrived in the library: its file's import, or Radarr's added date when that isn't known. */
export function arrivalTime(m: Movie): number | null {
  const t = Date.parse(m.arrivedAt ?? m.addedAt ?? '');
  return Number.isFinite(t) ? t : null;
}

/** Days since the movie arrived, or null when unknown. */
export function daysInLibrary(m: Movie, now: number): number | null {
  const at = arrivalTime(m);
  return at == null ? null : Math.max(0, (now - at) / DAY);
}

/** Days since it arrived as people say it, for the "Added … ago" chip: last night's file came yesterday. */
export function arrivedDaysAgo(m: Movie, now: number): number | null {
  const at = arrivalTime(m);
  return at == null ? null : daysBefore(at, now);
}

/** "Just arrived" offers the movies that arrived this recently. */
const JUST_ARRIVED_DAYS = 30;

/** Whether the movie is among those "Just arrived" offers at `now`. */
export function arrivedLately(m: Movie, now: number) {
  const days = daysInLibrary(m, now);
  return days != null && days <= JUST_ARRIVED_DAYS;
}

/** A movie set on the season's holiday itself gets this much on the season's shortcut, so those lead it. */
export const SEASON_BONUS = 5;

/** The season the evening of `now` belongs to, if any. */
export function seasonFor(now: number): SeasonDef | null {
  const month = Number(pickingDay(now).slice(5, 7));
  return SEASONS.find((s) => s.month === month) ?? null;
}

/**
 * Whether each movie is set on a season's holiday, by season. The shortcut and its tile ask about every movie on each
 * request, and splitting the keywords is the slow part. A movie's keywords never change: a sync brings new objects.
 */
const onHolidayBySeason = new Map<string, WeakMap<Movie, boolean>>();

/** Whether one of the movie's keywords holds a holiday term, as a whole word: "halloween party" does. */
export function onHoliday(m: Movie, season: SeasonDef) {
  let known = onHolidayBySeason.get(season.id);
  if (!known) onHolidayBySeason.set(season.id, (known = new WeakMap()));
  let on = known.get(m);
  if (on === undefined) {
    on = m.keywords.some((k) => [...keywordPhrases(k)].some((p) => season.keywords.includes(p)));
    known.set(m, on);
  }
  return on;
}

/** Whether the movie fits the season: one of its genres, enough of one of its themes, or set on the holiday itself. */
export function inSeason(m: Movie, season: SeasonDef) {
  return (
    Boolean(season.genres?.some((g) => m.genres.includes(g))) ||
    Object.entries(season.themes ?? {}).some(([theme, least]) => (m.themes[theme] ?? 0) >= least) ||
    onHoliday(m, season)
  );
}

/**
 * Whether a movie that's new to someone picking belongs on the shortcut's shelf; without one, every movie does. None
 * belongs on Watch again, and only those `wanted` on the Watchlist.
 */
export function matchesShelf(m: Movie, shelf: string | null | undefined, now: number, wanted?: Set<number>) {
  if (!shelf) return true;
  if (shelf === JUST_ARRIVED.id) return arrivedLately(m, now);
  if (shelf === WATCHLIST.id) return Boolean(wanted?.has(m.id));
  const season = seasonById.get(shelf);
  return season ? inSeason(m, season) : false;
}

/**
 * The movies a shortcut offers; without one, all of `eligible`. A season also brings back those everyone picking saw
 * long enough ago, last year's among them, and Watch again offers nothing else, without the ones someone found only
 * fine.
 */
export function shelfMovies(
  eligible: Movie[],
  shelf: string | null | undefined,
  now: number,
  { seen, again, wanted }: ShelfOptions,
): Movie[] {
  if (!shelf) return eligible;
  if (shelf === WATCH_AGAIN.id) return (again ?? []).filter((m) => seen?.get(m.id)?.favourite);
  const movies = eligible.filter((m) => matchesShelf(m, shelf, now, wanted));
  const season = seasonById.get(shelf);
  if (!season || !again) return movies;
  // Already among them while watched movies may come up anyway.
  const known = new Set(movies.map((m) => m.id));
  return [...movies, ...again.filter((m) => !known.has(m.id) && inSeason(m, season))];
}
