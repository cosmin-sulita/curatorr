// What a pick's buttons save, and how each is undone: one place for the rules the routes and watching together share.
import { dayStart, isMark, isReply, type FeedbackKind, type ServerSyncResult } from '@curatorr/shared';
import type { FastifyBaseLogger } from 'fastify';
import { transaction } from '../db.ts';
import type { ProfileRow, StoredMovie, Store } from '../store.ts';
import { takeBack } from './diary.ts';
import { applyMark, isServerMark, revertMark } from './mediaServer.ts';

/** How long shown picks and skips count. */
const FEEDBACK_RETENTION_MS = 90 * 24 * 60 * 60 * 1000;

/**
 * Shows and skips only matter for a while. Plays started from Curatorr are kept, and so is what people said of a movie:
 * they're part of a profile's taste.
 */
export function pruneFeedback(store: Store, now = Date.now()) {
  store.pruneFeedback(now - FEEDBACK_RETENTION_MS);
}

/** What the media server did for a change made for several people: the worst news first. */
export function overall(results: ServerSyncResult[]): ServerSyncResult {
  for (const r of ['failed', 'synced', 'already'] as const) if (results.includes(r)) return r;
  return 'skipped';
}

/**
 * Saves `kind` for each of `rows`, together and at one moment, so ranking for a group counts a shared row once. What
 * "How was it?" gets back takes the place of what they said of the movie before. Seen it and Watchlist then go to each
 * one's media server account, remembering where Curatorr changed it so Undo changes it back. `longAgo` is for a Seen it
 * from "Which have you seen?". Answers the rows' ids, in the order of `rows`, and what the media server did, for the
 * kinds it hears of.
 */
export async function saveFeedback(
  store: Store,
  rows: ProfileRow[],
  movie: StoredMovie,
  kind: FeedbackKind,
  log: FastifyBaseLogger,
  at = Date.now(),
  { longAgo = false } = {},
): Promise<{ ids: number[]; server?: ServerSyncResult }> {
  const save = (row: ProfileRow) =>
    isReply(kind) ? store.saveReply(row.id, movie.id, kind, at) : store.addFeedback(row.id, movie.id, kind, at, longAgo);
  const ids = transaction(store.db, () => rows.map(save));
  if (!isServerMark(kind)) return { ids };
  const results = await Promise.all(
    rows.map(async (row, i) => {
      const result = await applyMark(store, row, movie, kind, log);
      if (result === 'synced') store.setFeedbackSynced(ids[i]!);
      return result;
    }),
  );
  return { ids, server: overall(results) };
}

/**
 * Undoes one row of `row`'s feedback. A shown, skipped or played pick just goes, and so does what they said of a movie,
 * so "How was it?" may ask again. A mark goes with the others of its kind made for the movie that evening, or with `all`
 * of them (Restore, in Settings): a movie to watch again can be marked Seen it a second time, and undoing that leaves
 * it seen as it was, also when it was ticked in "Which have you seen?" that same evening. The media server is changed
 * back only where those marks changed it: answers what it did then. When that failed the marks stay, since the server
 * still has it, and so does the way to undo it later.
 */
export async function undoFeedback(
  store: Store,
  row: ProfileRow,
  entry: { id: number; movieId: number; kind: FeedbackKind; createdAt: number; longAgo: boolean },
  log: FastifyBaseLogger,
  { all = false } = {},
): Promise<ServerSyncResult | undefined> {
  const { movieId, kind } = entry;
  const movie = store.movie(movieId);
  if (!isMark(kind)) {
    store.deleteFeedback(row.id, entry.id);
    if (kind === 'accepted' && movie) takeBack(store, row.id, movie.tmdbId);
    return undefined;
  }
  const which = all ? {} : { since: dayStart(entry.createdAt), longAgo: entry.longAgo };
  const changed = movie && isServerMark(kind) && store.serverSynced(row.id, movieId, kind, which);
  const result = changed ? await revertMark(store, row, movie, kind, log) : 'skipped';
  if (result === 'failed') return result;
  store.deleteMarks(row.id, movieId, kind, which);
  if (kind === 'seen' && !entry.longAgo && movie) takeBack(store, row.id, movie.tmdbId);
  return result;
}

/**
 * Takes a movie off `row`'s watchlist: its Watchlist marks, and the media server's entry when Curatorr put it there, or
 * any entry while the owner lets marks update the server. As with Undo, nothing goes when the server doesn't answer.
 */
export async function takeOffWatchlist(
  store: Store,
  row: ProfileRow,
  movie: StoredMovie,
  log: FastifyBaseLogger,
): Promise<ServerSyncResult> {
  const onServer = store.watchlistIds(row.id).has(movie.id);
  const mayChange = store.get('app').syncToServer || store.serverSynced(row.id, movie.id, 'later');
  const result = onServer && mayChange ? await revertMark(store, row, movie, 'later', log) : 'skipped';
  if (result !== 'failed') store.deleteMarks(row.id, movie.id, 'later');
  return result;
}
