import { MARK_KINDS, REPLY_KINDS, VERDICT_KINDS } from '@curatorr/shared';
import type {
  DiaryEntry,
  DiaryMovie,
  FeedbackEvent,
  FeedbackKind,
  MarkKind,
  MediaServer,
  Movie,
  Profile,
  ReplyKind,
  RestrictionProfile,
  VerdictKind,
} from '@curatorr/shared';
import { transaction, type DB } from './db.ts';
import { DEFAULTS, GENERATED, withDefaults, type PlexSettings, type SettingKey, type Settings } from './settings.ts';

// ---------------------------------------------------------------------------
// Row types
// ---------------------------------------------------------------------------

interface MovieRow {
  id: number;
  tmdb_id: number | null;
  imdb_id: string | null;
  title: string;
  year: number | null;
  overview: string;
  runtime: number | null;
  certification: string | null;
  genres: string;
  keywords: string;
  themes: string;
  moods: string;
  rt: number | null;
  imdb: number | null;
  tmdb: number | null;
  metacritic: number | null;
  votes: number | null;
  poster_url: string | null;
  fanart_url: string | null;
  poster_path: string | null;
  fanart_path: string | null;
  trailer_id: string | null;
  plex_rating_key: string | null;
  plex_slug: string | null;
  plex_guid: string | null;
  jellyfin_id: string | null;
  saga_id: number | null;
  saga_title: string | null;
  saga_part: number | null;
  saga_parts: number | null;
  added_at: string | null;
  arrived_at: string | null;
}

/**
 * A row of the profiles table. It also has plex_uuid and sort_order, which nothing uses any more: they stay so that an
 * older version, run again on this database, still works.
 */
export interface ProfileRow {
  id: number;
  plex_user_id: number | null;
  /** The Jellyfin user the profile stands for. */
  jellyfin_user_id: string | null;
  name: string;
  avatar_url: string | null;
  is_admin: number;
  restriction_profile: string | null;
  pin_protected: number;
  /** A PIN Curatorr keeps for a Jellyfin profile, scrambled (pins.ts); Plex profiles use Plex's. */
  pin_hash: string | null;
  user_token: string | null;
  server_token: string | null;
  watched_synced_at: number | null;
  /** When what they can open on the media server was last read; null while it isn't known. */
  available_at: number | null;
  hidden: number;
  /** When they closed the card for "Which have you seen?". */
  which_seen_closed_at: number | null;
  /** When their diary began: with the first read of their history. */
  diary_since: number | null;
  /** The last year in review they opened, or closed the card of. */
  year_seen: number | null;
}

/** A movie plus the Radarr MediaCover paths used by the image proxy. */
export interface StoredMovie extends Movie {
  posterPath: string | null;
  fanartPath: string | null;
}

/** How long the profile of a user the media server no longer has is kept, with its marks, in case they return. */
const KEPT_WHEN_GONE_MS = 90 * 24 * 60 * 60 * 1000;

/** Marks of one kind for a movie: those made at `since` or later, and only the ones that are `longAgo`, or aren't. */
interface WhichMarks {
  since?: number;
  longAgo?: boolean;
}

/** Feedback kinds as a list in SQL. */
const kindsIn = (kinds: readonly FeedbackKind[]) => kinds.map((k) => `'${k}'`).join(', ');

export class Store {
  readonly db: DB;
  /** Demo mode: fixture library, no Radarr or media server, everyone is admin. */
  readonly demo: boolean;
  private movieCache: StoredMovie[] | null = null;

  constructor(db: DB, demo = false) {
    this.db = db;
    this.demo = demo;
  }

  /**
   * Moves with every row inserted, updated or deleted through this connection, Curatorr's only one, so what's worked
   * out from the database can be kept until the next write (see `pickingFor` in services/recommend.ts).
   */
  version(): number {
    return (this.db.prepare('SELECT total_changes() AS n').get() as { n: number }).n;
  }

  // ---- settings -----------------------------------------------------------

  /** A setting (settings.ts), as saved or as it starts out. */
  get<K extends SettingKey>(key: K): Settings[K] {
    const row = this.db.prepare('SELECT value FROM settings WHERE key = ?').get(key) as { value: string } | undefined;
    if (row) return withDefaults(key, JSON.parse(row.value) as Settings[K]);
    const fallback = DEFAULTS[key]();
    if (GENERATED.has(key)) this.set(key, fallback);
    return fallback;
  }

  /** Puts a setting back as it starts out: a new webhook address, Seerr's requests forgotten. */
  reset(key: SettingKey) {
    this.set(key, DEFAULTS[key]());
  }

  set<K extends SettingKey>(key: K, value: Settings[K]) {
    this.db
      .prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value')
      .run(key, JSON.stringify(value));
  }

  update<K extends 'plex' | 'app' | 'sync' | 'seerrSync' | 'radarrWebhook'>(key: K, patch: Partial<Settings[K]>) {
    this.set(key, { ...this.get(key), ...patch });
  }

  /** The Plex server Curatorr reads, once the owner has signed in and chosen one; null before. */
  plexConnection(): (PlexSettings & { adminToken: string; machineId: string; serverUrl: string }) | null {
    const plex = this.get('plex');
    const { adminToken, machineId, serverUrl } = plex;
    return adminToken && machineId && serverUrl ? { ...plex, adminToken, machineId, serverUrl } : null;
  }

  plexConfigured(): boolean {
    return this.plexConnection() != null;
  }

