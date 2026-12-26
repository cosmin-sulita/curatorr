import type { AppStatus, ServerSyncResult } from '@curatorr/shared';
import type { FastifyBaseLogger } from 'fastify';
import type { ProfileRow, StoredMovie, Store } from '../store.ts';
import { applyToJellyfin, importJellyfinUsers, jellyfinStateReader, revertInJellyfin } from './jellyfin.ts';
import { applyToPlex, revertInPlex } from './plexSync.ts';
import { importHomeUsers, plexStateReader } from './profiles.ts';

/** A profile's watch history and watchlist read from the media server this recently are fresh enough. */
const SERVER_STATE_TTL_MS = 10 * 60 * 1000;
/**
 * After a read that failed, opening the app waits this long before starting another. The app asks for the status every
 * two seconds while a read is under way, so without a wait it would go on asking for as long as the server is down.
 */
const FAILED_READ_WAIT_MS = 60 * 1000;
/** After a library sync, this many profiles are read at a time: each is a listing of the whole library. */
const READERS = 2;

/**
 * Per store and profile: the read under way, so status refetches and a profile pick share one, when the last one
 * failed, if it did, and when one last changed what the profile picks from.
 */
interface Reads {
  pending: Map<number, Promise<void>>;
  failedAt: Map<number, number>;
  changedAt: Map<number, number>;
}
const allReads = new WeakMap<Store, Reads>();

function readsOf(store: Store): Reads {
  let reads = allReads.get(store);
  if (!reads) allReads.set(store, (reads = { pending: new Map(), failedAt: new Map(), changedAt: new Map() }));
  return reads;
}

/**
 * What happened on the media server after a mark:
 * - `synced`: Curatorr changed it (Undo will change it back)
 * - `already`: it already had it (watched / on the watchlist), nothing to undo
 * - `skipped`: nothing to do (sync off, no media server, profile not linked, movie not there)
 * - `failed`: the server couldn't be reached; the mark is still saved in Curatorr
 */
export type { ServerSyncResult };

/** Marks that are mirrored to the media server: "Seen it" → watched, "Watchlist" → its watchlist. */
export type ServerMark = 'seen' | 'later';

export const isServerMark = (kind: string): kind is ServerMark => kind === 'seen' || kind === 'later';

/**
 * Reads the media server's users again: who has a PIN, their parental limits, who is an administrator.
 * A read that fails changes nobody's profile.
 */
export async function refreshProfiles(store: Store, log: FastifyBaseLogger) {
  const server = store.mediaServer();
  if (server === 'plex' && store.plexConfigured()) await importHomeUsers(store, log);
  if (server === 'jellyfin') await importJellyfinUsers(store);
}

/**
 * Refreshes a profile's watch history and watchlist from the media server, if they are stale (or `force`). Plex and
 * Jellyfin each read and store their own; what's common happens here: freshness, one read at a time per profile, and
 * following movies taken off the server's watchlist while marks update it (`syncToServer`). `unasked` is for opening
 * the app, which waits a little after a read that failed.
 */
export async function syncServerState(
  store: Store,
  row: ProfileRow,
  log: FastifyBaseLogger,
  { force = false, unasked = false }: { force?: boolean; unasked?: boolean } = {},
) {
  // Before the first library sync there's nothing to match them with, and an empty read would pass for fresh for
  // ten minutes. The status calls made while that sync runs read them once the library is in.
  if (!store.movies().length) return;
  const server = store.mediaServer();
  const read =
    server === 'plex' ? plexStateReader(store, row, log) : server === 'jellyfin' ? jellyfinStateReader(store, row, log) : null;
  if (!read) return;
  // Fresh either way round: a read dated in the future was made while the clock was wrong.
  if (!force && row.watched_synced_at && Math.abs(Date.now() - row.watched_synced_at) < SERVER_STATE_TTL_MS) return;

  const { pending, failedAt } = readsOf(store);
  let sync = pending.get(row.id);
  if (!sync) {
    if (unasked && Math.abs(Date.now() - (failedAt.get(row.id) ?? 0)) < FAILED_READ_WAIT_MS) return;
    const readBefore = store.profileRow(row.id)?.watched_synced_at;
    sync = readAndFollow(store, row, log, read).finally(() => {
      pending.delete(row.id);
      // The readers log what went wrong and leave the history as it was, with its date.
      if (store.profileRow(row.id)?.watched_synced_at === readBefore) failedAt.set(row.id, Date.now());
      else failedAt.delete(row.id);
    });
    pending.set(row.id, sync);
  }
  await sync;
}

