import type { AppStatus } from '@curatorr/shared';
import { config } from '../config.ts';
import type { RouteModule } from '../context.ts';
import { historyOf, syncServerState } from '../services/mediaServer.ts';
import { updateFor } from '../services/updates.ts';
import { currentGroup, isAdmin, profileFor, togetherUntil } from '../session.ts';

export const statusRoutes: RouteModule = (app, { store, library }) => {
  app.get('/api/health', async () => ({ ok: true }));

  /**
   * Where the app sends the browser when a proxy in front wants a sign-in of its own. The installed app's pages come
   * from the phone, so opening one never reaches the proxy; this address does, and leads back once they're signed in.
   */
  app.get('/api/signin', async (_req, reply) => reply.header('cache-control', 'no-store').redirect('/'));

  app.get('/api/status', async (req): Promise<AppStatus> => {
    const sync = store.get('sync');
    // The device's profile, then anyone watching with it tonight.
    const group = currentGroup(req, store);
    const [profile, ...together] = group;
    // The profile cookie outlives a session, so picking a profile isn't the only time to catch up
    // with the media server: refresh a stale watch history in the background whenever the app opens.
    for (const row of group) {
      syncServerState(store, row, req.log, { unasked: true }).catch((err) =>
        req.log.warn({ err }, 'media server state sync failed'),
      );
    }
    const admin = isAdmin(req, store);
    const { watchAgain, showEndTime } = store.get('app');
    // A sync error names Radarr's or the media server's address, which only the owner needs to see.
    const lastError = sync.error && (admin ? sync.error : 'The last library sync failed');
    return {
      version: config.version,
      // Only an admin can update the container, so only they hear about a new release.
      update: admin ? updateFor(config.version, store.get('latestVersion')) : null,
      setupComplete: store.get('setupComplete'),
      demo: store.demo,
      server: store.mediaServer(),
      isAdmin: admin,
      profile: profile ? profileFor(store, profile) : null,
      together: together.map((r) => profileFor(store, r)),
      library: { movies: store.movies().length, lastSync: sync.at, syncing: library.syncing, lastError },
      history: historyOf(store, group),
      turnover: togetherUntil(Date.now()),
      watchAgain,
      showEndTime,
    };
  });
};
