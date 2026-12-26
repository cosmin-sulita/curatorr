// The diary behind the year in review: each time someone watched a movie. The media server only tells the last time, and
// nothing once a movie has left the library.
import { DAY, dayStart, matchesMood, sameViewing, seenEchoes, viewings, type DiaryMovie, type Movie } from '@curatorr/shared';
import { transaction } from '../db.ts';
import type { ProfileRow, Store } from '../store.ts';

/**
 * A movie marked unwatched tonight or on the 13 evenings after goes from the diary: it wasn't them, or was a mistake.
 * Later that's rather to watch it again.
 */
const TAKEN_BACK_EVENINGS = 14;

/** A "Seen it" this long after they started a movie says they've seen it, but not that it was then. */
const FINISHED_MS = 2 * DAY;

const canTakeBack = (at: number, now: number) => at >= dayStart(now) - (TAKEN_BACK_EVENINGS - 1) * DAY;

/** A movie as the diary keeps it. The genres aren't used yet, but nothing knows them once it's gone. */
export const diaryMovie = (m: Movie): DiaryMovie => ({
  title: m.title,
  year: m.year,
  runtime: m.runtime,
  certification: m.certification,
  genres: m.genres,
  moods: Object.keys(m.moods).filter((mood) => matchesMood(m, mood)),
  // Radarr's own picture goes with the movie, and its number may be another's one day.
  posterUrl: m.posterUrl?.startsWith('/api/image/') ? null : m.posterUrl,
});

/**
 * Brings a profile's diary up to date with what Curatorr knows it watched: after each read of its history, and before a
 * movie can leave the library. `unwatched` are the movies the media server just said they haven't watched.
 */
export function keepDiary(
  store: Store,
  { id }: Pick<ProfileRow, 'id'>,
  { unwatched = [], now = Date.now() }: { unwatched?: number[]; now?: number } = {},
) {
  const movies = new Map(store.movies().map((m) => [m.id, m]));
  const viewer = { profileId: id, watched: store.watchHistory(id), feedback: store.feedback(id) };
  const server = store.mediaServer();
  const diary = store.diaryDates(id);
  const times = new Map<number, number[]>();
  for (const e of diary) times.set(e.tmdbId, [...(times.get(e.tmdbId) ?? []), e.at]);

  transaction(store.db, () => {
    if (!server || store.profileRow(id)?.watched_synced_at) store.startDiary(id, now);
    for (const { movieId, at, onServer, markedAt } of viewings(viewer, movies, now, server)) {
      const movie = movies.get(movieId);
      if (markedAt != null && markedAt - at > FINISHED_MS) continue;
      if (movie?.tmdbId == null || times.get(movie.tmdbId)?.some((t) => sameViewing(t, at))) continue;
      store.addToDiary(id, { tmdbId: movie.tmdbId, at, movie: diaryMovie(movie) }, onServer);
      times.set(movie.tmdbId, [...(times.get(movie.tmdbId) ?? []), at]);
    }

    const ids = new Map([...movies.values()].map((m) => [m.tmdbId, m.id]));
    const out = new Set(unwatched);
    const echo = seenEchoes(viewer.feedback);
    for (const e of diary) {
      const movieId = ids.get(e.tmdbId);
      if (movieId == null || !e.onServer || !canTakeBack(e.at, now)) continue;
      // Or it's the server's copy of a "Seen it" mark, read before Curatorr knew the server had taken it.
      if (out.has(movieId) || echo({ movieId, viewedAt: e.at })) store.removeFromDiary(id, e);
    }
  });
}

/** Everyone's diary, also of those hidden from "Who's watching?". */
export function keepDiaries(store: Store, now = Date.now()) {
  for (const row of store.profileRows({ includeHidden: true })) keepDiary(store, row, { now });
}

/** Writes down that someone watched a movie along with others, whose account showed it at `at`. */
export function watchedAlong(store: Store, profileId: number, movie: Movie, at: number) {
  const { tmdbId } = movie;
  if (tmdbId == null || store.diaryDates(profileId).some((e) => e.tmdbId === tmdbId && sameViewing(e.at, at))) return;
  store.addToDiary(profileId, { tmdbId, at, movie: diaryMovie(movie) }, false);
}

/**
 * After they took back that they started a movie, or a "Seen it" that said they finished it: what Curatorr itself wrote
 * down of it lately goes. Whatever else still tells of it brings it back with the next `keepDiary`.
 */
export function takeBack(store: Store, profileId: number, tmdbId: number | null, now = Date.now()) {
  for (const e of store.diaryDates(profileId)) {
    if (e.tmdbId === tmdbId && !e.onServer && canTakeBack(e.at, now)) store.removeFromDiary(profileId, e);
  }
}