  /** The media server Curatorr uses, or is being set up with. Connecting one lets the other go. */
  mediaServer(): MediaServer | null {
    if (this.get('plex').adminToken) return 'plex';
    return this.get('jellyfin') ? 'jellyfin' : null;
  }

  /** Who owns Curatorr's settings: the Plex owner, or the Jellyfin administrator who connected it. */
  owner(): { server: MediaServer; id: string } | null {
    const { ownerId } = this.get('plex');
    if (ownerId) return { server: 'plex', id: String(ownerId) };
    const jellyfin = this.get('jellyfin');
    return jellyfin ? { server: 'jellyfin', id: jellyfin.ownerId } : null;
  }

  /** Forgets the Plex sign-in, server and libraries; keeps the client id Plex knows Curatorr by. */
  resetPlex() {
    this.set('plex', { ...DEFAULTS.plex(), clientId: this.get('plex').clientId });
  }

  // ---- movies -------------------------------------------------------------

  movies(): StoredMovie[] {
    if (!this.movieCache) this.movieCache = readMovies(this.db);
    return this.movieCache;
  }

  movie(id: number): StoredMovie | undefined {
    return this.movies().find((m) => m.id === id);
  }

  /**
   * Replaces the whole library in one transaction. Radarr's ids are only good until it's rebuilt, so what's kept about
   * a movie follows its TMDB id. `listed` is every movie Radarr knows, also those without a file.
   */
  replaceMovies(movies: StoredMovie[], syncedAt: number, listed: Pick<StoredMovie, 'id' | 'tmdbId'>[] = movies) {
    const before = this.movies();
    const byTmdbId = new Map(before.flatMap((m) => (m.tmdbId != null ? [[m.tmdbId, m] as const] : [])));
    const upsert = this.db.prepare(`
      INSERT INTO movies (id, tmdb_id, imdb_id, title, year, overview, runtime, certification, genres, keywords,
        themes, moods, rt, imdb, tmdb, metacritic, poster_url, fanart_url, poster_path, fanart_path,
        trailer_id, plex_rating_key, plex_slug, plex_guid, jellyfin_id, saga_id, saga_title, saga_part, saga_parts,
        added_at, arrived_at, synced_at, votes)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT (id) DO UPDATE SET
        tmdb_id = excluded.tmdb_id, imdb_id = excluded.imdb_id, title = excluded.title, year = excluded.year,
        overview = excluded.overview, runtime = excluded.runtime, certification = excluded.certification,
        genres = excluded.genres, keywords = excluded.keywords, themes = excluded.themes, moods = excluded.moods,
        rt = excluded.rt, imdb = excluded.imdb, tmdb = excluded.tmdb,
        metacritic = excluded.metacritic, poster_url = excluded.poster_url, fanart_url = excluded.fanart_url,
        poster_path = excluded.poster_path, fanart_path = excluded.fanart_path, trailer_id = excluded.trailer_id,
        plex_rating_key = excluded.plex_rating_key, jellyfin_id = excluded.jellyfin_id, added_at = excluded.added_at,
        synced_at = excluded.synced_at,
        saga_id = excluded.saga_id, saga_title = excluded.saga_title, saga_part = excluded.saga_part,
        saga_parts = excluded.saga_parts, plex_slug = excluded.plex_slug, plex_guid = excluded.plex_guid,
        arrived_at = excluded.arrived_at, votes = excluded.votes
    `);
    transaction(this.db, () => {
      for (const m of movies) {
        const was = m.tmdbId != null ? byTmdbId.get(m.tmdbId) : undefined;
        // An upgrade brings a new file, but the movie arrived with the first. (One whose file is deleted leaves the
        // table, so a new download later counts as a new arrival.)
        const arrivals = [m.arrivedAt, was?.arrivedAt].filter((at) => at != null).sort();
        upsert.run(
          m.id, m.tmdbId, m.imdbId, m.title, m.year, m.overview, m.runtime, m.certification,
          JSON.stringify(m.genres), JSON.stringify(m.keywords), JSON.stringify(m.themes), JSON.stringify(m.moods),
          m.ratings.rt, m.ratings.imdb, m.ratings.tmdb, m.ratings.metacritic,
          m.posterUrl, m.fanartUrl, m.posterPath, m.fanartPath, m.trailerId, m.plexRatingKey,
          // Ids looked up earlier, when the library listing doesn't include them.
          m.plexSlug ?? was?.plexSlug ?? null, m.plexGuid ?? was?.plexGuid ?? null,
          m.jellyfinId, m.saga?.id ?? null, m.saga?.title ?? null, m.saga?.part ?? null, m.saga?.parts ?? null,
          m.addedAt, arrivals[0] ?? null, syncedAt, m.votes,
        );
      }
      this.db
        .prepare('DELETE FROM movies WHERE id NOT IN (SELECT value FROM json_each(?))')
        .run(JSON.stringify(movies.map((m) => m.id)));
      this.followMovies(before, movies, listed);
    });
    this.movieCache = null;
  }

