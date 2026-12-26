// The year in review: what someone watched in a year, from their diary (diary.ts).
import {
  allowedFor,
  certAllowed,
  yearReview,
  yearsWatched,
  yearToOffer,
  type DiaryEntry,
  type YearReviewResponse,
} from '@curatorr/shared';
import type { ProfileRow, Store } from '../store.ts';
import { diaryMovie, keepDiaries } from './diary.ts';
import { isLimited, limitsFor, limitsOf } from './recommend.ts';

/**
 * A profile's diary, with movies still in the library as they are now: their tags follow the vocabulary. Without those
 * its parental limits keep from it, where a movie that left goes by the certification it had.
 */
function diaryOf(store: Store, row: ProfileRow): DiaryEntry[] {
  const library = new Map(store.movies().map((m) => [m.tmdbId, m]));
  const limits = isLimited(store, row) ? limitsFor(store, [row]) : null;
  const { allowedCerts } = limitsOf([{ restriction: row.restriction_profile, available: null }]);
  return store.diary(row.id).flatMap((e) => {
    const m = library.get(e.tmdbId);
    if (limits && !(m ? allowedFor(m, limits) : certAllowed(e.movie, allowedCerts))) return [];
    // Radarr's own picture is there for as long as the movie is.
    return [m ? { ...e, movie: { ...diaryMovie(m), posterUrl: m.posterUrl } } : e];
  });
}

/** A profile's review of `year`, or of its latest one. It names who watched along, but nothing they watched alone. */
export function yearReviewFor(store: Store, row: ProfileRow, year?: number, now = Date.now()): YearReviewResponse {
  keepDiaries(store, now);
  const diary = diaryOf(store, row);
  const years = yearsWatched(diary, now);
  const wanted = year == null ? years[0] : years.find((y) => y.year === year);
  if (!wanted) return { years, review: null };
  const others = store.profileRows().filter((p) => p.id !== row.id);
  const loved = new Set(
    store.feedback(row.id).flatMap((e) => {
      if (e.kind !== 'loved') return [];
      // A movie that left keeps its marks under its TMDB id, below zero.
      return e.movieId < 0 ? [-e.movieId] : (store.movie(e.movieId)?.tmdbId ?? []);
    }),
  );
  const review = yearReview(wanted.year, diary, {
    others: others.map((p) => ({
      profile: { id: p.id, name: p.name, avatarUrl: p.avatar_url },
      diary: store.diary(p.id),
    })),
    loved,
    diarySince: store.profileRow(row.id)?.diary_since ?? null,
    now,
  });
  return { years, review };
}

/**
 * The year whose review the first question should offer, from 26 December through January: to someone picking on their
 * own, until they open it or close the card.
 */
export function offersYearReview(store: Store, rows: ProfileRow[], now = Date.now()): number | undefined {
  const row = rows[0]!;
  const year = yearToOffer(now);
  if (rows.length > 1 || year == null || (row.year_seen ?? 0) >= year) return undefined;
  return yearsWatched(diaryOf(store, row), now).some((y) => y.year === year) ? year : undefined;
}
