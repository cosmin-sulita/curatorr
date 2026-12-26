// The year in review as the app words it, and which cards its story has.
import { MIN_YEAR_MOVIES, moodById, type YearReview, type YearReviewResponse } from '@curatorr/shared';
import { listNames, plural } from './format';

export const yearUrl = (year: number) => `/year/${year}`;

/** The year in an address like /year/2026, or null. */
export const yearFrom = (path: string) => {
  const year = /^\/year\/(\d{4})$/.exec(path)?.[1];
  return year ? Number(year) : null;
};

/** The story's cards, in order. One with nothing to say is left out. */
export type YearCard = 'opening' | 'total' | 'months' | 'moods' | 'together' | 'loved' | 'all';

export function yearCards(r: YearReview): YearCard[] {
  return [
    'opening',
    'total',
    ...(r.months.length > 1 ? (['months'] as const) : []),
    ...(r.moods.length ? (['moods'] as const) : []),
    ...(r.together.length ? (['together'] as const) : []),
    ...(r.loved.length ? (['loved'] as const) : []),
    'all',
  ];
}

/** How long the movies took: "1 day and 17 hours". */
export function watchTime(minutes: number) {
  const hours = Math.max(1, Math.round(minutes / 60));
  const days = Math.floor(hours / 24);
  const left = hours % 24;
  return [...(days ? [plural(days, 'day')] : []), ...(left ? [plural(left, 'hour')] : [])].join(' and ');
}

/** How often, for a movie watched more than once: "twice", "5 times". */
export const timesOver = (times: number) => (times === 2 ? 'twice' : `${times} times`);

export const monthName = (month: number) => new Date(2026, month, 1).toLocaleDateString('en', { month: 'long' });

/** How many movies each month had, January first, and what to say of the busiest: up to two of them have a name. */
export function busiestMonths(r: YearReview) {
  const counts = Array.from({ length: 12 }, (_, month) => r.months.find((m) => m.month === month)?.movies.length ?? 0);
  const most = Math.max(...counts);
  const names = counts.flatMap((n, month) => (n === most ? [monthName(month)] : []));
  const title =
    names.length > 2 ? 'Month by month' : `${listNames(names)} ${names.length > 1 ? 'were your big months' : 'was your big month'}`;
  return { counts, most, title, line: `${plural(most, 'movie')}${names.length > 1 ? ' each' : ''}` };
}

export const moodLabel = (id: string) => moodById.get(id)?.label ?? id;

/** The year, as its first card and Settings write it. */
const named = (r: Pick<YearReview, 'year' | 'soFar'>) => `${r.year}${r.soFar ? ' so far' : ''}`;

/** A card in a few words, which screen readers hear as it comes. */
export function cardTitle(card: YearCard, r: YearReview): string {
  switch (card) {
    case 'opening':
      return `Your ${named(r)}`;
    case 'total':
      return `You watched ${plural(r.movies, 'movie')}`;
    case 'months':
      return busiestMonths(r).title;
    case 'moods':
      return `Your top mood was ${moodLabel(r.moods[0]!.id)}`;
    case 'together':
      return `You watched with ${listNames(r.together.map((t) => t.profile.name))}`;
    case 'loved':
      return 'You loved';
    case 'all':
      return 'Everything you watched';
  }
}

/** What Settings' card says: the latest year there's a review of, or how to get one. */
export function yearHint({ years, review }: YearReviewResponse) {
  const latest = years[0];
  if (!latest) return `Comes once you've watched ${MIN_YEAR_MOVIES} movies in a year`;
  return `${named({ year: latest.year, soFar: Boolean(review?.soFar) })}: ${plural(latest.movies, 'movie')}`;
}

/** The last posters of a year, the latest first. */
export const lastPosters = (r: YearReview | null) =>
  [...new Set((r?.months ?? []).flatMap((m) => m.movies.flatMap((x) => x.posterUrl ?? [])).reverse())];