  /** Points what's kept by Radarr's id at the ids the same movies have now. Part of `replaceMovies`. */
  private followMovies(before: StoredMovie[], movies: StoredMovie[], listed: Pick<StoredMovie, 'id' | 'tmdbId'>[]) {
    const tmdbIds = new Map(listed.map((m) => [m.id, m.tmdbId]));
    const same = before.filter((m) => tmdbIds.get(m.id) === m.tmdbId).length;
    // Another movie has one's id, or most are gone: this is a rebuilt Radarr, or another one.
    const rebuilt = same < before.length / 2 || before.some((m) => tmdbIds.has(m.id) && tmdbIds.get(m.id) !== m.tmdbId);

    // Marks from before v12 whose movie had left: Radarr may still list it. After a rebuild nothing says which movie
    // they were for, and their id may be another's.
    const unplaced = this.db.prepare('SELECT DISTINCT movie_id AS id FROM feedback WHERE tmdb_id IS NULL').all() as { id: number }[];
    const place = this.db.prepare('UPDATE feedback SET tmdb_id = ? WHERE tmdb_id IS NULL AND movie_id = ?');
    if (rebuilt) this.db.prepare('DELETE FROM feedback WHERE tmdb_id IS NULL').run();
    else for (const { id } of unplaced) if (tmdbIds.get(id) != null) place.run(tmdbIds.get(id)!, id);

    // A movie that left keeps its marks under a negative id, no movie's, until it returns.
    const current = 'COALESCE((SELECT m.id FROM movies m WHERE m.tmdb_id = feedback.tmdb_id), -feedback.tmdb_id)';
    this.db.exec(`UPDATE feedback SET movie_id = ${current} WHERE tmdb_id IS NOT NULL AND movie_id <> ${current}`);

    const ids = new Map(movies.flatMap((m) => (m.tmdbId != null ? [[m.tmdbId, m.id] as const] : [])));
    const stayed = before.flatMap((m) => {
      const id = ids.get(m.tmdbId ?? NaN);
      return id == null ? [] : [{ old: m.id, id }];
    });
    if (stayed.every((m) => m.old === m.id)) return;
    this.db.exec('CREATE TEMP TABLE renumbered (old INTEGER PRIMARY KEY, id INTEGER NOT NULL)');
    const insert = this.db.prepare('INSERT INTO renumbered (old, id) VALUES (?, ?)');
    for (const m of stayed) insert.run(m.old, m.id);
    for (const table of ['watched', 'watchlist', 'requests', 'together']) {
      // By way of negative ids, so movies that trade ids don't collide.
      this.db.exec(`
        DELETE FROM ${table} WHERE movie_id NOT IN (SELECT old FROM renumbered);
        UPDATE ${table} SET movie_id = -(SELECT r.id FROM renumbered r WHERE r.old = movie_id);
        UPDATE ${table} SET movie_id = -movie_id;
      `);
    }
    this.db.exec('DROP TABLE renumbered');
  }

  /** Rewrites movies' themes and moods, for a vocabulary that changed since the last sync. */
  updateTags(movies: Pick<Movie, 'id' | 'themes' | 'moods'>[]) {
    const update = this.db.prepare('UPDATE movies SET themes = ?, moods = ? WHERE id = ?');
    transaction(this.db, () => {
      for (const m of movies) update.run(JSON.stringify(m.themes), JSON.stringify(m.moods), m.id);
    });
    this.movieCache = null;
  }

  /** Records Plex ids looked up on demand ('' when Plex has none). */
  setPlexIds(id: number, ids: { slug: string; guid: string }) {
    this.db.prepare('UPDATE movies SET plex_slug = ?, plex_guid = ? WHERE id = ?').run(ids.slug, ids.guid, id);
    const cached = this.movieCache?.find((m) => m.id === id);
    if (cached) {
      cached.plexSlug = ids.slug;
      cached.plexGuid = ids.guid;
    }
  }

  // ---- profiles (never those set aside, whose user is gone: `gone_at`) ------

  /** The profiles shown on "Who's watching?", or every one with `includeHidden`. */
  profileRows({ includeHidden = false }: { includeHidden?: boolean } = {}): ProfileRow[] {
    const shown = includeHidden ? '' : 'AND hidden = 0';
    const sql = `SELECT * FROM profiles WHERE gone_at IS NULL ${shown} ORDER BY is_admin DESC, name`;
    return this.db.prepare(sql).all() as unknown as ProfileRow[];
  }

  profileRow(id: number): ProfileRow | undefined {
    const row = this.db.prepare('SELECT * FROM profiles WHERE id = ? AND gone_at IS NULL').get(id);
    return row as unknown as ProfileRow | undefined;
  }

  /**
   * A parental limit that changed makes the list of what they can open out of date, so it counts as unknown until the
   * next read, which is due at once.
   */
  private static readonly KEPT_WITH_LIMIT = ['available_at', 'watched_synced_at']
    .map((c) => `${c} = CASE WHEN profiles.restriction_profile IS excluded.restriction_profile THEN profiles.${c} END`)
    .join(', ');

  upsertPlexProfile(p: {
    plexUserId: number;
    name: string;
    avatarUrl: string | null;
    isAdmin: boolean;
    restrictionProfile: RestrictionProfile;
    pinProtected: boolean;
  }): number {
    const row = this.db
      .prepare(`
        INSERT INTO profiles (plex_user_id, name, avatar_url, is_admin, restriction_profile, pin_protected)
        VALUES (?, ?, ?, ?, ?, ?)
        ON CONFLICT (plex_user_id) DO UPDATE SET
          name = excluded.name, avatar_url = excluded.avatar_url,
          is_admin = excluded.is_admin, restriction_profile = excluded.restriction_profile,
          pin_protected = excluded.pin_protected, gone_at = NULL, ${Store.KEPT_WITH_LIMIT}
        RETURNING id
      `)
      .get(p.plexUserId, p.name, p.avatarUrl, p.isAdmin ? 1 : 0, p.restrictionProfile, p.pinProtected ? 1 : 0) as {
      id: number;
    };
    return row.id;
  }

