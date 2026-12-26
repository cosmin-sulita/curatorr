import { isRested, lastSeen } from '@curatorr/shared';
import type { FastifyBaseLogger } from 'fastify';
import type { Store } from '../store.ts';
import { watchedAlong } from './diary.ts';
import { saveFeedback } from './marks.ts';
import { syncServerState } from './mediaServer.ts';

/** A movie played together counts as watched by everyone once one account shows it within this long. */
const SETTLE_WINDOW_MS = 12 * 60 * 60 * 1000;
/** How long after a movie should have ended Curatorr keeps looking for its watch: a late start, or a long break. */
const LATE_MS = 3 * 60 * 60 * 1000;
/** How often the pending ones are checked. */
const CHECK_EVERY_MS = 10 * 60 * 1000;
/** Watch tapped again on the same movie, by the same group, this soon is the same evening's play. */
const TOGETHER_AGAIN_MS = 6 * 60 * 60 * 1000;

/** Remembers that a group started playing a movie at `at`, once per evening, for `settleTogether`. */
export function startedTogether(store: Store, movieId: number, profileIds: number[], at = Date.now()) {
  store.recordTogether(movieId, profileIds, at, at - TOGETHER_AGAIN_MS);
}

/**
 * A group plays a movie on one account, so the others' profiles would keep suggesting it. Once a member's watch history
 * shows a movie the group started within the last 12 hours as watched since then, marks it seen for the rest, on their
 * media server accounts too unless the owner turned that off. That goes for whoever saw it long ago as well, or it would
 * come back for them within days (see again.ts). Movies nobody finished within 12 hours are let go.
 */
export async function settleTogether(store: Store, log: FastifyBaseLogger, now = Date.now()) {
  // Fresh histories, not the ten-minute-old ones the app would make do with. Each is a listing of the whole library, so
  // everyone's is read once, however many movies they started.
  const due = new Set(store.pendingTogether().flatMap((p) => (mayBeOver(store, p, now) ? p.profileIds : [])));
  await Promise.all(
    [...due].map(async (id) => {
      const row = store.profileRow(id);
      if (row) await syncServerState(store, row, log, { force: true }).catch(() => {});
    }),
  );

  for (const pending of store.pendingTogether()) {
    const movie = store.movie(pending.movieId);
    const members = pending.profileIds.flatMap((id) => store.profileRow(id) ?? []);
    const watchedAt = (profileId: number) => store.watchHistory(profileId).find((w) => w.movieId === pending.movieId)?.viewedAt;
    // Not a watch from before, nor from another evening, after Curatorr was off for a while.
    const together = members.map((m) => watchedAt(m.id) ?? 0).find((at) => {
      const after = at - pending.startedAt;
      return after >= 0 && after <= SETTLE_WINDOW_MS;
    });
    const gone = !movie || members.length < 2;
    if (gone || together == null) {
      if (gone || now - pending.startedAt > SETTLE_WINDOW_MS) store.closeTogether(pending.id, now);
      continue;
    }

    const marked: string[] = [];
    for (const m of members) {
      watchedAlong(store, m.id, movie, together);
      const past = { profileId: m.id, watched: store.watchHistory(m.id), feedback: store.feedback(m.id) };
      const seenAt = lastSeen(past, store.mediaServer()).get(movie.id);
      // While watched movies may come up anyway, a mark would take it out of the picks of someone who had watched it.
      if (seenAt && (!isRested(seenAt, now) || store.get('app').includeWatched)) continue;
      await saveFeedback(store, [m], movie, 'seen', log, now);
      marked.push(m.name);
    }
    store.closeTogether(pending.id, now);
    log.info({ movie: movie.title, marked }, 'watched together: marked watched for the rest of the group');
  }
}

/**
 * Whether to ask the media server about a movie now: from when it can be nearly over (they may have started it before)
 * to a few hours after its end, and one last time once its 12 hours are up.
 */
function mayBeOver(store: Store, { movieId, startedAt }: { movieId: number; startedAt: number }, now: number): boolean {
  const length = (store.movie(movieId)?.runtime || 90) * 60_000;
  const since = now - startedAt;
  return (since >= length * 0.75 && since <= length + LATE_MS) || since > SETTLE_WINDOW_MS;
}

/** Checks the movies played together every 10 minutes. The timer doesn't keep the process alive. */
export function scheduleTogether(store: Store, log: FastifyBaseLogger) {
  let running = false;
  const timer = setInterval(() => {
    if (running) return;
    running = true;
    settleTogether(store, log)
      .catch((err) => log.warn({ err }, 'could not settle movies watched together'))
      .finally(() => (running = false));
  }, CHECK_EVERY_MS);
  timer.unref();
  return () => clearInterval(timer);
}