/**
 * Reads every visible profile again, after a library sync: what arrived is only offered to those whose list has it,
 * and what was watched on the TV is known before anyone opens the app.
 */
export async function syncEveryone(store: Store, log: FastifyBaseLogger) {
  const rows = store.profileRows();
  const reader = async () => {
    for (let row = rows.shift(); row; row = rows.shift()) {
      await syncServerState(store, row, log, { force: true }).catch((err) => log.warn({ err }, 'media server state sync failed'));
    }
  };
  await Promise.all(Array.from({ length: READERS }, reader));
}

/** For the app, which shows picks from before a read that's still under way: when to ask for them again. */
export function historyOf(store: Store, rows: ProfileRow[]): AppStatus['history'] {
  const { pending, changedAt } = readsOf(store);
  return {
    changedAt: rows.reduce<number | null>((last, r) => Math.max(last ?? 0, changedAt.get(r.id) ?? 0) || null, null),
    reading: rows.some((r) => pending.has(r.id)),
  };
}

/** What a read can change of what a profile picks from, to compare before and after. */
function pickedFrom(store: Store, id: number): string {
  const row = store.profileRow(id);
  const available = row && store.availableMovies(row);
  return JSON.stringify([store.watchHistory(id), [...store.watchlistIds(id)].sort(), available && [...available]]);
}

async function readAndFollow(
  store: Store,
  row: ProfileRow,
  log: FastifyBaseLogger,
  read: () => Promise<number[] | null>,
) {
  // Before the server is asked: a movie Curatorr adds while the answer is on its way wasn't taken off there.
  const before = store.watchlistIds(row.id);
  const pickedBefore = pickedFrom(store, row.id);
  const watchlist = await read();
  if (pickedFrom(store, row.id) !== pickedBefore) readsOf(store).changedAt.set(row.id, Date.now());
  // While marks update the server, its watchlist and Curatorr's are one, so what was taken off there goes here too.
  if (!watchlist || !store.get('app').syncToServer) return;
  const removed = store.followWatchlistRemovals(row.id, before, watchlist);
  if (removed.length) log.info({ profile: row.name, removed: removed.length }, 'taken off the media server watchlist');
}

/** Mirrors a mark to the media server, unless the owner turned that off. */
export async function applyMark(
  store: Store,
  profile: ProfileRow,
  movie: StoredMovie,
  kind: ServerMark,
  log: FastifyBaseLogger,
): Promise<ServerSyncResult> {
  if (!store.get('app').syncToServer) return 'skipped';
  const server = store.mediaServer();
  if (server === 'plex') return applyToPlex(store, profile, movie, kind, log);
  if (server === 'jellyfin') return applyToJellyfin(store, profile, movie, kind, log);
  return 'skipped';
}

/**
 * Undoes what `applyMark` did: only call it for marks that came back `synced`. The watchlist is the exception,
 * since someone can take a movie off it in Curatorr, whoever put it there.
 */
export async function revertMark(
  store: Store,
  profile: ProfileRow,
  movie: StoredMovie,
  kind: ServerMark,
  log: FastifyBaseLogger,
): Promise<ServerSyncResult> {
  const server = store.mediaServer();
  if (server === 'plex') return revertInPlex(store, profile, movie, kind, log);
  if (server === 'jellyfin') return revertInJellyfin(store, profile, movie, kind, log);
  return 'skipped';
}
