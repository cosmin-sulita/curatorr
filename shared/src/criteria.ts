// Whether a movie matches the wizard's answers, and what was said to be wrong with the picks before.
import { timeById } from './taxonomy.ts';
import type { Criteria, Movie, PickLimits } from './types.ts';

export function matchesGenre(m: Movie, genre?: string | null) {
  return !genre || m.genres.includes(genre);
}
export function matchesTheme(m: Movie, theme?: string | null) {
  return !theme || (m.themes[theme] ?? 0) > 0;
}
export function matchesMood(m: Movie, mood?: string | null) {
  return !mood || (m.moods[mood] ?? 0) > 0;
}
export function matchesTime(m: Movie, time?: string | null) {
  const max = time ? timeById.get(time)?.maxRuntime : null;
  // Unknown runtimes are given the benefit of the doubt.
  return max == null || !m.runtime || m.runtime <= max;
}

/** Dark & Heavy, or Moving without a lighter side: The Notebook is, La La Land isn't. */
export function isHeavy(m: Movie) {
  const is = (mood: string) => matchesMood(m, mood);
  return is('dark') || (is('moving') && !is('light') && !is('feel-good'));
}

/** Whether a movie stays clear of what was wrong with the picks before. An unknown length or year is no reason. */
export function fitsLimits(m: Movie, { under, heavy, from }: PickLimits) {
  return matchesTime(m, under) && !(heavy && isHeavy(m)) && !(from && m.year && m.year < from);
}

export function matchesCriteria(m: Movie, c: Criteria) {
  return (
    matchesGenre(m, c.genre) &&
    matchesTheme(m, c.theme) &&
    matchesMood(m, c.mood) &&
    matchesTime(m, c.time) &&
    fitsLimits(m, c)
  );
}
