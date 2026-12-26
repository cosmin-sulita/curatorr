import type { FastifyBaseLogger } from 'fastify';
import { HttpError, UpstreamError } from '../http.ts';
import {
  getAccount,
  getHomeUsers,
  getWatchlist,
  ownAvatar,
  serverTokenFor,
  switchHomeUser,
  type PlexHomeUser,
} from '../integrations/plex.ts';
import { idKeys, type ProfileRow, type Store } from '../store.ts';
import { keepDiary } from './diary.ts';
import { findByIds, indexByIds } from './matching.ts';
import { fetchPlexItems } from './plexLibrary.ts';

/** Creates/updates one profile per Plex Home user and links the ones that need no PIN. */
export async function importHomeUsers(store: Store, log: FastifyBaseLogger) {
  const plex = store.get('plex');
  if (!plex.adminToken) throw new HttpError(400, 'Sign in with Plex first');

  let users: PlexHomeUser[];
  try {
    users = await getHomeUsers(plex.clientId, plex.adminToken);
  } catch (err) {
    // A refresh that can't read Plex Home must not change anyone's profile, let alone delete it.
    if (store.profileRows({ includeHidden: true }).some((p) => p.plex_user_id != null)) throw err;
    log.warn({ err }, 'could not list Plex Home users; falling back to the owner only');
    users = [];
  }

  // Accounts without Plex Home only have the owner.
  if (!users.some((u) => u.admin) && plex.ownerId) {
    const known = store.profileRows({ includeHidden: true }).find((p) => p.plex_user_id === plex.ownerId);
    users.unshift({
      id: plex.ownerId,
      title: plex.ownerName ?? 'Owner',
      thumb: known?.avatar_url ?? null,
      admin: true,
      guest: false,
      // Leaving the owner out says nothing about their PIN.
      protected: Boolean(known?.pin_protected),
      restrictionProfile: null,
    });
  }

  // Plex gives everyone a thumb; people without a photo get null so the UI draws their blobatar.
  const real = await Promise.all(
    users.filter((u) => !u.guest).map(async (u) => ({ ...u, thumb: await ownAvatar(u.thumb) })),
  );
  let owner: number | null = null;
  for (const u of real) {
    const id = store.upsertPlexProfile({
      plexUserId: u.id,
      name: u.title,
      avatarUrl: u.thumb,
      isAdmin: u.admin,
      restrictionProfile: u.admin ? null : u.restrictionProfile,
      pinProtected: u.protected,
    });
    if (u.admin) owner = id;
    const row = store.profileRow(id)!;
    if (row.server_token) continue;
    if (u.admin) {
      await linkProfile(store, row).catch((err) => log.warn({ err, user: u.title }, 'could not link owner'));
    } else if (!u.protected) {
      await linkProfile(store, row).catch((err) => log.warn({ err, user: u.title }, 'could not link profile'));
    }
  }
  if (owner != null) store.handOverLocalProfile(owner);
  store.keepOnlyProfiles('plex_user_id', real.map((u) => u.id));
  return store.profileRows({ includeHidden: true });
}

const refused = (err: unknown) => err instanceof UpstreamError && (err.status === 401 || err.status === 403);

export const OWNER_SIGNED_OUT =
  "Plex no longer accepts the owner's sign-in. The owner can sign in with Plex again in Settings.";

/**
 * Whether plex.tv has let go of the owner's sign-in (a new password, "Sign out of all devices"), which everything
 * Curatorr asks Plex goes by. Only plex.tv knows: a Plex server without internet turns good tokens down too.
 */
export async function ownerSignedOut(store: Store): Promise<boolean> {
  const { clientId, adminToken } = store.get('plex');
  if (!adminToken) return false;
  return getAccount(clientId, adminToken).then(
    () => false,
    (err) => err instanceof UpstreamError && err.status === 401,
  );
}

/** Gives the owner's profile the tokens of a new sign-in, since the old ones may have stopped working. */
export async function relinkOwner(store: Store, log: FastifyBaseLogger) {
  const { ownerId } = store.get('plex');
  const owner = store.profileRows({ includeHidden: true }).find((p) => p.plex_user_id === ownerId);
  if (!owner || !store.plexConfigured()) return;
  await linkProfile(store, owner).catch((err) => log.warn({ err }, 'could not link owner'));
}

/** Switches to the profile's Plex Home user; plex.tv checks the PIN of a protected one. */
async function switchToUser(store: Store, row: ProfileRow, pin?: string) {
  const { clientId, adminToken } = store.get('plex');
  if (!adminToken || row.plex_user_id == null) throw new HttpError(400, 'Profile is not linked to Plex');
  try {
    return await switchHomeUser(clientId, adminToken, row.plex_user_id, pin);
  } catch (err) {
    if (!refused(err)) throw err;
    // plex.tv answers the same when it's the owner's token it doesn't accept.
    if (await ownerSignedOut(store)) throw new HttpError(502, OWNER_SIGNED_OUT);
    throw new HttpError(403, pin ? 'Wrong PIN, try again' : 'PIN required', { needPin: true, profileId: row.id });
  }
}

