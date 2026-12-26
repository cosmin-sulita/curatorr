import { createServer, type Server } from 'node:http';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { openDb } from '../db.ts';
import { PLEX_HOSTS } from '../integrations/plex.ts';
import { fromRadarr, type RadarrMovie } from '../integrations/radarr.ts';
import type { SeerrRequest, SeerrUser } from '../integrations/seerr.ts';
import { DEFAULTS } from '../settings.ts';
import { Store } from '../store.ts';
import { LibrarySync } from './library.ts';
import { syncServerState } from './mediaServer.ts';
import { ensurePlexIds } from './plexLibrary.ts';
import { toDTO } from './recommend.ts';
import { syncRequests } from './requests.ts';
import { listen, oldDatabase, silentLog, tempDir, tempStore } from '../testing.ts';

const RADARR_KEY = 'radarr-key';
const OWNER_TOKEN = 'owner-token';
const MEMBER_TOKEN = 'member-token';

const radarrMovies: RadarrMovie[] = [
  {
    id: 1,
    title: 'The Matrix',
    year: 1999,
    tmdbId: 603,
    imdbId: 'tt0133093',
    hasFile: true,
    genres: ['Action', 'Science Fiction'],
    keywords: ['simulated reality', 'artificial intelligence (a.i.)', 'hacker'],
    ratings: { rottenTomatoes: { value: 83 }, imdb: { value: 8.7 } },
    collection: { title: 'The Matrix Collection', tmdbId: 2344 },
  },
  {
    id: 2,
    title: 'Heat',
    year: 1995,
    tmdbId: 949,
    imdbId: 'tt0113277',
    hasFile: true,
    genres: ['Crime', 'Drama', 'Action'],
    keywords: ['heist', 'bank robbery'],
    ratings: { rottenTomatoes: { value: 88 } },
    // Requested in Seerr (so added to Radarr) weeks before its file arrived.
    added: '2026-03-01T10:00:05Z',
    movieFile: { dateAdded: '2026-04-20T08:00:00Z' },
  },
  { id: 3, title: 'Wanted, not downloaded', tmdbId: 1, hasFile: false, genres: ['Action'] },
  // Only matchable by IMDb id (legacy Plex agent).
  { id: 4, title: 'Alien', year: 1979, tmdbId: 348, imdbId: 'tt0078748', hasFile: true, genres: ['Horror'] },
];

// What each Plex user sees in the movie library: same items, different watch state.
// The Matrix carries its slug in the listing; Heat only in its full metadata; Alien
// (legacy agent) has none at all.
const memberMatrix = { viewCount: 1, lastViewedAt: 1_700_000_000 };
const plexItems = (token: string | undefined) => [
  {
    ratingKey: '101',
    title: 'The Matrix',
    slug: 'the-matrix',
    ...memberMatrix,
    ...(token !== MEMBER_TOKEN && { viewCount: 0 }),
    Guid: [{ id: 'imdb://tt0133093' }, { id: 'tmdb://603' }],
  },
  { ratingKey: '102', title: 'Heat', viewCount: token === OWNER_TOKEN ? 3 : 0, Guid: [{ id: 'tmdb://949' }] },
  { ratingKey: '103', title: 'Alien', guid: 'com.plexapp.agents.imdb://tt0078748?lang=en' },
];
const plexMetadata: Record<string, object> = {
  '102': { ratingKey: '102', title: 'Heat', slug: 'heat', Guid: [{ id: 'tmdb://949' }] },
  '103': { ratingKey: '103', title: 'Alien', guid: 'com.plexapp.agents.imdb://tt0078748?lang=en' },
};
const metadataLookups: string[] = [];
let libraryFetches = 0;