  /** Creates or refreshes a Jellyfin user's profile. Whether it's hidden stays Curatorr's choice. */
  upsertJellyfinProfile(p: {
    jellyfinUserId: string;
    name: string;
    avatarUrl: string | null;
    isAdmin: boolean;
    restrictionProfile: RestrictionProfile;
  }): number {
    const row = this.db
      .prepare(`
        INSERT INTO profiles (jellyfin_user_id, name, avatar_url, is_admin, restriction_profile)
        VALUES (?, ?, ?, ?, ?)
        ON CONFLICT (jellyfin_user_id) DO UPDATE SET
          name = excluded.name, avatar_url = excluded.avatar_url, is_admin = excluded.is_admin,
          restriction_profile = excluded.restriction_profile, gone_at = NULL, ${Store.KEPT_WITH_LIMIT}
        RETURNING id
      `)
      .get(p.jellyfinUserId, p.name, p.avatarUrl, p.isAdmin ? 1 : 0, p.restrictionProfile) as { id: number };
    return row.id;
  }

  jellyfinProfile(userId: string): ProfileRow | undefined {
    const row = this.db.prepare('SELECT * FROM profiles WHERE jellyfin_user_id = ? AND gone_at IS NULL').get(userId);
    return row as unknown as ProfileRow | undefined;
  }

  /**
   * Gives a new Jellyfin user the profile of someone Jellyfin no longer has (it isn't among `userIds`), if exactly one
   * went by their name: a user made anew, and everyone after reinstalling Jellyfin, gets another id.
   */
  adoptJellyfinProfile(user: { id: string; name: string }, userIds: string[]) {
    const rows = this.db.prepare('SELECT id, name, jellyfin_user_id AS userId FROM profiles WHERE jellyfin_user_id IS NOT NULL').all() as {
      id: number;
      name: string;
      userId: string;
    }[];
    if (rows.some((r) => r.userId === user.id)) return;
    const named = rows.filter((r) => !userIds.includes(r.userId) && r.name.toLowerCase() === user.name.toLowerCase());
    if (named.length !== 1) return;
    // What they may open isn't known until their account is read.
    this.db
      .prepare('UPDATE profiles SET jellyfin_user_id = ?, watched_synced_at = NULL, available_at = NULL WHERE id = ?')
      .run(user.id, named[0]!.id);
  }

  createLocalProfile(
    name: string,
    { admin = false, restriction = null }: { admin?: boolean; restriction?: RestrictionProfile } = {},
  ): number {
    const row = this.db
      .prepare('INSERT INTO profiles (name, is_admin, restriction_profile) VALUES (?, ?, ?) RETURNING id')
      .get(name, admin ? 1 : 0, restriction) as { id: number };
    return row.id;
  }

  setProfileTokens(id: number, userToken: string | null, serverToken: string | null) {
    this.db
      .prepare('UPDATE profiles SET user_token = ?, server_token = ?, watched_synced_at = NULL WHERE id = ?')
      .run(userToken, serverToken, id);
  }

  /** Sets a PIN Curatorr keeps for the profile, already scrambled, or takes it off (null). */
  setProfilePin(id: number, pinHash: string | null) {
    this.db.prepare('UPDATE profiles SET pin_hash = ? WHERE id = ?').run(pinHash, id);
  }

  setProfileHidden(id: number, hidden: boolean) {
    this.db.prepare('UPDATE profiles SET hidden = ? WHERE id = ?').run(hidden ? 1 : 0, id);
  }

  /**
   * Ends the local profile of a Curatorr without a media server, now that there is one: what it marked goes to
   * `ownerId`, the profile of whoever connected the server, most likely the same person, and so do the genres it ruled
   * out.
   */
  handOverLocalProfile(ownerId: number) {
    const local = 'plex_user_id IS NULL AND jellyfin_user_id IS NULL';
    transaction(this.db, () => {
      this.db
        .prepare(`UPDATE feedback SET profile_id = ? WHERE profile_id IN (SELECT id FROM profiles WHERE ${local})`)
        .run(ownerId);
      this.db
        .prepare(`
          INSERT OR IGNORE INTO ruled_out (profile_id, genre)
          SELECT ?, genre FROM ruled_out WHERE profile_id IN (SELECT id FROM profiles WHERE ${local})
        `)
        .run(ownerId);
      this.db
        .prepare(`UPDATE OR IGNORE diary SET profile_id = ? WHERE profile_id IN (SELECT id FROM profiles WHERE ${local})`)
        .run(ownerId);
      this.db.prepare(`DELETE FROM profiles WHERE ${local}`).run();
    });
  }

  /**
   * Keeps the profiles of these users of the media server, all it has. Those of its other users are set aside, since a
   * user can be back tomorrow, and go for good after 90 days. The other server's profiles go at once.
   */
  keepOnlyProfiles(column: 'plex_user_id' | 'jellyfin_user_id', userIds: (number | string)[], now = Date.now()) {
    const placeholders = userIds.map(() => '?').join(',') || 'NULL';
    transaction(this.db, () => {
      this.db.prepare(`DELETE FROM profiles WHERE ${column} IS NULL`).run();
      this.db
        .prepare(`UPDATE profiles SET gone_at = ? WHERE gone_at IS NULL AND ${column} NOT IN (${placeholders})`)
        .run(now, ...userIds);
      this.db.prepare('DELETE FROM profiles WHERE gone_at < ?').run(now - KEPT_WHEN_GONE_MS);
    });
  }

