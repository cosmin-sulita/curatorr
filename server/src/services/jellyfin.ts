import type { FastifyBaseLogger } from 'fastify';
import { HttpError, UpstreamError } from '../http.ts';
import { JellyfinClient, jellyfinRestriction, type JellyfinUser } from '../integrations/jellyfin.ts';
import type { ProfileRow, StoredMovie, Store } from '../store.ts';
import { keepDiary } from './diary.ts';
import { copiesOf, indexByIds } from './matching.ts';
import type { ServerMark, ServerSyncResult } from './mediaServer.ts';

export const JELLYFIN_SIGNED_OUT =
  "Jellyfin no longer accepts Curatorr's sign-in. " +
  'An administrator can sign in again under Settings → Connections → Jellyfin → Change.';

/** Whether Jellyfin turned Curatorr's own sign-in down: ended there, or its administrator removed or disabled. */
export const signedOut = (err: unknown) => err instanceof UpstreamError && err.service === 'Jellyfin' && err.status === 401;

/** Saves a Jellyfin user's profile. Their picture comes through Curatorr: phones may not reach Jellyfin. */
export function saveJellyfinProfile(store: Store, user: JellyfinUser): number {
  return store.upsertJellyfinProfile({
    jellyfinUserId: user.id,
    name: user.name,
    avatarUrl: user.imageTag ? `/api/avatar/${user.id}?tag=${encodeURIComponent(user.imageTag)}` : null,
    isAdmin: user.admin,
    restrictionProfile: jellyfinRestriction(user.maxParentalRating, user.admin),
  });
}

/** Creates or updates a profile for each Jellyfin user who can sign in, and sets the others' aside. */
export async function importJellyfinUsers(store: Store) {
  const jellyfin = store.get('jellyfin');
  if (!jellyfin) throw new HttpError(400, 'Connect Jellyfin first');
  // A read that fails throws here, before any profile changes.
  const all = await JellyfinClient.connected(jellyfin).users();
  const ids = all.map((u) => u.id);
  const users = all.filter((u) => !u.disabled);
  for (const user of users) {
    store.adoptJellyfinProfile(user, ids);
    saveJellyfinProfile(store, user);
  }
  const owner = users.find((u) => u.id === jellyfin.ownerId) ?? users.find((u) => u.admin);
  if (owner) store.handOverLocalProfile(store.jellyfinProfile(owner.id)!.id);
  store.keepOnlyProfiles('jellyfin_user_id', users.map((u) => u.id));
  return store.profileRows({ includeHidden: true });
}

/**
 * Reads what a Jellyfin profile watched, its favourites and the movies it can open, in one read. Answers its favourites
 * (its watchlist), or null when the read failed. Null for a profile that isn't a Jellyfin user (see syncServerState).
 */
export function jellyfinStateReader(store: Store, row: ProfileRow, log: FastifyBaseLogger) {
  const jellyfin = store.get('jellyfin');
  const userId = row.jellyfin_user_id;
  if (!jellyfin || userId == null) return null;
  return () => readState(store, row, JellyfinClient.connected(jellyfin), userId, log);
}

async function readState(
  store: Store,
  row: ProfileRow,
  client: JellyfinClient,
  userId: string,
  log: FastifyBaseLogger,
): Promise<number[] | null> {
  try {
    // One read: every movie the person can open, with their marks.
    const items = await client.movies({ userId });
    const index = indexByIds(items);
    const watched: { movieId: number; viewedAt: number | null }[] = [];
    const watchlist: number[] = [];
    const unwatched: number[] = [];
    for (const movie of store.movies()) {
      const copies = copiesOf(index, movie);
      const played = copies.filter((c) => c.played);
      if (played.length) watched.push({ movieId: movie.id, viewedAt: Math.max(...played.map((c) => c.lastPlayedAt ?? 0)) || null });
      // Started again, a movie loses its mark until it's finished again, but it has the date.
      else if (copies.length && !copies.some((c) => c.lastPlayedAt)) unwatched.push(movie.id);
      if (copies.some((c) => c.favorite)) watchlist.push(movie.id);
    }
    store.replaceServerState(row.id, { watched, watchlist, available: items }, Date.now());
    keepDiary(store, row, { unwatched });
    log.info(
      { profile: row.name, watched: watched.length, watchlist: watchlist.length, movies: items.length },
      'Jellyfin state synced',
    );
    return watchlist;
  } catch (err) {
    log.warn({ err, profile: row.name }, 'Jellyfin state sync failed');
    return null;
  }
}