const SEERR_KEY = 'seerr-key';
const OWNER_PLEX_ID = 5001;
const MEMBER_PLEX_ID = 5002;
const seerrUsers: SeerrUser[] = [
  { id: 1, plexId: OWNER_PLEX_ID, displayName: 'owner' },
  { id: 2, plexId: MEMBER_PLEX_ID, displayName: 'member' },
  { id: 3, plexId: null, displayName: 'local' },
];
// Like older Seerr versions, the fake ignores mediaType=movie: the TV requests fill the first
// page, so the real ones are only found by paging.
const seerrRequests: SeerrRequest[] = [
  ...Array.from({ length: 150 }, (_, i): SeerrRequest => ({
    id: 100 + i,
    status: 5,
    type: 'tv',
    media: { tmdbId: 10_000 + i, mediaType: 'tv' },
    requestedBy: { id: 3 },
  })),
  { id: 1, status: 5, type: 'movie', createdAt: '2026-03-01T10:00:00Z', media: { tmdbId: 949 }, requestedBy: { id: 1 } },
  { id: 2, status: 2, type: 'movie', media: { tmdbId: 603 }, requestedBy: { id: 2, plexId: MEMBER_PLEX_ID } },
  { id: 3, status: 3, type: 'movie', media: { tmdbId: 348 }, requestedBy: { id: 1 } }, // declined
  { id: 4, status: 5, type: 'tv', media: { tmdbId: 348, mediaType: 'tv' }, requestedBy: { id: 2 } }, // a show, same TMDB id as Alien
  { id: 5, status: 1, type: 'movie', media: { tmdbId: 1 }, requestedBy: { id: 1 } }, // not downloaded yet
  { id: 6, status: 5, type: 'movie', media: { tmdbId: 949 }, requestedBy: { id: 3 } }, // no Plex account
];

