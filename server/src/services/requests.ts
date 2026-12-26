import type { FastifyBaseLogger } from 'fastify';
import { matchRequests, SeerrClient } from '../integrations/seerr.ts';
import type { Store } from '../store.ts';

/**
 * Reads every movie request from Seerr and keeps the ones now in the library, per profile.
 * Never throws: a failure is recorded in settings and the last good requests are kept.
 */
export async function syncRequests(store: Store, log: FastifyBaseLogger) {
  const seerr = store.get('seerr');
  if (!seerr) return;
  // Disconnected, or connected to another one, while this one was answering: what it says no longer counts.
  const dropped = () => {
    const now = store.get('seerr');
    return now?.url !== seerr.url || now.apiKey !== seerr.apiKey;
  };
  try {
    const client = new SeerrClient(seerr.url, seerr.apiKey);
    const [users, requests] = await Promise.all([client.users(), client.movieRequests()]);
    if (dropped()) return;
    const entries = matchRequests(store.profileRows({ includeHidden: true }), store.movies(), users, requests);
    store.replaceRequests(entries);
    const profiles = new Set(entries.map((e) => e.profileId)).size;
    store.set('seerrSync', { at: Date.now(), requests: entries.length, profiles, error: null });
    log.info({ requests: requests.length, inLibrary: entries.length, profiles }, 'Seerr requests synced');
  } catch (err) {
    if (dropped()) return;
    log.warn({ err }, 'Seerr request sync failed');
    store.update('seerrSync', { error: err instanceof Error ? err.message : String(err) });
  }
}
