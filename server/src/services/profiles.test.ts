import { createServer, type Server } from 'node:http';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { buildApp } from '../app.ts';
import { PLEX_HOSTS } from '../integrations/plex.ts';
import type { RadarrMovie } from '../integrations/radarr.ts';
import { togetherUntil } from '../session.ts';
import type { Store } from '../store.ts';
import { syncServerState } from './mediaServer.ts';
import { importHomeUsers } from './profiles.ts';
import { adminCookie, cookiesOf, listen, silentLog, storedMovieMaker, tempApp } from '../testing.ts';

const OWNER = 5001;
const MEMBER = 5002;
const KID = 5003;
type App = Awaited<ReturnType<typeof buildApp>>['app'];

describe('Plex Home profiles', () => {
  let server: Server;
  let base: string;
  const original = { ...PLEX_HOSTS };
  /** What plex.tv answers for the Home user list. */
  let homeUsersStatus = 200;
  /** Who has left Plex Home, and an answer that isn't a list of users at all. */
  let leftHome: number[] = [];
  let homeUsersBody: object | null = null;
  /** What plex.tv answers when asked to switch users, when it isn't answering normally. */
  let switchStatus = 200;
  /** Plex Home PINs, by user id; the Member's profile is protected. */
  let pins: Record<number, string> = {};
  /** User switches asked of plex.tv, each one checking a PIN when the user has one. */
  let switches = 0;
  /** Server tokens the Plex server no longer accepts. */
  const revoked = new Set<string>();
  /** Tokens plex.tv no longer accepts, as after "Sign out of all devices", and what it hands out for a new sign-in. */
  const expired = new Set<string>();
  /** Goes into the server tokens plex.tv hands out: another one after the server was claimed again, say. */
  let serverTokens = 'server';
  /** What Plex Home says about the Kid; changed in Plex after setup by some tests. */
  let kidInPlex: Record<string, unknown> = {};
  /** The movies in Radarr and in the Plex library, and the Plex guid ids on everyone's Watchlist. None by default. */
  let inRadarr: RadarrMovie[] = [];
  let inPlex: object[] = [];
  let onWatchlist: string[] = [];
  /** What one user's listing shows instead of all of `inPlex`: Plex leaves out what they may not open. */
  let sees: Record<number, object[]> = {};
  /** What each listing asked for, and what it waits for while Plex is slow. */
  const listings: URLSearchParams[] = [];
  let slowPlex: Promise<void> | undefined;
  const cleanups: (() => Promise<void>)[] = [];

  beforeAll(async () => {
    server = createServer(async (req, res) => {
      const url = new URL(req.url!, 'http://x');
      const json = (status: number, body: unknown) => {
        res.writeHead(status, { 'content-type': 'application/json' });
        res.end(JSON.stringify(body));
      };
      // plex.tv
      if (url.pathname.startsWith('/api/') && expired.has(String(req.headers['x-plex-token']))) return json(401, {});
      if (url.pathname === '/api/v2/user') return json(200, { id: OWNER, title: 'Owner' });
      if (url.pathname === '/api/v2/pins') return json(201, { id: 1, code: 'CODE' });
      if (url.pathname === '/api/v2/pins/1') return json(200, { id: 1, authToken: 'new-owner-token' });
      if (url.pathname === '/api/home/users') {
        if (homeUsersStatus !== 200) return json(homeUsersStatus, {});
        if (homeUsersBody) return json(200, homeUsersBody);
        const users = [
          { id: OWNER, title: 'Owner', admin: true, protected: Boolean(pins[OWNER]) },
          { id: MEMBER, title: 'Member', protected: true },
          { id: KID, title: 'Kid', ...kidInPlex },
        ];
        return json(200, { users: users.filter((u) => !leftHome.includes(u.id)) });
      }
      if (url.pathname === '/api/v2/resources') {
        const token = req.headers['x-plex-token'];
        return json(200, [{ provides: 'server', clientIdentifier: 'machine', owned: true, accessToken: `${token}-${serverTokens}` }]);
      }
      const switched = /^\/api\/home\/users\/(\d+)\/switch$/.exec(url.pathname);
      if (switched) {
        switches++;
        if (switchStatus !== 200) return json(switchStatus, {});
        const pin = pins[Number(switched[1])];
        if (pin && url.searchParams.get('pin') !== pin) return json(401, {});
        return json(200, { authToken: `user-${switched[1]}` });
      }
      // Plex Discover and the Plex Media Server, read when a profile is picked.
      if (url.pathname === '/library/sections/watchlist/all') {
        const Metadata = onWatchlist.map((id) => ({ guid: `plex://movie/${id}` }));
        return json(200, { MediaContainer: { totalSize: Metadata.length, size: Metadata.length, Metadata } });
      }
      // Radarr, for a library sync.
      if (url.pathname === '/api/v3/movie') return json(200, inRadarr);
      if (url.pathname === '/api/v3/collection') return json(200, []);
      if (url.pathname === '/library/sections/1/all') {
        listings.push(url.searchParams);
        await slowPlex;
        const token = req.headers['x-plex-token'] as string;
        const userId = Number(/^user-(\d+)-/.exec(token)?.[1]);
        return revoked.has(token) ? json(401, {}) : json(200, { MediaContainer: { Metadata: sees[userId] ?? inPlex } });
      }
      json(404, {});
    });
    base = await listen(server);
    PLEX_HOSTS.tv = base;
    PLEX_HOSTS.discover = base;
  });

  afterEach(async () => {
    homeUsersStatus = 200;
    homeUsersBody = null;
    leftHome = [];
    switchStatus = 200;
    pins = { [MEMBER]: '1234' };
    revoked.clear();
    expired.clear();
    serverTokens = 'server';
    kidInPlex = {};
    inRadarr = [];
    inPlex = [];
    onWatchlist = [];
    sees = {};
    for (const cleanup of cleanups.splice(0)) await cleanup();
  });

  afterAll(() => {
    Object.assign(PLEX_HOSTS, original);
    server.close();
  });

  /** A Curatorr signed in to Plex as the owner, with no profiles yet. */
  async function plexInstance() {
    pins = { [MEMBER]: '1234' };
    const { app, ctx, close } = await tempApp('profiles', { demo: false });
    cleanups.push(close);
    const store = ctx.store;
    store.update('plex', {
      adminToken: 'owner-token',
      ownerId: OWNER,
      ownerName: 'Owner',
      machineId: 'machine',
      serverUrl: base,
      sectionIds: ['1'],
    });
    store.set('radarr', { url: base, apiKey: 'radarr-key' });
    store.set('setupComplete', true);
    return { app, store, library: ctx.library };
  }

  const names = (store: Store) => store.profileRows({ includeHidden: true }).map((p) => p.name);
  const idOf = (store: Store, name: string) =>
    store.profileRows({ includeHidden: true }).find((p) => p.name === name)!.id;
  const select = (app: App, id: number, { pin, cookie = '' }: { pin?: string; cookie?: string } = {}) =>
    app.inject({ method: 'POST', url: `/api/profiles/${id}/select`, headers: { cookie }, payload: pin ? { pin } : {} });
  const signedInAsOwner = (app: App) => adminCookie(app, OWNER);

  it('imports the owner and the Home users, linking the ones without a PIN', async () => {
    const { store } = await plexInstance();
    await importHomeUsers(store, silentLog);
    expect(store.profileRows({ includeHidden: true }).map((p) => [p.name, Boolean(p.server_token)])).toEqual([
      ['Owner', true],
      ['Kid', true],
      ['Member', false],
    ]);
  });

  it("keeps everyone's profiles and marks when a refresh can't read Plex Home", async () => {
    const { store } = await plexInstance();
    await importHomeUsers(store, silentLog);
    const member = idOf(store, 'Member');
    store.addFeedback(member, 1, 'never');

    homeUsersStatus = 503;
    await expect(importHomeUsers(store, silentLog)).rejects.toThrow(/Plex: HTTP 503/);
    expect(names(store)).toEqual(['Owner', 'Kid', 'Member']);
    expect(store.feedback(member)).toHaveLength(1);
  });

  it('sets the profile of someone who left Plex Home aside, and gives it back with its marks', async () => {
    const { app, store } = await plexInstance();
    await importHomeUsers(store, silentLog);
    const kid = idOf(store, 'Kid');
    store.addFeedback(kid, 1, 'never');
    store.setProfileHidden(idOf(store, 'Member'), true);
    const cookie = cookiesOf(await select(app, kid));
    const profile = async () => (await app.inject({ method: 'GET', url: '/api/status', headers: { cookie } })).json().profile;
    expect(await profile()).toMatchObject({ name: 'Kid' });

    leftHome = [KID, MEMBER];
    await importHomeUsers(store, silentLog);
    expect(names(store)).toEqual(['Owner']);
    expect(await profile()).toBeNull();
    expect((await select(app, kid)).statusCode).toBe(404);

    leftHome = [];
    await importHomeUsers(store, silentLog);
    expect(names(store)).toEqual(['Owner', 'Kid', 'Member']);
    expect(store.feedback(kid)).toHaveLength(1);
    expect(await profile()).toMatchObject({ name: 'Kid' });
    expect(store.profileRow(idOf(store, 'Member'))!.hidden).toBe(1); // as before
  });

  it('lets go of a profile 90 days after its user left', async () => {
    const { store } = await plexInstance();
    await importHomeUsers(store, silentLog);
    const kid = idOf(store, 'Kid');
    store.addFeedback(kid, 1, 'never');
    leftHome = [KID];
    const rows = () => (store.db.prepare('SELECT count(*) AS n FROM profiles WHERE plex_user_id = ?').get(KID) as { n: number }).n;
    try {
      vi.useFakeTimers({ toFake: ['Date'], now: Date.now() });
      await importHomeUsers(store, silentLog);
      vi.setSystemTime(Date.now() + 89 * 24 * 60 * 60 * 1000);
      await importHomeUsers(store, silentLog); // still away: this doesn't start the count again
      expect(rows()).toBe(1);
      vi.setSystemTime(Date.now() + 2 * 24 * 60 * 60 * 1000);
      await importHomeUsers(store, silentLog);
      expect(rows()).toBe(0);
      expect(store.feedback(kid)).toEqual([]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("changes nobody's profile when plex.tv answers with something else than its users", async () => {
    const { store } = await plexInstance();
    await importHomeUsers(store, silentLog);
    homeUsersBody = { message: 'Down for maintenance' };
    await expect(importHomeUsers(store, silentLog)).rejects.toThrow(/Plex/);
    expect(names(store)).toEqual(['Owner', 'Kid', 'Member']);
  });

  it("keeps the owner's PIN when plex.tv leaves the owner out", async () => {
    const { store } = await plexInstance();
    pins[OWNER] = '9999';
    await importHomeUsers(store, silentLog);
    homeUsersBody = { users: [] };
    await importHomeUsers(store, silentLog);
    expect(store.profileRow(idOf(store, 'Owner'))!.pin_protected).toBe(1);
  });

  it('still sets up the owner when the first import cannot read Plex Home', async () => {
    const { store } = await plexInstance();
    homeUsersStatus = 503;
    await importHomeUsers(store, silentLog);
    expect(names(store)).toEqual(['Owner']);
  });

  it('gives the owner what was marked before Plex was connected', async () => {
    const { store } = await plexInstance();
    const local = store.createLocalProfile('Me', { admin: true });
    store.addFeedback(local, 1, 'never', 1000);
    store.addFeedback(local, 2, 'accepted', 2000);

    await importHomeUsers(store, silentLog);
    expect(names(store)).toEqual(['Owner', 'Kid', 'Member']);
    expect(store.feedback(idOf(store, 'Owner'))).toEqual([
      { movieId: 1, kind: 'never', createdAt: 1000, serverSynced: false },
      { movieId: 2, kind: 'accepted', createdAt: 2000, serverSynced: false },
    ]);
    // Devices on the old profile ask who's watching.
    expect(store.profileRow(local)).toBeUndefined();
  });

  it('asks to pick a profile again once its Plex sign-in stops working', async () => {
    const { app, store } = await plexInstance();
    await importHomeUsers(store, silentLog);
    const kid = idOf(store, 'Kid');
    const cookie = cookiesOf(await select(app, kid));
    const status = async () => (await app.inject({ method: 'GET', url: '/api/status', headers: { cookie } })).json();
    expect((await status()).profile).toMatchObject({ name: 'Kid' });

    // Plex stops accepting the Kid's token (a new password, say), so the next sync forgets it. (A sync reads nobody
    // before the library has movies.)
    store.replaceMovies([storedMovieMaker()({ plexRatingKey: '1' })], Date.now());
    revoked.add(store.profileRow(kid)!.server_token!);
    expired.add(store.profileRow(kid)!.user_token!);
    await syncServerState(store, store.profileRow(kid)!, silentLog, { force: true });
    expect(store.profileRow(kid)!.server_token).toBeNull();
    expect((await status()).profile).toBeNull();
    const wizard = await app.inject({ method: 'GET', url: '/api/wizard/genre', headers: { cookie } });
    expect(wizard.json()).toMatchObject({ needProfile: true });

    // Picking it again links it anew.
    revoked.clear();
    expired.clear();
    expect((await select(app, kid, { cookie })).statusCode).toBe(200);
    expect(store.profileRow(kid)!.server_token).not.toBeNull();
    expect((await status()).profile).toMatchObject({ name: 'Kid' });
  });

  it("keeps a profile's Plex sign-in while plex.tv still stands by it, whatever the server says", async () => {
    const { store } = await plexInstance();
    await importHomeUsers(store, silentLog);
    store.replaceMovies([storedMovieMaker()({ tmdbId: 603, plexRatingKey: '1' })], Date.now());
    inPlex = [{ ratingKey: '1', title: 'The Matrix', Guid: [{ id: 'tmdb://603' }], viewCount: 1 }];
    const kid = idOf(store, 'Kid');
    const read = () => syncServerState(store, store.profileRow(kid)!, silentLog, { force: true });

    // A server that can't check tokens, as without internet, turns everyone down.
    revoked.add('user-5003-server');
    await read();
    expect(store.profileRow(kid)!.server_token).toBe('user-5003-server');
    expect(store.watchedIds(kid).size).toBe(0);

    // One that was claimed again gives everyone another token.
    serverTokens = 'claimed-again';
    await read();
    expect(store.profileRow(kid)!.server_token).toBe('user-5003-claimed-again');
    expect(store.watchedIds(kid).size).toBe(1);
  });

  describe("once plex.tv no longer accepts the owner's sign-in", () => {
    /** Signed out of all devices in Plex: Curatorr's token is dead, at plex.tv and at the server. */
    async function signedOut() {
      const instance = await plexInstance();
      inRadarr = [{ id: 1, title: 'The Matrix', tmdbId: 603, hasFile: true, genres: ['Action'] }];
      inPlex = [{ ratingKey: '1', title: 'The Matrix', Guid: [{ id: 'tmdb://603' }] }];
      await instance.library.run();
      for (const token of ['owner-token', 'user-5003']) {
        expired.add(token);
        revoked.add(token).add(`${token}-server`);
      }
      return instance;
    }
    /** The owner signs in under Settings. */
    async function signIn(app: App) {
      const started = await app.inject({ method: 'POST', url: '/api/plex/pin', payload: {} });
      const cookie = cookiesOf(started);
      return app.inject({ method: 'POST', url: '/api/plex/pin/1/claim', headers: { cookie }, payload: { purpose: 'login' } });
    }

    it("says so instead of calling the PIN wrong, and doesn't count the try", async () => {
      const { app, store } = await signedOut();
      const member = idOf(store, 'Member');
      for (let i = 0; i < 7; i++) {
        const res = await select(app, member, { pin: '1234' });
        expect(res.statusCode).toBe(502);
        expect(res.json().error).toMatch(/owner's sign-in.*Settings/);
        expect(res.json().needPin).toBeUndefined();
      }
      // The owner's own profile has no PIN, but needs the same sign-in.
      store.setProfileTokens(idOf(store, 'Owner'), null, null);
      expect((await select(app, idOf(store, 'Owner'))).json().error).toMatch(/owner's sign-in.*Settings/);
      expect((await signIn(app)).json()).toMatchObject({ status: 'ok' });
      expect((await select(app, member, { pin: '1234' })).statusCode).toBe(200);
    });

    it('says so in Settings, where signing in repairs everything', async () => {
      const { app, store, library } = await signedOut();
      const owner = idOf(store, 'Owner');
      await expect(library.run()).rejects.toThrow();
      expect(store.get('sync').error).toMatch(/owner's sign-in.*Settings/);

      expect((await signIn(app)).json()).toMatchObject({ status: 'ok' });
      expect(store.get('plex').adminToken).toBe('new-owner-token');
      expect(store.profileRow(owner)).toMatchObject({ user_token: 'new-owner-token', server_token: 'new-owner-token-server' });
      // The sync that failed runs again by itself.
      await vi.waitFor(() => expect(store.get('sync').error).toBeNull());
    });
  });

  it('reads the history and Watchlist of a profile picked before the first library sync, once the library is in', async () => {
    const { app, store, library } = await plexInstance();
    await importHomeUsers(store, silentLog);
    // In Radarr and Plex already, but the first library sync hasn't stored them yet.
    inRadarr = [
      { id: 1, title: 'The Matrix', tmdbId: 603, hasFile: true, genres: ['Action'] },
      { id: 2, title: 'Heat', tmdbId: 949, hasFile: true, genres: ['Crime'] },
    ];
    inPlex = [
      { ratingKey: '101', title: 'The Matrix', guid: 'plex://movie/aaa111', Guid: [{ id: 'tmdb://603' }] },
      { ratingKey: '102', title: 'Heat', guid: 'plex://movie/bbb222', Guid: [{ id: 'tmdb://949' }], viewCount: 1 },
    ];
    onWatchlist = ['aaa111'];
    const owner = idOf(store, 'Owner');
    expect((await select(app, owner)).statusCode).toBe(200);

    await library.run();
    await syncServerState(store, store.profileRow(owner)!, silentLog); // as the app's next status call does
    expect([...store.watchedIds(owner)]).toEqual([2]);
    expect([...store.watchlistIds(owner)]).toEqual([1]);
  });

  describe('what each person may see', () => {
    const film = (id: number, title: string, certification: string) => ({ id, title, tmdbId: 100 + id, certification, hasFile: true, genres: ['Drama'] });
    const onPlex = (m: { id: number; title: string; tmdbId: number }) => ({ ratingKey: String(m.id), title: m.title, Guid: [{ id: `tmdb://${m.tmdbId}` }] });
    // French ratings, which Curatorr's rating table doesn't know: only "U" is on it.
    const [cartoon, comedy, thriller] = [film(1, 'Cartoon', 'U'), film(2, 'Comedy', 'Tous publics'), film(3, 'Thriller', '-16')];
    const movies = [cartoon!, comedy!, thriller!];

    /** Synced with these movies on Plex, where the Kid's account is set up as `kid`. */
    async function synced(kid: Record<string, unknown>) {
      const instance = await plexInstance();
      kidInPlex = kid;
      inRadarr = movies;
      inPlex = movies.map(onPlex);
      await instance.library.run();
      const { app, store } = instance;
      const id = idOf(store, 'Kid');
      const titles = async (cookie: string) => {
        const res = await app.inject({ method: 'GET', url: '/api/recommendations', headers: { cookie } });
        return res.json().picks.map((p: { movie: { title: string } }) => p.movie.title).sort();
      };
      const label = async (name = 'Kid') =>
        (await app.inject({ method: 'GET', url: '/api/profiles' })).json().find((p: { name: string }) => p.name === name).restrictionProfile;
      const readKid = () => syncServerState(store, store.profileRow(id)!, silentLog, { force: true });
      return { ...instance, id, titles, label, readKid };
    }

    it("shows a managed account without limits everything Plex does, and doesn't call it limited", async () => {
      // `restricted` only says the account is managed.
      const { app, store, id, titles, label } = await synced({ restricted: true, restrictionProfile: '' });
      expect(await label()).toBeNull();
      // The strictest guess, until Plex has told what the Kid can open.
      store.db.prepare('UPDATE profiles SET watched_synced_at = NULL, available_at = NULL').run();
      expect(await label()).toBe('little_kid');
      const picked = await select(app, id);
      expect(picked.json().restrictionProfile).toBeNull();
      const cookie = cookiesOf(picked);
      expect(await titles(cookie)).toEqual(['Cartoon', 'Comedy', 'Thriller']);
      expect(await label()).toBeNull();
    });

    it("goes by Plex's own list for someone with limits, whatever the ratings are called", async () => {
      sees = { [KID]: [cartoon!, comedy!].map(onPlex) };
      const { app, id, titles, label } = await synced({ restrictionProfile: 'little_kid' });
      const cookie = cookiesOf(await select(app, id));
      expect(await titles(cookie)).toEqual(['Cartoon', 'Comedy']);
      expect(await label()).toBe('little_kid');
    });

    it("leaves out a library that isn't shared with someone who has no limits", async () => {
      sees = { [KID]: [thriller!].map(onPlex) };
      const { app, id, titles, label } = await synced({});
      expect(await titles(cookiesOf(await select(app, id)))).toEqual(['Thriller']);
      expect(await label()).toBeNull();
    });

    it("keeps to the strictest ratings while Plex's list can't be matched", async () => {
      sees = { [KID]: movies.map((m) => ({ ratingKey: String(m.id), title: m.title })) }; // no ids at all
      const { app, id, titles, label } = await synced({ restricted: true });
      expect(await titles(cookiesOf(await select(app, id)))).toEqual(['Cartoon']);
      expect(await label()).toBe('little_kid');
    });

    it('goes back to the ratings when the limit changes in Plex, until the list is read again', async () => {
      const { app, store, id, titles, readKid } = await synced({});
      const cookie = cookiesOf(await select(app, id));
      expect(await titles(cookie)).toHaveLength(3);
      kidInPlex = { restrictionProfile: 'little_kid' };
      sees = { [KID]: [cartoon!, comedy!].map(onPlex) };
      await importHomeUsers(store, silentLog);
      expect(await titles(cookie)).toEqual(['Cartoon']);
      await readKid();
      expect(await titles(cookie)).toEqual(['Cartoon', 'Comedy']);
    });

    it('signs the device out of settings when it goes to someone with limits, and only then', async () => {
      sees = { [KID]: [cartoon!].map(onPlex) };
      const { app, store, id } = await synced({ restrictionProfile: 'little_kid' });
      const isOwner = async (cookie: string) =>
        (await app.inject({ method: 'GET', url: '/api/settings', headers: { cookie } })).statusCode === 200;
      let tablet = signedInAsOwner(app);
      for (const name of ['Owner', 'Member']) {
        tablet = cookiesOf(await select(app, idOf(store, name), { cookie: tablet, pin: name === 'Member' ? '1234' : undefined }), tablet);
        expect(await isOwner(tablet)).toBe(true);
      }
      const together = (ids: number[]) =>
        app.inject({ method: 'POST', url: '/api/profiles/together', headers: { cookie: tablet }, payload: { ids } });
      tablet = cookiesOf(await together([idOf(store, 'Member'), id]), tablet);
      expect(await isOwner(tablet)).toBe(true); // Member is still the one holding it.
      tablet = cookiesOf(await select(app, id, { cookie: tablet }), tablet);
      expect(await isOwner(tablet)).toBe(false);
    });

    it('offers a group only what everyone in it can open', async () => {
      sees = { [KID]: [cartoon!, comedy!].map(onPlex) };
      const { app, store, id, titles } = await synced({ restrictionProfile: 'little_kid' });
      const res = await app.inject({ method: 'POST', url: '/api/profiles/together', payload: { ids: [idOf(store, 'Owner'), id] } });
      expect(await titles(cookiesOf(res))).toEqual(['Cartoon', 'Comedy']);
    });
  });

  it("opens a profile Curatorr has read before without waiting long for Plex", async () => {
    const { app, store, library } = await plexInstance();
    inRadarr = [{ id: 1, title: 'Heat', tmdbId: 949, hasFile: true }];
    inPlex = [{ ratingKey: '1', title: 'Heat', guid: 'plex://movie/heat', Guid: [{ id: 'tmdb://949' }] }];
    await library.run();
    const kid = idOf(store, 'Kid');
    store.db.prepare('UPDATE profiles SET watched_synced_at = 1').run();
    let answer = () => {};
    slowPlex = new Promise((resolve) => (answer = resolve));
    try {
      const started = Date.now();
      expect((await select(app, kid)).statusCode).toBe(200);
      expect(Date.now() - started).toBeLessThan(3_000);
    } finally {
      slowPlex = undefined;
      answer();
    }
    await vi.waitFor(() => expect(store.profileRow(kid)!.watched_synced_at).toBeGreaterThan(1));
    // What Curatorr doesn't use stays out of the listing, which is the whole library for each person.
    expect(listings.at(-1)!.get('excludeElements')).toContain('Media');
    expect(listings.at(-1)!.get('excludeElements')).not.toContain('Guid');
  });

  it('picks up a PIN or a restriction added in Plex at the next library sync', async () => {
    const { app, store, library } = await plexInstance();
    await importHomeUsers(store, silentLog);
    const kid = idOf(store, 'Kid');

    kidInPlex = { protected: true, restricted: true, restrictionProfile: 'little_kid' };
    pins[KID] = '4321';
    await library.run();
    expect(store.profileRow(kid)).toMatchObject({ pin_protected: 1, restriction_profile: 'little_kid' });
    expect((await select(app, kid)).json()).toMatchObject({ needPin: true });
  });

  it('picks it up while Radarr is down too', async () => {
    const { app, store, library } = await plexInstance();
    await importHomeUsers(store, silentLog);
    kidInPlex = { protected: true };
    pins[KID] = '4321';
    store.set('radarr', { url: 'http://127.0.0.1:9', apiKey: 'k' });
    await expect(library.run()).rejects.toThrow('could not reach');
    expect((await select(app, idOf(store, 'Kid'))).json()).toMatchObject({ needPin: true });
  });

  describe('a PIN-protected profile', () => {
    it('asks for the PIN once on each device', async () => {
      const { app, store } = await plexInstance();
      await importHomeUsers(store, silentLog);
      const member = idOf(store, 'Member');

      expect((await select(app, member)).json()).toMatchObject({ error: 'PIN required', needPin: true });
      expect((await select(app, member, { pin: '9999' })).json()).toMatchObject({ error: 'Wrong PIN, try again' });
      const phone = await select(app, member, { pin: '1234' });
      expect(phone.statusCode).toBe(200);
      expect((await select(app, member, { cookie: cookiesOf(phone) })).statusCode).toBe(200);

      // The profile is linked now, but another device still needs the PIN.
      const tablet = await select(app, member);
      expect(tablet.statusCode).toBe(403);
      expect(tablet.json()).toMatchObject({ needPin: true });
      expect((await select(app, member, { pin: '1234' })).statusCode).toBe(200);
    });

    it('tells each device which profiles still need their PIN', async () => {
      const { app, store } = await plexInstance();
      await importHomeUsers(store, silentLog);
      const locked = async (cookie = '') =>
        ((await app.inject({ method: 'GET', url: '/api/profiles', headers: { cookie } })).json() as { name: string; locked: boolean }[]).map(
          (p) => [p.name, p.locked],
        );
      expect(await locked()).toEqual([
        ['Owner', false],
        ['Kid', false],
        ['Member', true],
      ]);
      const phone = cookiesOf(await select(app, idOf(store, 'Member'), { pin: '1234' }));
      expect(await locked(phone)).toEqual([
        ['Owner', false],
        ['Kid', false],
        ['Member', false],
      ]);
    });

    it("checks the owner's PIN too, unless the owner signed in to settings on that device", async () => {
      const { app, store } = await plexInstance();
      await importHomeUsers(store, silentLog);
      store.db.prepare('UPDATE profiles SET pin_protected = 1 WHERE plex_user_id = ?').run(OWNER);
      pins[OWNER] = '0000';
      const owner = idOf(store, 'Owner');

      expect((await select(app, owner)).json()).toMatchObject({ needPin: true });
      expect((await select(app, owner, { pin: '0000' })).statusCode).toBe(200);
      const signedIn = adminCookie(app, OWNER);
      expect((await select(app, owner, { cookie: signedIn })).statusCode).toBe(200);
    });

    it("asks for each protected member's PIN once when watching together", async () => {
      const { app, store } = await plexInstance();
      await importHomeUsers(store, silentLog);
      const [owner, member] = [idOf(store, 'Owner'), idOf(store, 'Member')];
      const together = (payload: object, cookie = '') =>
        app.inject({ method: 'POST', url: '/api/profiles/together', headers: { cookie }, payload });

      expect((await together({ ids: [owner, member] })).json()).toMatchObject({ needPin: true, profileId: member });
      const wrong = await together({ ids: [owner, member], pin: { id: member, pin: '9999' } });
      expect(wrong.json()).toMatchObject({ error: 'Wrong PIN, try again', needPin: true, profileId: member });
      const phone = await together({ ids: [owner, member], pin: { id: member, pin: '1234' } });
      expect(phone.statusCode).toBe(200);
      const status = (await app.inject({ method: 'GET', url: '/api/status', headers: { cookie: cookiesOf(phone) } })).json();
      expect(status.profile).toMatchObject({ name: 'Owner' });
      expect(status.together.map((p: { name: string }) => p.name)).toEqual(['Member']);
      // Remembered on this device, as for picking the profile alone.
      expect((await together({ ids: [owner, member] }, cookiesOf(phone))).statusCode).toBe(200);
    });

    it('asks again on a device that picked the profile before it had a PIN', async () => {
      const { app, store, library } = await plexInstance();
      await importHomeUsers(store, silentLog);
      const kid = idOf(store, 'Kid');
      const tablet = cookiesOf(await select(app, kid));
      const wizard = () => app.inject({ method: 'GET', url: '/api/wizard/genre', headers: { cookie: tablet } });
      expect((await wizard()).statusCode).toBe(200);

      kidInPlex = { protected: true };
      pins[KID] = '4321';
      await library.run();
      expect((await wizard()).json()).toMatchObject({ needProfile: true });
      const unlocked = await select(app, kid, { pin: '4321', cookie: tablet });
      expect(unlocked.statusCode).toBe(200);
      const both = [tablet, cookiesOf(unlocked)].filter(Boolean).join('; ');
      expect((await app.inject({ method: 'GET', url: '/api/wizard/genre', headers: { cookie: both } })).statusCode).toBe(200);
    });

    it('pauses PIN entry after five wrong tries in a row, without asking plex.tv', async () => {
      const { app, store } = await plexInstance();
      await importHomeUsers(store, silentLog);
      const member = idOf(store, 'Member');

      // Wrong tries before a right one don't count against the next ones.
      for (let i = 0; i < 4; i++) await select(app, member, { pin: '0000' });
      expect((await select(app, member, { pin: '1234' })).statusCode).toBe(200);

      for (let i = 0; i < 5; i++) expect((await select(app, member, { pin: '0000' })).statusCode).toBe(403);
      const asked = switches;
      const paused = await select(app, member, { pin: '1234' });
      expect(paused.statusCode).toBe(429);
      expect(paused.json()).toMatchObject({ error: 'Too many wrong PINs. Try again in 10 minutes', needPin: true });
      expect(switches).toBe(asked);
      // Other profiles aren't affected.
      store.db.prepare('UPDATE profiles SET pin_protected = 1 WHERE plex_user_id = ?').run(KID);
      pins[KID] = '4321';
      expect((await select(app, idOf(store, 'Kid'), { pin: '4321' })).statusCode).toBe(200);
      expect(switches).toBe(asked + 1);
    });

    it("doesn't let a device that needs no PIN clear another's wrong ones", async () => {
      const { app, store } = await plexInstance();
      await importHomeUsers(store, silentLog);
      const member = idOf(store, 'Member');
      const unlocked = cookiesOf(await select(app, member, { pin: '1234' }));

      // Whatever PIN it sends isn't checked, since Member's still holds there.
      for (let i = 0; i < 4; i++) await select(app, member, { pin: '0000' });
      expect((await select(app, member, { pin: '0000', cookie: unlocked })).statusCode).toBe(200);
      expect((await select(app, member, { pin: '0000' })).statusCode).toBe(403);
      expect((await select(app, member, { pin: '0000' })).statusCode).toBe(429);
    });

    it('counts wrong PINs sent all at once, so a burst gets no further than five', async () => {
      const { app, store } = await plexInstance();
      await importHomeUsers(store, silentLog);
      const member = idOf(store, 'Member');

      const asked = switches;
      const answers = await Promise.all(Array.from({ length: 10 }, (_, i) => select(app, member, { pin: `000${i}` })));
      expect(switches - asked).toBe(5);
      expect(answers.filter((a) => a.statusCode === 429)).toHaveLength(5);
      expect((await select(app, member, { pin: '1234' })).statusCode).toBe(429);
    });

    it('asks for the PIN again once the device has moved to another profile', async () => {
      const { app, store } = await plexInstance();
      await importHomeUsers(store, silentLog);
      const [member, kid] = [idOf(store, 'Member'), idOf(store, 'Kid')];

      let tablet = cookiesOf(await select(app, member, { pin: '1234' }));
      expect((await select(app, member, { cookie: tablet })).statusCode).toBe(200);
      // A shared tablet, handed to the kid.
      tablet = cookiesOf(await select(app, kid, { cookie: tablet }), tablet);
      const again = await select(app, member, { cookie: tablet });
      expect(again.statusCode).toBe(403);
      expect(again.json()).toMatchObject({ needPin: true, profileId: member });
    });

    it("keeps a member unlocked for watching together only until the group's evening is over", async () => {
      const { app, store } = await plexInstance();
      await importHomeUsers(store, silentLog);
      const [owner, member] = [idOf(store, 'Owner'), idOf(store, 'Member')];
      const ends = togetherUntil(Date.now());
      const phone = cookiesOf(
        await app.inject({
          method: 'POST',
          url: '/api/profiles/together',
          payload: { ids: [owner, member], pin: { id: member, pin: '1234' } },
        }),
      );
      vi.useFakeTimers({ toFake: ['Date'] });
      try {
        vi.setSystemTime(ends - 60_000);
        expect((await select(app, member, { cookie: phone })).statusCode).toBe(200);
        vi.setSystemTime(ends + 60_000);
        expect((await select(app, member, { cookie: phone })).json()).toMatchObject({ needPin: true });
      } finally {
        vi.useRealTimers();
      }
    });

    it('keeps the PINs entered so far while the next member of a group asks for theirs', async () => {
      const { app, store } = await plexInstance();
      kidInPlex = { protected: true };
      pins[KID] = '4321';
      await importHomeUsers(store, silentLog);
      const [owner, member, kid] = [idOf(store, 'Owner'), idOf(store, 'Member'), idOf(store, 'Kid')];
      const together = (pin: { id: number; pin: string }, cookie = '') =>
        app.inject({ method: 'POST', url: '/api/profiles/together', headers: { cookie }, payload: { ids: [owner, member, kid], pin } });

      const first = await together({ id: member, pin: '1234' });
      expect(first.json()).toMatchObject({ needPin: true, profileId: kid });
      const second = await together({ id: kid, pin: '4321' }, cookiesOf(first));
      expect(second.statusCode).toBe(200);
      const status = await app.inject({ method: 'GET', url: '/api/status', headers: { cookie: cookiesOf(second, cookiesOf(first)) } });
      expect(status.json().together.map((p: { name: string }) => p.name)).toEqual(['Member', 'Kid']);
    });

    it("doesn't take another of the device's cookies for a PIN entered on it", async () => {
      const { app, store } = await plexInstance();
      await importHomeUsers(store, silentLog);
      const kid = idOf(store, 'Kid');
      // Picked before it had a PIN: the cookie that says so is signed too, and holds the profile's id.
      const cookie = cookiesOf(await select(app, kid));
      kidInPlex = { protected: true };
      pins[KID] = '4321';
      await importHomeUsers(store, silentLog);
      const renamed = cookie.replace('curatorr_profile=', 'curatorr_unlocked=');
      expect(renamed).not.toBe(cookie);
      expect((await select(app, kid, { cookie: renamed })).json()).toMatchObject({ needPin: true });
    });

    it('signs out every other device, which asks for PINs again, and keeps this one signed in', async () => {
      const { app, store } = await plexInstance();
      await importHomeUsers(store, silentLog);
      const member = idOf(store, 'Member');
      const settings = (cookie: string) => app.inject({ method: 'GET', url: '/api/settings', headers: { cookie } });
      // Signed in to settings, and with the member's PIN entered, on two devices.
      const phone = cookiesOf(await select(app, member, { pin: '1234', cookie: signedInAsOwner(app) }), signedInAsOwner(app));
      const tablet = cookiesOf(await select(app, member, { pin: '1234', cookie: signedInAsOwner(app) }), signedInAsOwner(app));
      expect((await settings(tablet)).statusCode).toBe(200);

      const out = await app.inject({ method: 'POST', url: '/api/settings/sign-out-everywhere', headers: { cookie: phone }, payload: {} });
      expect(out.statusCode).toBe(200);
      expect((await settings(tablet)).json()).toMatchObject({ needAdmin: true });
      expect((await select(app, member, { cookie: tablet })).json()).toMatchObject({ needPin: true });
      const phoneNow = cookiesOf(out, phone);
      expect((await settings(phoneNow)).statusCode).toBe(200);
      expect((await select(app, member, { cookie: phoneNow })).statusCode).toBe(200);
    });

    it('leaves PINs of Plex profiles to Plex', async () => {
      const { app, store } = await plexInstance();
      await importHomeUsers(store, silentLog);
      const res = await app.inject({
        method: 'PUT',
        url: `/api/profiles/${idOf(store, 'Kid')}/pin`,
        headers: { cookie: signedInAsOwner(app) },
        payload: { pin: '2468' },
      });
      expect(res.statusCode).toBe(400);
      expect(res.json().error).toBe('Plex profiles use the PIN set in Plex');
    });

    it("doesn't count PINs that plex.tv couldn't check", async () => {
      const { app, store } = await plexInstance();
      await importHomeUsers(store, silentLog);
      const member = idOf(store, 'Member');

      switchStatus = 503;
      for (let i = 0; i < 6; i++) expect((await select(app, member, { pin: '0000' })).statusCode).toBe(502);
      switchStatus = 200;
      expect((await select(app, member, { pin: '1234' })).statusCode).toBe(200);
    });
  });
});