  // ---- genres ruled out ---------------------------------------------------

  /** The genres the profile never wants to be offered. */
  ruledOut(profileId: number): Set<string> {
    const rows = this.db.prepare('SELECT genre FROM ruled_out WHERE profile_id = ?').all(profileId) as { genre: string }[];
    return new Set(rows.map((r) => r.genre));
  }

  /** Rules a genre out for the profile, or lets it back in. */
  setRuledOut(profileId: number, genre: string, out: boolean) {
    const sql = out
      ? 'INSERT OR IGNORE INTO ruled_out (profile_id, genre) VALUES (?, ?)'
      : 'DELETE FROM ruled_out WHERE profile_id = ? AND genre = ?';
    this.db.prepare(sql).run(profileId, genre);
  }

  /** Remembers that the profile closed the card for "Which have you seen?". */
  closeWhichSeen(profileId: number, at = Date.now()) {
    this.db.prepare('UPDATE profiles SET which_seen_closed_at = ? WHERE id = ?').run(at, profileId);
  }

  /** Remembers that the profile opened a year in review, or closed its card. */
  setYearSeen(profileId: number, year: number) {
    this.db.prepare('UPDATE profiles SET year_seen = MAX(COALESCE(year_seen, 0), ?) WHERE id = ?').run(year, profileId);
  }

  // ---- watched ------------------------------------------------------------

  watchedIds(profileId: number): Set<number> {
    const rows = this.db.prepare('SELECT movie_id FROM watched WHERE profile_id = ?').all(profileId) as {
      movie_id: number;
    }[];
    return new Set(rows.map((r) => r.movie_id));
  }

  /** Movies the profile watched on the media server, most recent first. */
  watchHistory(profileId: number): { movieId: number; viewedAt: number | null }[] {
    const rows = this.db
      .prepare('SELECT movie_id, viewed_at FROM watched WHERE profile_id = ? ORDER BY viewed_at DESC')
      .all(profileId) as { movie_id: number; viewed_at: number | null }[];
    return rows.map((r) => ({ movieId: r.movie_id, viewedAt: r.viewed_at }));
  }

  replaceWatched(profileId: number, entries: { movieId: number; viewedAt: number | null }[], syncedAt: number) {
    const insert = this.db.prepare('INSERT OR REPLACE INTO watched (profile_id, movie_id, viewed_at) VALUES (?, ?, ?)');
    transaction(this.db, () => {
      this.db.prepare('DELETE FROM watched WHERE profile_id = ?').run(profileId);
      for (const e of entries) insert.run(profileId, e.movieId, e.viewedAt);
      this.db.prepare('UPDATE profiles SET watched_synced_at = ? WHERE id = ?').run(syncedAt, profileId);
    });
  }

  addWatched(profileId: number, movieId: number, at = Date.now()) {
    this.db.prepare('INSERT OR REPLACE INTO watched (profile_id, movie_id, viewed_at) VALUES (?, ?, ?)').run(profileId, movieId, at);
  }

  removeWatched(profileId: number, movieId: number) {
    this.db.prepare('DELETE FROM watched WHERE profile_id = ? AND movie_id = ?').run(profileId, movieId);
  }

  /**
   * Saves what a profile watched and the movies it can open on the media server, read at once, and with Jellyfin its
   * favourites (its watchlist). `available` is null when the listing doesn't tell which movies they are; items with
   * an `id` (Jellyfin's) are kept for `copiesFor`.
   */
  replaceServerState(
    profileId: number,
    state: {
      watched: { movieId: number; viewedAt: number | null }[];
      available: (Ids & { id?: string })[] | null;
      watchlist?: number[];
    },
    syncedAt: number,
  ) {
    transaction(this.db, () => {
      this.replaceWatched(profileId, state.watched, syncedAt);
      if (state.watchlist) this.writeWatchlist(profileId, state.watchlist, syncedAt);
      // Only what changed is written: it's the whole library's keys, for everyone, every ten minutes.
      const keys = new Map<string, string | null>();
      for (const item of state.available ?? []) {
        for (const key of idKeys(item)) {
          const items = keys.get(key);
          keys.set(key, items && item.id ? `${items} ${item.id}` : (item.id ?? null));
        }
      }
      const before = this.availableKeys(profileId);
      const remove = this.db.prepare('DELETE FROM available WHERE profile_id = ? AND key = ?');
      const save = this.db.prepare('INSERT OR REPLACE INTO available (profile_id, key, items) VALUES (?, ?, ?)');
      for (const key of before.keys()) if (!keys.has(key)) remove.run(profileId, key);
      for (const [key, items] of keys) if (before.get(key) !== items) save.run(profileId, key, items);
      this.db.prepare('UPDATE profiles SET available_at = ? WHERE id = ?').run(state.available ? syncedAt : null, profileId);
    });
  }

  /** The movies a profile can open, by `idKeys`, with the media server's items for each. */
  private availableKeys(profileId: number): Map<string, string | null> {
    const rows = this.db.prepare('SELECT key, items FROM available WHERE profile_id = ?').all(profileId) as {
      key: string;
      items: string | null;
    }[];
    return new Map(rows.map((r) => [r.key, r.items]));
  }