describe('library sync against fake Radarr and Plex servers', () => {
  let server: Server;
  let base: string;
  let store: Store;
  let closeStore: () => void;
  /** What Radarr lists; a test may change it. */
  let inRadarr = radarrMovies;
  const plexHosts = { ...PLEX_HOSTS };

  beforeAll(async () => {
    server = createServer((req, res) => {
      const url = new URL(req.url!, 'http://x');
      const json = (status: number, body: unknown) => {
        res.writeHead(status, { 'content-type': 'application/json' });
        res.end(JSON.stringify(body));
      };
      if (url.pathname === '/api/v3/movie') {
        return req.headers['x-api-key'] === RADARR_KEY ? json(200, inRadarr) : json(401, { error: 'nope' });
      }
      if (url.pathname === '/api/v3/collection') {
        return json(200, [
          {
            tmdbId: 2344,
            title: 'The Matrix Collection',
            movies: [
              { tmdbId: 604, title: 'The Matrix Reloaded', year: 2003 },
              { tmdbId: 603, title: 'The Matrix', year: 1999 },
              { tmdbId: 605, title: 'The Matrix Revolutions', year: 2003 },
            ],
          },
        ]);
      }
      if (url.pathname === '/library/sections/1/all') {
        const token = req.headers['x-plex-token'] as string | undefined;
        if (token !== OWNER_TOKEN && token !== MEMBER_TOKEN) return json(401, {});
        libraryFetches++;
        return json(200, { MediaContainer: { Metadata: plexItems(token) } });
      }
      // A library the owner keeps to themselves: Plex refuses it to the others at home.
      if (url.pathname === '/library/sections/2/all') {
        const token = req.headers['x-plex-token'] as string | undefined;
        if (token === OWNER_TOKEN) return json(200, { MediaContainer: { Metadata: [] } });
        return json(token === MEMBER_TOKEN ? 403 : 401, {});
      }
      if (url.pathname.startsWith('/api/v1/')) {
        if (req.headers['x-api-key'] !== SEERR_KEY) return json(401, { message: 'Unauthorized' });
        const page = (all: unknown[]) => {
          const skip = Number(url.searchParams.get('skip') ?? 0);
          const take = Number(url.searchParams.get('take') ?? 10);
          return json(200, { pageInfo: { results: all.length }, results: all.slice(skip, skip + take) });
        };
        if (url.pathname === '/api/v1/auth/me') return json(200, seerrUsers[0]);
        if (url.pathname === '/api/v1/user') return page(seerrUsers);
        if (url.pathname === '/api/v1/request') return page(seerrRequests);
      }
      const item = /^\/library\/metadata\/(\d+)$/.exec(url.pathname);
      if (item && plexMetadata[item[1]!] && req.headers['x-plex-token'] === OWNER_TOKEN) {
        metadataLookups.push(item[1]!);
        return json(200, { MediaContainer: { Metadata: [plexMetadata[item[1]!]] } });
      }
      json(404, {});
    });
    base = await listen(server);
    // A sync also reads Plex Home's users and each Watchlist: here, never from the real plex.tv, whose speed would decide
    // whether the tests finish in time. This server has neither, as plex.tv refuses the tests' made-up tokens.
    Object.assign(PLEX_HOSTS, { tv: base, discover: base });
  });

  afterAll(() => {
    Object.assign(PLEX_HOSTS, plexHosts);
    server.close();
  });

  // Each test starts from a store set up with Radarr and Plex but never synced, so it runs the same on its own.
  beforeEach(() => {
    ({ store, close: closeStore } = tempStore('sync', { demo: false }));
    store.set('radarr', { url: base, apiKey: RADARR_KEY });
    store.update('plex', { adminToken: OWNER_TOKEN, machineId: 'machine', serverUrl: base, sectionIds: ['1'] });
    store.set('setupComplete', true);
    metadataLookups.length = 0;
    inRadarr = radarrMovies;
    Object.assign(memberMatrix, { viewCount: 1, lastViewedAt: 1_700_000_000 });
  });

  afterEach(() => closeStore());

  const sync = () => new LibrarySync(store, silentLog).run();


  it('keeps downloaded movies, tags them and links them to Plex', async () => {
    await sync();
    const movies = store.movies();
    expect(movies.map((m) => m.title)).toEqual(['Alien', 'Heat', 'The Matrix']);
    expect(movies.map((m) => m.plexRatingKey)).toEqual(['103', '102', '101']);
    expect(store.movie(2)!.themes).toHaveProperty('heist');
    expect(store.movie(1)!.ratings.rt).toBe(83);
    expect(store.get('sync')).toMatchObject({ movies: 3, matched: 3, error: null });
    expect(movies.map((m) => m.plexSlug)).toEqual([null, null, 'the-matrix']);
    expect(store.movie(1)!.saga).toEqual({ id: 2344, title: 'The Matrix', part: 1, parts: 3 });
    expect(store.movie(2)!.saga).toBeNull();
    expect(store.movie(2)!.arrivedAt).toBe('2026-04-20T08:00:00.000Z');
    expect(store.movie(1)!.arrivedAt).toBeNull();
  });

  it('looks up missing watch.plex.tv slugs once, and links phones to them', async () => {
    await sync();
    await ensurePlexIds(store, store.movies());
    await ensurePlexIds(store, store.movies());
    expect(metadataLookups.sort()).toEqual(['102', '103']);
    expect(store.movie(2)!.plexSlug).toBe('heat');
    expect(store.movie(4)!.plexSlug).toBe(''); // legacy agent: Plex has none

    expect(toDTO(store, store.movie(2)!).watchAppUrl).toBe('https://watch.plex.tv/movie/heat');
    expect(toDTO(store, store.movie(4)!).watchAppUrl).toMatch(/^plex:\/\/preplay\//);
    expect(toDTO(store, store.movie(4)!).watchUrl).toContain('app.plex.tv/desktop/#!/server/machine/details');
  });

  // "Something like…" and the season's shortcut keep what they work out per movie object and per library array
  // (WeakMaps in shared), trusting that a movie's tags and keywords never change in place.
  it('hands out new movie objects after a sync or a retag, so caches kept per movie start afresh', async () => {
    await sync();
    const first = store.movies();
    store.updateTags([{ id: 1, themes: { kept: 4 }, moods: {} }]);
    const retagged = store.movies();
    expect(retagged).not.toBe(first);
    expect(retagged.find((m) => m.id === 1)).not.toBe(first.find((m) => m.id === 1));
    await sync();
    const synced = store.movies();
    expect(synced).not.toBe(retagged);
    expect(synced.find((m) => m.id === 1)).not.toBe(retagged.find((m) => m.id === 1));
  });

  it('keeps looked-up slugs when the library syncs again', async () => {
    await sync();
    await ensurePlexIds(store, store.movies());
    await sync();
    expect(store.movie(2)!.plexSlug).toBe('heat');
    expect(store.movie(1)!.plexSlug).toBe('the-matrix');
  });

  it("keeps the tags of movies that didn't change, and tags again the one that did", async () => {
    // Tags only a change to a movie's genres, keywords, plot or runtime should redo.
    await sync();
    store.updateTags([1, 2].map((id) => ({ id, themes: { kept: 4 }, moods: {} })));
    const heat = radarrMovies[1]!;
    const keywords = heat.keywords;
    heat.keywords = [...keywords!, 'los angeles'];
    try {
      await sync();
      expect(store.movie(1)!.themes).toEqual({ kept: 4 });
      expect(store.movie(2)!.themes).toHaveProperty('heist');
    } finally {
      heat.keywords = keywords;
    }
  });

  it('lets go of the movies that left, however soon after the last sync', async () => {
    await sync();
    const [matrix] = store.movies();
    const at = Date.now();
    store.replaceMovies(store.movies(), at);
    store.replaceMovies([matrix!], at);
    expect(store.movies().map((m) => m.id)).toEqual([matrix!.id]);
  });

  it('keeps the first arrival when an upgrade replaces the file', async () => {
    await sync();
    const [matrix, heat] = radarrMovies;
    heat!.movieFile = { dateAdded: '2026-06-01T08:00:00Z' }; // a better copy
    matrix!.movieFile = { dateAdded: '2026-05-05T00:00:00Z' }; // a date Radarr didn't send before
    try {
      await sync();
      expect(store.movie(2)!.arrivedAt).toBe('2026-04-20T08:00:00.000Z');
      expect(store.movie(1)!.arrivedAt).toBe('2026-05-05T00:00:00.000Z');
    } finally {
      heat!.movieFile = { dateAdded: '2026-04-20T08:00:00Z' };
      delete matrix!.movieFile;
    }
  });

  it('reads each profile’s own watch history', async () => {
    await sync();
    const owner = store.profileRow(store.createLocalProfile('Owner', { admin: true }))!;
    const member = store.profileRow(store.createLocalProfile('Member'))!;
    store.setProfileTokens(owner.id, OWNER_TOKEN, OWNER_TOKEN);
    store.setProfileTokens(member.id, MEMBER_TOKEN, MEMBER_TOKEN);

    await syncServerState(store, store.profileRow(owner.id)!, silentLog);
    await syncServerState(store, store.profileRow(member.id)!, silentLog);

    expect([...store.watchedIds(owner.id)]).toEqual([2]);
    expect([...store.watchedIds(member.id)]).toEqual([1]);
  });

  it('keeps a diary from each read, without a movie marked unwatched again', async () => {
    await sync();
    const id = store.createLocalProfile('Member');
    store.setProfileTokens(id, MEMBER_TOKEN, MEMBER_TOKEN);
    const lately = Math.floor(Date.now() / 1000) - 3600;
    const diary = async () => {
      await syncServerState(store, store.profileRow(id)!, silentLog, { force: true });
      return store.diary(id).map((e) => [e.movie.title, e.at / 1000]);
    };
    expect(await diary()).toEqual([['The Matrix', 1_700_000_000]]);
    memberMatrix.lastViewedAt = lately;
    expect(await diary()).toEqual([['The Matrix', 1_700_000_000], ['The Matrix', lately]]);
    memberMatrix.viewCount = 0;
    expect(await diary()).toEqual([['The Matrix', 1_700_000_000]]);
  });

  it('writes down a movie started without a media server before it leaves the library', async () => {
    store.update('plex', { adminToken: null, serverUrl: null });
    await sync();
    const id = store.createLocalProfile('Alex');
    store.addFeedback(id, 2, 'accepted', Date.now() - 24 * 60 * 60 * 1000);
    inRadarr = radarrMovies.filter((m) => m.title !== 'Heat');
    await sync();
    expect(store.movie(2)).toBeUndefined();
    expect(store.diary(id).map((e) => e.movie.title)).toEqual(['Heat']);
  });

  it('reads a member’s history from the libraries shared with them', async () => {
    await sync();
    const member = store.profileRow(store.createLocalProfile('Not shared'))!;
    store.setProfileTokens(member.id, MEMBER_TOKEN, MEMBER_TOKEN);
    store.update('plex', { sectionIds: ['1', '2'] });
    await syncServerState(store, store.profileRow(member.id)!, silentLog);
    expect([...store.watchedIds(member.id)]).toEqual([1]);
    // The owner sees every library, so a refusal there is a real failure.
    await sync();
    expect(store.get('sync').error).toBeNull();
  });

  it('shares one Plex fetch between overlapping syncs, then waits until the history is stale', async () => {
    await sync();
    const id = store.createLocalProfile('Overlap');
    store.setProfileTokens(id, MEMBER_TOKEN, MEMBER_TOKEN);
    const row = store.profileRow(id)!;
    const before = libraryFetches;

    await Promise.all([syncServerState(store, row, silentLog), syncServerState(store, row, silentLog)]);
    expect(libraryFetches - before).toBe(1);
    expect([...store.watchedIds(id)]).toEqual([1]);

    await syncServerState(store, store.profileRow(id)!, silentLog);
    expect(libraryFetches - before).toBe(1);
  });

  it('fills settings added by newer versions into settings saved by older ones', () => {
    // As saved by 0.2.x, before syncToPlex (now syncToServer) existed.
    store.set('app', { includeWatched: true, syncIntervalHours: 3 } as never);
    expect(store.get('app')).toEqual({ ...DEFAULTS.app(), includeWatched: true, syncIntervalHours: 3 });
  });

  const plexProfile = (plexUserId: number, name: string) =>
    store.upsertPlexProfile({
      plexUserId,
      name,
      avatarUrl: null,
      isAdmin: plexUserId === OWNER_PLEX_ID,
      restrictionProfile: null,
      pinProtected: false,
    });

  it('reads Seerr requests and pairs them with Plex profiles and library movies', async () => {
    const owner = plexProfile(OWNER_PLEX_ID, 'Plex owner');
    const member = plexProfile(MEMBER_PLEX_ID, 'Plex member');
    store.set('seerr', { url: base, apiKey: SEERR_KEY });
    await sync();

    // Heat; not the declined Alien, nor the movie that isn't downloaded yet.
    expect([...store.requestedIds(owner)]).toEqual([2]);
    // The Matrix; not the show that shares Alien's TMDB id.
    expect([...store.requestedIds(member)]).toEqual([1]);
    expect(store.get('seerrSync')).toMatchObject({ requests: 2, profiles: 2, error: null });
  });

  it('keeps the last requests when Seerr fails, without failing the library sync', async () => {
    const owner = plexProfile(OWNER_PLEX_ID, 'Plex owner');
    store.set('seerr', { url: base, apiKey: SEERR_KEY });
    await sync();
    store.set('seerr', { url: base, apiKey: 'wrong' });
    await sync();
    expect(store.get('seerrSync').error).toMatch(/Seerr: unauthorized/);
    expect(store.get('sync').error).toBeNull();
    expect([...store.requestedIds(owner)]).toEqual([2]);
  });

  it('drops the answer of a Seerr that was disconnected while it was being read', async () => {
    const owner = plexProfile(OWNER_PLEX_ID, 'Plex owner');
    await sync();
    for (const apiKey of [SEERR_KEY, 'wrong']) {
      store.set('seerr', { url: base, apiKey });
      const reading = syncRequests(store, silentLog);
      store.set('seerr', null);
      await reading;
      expect(store.requestedIds(owner).size).toBe(0);
      expect(store.get('seerrSync')).toMatchObject({ at: null, error: null });
    }
  });

  it('records a failed sync without losing the library', async () => {
    await sync();
    store.set('radarr', { url: base, apiKey: 'wrong' });
    await expect(sync()).rejects.toThrow(/unauthorized/);
    expect(store.get('sync').error).toMatch(/Radarr: unauthorized/);
    expect(store.movies()).toHaveLength(3);
  });

  it('keeps the library, and says so, when Radarr lists no downloaded movies', async () => {
    await sync();
    for (const answer of [[], [{ ...radarrMovies[0]!, hasFile: false }]]) {
      inRadarr = answer;
      await expect(sync()).rejects.toThrow(/no downloaded movies/);
      expect(store.get('sync')).toMatchObject({ movies: 3, error: expect.stringMatching(/no downloaded movies/) });
      expect(store.movies()).toHaveLength(3);
    }
  });

  describe('when Radarr is rebuilt, and gives its movies other ids', () => {
    /** The Matrix 1 → 4, Heat 2 → 1, Alien 4 → 2, with every file imported again. */
    const rebuilt = ([[4, 0], [1, 1], [3, 2], [2, 3]] as const).map(([id, i]) => ({
      ...radarrMovies[i]!,
      id,
      movieFile: radarrMovies[i]!.hasFile ? { dateAdded: '2026-10-01T08:00:00Z' } : undefined,
    }));
    const marks = (profileId: number) => store.feedback(profileId).map((f) => [f.movieId, f.kind]);

    it('takes every mark, watch, watchlist, request and evening together along to the same movie', async () => {
      await sync();
      const id = plexProfile(OWNER_PLEX_ID, 'Alex');
      store.addFeedback(id, 1, 'later', 1000);
      const never = store.addFeedback(id, 2, 'never', 2000);
      store.replaceWatched(id, [{ movieId: 1, viewedAt: 5 }, { movieId: 4, viewedAt: 6 }], 1);
      store.replaceWatchlist(id, [2, 1], 100);
      store.replaceWatchlist(id, [2, 1, 4], 200);
      store.replaceRequests([{ profileId: id, movieId: 2, requestedAt: 7 }]);
      store.recordTogether(4, [id, 99], 8, 0);

      inRadarr = rebuilt;
      await sync();
      expect(marks(id)).toEqual([[4, 'later'], [1, 'never']]);
      expect(store.feedbackEntryOf([id], never)).toMatchObject({ movieId: 1 }); // for Undo
      expect(store.watchHistory(id)).toEqual([{ movieId: 2, viewedAt: 6 }, { movieId: 4, viewedAt: 5 }]);
      expect(store.watchlistEntries(id)).toEqual([
        { movieId: 2, addedAt: 200 },
        { movieId: 1, addedAt: 100 },
        { movieId: 4, addedAt: 100 },
      ]);
      expect([...store.requestedIds(id)]).toEqual([1]);
      expect(store.pendingTogether()).toMatchObject([{ movieId: 2, profileIds: [id, 99] }]);
    });

    it("keeps when each movie arrived and its Plex page's name", async () => {
      await sync();
      await ensurePlexIds(store, store.movies());
      inRadarr = rebuilt;
      await sync();
      const heat = store.movies().find((m) => m.title === 'Heat')!;
      expect(heat).toMatchObject({ id: 1, plexSlug: 'heat', arrivedAt: '2026-04-20T08:00:00.000Z' });
      const alien = store.movies().find((m) => m.title === 'Alien')!;
      expect(alien).toMatchObject({ id: 2, plexSlug: '' });
    });

    it('sets the marks of a movie that left aside until it returns, under whatever id', async () => {
      await sync();
      const id = plexProfile(OWNER_PLEX_ID, 'Alex');
      store.addFeedback(id, 2, 'never', 1000);
      inRadarr = radarrMovies.filter((m) => m.id !== 2);
      await sync();
      // Heat's old id is now another movie's, which nobody marked.
      inRadarr = [...inRadarr, { id: 2, title: 'Speed', tmdbId: 1637, hasFile: true, genres: ['Action'] }];
      await sync();
      expect(marks(id).filter(([movieId]) => store.movie(movieId as number))).toEqual([]);

      inRadarr = [...inRadarr, { ...radarrMovies[1]!, id: 90 }];
      await sync();
      expect(marks(id)).toEqual([[90, 'never']]);
    });

    it("finds the movie of marks from before Curatorr kept its TMDB id, and drops those it can't place", async () => {
      await sync();
      const id = plexProfile(OWNER_PLEX_ID, 'Alex');
      // Two movies that had left before the update: 3 is still in Radarr, without a file, and 50 is gone from it.
      for (const movieId of [3, 50]) store.addFeedback(id, movieId, 'never', movieId);
      store.db.exec('UPDATE feedback SET tmdb_id = NULL');
      await sync();
      expect(marks(id)).toHaveLength(2);

      inRadarr = [...rebuilt.filter((m) => m.id !== 3), { ...radarrMovies[2]!, id: 50, hasFile: true }];
      await sync();
      expect(marks(id)).toEqual([[50, 'never']]);
      expect(store.feedback(id)[0]!.createdAt).toBe(3);
    });
  });
});

describe('tagging a movie from Radarr', () => {
  const heat = radarrMovies[1]!;
  const stored = { ...fromRadarr(heat), themes: { kept: 4 }, moods: { kept: 2 } };

  it('reuses its stored tags while its genres, keywords, plot and runtime are as stored', () => {
    expect(fromRadarr(heat, stored)).toMatchObject({ themes: { kept: 4 }, moods: { kept: 2 } });
    // Radarr's capitals don't matter: keywords are kept in lowercase.
    expect(fromRadarr({ ...heat, keywords: ['Heist', 'Bank Robbery'] }, stored).themes).toEqual({ kept: 4 });
  });

  it('tags it again once any of them changed', () => {
    const changes: Partial<RadarrMovie>[] = [
      { genres: ['Crime', 'Drama'] },
      { keywords: ['heist', 'bank robbery', 'los angeles'] },
      { overview: 'A crew plans one last job.' },
      { runtime: 170 },
    ];
    for (const change of changes) expect(fromRadarr({ ...heat, ...change }, stored).themes).toHaveProperty('heist');
  });
});

describe('re-tagging the stored library', () => {
  it('applies the current vocabulary at startup, without waiting for a sync', () => {
    using temp = tempStore('retag', { demo: false });
    const { store } = temp;
    // Heat, as tagged by a vocabulary that matched "cat" inside "cat and mouse".
    store.replaceMovies([{ ...fromRadarr(radarrMovies[1]!), themes: { animals: 2, heist: 4 } }], Date.now());

    const library = new LibrarySync(store, silentLog);
    expect(library.retag()).toBe(1);
    expect(store.movie(2)!.themes).toEqual({ heist: 4 });
    expect(library.retag()).toBe(0);
  });
});

describe('a database from an older version', () => {
  it('gains arrival dates and reads the library again on the next start', () => {
    using folder = tempDir('migrate');
    // As version 5 left it: no arrival dates, and a recent sync that wouldn't be repeated for hours.
    oldDatabase(folder.dir, 5, (old) => new Store(old).set('sync', { at: Date.now(), movies: 1, matched: 0, error: null }));

    using db = openDb(folder.dir);
    const store = new Store(db);
    expect(store.get('sync').at).toBeNull();
    store.replaceMovies([fromRadarr({ ...radarrMovies[1]!, movieFile: { dateAdded: '2026-04-20T08:00:00Z' } })], Date.now());
    expect(store.movie(2)!.arrivedAt).toBe('2026-04-20T08:00:00.000Z');
  });

  it("keeps the owner's settings that were named after Plex, under names that cover any media server", () => {
    using folder = tempDir('migrate');
    // As version 6 saved them, with syncing to Plex turned off.
    oldDatabase(folder.dir, 6, (old) => {
      const save = old.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)');
      save.run('app', JSON.stringify({ includeWatched: false, syncIntervalHours: 6, syncToPlex: false, boostRequests: true }));
      save.run('sync', JSON.stringify({ at: 1, movies: 20, matchedInPlex: 12, error: null }));
    });

    using db = openDb(folder.dir);
    const store = new Store(db);
    expect(store.get('app')).toEqual({ ...DEFAULTS.app(), syncToServer: false });
    expect(store.get('sync')).toEqual({ at: 1, movies: 20, matched: 12, error: null });
    // And it has room for Jellyfin.
    store.replaceMovies([{ ...fromRadarr(radarrMovies[1]!), jellyfinId: 'item-2' }], Date.now());
    expect(store.movie(2)!.jellyfinId).toBe('item-2');
  });
});

