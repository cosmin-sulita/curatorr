import { onServer, tagMovie } from '@curatorr/shared';
import type { FastifyBaseLogger } from 'fastify';
import { UpstreamError } from '../http.ts';
import { assignSagas, fromRadarr, RadarrClient } from '../integrations/radarr.ts';
import { JellyfinClient } from '../integrations/jellyfin.ts';
import type { StoredMovie, Store } from '../store.ts';
import { keepDiaries } from './diary.ts';
import { JELLYFIN_SIGNED_OUT, signedOut } from './jellyfin.ts';
import { findByIds, indexByIds } from './matching.ts';
import { refreshProfiles, syncEveryone } from './mediaServer.ts';
import { fetchPlexItems } from './plexLibrary.ts';
import { OWNER_SIGNED_OUT, ownerSignedOut } from './profiles.ts';
import { syncRequests } from './requests.ts';

/** Radarr reports an import before Plex or Jellyfin has scanned the file, so its webhook syncs this much later. */
const WEBHOOK_SYNC_DELAY_MS = 2 * 60 * 1000;
/** A movie that arrived this recently and isn't on the media server yet makes the scheduler sync again. */
const AWAIT_SERVER_MS = 60 * 60 * 1000;
/** How often the scheduler checks whether a sync is due. */
const CHECK_EVERY_MS = 10 * 60 * 1000;

export class LibrarySync {
  private readonly store: Store;
  private readonly log: FastifyBaseLogger;
  syncing = false;
  /** Asked to sync during a sync: settings may have changed under it, so it runs once more. */
  private again = false;
  private timer: NodeJS.Timeout | null = null;
  /** A sync Radarr's webhook asked for, waiting for the media server to catch up. */
  private soon: NodeJS.Timeout | null = null;
  /** Syncs that failed in a row, and when the last of them began. */
  private failed = { times: 0, at: 0 };

  constructor(store: Store, log: FastifyBaseLogger) {
    this.store = store;
    this.log = log;
  }

  /** Syncs the library, then reads what everyone watched. The library is ready before that, which can take a while. */
  async run(): Promise<void> {
    if (this.syncing) {
      this.again = true;
      return;
    }
    const radarr = this.store.get('radarr');
    if (!radarr) return;
    // A PIN, a parental limit or an administrator's rights may have changed on the media server since, which applies
    // whether or not Radarr answers.
    const profiles = refreshProfiles(this.store, this.log).catch((err) =>
      this.log.warn({ err }, 'could not refresh profiles'),
    );
    try {
      await this.syncLibrary(radarr, profiles);
    } finally {
      await profiles;
    }
    await syncEveryone(this.store, this.log);
  }

  /** Pulls the Radarr library, re-tags it and links each movie to its item on the media server. */
  private async syncLibrary(radarr: { url: string; apiKey: string }, profiles: Promise<void>): Promise<void> {
    this.syncing = true;
    const startedAt = Date.now();
    try {
      const client = new RadarrClient(radarr.url, radarr.apiKey);
      const raw = await client.movies();
      // Movies whose genres, keywords, plot and runtime haven't changed keep their tags: tagging is the slow part.
      const stored = new Map(this.store.movies().map((m) => [m.id, m]));
      const movies: StoredMovie[] = raw.filter((m) => m.hasFile).map((m) => fromRadarr(m, stored.get(m.id)));
      // A new Radarr whose library isn't imported yet, say. Taking its word would empty Curatorr's.
      if (!movies.length && stored.size) {
        throw new Error('Radarr lists no downloaded movies, so Curatorr keeps the library as it was');
      }
      // Collections give each saga's full part list; without them only owned parts are counted.
      const collections = await client.collections().catch((err) => {
        this.log.warn({ err }, 'could not read Radarr collections; numbering owned parts only');
        return null;
      });
      assignSagas(movies, collections);

      let matched = 0;
      const server = this.store.mediaServer();
      const plex = this.store.plexConnection();
      if (server === 'plex' && plex) {
        const items = await fetchPlexItems(this.store, plex.adminToken);
        const index = indexByIds(items);
        for (const m of movies) {
          const item = findByIds(index, m);
          if (item) {
            m.plexRatingKey = item.ratingKey;
            m.plexSlug = item.slug;
            // Listings always carry the guid, so "none" here is final (legacy agent).
            m.plexGuid = item.plexGuid ?? '';
            matched++;
          }
        }
      }
      const jellyfin = this.store.get('jellyfin');
      if (server === 'jellyfin' && jellyfin) {
        const client = JellyfinClient.connected(jellyfin);
        const items = (await Promise.all(jellyfin.libraryIds.map((libraryId) => client.movies({ libraryId })))).flat();
        const index = indexByIds(items);
        for (const m of movies) {
          const item = findByIds(index, m);
          if (item) {
            m.jellyfinId = item.id;
            matched++;
          }
        }
      }

      const listed = raw.map((m) => ({ id: m.id, tmdbId: m.tmdbId ?? null }));
      // While the movies that leave now are still known.
      keepDiaries(this.store);
      this.store.replaceMovies(movies, startedAt, listed);
      this.store.set('sync', { at: startedAt, movies: movies.length, matched, error: null });
      this.failed.times = 0;
      this.log.info({ movies: movies.length, matched, ms: Date.now() - startedAt }, 'library synced');
      // Requested movies only show up once they're in the library, and go by whose profile they are: read them last.
      await profiles;
      await syncRequests(this.store, this.log);
    } catch (err) {
      this.failed = { times: this.failed.times + 1, at: startedAt };
      let message = err instanceof Error ? err.message : String(err);
      if (signedOut(err)) message = JELLYFIN_SIGNED_OUT;
      const turnedDown = err instanceof UpstreamError && err.service === 'Plex' && err.status === 401;
      if (turnedDown && (await ownerSignedOut(this.store))) message = OWNER_SIGNED_OUT;
      // The log first: saving can fail too, on a full disk say.
      this.log.error({ err }, 'library sync failed');
      this.store.update('sync', { error: message });
      throw err;
    } finally {
      this.syncing = false;
      if (this.again) {
        this.again = false;
        this.trigger();
      }
    }
  }