  /** The Jellyfin items of a movie that a profile can open; none while that isn't known. */
  copiesFor(profileId: number, m: Ids): string[] {
    const find = this.db.prepare('SELECT items FROM available WHERE profile_id = ? AND key = ?');
    for (const key of idKeys(m)) {
      const row = find.get(profileId, key) as { items: string | null } | undefined;
      if (row?.items) return row.items.split(' ');
    }
    return [];
  }

  /**
   * The movies a profile can open on the media server (its library access and parental controls), as last read. While
   * that isn't known, none with Jellyfin, and null with Plex, where the limit's ratings stand in (`limitsOf` in
   * services/recommend.ts). Also null for the Plex owner, who can open everything, and without a media server.
   */
  availableMovies(row: ProfileRow): Set<number> | null {
    if (row.available_at == null) return row.jellyfin_user_id != null ? new Set() : null;
    const keys = this.availableKeys(row.id);
    return new Set(this.movies().flatMap((m) => (idKeys(m).some((k) => keys.has(k)) ? [m.id] : [])));
  }

  // ---- watchlist: the Plex Watchlist or Jellyfin favourites (cached per profile)

  watchlistIds(profileId: number): Set<number> {
    const rows = this.db.prepare('SELECT movie_id FROM watchlist WHERE profile_id = ?').all(profileId) as {
      movie_id: number;
    }[];
    return new Set(rows.map((r) => r.movie_id));
  }

  /** The watchlist, newest first: by when Curatorr first saw each movie there, then in the server's order. */
  watchlistEntries(profileId: number): { movieId: number; addedAt: number | null }[] {
    const rows = this.db
      .prepare(`
        SELECT movie_id, added_at FROM watchlist WHERE profile_id = ?
        ORDER BY added_at IS NULL, added_at DESC, rowid
      `)
      .all(profileId) as { movie_id: number; added_at: number | null }[];
    return rows.map((r) => ({ movieId: r.movie_id, addedAt: r.added_at }));
  }

  /** Saves the watchlist as just read, in the server's order. See `writeWatchlist`. */
  replaceWatchlist(profileId: number, movieIds: number[], at = Date.now()) {
    transaction(this.db, () => this.writeWatchlist(profileId, movieIds, at));
  }

  /** Movies still on the watchlist keep the date Curatorr first saw them there; new ones get `at`. */
  private writeWatchlist(profileId: number, movieIds: number[], at: number) {
    const keep = new Set(movieIds);
    const remove = this.db.prepare('DELETE FROM watchlist WHERE profile_id = ? AND movie_id = ?');
    for (const id of this.watchlistIds(profileId)) if (!keep.has(id)) remove.run(profileId, id);
    const insert = this.db.prepare('INSERT OR IGNORE INTO watchlist (profile_id, movie_id, added_at) VALUES (?, ?, ?)');
    for (const id of movieIds) insert.run(profileId, id, at);
  }

  /**
   * Drops the Watchlist marks of movies that were on the server's watchlist when a read began (`before`) and aren't on
   * it now (`after`). Only movies still in the library count: one Curatorr can't match any more hasn't left.
   * Returns the movies taken off. (Only while marks update the server: see `syncServerState`.)
   */
  followWatchlistRemovals(profileId: number, before: Set<number>, after: number[]): number[] {
    const still = new Set(after);
    const removed = [...before].filter((id) => !still.has(id) && this.movie(id));
    transaction(this.db, () => {
      for (const id of removed) this.deleteMarks(profileId, id, 'later');
    });
    return removed;
  }

  addToWatchlist(profileId: number, movieId: number) {
    this.db
      .prepare('INSERT OR IGNORE INTO watchlist (profile_id, movie_id, added_at) VALUES (?, ?, ?)')
      .run(profileId, movieId, Date.now());
  }

  removeFromWatchlist(profileId: number, movieId: number) {
    this.db.prepare('DELETE FROM watchlist WHERE profile_id = ? AND movie_id = ?').run(profileId, movieId);
  }

  // ---- Seerr requests (cached for every profile) ---------------------------

  requestedIds(profileId: number): Set<number> {
    const rows = this.db.prepare('SELECT movie_id FROM requests WHERE profile_id = ?').all(profileId) as {
      movie_id: number;
    }[];
    return new Set(rows.map((r) => r.movie_id));
  }

  replaceRequests(entries: { profileId: number; movieId: number; requestedAt: number | null }[]) {
    const insert = this.db.prepare(
      'INSERT OR IGNORE INTO requests (profile_id, movie_id, requested_at) VALUES (?, ?, ?)',
    );
    transaction(this.db, () => {
      this.db.prepare('DELETE FROM requests').run();
      for (const e of entries) insert.run(e.profileId, e.movieId, e.requestedAt);
    });
  }

  // ---- feedback -----------------------------------------------------------

  feedback(profileId: number): FeedbackEvent[] {
    const rows = this.db
      .prepare('SELECT movie_id, kind, created_at, plex_synced, long_ago FROM feedback WHERE profile_id = ?')
      .all(profileId) as { movie_id: number; kind: FeedbackKind; created_at: number; plex_synced: number; long_ago: number }[];
    return rows.map((r) => ({
      movieId: r.movie_id,
      kind: r.kind,
      createdAt: r.created_at,
      serverSynced: Boolean(r.plex_synced),
      ...(r.long_ago && { longAgo: true }),
    }));
  }