describe("the scheduler's check", () => {
  const MINUTE = 60_000;
  const cleanups: (() => void)[] = [];
  afterAll(() => cleanups.splice(0).forEach((cleanup) => cleanup()));

  /** Just synced, with The Matrix on Plex and Heat, whose file arrived `ago` ms before, there or not. */
  function justSynced({ ago, heatOnPlex, matrixOnPlex = true }: { ago: number; heatOnPlex: boolean; matrixOnPlex?: boolean }) {
    const { store, close } = tempStore('due', { demo: false });
    cleanups.push(close);
    store.update('plex', { adminToken: OWNER_TOKEN, machineId: 'machine', serverUrl: 'http://127.0.0.1:9', sectionIds: ['1'] });
    store.set('setupComplete', true);
    const now = Date.now();
    const onPlex = (yes: boolean, key: string) => (yes ? { plexRatingKey: key, plexGuid: `guid-${key}` } : {});
    store.replaceMovies(
      [
        { ...fromRadarr(radarrMovies[0]!), ...onPlex(matrixOnPlex, '101') },
        { ...fromRadarr(radarrMovies[1]!), arrivedAt: new Date(now - ago).toISOString(), ...onPlex(heatOnPlex, '102') },
      ],
      now,
    );
    store.set('sync', { at: now, movies: 2, matched: 1, error: null });
    return { library: new LibrarySync(store, silentLog), store, now };
  }

  it('syncs again while a movie that just arrived is missing from Plex', () => {
    const { library, now } = justSynced({ ago: 10 * MINUTE, heatOnPlex: false });
    expect(library.syncDue(now)).toBe(true);
  });

  it('waits for the interval once Plex has the new movie', () => {
    const { library, now } = justSynced({ ago: 10 * MINUTE, heatOnPlex: true });
    expect(library.syncDue(now)).toBe(false);
  });

  it('stops waiting for Plex an hour after the movie arrived', () => {
    const { library, now } = justSynced({ ago: 61 * MINUTE, heatOnPlex: false });
    expect(library.syncDue(now)).toBe(false);
  });

  it("doesn't wait for Plex when no movie is found there at all", () => {
    const { library, now } = justSynced({ ago: 10 * MINUTE, heatOnPlex: false, matrixOnPlex: false });
    expect(library.syncDue(now)).toBe(false);
  });

  it('syncs once the interval has passed', () => {
    const { library, store, now } = justSynced({ ago: 10 * MINUTE, heatOnPlex: true });
    store.update('sync', { at: now - 6 * 60 * MINUTE });
    expect(library.syncDue(now)).toBe(true);
  });

  it('syncs again when the last sync is dated in the future, by a clock that was wrong', () => {
    const { library, store, now } = justSynced({ ago: 10 * MINUTE, heatOnPlex: true });
    store.update('sync', { at: now + 24 * 60 * MINUTE });
    expect(library.syncDue(now)).toBe(true);
  });

  it('tries a failed sync again after ten minutes, then waits longer each time', async () => {
    const { library, store } = justSynced({ ago: 10 * MINUTE, heatOnPlex: true });
    // Nothing answers there, whichever way the sync was asked for.
    store.set('radarr', { url: 'http://127.0.0.1:9', apiKey: 'k' });
    for (const wait of [10, 20, 40]) {
      await library.run().catch(() => {});
      expect(library.syncDue(Date.now() + (wait - 1) * MINUTE)).toBe(false);
      expect(library.syncDue(Date.now() + wait * MINUTE)).toBe(true);
    }
    // Never longer than between two ordinary syncs.
    for (let i = 0; i < 5; i++) await library.run().catch(() => {});
    expect(library.syncDue(Date.now() + 6 * 60 * MINUTE)).toBe(true);
  });

  it('tries a sync that failed before a restart again at once', () => {
    const { library, store, now } = justSynced({ ago: 10 * MINUTE, heatOnPlex: true });
    store.update('sync', { error: 'Radarr: HTTP 502' });
    expect(library.syncDue(now)).toBe(true);
  });
});

