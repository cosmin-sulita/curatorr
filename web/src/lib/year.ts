// The year in review as the app words it, which cards its story has and which posters they show.
import { MIN_YEAR_MOVIES, moodById, type YearMovie, type YearReview, type YearReviewResponse } from '@curatorr/shared';
import { listNames, plural } from './format';

/** Posters on the opening's wall, of which phones show fewer. */
export const WALL = 24;
/** Movies shown of the busiest month, and of the loved ones. */
const SHOWN = 6;
/** Movies the list of everything starts with: as many more come each time its end is near. */
export const LISTED = 40;
/** Posters printed on the ticket. */
const PRINTED = 4;

export const yearUrl = (year: number) => `/year/${year}`;

/** The year in an address like /year/2026, or null. */
export const yearFrom = (path: string) => {
  const year = /^\/year\/(\d{4})$/.exec(path)?.[1];
  return year ? Number(year) : null;
};

/** The story's cards, in order. One with nothing to say is left out. */
export type YearCard = 'opening' | 'total' | 'months' | 'moods' | 'together' | 'loved' | 'all' | 'ticket';

export function yearCards(r: YearReview): YearCard[] {
  return [
    'opening',
    'total',
    ...(r.months.length > 1 ? (['months'] as const) : []),
    ...(r.moods.length ? (['moods'] as const) : []),
    ...(r.together.length ? (['together'] as const) : []),
    ...(r.loved.length ? (['loved'] as const) : []),
    'all',
    'ticket',
  ];
}

/** The last ones they loved, in the order they watched them. */
export const lovedLast = (r: YearReview) => r.loved.slice(-SHOWN);

const postersOf = (movies: YearMovie[]) => movies.flatMap((m) => m.posterUrl ?? []);

/** The posters a card shows, so they can load before it comes. */
export function cardPosters(card: YearCard, r: YearReview): string[] {
  switch (card) {
    case 'opening':
      return lastPosters(r).slice(0, WALL);
    case 'total':
      return r.most ? postersOf([r.most.movie]) : [];
    case 'months':
      return postersOf(busiestMonths(r).movies);
    case 'moods':
      return r.moods[0]?.posters ?? [];
    case 'together':
      return [...new Set(r.together.flatMap((t) => t.posters))];
    case 'loved':
      return postersOf(lovedLast(r));
    case 'all':
      return postersOf(r.months.flatMap((m) => m.movies).slice(0, LISTED));
    case 'ticket':
      return bestPosters(r).slice(0, PRINTED);
  }
}

/**
 * The poster whose light a card stands in: one it shows, or else the year's last. The wall, the list and the ticket
 * have none.
 */
export const cardGlow = (card: YearCard, r: YearReview) =>
  card === 'opening' || card === 'all' || card === 'ticket' ? null : (cardPosters(card, r)[0] ?? lastPosters(r)[0] ?? null);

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

/**
 * How many movies each month had, January first, and what to say of the busiest: up to two of them have a name. `movies`
 * are the last ones of the first of them, `month`.
 */
export function busiestMonths(r: YearReview) {
  const counts = Array.from({ length: 12 }, (_, month) => r.months.find((m) => m.month === month)?.movies.length ?? 0);
  const most = Math.max(...counts);
  const months = counts.flatMap((n, month) => (n === most ? [month] : []));
  const names = months.length > 2 ? [] : months.map(monthName);
  const title = names.length
    ? `${listNames(names)} ${names.length > 1 ? 'were your big months' : 'was your big month'}`
    : 'Month by month';
  const month = months[0]!;
  return {
    counts,
    most,
    names,
    title,
    line: `${plural(most, 'movie')}${months.length > 1 ? ' each' : ''}`,
    month,
    movies: r.months.find((m) => m.month === month)?.movies.slice(-SHOWN) ?? [],
  };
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
    case 'ticket':
      return `Your ${named(r)} in short`;
  }
}

/** The year in short, as the ticket prints it. A line with nothing to say is left out. */
export function yearFacts(r: YearReview): { label: string; value: string }[] {
  const { names } = busiestMonths(r);
  const facts: [label: string, value: string][] = [
    ['Movies', String(r.movies)],
    ['Time', watchTime(r.minutes)],
    [names.length > 1 ? 'Big months' : 'Big month', r.months.length > 1 ? listNames(names) : ''],
    ['Top mood', r.moods.length ? moodLabel(r.moods[0]!.id) : ''],
    ['Watched with', listNames(r.together.map((t) => t.profile.name))],
    ['Loved', r.loved.length > 1 ? plural(r.loved.length, 'movie') : (r.loved[0]?.title ?? '')],
  ];
  return facts.flatMap(([label, value]) => (value ? [{ label, value }] : []));
}

/** What Settings' card says: the latest year there's a review of, or how to get one. */
export function yearHint({ years, review }: YearReviewResponse) {
  const latest = years[0];
  if (!latest) return `Comes once you've watched ${MIN_YEAR_MOVIES} movies in a year`;
  return `${named({ year: latest.year, soFar: Boolean(review?.soFar) })}: ${plural(latest.movies, 'movie')}`;
}

/** A year's posters, the ones they loved first. */
export const bestPosters = (r: YearReview | null) =>
  [...new Set([...postersOf(r?.loved ?? []).reverse(), ...lastPosters(r)])];

/** The last posters of a year, the latest first. */
export const lastPosters = (r: YearReview | null) =>
  [...new Set(postersOf((r?.months ?? []).flatMap((m) => m.movies)).reverse())];
