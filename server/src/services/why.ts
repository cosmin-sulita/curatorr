// "Why isn't this offered?": the library's movies to ask about, and the answer for each person it may be given for.
import {
  allowedFor,
  onServer,
  placeOf,
  whyOut,
  type ListedMovie,
  type Movie,
  type WhyAnswer,
  type WhyInput,
  type WhyResponse,
} from '@curatorr/shared';
import { HttpError } from '../http.ts';
import type { ProfileRow, Store } from '../store.ts';
import { limitsFor, limitsOf, pickingFor, prepare, searchTitles, seenBy, toListed, type Prepared } from './recommend.ts';

/**
 * Which movies these people may ask about: the ones their limits allow, and every movie for an administrator. One the
 * media server doesn't have is on nobody's list of what they can open. That's worth knowing, but not for someone with
 * parental limits, who might not have been allowed it.
 */
function mayAsk(store: Store, group: ProfileRow[], admin: boolean): (m: Movie) => boolean {
  if (admin) return () => true;
  const limits = limitsFor(store, group);
  const server = group.some((row) => row.restriction_profile) ? null : store.mediaServer();
  return (m) => allowedFor(m, limits) || Boolean(server && !onServer(m, server));
}

export function whySearch(store: Store, group: ProfileRow[], q = '', admin = false): ListedMovie[] {
  return q.trim() ? searchTitles(store.movies().filter(mayAsk(store, group, admin)), q).map(toListed) : [];
}

/**
 * Why the movie isn't offered to whoever is picking on this device, or where it ranks for them. An administrator also
 * gets the answer for every other profile that isn't hidden, each picking on their own.
 */
export function whyFor(store: Store, group: ProfileRow[], movieId: number, admin = false): WhyResponse {
  const movie = store.movie(movieId);
  if (!movie || !mayAsk(store, group, admin)(movie)) throw new HttpError(404, 'Movie not found');
  const now = Date.now();
  const alone = group.length === 1 ? group[0]!.id : null;
  const others = admin ? store.profileRows().filter((row) => row.id !== alone) : [];
  return {
    movie: { ...toListed(movie), certification: movie.certification },
    answers: [
      answer(movie, group, pickingFor(store, group, now, { taste: true })),
      // Not kept, or they'd push out what this device's next screens go by.
      ...others.map((row) => answer(movie, [row], prepare(store, [row], now, { taste: true }))),
    ],
  };
}

function answer(movie: Movie, rows: ProfileRow[], prepared: Prepared): WhyAnswer {
  const input = whyInput(rows, prepared);
  return {
    people: rows.map((row) => ({ id: row.id, name: row.name })),
    reasons: whyOut(movie, input),
    place: placeOf(movie, input),
  };
}

/** What the picks of these profiles go by, with each person's part in it. */
export function whyInput(rows: ProfileRow[], { group, picking }: Prepared): WhyInput {
  const { server } = group[0]!;
  return {
    ...picking,
    server,
    people: group.map((d, i) => ({
      profileId: d.profileId,
      name: d.name,
      watched: d.watched,
      feedback: d.feedback,
      seen: seenBy(d).seen,
      ruledOut: d.ruledOut,
      limits: limitsOf([d]),
      unread: rows[i]!.jellyfin_user_id != null && rows[i]!.available_at == null,
    })),
  };
}