  /**
   * Re-derives the stored movies' themes and moods from their genres, keywords and overview, so a
   * new vocabulary applies as soon as Curatorr restarts instead of at the next library sync.
   */
  retag(): number {
    const changed = this.store.movies().flatMap((m) => {
      const tags = tagMovie(m);
      const same = JSON.stringify([tags.themes, tags.moods]) === JSON.stringify([m.themes, m.moods]);
      return same ? [] : [{ id: m.id, ...tags }];
    });
    if (changed.length) {
      this.store.updateTags(changed);
      this.log.info({ movies: changed.length }, 're-tagged movies for the current vocabulary');
    }
    return changed.length;
  }

  /** Runs `run()` in the background, swallowing errors (they are recorded in settings). */
  trigger() {
    this.run().catch(() => {});
  }

  /** Syncs once Plex or Jellyfin has had time to scan a new file. A burst of calls makes one sync. */
  syncSoon() {
    if (this.soon) return;
    this.soon = setTimeout(() => {
      this.soon = null;
      this.trigger();
    }, WEBHOOK_SYNC_DELAY_MS);
    this.soon.unref();
  }

  /** Whether the scheduler should sync now. */
  syncDue(now = Date.now()): boolean {
    const { at, error } = this.store.get('sync');
    const intervalMs = this.store.get('app').syncIntervalHours * 60 * 60 * 1000;
    if (this.failed.times) {
      // Soon at first, as a restart of Radarr takes a few minutes, then less and less often.
      const wait = Math.min(CHECK_EVERY_MS * 2 ** (this.failed.times - 1), intervalMs);
      return Math.abs(now - this.failed.at) >= wait;
    }
    // Movies synced by an older version lack Plex ids that newer features rely on.
    const outdated = this.store.movies().some((m) => m.plexRatingKey && m.plexGuid == null);
    // An error here is from before a restart. A sync dated later than now ran while the clock was wrong.
    return !at || error != null || at > now || now - at >= intervalMs || outdated || this.awaitingServer(now);
  }

  /**
   * A movie arrived in the last hour, but the media server, which has the others, hasn't added it yet.
   * A sync right after an import can come before the server's scan, and picks only offer what it has.
   */
  private awaitingServer(now: number): boolean {
    const server = this.store.mediaServer();
    const movies = this.store.movies();
    if (!server || !movies.some((m) => onServer(m, server))) return false;
    return movies.some((m) => !onServer(m, server) && Date.parse(m.arrivedAt ?? '') > now - AWAIT_SERVER_MS);
  }

  /** Checks every 10 minutes whether a sync is due. */
  schedule() {
    const tick = () => {
      if (this.syncing || !this.store.get('setupComplete')) return;
      if (this.syncDue()) this.trigger();
    };
    tick();
    this.timer = setInterval(tick, CHECK_EVERY_MS);
    this.timer.unref();
  }

  stop() {
    if (this.timer) clearInterval(this.timer);
    if (this.soon) clearTimeout(this.soon);
    this.soon = null;
  }
}