describe('sync requests while a sync is under way', () => {
  let radarr: Server;
  let base: string;
  /** The Radarr addresses whose movies were read, in order; the old one answers slowly. */
  const reads: string[] = [];

  beforeAll(async () => {
    radarr = createServer(async (req, res) => {
      const [prefix, rest] = req.url!.split('/api/v3/');
      if (rest === 'movie') {
        reads.push(prefix!);
        if (prefix === '/old') await new Promise((resolve) => setTimeout(resolve, 200));
      }
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end('[]');
    });
    base = await listen(radarr);
  });

  afterAll(() => {
    radarr.close();
  });

  function slowSync() {
    reads.length = 0;
    const { store, close } = tempStore('sync', { demo: false });
    store.set('radarr', { url: `${base}/old`, apiKey: 'k' });
    store.set('setupComplete', true);
    const library = new LibrarySync(store, silentLog);
    const first = library.run();
    const done = async () => {
      await vi.waitFor(() => expect(library.syncing).toBe(false));
      library.stop();
      close();
    };
    return { store, library, first, done };
  }

  it('syncs again afterwards, so a new Radarr address is read straight away', async () => {
    const { store, library, first, done } = slowSync();
    store.set('radarr', { url: `${base}/new`, apiKey: 'k' }); // what saving it in Settings does
    library.trigger();
    await first;
    await vi.waitFor(() => expect(reads).toEqual(['/old', '/new']));
    await done();
  });

  it("doesn't queue another sync from the scheduler's check", async () => {
    const { library, first, done } = slowSync();
    library.schedule(); // checks at once: no sync yet, so one is due
    await first;
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(reads).toEqual(['/old']);
    await done();
  });
});
