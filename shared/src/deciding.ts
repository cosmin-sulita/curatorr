// "Decide from every phone": everyone watching together swipes the same movies on their own phone, and the first one they
// all like wins. When none does, the closest ones show.
import type { ClosestMovie } from './types.ts';

/** What someone swiped so far, by movie id: whether they'd watch it. */
export type Swipes = ReadonlyMap<number, boolean>;

/** The best ranked of `movieIds` that everyone deciding likes, or none yet. */
export function everyonesPick(movieIds: number[], everyone: Swipes[]): number | null {
  return movieIds.find((id) => everyone.length > 0 && everyone.every((swipes) => swipes.get(id))) ?? null;
}

/** Whether everyone deciding has swiped every one of `movieIds`. */
export const allThrough = (movieIds: number[], everyone: Swipes[]) =>
  everyone.every((swipes) => movieIds.every((id) => swipes.has(id)));

/** The movies someone liked, most likes first and then as they rank, with who liked each. */
export function closestMovies(movieIds: number[], people: { id: number; swipes: Swipes }[]): ClosestMovie[] {
  return movieIds
    .map((movieId) => ({ movieId, likedBy: people.flatMap((p) => (p.swipes.get(movieId) ? [p.id] : [])) }))
    .filter((m) => m.likedBy.length > 0)
    .sort((a, b) => b.likedBy.length - a.likedBy.length);
}