  /** `longAgo` is for a "seen" that doesn't say when (see `FeedbackEvent.longAgo`). */
  addFeedback(profileId: number, movieId: number, kind: FeedbackKind, at = Date.now(), longAgo = false): number {
    const row = this.db
      .prepare(`
        INSERT INTO feedback (profile_id, movie_id, kind, created_at, tmdb_id, long_ago)
        VALUES (?1, ?2, ?3, ?4, (SELECT tmdb_id FROM movies WHERE id = ?2), ?5) RETURNING id
      `)
      .get(profileId, movieId, kind, at, Number(longAgo)) as { id: number };
    return row.id;
  }

  /**
   * Saves what "How was it?" got back about a movie. There's one per person and movie, so another one takes its place,
   * and keeps its date.
   */
  saveReply(profileId: number, movieId: number, kind: ReplyKind, at = Date.now()): number {
    const replaced = this.db
      .prepare(`
        UPDATE feedback SET kind = ? WHERE profile_id = ? AND movie_id = ? AND kind IN (${kindsIn(REPLY_KINDS)})
        RETURNING id
      `)
      .get(kind, profileId, movieId) as { id: number } | undefined;
    return replaced?.id ?? this.addFeedback(profileId, movieId, kind, at);
  }

  /** A feedback row, if it belongs to one of these profiles (the device's, and anyone watching with it). */
  feedbackEntryOf(profileIds: number[], id: number) {
    const row = this.db
      .prepare('SELECT id, profile_id, movie_id, kind, created_at, plex_synced, long_ago FROM feedback WHERE id = ?')
      .get(id) as
      | { id: number; profile_id: number; movie_id: number; kind: FeedbackKind; created_at: number; plex_synced: number; long_ago: number }
      | undefined;
    if (!row || !profileIds.includes(row.profile_id)) return undefined;
    return {
      id: row.id,
      profileId: row.profile_id,
      movieId: row.movie_id,
      kind: row.kind,
      createdAt: row.created_at,
      serverSynced: Boolean(row.plex_synced),
      longAgo: Boolean(row.long_ago),
    };
  }

  /**
   * Marks that Curatorr changed the media server for this event, so Undo knows to change it back.
   * (The column is named from when Plex was the only one.)
   */
  setFeedbackSynced(id: number) {
    this.db.prepare('UPDATE feedback SET plex_synced = 1 WHERE id = ?').run(id);
  }

  /** Whether one of these "seen" or "later" marks for a movie changed the media server, so that Undo changes it back. */
  serverSynced(profileId: number, movieId: number, kind: FeedbackKind, { since = 0, longAgo }: WhichMarks = {}): boolean {
    const { synced } = this.db
      .prepare(`
        SELECT COALESCE(MAX(plex_synced), 0) AS synced FROM feedback
        WHERE profile_id = ?1 AND movie_id = ?2 AND kind = ?3 AND created_at >= ?4 AND (?5 IS NULL OR long_ago = ?5)
      `)
      .get(profileId, movieId, kind, since, longAgo == null ? null : Number(longAgo)) as { synced: number };
    return Boolean(synced);
  }

  /** Removes the "seen" / "never" / "later" marks of one kind for a movie, which can be marked on several nights: all
   * of them, or these. */
  deleteMarks(profileId: number, movieId: number, kind: FeedbackKind, { since = 0, longAgo }: WhichMarks = {}) {
    this.db
      .prepare(`
        DELETE FROM feedback
        WHERE profile_id = ?1 AND movie_id = ?2 AND kind = ?3 AND created_at >= ?4 AND (?5 IS NULL OR long_ago = ?5)
      `)
      .run(profileId, movieId, kind, since, longAgo == null ? null : Number(longAgo));
  }

  deleteFeedback(profileId: number, id: number): boolean {
    const res = this.db.prepare('DELETE FROM feedback WHERE id = ? AND profile_id = ?').run(id, profileId);
    return Number(res.changes) > 0;
  }

  /** Movies marked "seen", "never" or saved for "later", and those it said how they were, for the settings screen. */
  markedMovies(profileId: number) {
    const rows = this.db
      .prepare(`
        SELECT MAX(f.id) AS id, f.movie_id AS movieId, f.kind, MAX(f.created_at) AS createdAt, MIN(f.long_ago) AS longAgo
        FROM feedback f WHERE f.profile_id = ? AND f.kind IN (${kindsIn([...MARK_KINDS, ...VERDICT_KINDS])})
        GROUP BY f.movie_id, f.kind
        ORDER BY createdAt DESC
      `)
      .all(profileId) as { id: number; movieId: number; kind: MarkKind | VerdictKind; createdAt: number; longAgo: number }[];
    return rows.map(({ longAgo, ...mark }) => ({ ...mark, ...(longAgo && { longAgo: true }) }));
  }

  // ---- the diary (services/diary.ts decides what goes in) -------------------

  /** Each time the profile watched a movie, with the movie as it was then. */
  diary(profileId: number): DiaryEntry[] {
    const rows = this.db
      .prepare('SELECT tmdb_id, watched_at, movie FROM diary WHERE profile_id = ?')
      .all(profileId) as { tmdb_id: number; watched_at: number; movie: string }[];
    return rows.map((r) => ({ tmdbId: r.tmdb_id, at: r.watched_at, movie: JSON.parse(r.movie) as DiaryMovie }));
  }

  /** The same without the movies, and whether the media server showed it. */
  diaryDates(profileId: number): { tmdbId: number; at: number; onServer: boolean }[] {
    const rows = this.db
      .prepare('SELECT tmdb_id, watched_at, on_server FROM diary WHERE profile_id = ?')
      .all(profileId) as { tmdb_id: number; watched_at: number; on_server: number }[];
    return rows.map((r) => ({ tmdbId: r.tmdb_id, at: r.watched_at, onServer: Boolean(r.on_server) }));
  }

