// "Which have you seen?": the movies someone may have seen before Curatorr, to tick so they don't fill their first
// evenings.
import {
  allowedFor,
  eligibleMovies,
  qualityScore,
  seenEchoes,
  type Movie,
  type WhichSeenMovie,
  type WizardOptionsResponse,
} from '@curatorr/shared';
import type { ProfileRow, Store } from '../store.ts';
import { pickingFor, searchTitles, seenBy, toListed, type Picking } from './recommend.ts';

/** The page lists this many: more than anyone taps through, and its search finds the rest. */
const LISTED = 300;
/** Curatorr knows enough of someone who has seen this many. */
const KNOWN = 5;

/** What they could still be offered without a tick. Every part of a saga, since they may have seen them all. */
const unseen = (store: Store, { ctx }: Picking) =>
  eligibleMovies(store.movies(), { ...ctx, includeWatched: false, sagas: undefined });

/** The best known first. Until Radarr's next sync says how many rated them, and for those nobody did, by rating. */
const byFame = (a: Movie, b: Movie) =>
  (b.votes ?? 0) - (a.votes ?? 0) || qualityScore(b.ratings) - qualityScore(a.ratings);

/**
 * The movies for the profile to tick. With a query, matching titles among everything it may see, so also those it has
 * ticked or watched: a movie that wasn't listed would seem to be missing.
 */
export function whichSeenFor(store: Store, row: ProfileRow, q = ''): WhichSeenMovie[] {
  const { group, picking } = pickingFor(store, [row], Date.now());
  if (!q.trim()) {
    const movies = unseen(store, picking).sort(byFame).slice(0, LISTED);
    return movies.map((m) => ({ ...toListed(m), mark: null, watched: false }));
  }
  const d = group[0]!;
  const marks = new Map(store.markedMovies(row.id).flatMap((m) => (m.kind === 'seen' ? [[m.movieId, m.id]] : [])));
  // The media server's copy of a mark goes when the mark does, so that one isn't a watch.
  const copy = seenEchoes(d.feedback);
  const { watched } = seenBy({ ...d, watched: d.watched.filter((w) => !copy(w)) });
  const allowed = store.movies().filter((m) => allowedFor(m, picking.ctx));
  return searchTitles(allowed, q).map((m) => ({ ...toListed(m), mark: marks.get(m.id) ?? null, watched: watched.has(m.id) }));
}

/**
 * Whether the first question should offer it: to someone picking on their own who has seen next to nothing as far as
 * Curatorr knows, until they tick a movie or close the card. "How was it?" goes first, and while watched movies may
 * come up anyway there's nothing to keep out.
 */
export function offersWhichSeen(store: Store, rows: ProfileRow[], { howWasIt }: WizardOptionsResponse): boolean {
  const row = rows[0]!;
  if (rows.length > 1 || row.which_seen_closed_at != null || howWasIt?.length || store.get('app').includeWatched) return false;
  // Before their history was read, nobody knows whether they're new.
  if (store.mediaServer() && row.watched_synced_at == null) return false;
  const { group, picking } = pickingFor(store, rows, Date.now());
  const d = group[0]!;
  if (seenBy(d).seen.size >= KNOWN || d.feedback.some((e) => e.longAgo)) return false;
  return unseen(store, picking).length > 0;
}
