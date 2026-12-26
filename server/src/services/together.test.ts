import { createServer, type Server } from 'node:http';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { fromRadarr } from '../integrations/radarr.ts';
import { PLEX_HOSTS } from '../integrations/plex.ts';
import { syncServerState } from './mediaServer.ts';
import { optionsFor } from './recommend.ts';
import { settleTogether, startedTogether } from './together.ts';
import { listen, silentLog, tempStore } from '../testing.ts';

const HOUR = 60 * 60 * 1000;
describe('marking a movie watched for everyone who watched it together', () => {
  let server: Server;
  let base: string;
  const original = { ...PLEX_HOSTS };
  /** When each account watched The Matrix, in Plex's seconds; none means not watched. */
  let viewedAt: Record<string, number> = {};
  /** The accounts Curatorr marked it watched for. */
  let scrobbled: string[] = [];
  /** The accounts whose watch history was read, each time. */
  let read: string[] = [];
  const cleanups: (() => void)[] = [];

  beforeAll(async () => {
    server = createServer((req, res) => {
      const url = new URL(req.url!, 'http://x');
      const token = String(req.headers['x-plex-token'] ?? url.searchParams.get('X-Plex-Token'));
      const json = (status: number, body: unknown) => {
        res.writeHead(status, { 'content-type': 'application/json' });
        res.end(JSON.stringify(body));
      };
      if (url.pathname === '/library/sections/1/all') {
        read.push(token);
        const seen = viewedAt[token];
        return json(200, {
          MediaContainer: {
            Metadata: [
              {
                ratingKey: '101',
                title: 'The Matrix',
                Guid: [{ id: 'tmdb://603' }],
                ...(seen ? { viewCount: 1, lastViewedAt: seen } : {}),
              },
            ],
          },
        });
      }
      if (url.pathname === '/:/scrobble') {
        scrobbled.push(token);
        return json(200, {});
      }
      if (url.pathname === '/library/sections/watchlist/all') return json(200, { MediaContainer: { totalSize: 0 } });
      json(404, {});
    });
    base = await listen(server);
    PLEX_HOSTS.discover = base;
  });

  afterEach(() => {
    viewedAt = {};
    scrobbled = [];
    read = [];
    cleanups.splice(0).forEach((cleanup) => cleanup());
  });

  afterAll(() => {
    Object.assign(PLEX_HOSTS, original);
    server.close();
  });

  /** Alex and Sam, on Plex, who picked The Matrix together `ago` before `now`. */
  function pickedTogether() {
    const { store, close } = tempStore('together', { demo: false });
    cleanups.push(close);
    store.update('plex', { adminToken: 'owner-token', machineId: 'machine', serverUrl: base, sectionIds: ['1'] });
    const matrix = {
      ...fromRadarr({ id: 1, title: 'The Matrix', tmdbId: 603, hasFile: true, runtime: 136 }),
      plexRatingKey: '101',
      plexGuid: 'g',
    };
    store.replaceMovies([matrix, { ...fromRadarr({ id: 2, title: 'Heat', tmdbId: 949, hasFile: true }) }], Date.now());
    const [alex, sam] = ['Alex', 'Sam'].map((name) => {
      const id = store.createLocalProfile(name);
      store.setProfileTokens(id, `${name.toLowerCase()}-user`, `${name.toLowerCase()}-token`);
      return id;
    }) as [number, number];
    const startedAt = Date.now() - 3 * HOUR;
    startedTogether(store, matrix.id, [alex, sam], startedAt);
    const seenBy = (id: number) => store.feedback(id).filter((e) => e.kind === 'seen').map((e) => e.movieId);
    return { store, alex, sam, startedAt, seenBy };
  }
  const plexSeconds = (ms: number) => Math.floor(ms / 1000);

  it("marks it watched for the others once someone's account shows it", async () => {
    const { store, sam, startedAt, seenBy } = pickedTogether();
    viewedAt = { 'alex-token': plexSeconds(startedAt + 2 * HOUR) };
    await settleTogether(store, silentLog);
    expect(seenBy(sam)).toEqual([1]);
    expect(scrobbled).toEqual(['sam-token']);
    expect(store.pendingTogether()).toEqual([]);
  });

  it('asks each of them how it was after that, also whoever watched along', async () => {
    const { store, alex, sam, startedAt } = pickedTogether();
    for (const id of [alex, sam]) store.addFeedback(id, 1, 'accepted', startedAt);
    const both = [alex, sam].map((id) => store.profileRow(id)!);
    const asked = () => optionsFor(store, both, 'genre', {}).howWasIt!.map((q) => [q.profileId, q.movie.title]);
    expect(asked()).toEqual([]);
    viewedAt = { 'alex-token': plexSeconds(startedAt + 2 * HOUR) };
    await settleTogether(store, silentLog);
    expect(asked()).toEqual([[alex, 'The Matrix'], [sam, 'The Matrix']]);
    // Plex says Sam watched it too by now, which is only the mark's own copy.
    viewedAt['sam-token'] = plexSeconds(Date.now());
    await syncServerState(store, store.profileRow(sam)!, silentLog, { force: true });
    expect(asked()).toEqual([[alex, 'The Matrix'], [sam, 'The Matrix']]);
    store.saveReply(sam, 1, 'loved');
    expect(asked()).toEqual([[alex, 'The Matrix']]);
  });

  it("writes it in everyone's diary, also of who saw it lately and gets no mark", async () => {
    const { store, alex, sam, startedAt, seenBy } = pickedTogether();
    store.addFeedback(sam, 1, 'seen', startedAt - 60 * 24 * HOUR);
    viewedAt = { 'alex-token': plexSeconds(startedAt + 2 * HOUR) };
    await settleTogether(store, silentLog);
    expect(seenBy(sam)).toHaveLength(1);
    const watched = [[603, plexSeconds(startedAt + 2 * HOUR)]];
    for (const id of [alex, sam]) expect(store.diaryDates(id).map((e) => [e.tmdbId, plexSeconds(e.at)])).toEqual(watched);
  });

  it("doesn't count a watch from before the pick", async () => {
    const { store, sam, startedAt, seenBy } = pickedTogether();
    viewedAt = { 'alex-token': plexSeconds(startedAt - 24 * HOUR) };
    await settleTogether(store, silentLog);
    expect(seenBy(sam)).toEqual([]);
    expect(store.diary(sam)).toEqual([]);
    expect(store.pendingTogether()).toHaveLength(1);
  });

  it('reads nobody before the movie can be over, then each person once, however many movies they started', async () => {
    const { store, alex, sam, startedAt } = pickedTogether();
    await settleTogether(store, silentLog, startedAt + HOUR);
    expect(read).toEqual([]);
    startedTogether(store, 2, [alex, sam], startedAt);
    await settleTogether(store, silentLog, startedAt + 2 * HOUR);
    expect(read.sort()).toEqual(['alex-token', 'sam-token']);
  });

  it('stops asking a few hours after the movie, until one last time before giving up', async () => {
    const { store, sam, startedAt, seenBy } = pickedTogether();
    await settleTogether(store, silentLog, startedAt + 8 * HOUR);
    expect(read).toEqual([]);
    viewedAt = { 'alex-token': plexSeconds(startedAt + 7 * HOUR) };
    await settleTogether(store, silentLog, startedAt + 13 * HOUR);
    expect(seenBy(sam)).toEqual([1]);
    expect(store.pendingTogether()).toEqual([]);
  });

  it("doesn't take a later evening's watch for the one together, after Curatorr was off for a while", async () => {
    const { store, sam, startedAt, seenBy } = pickedTogether();
    viewedAt = { 'alex-token': plexSeconds(startedAt + 30 * HOUR) };
    await settleTogether(store, silentLog, startedAt + 31 * HOUR);
    expect(seenBy(sam)).toEqual([]);
    expect(store.pendingTogether()).toEqual([]);
  });

  it('gives up twelve hours after the pick', async () => {
    const { store, alex, sam, startedAt, seenBy } = pickedTogether();
    await settleTogether(store, silentLog, startedAt + 13 * HOUR);
    expect(store.pendingTogether()).toEqual([]);
    expect([seenBy(alex), seenBy(sam)]).toEqual([[], []]);
  });

  it('leaves alone whoever had it watched already', async () => {
    const { store, alex, sam, startedAt, seenBy } = pickedTogether();
    viewedAt = { 'alex-token': plexSeconds(startedAt + HOUR), 'sam-token': plexSeconds(startedAt - 48 * HOUR) };
    await settleTogether(store, silentLog);
    expect([seenBy(alex), seenBy(sam)]).toEqual([[], []]);
    expect(scrobbled).toEqual([]);
  });

  it('marks it for whoever had only ticked it in "Which have you seen?", also once Plex has its copy of that', async () => {
    const { store, sam, startedAt } = pickedTogether();
    const tickedAt = startedAt - 24 * HOUR;
    const tick = store.addFeedback(sam, 1, 'seen', tickedAt, true);
    store.setFeedbackSynced(tick);
    viewedAt = { 'alex-token': plexSeconds(startedAt + HOUR), 'sam-token': plexSeconds(tickedAt) };
    await settleTogether(store, silentLog);
    expect(store.feedback(sam).map((e) => Boolean(e.longAgo))).toEqual([true, false]);
  });

  it('marks it again for whoever saw it long ago, so it rests for them too', async () => {
    const { store, alex, sam, startedAt, seenBy } = pickedTogether();
    viewedAt = { 'alex-token': plexSeconds(startedAt + HOUR), 'sam-token': plexSeconds(startedAt - 400 * 24 * HOUR) };
    await settleTogether(store, silentLog);
    expect([seenBy(alex), seenBy(sam)]).toEqual([[], [1]]);
    // Plex had it watched already.
    expect(scrobbled).toEqual([]);
  });

  it('marks it for them too while watched movies may come up, or it would be back in their picks at once', async () => {
    const { store, alex, sam, startedAt, seenBy } = pickedTogether();
    store.update('app', { includeWatched: true });
    viewedAt = { 'alex-token': plexSeconds(startedAt + HOUR), 'sam-token': plexSeconds(startedAt - 400 * 24 * HOUR) };
    await settleTogether(store, silentLog);
    expect([seenBy(alex), seenBy(sam)]).toEqual([[], [1]]);
    // Whoever saw it on their own lately needs no mark: it rests for them already.
    const other = pickedTogether();
    other.store.update('app', { includeWatched: true });
    viewedAt = { 'alex-token': plexSeconds(other.startedAt + HOUR), 'sam-token': plexSeconds(other.startedAt - 20 * 24 * HOUR) };
    await settleTogether(other.store, silentLog);
    expect([other.seenBy(other.alex), other.seenBy(other.sam)]).toEqual([[], []]);
  });

  it("only marks it in Curatorr when it mustn't update Plex", async () => {
    const { store, alex, sam, startedAt, seenBy } = pickedTogether();
    store.update('app', { syncToServer: false });
    viewedAt = { 'sam-token': plexSeconds(startedAt + HOUR) };
    await settleTogether(store, silentLog);
    expect([seenBy(alex), seenBy(sam)]).toEqual([[1], []]);
    expect(scrobbled).toEqual([]);
  });
});