/**
 * The person's copies of a movie in Jellyfin, starting with the one to open: the library's own, unless that's in a
 * library they can't open (a 4K one that isn't shared, say).
 */
export function jellyfinCopies(store: Store, profileId: number | undefined, movie: StoredMovie): [string, ...string[]] | null {
  const main = movie.jellyfinId;
  if (!main) return null;
  const [first, ...others] = profileId == null ? [] : store.copiesFor(profileId, movie);
  if (!first) return [main];
  const copies: [string, ...string[]] = [first, ...others];
  return copies.includes(main) ? [main, ...copies.filter((id) => id !== main)] : copies;
}

/** "Seen it" marks the movie played in Jellyfin, "Watchlist" makes it a favourite, for the profile's user. */
export async function applyToJellyfin(
  store: Store,
  profile: ProfileRow,
  movie: StoredMovie,
  kind: ServerMark,
  log: FastifyBaseLogger,
): Promise<ServerSyncResult> {
  const jellyfin = store.get('jellyfin');
  const userId = profile.jellyfin_user_id;
  const copies = jellyfinCopies(store, profile.id, movie);
  if (!jellyfin || userId == null || !copies) return 'skipped';
  try {
    if (kind === 'seen') {
      if (store.watchedIds(profile.id).has(movie.id)) return 'already';
      await JellyfinClient.connected(jellyfin).setPlayed(userId, copies[0], true);
      store.addWatched(profile.id, movie.id);
      return 'synced';
    }
    if (store.watchlistIds(profile.id).has(movie.id)) return 'already';
    await JellyfinClient.connected(jellyfin).setFavorite(userId, copies[0], true);
    store.addToWatchlist(profile.id, movie.id);
    return 'synced';
  } catch (err) {
    log.warn({ err, movie: movie.title, profile: profile.name, kind }, 'could not update Jellyfin');
    return 'failed';
  }
}

/**
 * Undoes what `applyToJellyfin` did, or takes a movie out of the favourites (see `revertMark`): every copy, since one
 * still played or a favourite would bring the mark back at the next read.
 */
export async function revertInJellyfin(
  store: Store,
  profile: ProfileRow,
  movie: StoredMovie,
  kind: ServerMark,
  log: FastifyBaseLogger,
): Promise<ServerSyncResult> {
  const jellyfin = store.get('jellyfin');
  const userId = profile.jellyfin_user_id;
  const copies = jellyfinCopies(store, profile.id, movie);
  if (!jellyfin || userId == null || !copies) return 'skipped';
  const client = JellyfinClient.connected(jellyfin);
  try {
    if (kind === 'seen') {
      await Promise.all(copies.map((id) => client.setPlayed(userId, id, false)));
      store.removeWatched(profile.id, movie.id);
    } else {
      await Promise.all(copies.map((id) => client.setFavorite(userId, id, false)));
      store.removeFromWatchlist(profile.id, movie.id);
    }
    return 'synced';
  } catch (err) {
    if (err instanceof UpstreamError && err.status === 404) {
      // Jellyfin no longer has the movie, so there's nothing to change back.
      if (kind === 'seen') store.removeWatched(profile.id, movie.id);
      else store.removeFromWatchlist(profile.id, movie.id);
      return 'skipped';
    }
    log.warn({ err, movie: movie.title, profile: profile.name, kind }, 'could not undo the change in Jellyfin');
    return 'failed';
  }
}