  addToDiary(profileId: number, entry: DiaryEntry, onServer: boolean) {
    this.db
      .prepare('INSERT OR IGNORE INTO diary (profile_id, tmdb_id, watched_at, on_server, movie) VALUES (?, ?, ?, ?, ?)')
      .run(profileId, entry.tmdbId, entry.at, Number(onServer), JSON.stringify(entry.movie));
  }

  removeFromDiary(profileId: number, { tmdbId, at }: { tmdbId: number; at: number }) {
    this.db.prepare('DELETE FROM diary WHERE profile_id = ? AND tmdb_id = ? AND watched_at = ?').run(profileId, tmdbId, at);
  }

  /** Remembers when the profile's diary began, the first time. */
  startDiary(profileId: number, at: number) {
    this.db.prepare('UPDATE profiles SET diary_since = ? WHERE id = ? AND diary_since IS NULL').run(at, profileId);
  }

  // ---- watching together --------------------------------------------------

  /**
   * Remembers that these profiles started playing a movie together at `at`, unless they already did since `since`
   * (still open), which then stands for both.
   */
  recordTogether(movieId: number, profileIds: number[], at: number, since: number) {
    const members = JSON.stringify([...profileIds].sort((a, b) => a - b));
    const again = this.db
      .prepare('SELECT id FROM together WHERE movie_id = ? AND profile_ids = ? AND done_at IS NULL AND started_at > ?')
      .get(movieId, members, since);
    if (!again) {
      this.db.prepare('INSERT INTO together (movie_id, profile_ids, started_at) VALUES (?, ?, ?)').run(movieId, members, at);
    }
  }

  /** Movies played together that nobody's account has shown watched yet. */
  pendingTogether(): { id: number; movieId: number; profileIds: number[]; startedAt: number }[] {
    const rows = this.db
      .prepare('SELECT id, movie_id, profile_ids, started_at FROM together WHERE done_at IS NULL ORDER BY started_at')
      .all() as { id: number; movie_id: number; profile_ids: string; started_at: number }[];
    return rows.map((r) => ({
      id: r.id,
      movieId: r.movie_id,
      profileIds: JSON.parse(r.profile_ids) as number[],
      startedAt: r.started_at,
    }));
  }

  closeTogether(id: number, at = Date.now()) {
    this.db.prepare('UPDATE together SET done_at = ? WHERE id = ?').run(at, id);
  }

  /** Deletes the shown picks and skips from before `before`. */
  pruneFeedback(before: number) {
    this.db.prepare("DELETE FROM feedback WHERE kind IN ('shown', 'skipped') AND created_at < ?").run(before);
  }
}


interface Ids {
  tmdbId: number | null;
  imdbId: string | null;
}

/** A movie's TMDB and IMDb ids as keys of the `available` table. */
export const idKeys = (m: Ids) => [...(m.tmdbId != null ? [`tmdb:${m.tmdbId}`] : []), ...(m.imdbId ? [`imdb:${m.imdbId}`] : [])];

/** The whole library as stored, by title. Also used by the tagging report, which opens a copy read-only. */
export function readMovies(db: DB): StoredMovie[] {
  const rows = db.prepare('SELECT * FROM movies ORDER BY title').all() as unknown as MovieRow[];
  return rows.map(rowToMovie);
}

function rowToMovie(r: MovieRow): StoredMovie {
  return {
    id: r.id,
    tmdbId: r.tmdb_id,
    imdbId: r.imdb_id,
    title: r.title,
    year: r.year,
    overview: r.overview,
    runtime: r.runtime,
    certification: r.certification,
    genres: JSON.parse(r.genres),
    keywords: JSON.parse(r.keywords),
    themes: JSON.parse(r.themes),
    moods: JSON.parse(r.moods),
    ratings: { rt: r.rt, imdb: r.imdb, tmdb: r.tmdb, metacritic: r.metacritic },
    // Nor do those from before v17.
    votes: r.votes ?? null,
    posterUrl: r.poster_url,
    fanartUrl: r.fanart_url,
    posterPath: r.poster_path,
    fanartPath: r.fanart_path,
    trailerId: r.trailer_id,
    plexRatingKey: r.plex_rating_key,
    plexSlug: r.plex_slug,
    plexGuid: r.plex_guid,
    // Copies of databases from before v8, read by the reports, don't have the column.
    jellyfinId: r.jellyfin_id ?? null,
    saga:
      r.saga_id != null && r.saga_part
        ? { id: r.saga_id, title: r.saga_title ?? '', part: r.saga_part, parts: r.saga_parts ?? r.saga_part }
        : null,
    addedAt: r.added_at,
    // Copies of databases from before v6, read by the reports, don't have the column.
    arrivedAt: r.arrived_at ?? null,
  };
}

/** A profile as the app sees it: `profileFor` in session.ts knows whether it has a PIN and limits. */
export function toProfile(r: ProfileRow, pinProtected: boolean, limited: boolean): Profile {
  return {
    id: r.id,
    name: r.name,
    avatarUrl: r.avatar_url,
    isAdmin: Boolean(r.is_admin),
    restrictionProfile: limited ? (r.restriction_profile as RestrictionProfile) : null,
    pinProtected,
    // Jellyfin users need no token of their own: Curatorr reads their history with the administrator's.
    linked: Boolean(r.server_token) || r.jellyfin_user_id != null,
  };
}