/** Checks a protected profile's PIN with plex.tv, the way Plex does when switching to that user. */
export async function verifyPin(store: Store, row: ProfileRow, pin?: string) {
  if (!pin) throw new HttpError(403, 'PIN required', { needPin: true, profileId: row.id });
  await switchToUser(store, row, pin);
}

/** Obtains the Plex tokens a profile needs to read its own watch history. */
export async function linkProfile(store: Store, row: ProfileRow, pin?: string) {
  const plex = store.get('plex');
  if (!plex.adminToken || !plex.machineId) throw new HttpError(400, 'Plex is not configured');

  let userToken: string;
  if (row.is_admin) {
    userToken = plex.adminToken;
  } else {
    if (row.plex_user_id == null) throw new HttpError(400, 'Profile is not linked to Plex');
    userToken = await switchToUser(store, row, pin);
  }

  const ownToken = await serverTokenFor(plex.clientId, userToken, plex.machineId).catch((err) => {
    throw row.is_admin && refused(err) ? new HttpError(502, OWNER_SIGNED_OUT) : err;
  });
  const serverToken = ownToken ?? (row.is_admin ? userToken : null);
  if (!serverToken) throw new HttpError(403, `${row.name} has no access to ${plex.serverName ?? 'the Plex server'}`);
  store.setProfileTokens(row.id, userToken, serverToken);
  return store.profileRow(row.id)!;
}

/**
 * Reads a profile's Plex watch history and Watchlist, each on its own: managed users may have no Watchlist, which
 * mustn't stop their history. Answers the Watchlist read, or null without one. Null when the profile has no Plex
 * sign-in (see syncServerState).
 */
export function plexStateReader(store: Store, row: ProfileRow, log: FastifyBaseLogger) {
  if (!store.plexConfigured() || !row.server_token) return null;
  return async () => {
    const [, watchlist] = await Promise.all([syncWatched(store, row, log), syncWatchlist(store, row, log)]);
    return watchlist;
  };
}

async function syncWatchlist(store: Store, row: ProfileRow, log: FastifyBaseLogger): Promise<number[] | null> {
  if (!row.user_token) return null;
  try {
    const guids = await getWatchlist(store.get('plex').clientId, row.user_token);
    const byGuid = new Map(store.movies().flatMap((m) => (m.plexGuid ? [[m.plexGuid, m.id] as const] : [])));
    const movieIds = guids.flatMap((g) => byGuid.get(g) ?? []);
    store.replaceWatchlist(row.id, movieIds);
    log.info({ profile: row.name, watchlist: guids.length, inLibrary: movieIds.length }, 'watchlist synced');
    return movieIds;
  } catch (err) {
    log.warn({ err, profile: row.name }, 'watchlist sync failed');
    return null;
  }
}

async function syncWatched(store: Store, row: ProfileRow, log: FastifyBaseLogger, retried = false): Promise<void> {
  try {
    const items = await fetchPlexItems(store, row.server_token!, { sharedOnly: true });
    const index = indexByIds(items.filter((i) => i.viewCount > 0));
    const listed = indexByIds(items);
    const entries = [];
    const unwatched: number[] = [];
    for (const movie of store.movies()) {
      const item = findByIds(index, movie);
      if (item) entries.push({ movieId: movie.id, viewedAt: item.lastViewedAt });
      else if (findByIds(listed, movie)) unwatched.push(movie.id);
    }
    // Plex lists what this person can open, by their limits and the libraries shared with them. The owner can open
    // everything; a listing without ids, from an old agent, tells nothing.
    const available = row.is_admin || (items.length && !items.some((i) => idKeys(i).length)) ? null : items;
    store.replaceServerState(row.id, { watched: entries, available }, Date.now());
    keepDiary(store, row, { unwatched });
    log.info({ profile: row.name, watched: entries.length }, 'watch history synced');
  } catch (err) {
    log.warn({ err, profile: row.name }, 'watch history sync failed');
    if (!retried && err instanceof UpstreamError && err.status === 401 && (await freshToken(store, row))) {
      await syncWatched(store, store.profileRow(row.id) ?? row, log, true);
    }
  }
}

/**
 * After the Plex server turned a profile's token down, asks plex.tv, which hands them out. True with a new one (the
 * server was claimed again, say). The sign-in is only forgotten, for the profile to be linked anew when it's next
 * picked, once plex.tv lets go of it too: a server without internet turns everyone down for a while.
 */
async function freshToken(store: Store, row: ProfileRow): Promise<boolean> {
  const { clientId, machineId } = store.get('plex');
  if (!row.user_token || !machineId) return false;
  try {
    // As when linking: the owner's own token opens their server too.
    const token = (await serverTokenFor(clientId, row.user_token, machineId)) ?? (row.is_admin ? row.user_token : null);
    if (token === row.server_token) return false;
    store.setProfileTokens(row.id, token && row.user_token, token);
    return token != null;
  } catch (err) {
    if (err instanceof UpstreamError && err.status === 401) store.setProfileTokens(row.id, null, null);
    return false;
  }
}
