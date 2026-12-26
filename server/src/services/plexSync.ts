import type { FastifyBaseLogger } from 'fastify';
import { UpstreamError } from '../http.ts';
import { addToWatchlist, PlexServerClient, removeFromWatchlist } from '../integrations/plex.ts';
import type { ProfileRow, StoredMovie, Store } from '../store.ts';
import type { ServerMark, ServerSyncResult } from './mediaServer.ts';
import { ensurePlexIds } from './plexLibrary.ts';

/** "Seen it" marks the movie watched in Plex, "Watchlist" adds it to the Plex Watchlist (legacy agents have none). */
export async function applyToPlex(
  store: Store,
  profile: ProfileRow,
  movie: StoredMovie,
  kind: ServerMark,
  log: FastifyBaseLogger,
): Promise<ServerSyncResult> {
  const plex = store.plexConnection();
  if (!plex || !movie.plexRatingKey) return 'skipped';
  try {
    if (kind === 'seen') {
      if (!profile.server_token) return 'skipped';
      if (store.watchedIds(profile.id).has(movie.id)) return 'already';
      await new PlexServerClient(plex.serverUrl, plex.clientId, profile.server_token).scrobble(movie.plexRatingKey);
      store.addWatched(profile.id, movie.id);
      return 'synced';
    }

    if (!profile.user_token) return 'skipped';
    if (store.watchlistIds(profile.id).has(movie.id)) return 'already';
    const guid = (await ensurePlexIds(store, [movie])).get(movie.id)?.plexGuid;
    if (!guid) return 'skipped'; // legacy agent: not on Plex Discover, so no Watchlist
    await addToWatchlist(plex.clientId, profile.user_token, guid);
    store.addToWatchlist(profile.id, movie.id);
    return 'synced';
  } catch (err) {
    log.warn({ err, movie: movie.title, profile: profile.name, kind }, 'could not update Plex');
    return 'failed';
  }
}

/** Undoes what `applyToPlex` did, or takes a movie off the Plex Watchlist (see `revertMark`). */
export async function revertInPlex(
  store: Store,
  profile: ProfileRow,
  movie: StoredMovie,
  kind: ServerMark,
  log: FastifyBaseLogger,
): Promise<ServerSyncResult> {
  const plex = store.plexConnection();
  if (!plex || !movie.plexRatingKey) return 'skipped';
  try {
    if (kind === 'seen') {
      if (!profile.server_token) return 'skipped';
      await new PlexServerClient(plex.serverUrl, plex.clientId, profile.server_token).unscrobble(movie.plexRatingKey);
      store.removeWatched(profile.id, movie.id);
      return 'synced';
    }
    if (!profile.user_token || !movie.plexGuid) return 'skipped';
    await removeFromWatchlist(plex.clientId, profile.user_token, movie.plexGuid);
    store.removeFromWatchlist(profile.id, movie.id);
    return 'synced';
  } catch (err) {
    if (err instanceof UpstreamError && err.status === 404) {
      // Plex no longer has the movie, so there's nothing to change back.
      if (kind === 'seen') store.removeWatched(profile.id, movie.id);
      else store.removeFromWatchlist(profile.id, movie.id);
      return 'skipped';
    }
    log.warn({ err, movie: movie.title, profile: profile.name, kind }, 'could not undo the change in Plex');
    return 'failed';
  }
}
